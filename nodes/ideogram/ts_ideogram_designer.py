"""Standalone Ideogram 4.6 designer, generation, editing and layout recognition."""

from __future__ import annotations


import json
import logging

from comfy_api.latest import IO

from .._caption_json import repair_caption_text
from ._ideogram_helpers import (
    build_caption,
    dims_from_design,
    register_routes,
    save_graph_reference,
)

logger = logging.getLogger("comfyui_ts_ideogram.designer")
LOG_PREFIX = "[TS Ideogram Designer]"

# Register the /ts_ideogram_studio/* API routes once, at import time.
register_routes()


def caption_as_typed(text: str) -> str:
    """The prompt as it is, with no model: for a caption the user already has.

    A JSON caption is only checked and re-serialized compactly (a stray brace
    from hand editing is mended; nothing is added or held to an idea). Plain
    text goes into the minimal valid caption, verbatim — the envelope Ideogram 4
    expects, nothing more.
    """
    if text.lstrip().startswith("{"):
        caption = repair_caption_text(text)
        if caption:
            return caption
    return json.dumps({"high_level_description": text}, ensure_ascii=False)


class TS_IdeogramDesignerStandalone(IO.ComfyNode):
    @classmethod
    def define_schema(cls) -> IO.Schema:
        return IO.Schema(
            node_id="TS_IdeogramDesignerStandalone",
            display_name="TS Ideogram Designer",
            category="TS/Ideogram",
            description="Ideogram 4.6 generation, visual layout design, image editing and recognition.",
            is_output_node=True,
            inputs=[
                IO.Image.Input(
                    "image",
                    optional=True,
                    tooltip="Source image for editing, layout recognition or tracing.",
                ),
                IO.Model.Input("model", optional=True),
                IO.Clip.Input("canvas_clip", optional=True),
                IO.Clip.Input("magic_clip", optional=True),
                IO.Vae.Input("vae", optional=True),
                IO.String.Input(
                    "design_json",
                    default="",
                    multiline=False,
                    tooltip="Serialized editor state, managed by the node UI. Converted into the Ideogram 4 caption on execution.",
                ),
                IO.String.Input(
                    "mode",
                    default="designer",
                    tooltip="Studio mode: prompt, designer or edit.",
                ),
                IO.String.Input(
                    "auto_prompt",
                    default="",
                    multiline=True,
                    tooltip="Original text-to-image prompt.",
                ),
            ],
            outputs=[
                IO.String.Output(
                    display_name="json_prompt",
                    tooltip="Ideogram 4 caption built from the design.",
                ),
                IO.Int.Output(
                    display_name="width",
                    tooltip="Output width in pixels, derived from the design's aspect ratio and megapixels.",
                ),
                IO.Int.Output(
                    display_name="height",
                    tooltip="Output height in pixels, derived from the design's aspect ratio and megapixels.",
                ),
                IO.Image.Output(display_name="image"),
            ],
            hidden=[IO.Hidden.unique_id],
        )

    @classmethod
    def execute(
        cls,
        image=None,
        design_json: str = "",
        mode: str = "designer",
        auto_prompt: str = "",
        model=None,
        canvas_clip=None,
        magic_clip=None,
        vae=None,
    ) -> IO.NodeOutput:
        from ._inference import load_asset, recognize, render, save_result

        design = json.loads(design_json or "{}")
        settings = design.get("studio", {})
        settings = {**settings, **settings.get("modeSettings", {}).get(mode, {})}
        canvas = dict(design)
        if mode != "designer":
            canvas["aspect_ratio"] = settings.get("aspect", design.get("aspect_ratio"))
            canvas["megapixels"] = settings.get("workingMP", design.get("megapixels"))
        width, height = dims_from_design(json.dumps(canvas))
        source = image[:1] if image is not None else None
        graph_ui = {}
        if source is not None:
            filename = save_graph_reference(
                source, getattr(cls.hidden, "unique_id", None)
            )
            if filename:
                graph_ui = {"graph_ref": [filename]}
        if settings.get("action") == "source":
            if source is None or not graph_ui:
                raise ValueError("Connect an image input.")
            return IO.NodeOutput(
                "", source.shape[2], source.shape[1], source, ui=graph_ui
            )
        selected = settings.get("source") if mode == "edit" else design.get("ref")
        if mode == "edit" and settings.get("editSourceCleared") and not selected:
            source = None
        if selected and (mode == "edit" or settings.get("action") == "recognize"):
            source = load_asset(selected)
        if settings.get("action") == "recognize":
            if source is None or canvas_clip is None:
                raise ValueError("Recognition requires an image and canvas_clip.")
            caption = recognize(canvas_clip, source, settings.get("referenceMP", 1))
            return IO.NodeOutput(
                caption,
                source.shape[2],
                source.shape[1],
                source,
                ui={
                    **graph_ui,
                    "text": [caption],
                    "recognized": [caption],
                    "ticket": [settings.get("ticket", "")],
                },
            )
        if mode in ("prompt", "edit"):
            text = (
                settings.get("instruction", "") if mode == "edit" else auto_prompt
            ).strip()
            if not text:
                raise ValueError("Enter a prompt or edit instruction.")
            caption = caption_as_typed(text) if mode == "prompt" else text
        else:
            caption, _ = build_caption(design_json)
        conditioning_text = None
        blocks = design.get("blocks", [])
        if mode == "designer" and len(blocks) == 1 and blocks[0].get("role") == "section_artwork":
            scene = design.get("hld_brief_v")
            # Only replay the original catalogue conditioning for the untouched
            # composition. Edited geometry, layers, background or style stay live.
            if scene and not blocks[0].get("asset") and json.loads(caption or "{}") == {
                "high_level_description": scene,
                "compositional_deconstruction": {"elements": [
                    {"type": "obj", "bbox": [0, 0, 1000, 1000], "desc": scene}
                ]},
            }:
                settings = {**settings, "seed": 42}
                if design.get("layout_id") != "youtube_thumbnail" and not settings.get("enhance"):
                    conditioning_text = scene
        if model is None and canvas_clip is None and vae is None and mode != "edit":
            return IO.NodeOutput(caption, width, height, None, ui=graph_ui)
        if model is None or canvas_clip is None or vae is None:
            raise ValueError("Connect model, canvas_clip and vae.")
        if settings.get("enhance") and mode == "prompt":
            caption = text
        caption, result = render(
            model,
            canvas_clip,
            magic_clip,
            vae,
            mode,
            caption,
            source,
            settings,
            width,
            height,
            design.get("blocks", []),
            conditioning_text=conditioning_text,
        )
        saved = save_result(result)
        return IO.NodeOutput(
            caption,
            result.shape[2],
            result.shape[1],
            result,
            ui={
                **graph_ui,
                "images": [saved],
                "text": [caption],
                "caption": [caption],
                "mode": [mode],
            },
        )


NODE_CLASS_MAPPINGS = {"TS_IdeogramDesignerStandalone": TS_IdeogramDesignerStandalone}
NODE_DISPLAY_NAME_MAPPINGS = {"TS_IdeogramDesignerStandalone": "TS Ideogram Designer"}
