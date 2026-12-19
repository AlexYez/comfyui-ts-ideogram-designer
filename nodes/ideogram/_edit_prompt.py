"""Describe local edits in the coordinate space of the sampled image."""
import json
import re


_ACTIONS = (
    ("replace", r"replace|swap|substitute|замени(?:те|ть)?|поставь(?:те)? на место"),
    ("remove", r"remove|erase|delete|убери(?:те)?|убрать|сотри(?:те)?|удали(?:те|ть)?"),
    ("add", r"add|insert|place|добавь(?:те)?|добавить|поставь(?:те)?|помести(?:те|ть)?"),
)


def local_request(text, area, crop):
    """Keep authored JSON intact. The model sees the crop but never sees the brush."""
    if not crop or text.lstrip().startswith("{"):
        return "", None
    command = re.sub(r"^(?:please|пожалуйста)[,\s]+", "", text.strip(), flags=re.I)
    action = next((name for name, pattern in _ACTIONS
                   if re.match(rf"(?:{pattern})\b", command, re.I)), "modify")
    if action == "modify":
        return "", None
    x0, y0, x1, y1 = area
    left, top, right, bottom = crop
    x = ((x0 + x1) / 2 - left) / (right - left)
    y = ((y0 + y1) / 2 - top) / (bottom - top)
    horizontal = "left" if x < .33 else "right" if x > .67 else "center"
    vertical = "upper" if y < .33 else "lower" if y > .67 else ""
    region = f"{vertical} {horizontal}".strip()
    scope = f"Image 1 is a detail of the scene. The edit belongs in the {region} of this view."
    if action == "remove":
        scope += " Reconstruct the continuous background behind the removed subject, including its former shadow."
    elif action == "replace":
        scope += " Replace the original in place. The replacement occupies its footprint, with no original left beside it."
    elif action == "add":
        scope += " Fit the requested addition entirely inside this area without duplicates."
    return scope, (action, region)


def edit_caption(request, action, region):
    # The crop can exclude items that the user asks us to preserve.
    # Do not repeat their names among the objects to generate.
    change, keep = [], []
    for sentence in re.split(r"(?<=[.!?])\s+|\n+", request):
        if re.match(r"^(?:keep|preserve|leave .* unchanged|сохрани(?:ть|те)?|оставь(?:те)? .*без изменений)\b", sentence, re.I):
            if action == "remove" and re.fullmatch(
                r"(?:(?:keep|leave) .+ unchanged|(?:сохрани|оставь)(?:те)? .+ без изменений)[.!]?",
                sentence, re.I,
            ):
                # Naming an unchanged off-crop item can insert it in the hole.
                # Pixels outside the selection are already preserved by compositing.
                continue
            keep.append({"type": "object_preservation", "desc": sentence})
        else:
            change.append(sentence)
    description = " ".join(change)
    if action == "remove":
        summary = f"Completely erase the specified subject in the {region} of image 1 and restore the empty space."
    elif action == "add":
        product = re.match(
            r"^(?:add|place|insert|добавь|поставь|помести) the product from image (\d+)\b",
            description, re.I,
        )
        if product and len(set(re.findall(r"image (\d+)", description))) == 1:
            ref = product[1]
            summary = f"Place one product from image {ref} at the {region} of image 1."
            description = f"One product from image {ref}" + description[product.end():]
            # Replace only a trailing pair of external landmarks. The painted
            # area already identifies their midpoint in the full composition.
            description = re.sub(
                r"\s+between the [\w-]+(?: [\w-]+)? and the [\w-]+(?: [\w-]+)?(?=[.!?]|$)",
                f" at the {region}", description, count=1, flags=re.I,
            )
        else:
            summary = f"Place the requested addition at the {region} of image 1, fully visible."
    else:
        summary = f"Replace the subject in the {region} of image 1 in place."
    instruction = {
        "high_level_instruction": summary,
        "content_change_instructions": [
            {"type": "object_reference:object_" + action, "desc": description}
        ],
        "content_that_stay_the_same": keep,
        "style_change_instructions": [],
        "style_that_stay_the_same": [],
    }
    return json.dumps({"instruction_caption": instruction}, ensure_ascii=False, separators=(",", ":"))
