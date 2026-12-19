"""Transform designer prose only. Geometry, bindings and literal text stay authoritative."""
import json
import re

_TEXT_STYLE = re.compile(r"\b(?:typograph\w*|lettering|headlines?|fonts?|typeface\w*|typesetting|magazine layout|text columns?|swiss international grid|confident spacing)\b", re.I)
_NO_COPY = re.compile(r"\b(?:no|without)\s+(?:any\s+)?(?:text|lettering|typography|words|captions?)\b|без (?:текста|надписей)", re.I)
_COPY_REQUEST = re.compile(r"\b(?:text|lettering|headline|caption|slogan|typography|sign reads|текст\w*|надпис\w*|заголов\w*)\b", re.I)


def catalog_scene(blocks, settings):
    """Match only active library cutouts, never a replaced sample or a placed photograph."""
    samples = settings.get("proofObjects") or {}
    for block in blocks:
        if block.get("type") != "obj" or block.get("asset") or block.get("role") == "mockup_art":
            continue
        sample = samples.get(block.get("id"))
        if (isinstance(sample, dict) and sample.get("kind") == "object"
                and block.get("desc") and sample.get("description") == block["desc"]):
            return True
    return False


def integrate_catalog_scene(layout):
    """Applied after enhancement, before either caption or instruction conditioning."""
    direction = (
        "One continuous scene. Integrate the foreground objects directly into the shared setting "
        "with consistent lighting. The same background remains visible around their silhouettes "
        "and through openings, without separate backdrops, tiles or rectangular frames."
    )
    layout["high_level_description"] = (layout.get("high_level_description", "") + " " + direction).strip()


def prepare_scene(layout, design):
    """Keep global constraints when a catalog subject has been replaced."""
    comp = layout.get("compositional_deconstruction", {})
    elements = comp.get("elements", [])
    has_text = any(e.get("type") == "text" for e in elements)
    stale = design.get("hld_stale") and design.get("hld_scene_only")
    original = design.get("hld_template_prompt") or ""
    if stale and design.get("high_level_description") in ("", design.get("hld_template_background")) and (design.get("studio") or {}).get("characterReferences"):
        # The old synthesized summary was a truncated duplicate of the object.
        # Keep the actual scene in background and each full subject in its layer.
        layout["high_level_description"] = ""
    style = layout.get("style_description", {})
    # A local lighting choice takes precedence over a preset's default fill.
    source = design.get("style") or {}
    if source.get("preset_id") and not source.get("lighting_palette") and not source.get("lighting_explicit"):
        if any(re.search(r"\b(?:\w*light(?:ing)?|освещ\w*|подсвет(?:а|ом)?|свет(?:а|ом)?|контров\w*)\b", e.get("desc", ""), re.I)
               for e in elements if e.get("type") == "obj"):
            style.pop("lighting", None)
    if has_text:
        return
    brief = layout.get("high_level_description", "")
    explicit = _NO_COPY.search(brief) or (stale and _NO_COPY.search(original))
    for key in ("art_style", "aesthetics", "photo"):
        if key in style:
            parts = [s for s in style[key].split(", ") if not _TEXT_STYLE.search(s)]
            if parts:
                style[key] = ", ".join(parts)
            else:
                style.pop(key)
    if not style:
        layout.pop("style_description", None)
    if explicit and not _NO_COPY.search(brief):
        layout["high_level_description"] = (brief + " No lettering or added text.").strip()


_PROTECTED = re.compile(r'(?<=Cyrillic )[А-ЯЁа-яё]\b|#[a-fA-F0-9]{6}|@\w+ \d+|\bimage \d+|"[^"]+"|«[^»]+»|“[^”]+”')
_COLORS = re.compile(r"\b(?:black|white|red|orange|yellow|green|blue|pink|purple|violet|lilac|gray|grey|brown|gold|silver)\b", re.I)


LAYOUT_SYSTEM = """You are an art director. Return only a single JSON object with the same keys as the input and short English string values.
For translate_ keys translate into polished natural English. Correct obvious typos. Retain all requirements, negatives, quantities, names and colors. Copy each __KEEP0__ style placeholder exactly. Describe rim light along the silhouette, never as hair dye.
For each detail_ key, write a NEW short art direction sentence describing that object's texture, form or pose. Use its matching translate_ entry for context. Start with a verb. Do not repeat or translate the input for detail_ keys. Example: for a ceramic vase return 'Shows a soft glaze with delicate surface reflections.' Never add colors, people, clothing, scenery, lettering, positions or numbers.
For each portrait_ key classify the corresponding image independently. For a human or humanoid main subject, including fantasy characters, return "person: " followed by a short English noun phrase such as "man with short brown hair". No clothing or lighting. For an item or any other image return exactly "product"."""


# Validate facts independently of the rewriter. On a lost constraint keep
# the corresponding source sentence instead of asking the model again.
_FACTS = (
    (r"без|никак\w*|не|нет", r"no|not|never|avoid|without|free|exclude\w*|nothing|omit\w*|unchanged|only"),
    (r"ч[её]рн\w*", r"black|ebony"), (r"бел\w*", r"white|ivory"),
    (r"голуб\w*", r"light.blue|sky.blue|pale.blue|azure|cyan"),
    (r"син(?:ий|яя|ее|ие|юю|его|ем|им|ей|их|ими)", r"blue|navy|indigo"),
    (r"красн\w*", r"red|crimson|scarlet"), (r"зел[её]н\w*", r"green|emerald"),
    (r"ж[её]лт\w*", r"yellow|gold\w*"), (r"оранжев\w*", r"orange"),
    (r"бирюзов\w*", r"turquoise|teal|aqua"),
    (r"дв[ае]|двое|двух", r"two|2|pair|duo|both"),
    (r"три|трое|тр[её]х", r"three|3|trio"),
    (r"четыре|четыр[её]х", r"four|4"), (r"пять|пяти", r"five|5"),
)


def missing_fact(source, output):
    def contains(pattern, text):
        return re.search(r"\b(?:" + pattern + r")\b", text, re.I)
    prose = _PROTECTED.sub("", source)
    for ru, en in _FACTS:
        if contains(ru, prose) and not contains(en + "|" + ru, output):
            return True
    return any(not contains(re.escape(n), output) for n in re.findall(r"\b\d+\b", prose))


def protect_caption(prompt, caption):
    if prompt.lstrip().startswith("{"):
        return
    comp = caption.get("compositional_deconstruction") or {}
    copies = [item for item in comp.get("elements", []) if item.get("type") == "text"]
    quotes = re.findall(r'«([^»]+)»|"([^"]+)"|“([^”]+)”', prompt)
    literals = ["".join(parts) for parts in quotes]
    # Do not infer extra lettering from quoted names or reorder correct lines.
    if len(copies) == len(literals) and len(set(literals)) == len(literals):
        unmatched = [v for v in literals if not any(t.get("text") == v for t in copies)]
        changed = [t for t in copies if t.get("text") not in literals]
        if len(changed) == len(unmatched):
            for item, value in zip(changed, unmatched):
                item["text"] = value
    if missing_fact(prompt, json.dumps(caption, ensure_ascii=False)) or any(
            x not in [t.get("text") for t in copies] for x in literals):
        caption["high_level_description"] = prompt + "\n" + caption.get("high_level_description", "")


def refine_layout(layout, generate, mockup=False, portraits=()):
    """One request for editable prose. Literal text and geometry never enter the rewriter."""
    from ._ideogram_helpers import _VISUAL_ONLY_DESC, PLACED_IMAGE_DESC

    comp = layout.get("compositional_deconstruction", {})
    fields = {"scene": (layout, "high_level_description"), "background": (comp, "background")}
    style = layout.get("style_description", {})
    for key in ("lighting", "aesthetics", "art_style", "photo"):
        fields[key] = (style, key)
    targets = {}
    for index, element in enumerate(comp.get("elements", [])):
        key = f"layer_{index}"
        fields[key] = (element, "desc")
        if element.get("type") == "obj" and not mockup and element.get("desc") not in (None, "", _VISUAL_ONLY_DESC, PLACED_IMAGE_DESC):
            targets[key] = fields[key]
    request, literals = {}, {}
    for key, (obj, prop) in fields.items():
        value = obj.get(prop, "")
        if not value:
            continue
        tokens = {}

        def protect(match):
            token = f"__KEEP{len(tokens)}__"
            tokens[token] = match[0]
            return token

        prose = _PROTECTED.sub(protect, value)
        if re.search(r"[^\W\d_a-zA-Z]", prose):
            request["translate_" + key] = prose
            literals[key] = tokens
    # Text-only posters and mockups have no editable subject. Refine the
    # scene instead, without allowing the model to rewrite supplied artwork.
    if not targets:
        for key in ("scene", "background"):
            obj, prop = fields[key]
            if obj.get(prop):
                targets[key] = (obj, prop)
                break
    for key, (obj, prop) in targets.items():
        request["detail_" + key] = "Add detail for translate_" + key if key in literals else obj[prop]
    for index, number in enumerate(portraits, 1):
        request[f"portrait_{number}"] = f"image {index}"
    if not request:
        return {}

    reply = generate(json.dumps(request, ensure_ascii=False))
    try:
        data, _ = json.JSONDecoder().raw_decode(reply[reply.index("{"):])
    except ValueError:
        # Keep complete fields from a truncated response without retrying inference.
        data = dict(re.findall(r'"(\w+)":\s*"([^"\\]*)"', reply))
    if not isinstance(data, dict):
        return {}
    values = {k: v.strip() for k, v in data.items() if isinstance(v, str) and v.strip()}
    for key, tokens in literals.items():
        translated = values.get("translate_" + key)
        if not translated or sorted(re.findall(r"__KEEP\d+__", translated)) != sorted(tokens):
            continue
        for token, value in tokens.items():
            translated = translated.replace(token, value)
        obj, prop = fields[key]
        if not missing_fact(obj[prop], translated):
            obj[prop] = translated
    for key, (obj, prop) in targets.items():
        detail = values.get("detail_" + key, "")
        original = obj[prop]
        if (detail.lower() in original.lower() or _COPY_REQUEST.search(detail)
                or _TEXT_STYLE.search(detail) or _PROTECTED.search(detail) or "__KEEP" in detail
                or "translate_" in detail or "detail_" in detail
                or re.search(r"\d+%|\b(?:left|right|background|foreground|image \d+)\b", detail, re.I)):
            continue
        if set(_COLORS.findall(detail.lower())) - set(_COLORS.findall(original.lower())):
            continue
        obj[prop] = original.rstrip(". ") + ". " + detail
    labels = {}
    for number in portraits:
        label = values.get(f"portrait_{number}", "").lower().strip(". ")
        if re.match(r"^(product|item|object)\b", label):
            labels[number] = "product"
        elif label.startswith("person:") or re.search(
            r"\b(man|woman|person|male|female|boy|girl|human|humanoid|elf|character)\b", label
        ):
            phrase = re.sub(r"^(?:person:\s*)?(?:the |an? )?", "", label)
            labels[number] = phrase if re.fullmatch(r"[a-z-]+(?: [a-z-]+){0,7}", phrase) else "person"
    return labels
