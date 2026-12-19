export const DEFAULT_ASPECT_RATIO = "16x9";

export const DEFAULT_MEGAPIXELS = 1.048576;
export const MIN_MEGAPIXELS = 0.5;
export const MAX_MEGAPIXELS = 4.194304;
export const DIM_MULTIPLE = 32;

// Match Python round() at half pixels, including half a 32-pixel tile.
export function roundPixel(value) {
    const lower = Math.floor(value);
    return value - lower === .5 && lower % 2 === 0 ? lower : Math.round(value);
}

function clampInt(v, lo, hi) {
    return Math.max(lo, Math.min(hi, v));
}

// Editor rect (fractions 0..1, top-left origin) -> [y_min,x_min,y_max,x_max] 0-1000.
export function fracToBbox(x, y, w, h) {
    let x0 = clampInt(roundPixel(x * 1000), 0, 1000);
    let y0 = clampInt(roundPixel(y * 1000), 0, 1000);
    let x1 = clampInt(roundPixel((x + w) * 1000), 0, 1000);
    let y1 = clampInt(roundPixel((y + h) * 1000), 0, 1000);
    if (x1 <= x0) {
        x1 = Math.min(1000, x0 + 1);
        if (x1 <= x0) x0 = Math.max(0, x1 - 1); // x0 was already at the 1000 ceiling
    }
    if (y1 <= y0) {
        y1 = Math.min(1000, y0 + 1);
        if (y1 <= y0) y0 = Math.max(0, y1 - 1);
    }
    return [y0, x0, y1, x1];
}

export function aspectToRatio(aspect) {
    // Mirror Python aspect_ratio_value: whole-token 16/9 fallback on a malformed
    // token (e.g. "0x5"/"8x0"), not per-component defaults.
    const parts = String(aspect || DEFAULT_ASPECT_RATIO).split("x");
    const w = Number(parts[0]);
    const h = Number(parts[1]);
    if (w > 0 && h > 0) return w / h;
    return 16 / 9;
}

// Resolve output pixel dimensions from aspect + megapixels, each a multiple of
// DIM_MULTIPLE (32). Mirror of dims_from_aspect_mp in _ideogram_helpers.py.
export function dimsFromAspectMp(aspect, megapixels) {
    const ratio = aspectToRatio(aspect);
    let mp = Number(megapixels);
    if (!(mp > 0)) mp = DEFAULT_MEGAPIXELS;
    mp = Math.max(MIN_MEGAPIXELS, Math.min(MAX_MEGAPIXELS, mp));
    const total = mp * 1e6;
    const h = Math.sqrt(total / ratio);
    const w = h * ratio;
    const r32 = (v) => Math.max(DIM_MULTIPLE, roundPixel(v / DIM_MULTIPLE) * DIM_MULTIPLE);
    const width = r32(w), height = r32(h);
    return { w: Math.min(width, 6 * height), h: Math.min(height, 6 * width) };
}
