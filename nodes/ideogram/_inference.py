"""Native Ideogram 4.6 inference used by the standalone designer."""

import json
import math
from datetime import datetime
from pathlib import Path
from uuid import uuid4

import folder_paths
import comfy.sample
import comfy.utils
import comfy.model_management
import latent_preview
import numpy as np
import torch
from PIL import Image, ImageDraw, ImageOps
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


def load_asset(ref):
    root = Path(folder_paths.get_input_directory()).resolve()
    path = (root / ref.get("subfolder", "") / ref["filename"]).resolve()
    if not path.is_relative_to(root) or ref.get("type", "input") != "input":
        raise ValueError("Expected an uploaded input image.")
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


def reference_sizes(sizes, level):
    """Allocate 32px tiles, reserving a valid minimum for every input."""
    if level not in REFERENCE_LEVELS:
        level = 1
    plans = []
    for w, h in sizes:
        ratio = w / h
        if not 1 / 6 <= ratio <= 6:
            raise ValueError("Crop the reference to an aspect ratio between 1:6 and 6:1.")
        minimum = math.ceil(8 * max(ratio, 1 / ratio)) * 8
        desired = max(minimum, min(w * h / 1024, level * 1024))
        plans.append((ratio, minimum, desired))
    available = REFERENCE_TOKEN_LIMIT - sum(m for _, m, _ in plans)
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
        for x, y in points:
            pen.ellipse((x - radius, y - radius, x + radius, y + radius), fill=value)
    return torch.from_numpy(np.asarray(mask).copy()).bool()[None, :, :, None]


def edit_edge_masks(selection, pixels_per_model_pixel):
    """Sample past the brush edge, but feather the composite only on its inside."""
    selected = selection[0, ..., 0].cpu().numpy()
    if selected.all():
        return selection[..., 0].float(), selection.float()
    inside = distance_transform_edt(selected)
    guard = max(2, math.ceil(32 * pixels_per_model_pixel))
    sampling = distance_transform_edt(~selected) <= guard
    feather = min(max(3, guard), 24, inside.max())
    # Keep one-pixel strokes visible while smoothly protecting larger boundaries.
    t = np.clip((inside - .5) / max(.5, feather - .5), 0, 1)
    alpha = (t*t*(3 - 2*t)).astype(np.float32)
    return torch.from_numpy(sampling).float()[None], torch.from_numpy(alpha)[None, ..., None]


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


def layout_reference(blocks, width, height):
    layers = [b for b in blocks if b.get("asset") and b.get("rect")]
    if not layers:
        return None
    canvas = Image.new("RGB", (width, height), "#808080")
    for block in layers:
        ref = load_asset(block["asset"])
        layer = Image.fromarray(ref[0].mul(255).round().byte().numpy()).convert("RGBA")
        rect = block["rect"]
        w = max(1, min(width, round(rect["w"] * width)))
        h = max(1, min(height, round(rect["h"] * height)))
        layer = ImageOps.contain(layer, (w, h))
        x = round(rect["x"] * width) + (w - layer.width) // 2
        y = round(rect["y"] * height) + (h - layer.height) // 2
        canvas.paste(layer, (x, y), layer)
    return torch.from_numpy(np.array(canvas)).float().unsqueeze(0) / 255


def enhance_prompt(clip, prompt, seed, width, height, refs):
    from time import monotonic
    from comfy.text_encoders.token_stream import stream_generated_tokens
    from comfy_execution.utils import get_executing_context
    from server import PromptServer

    context = get_executing_context()
    server = PromptServer.instance
    limit = 2048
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
                "limit": limit, "pass": phase, "passes": 1 if refs else 2,
            }, server.client_id)
            next_update = now + .1

    publish([])
    with stream_generated_tokens(publish):
        return Ideogram46MagicPrompt.execute(
            clip, prompt, seed, width, height, max_length=limit,
            images={f"image{i + 1}": img[..., :3] for i, img in enumerate(refs)},
        )[0]


def render(
    model, clip, magic_clip, vae, mode, prompt, source, settings, width, height, blocks,
    *, conditioning_text=None,
):
    seed = int(settings.get("seed", 42))
    refs = []
    mask = crop = None
    if mode == "edit":
        if source is None:
            raise ValueError("Choose a source image for editing.")
        h, w = source.shape[1:3]
        from ._ideogram_helpers import dims_from_aspect_mp
        edit_source = source
        if settings.get("strokes"):
            mask = brush_mask(settings["strokes"], w, h)
            area = Image.fromarray(mask[0, :, :, 0].numpy()).getbbox()
            if area:
                left, top, right, bottom = area
                margin = max(24, round(max(right-left, bottom-top) * .28))
                crop = (max(0, left-margin), max(0, top-margin), min(w, right+margin), min(h, bottom+margin))
                left, top, right, bottom = crop
                edit_source = source[:, top:bottom, left:right]
            else:
                mask = None
        ch, cw = edit_source.shape[1:3]
        width, height = dims_from_aspect_mp(f"{cw}x{ch}", settings.get("workingMP", 1.048576))
        refs = [edit_source] + [load_asset(ref) for ref in settings.get("references", [])]
    elif mode == "prompt":
        refs = [load_asset(ref) for ref in settings.get("promptReferences", [])]
    if mode == "designer":
        guide = layout_reference(blocks, width, height)
        if guide is not None:
            refs = [guide]
    sizes = reference_sizes([(im.shape[2], im.shape[1]) for im in refs], settings.get("referenceMP", 1))
    refs = [resize(im[..., :3], rw, rh) for im, (rw, rh) in zip(refs, sizes)]
    if crop:
        # Describe the requested end state before hiding the old object. A second
        # reference must not choose a different replacement for the user.
        tokens = clip.tokenize(prompt, images=[refs[0]], min_length=1, thinking=False,
            system_prompt="Read the user's edit request in its original language and inspect the cropped source. "
            "Describe in English the desired finished region as it should look after the edit. "
            "For a replacement describe only the NEW subject, its appearance and position. "
            "Keep requested text verbatim. Give one short photographic or graphic description, no commentary.")
        target = clip.decode(clip.generate(tokens, do_sample=False, max_length=160)).split("</think>")[-1].strip()
    if settings.get("enhance"):
        if magic_clip is None:
            raise ValueError("Connect magic_clip to use Magic Prompt.")
        request = prompt
        if crop:
            request = ("Edit the selected subject in the first image. Follow the user's requested "
                       "replacement literally. Additional images are optional visual references; "
                       "do not substitute their subjects for the requested object. User request: " + prompt)
        enhanced = enhance_prompt(magic_clip, request, seed, width, height, refs if mode != "designer" else [])
        if mode == "designer":
            layout = json.loads(prompt)
            improved = json.loads(enhanced)
            layout["high_level_description"] = improved.get(
                "high_level_description", layout.get("high_level_description", "")
            )
            enhanced = json.dumps(layout, ensure_ascii=False)
        if crop:
            instruction = json.loads(enhanced)["instruction_caption"]
            instruction["high_level_instruction"] = "Fill the missing area of image 1: " + (target or prompt)
            instruction["content_change_instructions"] = [{"type":"object_reference:object_add", "desc":target or prompt}]
            enhanced = json.dumps({"instruction_caption":instruction}, ensure_ascii=False)
        prompt = enhanced
    elif mode == "edit":
        edit_text = ("Fill the missing area of image 1: " + (target or prompt)) if crop else prompt
        prompt = json.dumps({"instruction_caption":{"high_level_instruction":edit_text,
            "content_change_instructions":[{"type":"object_reference:object_modify","desc":edit_text}]}}, ensure_ascii=False)
    if crop:
        local_mask = mask[:, top:bottom, left:right]
        sampling_mask, blend = edit_edge_masks(local_mask, max(cw/width, ch/height))
        rgb = edit_source[..., :3].cpu()
        cutout = rgb + (0.5 - rgb) * blend
        refs[0] = resize(cutout, *sizes[0])
    cond = clip.encode_from_tokens_scheduled(clip.tokenize(conditioning_text or prompt))
    if refs:
        aligned = {f"image{i}": img for i, img in enumerate(refs)}
        cond, _, _ = ReferenceMultiLatent.execute(
            cond, {"resolution": "keep resolution"}, vae=vae, images=aligned
        ).result
    latent = EmptyFlux2LatentImage.execute(width, height, 1)[0]
    if crop:
        latent = {"samples": vae.encode(resize(cutout, width, height)), "noise_mask": sampling_mask}
        preview_base = Image.fromarray(source[0,...,:3].mul(255).round().byte().cpu().numpy())
        preview_mask = Image.fromarray(blend[0,...,0].mul(255).round().byte().numpy())
    steps = 4 if settings.get("preview") else 12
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
        if step >= 2:
            preview_latent = x0[:1].detach().to(device="cpu", dtype=torch.float32)
            frame = previewer.decode_latent_to_preview_image("JPEG", preview_latent)
            if crop:
                canvas = preview_base.copy()
                canvas.paste(frame[1].resize((cw, ch), Image.Resampling.BILINEAR), (left, top), preview_mask)
                frame = ("JPEG", canvas, frame[2])
        progress.update_absolute(step + 1, total, frame)

    samples = guider.sample(noise.generate_noise(latent), latent["samples"],
                            KSamplerSelect.execute("euler")[0], sigmas,
                            denoise_mask=latent.get("noise_mask"), callback=report,
                            disable_pbar=not comfy.utils.PROGRESS_BAR_ENABLED, seed=seed)
    image = vae.decode(samples.to(comfy.model_management.intermediate_device())).cpu()
    if mode == "edit":
        original = source.cpu()
        if crop:
            edited = original[..., :3].clone()
            edited[:, top:bottom, left:right] = torch.lerp(rgb, resize(image, cw, ch)[..., :3].to(rgb), blend.to(rgb))
            image = edited
        else:
            image = Ideogram46Snapback.execute(resize(image, w, h), original[..., :3], 15, 8, 60, True)[0]
        if original.shape[-1] == 4:
            image = torch.cat((image[..., :3], original[..., 3:]), dim=-1)
    return prompt, image


def save_result(image):
    folder = Path(folder_paths.get_output_directory()) / "images" / "ideogram"
    folder.mkdir(parents=True, exist_ok=True)
    name = (
        datetime.now().strftime("%Y-%m-%d_%H-%M-%S_%f") + "_" + uuid4().hex[:8] + ".png"
    )
    pixels = image[0].detach().cpu().mul(255).round().clamp(0, 255).byte().numpy()
    Image.fromarray(pixels).save(folder / name)
    return {"filename": name, "subfolder": "images/ideogram", "type": "output"}
