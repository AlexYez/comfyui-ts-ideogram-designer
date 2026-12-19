"""Run with ComfyUI's Python and COMFYUI_ROOT pointing to the ComfyUI folder."""
import json
import os
import sys
import tempfile
import unittest
from importlib import import_module
from pathlib import Path
from unittest.mock import Mock, patch

import torch
from PIL import Image

# ComfyUI also owns a top-level package named nodes.
PACK = Path(__file__).resolve().parents[1]
sys.path[:0] = [os.environ.get("COMFYUI_ROOT", str(PACK.parent.parent)), str(PACK.parent)]
engine = import_module(PACK.name + ".nodes.ideogram._inference")
quality = import_module(PACK.name + ".nodes.ideogram._quality")
helpers = import_module(PACK.name + ".nodes.ideogram._ideogram_helpers")
studio = import_module(PACK.name + ".nodes.ideogram.ts_ideogram_designer")
references = import_module(PACK.name + ".nodes.ideogram._reference_prompt")
cases = json.loads((PACK / "tests" / "studio_cases.json").read_text("utf8"))


class StudioContract(unittest.TestCase):
    def test_profiles(self):
        for name, profile in cases["profiles"].items():
            self.assertEqual(quality.PROFILES[name], tuple(profile))
        self.assertEqual(engine.MAX_REFERENCE_IMAGES, cases["referenceLimit"])
        for config, expected in [
            ({}, ("standard", 12, "model")),
            ({"preview": True}, ("fast", 3, "fast_model")),
            ({"quality": "preview", "fastSteps": 9}, ("fast", 8, "fast_model")),
            ({"quality": "standard", "standardSteps": 1}, ("standard", 4, "model")),
        ]:
            self.assertEqual(quality.sampling_profile(config), expected)
        with self.assertRaisesRegex(ValueError, "Unknown Ideogram quality"):
            quality.sampling_profile({"quality": "unknown"})

    def test_reference_order(self):
        photos = [{"characterId": key, "index": i} for i, key in enumerate("aba")]
        ordered, text = engine.ordered_portraits(photos, "image 1 image 2 image 3 image 4", 1)
        self.assertEqual([p["index"] for p in ordered], [0, 2, 1])
        self.assertEqual(text, "image 1 image 2 image 4 image 3")
        _, caption = engine.ordered_portraits(photos, '{"high_level_description":"image 2","text":"image 2"}', 0, True)
        self.assertEqual(json.loads(caption), {"high_level_description": "image 3", "text": "image 2"})

    def test_json_copy_is_literal(self):
        photos = [dict(characterId=id_, characterNumber=1 if id_ == "a" else 2,
                       referenceRole="product") for id_ in "aba"]
        literal = "image 2 @Reference 2"
        caption = studio.caption_as_typed(json.dumps({
            "high_level_description": literal,
            "compositional_deconstruction": {"elements": [{"type": "text", "text": literal}]},
        }))
        photos, prompt = engine.ordered_portraits(photos, caption, 0)
        final = json.loads(references.resolve_photo_groups(prompt, photos, 1))
        self.assertIn("image 3 the product from image 3", final["high_level_description"])
        self.assertEqual(final["compositional_deconstruction"]["elements"][0]["text"], literal)

    def test_invalid_workflow(self):
        for raw, field in [("null", "design_json"), ("[]", "design_json"), ("{", "design_json"),
                           ('{"studio":null}', "studio"), ('{"blocks":[null]}', "blocks"),
                           ('{"studio":{"modeSettings":null}}', "modeSettings"),
                           ('{"studio":{"modeSettings":{"edit":[]}}}', "edit")]:
            with self.subTest(raw=raw), self.assertRaisesRegex(ValueError, field):
                studio._read_design(raw, "edit")
        self.assertEqual(studio._read_design("", "designer"), ({}, {}))

    def test_graph_reference_survives_restart(self):
        paths = import_module("folder_paths")
        with tempfile.TemporaryDirectory() as root, patch.object(
            paths, "get_input_directory", return_value=root
        ), patch.object(paths, "get_system_user_directory", return_value=root, create=True), patch.dict(
            helpers._GRAPH_REF_BY_NODE, clear=True
        ):
            ref = helpers.save_graph_reference(torch.zeros(1, 4, 4, 3), "90")
            self.assertTrue(ref)
            helpers._GRAPH_REF_BY_NODE.clear()
            self.assertEqual(helpers.get_graph_reference("90"), ref)
            self.assertIsNone(helpers.get_graph_reference("91"))
            legacy = Path(root) / "ts_ideogram_studio_ref_91.png"
            legacy.touch()
            self.assertEqual(helpers.get_graph_reference("91"), legacy.name)
            helpers.cleanup_stale_graph_refs(now=legacy.stat().st_mtime + 8 * 86400)
            self.assertFalse(legacy.exists())
            self.assertTrue((Path(root) / ref).is_file())

    def test_ambiguous_role_message(self):
        clip = Mock()
        clip.decode.return_value = "?"
        for lang, roles in cases["roles"].items():
            with self.assertRaises(ValueError) as error:
                engine.classify_subject(clip, torch.zeros(1, 16, 16, 3), 42, lang)
            for role in roles:
                self.assertIn(role, str(error.exception))

    def test_geometry(self):
        for aspect, mp, expected in cases["sizes"]:
            self.assertEqual(helpers.dims_from_design(json.dumps({
                "aspect_ratio": aspect, "megapixels": mp,
            })), tuple(expected))
        for rect, expected in cases["boxes"]:
            self.assertEqual(helpers.frac_to_bbox(*rect), expected)
        for w, h, x, y, px, py in cases["pixels"]:
            stroke = {"points": [[x, y]], "size": 1}
            mask = engine.brush_mask([stroke], w, h)
            self.assertEqual(mask[0, :, :, 0].nonzero().tolist(), [[py, px]])
            self.assertFalse(engine.brush_mask([stroke, dict(stroke, tool="erase")], w, h).any())

    def test_reference_budget(self):
        self.assertEqual(engine.reference_sizes([(400, 600), (3000, 2160), (512, 512)], 1),
                         [(384, 576), (1184, 864), (512, 512)])
        with self.assertRaisesRegex(ValueError, "aspect ratio"):
            engine.reference_sizes([(601, 100)], 1)
        with self.assertRaisesRegex(ValueError, "token budget"):
            engine.reference_sizes([(512, 512)], 1, 63)

    def test_mask_and_edit_source(self):
        stroke = {"points": [[0.35, 0.4]], "size": 20, "tool": "paint"}
        mask = engine.brush_mask([stroke], 96, 64)
        self.assertTrue(mask.any())
        self.assertFalse(engine.brush_mask([stroke, dict(stroke, tool="erase")], 96, 64).any())
        src = torch.zeros(1, 64, 96, 3)
        src[0, 10:20, 15:30, 0] = 1
        src[0, 44:54, 60:87, 1] = 1
        prepared = engine.prepare_references([src], [], "auto", edit_size=(320, 256))
        self.assertEqual(tuple(prepared[0].shape), (1, 256, 320, 3))

        actual = prepared[0][0]
        expected = torch.zeros_like(actual, dtype=torch.bool)
        expected[40:80, 50:100, 0] = True
        expected[176:216, 200:290, 1] = True
        # Bicubic filtering softens the four corners. Compare the extents
        # along each axis and the location of both colour channels.
        for axis in (0, 1):
            self.assertTrue(torch.equal((actual > .5).any(axis), expected.any(axis)))
        self.assertTrue(torch.allclose(actual[60, 75], torch.tensor([1., 0., 0.])))
        self.assertTrue(torch.allclose(actual[196, 245], torch.tensor([0., 1., 0.])))

    def test_png(self):
        source = torch.tensor([[[[0., .5, 1.]]]])
        params = {"seed": 23, "steps": 3}
        graph = {"7": {"inputs": {"mode": "edit"}}}
        extra = {"workflow": {"nodes": [{"id": 7}]}}
        with tempfile.TemporaryDirectory() as root, patch.object(
            import_module("folder_paths"), "get_output_directory", return_value=root
        ):
            for disabled in (True, False):
                with patch.object(import_module("comfy.cli_args").args, "disable_metadata", disabled):
                    ref = engine.save_result(source, "Тест", "Исходник", params, graph, extra)
                self.assertEqual((ref["type"], ref["subfolder"]), ("output", "images/ideogram"))
                self.assertRegex(ref["filename"], r"^ideogram_.*_[a-f0-9]{8}\.png$")
                with Image.open(Path(root, ref["subfolder"], ref["filename"])) as image:
                    self.assertEqual(image.getpixel((0, 0)), (0, 128, 255))
                    self.assertEqual(image.text, {} if disabled else {
                        "positive_prompt": "Тест", "ideogram_input_prompt": "Исходник",
                        "generation_parameters": json.dumps(params), "seed": "23",
                        "workflow": json.dumps(extra["workflow"]), "comfy_prompt": json.dumps(graph),
                    })


if __name__ == "__main__":
    unittest.main()
