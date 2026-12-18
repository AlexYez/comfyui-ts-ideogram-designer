"""Small, optional framing corrections for distinct, bound portrait layers."""
from pathlib import Path

import numpy as np


def _faces(detector, tensor, size, scale, cv2):
    rgb = (tensor[0, :, :, :3].detach().cpu().numpy().clip(0, 1) * 255).astype(np.uint8)
    frame = cv2.resize(rgb, size, interpolation=cv2.INTER_AREA)
    rows = detector.detect(cv2.cvtColor(frame, cv2.COLOR_RGB2BGR))[1]
    result = []
    for row in rows if rows is not None else ():
        eyes = row[4:8].reshape(2, 2) / scale
        center = eyes.mean(axis=0)
        span = np.linalg.norm(eyes[1] - eyes[0])
        if span * scale[0] < 24 or abs(eyes[0, 1] - eyes[1, 1]) > span * .32:
            continue
        result.append((*center, span))
    return result


def _match(faces, regions):
    # No identity recognition or guess based on detection order.
    if len(faces) != len(regions):
        return None
    ordered = []
    for x, y, w, h in regions:
        hits = [f for f in faces if x <= f[0] <= x+w and y <= f[1] <= y+h]
        if len(hits) != 1 or hits[0] in ordered:
            return None
        ordered.append(hits[0])
    return ordered


def _fade(t):
    t = np.clip(t, 0, 1)
    return t*t*(3-2*t)


def _register(frame, targets, actual, cv2):
    h, w = frame.shape[:2]
    y, x = np.ogrid[:h, :w]
    x, y = x.astype(np.float32), y.astype(np.float32)
    dx = np.zeros((h, w), np.float32)
    dy = np.zeros_like(dx)
    changes = []
    for (tx, ty, span), (sx, sy, measured) in zip(targets, actual):
        ratio = measured / span
        shift = np.hypot(sx-tx, sy-ty) / span
        if not .73 <= ratio <= 1.28 or shift > .9:
            return None, []
        if abs(1-ratio) < .025 and shift < .06:
            continue
        # The entire face gets one similarity transform. Only the surrounding
        # scenery blends back to the original framing, never an identity photo.
        u, v = (x-tx)/span, (y-ty)/span
        weight = _fade((2.55-abs(u))/1.35) * _fade((3.75-abs(v-.25))/2)
        for ox, oy, other in targets:
            if ox == tx and oy == ty:
                continue
            if np.hypot(tx-ox, ty-oy) < 1.65*(span+other):
                return None, []
        dx += weight * (sx-tx + (ratio-1)*(x-tx))
        dy += weight * (sy-ty + (ratio-1)*(y-ty))
        changes.append(dict(x=round(float(tx)), y=round(float(ty)), scale=round(float(1/ratio), 3)))
    if not changes:
        return None, []
    # Taper out near borders only if a sample would leave the frame.
    for grid, delta, length in ((x, dx, w), (y, dy, h)):
        distance = np.where(delta < 0, grid, length-1-grid)
        delta *= np.minimum(1, .48 * distance / (abs(delta)+1))
    # Reject foldovers or severe compression near closely spaced subjects.
    ax, ay = np.gradient(dx)
    bx, by = np.gradient(dy)
    if np.min((1+ay)*(1+bx)-ax*by) < .22:
        return None, []
    return cv2.remap(frame, x+dx, y+dy, cv2.INTER_CUBIC).clip(0, 1), changes


def align_portraits(image, guide, blocks, groups):
    import folder_paths
    from ._studio_artwork import pixel_box

    path = Path(folder_paths.models_dir)/"face_detection"/"face_detection_yunet_2023mar.onnx"
    ids = {g["layoutBlock"] for g in groups if g.get("layoutBlock")}
    if not ids or not path.is_file() or image.shape != guide.shape or image.shape[0] != 1:
        return image, []
    try:
        import cv2
        import torch
    except ImportError:
        return image, []
    if not hasattr(cv2, "FaceDetectorYN"):
        return image, []
    h, w = image.shape[1:3]
    regions = [pixel_box(b["rect"], w, h) for b in blocks if b.get("id") in ids and b.get("rect")]
    size = tuple(round(n*960/max(w, h)) for n in (w, h))
    scale = np.array(size, np.float32) / np.array([w, h], np.float32)
    try:
        detector = cv2.FaceDetectorYN.create(str(path), "", size, .8)
        targets = _match(_faces(detector, guide, size, scale, cv2), regions)
        actual = _match(_faces(detector, image, size, scale, cv2), regions)
        if targets and actual:
            result, changes = _register(image[0].detach().float().numpy(), targets, actual, cv2)
            if changes:
                return torch.from_numpy(result).unsqueeze(0).to(image), changes
    except cv2.error:
        import logging
        logging.exception("YuNet unavailable. Keeping the generated framing.")
    return image, []
