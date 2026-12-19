"""Correct small accidental global translations before the native difference blend."""
import numpy as np
from scipy import fft
import torch


def align_translation(image, reference, mask=None):
    """Vote on untouched textured regions. Reject weak, large or inconsistent motion."""
    h, w = image.shape[1:3]
    side = min(192, h // 3, w // 3)
    if side < 48 or image.shape[0] != 1:
        return image
    window = np.outer(np.hanning(side), np.hanning(side)).astype("float32")
    offsets, patches = [], []
    for y in np.linspace(0, h-side, 5, dtype=int):
        for x in np.linspace(0, w-side, 5, dtype=int):
            region = np.s_[0, y:y+side, x:x+side]
            if mask is not None and mask[region].float().mean() > .1:
                continue
            src = reference[region].float().mean(-1).numpy()
            dst = image[region].float().mean(-1).numpy()
            if min(src.std(), dst.std()) < .025:
                continue
            a = fft.rfft2(window * (src-src.mean()))
            b = fft.rfft2(window * (dst-dst.mean()))
            cross = a * b.conj()
            corr = fft.irfft2(cross / np.maximum(abs(cross), 1e-5), s=src.shape)
            peak = np.array(np.unravel_index(corr.argmax(), corr.shape))
            if corr[tuple(peak)] < .095:
                continue
            offsets.append((peak + side//2) % side - side//2)
            patches.append((src, dst))
    if len(offsets) < 4:
        return image
    dy, dx = np.rint(np.median(offsets, axis=0)).astype(int)
    if not 0 < max(abs(dy), abs(dx)) <= min(16, side//6):
        return image
    votes = np.max(np.abs(np.asarray(offsets) - (dy, dx)), axis=1) <= 1
    if votes.mean() < .65:
        return image
    margin = max(abs(dy), abs(dx))
    interior = np.s_[margin:-margin, margin:-margin]
    improved = []
    for src, dst in patches:
        aligned = np.roll(dst, (dy, dx), (0, 1))
        improved.append(np.abs(src-aligned)[interior].mean() < .9*np.abs(src-dst)[interior].mean())
    if np.mean(improved) < .6:
        return image
    result = reference.clone()
    result[:,max(0,dy):h+min(0,dy),max(0,dx):w+min(0,dx)] = image[
        :,max(0,-dy):h-max(0,dy),max(0,-dx):w-max(0,dx)]
    return result


def align_texture(image, reference):
    """Register printed details only where a recolored surface retains its texture."""
    from scipy import ndimage, signal
    h, w = image.shape[1:3]
    tile = 80
    radius = 16
    if min(h,w) < 3*tile or h*w > 5_000_000 or image.shape[0] != 1:
        return image
    a = reference[0].detach().numpy()
    b = image[0].detach().numpy()
    def band(x):
        gray = x.mean(axis=-1)
        return gray - ndimage.gaussian_filter(gray, 2)
    candidates = []
    for y in range(h-radius-tile, radius-1, -tile):
        for x in range(radius,w-radius-tile+1,tile):
            region = np.s_[y:y+tile,x:x+tile]
            delta = (b[region]-a[region]).mean(axis=(0,1))
            if np.ptp(delta) < .14:
                continue
            src = band(a[region])
            if src.std() < .014:
                continue
            patch = b[y-radius:y+tile+radius,x-radius:x+tile+radius]
            dst = band(patch)
            energy = ndimage.uniform_filter(dst**2, tile)
            crop = slice(tile//2,tile//2+2*radius+1)
            norm = np.sqrt(np.maximum(energy[crop,crop],1e-8))*src.std()*tile**2
            corr = signal.correlate(dst,src,mode="valid",method="fft") / norm
            iy,ix = np.unravel_index(corr.argmax(),corr.shape)
            dy,dx = int(iy)-radius,int(ix)-radius
            if not 1 <= max(abs(dx),abs(dy)) < radius or corr[iy,ix] < .6:
                continue
            peak = corr[iy,ix]
            corr[max(0,iy-3):iy+4,max(0,ix-3):ix+4] = 0
            if peak < corr.max()+.18:
                continue
            candidates.append((y,x,dy,dx))
    if len(candidates) < 3:
        return image
    # Require a cluster of independently matched, non-overlapping patches.
    # Fade into the surrounding fabric and keep the original frame boundary.
    matches = np.asarray(candidates)
    field = {}
    for y,x,dy,dx in candidates:
        nearby = np.max(abs(matches[:,:2] - (y,x)),axis=1) <= tile
        consistent = np.max(abs(matches[:,2:] - (dy,dx)),axis=1) <= 2
        if np.count_nonzero(nearby & consistent) < 3:
            continue
        for top in range(y-tile,min(y+2*tile,h),tile):
            for left in range(x-tile,min(x+2*tile,w),tile):
                if top < 0 or left < 0:
                    continue
                field.setdefault((top,left), []).append((y,x,dy,dx))
    if not field:
        return image
    result = image.clone()
    out = result[0].numpy()
    for (top,left), votes in field.items():
        yy,xx = np.mgrid[top:min(h,top+tile),left:min(w,left+tile)].astype(np.float32)
        weight = np.zeros_like(yy)
        v = np.zeros_like(yy)
        u = np.zeros_like(xx)
        for y,x,dy,dx in votes:
            distance = ((yy-y-tile/2)**2+(xx-x-tile/2)**2)/tile**2
            kernel = np.maximum(0,1-distance/2.25)**3
            weight += kernel
            v += kernel*dy
            u += kernel*dx
        gain = np.minimum(1,np.minimum.reduce([xx,yy,w-1-xx,h-1-yy])/32)/np.maximum(weight,.45)
        margin = np.s_[max(top-16,0):top+tile+16,max(left-16,0):left+tile+16]
        chroma = ndimage.gaussian_filter(np.ptp(b[margin]-a[margin],axis=2), 5)
        iy,ix = min(top,16),min(left,16)
        gain *= np.clip((chroma[iy:iy+tile,ix:ix+tile]-.04)/.10, 0, 1)
        coords = [yy+gain*v,xx+gain*u]
        for channel in range(3):
            out[top:top+tile,left:left+tile,channel] = ndimage.map_coordinates(
                b[...,channel], coords, order=1, mode="nearest")
    return result
