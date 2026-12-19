"""Native Ideogram 4.6 inference used by the standalone designer."""

import json
import math
import re
from collections import OrderedDict
from contextlib import contextmanager
from datetime import datetime
from hashlib import sha256
from pathlib import Path
from threading import Lock
from uuid import uuid4
from weakref import ref

import folder_paths
import comfy.sample
import comfy.utils
import comfy.model_management
import latent_preview
import numpy as np
import torch
from ._edit_prompt import edit_caption, local_request
from ._image_styles import apply_style, style_prompt
from PIL import Image, ImageDraw, ImageOps
from PIL.PngImagePlugin import PngInfo
from comfy.cli_args import args
from scipy.ndimage import distance_transform_edt
from comfy.utils import common_upscale
from comfy_extras.nodes_custom_sampler import (
    BasicGuider,
    RandomNoise,
    KSamplerSelect,
)
from comfy_extras.nodes_edit_model import ReferenceMultiLatent
from comfy_extras.nodes_flux import EmptyFlux2LatentImage
from comfy_extras.nodes_ideogram4 import (
    Ideogram46MagicPrompt,
    Ideogram46Snapback,
    ideogram4_sigmas,
)
from comfy_extras.nodes_mask import ImageCompositeMasked
from ._quality import sampling_profile
from ._layout_prompt import catalog_scene, integrate_catalog_scene, protect_caption, LAYOUT_SYSTEM, refine_layout

from ._ideogram_helpers import character_groups, frac_to_bbox


def asset_path(ref):
    root = Path(folder_paths.get_input_directory()).resolve()
    path = (root / ref.get("subfolder", "") / ref["filename"]).resolve()
    if not path.is_relative_to(root) or ref.get("type", "input") != "input":
        raise ValueError("Expected an uploaded input image.")
    return path


def load_asset(ref):
    path = asset_path(ref)
    with Image.open(path) as im:
        im = ImageOps.exif_transpose(im)
        im = im.convert(
            "RGBA" if "A" in im.getbands() or "transparency" in im.info else "RGB"
        )
        return torch.from_numpy(np.array(im)).float().unsqueeze(0) / 255


def resize(image, w, h):
    if tuple(image.shape[1:3]) == (h, w):
        return image
    return common_upscale(image.movedim(-1, 1), w, h, "lanczos", "disabled").movedim(
        1, -1
    )


REFERENCE_LEVELS = (0.5, 1, 2, 4, 16)
REFERENCE_TOKEN_LIMIT = 20480
MAX_REFERENCE_IMAGES = 5


def resize_edit(image, w, h):
    """Use the same pixel-centre convention in both directions, without byte conversion."""
    if tuple(image.shape[1:3]) == (h, w):
        return image
    return torch.nn.functional.interpolate(
        image.movedim(-1, 1).float(), size=(h, w), mode="bicubic",
        align_corners=False, antialias=True,
    ).clamp_(0, 1).movedim(1, -1)


def reference_sizes(sizes, level, token_limit=REFERENCE_TOKEN_LIMIT):
    """Allocate 32px tiles, reserving a valid minimum for every input."""
    levels = level if isinstance(level, list) else [level] * len(sizes)
    plans = []
    for (w, h), limit in zip(sizes, levels, strict=True):
        level = limit if limit in REFERENCE_LEVELS or limit == 3 else 1
        ratio = w / h
        if not 1 / 6 <= ratio <= 6:
            raise ValueError("Crop the reference to an aspect ratio between 1:6 and 6:1.")
        minimum = math.ceil(8 * max(ratio, 1 / ratio)) * 8
        desired = max(minimum, min(w * h / 1024, level * 1024))
        plans.append((ratio, minimum, desired))
    available = token_limit - sum(m for _, m, _ in plans)
    if available < 0:
        raise ValueError("Too many references for the Ideogram 4.6 token budget.")
    sizes_out = [None] * len(plans)
    for remaining, index in enumerate(sorted(range(len(plans)), key=lambda i: plans[i][2] - plans[i][1])):
        ratio, minimum, desired = plans[index]
        extra = min(math.ceil(desired) - minimum, available // (len(plans) - remaining))
        budget = minimum + extra
        x = max(8, min(256, math.floor(math.sqrt(budget * ratio))))
        y = max(8, min(256, math.floor(math.sqrt(budget / ratio))))
        x, y = min(x, 6 * y), min(y, 6 * x)
        sizes_out[index] = (32 * x, 32 * y)
        available -= x * y - minimum
    return sizes_out


def brush_mask(strokes, w, h):
    mask = Image.new("L", (w, h))
    pen = ImageDraw.Draw(mask)
    for stroke in strokes:
        value = 0 if stroke.get("tool") == "erase" else 255
        points = [(round(x * (w - 1)), round(y * (h - 1))) for x, y in stroke["points"]]
        diameter = max(1, round(float(stroke["size"])))
        radius = (diameter - 1) / 2
        if len(points) > 1:
            pen.line(points, fill=value, width=diameter, joint="curve")
        if diameter == 1:
            pen.point(points, fill=value)
            continue
        for x, y in points:
            pen.ellipse((x - radius, y - radius, x + radius, y + radius), fill=value)
    return torch.from_numpy(np.asarray(mask).copy()).bool()[None, :, :, None]


def context_crop(area, width, height):
    """Preserve more context on small selections, shifting at frame edges."""
    x0, y0, x1, y1 = area
    span = max(x1 - x0, y1 - y0)
    fraction = span / max(width, height)
    pad = max(24, round(span * min(.6, max(.2, .28 + (.3 - fraction) * .65))))

    def bounds(lo, hi, limit):
        size = min(limit, hi - lo + 2 * pad)
        start = min(max(0, lo - pad), limit - size)
        return start, start + size

    left, right = bounds(x0, x1, width)
    top, bottom = bounds(y0, y1, height)
    return left, top, right, bottom


def edit_feather(selection, pixels_per_model_pixel):
    """Keep the original pixels beyond the brush selection."""
    selected = selection[0, ..., 0].cpu().numpy()
    if selected.all():
        return selection[..., 0].float()
    inside = distance_transform_edt(selected)
    feather = min(max(3, math.ceil(32 * pixels_per_model_pixel)), 24, inside.max())
    # Keep one-pixel strokes visible while smoothly protecting larger boundaries.
    t = np.clip((inside - .5) / max(.5, feather - .5), 0, 1)
    alpha = (t*t*(3 - 2*t)).astype(np.float32)
    return torch.from_numpy(alpha)[None]


LAYOUT_SYSTEM_PROMPT = (
    "You reconstruct visible designs as editable layers. Inspect the entire image, including "
    "small side columns, footers, badges and illustrations. Output one JSON array only. "
    "Each layer has a short label and bbox_2d [left,top,right,bottom] in normalized 0..1000 "
    "coordinates measured from the top left of the whole image. Fit each box tightly to "
    "its own layer. Text layers also have a text field with the exact visible characters, "
    "original script, capitalization and punctuation. Preserve separate lines and columns. "
    "Artwork layers have no text field. Include only visible content. Omit the full-page "
    "background and illegible words. Return [] when there are no matching layers."
)
LAYOUT_TASK = (
    "Locate and transcribe every legible line of text, including small subtitles, numbers "
    "inside shapes and text printed on illustrations. One entry per physical line, one "
    "line per column. Do not combine lines into paragraphs or box surrounding panels. "
    'Use {"label":"text","text":"exact visible words","bbox_2d":[left,top,right,bottom]} '
    "for each line. Include no artwork in this pass."
)
ARTWORK_TASK = (
    "Locate non-text artwork only. Identify depicted subjects, illustrations, photographs, "
    "icons, panels and badges by their visible appearance. A colored badge behind a number "
    "is a shape. Omit letters, numbers, lines of text and the full page."
)


def grounded_layers(clip, image, instruction):
    tokens = clip.tokenize(
        instruction, system_prompt=LAYOUT_SYSTEM_PROMPT, images=[image[..., :3]], min_length=1, thinking=False
    )
    answer = clip.decode(clip.generate(tokens, do_sample=False, max_length=2048)).split(
        "</think>"
    )[-1]
    start = answer.find("[")
    elements = []
    if start >= 0:
        try:
            entries, _ = json.JSONDecoder().raw_decode(answer[start:])
        except json.JSONDecodeError:
            return []
        for item in entries:
            if not isinstance(item, dict):
                continue
            box = item.get("bbox_2d")
            if not isinstance(box, list) or len(box) != 4:
                continue
            try:
                x0, y0, x1, y1 = [max(0, min(1000, round(float(n)))) for n in box]
            except (TypeError, ValueError, OverflowError):
                continue
            if x1 <= x0 or y1 <= y0:
                continue
            text = str(item.get("text") or "").strip()
            element = {"type": "text" if text else "obj", "bbox": [y0, x0, y1, x1]}
            if text:
                element["text"] = text
            element["desc"] = str(item.get("label") or text)
            elements.append(element)
    return elements


def recognize(clip, image, level=1):
    h, w = image.shape[1:3]
    scale = min(1.0, math.sqrt((level if level in REFERENCE_LEVELS else 1) * 1024**2 / (w*h)))
    image = resize(image, max(1, round(w*scale)), max(1, round(h*scale)))
    graphics = grounded_layers(clip, image, ARTWORK_TASK)
    lines = grounded_layers(clip, image, LAYOUT_TASK)
    elements = [item for item in graphics if item["type"] == "obj"]
    elements.extend(item for item in lines if item["type"] == "text")
    if not elements:
        raise ValueError("The vision encoder returned no positioned layers.")
    return json.dumps(
        {
            "aspect_ratio": f"{w}:{h}",
            "compositional_deconstruction": {"elements": elements},
        },
        ensure_ascii=False,
    )


_MAGIC_PROMPT_CACHE_SIZE = 32
_magic_prompt_cache = OrderedDict()
_magic_prompt_cache_lock = Lock()
_portrait_cache = OrderedDict()
_reference_cache = OrderedDict()
_reference_cache_limit = 96 * 1024 * 1024
_reference_lock = Lock()


def prepare_references(inputs, photos, level, *, working_mp=1, artwork=False, edit_size=None):
    """Cache only resized CPU images. Recompute the size budget for every set."""
    sizes = [(im.shape[2], im.shape[1]) for im in inputs]
    sources = []
    for photo in photos:
        path = asset_path(photo)
        stat = path.stat()
        with Image.open(path) as im:
            w, h = im.size
            if im.getexif().get(274) in (5, 6, 7, 8):
                w, h = h, w
        sizes.append((w, h))
        sources.append((path, stat.st_mtime_ns, stat.st_size, stat.st_ino))
    if level == "auto":
        # A cropped edit source needs the full sampling resolution. Retain
        # print detail on mockups and share the portrait budget across views.
        views = [p.get("characterId") for p in photos]
        budgets = [min(4, max(1, round(working_mp)))] * len(inputs)
        for person in views:
            portrait_mp = .5 if views.count(person) >= 3 else 1
            budgets.append(4 if artwork else portrait_mp if person else 2)
        level = budgets
    if edit_size:
        # The edit source must occupy exactly the sampling grid. Only auxiliary
        # photos may use a lower resolution or share the remaining tile budget.
        w, h = edit_size
        inputs = [resize_edit(inputs[0][..., :3], w, h)]
        rest = level[1:] if isinstance(level, list) else level
        plan = [edit_size] + reference_sizes(sizes[1:], rest, REFERENCE_TOKEN_LIMIT - w*h//1024)
    else:
        plan = reference_sizes(sizes, level)
    result = [resize(im[..., :3], *size) for im, size in zip(inputs, plan)]
    for photo, source, size in zip(photos, sources, plan[len(inputs):]):
        key = (source, size)
        with _reference_lock:
            cached = _reference_cache.get(key)
            if cached is not None:
                _reference_cache.move_to_end(key)
        if cached is None:
            cached = resize(load_asset(photo)[..., :3], *size).contiguous()
            if cached.nbytes <= _reference_cache_limit:
                with _reference_lock:
                    _reference_cache[key] = cached
                    while sum(t.nbytes for t in _reference_cache.values()) > _reference_cache_limit:
                        _reference_cache.popitem(last=False)
        result.append(cached)
    return result


def reference_fingerprint(image):
    pixels = image.detach().cpu().contiguous().view(torch.uint8).numpy()
    return tuple(image.shape), image.dtype, sha256(memoryview(pixels)).digest()


def enhance_prompt(clip, prompt, seed, width, height, refs, *, mode):
    # The lock controls seed selection only. An unlocked run can be locked
    # afterwards and reused with a different diffusion profile.
    fingerprints = tuple(reference_fingerprint(image) for image in refs)
    divisor = math.gcd(width, height)
    ratio = None if refs else (width // divisor, height // divisor)
    key = (id(clip), mode, prompt, seed, ratio, fingerprints)
    with _magic_prompt_cache_lock:
        cached = _magic_prompt_cache.get(key)
        if cached is not None and cached[0]() is clip:
            _magic_prompt_cache.move_to_end(key)
            return cached[1]

    caption = _run_magic_prompt(clip, prompt, seed, width, height, refs)
    with _magic_prompt_cache_lock:
        _magic_prompt_cache[key] = (ref(clip), caption)
        _magic_prompt_cache.move_to_end(key)
        if len(_magic_prompt_cache) > _MAGIC_PROMPT_CACHE_SIZE:
            _magic_prompt_cache.popitem(last=False)
    return caption


@contextmanager
def prompt_progress(limit, passes):
    from time import monotonic
    from comfy.text_encoders.token_stream import stream_generated_tokens
    from comfy_execution.utils import get_executing_context
    from server import PromptServer

    context = get_executing_context()
    server = PromptServer.instance
    phase, previous, next_update = 1, 0, 0.0

    def publish(ids):
        nonlocal phase, previous, next_update
        count = len(ids)
        if count < previous:
            phase += 1
            next_update = 0.0
        previous = count
        now = monotonic()
        if context and now >= next_update:
            server.send_sync("ts_ideogram_magic_progress", {
                "prompt_id": context.prompt_id, "node": context.node_id, "tokens": count,
                "limit": limit, "pass": phase, "passes": passes,
            }, server.client_id)
            next_update = now + .1

    publish([])
    with stream_generated_tokens(publish):
        yield


# English "blue" covers two distinct Russian colours. Resolve only an
# unambiguous light-blue request, without rewriting copy or rerolling the scene.
_LIGHT_BLUE = re.compile(r"(?<!-)\bголуб(?:ой|ая|ое|ую|ые|ого|ому|ым|ом|ых|ыми|ою)\b(?!-)", re.I)
_OTHER_BLUE = re.compile(r"\b(?:син(?:ий|яя|ее|ие|юю|его|ему|им|ем|ей|их|ими)|кобальт\w*|индиго|blue|navy|cobalt)\b|#[0-9a-f]{6}", re.I)
_BLUE_TRANSLATION = re.compile(r"\b(?:cobalt|deep|navy|dark|royal|midnight)[ -]blue\b", re.I)


def preserve_shade(prompt, enhanced):
    if prompt.lstrip().startswith("{") or not _LIGHT_BLUE.search(prompt):
        return enhanced
    prose = re.sub(r""""[^"]*"|«[^»]*»|“[^”]*”|‘[^’]*’|'[^']*'""", "", prompt)
    if not _LIGHT_BLUE.search(prose) or _OTHER_BLUE.search(prose):
        return enhanced
    caption = json.loads(enhanced)
    comp = caption.get("compositional_deconstruction", {})
    fields = [(caption, "high_level_description"), (comp, "background")]
    fields.extend((element, "desc") for element in comp.get("elements", []) if element.get("type") == "obj")
    for item, field in fields:
        if isinstance(item.get(field), str):
            item[field] = _BLUE_TRANSLATION.sub("light sky blue", item[field])
    return json.dumps(caption, ensure_ascii=False, separators=(",", ":"))


def _run_magic_prompt(clip, prompt, seed, width, height, refs):
    limit = 2048
    with prompt_progress(limit, 1 if refs else 2):
        return Ideogram46MagicPrompt.execute(
            clip, prompt, seed, width, height, max_length=limit,
            images={f"image{i + 1}": img[..., :3] for i, img in enumerate(refs)},
        )[0]


def ordered_portraits(photos, prompt, offset, designer=False):
    """Keep alternate views together while preserving stored image links."""
    order = {}
    for index, photo in enumerate(photos):
        order.setdefault(photo.get("characterId") or index, []).append(index)
    indices = [index for batch in order.values() for index in batch]
    if indices == list(range(len(photos))):
        return photos, prompt
    slots = {old + offset + 1: new + offset + 1 for new, old in enumerate(indices)}

    def remap(match):
        slot = int(match[1])
        return f"image {slots.get(slot, slot)}"

    if designer:
        layout = json.loads(prompt)
        if "high_level_description" in layout:
            layout["high_level_description"] = re.sub(r"\bimage ([1-5])\b", remap, layout["high_level_description"], flags=re.I)
        prompt = json.dumps(layout, ensure_ascii=False)
    else:
        prompt = re.sub(r"\bimage ([1-5])\b", remap, prompt, flags=re.I)
    return [photos[index] for index in indices], prompt


def portrait_labels(clip, groups, refs, offset):
    """Disambiguate different people without inferring wardrobe or scene."""
    if len(groups) < 2:
        return {}
    labels = {}
    for group in groups:
        image = refs[group["slots"][0] - 1 + offset]
        h, w = image.shape[1:3]
        scale = min(1, 448 / max(w, h))
        thumb = resize(image, round(w * scale), round(h * scale))
        key = (id(clip), reference_fingerprint(thumb))
        with _reference_lock:
            cached = _portrait_cache.get(key)
            if cached is not None and cached[0]() is clip:
                _portrait_cache.move_to_end(key)
                labels[group["number"]] = cached[1]
                continue
        tokens = clip.tokenize(
            "Describe the main person using a short noun phrase in English, such as "
            "'blonde woman' or 'bearded man'. Use hair or facial features only. No articles or punctuation.",
            system_prompt="Return only two to six words identifying the visible subject.",
            images=[thumb], min_length=1, thinking=False,
        )
        answer = clip.decode(clip.generate(tokens, do_sample=False, max_length=20)).split("</think>")[-1]
        label = re.sub(r"^(the|an?) ", "", answer.strip(" \n.\"'").lower())
        if re.fullmatch(r"[a-z-]+(?: [a-z-]+){0,5}", label):
            labels[group["number"]] = label
            with _reference_lock:
                _portrait_cache[key] = (ref(clip), label)
                if len(_portrait_cache) > 64:
                    _portrait_cache.popitem(last=False)
    return labels


def enhance_layout_layers(clip, layout, seed, mockup, groups=(), refs=(), offset=0):
    portraits = {}
    groups = [g for g in groups if not g.get("product")]
    if not mockup and (len(groups) > 1 or any(g.get("auto") for g in groups)):
        for group in groups:
            image = refs[group["slots"][0] - 1 + offset]
            h, w = image.shape[1:3]
            scale = min(1, 448 / max(w, h))
            portraits[group["number"]] = resize(image, round(w * scale), round(h * scale))

    def generate(text):
        images = list(portraits.values())
        key = (id(clip), "layout", text, seed, tuple(map(reference_fingerprint, images)))
        with _magic_prompt_cache_lock:
            cached = _magic_prompt_cache.get(key)
            if cached and cached[0]() is clip:
                _magic_prompt_cache.move_to_end(key)
                return cached[1]
        tokens = clip.tokenize(text, system_prompt=LAYOUT_SYSTEM, images=images,
                               min_length=1, thinking=False)
        limit = min(8192, max(2048, len(text) + 256))
        with prompt_progress(limit, 1):
            answer = clip.decode(clip.generate(tokens, do_sample=False, seed=seed, max_length=limit)).split("</think>")[-1]
        with _magic_prompt_cache_lock:
            _magic_prompt_cache[key] = (ref(clip), answer)
            if len(_magic_prompt_cache) > _MAGIC_PROMPT_CACHE_SIZE:
                _magic_prompt_cache.popitem(last=False)
        return answer

    return refine_layout(layout, generate, mockup, portraits)


def classify_subject(clip, image, seed, locale):
    """Retry only ambiguous vision answers. Missing descriptions are not product evidence."""
    h, w = image.shape[1:3]
    scale = min(1, 448 / max(w, h))
    thumb = resize(image, round(w * scale), round(h * scale))
    key = (id(clip), "subject-type", reference_fingerprint(thumb))
    with _reference_lock:
        cached = _portrait_cache.get(key)
        if cached and cached[0]() is clip:
            return cached[1]
    tokens = clip.tokenize(
        "Is the main subject a person, a portrait or a humanoid character? Answer PERSON if yes, OBJECT otherwise.",
        system_prompt="Classify the picture. Reply with exactly one word: PERSON or OBJECT.",
        images=[thumb], min_length=1, thinking=False,
    )
    reply = clip.decode(clip.generate(tokens, do_sample=False, seed=seed, max_length=12)).split("</think>")[-1]
    match = re.search(r"\b(person|object)\b", reply, re.I)
    if not match:
        raise ValueError(
            "Не удалось определить тип референса. Выберите «Внешность» или «Форму и детали»."
            if str(locale).startswith("ru") else "Could not classify the reference. Choose Likeness or Shape & details."
        )
    label = "person" if match[1].lower() == "person" else "product"
    with _reference_lock:
        _portrait_cache[key] = (ref(clip), label)
        if len(_portrait_cache) > 64:
            _portrait_cache.popitem(last=False)
    return label


def classify_views(clip, layout, seed, photos, groups, refs, offset, enhance, mockup=False, locale="en"):
    """Reuse the same vision pass for subject type and prompt enhancement."""
    for group in groups:
        group["auto"] = photos[group["slots"][0] - 1].get("referenceRole") == "auto"
    infer = not mockup and any(g["auto"] for g in groups)
    if infer and len(groups) == 1 and not enhance:
        labels = {}
    elif enhance or infer:
        labels = enhance_layout_layers(clip, layout if enhance else {}, seed, mockup, groups, refs, offset)
    else:
        labels = portrait_labels(clip, [g for g in groups if not g["product"]], refs, offset)
    for group in groups:
        label = labels.get(group["number"], "")
        if group["auto"]:
            if not label:
                label = classify_subject(clip, refs[group["slots"][0] - 1 + offset], seed, locale)
                labels[group["number"]] = label
            product = label == "product"
            group["product"] = product
            for slot in group["slots"]:
                photos[slot - 1] = {**photos[slot - 1], "referenceRole":"product" if product else "character"}
        if group["product"] or label in ("product", "object"):
            labels.pop(group["number"], None)
    return labels


def reference_layout_instruction(layout, settings, blocks, photo_count, has_guide, labels=None):
    groups = character_groups(settings, blocks)
    artwork = next((b for b in blocks if b.get("role") == "mockup_art" and b.get("rect")), None)
    print_group = groups[0] if artwork and groups else None
    labels = labels or {}
    regions = {block["id"]: block["rect"] for block in blocks if block.get("id") and block.get("rect")}
    offset = int(has_guide)
    composition = layout.get("compositional_deconstruction", {})
    elements = composition.get("elements", [])
    bound_elements = set()
    # Distinct layers can share a rectangle. Match each emitted object once in layer order.
    by_block = {}
    unassigned = [e for e in elements if e.get("type") == "obj"]
    for block in blocks:
        rect = block.get("rect")
        if not rect or (block.get("type") != "obj" and not block.get("visual_only")):
            continue
        box = frac_to_bbox(rect["x"], rect["y"], rect["w"], rect["h"])
        match = next((i for i, e in enumerate(unassigned) if e.get("bbox") == box), None)
        if match is not None:
            by_block[block.get("id")] = unassigned.pop(match)
    changes = []

    def portrait_reference(match):
        slot = int(match[1])
        return f"image {slot + offset}" if slot <= photo_count else match[0]

    brief = re.sub(r"\bimage ([1-5])\b", portrait_reference, layout.get("high_level_description", ""), flags=re.IGNORECASE)
    character_labels = {}
    for group in groups:
        images = " and ".join(f"image {slot + offset}" for slot in group["slots"])
        subject = "product" if group["product"] else labels.get(group["number"], "person")
        character_labels[str(group["number"])] = images if print_group else f"the {subject} from {images}"

    def character_reference(match):
        return character_labels.get(match[1], match[0])

    brief = re.sub(r"@(?:character|персонаж|product|предмет|reference|референс) (\d+)\b", character_reference, brief, flags=re.IGNORECASE)
    if has_guide:
        changes.append({"type": "layout_reference", "desc": "Use image 1 as the spatial guide for the new composition."})
    if composition.get("background"):
        changes.append({"type": "background_variation", "desc": "Set the background to " + composition["background"]})
    preserved = []
    for index, group in enumerate(groups, 1):
        subject = character_labels[str(group["number"])]
        if print_group:
            rect = artwork["rect"]
            box = frac_to_bbox(rect["x"], rect["y"], rect["w"], rect["h"])
            bound_elements.add(id(by_block.get(artwork.get("id"))))
            changes.append({"type": "object_add", "desc": f"Fit the entire picture from {subject} onto the advertising surface {layout_position(box)}, edge to edge, as a flat print or screen image."})
            preserved.append({"type": "object_preservation", "desc": f"Keep the original composition, product shape, colors, logos and all lettering of {subject} intact."})
            continue
        if group["product"]:
            element = by_block.get(group["layoutBlock"])
            line = f"Use {subject} exactly once"
            if element:
                bound_elements.add(id(element))
                line += " " + layout_position(element["bbox"])
                if element["desc"] not in ("The supplied product.", "The subject from the assigned reference."):
                    line += ". " + element["desc"]
            line += (". Integrate the product into its surroundings with matching light and perspective. "
                     "Where it rests on a surface, align the surface with its base and add a contact shadow.")
            changes.append({"type": "object_add", "desc": line})
            preserved.append({"type":"object_preservation",
                              "desc": f"Preserve the distinctive shape, color, materials and markings of {subject}."})
            continue
        line = f"Place {subject}"
        preserved.append({"type": "character_reference:character_same",
                          "desc": f"Preserve the distinctive facial features of {subject}."})
        rect = regions.get(group["layoutBlock"])
        if rect:
            box = frac_to_bbox(rect["x"], rect["y"], rect["w"], rect["h"])
            line += " " + layout_position(box) + "."
            element = by_block.get(group["layoutBlock"])
            if element:
                direction = element["desc"].rstrip(". ")
                line += (" Recreate this scene exactly: " + direction + ". "
                         "Prioritize the specified action, pose and prop placement. "
                         "Use the described clothing and accessories instead of the original outfit. "
                         "Match all exposed skin, including the hands, to this character's face unless specified otherwise.")
                bound_elements.add(id(element))
        elif len(groups) > 1:
            x = round((index - 0.5) * 1000 / len(groups))
            line += " " + layout_position([500, x, 500, x]) + "."
        else:
            line += " in the scene."
        changes.append({"type": "character_reference:character_modify", "desc": line})
    for block in blocks:
        if not block.get("asset") or not has_guide:
            continue
        element = by_block.get(block.get("id"))
        if element is None:
            continue
        bound_elements.add(id(element))
        position = layout_position(element["bbox"])
        if block.get("scene_photo"):
            preserved.append({"type":"background_reference","desc":"Keep the photographic setting from image 1."})
            continue
        content = "isolated foreground subject" if block.get("removeBackground") else "placed image"
        if str(block.get("desc") or "").strip() not in ("", block["asset"].get("filename")):
            changes.append({"type": "object_modify",
                            "desc": f"Modify the {content} from image 1 {position}. " + element["desc"]})
        else:
            preserved.append({"type": "object_preservation",
                              "desc": f"Keep the {content} from image 1 {position}, preserving its shape, colors and details."})
    for element in elements:
        box = element.get("bbox", [])
        if id(element) in bound_elements:
            continue
        position = " " + layout_position(box) if box else ""
        if element["type"] == "text":
            description = element["desc"]
            # In instruction mode, headline size inferred only from height
            # competes with the horizontal bounds of inset text.
            if len(box) == 4 and min(box[1], 1000 - box[3]) >= 100:
                description = description.replace(
                    "large prominent headline", "medium-sized compact title with generous negative space on both sides", 1
                )
            changes.append({"type": "text_add", "desc": f'Add "{element["text"]}"{position}, {description}.'})
        else:
            changes.append({"type": "object_add", "desc": f'Render this layer once{position}: {element["desc"]}'})
    style = layout.get("style_description", {})
    style_text = ", ".join(value for value in (
        style.get("medium"), style.get("aesthetics"), style.get("lighting"), style.get("photo") or style.get("art_style"),
    ) if value)
    style_changes = [{"type": "style_transfer", "desc": "Use " + style_text}] if style_text else []
    if style.get("color_palette") and not print_group:
        style_changes.append({"type": "color_palette", "desc": "Use " + ", ".join(style["color_palette"])})
    if print_group:
        summary = f"Photograph a realistic advertising mockup displaying {character_labels[str(print_group['number'])]} exactly once. Change only the surroundings."
    elif groups:
        people = sum(not g["product"] for g in groups)
        count = "exactly one person" if people == 1 else f"exactly {people} distinct people, each appearing once"
        summary = (f"Create a new composition with {count}, using the assigned portraits for facial identity only."
                   if people else "Create a new composition using the supplied product references.")
        if people and people < len(groups):
            summary += " Match the assigned products to their own reference photos."
    else:
        summary = "Create a new composition using image 1 as the spatial guide."
    text_boxes = [e["bbox"] for e in elements if e.get("type") == "text" and e.get("bbox")]
    if text_boxes and not print_group:
        # Reserve a shared header or footer only when all copy fits there.
        if max(box[2] for box in text_boxes) <= 400:
            summary += " Reserve the top of the composition for all lettering, above the main subjects."
        elif min(box[0] for box in text_boxes) >= 600:
            summary += " Reserve the bottom of the composition for all lettering, below the main subjects."
    return {
        "high_level_instruction": f"{summary} {brief}".strip(),
        "content_change_instructions": changes,
        "content_that_stay_the_same": preserved,
        "style_change_instructions": style_changes,
        "style_that_stay_the_same": [],
    }


def layout_position(box):
    top, left, bottom, right = box
    x, y = round((left + right) / 20), round((top + bottom) / 20)
    horizontal = "left" if x < 42 else "right" if x > 58 else "center"
    vertical = "top" if y < 38 else "bottom" if y > 62 else "middle"
    if vertical == "middle":
        anchor = "in the center" if horizontal == "center" else f"on the viewer's {horizontal}"
    else:
        anchor = f"at the {vertical} {horizontal}"
    position = f"{anchor}, centered {x}% across and {y}% down the canvas"
    if right > left and bottom > top:
        position += f", filling a region {round((right-left)/10)}% wide and {round((bottom-top)/10)}% high"
    return position


def resolve_photo_groups(prompt, photos, first_slot, labels=None):
    """Resolve grouped views against the actual order passed to both encoders."""
    products = {str(p.get("characterNumber")) for p in photos if p.get("referenceRole") == "product"}
    groups = {}
    for slot, photo in enumerate(photos, first_slot):
        if photo.get("characterId") and photo.get("characterNumber"):
            groups.setdefault(str(photo["characterNumber"]), []).append(f"image {slot}")
    if not groups:
        return prompt
    names = {
        number: "the " + ("product" if number in products else (labels or {}).get(int(number), "person")) + " from " + " and ".join(images)
        for number, images in groups.items()
    }
    resolved = re.sub(r"@(?:character|персонаж|product|предмет|reference|референс) (\d+)\b", lambda m: names.get(m[1], m[0]), prompt, flags=re.I)
    notes = [
        ", ".join(images) + (" show different views of the same product." if number in products
                             else " show different views of the same person. Use them together for a single identity.")
        for number, images in groups.items() if len(images) > 1
    ]
    if len(groups) > 1:
        notes.insert(0, "Show each referenced subject once in a single composition.")
        notes.extend(name.capitalize() + "." for name in names.values() if name not in resolved)
    for number, name in names.items():
        if number in products:
            notes.append(f"Preserve the exact shape, color and details of {name}.")
        elif len(groups) == 1 and any(p.get("referenceRole") == "character" for p in photos):
            notes.append(f"Use {name} for identity. Follow the requested clothing, pose and lighting.")
    if notes and resolved.lstrip().startswith("{"):
        try:
            caption = json.loads(resolved)
        except ValueError:
            pass
        else:
            content = caption.get("instruction_caption", caption)
            field = "high_level_instruction" if content is not caption else "high_level_description"
            if isinstance(content, dict):
                content[field] = "\n".join([str(content.get(field, "")), *notes]).strip()
                return json.dumps(caption, ensure_ascii=False, separators=(",", ":"))
    return "\n".join([resolved, *notes])


def finish_edit(image, source, *, crop=None, mask=None, blend=None):
    """Keep the original canvas and mask boundaries independent of Snapback."""
    original = source.cpu()
    if crop:
        left, top, right, bottom = crop
        reference = original[:, top:bottom, left:right, :3]
    else:
        reference = original[..., :3]
    image = resize_edit(image, reference.shape[2], reference.shape[1])
    from ._edit_alignment import align_translation, align_texture
    image = align_translation(image, reference, mask)
    image = Ideogram46Snapback.execute(image, reference, 15, 8, 60, True, mask=mask)[0]
    if mask is None:
        image = align_texture(image, reference)
    if crop:
        # A wide dissolve across a replaced silhouette leaves a translucent
        # outline of the old subject. Narrow it only where the pixels changed
        # substantially. Uniform backgrounds retain the original soft blend.
        delta = (image - reference).abs().amax(dim=-1)
        contrast = ((delta - 0.08) / 0.24).clamp(0, 1)
        blend = torch.lerp(blend, 1 - (1 - blend).pow(6), contrast)
        image = ImageCompositeMasked.execute(original[..., :3], image, left, top, False, mask=blend)[0]
    if original.shape[-1] == 4:
        image = torch.cat((image[..., :3], original[..., 3:]), dim=-1)
    return image


def render(
    model, clip, magic_clip, vae, mode, prompt, source, settings, width, height, blocks,
    *, conditioning_text=None,
):
    quality, steps, model_input = sampling_profile(settings)
    seed = int(settings.get("seed", 42))
    refs = []
    mask = crop = None
    typeset = []
    has_proof = anchored = False
    reserve = ""
    key = {"designer": "characterReferences", "edit": "references", "prompt": "promptReferences"}[mode]
    photos, prompt = ordered_portraits(list(settings.get(key) or []), prompt, int(mode == "edit"), mode == "designer")
    artwork = next((b for b in blocks if b.get("role") == "mockup_art" and b.get("rect")), None) if mode == "designer" else None
    if artwork and photos:
        # A mockup has one print surface. Keep other choices in the workflow only.
        selected = next((photo for photo in photos if photo.get("layoutBlock") == artwork["id"]), photos[0])
        photos = [selected]
    placed = mode == "designer" and any(b.get("type") == "obj" and b.get("asset") for b in blocks)
    if placed and len(photos) >= MAX_REFERENCE_IMAGES:
        if str(settings.get("locale", "")).startswith("ru"):
            raise ValueError("Слои изображений занимают одно место. Оставьте до четырёх фотографий персонажей.")
        raise ValueError("Placed images share one guide slot. Keep up to four character photos.")
    count = len(photos) + int(mode == "edit")
    if count > MAX_REFERENCE_IMAGES:
        raise ValueError(f"Ideogram supports up to 5 reference images ({count} supplied, including the Edit source or layout guide).")
    if mode == "edit":
        if source is None:
            raise ValueError("Choose a source image for editing.")
        h, w = source.shape[1:3]
        from ._ideogram_helpers import dims_from_aspect_mp
        edit_source = source
        if settings.get("strokes"):
            mask = brush_mask(settings["strokes"], w, h)
            area = Image.fromarray(mask[0, :, :, 0].numpy()).getbbox()
            if not area:
                if str(settings.get("locale", "")).startswith("ru"):
                    raise ValueError("Маска полностью стёрта. Выделите область или очистите маску для правки всего кадра.")
                raise ValueError("Empty mask. Paint an area or clear the mask to edit the entire image.")
            crop = context_crop(area, w, h)
            left, top, right, bottom = crop
            edit_source = source[:, top:bottom, left:right]
        ch, cw = edit_source.shape[1:3]
        width, height = dims_from_aspect_mp(f"{cw}x{ch}", settings.get("workingMP", 1.048576))
        refs = [edit_source]
    if mode == "designer":
        # Placed images and bound portraits share a single, ordered canvas.
        guide = None
        if settings.get("exactType") and not artwork and not conditioning_text:
            from ._studio_artwork import compose_plan
            typeset = compose_plan(blocks, width, height)
        samples = settings.get("proofObjects") or {}
        catalog = not artwork and catalog_scene(blocks, settings)
        backdrop = None
        preset = settings.get("proofBackdrop")
        if catalog and isinstance(preset, dict) and preset.get("description"):
            background = json.loads(prompt or "{}").get("compositional_deconstruction", {}).get("background")
            if background == preset["description"]:
                backdrop = preset.get("name")
        use_proof = settings.get("visualGuide") and not artwork
        if (placed or (use_proof and (photos or samples))) and count < MAX_REFERENCE_IMAGES:
            from ._studio_artwork import composition_guide
            guide = composition_guide(blocks, photos if not artwork else [], width, height,
                                      settings.get("proofBackground") if use_proof else None,
                                      not typeset and use_proof, samples if use_proof else {}, backdrop=backdrop)
            has_proof = guide is not None
        if guide is not None:
            refs = [guide]
        if photos and not prompt:
            prompt = '{"high_level_description":"Portrait of the referenced person."}'
    refs = prepare_references(refs, photos, settings.get("referenceMP", "auto"),
                              working_mp=width * height / 1024**2, artwork=bool(artwork),
                              edit_size=(width, height) if mode == "edit" else None)
    enhance = settings.get("enhance")
    if enhance and mode != "designer" and magic_clip is None:
        raise ValueError("Connect magic_clip to use Magic Prompt.")
    if mode == "designer":
        layout = json.loads(prompt or "{}")
        settings = {**settings, "characterReferences": photos}
        groups = character_groups(settings, blocks) if refs and not artwork else []
        labels = classify_views(clip, layout, seed, photos, groups, refs, int(guide is not None),
                                enhance, bool(artwork and photos), settings.get("locale"))
        portraits = [g for g in groups if not g["product"]]
        if enhance:
            prompt = json.dumps(layout, ensure_ascii=False, separators=(",", ":"))
        if catalog:
            integrate_catalog_scene(layout)
            prompt = json.dumps(layout, ensure_ascii=False, separators=(",", ":"))
        if typeset:
            from ._studio_artwork import reserve_space
            reserve = reserve_space(layout,typeset,width,height)
            if reserve and not refs:
                layout["high_level_description"] = (layout.get("high_level_description","") + " " + reserve).strip()
                prompt = json.dumps(layout, ensure_ascii=False, separators=(",", ":"))
    if mode == "designer" and refs:
        instruction = reference_layout_instruction(layout, settings, blocks, len(photos), guide is not None, labels)
        if has_proof and not placed:
            instruction["content_change_instructions"][0]["desc"] = (
                "Use image 1 for positions and proportions only. Replace the flat background with the described scene. "
                + ("Use the remaining references for facial identity. Follow the requested clothing, poses and lighting."
                   if portraits and len(portraits) == len(groups) else "Preserve the visible product shape and proportions. Render each subject only once.")
            )
        if placed:
            instruction["content_change_instructions"][0]["desc"] = (
                "Use image 1 as the spatial guide. Keep each placed image once, at its existing location and scale. "
                "Replace the layout background with the described scene. "
                + ("Blend the cutouts and characters into the same setting with consistent lighting. "
                   "Continue the background smoothly behind the subjects without seams or rectangular borders. "
                   if any(b.get("asset") and b.get("removeBackground") for b in blocks) else "")
                + ("Use the other photos for facial identity only." if portraits and len(portraits) == len(groups) else "")
            )
        anchored = has_proof and not artwork and any(group.get("layoutBlock") for group in portraits)
        full_photo = any(
            b.get("asset") and not b.get("removeBackground")
            and all(b["rect"].get(k) == v for k, v in (("x", 0), ("y", 0), ("w", 1), ("h", 1)))
            for b in blocks if b.get("rect")
        )
        if full_photo or (any(b.get("scene_photo") for b in blocks) and has_proof):
            instruction["content_change_instructions"][0]["desc"] = (
                "Retain the full photographic background from image 1, including its framing. "
                "Integrate each requested subject once into this setting, matching light and perspective."
            )
        elif backdrop and has_proof:
            instruction["content_change_instructions"][0]["desc"] = (
                "Use image 1 for the continuous background, positions and proportions. "
                "Keep each subject once and blend its edges naturally into this scene. "
                + ("Respect the requested clothing, poses and lighting." if portraits else "")
            ).strip()
        if anchored:
            # The guide already defines the crop. Reserving a full-width
            # text band can push faces down even when the title is central.
            instruction["high_level_instruction"] = (
                "Restage the characters according to their individual descriptions. "
                "Extend the scene to every edge of the frame, replacing all blank margins of the guide. "
                "Match the camera framing, scale and composition of image 1. "
                "Keep every head exactly the same size and at the same location as in image 1. "
                "Do not zoom out, recenter the subjects or reveal more of their bodies. "
                + instruction["high_level_instruction"].replace("Create a new composition with", "Keep")
            )
            instruction["content_that_stay_the_same"].append({
                "type":"object_preservation",
                "desc":"Keep all face proportions, eye positions and distances from the frame edges as shown in image 1."
            })
        if reserve:
            instruction["high_level_instruction"] += (
                " No text, lettering, labels or watermarks." if anchored or full_photo else " " + reserve
            )
        prompt = json.dumps({"instruction_caption": instruction}, ensure_ascii=False, separators=(",", ":"))
        conditioning_text = prompt
    elif mode in ("prompt", "edit"):
        groups = character_groups({"characterReferences": photos, "separateCharacters": True}, [])
        groups = [group for group in groups if not group["product"] and photos[group["slots"][0] - 1].get("characterId")]
        offset = int(mode == "edit")
        labels = classify_views(clip, {}, seed, photos, groups, refs, offset, bool(enhance and len(groups) > 1),
                                locale=settings.get("locale"))
        prompt = resolve_photo_groups(prompt, photos, 1 + offset, labels)
    if crop:
        scope, target = local_request(prompt, area, crop)
        if target:
            prompt = f"{prompt}\n{scope}" if enhance else edit_caption(prompt, *target)
    if enhance and mode != "designer":
        enhanced = enhance_prompt(
            magic_clip, prompt, seed, width, height, refs,
            mode=mode,
        )
        if refs:
            instruction = json.loads(enhanced)["instruction_caption"]
            summary = str(instruction.get("high_level_instruction") or "").strip()
            if summary != prompt:
                instruction["high_level_instruction"] = f"{prompt}\n{summary}".strip()
            enhanced = json.dumps({"instruction_caption": instruction}, ensure_ascii=False, separators=(",", ":"))
        else:
            caption = json.loads(preserve_shade(prompt, enhanced))
            protect_caption(prompt, caption)
            enhanced = json.dumps(caption, ensure_ascii=False, separators=(",", ":"))
        prompt = apply_style(enhanced, style_prompt(settings), mode)
    cond = clip.encode_from_tokens_scheduled(clip.tokenize(conditioning_text or prompt))
    if refs:
        aligned = {f"image{i}": img for i, img in enumerate(refs)}
        cond, _, _ = ReferenceMultiLatent.execute(
            cond, {"resolution": "keep resolution"}, vae=vae, images=aligned
        ).result
    latent = EmptyFlux2LatentImage.execute(width, height, 1)[0]
    if crop:
        local_mask = mask[:, top:bottom, left:right]
        blend = edit_feather(local_mask, max(cw/width, ch/height))
        preview_base = Image.fromarray(source[0,...,:3].mul(255).round().byte().cpu().numpy())
        preview_mask = Image.fromarray(blend[0].mul(255).round().byte().numpy())
    sigmas = ideogram4_sigmas(steps, width, height, 1.25, 2.25, 0.25)
    guider = BasicGuider.execute(model, cond)[0]
    noise = RandomNoise.execute(seed)[0]
    latent = dict(latent)
    latent["samples"] = comfy.sample.fix_empty_latent_channels(
        model, latent["samples"], latent.get("downscale_ratio_spacial"), latent.get("downscale_ratio_temporal")
    )
    fmt = model.model.latent_format
    previewer = latent_preview.Latent2RGBPreviewer(
        fmt.latent_rgb_factors, fmt.latent_rgb_factors_bias, fmt.latent_rgb_factors_reshape
    )
    progress = comfy.utils.ProgressBar(steps)

    def report(step, x0, x, total):
        # Decode the small preview on the CPU. The stock GPU preview path can
        # expose an unfinished non-blocking device-to-host copy to Pillow.
        frame = None
        if step + 1 >= min(3, steps):
            preview_latent = x0[:1].detach().to(device="cpu", dtype=torch.float32)
            frame = previewer.decode_latent_to_preview_image("JPEG", preview_latent)
            if crop:
                canvas = preview_base.copy()
                canvas.paste(frame[1].resize((cw, ch), Image.Resampling.BILINEAR), (left, top), preview_mask)
                frame = ("JPEG", canvas, frame[2])
        progress.update_absolute(step + 1, total, frame)

    samples = guider.sample(noise.generate_noise(latent), latent["samples"],
                            KSamplerSelect.execute("euler")[0], sigmas,
                            callback=report,
                            disable_pbar=not comfy.utils.PROGRESS_BAR_ENABLED, seed=seed)
    image = vae.decode(samples.to(comfy.model_management.intermediate_device())).cpu()
    if mode == "edit":
        image = finish_edit(image, source, crop=crop,
                            mask=local_mask[..., 0] if crop else None,
                            blend=blend if crop else None)
    parameters = {
        "seed": seed,
        "steps": steps,
        "quality": quality,
        "model_input": model_input,
        "sampler": "euler",
        "scheduler": "Ideogram 4.6",
        "width": image.shape[2],
        "height": image.shape[1],
        "sampling_width": width,
        "sampling_height": height,
        "mode": mode,
        "magic_prompt": bool(settings.get("enhance")),
    }
    if has_proof:
        parameters["visual_guide"] = True
        # Type rendered by the model would warp along with the portrait.
        if anchored and (reserve or not any(b.get("type") == "text" for b in blocks)):
            from ._portrait_framing import align_portraits
            image, adjustments = align_portraits(image, guide, blocks, portraits)
            if adjustments:
                parameters["portrait_framing"] = adjustments
    if reserve:
        from ._studio_artwork import compose, clean_text
        image = compose(image, typeset)
        parameters["typeset"] = [{"text":clean_text(b),"box":list(box),"font":b["font_preset_id"]} for b,box,_ in typeset]
    if refs:
        parameters["reference_roles"] = [photo.get("referenceRole") for photo in photos]
        parameters["reference_sizes"] = [[r.shape[2], r.shape[1]] for r in refs]
    if crop:
        parameters["edit_crop"] = list(crop)
    if mode == "edit":
        parameters["snapback"] = True
    if settings.get("imageStyle"):
        parameters["image_style"] = settings["imageStyle"]
    return prompt, image, conditioning_text or prompt, parameters


def save_result(image, effective_prompt, input_prompt, parameters, graph, extra_pnginfo):
    folder = Path(folder_paths.get_output_directory()) / "images" / "ideogram"
    folder.mkdir(parents=True, exist_ok=True)
    name = (
        datetime.now().strftime("ideogram_%Y-%m-%d_%H-%M-%S_%f") + "_" + uuid4().hex[:8] + ".png"
    )
    pixels = image[0].detach().cpu().mul(255).round().clamp(0, 255).byte().numpy()
    metadata = None
    if not args.disable_metadata:
        metadata = PngInfo()
        if graph is not None:
            # Keep the executable graph separate from the generation metadata.
            # Readers treat an API graph in "prompt" as the sole seed source.
            metadata.add_text("comfy_prompt", json.dumps(graph))
        if extra_pnginfo and "workflow" in extra_pnginfo:
            metadata.add_text("workflow", json.dumps(extra_pnginfo["workflow"]))
        metadata.add_itxt("positive_prompt", effective_prompt)
        metadata.add_itxt("ideogram_input_prompt", input_prompt)
        metadata.add_text("seed", str(parameters["seed"]))
        metadata.add_text("generation_parameters", json.dumps(parameters))
    Image.fromarray(pixels).save(folder / name, pnginfo=metadata)
    return {"filename": name, "subfolder": "images/ideogram", "type": "output"}
