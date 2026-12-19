"""Load and size reference images, keeping model slots in prompt order."""

import json
import math
import re
from collections import OrderedDict
from pathlib import Path
from threading import Lock

import folder_paths
import numpy as np
import torch
from comfy.utils import common_upscale
from PIL import Image, ImageOps

from ._reference_prompt import rewrite_references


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
        prompt = rewrite_references(prompt, r"\bimage ([1-5])\b", remap)
    return [photos[index] for index in indices], prompt
