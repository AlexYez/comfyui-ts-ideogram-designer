"""Standalone Ideogram 4.6 designer, generation, editing and layout recognition."""

from __future__ import annotations


import json
import logging

from comfy_api.latest import IO

from .._caption_json import repair_caption_text
from ._quality import sampling_profile, studio_settings
from ._image_styles import apply_style, style_prompt
from ._ideogram_helpers import (
    build_caption,
    character_groups,
    dims_from_design,
    register_routes,
    save_graph_reference,
)

logger = logging.getLogger("comfyui_ts_ideogram.designer")
LOG_PREFIX = "[TS Ideogram Designer]"

# Register the /ts_ideogram_studio/* API routes once, at import time.
register_routes()


def _read_design(raw, mode):
    try:
        design = json.loads(raw or "{}")
    except (TypeError, json.JSONDecodeError) as exc:
        raise ValueError("Invalid design_json. Expected a JSON object.") from exc
    settings = studio_settings(design, mode)
    blocks = design.get("blocks", [])
    if not isinstance(blocks, list) or not all(isinstance(block, dict) for block in blocks):
        raise ValueError("design_json.blocks must be a list of objects.")
    return design, settings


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


def prepare_designer_layout(design, settings):
    """Keep visible layer directions when a reference supplies the identity."""
    brief = str(design.get("high_level_description") or "").strip()
    template = str(design.get("hld_brief_v") or "").strip()
    custom_brief = brief if brief and brief not in (template, design.get("hld_template_prompt")) and not design.get("hld_stale") else ""
    blocks = design.get("blocks", [])
    bound_ids = {group["layoutBlock"]: group for group in character_groups(settings, blocks) if group["layoutBlock"]}
    if not bound_ids:
        return design

    layout = {**design}
    layout["blocks"] = []
    for block in blocks:
        desc = str(block.get("desc") or "").strip()
        if block.get("type") == "obj" and block.get("id") in bound_ids:
            # A matching template_desc is still the active brief. Only mockups
            # replace the template artwork wholesale with the supplied print.
            if block.get("role") == "mockup_art":
                if not desc or desc in (template, block.get("template_desc")):
                    block = {**block, "desc": "The supplied advertising artwork."}
            elif not desc:
                group = bound_ids[block["id"]]
                ref = settings["characterReferences"][group["slots"][0] - 1]
                if ref.get("referenceRole") == "auto":
                    description = "The subject from the assigned reference."
                elif group["product"]:
                    description = "The supplied product."
                else:
                    description = "The person from the assigned portrait reference."
                block = {**block, "desc": description}
        layout["blocks"].append(block)
    if template and not design.get("separate_scene") and not design.get("background_explicit"):
        background = str(design.get("background") or "").strip()
        if custom_brief and background and template.startswith(background):
            layout.pop("background", None)
            layout.pop("background_palette", None)
    return layout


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
                IO.Model.Input("model", optional=True, tooltip="Standard: base Ideogram model, 4–16 steps (default 12)."),
                IO.Model.Input(
                    "fast_model", optional=True, lazy=True,
                    tooltip="Fast: connect the MODEL output of Load LoRA (Model Only), 2–8 steps (default 3).",
                ),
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
            hidden=[IO.Hidden.unique_id, IO.Hidden.prompt, IO.Hidden.extra_pnginfo],
        )

    @classmethod
    def check_lazy_status(cls, design_json="", mode="designer", **kwargs):
        if "fast_model" not in kwargs or kwargs["fast_model"] is not None:
            return []
        _, settings = _read_design(design_json, mode)
        if settings.get("action") in ("source", "recognize"):
            return []
        return ["fast_model"] if sampling_profile(settings)[2] == "fast_model" else []

    @classmethod
    def execute(
        cls,
        image=None,
        design_json: str = "",
        mode: str = "designer",
        auto_prompt: str = "",
        model=None,
        fast_model=None,
        canvas_clip=None,
        magic_clip=None,
        vae=None,
    ) -> IO.NodeOutput:
        from ._inference import load_asset, recognize, render, save_result

        design, settings = _read_design(design_json, mode)
        workspace = mode
        if mode == "designer" and design.get("background_image"):
            # A single shared guide slot holds the photo and all placed layers.
            photo = {"id":"@backdrop", "type":"obj", "scene_photo":True,
                     "asset":design["background_image"], "rect":{"x":0,"y":0,"w":1,"h":1},
                     "desc":"The photographic setting from image 1."}
            design = {**design, "background":design.get("background") or "Preserve the background from image 1.",
                      "blocks":[photo, *design.get("blocks", [])]}
        # The unified canvas uses the native prompt pipeline until the user
        # creates a composition. Keep the workflow and result channel stable.
        if (mode == "designer" and settings.get("unified") and not settings.get("action")
                and not design.get("blocks") and not design.get("background")
                and not design.get("background_palette") and not design.get("layout_id")
                and not design.get("style", {}).get("preset_id")):
            mode = "prompt"
            auto_prompt = design.get("high_level_description") or ""
            settings = {**settings, "promptReferences": settings.get("characterReferences", []),
                        "aspect": design.get("aspect_ratio", "1x1"), "workingMP": design.get("megapixels", 1.048576)}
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
        style = style_prompt(settings)
        if mode in ("prompt", "edit"):
            text = (
                settings.get("instruction", "") if mode == "edit" else auto_prompt
            ).strip()
            input_prompt = text
            if not text and style and mode == "edit":
                text = "Restyle the image, preserving identity, composition, objects and lettering."
            if not text:
                raise ValueError("Enter a prompt or edit instruction.")
            caption = text
            if mode == "prompt" and (not settings.get("promptReferences") or text.lstrip().startswith("{")):
                caption = caption_as_typed(text)
        else:
            input_prompt = str(design.get("high_level_description") or "")
            layout = prepare_designer_layout(design, settings)
            caption, _ = build_caption(json.dumps(layout, ensure_ascii=False))
        conditioning_text = None
        blocks = design.get("blocks", [])
        if mode == "designer" and len(blocks) == 1 and blocks[0].get("role") == "section_artwork":
            scene = design.get("hld_brief_v")
            subject = design.get("hld_cover_subject") or scene
            # Only replay the original catalogue conditioning for the untouched
            # composition. Edited geometry, layers, background or style stay live.
            cover_caption = json.loads(caption or "{}")
            if (design.get("separate_scene") and not settings.get("enhance")
                    and not settings.get("characterReferences") and not design.get("background_palette")
                    and not design.get("background_explicit")
                    and design.get("aspect_ratio") == ("16x9" if design.get("layout_id") == "youtube_thumbnail" else "1x1")
                    and cover_caption.get("high_level_description") == design.get("hld_template_prompt")
                    and cover_caption.get("compositional_deconstruction", {}).get("background") == design.get("hld_template_background")):
                cover_caption["high_level_description"] = scene
                cover_caption["compositional_deconstruction"].pop("background", None)
            if cover_caption.get("compositional_deconstruction", {}).get("background") == "":
                del cover_caption["compositional_deconstruction"]["background"]
            if scene and not blocks[0].get("asset") and cover_caption == {
                "high_level_description": scene,
                "compositional_deconstruction": {"elements": [
                    {"type": "obj", "bbox": [0, 0, 1000, 1000], "desc": subject}
                ]},
            }:
                if "fixedSeed" not in settings:
                    settings = {**settings, "seed": 42, "fixedSeed": True}
                if not settings.get("enhance"):
                    if design.get("layout_id") == "youtube_thumbnail":
                        cover_caption["compositional_deconstruction"]["elements"][0]["desc"] = scene
                        conditioning_text = json.dumps(cover_caption, ensure_ascii=False, separators=(",", ":"))
                    else:
                        conditioning_text = scene
        if style and mode != "designer":
            caption = apply_style(caption, style, mode, bool(settings.get("strokes")))
            if mode == "prompt" and not settings.get("enhance") and not text.startswith("{"):
                # Match the raw text conditioning of the gallery workflow.
                conditioning_text = apply_style(text, style, mode) if not settings.get("promptReferences") else None
        if model is None and fast_model is None and canvas_clip is None and vae is None and mode != "edit":
            if mode == "designer":
                from ._layout_prompt import catalog_scene, integrate_catalog_scene
                if catalog_scene(blocks, settings) and not any(b.get("role") == "mockup_art" for b in blocks):
                    parsed = json.loads(caption or "{}")
                    integrate_catalog_scene(parsed)
                    caption = json.dumps(parsed, ensure_ascii=False, separators=(",", ":"))
            return IO.NodeOutput(caption, width, height, None, ui=graph_ui)
        quality, _, port = sampling_profile(settings)
        selected_model = fast_model if port == "fast_model" else model
        if selected_model is None or canvas_clip is None or vae is None:
            if str(settings.get("locale", "")).startswith("ru"):
                raise ValueError(f"Для {quality.title()} подключите {port}, canvas_clip и vae.")
            raise ValueError(f"For {quality.title()}, connect {port}, canvas_clip and vae.")
        if settings.get("enhance") and mode == "prompt":
            caption = apply_style(text, style, mode)
        caption, result, effective_prompt, parameters = render(
            selected_model,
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
        saved = save_result(result, effective_prompt, input_prompt, parameters,
                            cls.hidden.prompt, cls.hidden.extra_pnginfo)
        return IO.NodeOutput(
            caption,
            result.shape[2],
            result.shape[1],
            result,
            ui={
                **graph_ui,
                "images": [saved],
                "text": [caption],
                "caption": [effective_prompt],
                "mode": [workspace],
                "result_signature": [settings.get("resultSignature", "")],
                "template_revision": [design.get("templateRevision", "")],
            },
        )


NODE_CLASS_MAPPINGS = {"TS_IdeogramDesignerStandalone": TS_IdeogramDesignerStandalone}
NODE_DISPLAY_NAME_MAPPINGS = {"TS_IdeogramDesignerStandalone": "TS Ideogram Designer"}
