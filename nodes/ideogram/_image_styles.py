"""Mode-local rendering styles. The editable design and prompt stay untouched."""
import hashlib
import json
from functools import lru_cache
from pathlib import Path


@lru_cache(maxsize=1)
def image_styles():
    path = Path(__file__).with_name("image_styles.json")
    return {entry["id"]: entry for entry in json.loads(path.read_text(encoding="utf-8"))}


@lru_cache(maxsize=1)
def style_catalog():
    """Keep retired presets available to saved workflows, outside the picker."""
    directory = Path(__file__).resolve().parents[2] / "js" / "ideogram" / "style-previews"
    catalog = {"imageStyles": [], "legacyImageStyles": []}
    for item in image_styles().values():
        preview = directory / (item["id"] + ".webp")
        revision = hashlib.sha256(preview.read_bytes()).hexdigest()[:16] if preview.is_file() else ""
        key = "legacyImageStyles" if item.get("archived") else "imageStyles"
        catalog[key].append({**item, "previewRevision": revision})
    return catalog


def style_prompt(settings):
    value = settings.get("imageStyle")
    if not value:
        return ""
    keys = [value] if isinstance(value, str) else value
    if not isinstance(keys, list) or len(keys) > 3:
        raise ValueError("Select up to three image styles.")
    presets = image_styles()
    if any(not isinstance(key, str) or key not in presets for key in keys):
        raise ValueError("Unknown image style. Select a style from the gallery or clear the selection.")
    edits = settings.get("stylePrompts")
    if not isinstance(edits, dict):
        edits = {}
    prompts = []
    for key in dict.fromkeys(keys):
        override = edits.get(key)
        prompt = override.strip() if isinstance(override, str) else presets[key]["prompt"]
        if prompt:
            prompts.append(prompt)
    if not prompts:
        return ""
    if len(prompts) == 1:
        return prompts[0]
    return ("Blend these visual styles in one coherent image, preserving the requested subject and text. "
            "Primary style: " + prompts[0] + ". " +
            ". ".join("Secondary influence: " + prompt for prompt in prompts[1:]))


def styled_description(style, previous):
    """Replace the medium without discarding the user's explicit palette."""
    look = {"aesthetics": style}
    if isinstance(previous, dict) and previous.get("color_palette"):
        look["color_palette"] = previous["color_palette"]
    return look


def apply_style(text, style, mode, masked=False):
    """Keep caption key order and separate rendering instructions from literal text."""
    if not style:
        return text
    if text.lstrip().startswith("{"):
        try:
            caption = json.loads(text)
        except ValueError:
            caption = None
        if isinstance(caption, dict):
            if isinstance(caption.get("instruction_caption"), dict):
                instruction = caption["instruction_caption"]
                instruction["style_change_instructions"] = [{"type": "style_transfer", "desc": style}]
                instruction["style_that_stay_the_same"] = []
            else:
                look = styled_description(style, caption.pop("style_description", None))
                caption = {"high_level_description": caption.pop("high_level_description", ""),
                           "style_description": look, **caption}
            return json.dumps(caption, ensure_ascii=False, separators=(",", ":"))
    if mode == "edit":
        target = "the edited region only" if masked else "the edited image"
        return f"{text}\nRender {target} in this visual style: {style}."
    return f"{style}. {text}"
