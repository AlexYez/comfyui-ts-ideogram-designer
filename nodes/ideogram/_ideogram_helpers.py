"""Core caption-building helpers for the TS Ideogram Designer node.

This module owns the *correctness-critical* logic and is intentionally
import-light so it can be unit-tested standalone (``python _ideogram_helpers.py``).

------------------------------------------------------------------------------
design_json contract (written by the JS editor, read here)
------------------------------------------------------------------------------
{
  "version": 1,
  "aspect_ratio": "16x9",                 # separate output, NOT a caption field
  "high_level_description": "string",
  "background": "string",
  "style": {                              # resolved style_description fields
    "preset_id": "...",
    "aesthetics": "...", "lighting": "...",
    "medium": "graphic_design|photograph|illustration|3d_render|painting|digital_painting",
    "photo": "",                          # used iff medium == photograph
    "art_style": "...",                   # used otherwise
    "color_palette": ["#RRGGBB", ...]     # image-level, <=16
  },
  "blocks": [
    {
      "id": "...", "type": "text" | "obj",
      "rect": {"x":0.04,"y":0.12,"w":0.5,"h":0.3},   # fractions 0..1, top-left origin
      # text-only:
      "text": "ЛИТЕРАЛ\nстрока2",
      "font_preset_id": "grotesque_black",
      "weight": "Thin|Regular|Bold",
      "case": "As-typed|UPPERCASE|Title",            # size is derived from rect.h, not a field
      "legibility": {"outline":true,"solid_block":false},
      "visual_only": false,
      "color": "#FFE000",                            # text color
      "outline_color": "#000000",                    # used when legibility.outline
      "plate_color": "#1A1A1A",                       # used when legibility.solid_block
      "desc_override": "",
      # obj-only:
      "desc": "...",
      "color_palette": ["#RRGGBB", ...]              # obj element-level palette, <=5
    }
  ]
}

Verified Ideogram 4 invariants honored here (adversarially confirmed against
``ideogram-oss/ideogram4/docs/prompting.md`` and the developer.ideogram.ai
OpenAPI schema):
 - bbox = [y_min, x_min, y_max, x_max], integers 0-1000, origin top-left (y first!).
 - element key order: type, bbox, text, desc, color_palette.
 - color_palette: uppercase #RRGGBB only; image-level <=16, element-level <=5.
 - high_level_description always emitted; photo XOR art_style by medium.
 - serialize compact with ensure_ascii=False.
"""

import asyncio
from hashlib import sha256
from pathlib import Path
from tempfile import NamedTemporaryFile
import json
import logging
import os
import re
import time

ts_logger = logging.getLogger("comfyui_ts_ideogram.helpers")
LOG_PREFIX = "[TS Ideogram Designer]"

FONTS_FILENAME = "ideogram_fonts.json"
STYLES_FILENAME = "ideogram_styles.json"
LAYOUTS_FILENAME = "ideogram_layouts.json"
DEFAULT_ASPECT_RATIO = "16x9"
# v4 aspect-ratio enum (API uses the 'x' separator).
ASPECT_RATIOS = [
    "1x4", "1x3", "1x2", "9x16", "10x16", "2x3", "3x4", "4x5",
    "1x1", "5x4", "4x3", "3x2", "16x10", "16x9", "2x1", "3x1", "4x1",
]
PHOTO_MEDIUM = "photograph"
IMAGE_PALETTE_CAP = 16
ELEMENT_PALETTE_CAP = 5
DEFAULT_MEGAPIXELS = 1.048576
MIN_MEGAPIXELS = 0.5
MAX_MEGAPIXELS = 4.194304
DIM_MULTIPLE = 32

_HEX_RE = re.compile(r"^#[0-9A-Fa-f]{6}$")
_CYRILLIC_RE = re.compile(r"[Ѐ-ӿ]")

# node_id -> input-dir filename of the last graph IMAGE saved for preview.
_GRAPH_REF_BY_NODE: dict[str, str] = {}
_ROUTES_REGISTERED = False


# --------------------------------------------------------------------------- #
# Paths / preset loading
# --------------------------------------------------------------------------- #
def _module_dir() -> str:
    return os.path.dirname(os.path.abspath(__file__))


def _preset_path(filename: str) -> str:
    return os.path.join(_module_dir(), filename)


def _load_json_file(path: str):
    try:
        with open(path, encoding="utf-8") as handle:
            return json.load(handle)
    except Exception as exc:  # noqa: BLE001 - best-effort, never crash the node
        ts_logger.warning("%s Failed to read %s: %s", LOG_PREFIX, path, exc)
        return None


def load_fonts() -> list[dict]:
    data = _load_json_file(_preset_path(FONTS_FILENAME))
    if isinstance(data, dict) and isinstance(data.get("fonts"), list):
        return [f for f in data["fonts"] if isinstance(f, dict)]
    return []


def load_styles() -> list[dict]:
    data = _load_json_file(_preset_path(STYLES_FILENAME))
    if isinstance(data, dict) and isinstance(data.get("styles"), list):
        return [s for s in data["styles"] if isinstance(s, dict)]
    return []


def load_layouts() -> list[dict]:
    data = _load_json_file(_preset_path(LAYOUTS_FILENAME))
    if isinstance(data, dict) and isinstance(data.get("layouts"), list):
        return [layout for layout in data["layouts"] if isinstance(layout, dict)]
    return []


def _fonts_by_id() -> dict[str, dict]:
    return {str(f.get("id")): f for f in load_fonts() if f.get("id")}


# --------------------------------------------------------------------------- #
# Small pure utilities
# --------------------------------------------------------------------------- #
def has_cyrillic(text: str) -> bool:
    return bool(_CYRILLIC_RE.search(text or ""))


def _clamp(value: int, low: int, high: int) -> int:
    return max(low, min(high, value))


def norm_hex(value) -> str | None:
    """Uppercase + validate a single #RRGGBB color. None if invalid."""
    if not isinstance(value, str):
        return None
    value = value.strip()
    if not _HEX_RE.match(value):
        return None
    return value.upper()


def clean_palette(values, cap: int) -> list[str]:
    """Filter to valid uppercase #RRGGBB, dedupe (order-preserving), cap length."""
    out: list[str] = []
    if not isinstance(values, (list, tuple)):
        return out
    for raw in values:
        hexv = norm_hex(raw)
        if hexv and hexv not in out:
            out.append(hexv)
        if len(out) >= cap:
            break
    return out


def frac_to_bbox(x: float, y: float, w: float, h: float) -> list[int]:
    """Editor rect (fractions 0..1, top-left origin) -> Ideogram bbox.

    Returns [y_min, x_min, y_max, x_max] as integers in 0-1000 (y FIRST).
    This is the single place the (x,y) -> (y,x) swap happens.
    """
    x_min = _clamp(round(x * 1000), 0, 1000)
    y_min = _clamp(round(y * 1000), 0, 1000)
    x_max = _clamp(round((x + w) * 1000), 0, 1000)
    y_max = _clamp(round((y + h) * 1000), 0, 1000)
    if x_max <= x_min:
        x_max = min(1000, x_min + 1)
        if x_max <= x_min:  # x_min was already at the 1000 ceiling
            x_min = max(0, x_max - 1)
    if y_max <= y_min:
        y_max = min(1000, y_min + 1)
        if y_max <= y_min:
            y_min = max(0, y_max - 1)
    return [y_min, x_min, y_max, x_max]


def _bbox_from_block(block: dict) -> list[int] | None:
    rect = block.get("rect")
    if not isinstance(rect, dict):
        return None
    try:
        x = float(rect.get("x"))
        y = float(rect.get("y"))
        w = float(rect.get("w"))
        h = float(rect.get("h"))
    except (TypeError, ValueError):
        return None
    if w <= 0 or h <= 0:
        return None
    return frac_to_bbox(x, y, w, h)


def _title_case_word(word: str) -> str:
    """Capitalize only the first letter; leave the rest of the word alone.

    str.title() corrupted acronyms ("AI" -> "Ai") and apostrophe
    contractions ("don't" -> "Don'T") — it treats every non-letter as a
    word boundary.
    """
    for index, char in enumerate(word):
        if char.isalpha():
            return word[:index] + char.upper() + word[index + 1:]
    return word


def _apply_case(text: str, case: str) -> str:
    if case == "UPPERCASE":
        return text.upper()
    if case == "Title":
        # Per-line title casing keeps explicit \n line breaks intact.
        return "\n".join(
            " ".join(_title_case_word(word) for word in line.split(" "))
            for line in text.split("\n")
        )
    return text


# --------------------------------------------------------------------------- #
# desc composition for text blocks
# --------------------------------------------------------------------------- #
_WEIGHT_PHRASE = {"Thin": "fine, thin strokes", "Bold": "bold weight"}
_CASE_PHRASE = {"UPPERCASE": "all uppercase", "Title": "title case"}
def _size_phrase_from_rect(rect) -> str:
    """Size derived from the DRAWN block height (mirrors JS sizePhraseFromRect)."""
    try:
        h = float(rect.get("h")) if isinstance(rect, dict) else 0.0
    except (TypeError, ValueError):
        h = 0.0
    if h >= 0.25:
        return "huge dominant hero headline"
    if h >= 0.12:
        return "large prominent headline"
    if h >= 0.06:
        return "medium body text"
    return "small caption text"


def compose_text_desc(block: dict, fonts_by_id: dict[str, dict] | None = None) -> str:
    """Build a text element's ``desc`` from ordered, non-empty slots.

    Mirror of the JS ``composeTextDesc`` in _ideogram_shared.js — keep in sync.
    Order: preset snippet (load-bearing, first) -> weight -> case -> size (from the
    drawn block) -> color -> legibility (outline/plate colors) -> Cyrillic hint ->
    user override (verbatim, last).
    """
    # A pasted (or model-written) caption brings its own finished desc. Composing
    # around it — snippet, weight, size, colour, outline — doubled every phrase
    # and changed the prompt the user had pasted. ``raw_desc`` is emitted as is
    # until a lettering control is touched (the editor then clears it).
    raw = str(block.get("raw_desc") or "").strip()
    if raw:
        return raw

    fonts_by_id = fonts_by_id if fonts_by_id is not None else _fonts_by_id()
    slots: list[str] = []

    # Slot 1 (lettering style): a per-block ``font_desc`` override wins over the
    # chosen font's snippet (mirror of JS) — lets the inspector show/edit this prose
    # and flip the font selector to "Custom" without fighting the snippet.
    font_desc = str(block.get("font_desc") or "").strip()
    preset = fonts_by_id.get(str(block.get("font_preset_id") or ""))
    snippet = str((preset or {}).get("desc_snippet") or "").strip()
    slots.append(font_desc or snippet or "bold clean sans-serif")

    weight = _WEIGHT_PHRASE.get(str(block.get("weight") or ""))
    if weight:
        slots.append(weight)

    case_phrase = _CASE_PHRASE.get(str(block.get("case") or ""))
    if case_phrase:
        slots.append(case_phrase)

    slots.append(_size_phrase_from_rect(block.get("rect")))

    color = norm_hex(block.get("color"))
    if color == "#FFFFFF" and not font_desc and block.get("font_preset_id") == "grotesque_black":
        slots.append("pure white lettering (#FFFFFF), uniform white fill")
    elif color:
        slots.append(f"{color} colored letters")

    legibility = block.get("legibility")
    if isinstance(legibility, dict):
        if legibility.get("outline"):
            oc = norm_hex(block.get("outline_color"))
            slots.append(f"with a {oc} outline" if oc else "with a thin dark outline")
        if legibility.get("solid_block"):
            pc = norm_hex(block.get("plate_color"))
            slots.append(
                f"on a solid {pc} color block behind the text" if pc
                else "on a solid color block behind the text"
            )
    # Rendering style (crisp / soft / blurry / glowing) is intentionally NOT
    # hardcoded — it comes from the font descriptor + the user's desc_override,
    # so a "soft blurry letters" override is never fought by a forced "crisp" hint.

    if has_cyrillic(str(block.get("text") or "")):
        slots.append("Cyrillic script, Russian text")

    if block.get("align") in ("left", "center", "right"):
        slots.append(block["align"] + "-aligned lettering")
    override = str(block.get("desc_override") or "").strip()
    if override:
        slots.append(override)

    return ", ".join(s for s in slots if s)


_VISUAL_ONLY_DESC = (
    "clean empty solid color banner reserved for text, flat fill, no lettering, "
    "leave clear for manual text overlay in post-production"
)


# --------------------------------------------------------------------------- #
# Element + caption construction
# --------------------------------------------------------------------------- #
def _build_element(block: dict, fonts_by_id: dict[str, dict]) -> dict | None:
    if not isinstance(block, dict):
        return None
    btype = str(block.get("type") or "obj")
    bbox = _bbox_from_block(block)
    palette = clean_palette(block.get("color_palette"), ELEMENT_PALETTE_CAP)

    is_text = btype == "text"
    visual_only = bool(block.get("visual_only"))

    if is_text and not visual_only:
        text = str(block.get("text") or "")
        text = _apply_case(text, str(block.get("case") or ""))
        if not text.strip():
            return None
        # Text element colors = text + outline + plate colors (the per-block
        # palette UI was replaced by these explicit color pickers).
        leg = block.get("legibility") if isinstance(block.get("legibility"), dict) else {}
        colors = [norm_hex(block.get("color"))]
        if leg.get("outline"):
            colors.append(norm_hex(block.get("outline_color")))
        if leg.get("solid_block"):
            colors.append(norm_hex(block.get("plate_color")))
        text_palette = clean_palette([c for c in colors if c], ELEMENT_PALETTE_CAP)
        # A verbatim desc keeps the palette it came with (see compose_text_desc).
        if str(block.get("raw_desc") or "").strip() and block.get("raw_palette"):
            text_palette = clean_palette(block.get("raw_palette"), ELEMENT_PALETTE_CAP)
        element: dict = {"type": "text"}
        if bbox is not None:
            element["bbox"] = bbox
        element["text"] = text
        element["desc"] = compose_text_desc(block, fonts_by_id)
        if text_palette:
            element["color_palette"] = text_palette
        return element

    # obj element (also the emit path for visual_only text blocks)
    if is_text and visual_only:
        desc = _VISUAL_ONLY_DESC
    else:
        desc = str(block.get("desc") or "").strip()
    if block.get("asset") and (not desc or desc == block["asset"].get("filename")):
        # Legacy drops stored the upload filename as the drawing instruction.
        desc = PLACED_IMAGE_DESC
    if not desc:
        return None
    element = {"type": "obj"}
    if bbox is not None:
        element["bbox"] = bbox
    element["desc"] = desc
    if palette:
        element["color_palette"] = palette
    return element


def _build_style_description(style: dict) -> dict | None:
    if not isinstance(style, dict):
        return None
    out: dict = {}
    aesthetics = str(style.get("aesthetics") or "").strip()
    lighting = str(style.get("lighting") or "").strip()
    medium = str(style.get("medium") or "").strip()
    photo = str(style.get("photo") or "").strip()
    art_style = str(style.get("art_style") or "").strip()
    palette = clean_palette(style.get("color_palette"), IMAGE_PALETTE_CAP)

    # Fold the user's lighting colors into the lighting prose (Ideogram has no
    # separate lighting-color field).
    light_pal = clean_palette(style.get("lighting_palette"), ELEMENT_PALETTE_CAP)
    if light_pal:
        hint = ", ".join(light_pal) + " colored light"
        lighting = f"{lighting}, {hint}" if lighting else hint

    if aesthetics:
        out["aesthetics"] = aesthetics
    if lighting:
        out["lighting"] = lighting
    # photo XOR art_style, decided by medium. Per the Ideogram 4 spec the key
    # order differs by type: photo -> (photo, medium); non-photo -> (medium,
    # art_style). See docs/prompting.md "Key order is strict".
    if medium == PHOTO_MEDIUM:
        if photo:
            out["photo"] = photo
        if medium:
            out["medium"] = medium
    else:
        if medium:
            out["medium"] = medium
        if art_style:
            out["art_style"] = art_style
    if palette:
        out["color_palette"] = palette  # last key
    return out or None


_MEDIUM_NOUNS = {
    "photograph": "A photograph",
    "illustration": "An illustration",
    "3d_render": "A 3D render",
    "painting": "A painting",
    "graphic_design": "A graphic design",
}


def _subject_phrase(desc: str) -> str:
    """The head of an object's desc: up to the first comma / semicolon / full stop."""
    head = re.split(r"[,;.]", str(desc or "").strip(), maxsplit=1)[0].strip()
    if head[:2] in ("A ", "An") or head[:4] == "The ":
        head = head[0].lower() + head[1:]
    return head


def _join_phrases(items: list[str]) -> str:
    if len(items) <= 1:
        return "".join(items)
    return ", ".join(items[:-1]) + " and " + items[-1]


def auto_high_level_description(elements: list[dict], style: dict | None) -> str:
    """One sentence about the scene, written from the layers that are there now.

    ⚠️ Used instead of an idea's own sentence once the layers left that idea
    behind (design ``hld_stale``, set by the editor). Owner's case, 05.10.2026:
    the "Berry Indulgence" idea says "a headline spelling 'SWEET' … and a clean
    buy-now button"; the headline was retyped as «Вкусняшка» and the price plate
    deleted, and Ideogram still drew a "BUY-NOW" plate (in Cyrillic: «ДУУ-HOW»)
    because the sentence kept asking for it. A generated sentence can only name
    what is on the artboard.
    """
    medium = str((style or {}).get("medium") or "").strip()
    noun = _MEDIUM_NOUNS.get(medium, "An image")
    subjects = [_subject_phrase(e.get("desc", "")) for e in elements if e.get("type") == "obj"]
    subjects = [s for s in subjects if s]
    texts = [str(e["text"]) for e in elements if e.get("type") == "text" and e.get("text")]
    quoted = _join_phrases([f"“{t}”" for t in texts])
    if subjects and texts:
        return f"{noun} of {_join_phrases(subjects)}, with the text {quoted}."
    if subjects:
        return f"{noun} of {_join_phrases(subjects)}."
    if texts:
        return f"{noun} with the text {quoted}."
    return ""


PLACED_IMAGE_DESC = "The placed image from the layout guide."


def character_groups(settings, blocks):
    """Group references by person and keep their original, one-based image slots."""
    groups = {}
    object_ids = {block.get("id") for block in blocks if block.get("type") == "obj" and not block.get("asset")}
    separate = settings.get("separateCharacters")
    for slot, photo in enumerate(settings.get("characterReferences") or [], 1):
        key = photo.get("characterId") or (slot if separate else 0)
        if key not in groups:
            groups[key] = {"slots": [], "layoutBlock": None, "number": photo.get("characterNumber") or len(groups) + 1,
                           "product": photo.get("referenceRole") == "product"}
        group = groups[key]
        group["slots"].append(slot)
        binding = photo.get("layoutBlock")
        if not group["layoutBlock"] and binding and binding in object_ids:
            group["layoutBlock"] = binding
    return list(groups.values())


def build_caption(design_json: str) -> tuple[str, str]:
    """Parse the editor state and return (compact_json_caption, aspect_ratio)."""
    aspect = DEFAULT_ASPECT_RATIO
    try:
        design = json.loads(design_json) if design_json else {}
    except Exception as exc:  # noqa: BLE001
        ts_logger.warning("%s Invalid design_json: %s", LOG_PREFIX, exc)
        return "", aspect
    if not isinstance(design, dict):
        return "", aspect

    raw_aspect = str(design.get("aspect_ratio") or "").strip()
    if valid_canvas_aspect(raw_aspect):
        aspect = raw_aspect

    fonts_by_id = _fonts_by_id()

    elements: list[dict] = []
    for block in design.get("blocks", []) or []:
        element = _build_element(block, fonts_by_id)
        if element is not None:
            elements.append(element)

    background = str(design.get("background") or "").strip()
    if not background and not design.get("background_explicit") and (design.get("hld_stale") is True or (
        design.get("hld_template_prompt") and design.get("high_level_description") == design["hld_template_prompt"]
    )):
        background = str(design.get("hld_template_background") or "").strip()
    # Fold the user's background colors into the background prose.
    bg_pal = clean_palette(design.get("background_palette"), ELEMENT_PALETTE_CAP)
    if bg_pal:
        hint = "dominant colors " + ", ".join(bg_pal)
        background = f"{background.rstrip('.')}, {hint}" if background else hint

    designer = (design.get("studio") or {}).get("modeSettings", {}).get("designer") or {}
    hld = str(design.get("high_level_description") or "").strip()
    if (design.get("hld_stale") and not design.get("separate_scene")
            and hld in ("", design.get("hld_template_background"), design.get("hld_template_prompt"), design.get("hld_brief_v"))):
        # The idea's sentence describes layers that were deleted or rewritten.
        hld = auto_high_level_description(elements, None if designer.get("imageStyle") else design.get("style"))
    style_description = _build_style_description(design.get("style"))
    if designer.get("imageStyle"):
        from ._image_styles import style_prompt, styled_description
        style_description = styled_description(style_prompt(designer), style_description)

    # Nothing meaningful designed yet -> emit empty string (downstream no-op).
    # Includes style so a style-only design isn't silently dropped.
    if not elements and not background and not hld and not style_description:
        return "", aspect

    # Editor-state fields intentionally NOT in the caption: version/language/
    # layout_id (editor metadata), megapixels (consumed by dims_from_design, not
    # here), ref/ref_cleared (preview underlay), style.preset_id & style.font_preset_id and
    # block.role (JS canvas-preview / new-block defaults only). Per-block
    # font_preset_id IS consumed, via compose_text_desc.
    caption: dict = {}
    if hld:  # optional per the spec — omit rather than emit an empty string
        caption["high_level_description"] = hld
    if style_description:
        caption["style_description"] = style_description
    # Omit empty background / elements (and the whole block when both are empty)
    # rather than leaking "background":"" / "elements":[] into the prompt.
    comp: dict = {}
    if background or "hld_template_prompt" in design:
        comp["background"] = background
    if elements or "hld_template_prompt" in design:
        comp["elements"] = elements
    if comp:
        caption["compositional_deconstruction"] = comp

    if __package__:
        from ._layout_prompt import prepare_scene
    else:
        from _layout_prompt import prepare_scene
    prepare_scene(caption, design)
    serialized = json.dumps(caption, separators=(",", ":"), ensure_ascii=False)
    return serialized, aspect


def valid_canvas_aspect(aspect: str) -> bool:
    if not re.fullmatch(r"[1-9]\d{0,5}x[1-9]\d{0,5}", aspect):
        return False
    ratio = aspect_ratio_value(aspect)
    return 1 / 6 <= ratio <= 6


def aspect_ratio_value(aspect: str) -> float:
    """Parse a 'WxH' aspect token into the float ratio W/H."""
    try:
        w_str, h_str = str(aspect or DEFAULT_ASPECT_RATIO).split("x")
        w, h = float(w_str), float(h_str)
        if w > 0 and h > 0:
            return w / h
    except (ValueError, TypeError):
        pass
    return 16.0 / 9.0


def dims_from_aspect_mp(aspect: str, megapixels) -> tuple[int, int]:
    """Compute (width, height) for ``aspect`` at the target megapixels, each
    rounded to a multiple of DIM_MULTIPLE (32) and >= DIM_MULTIPLE."""
    import math

    ratio = aspect_ratio_value(aspect)
    try:
        mp = float(megapixels)
    except (ValueError, TypeError):
        mp = DEFAULT_MEGAPIXELS
    mp = max(MIN_MEGAPIXELS, min(MAX_MEGAPIXELS, mp))
    total = mp * 1_000_000.0
    height = math.sqrt(total / ratio)
    width = height * ratio

    def _round32(value: float) -> int:
        return max(DIM_MULTIPLE, int(round(value / DIM_MULTIPLE)) * DIM_MULTIPLE)

    w, h = _round32(width), _round32(height)
    return min(w, 6 * h), min(h, 6 * w)


def dims_from_design(design_json: str) -> tuple[int, int]:
    """Resolve (width, height) from the design's aspect_ratio + megapixels."""
    try:
        design = json.loads(design_json) if design_json else {}
    except Exception:  # noqa: BLE001
        design = {}
    if not isinstance(design, dict):
        design = {}
    aspect = str(design.get("aspect_ratio") or DEFAULT_ASPECT_RATIO)
    if not valid_canvas_aspect(aspect):
        aspect = DEFAULT_ASPECT_RATIO
    return dims_from_aspect_mp(aspect, design.get("megapixels", DEFAULT_MEGAPIXELS))


# --------------------------------------------------------------------------- #
# Graph IMAGE -> input dir (best-effort preview underlay)
# --------------------------------------------------------------------------- #
GRAPH_REF_PREFIX = "ts_ideogram_studio_ref_"
# Only legacy node-ID previews expire. Content-addressed PNGs may be used
# by saved workflows long after their graph node has been removed.
_GRAPH_REF_TTL_SECONDS = 7 * 24 * 3600
_GRAPH_REF_NAME_RE = re.compile(r"^ts_ideogram_studio_ref_[0-9A-Za-z_-]+\.png$")


def _sanitize_node_id(node_id) -> str:
    return re.sub(r"[^0-9A-Za-z_-]", "_", str(node_id))[:64] or "node"


def cleanup_stale_graph_refs(now: float | None = None) -> int:
    """Expire only the old temporary graph previews, never workflow assets."""
    try:
        import folder_paths  # noqa: PLC0415

        input_dir = folder_paths.get_input_directory()
    except Exception as exc:  # noqa: BLE001
        ts_logger.debug("%s Graph-ref cleanup unavailable: %s", LOG_PREFIX, exc)
        return 0
    cutoff = (now if now is not None else time.time()) - _GRAPH_REF_TTL_SECONDS
    removed = 0
    try:
        names = os.listdir(input_dir)
    except OSError:
        return 0
    for name in names:
        if not _GRAPH_REF_NAME_RE.match(name):
            continue
        path = os.path.join(input_dir, name)
        try:
            if not os.path.isfile(path) or os.path.getmtime(path) > cutoff:
                continue
            os.remove(path)
            removed += 1
        except OSError as exc:
            ts_logger.debug("%s Could not remove stale graph ref %s: %s", LOG_PREFIX, name, exc)
    if removed:
        ts_logger.info("%s Removed %d stale graph reference(s) from the input dir.", LOG_PREFIX, removed)
    return removed


def _graph_pointer(node_id):
    import folder_paths

    directory = Path(folder_paths.get_system_user_directory("ts_ideogram")) / "graph_refs"
    key = sha256(str(node_id).encode()).hexdigest()
    return directory / (key + ".txt")


def _remember_graph_reference(node_id, filename):
    # The optional lookup endpoint needs a last-seen filename after restart.
    # Workflows retain their own immutable asset name, independent of this index.
    _GRAPH_REF_BY_NODE[str(node_id)] = filename
    try:
        pointer = _graph_pointer(node_id)
        pointer.parent.mkdir(parents=True, exist_ok=True)
        tmp = NamedTemporaryFile(dir=pointer.parent, delete=False)
        try:
            with tmp:
                tmp.write(filename.encode("ascii"))
            os.replace(tmp.name, pointer)
        finally:
            Path(tmp.name).unlink(missing_ok=True)
    except (OSError, AttributeError) as exc:
        ts_logger.warning("%s Could not persist graph preview index: %s", LOG_PREFIX, exc)


def save_graph_reference(image_tensor, node_id) -> str | None:
    """Save the first frame of a graph IMAGE tensor into the input dir so the
    editor can show it as a reference underlay. Best-effort; returns the
    filename (in the input dir) or None.
    """
    if image_tensor is None:
        return None
    try:
        import folder_paths  # noqa: PLC0415
        import numpy as np  # noqa: PLC0415 - lazy, optional at import time
        from PIL import Image  # noqa: PLC0415
    except Exception as exc:  # noqa: BLE001
        ts_logger.debug("%s Graph-ref save unavailable: %s", LOG_PREFIX, exc)
        return None
    try:
        tensor = image_tensor
        if hasattr(tensor, "ndim") and tensor.ndim == 4:
            tensor = tensor[0]
        array = tensor.detach().cpu().numpy() if hasattr(tensor, "detach") else np.asarray(tensor)
        array = np.clip(np.rint(array * 255.0), 0, 255).astype("uint8")
        if array.ndim == 3 and array.shape[2] == 1:
            array = array[:, :, 0]
        image = Image.fromarray(array)
        digest = sha256(str(array.shape).encode() + array.tobytes()).hexdigest()
        filename = f"ts_ideogram_asset_{digest}.png"
        out_path = os.path.join(folder_paths.get_input_directory(), filename)
        if not os.path.exists(out_path):
            image.save(out_path)
        _remember_graph_reference(node_id, filename)
        return filename
    except Exception as exc:  # noqa: BLE001
        ts_logger.warning("%s Failed to save graph reference: %s", LOG_PREFIX, exc)
        return None


def get_graph_reference(node_id) -> str | None:
    """Resolve the latest graph preview, including legacy node-ID files."""
    try:
        import folder_paths

        root = Path(folder_paths.get_input_directory())
        filename = _GRAPH_REF_BY_NODE.get(str(node_id))
        if not filename:
            try:
                filename = _graph_pointer(node_id).read_text("ascii")
            except (OSError, UnicodeError, AttributeError):
                filename = None
        if filename and re.fullmatch(r"ts_ideogram_asset_[0-9a-f]{64}\.png", filename):
            return filename if (root / filename).is_file() else None
        legacy = f"{GRAPH_REF_PREFIX}{_sanitize_node_id(node_id)}.png"
        if (root / legacy).is_file():
            return legacy
    except Exception:  # noqa: BLE001 - keep the preview aid best-effort
        return None
    return None


# --------------------------------------------------------------------------- #
# API routes
# --------------------------------------------------------------------------- #
def _preset_catalog():
    from ._image_styles import style_catalog
    return {
        **style_catalog(),
        "layouts": load_layouts(), "styles": load_styles(), "fonts": load_fonts(),
        "aspect_ratios": ASPECT_RATIOS, "default_aspect_ratio": DEFAULT_ASPECT_RATIO,
    }


def register_routes() -> None:
    global _ROUTES_REGISTERED
    if _ROUTES_REGISTERED:
        return
    try:
        from aiohttp import web  # noqa: PLC0415
        from server import PromptServer  # noqa: PLC0415
        instance = PromptServer.instance
        if instance is None:
            raise RuntimeError("PromptServer.instance is None")
        raw_routes = instance.routes
    except Exception as exc:  # noqa: BLE001
        ts_logger.warning("%s API routes disabled: %s", LOG_PREFIX, exc)
        return

    routes = raw_routes
    _ROUTES_REGISTERED = True

    # One sweep per process start: reclaim graph-reference PNGs left behind by
    # deleted nodes (cheap single-directory scan, best-effort).
    cleanup_stale_graph_refs()

    @routes.get("/ts_ideogram_studio/presets")
    async def _presets(_request):
        return web.json_response(await asyncio.to_thread(_preset_catalog))

    @routes.get("/ts_ideogram_studio/graph_ref")
    async def _graph_ref(request):
        node_id = request.query.get("node_id", "")
        filename = await asyncio.to_thread(get_graph_reference, node_id)
        return web.json_response({"filename": filename} if filename else {})

    @routes.post("/ts_ideogram_studio/layer")
    async def _layer(request):
        from ._studio_artwork import preview
        try:
            payload = await request.json()
            if not isinstance(payload, dict):
                raise ValueError()
            data = await asyncio.to_thread(preview, payload)
        except (ValueError, KeyError, TypeError, OSError, StopIteration, ImportError, OverflowError):
            return web.Response(status=400)
        return web.Response(body=data, content_type="image/png", headers={"Cache-Control":"no-store"})

    @routes.post("/ts_ideogram_studio/preview")
    async def _preview(request):
        """Read-only caption preview for the editor's JSON panel."""
        from urllib.parse import urlsplit

        site = request.headers.get("Sec-Fetch-Site", "").lower()
        origin = request.headers.get("Origin", "")
        try:
            remote_origin = origin and urlsplit(origin).netloc.lower() != request.host.lower()
        except ValueError:
            remote_origin = True
        if site == "cross-site" or remote_origin:
            return web.Response(status=403)
        try:
            payload = await request.json()
        except Exception:  # noqa: BLE001
            return web.Response(status=400)
        design_json = payload.get("design_json", "") if isinstance(payload, dict) else ""
        dj = design_json if isinstance(design_json, str) else ""
        caption, aspect = build_caption(dj)
        width, height = dims_from_design(dj)
        return web.json_response({"json_prompt": caption, "aspect_ratio": aspect, "width": width, "height": height})


# --------------------------------------------------------------------------- #
# Standalone self-test:  python _ideogram_helpers.py
# --------------------------------------------------------------------------- #
def _self_test() -> None:
    failures = 0

    def check(name, cond):
        nonlocal failures
        status = "ok" if cond else "FAIL"
        if not cond:
            failures += 1
        print(f"[{status}] {name}")

    # bbox y-first canonical fixture
    bbox = frac_to_bbox(0.642, 0.055, 0.295, 0.945)
    check(f"frac_to_bbox -> {bbox} == [55,642,1000,937]", bbox == [55, 642, 1000, 937])

    # clamp + min<max degenerate rect
    tiny = frac_to_bbox(0.999, 0.999, 0.0005, 0.0005)
    check(f"degenerate bbox keeps min<max ({tiny})", tiny[0] < tiny[2] and tiny[1] < tiny[3])

    # hex
    check("norm_hex lowercase->upper", norm_hex("#ffe000") == "#FFE000")
    check("norm_hex shorthand invalid", norm_hex("#fff") is None)
    check("clean_palette caps at 5", len(clean_palette([f"#{i:02X}0000" for i in range(10)], 5)) == 5)

    # cyrillic detection
    check("has_cyrillic russian", has_cyrillic("СРОЧНО") is True)
    check("has_cyrillic latin", has_cyrillic("URGENT") is False)

    # full caption build
    design = {
        "aspect_ratio": "16x9",
        "high_level_description": "test thumbnail",
        "background": "dark navy gradient",
        "style": {
            "medium": "graphic_design",
            "aesthetics": "bold punchy",
            "lighting": "bright key",
            "art_style": "flat vector",
            "photo": "should be dropped",
            "color_palette": ["#0b1020", "#ffd500", "bad"],
        },
        "blocks": [
            {
                "type": "text", "rect": {"x": 0.04, "y": 0.12, "w": 0.5, "h": 0.3},
                "text": "срочно", "font_preset_id": "grotesque_black",
                "weight": "Bold", "case": "UPPERCASE",
                "legibility": {"outline": True, "solid_block": True},
                "color": "#ffe000", "outline_color": "#000000", "plate_color": "#101010",
            },
            {
                "type": "obj", "rect": {"x": 0.6, "y": 0.1, "w": 0.35, "h": 0.85},
                "desc": "shocked creator face on the right",
            },
            {
                "type": "text", "visual_only": True,
                "rect": {"x": 0.1, "y": 0.7, "w": 0.5, "h": 0.15},
                "text": "Длинный текст",
            },
        ],
    }
    caption_str, aspect = build_caption(json.dumps(design))
    caption = json.loads(caption_str)
    check("aspect parsed", aspect == "16x9")
    check("high_level_description present", "high_level_description" in caption)
    check(
        "top-level key order",
        list(caption.keys()) == ["high_level_description", "style_description", "compositional_deconstruction"],
    )
    sd = caption["style_description"]
    check("photo dropped for non-photograph medium", "photo" not in sd and "art_style" in sd)
    check("image palette uppercased + filtered", sd["color_palette"] == ["#0B1020", "#FFD500"])
    check("color_palette is last key in style_description", list(sd.keys())[-1] == "color_palette")
    # Ideogram 4 spec: non-photo key order is aesthetics, lighting, MEDIUM, art_style, palette.
    check("non-photo style key order (medium before art_style)",
          list(sd.keys()) == ["aesthetics", "lighting", "medium", "art_style", "color_palette"])
    # ...and the photo path swaps to aesthetics, lighting, PHOTO, medium, palette.
    photo_sd = json.loads(build_caption(json.dumps({
        "background": "studio", "blocks": [],
        "style": {"medium": "photograph", "aesthetics": "a", "lighting": "l",
                  "photo": "85mm f/1.4", "color_palette": ["#000000"]},
    }))[0])["style_description"]
    check("photo style key order (photo before medium)",
          list(photo_sd.keys()) == ["aesthetics", "lighting", "photo", "medium", "color_palette"])
    els = caption["compositional_deconstruction"]["elements"]
    check("three elements built", len(els) == 3)
    t0 = els[0]
    check("text literal uppercased", t0["text"] == "СРОЧНО")
    check("text element key order", list(t0.keys()) == ["type", "bbox", "text", "desc", "color_palette"])
    check("bbox y-first in element", t0["bbox"] == frac_to_bbox(0.04, 0.12, 0.5, 0.3))
    check("cyrillic hint in desc", "Cyrillic script" in t0["desc"])
    check("desc snippet is first slot", t0["desc"].startswith(_fonts_by_id()["grotesque_black"]["desc_snippet"]))
    check("size derived from drawn rect (h=0.3 -> hero)", "huge dominant hero headline" in t0["desc"])
    check("outline color folded into desc", "with a #000000 outline" in t0["desc"])
    check("plate color folded into desc", "on a solid #101010 color block behind the text" in t0["desc"])
    check("text palette = text + outline + plate", t0["color_palette"] == ["#FFE000", "#000000", "#101010"])
    check("visual_only text became obj placeholder", els[2]["type"] == "obj" and "text" not in els[2])
    check("ensure_ascii=False keeps Cyrillic literal", "СРОЧНО" in caption_str)

    print("-" * 40)
    print("ALL PASSED" if failures == 0 else f"{failures} FAILURE(S)")
    raise SystemExit(1 if failures else 0)


if __name__ == "__main__":
    _self_test()

