"""CPU-only layer previews shared by the canvas and final typography."""
from functools import lru_cache
from io import BytesIO
from pathlib import Path
import re
import threading

import numpy as np
from PIL import Image, ImageDraw, ImageFilter, ImageFont, ImageOps

from ._ideogram_helpers import _apply_case, load_fonts, norm_hex

ROOT = Path(__file__).parent
WEB = ROOT.parents[1] / "js" / "ideogram"
FAMILIES = {
    "russoone": "grotesque_black soft_square stencil_block speedline plate_live",
    "oswald": "condensed_bold display_poster_sans wood_type tuscan plate_sport plate_caption",
    "unbounded": "wide_sans ultra_wide ink_trap bauhaus op_art",
    "rubikmonoone": "fat_face cutout shadow_sign circus",
    "playfairdisplay": "vintage_serif didone_luxury old_style inscriptional slab_serif_heavy clarendon reverse wedge egyptian plate_editorial flared_sans art_deco",
    "jetbrainsmono": "mono_techno typewriter bitmap seven_seg blueprint flipboard ocr_square dot_matrix pcb perforation plate_tech",
    "comfortaa": "rounded_friendly retro_70s_round neon_tube double_neon balloon_3d inflatable",
    "marckscript": "formal_script monoline_script broad_nib ribbon_script neon_script",
    "caveat": "brush_marker pencil chalk dry_brush ruling_pen plate_tape",
    "lobster": "sign_painter graffiti_urban blackletter",
}
FAMILY = {key: family for family, keys in FAMILIES.items() for key in keys.split()}
PLAIN = frozenset("""grotesque_black geometric_sans condensed_bold rounded_friendly humanist_sans
wide_sans hairline_sans soft_square ultra_wide display_poster_sans vintage_serif
didone_luxury old_style mono_techno typewriter formal_script brush_marker monoline_script
plate_live plate_highlight plate_caption plate_editorial plate_tech""".split())
_LOCK = threading.Lock()


@lru_cache(maxsize=1)
def presets():
    return {f["id"]: f for f in load_fonts()}


def clean_text(block):
    return _apply_case(str(block.get("text", "")), str(block.get("case", "")))


def pixel_box(rect, width, height):
    x, y, w, h = (min(1., max(0., float(rect[k]))) for k in ("x", "y", "w", "h"))
    return round(x*width), round(y*height), max(1, round(w*width)), max(1, round(h*height))


@lru_cache(maxsize=16)
def font_bytes(family):
    return next((ROOT / "fonts" / family).glob("*.ttf")).read_bytes()


@lru_cache(maxsize=1024)
def supports(family, char):
    font = ImageFont.truetype(BytesIO(font_bytes(family)), 32)
    return bytes(font.getmask(char)) != bytes(font.getmask("\U0010ffff"))


def face(key, size, weight):
    family = FAMILY.get(key, "montserrat")
    font = ImageFont.truetype(BytesIO(font_bytes(family)), size)
    if family in {"unbounded", "oswald", "montserrat", "playfairdisplay", "jetbrainsmono", "comfortaa", "caveat"}:
        w = {"Thin":300, "Regular":400, "Bold":700}.get(weight, 800)
        if key == "hairline_sans":
            w = 200
        limits = font.get_variation_axes()
        font.set_variation_by_axes([max(a["minimum"], min(a["maximum"], w)) for a in limits])
    return font


def render_type(block, width, height):
    text = clean_text(block)
    if not text.strip() or len(text) > 1024 or text.count("\n") > 48:
        raise ValueError("Invalid text layer")
    key = block.get("font_preset_id") or "geometric_sans"
    family = FAMILY.get(key, "montserrat")
    special = {c for c in text if ord(c)>126 and not c.isspace()}
    if not all(supports(family,c) for c in special):
        if not all(supports("montserrat",c) for c in special):
            raise ValueError("No matching glyph")
        key = "geometric_sans"
    leg = block.get("legibility") or {}
    color = norm_hex(block.get("color")) or "#FFFFFF"
    plate = (norm_hex(block.get("plate_color")) or "#171717") if leg.get("solid_block") else None
    stroke = norm_hex(block.get("outline_color")) or "#080808"
    align = block.get("align", "center")
    if align not in ("left", "right", "center"):
        align = "center"
    category = presets().get(key, {}).get("category")
    glow = key in ("neon_tube", "double_neon", "neon_script", "edge_lit", "phosphor")
    scale = 2 if width * height < 800000 else 1
    w, h = width * scale, height * scale
    surface = Image.new("RGBA", (w, h), plate or (0,0,0,0))
    draw = ImageDraw.Draw(surface)
    px = int(w * (.055 if plate else .012))
    py = int(h * (.11 if plate or glow else .04))
    lo, hi = 1, min(4096, 2*h, max(8, 8*w // max(1,max(map(len, text.splitlines())))))
    best = None
    while lo <= hi:
        size = (lo + hi) // 2
        font = face(key, size, block.get("weight"))
        outline = round(size*.043) if leg.get("outline") else 0
        args = dict(font=font, spacing=round(size*.12), align=align, stroke_width=outline)
        left,t,r,b = draw.multiline_textbbox((0,0), text, **args)
        if r-left <= w-2*px and b-t <= h-2*py:
            best = (args,left,t,r,b)
            lo = size+1
        else:
            hi = size-1
    if not best:
        raise ValueError("Text does not fit the layer")
    args,left,t,r,b = best
    x = {"left":px, "center":(w-r+left)//2, "right":w-px-r+left}[align]
    xy = x-left, (h-b+t)//2-t
    if glow or category in {"material","liquid","organic","light"}:
        pattern = Image.new("RGBA", (w,h))
        ImageDraw.Draw(pattern).multiline_text(xy,text,fill=color,**args)
        if glow:
            surface.alpha_composite(pattern.filter(ImageFilter.GaussianBlur(max(2, h*.045))))
            color = "#FFFFFF"
            args["stroke_width"] = max(1, round(args["font"].size * .025))
            stroke = norm_hex(block.get("color")) or "#45CDFF"
        else:
            bands = {"light":["#FFF6A4","#FF911C","#D83014"],"organic":["#9FC963","#EFDD87","#3B7338"],
                     "liquid":["#C9FFFF","#0688DB","#6EEDF5"],"material":["#EEF4FA","#6B7E91","#FFFFFF","#879FBC"]}
            stops = bands[category]
            if key in ("molten_gold","honey"):
                stops = ["#FFF7AD","#BF610B","#FFDC58"]
            ramp = Image.new("RGB",(1,len(stops)))
            for i,c in enumerate(stops):
                ImageDraw.Draw(ramp).point((0,i), fill=c)
            surface.paste(ramp.resize((w,h),Image.Resampling.BILINEAR), (0,0), pattern.getchannel("A"))
            return surface.resize((width,height), Image.Resampling.LANCZOS)
    draw.multiline_text(xy,text,fill=color,stroke_fill=stroke,**args)
    return surface.resize((width,height),Image.Resampling.LANCZOS)


def encode(image):
    buf = BytesIO()
    image.save(buf,"PNG",compress_level=2)
    return buf.getvalue()


@lru_cache(maxsize=1)
def segmenter():
    import folder_paths
    path = folder_paths.get_full_path("background_removal", "u2netp.onnx")
    if not path:
        return None
    try:
        import onnxruntime as ort
    except ImportError:
        return None
    options = ort.SessionOptions()
    options.intra_op_num_threads = 2
    try:
        return ort.InferenceSession(path, options, providers=["CPUExecutionProvider"])
    except Exception:
        import logging
        logging.exception("Cannot load U2NetP. Using original reference previews.")
        return None


def isolate(image, *, required=False):
    if image.mode == "RGBA" and image.getchannel("A").getextrema()[0] < 245:
        return image
    with _LOCK:
        model = segmenter()
        if model is None:
            if required:
                raise ValueError("Background removal requires u2netp.onnx and onnxruntime.")
            return image
        data = np.asarray(image.convert("RGB").resize((320,320)), dtype=np.float32)
        data = (data / max(1., data.max()) - [.485,.456,.406]) / [.229,.224,.225]
        feed = data.transpose(2,0,1)[None].astype(np.float32)
        pred = model.run([model.get_outputs()[0].name], {model.get_inputs()[0].name:feed})[0][0,0]
    alpha = np.clip((pred-.025)/.95, 0, 1)
    if required and ((alpha > .5).mean() < .003 or (alpha < .5).mean() < .003):
        raise ValueError("Could not separate the foreground. Disable background removal for this layer.")
    if not required and (alpha>.5).mean() < .03:
        return image
    image.putalpha(Image.fromarray((alpha*255).astype("uint8")).resize(image.size,Image.Resampling.LANCZOS))
    return image


@lru_cache(maxsize=32)
def cutout(path, stamp, required=False):
    with Image.open(path) as src:
        src.thumbnail((768,768))
        return encode(isolate(ImageOps.exif_transpose(src).convert("RGBA"), required=required))


def preview_path(kind, name):
    if not isinstance(name,str) or not re.fullmatch(r"[a-z0-9_-]{1,96}",name):
        raise ValueError("Invalid preset")
    return WEB / (kind+"-previews") / (name+".webp")


@lru_cache(maxsize=48)
def background(name):
    # Reconstruct a smooth colour field from medians. No original letters,
    # faces or shapes are ever composited underneath editable layers.
    with Image.open(preview_path("template",name)) as im:
        rgb = np.asarray(im.convert("RGB").resize((180,180)))
    field = np.median(rgb.reshape(3,60,3,60,3), axis=(1,3)).astype(np.uint8)
    # Estimate the central backdrop from the boundary instead of
    # reproducing a central product as a coloured spot.
    field[1,1] = np.median(field[[0,2,1,1],[1,1,0,2]],axis=0)
    return encode(Image.fromarray(field).resize((384,384),Image.Resampling.BICUBIC))


def preview(data):
    kind = data.get("kind")
    if kind == "text":
        w,h = int(data["width"]), int(data["height"])
        if not (0 < w <= 6144 and 0 < h <= 6144 and w*h <= 5000000):
            raise ValueError("Invalid size")
        return encode(render_type(data["block"],w,h))
    if kind == "background":
        return background(data["name"])
    if kind == "sample":
        path = preview_path("template",data["name"])
        with Image.open(path) as src:
            x,y,w,h = pixel_box(data["rect"], *src.size)
            crop = src.crop((x,y,min(x+w,src.width),min(y+h,src.height))).convert("RGBA")
            return encode(isolate(crop))
    if kind in ("person", "cutout"):
        from ._inference import asset_path
        path = asset_path(data["asset"])
    elif kind == "object":
        path = preview_path("object", data["name"])
    else:
        raise ValueError("Unknown preview")
    return cutout(path,path.stat().st_mtime_ns, required=kind == "cutout")

def compose_plan(blocks, width, height):
    """Only independent foreground copy can be safely typeset after diffusion."""
    rows = []
    for block in blocks:
        if block.get("type") != "text" or block.get("visual_only"):
            if rows or block.get("role") in ("mockup_art", "section_artwork"):
                return []
            continue
        if not clean_text(block).strip():
            continue
        if (block.get("font_preset_id") not in PLAIN or not block.get("rect")
                or any(block.get(k) for k in ("font_desc","raw_desc","desc_override","trace"))):
            return []
        box = pixel_box(block["rect"], width, height)
        x,y,w,h = box
        if min(w,h) < 10 or x+w > width+1 or y+h > height+1:
            return []
        rows.append((block,box))
    if len(rows)>20 or sum(w*h for _,(_,_,w,h) in rows)>width*height*2:
        return []
    # Validate glyphs and fit before sampling. The same RGBA pixels are
    # consumed after VAE decode, so a failed font cannot waste a generation.
    try:
        return [(b,box,render_type(b,*box[2:])) for b,box in rows]
    except (OSError, StopIteration, ValueError):
        return []


def reserve_space(layout, rows, width, height):
    comp = layout.get("compositional_deconstruction", {})
    elements = comp.get("elements", [])
    copy = [e for e in elements if e.get("type")=="text"]
    if not rows or len(copy) != len(rows):
        return ""
    if any(t.get("text") != clean_text(row[0]) for t,row in zip(copy,rows)):
        return ""
    # Text embedded in an illustrated subject or described in the brief
    # must stay with the native renderer.
    rest = [e for e in elements if e.get("type") != "text"]
    prose = " ".join([layout.get("high_level_description") or "", comp.get("background") or ""]
                     + [e.get("desc") or "" for e in rest]).casefold()
    if any(len(t["text"]) > 2 and t["text"].casefold() in prose for t in copy):
        return ""
    boxes = [(x/width, y/height, w/width, h/height) for _,(x,y,w,h),_ in rows]
    if max(y+h for x,y,w,h in boxes) <= .45:
        zone = f"the upper {round(100*max(y+h for x,y,w,h in boxes))}%"
    elif min(y for x,y,w,h in boxes) >= .55:
        zone = f"the lower {round(100*(1-min(y for x,y,w,h in boxes)))}%"
    else:
        def position(x,y,w,h):
            vertical = "top" if y+h/2 < .33 else "bottom" if y+h/2 > .67 else "middle"
            across = "left" if x+w/2 < .33 else "right" if x+w/2 > .67 else "center"
            return vertical+" "+across
        zone = "the " + " and ".join(dict.fromkeys(position(*b) for b in boxes))
    # When lettering is rendered separately, a standalone heading direction
    # in the scene description can be rendered as an extra line of copy.
    brief = layout.get("high_level_description") or ""
    heading = re.compile(
        r"^(?:(?:large|small|bold|white|black|крупный|мелкий|жирный|белый|чёрный|черный)\s+)*"
        r"(?:headline|title|заголовок)\s+"
        r"(?:(?:at |on |in |the |в |по ){0,2}(?:top|bottom|upper|lower|center|left|right|"
        r"вверху|внизу|слева|справа|центру|сверху|снизу)[ -]*){1,3}[.!?]?$", re.I
    )
    layout["high_level_description"] = " ".join(
        part for part in re.split(r"(?<=[.!?])\s+", brief) if not heading.fullmatch(part.strip())
    )
    comp["elements"] = rest
    return f"Leave {zone} as clear uninterrupted background. No text, lettering, labels or watermarks."


def compose(image, rows):
    import torch
    result = image.clone()
    for block, (x,y,w,h),rgba in rows:
        layer = torch.from_numpy(np.array(rgba)).to(result) / 255
        dst = result[:,y:y+h,x:x+w,:3]
        layer = layer[:dst.shape[1],:dst.shape[2]]
        dst.lerp_(layer[...,:3], layer[...,3:4])
    return result

def composition_guide(blocks, photos, width, height, artwork, include_titles, samples, backdrop=None):
    """Place the first view of each identity and validated object samples in canvas coordinates."""
    from ._inference import asset_path
    from ._ideogram_helpers import character_groups
    import torch

    bindings = {g["layoutBlock"]: g for g in character_groups({"characterReferences":photos},blocks)
                if g["layoutBlock"]}
    if not bindings and not samples and not any(b.get("asset") for b in blocks):
        return None
    rendered = False
    canvas = Image.new("RGBA",(width,height),"#1B1C20")
    if backdrop:
        try:
            with Image.open(preview_path("background", backdrop)) as field:
                canvas.paste(field.convert("RGB").resize((width, height), Image.Resampling.LANCZOS))
        except (ValueError, OSError):
            pass
    elif artwork:
        try:
            with Image.open(BytesIO(background(artwork))) as field:
                canvas.paste(field.resize((width,height)))
        except (ValueError, OSError):
            pass
    for block in blocks:
        if not block.get("rect"):
            continue
        x,y,w,h = pixel_box(block["rect"],width,height)
        binding = bindings.get(block.get("id"))
        if block.get("asset") and block.get("type") == "obj":
            # A dropped image is one placed layer, never a face crop. Keep
            # its original aspect ratio and PNG transparency in either mode.
            path = asset_path(block["asset"])
            source = BytesIO(cutout(path, path.stat().st_mtime_ns, required=True)) if block.get("removeBackground") else path
            with Image.open(source) as src:
                fit = ImageOps.fit if block.get("scene_photo") else ImageOps.contain
                image = fit(ImageOps.exif_transpose(src).convert("RGBA"), (w, h))
            x += (w-image.width)//2
            y += (h-image.height)//2
            rendered = True
        elif binding:
            path = asset_path(photos[binding["slots"][0]-1])
            with Image.open(BytesIO(cutout(path,path.stat().st_mtime_ns))) as src:
                if binding["product"] or photos[binding["slots"][0]-1].get("referenceRole") == "auto":
                    image = ImageOps.contain(src,(w,h))
                    x += (w-image.width)//2
                    y += (h-image.height)//2
                else:
                    image = ImageOps.fit(src,(w,h),centering=(.5,.35))
            rendered = True
        elif block.get("id") in samples and block.get("type") == "obj":
            sample = samples[block["id"]]
            if not isinstance(sample, dict) or sample.get("kind") not in {"object","sample"}:
                continue
            if block.get("desc") != sample.get("description"):
                continue
            try:
                with Image.open(BytesIO(preview(sample))) as src:
                    image = ImageOps.contain(src,(w,h))
                    x += (w-image.width)//2
                    y += (h-image.height)//2
                rendered = True
            except (OSError,ValueError,TypeError,KeyError):
                continue
        elif include_titles and block.get("type") == "text" and not block.get("visual_only") and clean_text(block).strip():
            if presets().get(block.get("font_preset_id"),{}).get("category") in {"organic","material","light","liquid"}:
                continue
            try:
                image = render_type(block,w,h)
            except ValueError:
                continue
        else:
            continue
        canvas.alpha_composite(image,(x,y))
    if not rendered:
        return None
    return torch.from_numpy(np.array(canvas.convert("RGB"))).float().unsqueeze(0)/255
