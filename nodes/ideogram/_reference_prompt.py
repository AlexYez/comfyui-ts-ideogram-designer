"""Map reference slots and layout regions to Ideogram instructions."""

import json
import re

from ._ideogram_helpers import character_groups, frac_to_bbox


def rewrite_references(prompt, pattern, replace):
    """Reference tokens in captions belong to directions, never to printed copy."""
    def rewrite(value):
        return re.sub(pattern, replace, value, flags=re.I)

    if not prompt.lstrip().startswith("{"):
        return rewrite(prompt)
    try:
        caption = json.loads(prompt)
    except json.JSONDecodeError:
        return rewrite(prompt)

    directions = {"high_level_description", "high_level_instruction", "background", "desc", "description"}

    def visit(value):
        if isinstance(value, list):
            for item in value:
                visit(item)
        elif isinstance(value, dict):
            for key, item in value.items():
                if key in directions and isinstance(item, str):
                    value[key] = rewrite(item)
                elif isinstance(item, (list, dict)) and key != "text":
                    visit(item)

    if not re.search(pattern, prompt, flags=re.I):
        return prompt
    visit(caption)
    return json.dumps(caption, ensure_ascii=False, separators=(",", ":"))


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
    resolved = rewrite_references(prompt, r"@(?:character|персонаж|product|предмет|reference|референс) (\d+)\b", lambda m: names.get(m[1], m[0]))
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
