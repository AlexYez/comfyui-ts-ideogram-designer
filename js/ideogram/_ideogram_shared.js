// Shared constants + pure utilities for the TS Ideogram Designer front-end.
// The node launcher (_ideogram_node.js) and the modal editor
// (_ideogram_editor.js) both import from here. Keep the data-shaping helpers
// (fracToBbox, composeTextDesc) in sync with the Python side
// (nodes/ideogram/_ideogram_helpers.py). The authoritative caption is built
// by the backend (/ts_ideogram_studio/preview); the JS mirrors only drive previews.

import { api } from "/scripts/api.js";

import { getOpenInterfaceLabel } from "../_theme.js";
import { hideWidget as sharedHideWidget } from "../_dom_widget.js";

export const NODE_NAME = "TS_IdeogramDesignerStandalone";
export const DESIGN_INPUT = "design_json";
export const ROUTE_BASE = "/ts_ideogram_studio";

export const ASPECT_RATIOS = [
    "1x4", "1x3", "1x2", "9x16", "10x16", "2x3", "3x4", "4x5",
    "1x1", "5x4", "4x3", "3x2", "16x10", "16x9", "2x1", "3x1", "4x1",
];
export const DEFAULT_ASPECT_RATIO = "16x9";
export const DEFAULT_LANG = "ru";
export const LANGS = ["ru", "en"];
export const WEIGHTS = ["Thin", "Regular", "Bold"];
export const CASES = ["As-typed", "UPPERCASE", "Title"];
export const IMAGE_PALETTE_CAP = 16;
export const ELEMENT_PALETTE_CAP = 5;
export const DEFAULT_MEGAPIXELS = 1.048576;
export const MIN_MEGAPIXELS = 0.5;
export const MAX_MEGAPIXELS = 4.194304;
export const DIM_MULTIPLE = 32;

// ── DOM/widget helpers (mirrors of the sam_media_loader patterns) ─────────── //
export function getWidget(node, name) {
    return node?.widgets?.find((widget) => widget?.name === name) || node?._tsHiddenWidgets?.[name] || null;
}

// Re-export the pack-wide widget hider so existing imports keep working; the
// one correct implementation lives in js/_dom_widget.js.
export function hideWidget(node, name) {
    return sharedHideWidget(node, name);
}

export function getWidgetValue(node, name, fallback) {
    return getWidget(node, name)?.value ?? fallback;
}

export function setWidgetValue(node, name, value) {
    const widget = getWidget(node, name);
    if (widget) {
        widget.value = value;
        if (typeof widget.callback === "function") widget.callback(value);
    }
}

// Read the persisted design JSON with the node.properties mirror as a fallback:
// applyDesign writes BOTH channels, so restores must consult both too (a hidden
// widget's value may not survive some V2 Vue serialization paths).
export function readPersistedDesign(node) {
    const w = getWidgetValue(node, DESIGN_INPUT, "");
    if (typeof w === "string" && w) return w;
    const p = node?.properties?.[DESIGN_INPUT];
    return typeof p === "string" ? p : "";
}

export function stopPropagation(element, events) {
    events.forEach((name) => element.addEventListener(name, (event) => event.stopPropagation()));
}

export function clamp(value, min, max) {
    return Math.max(min, Math.min(max, value));
}

// ── Data shaping (mirror of _ideogram_helpers.py) ─────────────────────────── //
const HEX_RE = /^#[0-9A-Fa-f]{6}$/;
const CYRILLIC_RE = /[Ѐ-ӿ]/;

export function hasCyrillic(text) {
    return CYRILLIC_RE.test(text || "");
}

export function normHex(value) {
    if (typeof value !== "string") return null;
    const v = value.trim();
    return HEX_RE.test(v) ? v.toUpperCase() : null;
}

export function cleanPalette(values, cap) {
    const out = [];
    if (!Array.isArray(values)) return out;
    for (const raw of values) {
        const hex = normHex(raw);
        if (hex && !out.includes(hex)) out.push(hex);
        if (out.length >= cap) break;
    }
    return out;
}

function clampInt(v, lo, hi) {
    return Math.max(lo, Math.min(hi, v));
}

// Editor rect (fractions 0..1, top-left origin) -> [y_min,x_min,y_max,x_max] 0-1000.
export function fracToBbox(x, y, w, h) {
    let x0 = clampInt(Math.round(x * 1000), 0, 1000);
    let y0 = clampInt(Math.round(y * 1000), 0, 1000);
    let x1 = clampInt(Math.round((x + w) * 1000), 0, 1000);
    let y1 = clampInt(Math.round((y + h) * 1000), 0, 1000);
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

/**
 * Pull the caption object out of whatever the model actually replied with.
 *
 * Mirror of `_extract_json_object` in nodes/ideogram/_ideogram_helpers.py: a
 * small VL model wraps the object in prose or code fences often enough that a
 * bare JSON.parse throws away perfectly good captions. The scan is
 * string-aware, so braces inside a description do not fool it.
 */
/** Does this object look like a caption rather than one of its sub-objects? */
function looksLikeCaption(value) {
    if (!value || typeof value !== "object" || Array.isArray(value)) return false;
    return Boolean(
        value.compositional_deconstruction || value.high_level_description || value.style_description,
    );
}

export function parseCaptionObject(text) {
    const raw = String(text || "").trim();
    if (!raw) return null;
    try {
        const whole = JSON.parse(raw);
        if (looksLikeCaption(whole)) return whole;
    } catch { /* fall through to the scan */ }

    // Repair before descending. When the reply is a brace short, scanning on to
    // the NEXT "{" happily balances on an inner object — style_description
    // parses perfectly and is not a caption at all, which is how a recoverable
    // reply turned into "the model returned nothing usable".
    const repaired = closeUnbalanced(raw);
    if (looksLikeCaption(repaired)) return repaired;

    let start = raw.indexOf("{");
    while (start !== -1) {
        let depth = 0;
        let inString = false;
        let escaped = false;
        for (let i = start; i < raw.length; i += 1) {
            const ch = raw[i];
            if (inString) {
                if (escaped) escaped = false;
                else if (ch === "\\") escaped = true;
                else if (ch === '"') inString = false;
                continue;
            }
            if (ch === '"') inString = true;
            else if (ch === "{") depth += 1;
            else if (ch === "}") {
                depth -= 1;
                if (depth === 0) {
                    try {
                        const candidate = JSON.parse(raw.slice(start, i + 1));
                        // An inner object can parse cleanly without being the
                        // caption; only accept something that carries one.
                        if (looksLikeCaption(candidate)) return candidate;
                    } catch { /* malformed — try the next opening brace */ }
                    break;
                }
            }
        }
        start = raw.indexOf("{", start + 1);
    }
    return null;
}

/**
 * Close an object the model stopped short of finishing.
 *
 * Small models drop the last bracket or two often enough that discarding the
 * whole caption is the wrong answer — everything before that point is valid.
 * Only closing brackets are ever appended; no content is invented, and a
 * half-written key at the tail is cut back to the last complete value.
 */
function closeUnbalanced(raw) {
    const first = raw.indexOf("{");
    if (first === -1) return null;
    const stack = [];
    let inString = false;
    let escaped = false;
    let lastComplete = -1;
    for (let i = first; i < raw.length; i += 1) {
        const ch = raw[i];
        if (inString) {
            if (escaped) escaped = false;
            else if (ch === "\\") escaped = true;
            else if (ch === '"') inString = false;
            continue;
        }
        if (ch === '"') inString = true;
        else if (ch === "{" || ch === "[") stack.push(ch === "{" ? "}" : "]");
        else if (ch === "}" || ch === "]") stack.pop();
        // Remember the last position where a value ended cleanly, so a half
        // written key/value at the tail can be cut off.
        if (!inString && (ch === "}" || ch === "]" || ch === '"')) lastComplete = i;
    }
    if (!stack.length || inString) return null;
    const head = raw.slice(first, lastComplete + 1);
    const closed = head + stack.reverse().join("");
    try {
        return JSON.parse(closed);
    } catch {
        return null;
    }
}

// [y_min,x_min,y_max,x_max] 0-1000 -> editor rect (fractions 0..1). The inverse
// of fracToBbox, and the one place the y-first order is undone: the caption
// grid is ROW-MAJOR, which is the documented #1 bug risk in this format.
export function bboxToRect(bbox) {
    if (!Array.isArray(bbox) || bbox.length !== 4) return null;
    const nums = bbox.map((v) => Number(v));
    if (nums.some((v) => !Number.isFinite(v))) return null;
    const [y0, x0, y1, x1] = nums.map((v) => Math.max(0, Math.min(1000, v)));
    const left = Math.min(x0, x1) / 1000;
    const top = Math.min(y0, y1) / 1000;
    const width = Math.abs(x1 - x0) / 1000;
    const height = Math.abs(y1 - y0) / 1000;
    // A degenerate box would be invisible and unselectable on the artboard.
    return {
        x: Math.min(left, 0.99),
        y: Math.min(top, 0.99),
        w: Math.max(width, 0.01),
        h: Math.max(height, 0.01),
    };
}

// Sensible placement for an element that arrived without a bbox: stack the
// boxes down the artboard instead of piling them all on the same spot.
function fallbackRect(index) {
    const row = index % 6;
    return { x: 0.08 + (index % 2) * 0.46, y: 0.06 + row * 0.14, w: 0.42, h: 0.12 };
}

/**
 * Ideogram 4 caption -> editor design document.
 *
 * The inverse of `build_caption` (nodes/ideogram/_ideogram_helpers.py), which
 * makes a generated or image-derived caption editable: every element carries a
 * bbox on the 0-1000 grid, so the layout the model described can be laid back
 * onto the artboard and dragged.
 *
 * Fields the caption has no room for (font preset, weight, case, layout id) get
 * the editor's defaults — they are lettering controls, and the caption only
 * carries the prose they produced. That prose is preserved verbatim in
 * `desc_override`, the slot compose_text_desc appends last, so nothing the
 * model said is lost or silently rewritten.
 *
 * @param {string|object} caption Caption JSON (string or parsed object).
 * @param {object} [base] Design to inherit non-caption settings from
 *                        (aspect_ratio, megapixels, language, font preset).
 * @returns {object|null} A design document, or null if the caption is unusable.
 */
export function captionToDesign(caption, base = null) {
    let data = caption;
    if (typeof data === "string") {
        data = parseCaptionObject(data);
    }
    if (!data || typeof data !== "object" || Array.isArray(data)) return null;

    const source = base && typeof base === "object" ? base : makeDefaultDesign();
    const design = makeDefaultDesign();
    // Carry over what describes the CANVAS rather than its content: the caption
    // says nothing about either, and silently resetting them would resize the
    // user's output behind their back.
    design.aspect_ratio = source.aspect_ratio || design.aspect_ratio;
    design.megapixels = source.megapixels ?? design.megapixels;
    design.language = source.language || design.language;
    design.style.font_preset_id = source.style?.font_preset_id || "";
    design.style.preset_id = source.style?.preset_id || "";

    design.high_level_description = String(data.high_level_description || "").trim();

    const style = data.style_description;
    if (style && typeof style === "object") {
        // The caption brings its own look: the inherited style preset would
        // show as selected in the inspector while describing something else.
        design.style.preset_id = "";
        design.style.aesthetics = String(style.aesthetics || "").trim();
        design.style.lighting = String(style.lighting || "").trim();
        design.style.color_palette = cleanPalette(style.color_palette || [], IMAGE_PALETTE_CAP);
        // photo XOR art_style decides the medium, exactly as _build_style_description
        // chose between them on the way out.
        const photo = String(style.photo || "").trim();
        if (photo) {
            design.style.photo = photo;
            design.style.medium = "photograph";
        } else {
            design.style.art_style = String(style.art_style || "").trim();
            design.style.medium = String(style.medium || "").trim() || design.style.medium;
        }
    }

    const comp = data.compositional_deconstruction;
    if (comp && typeof comp === "object") {
        design.background = String(comp.background || "").trim();
        const elements = Array.isArray(comp.elements) ? comp.elements : [];
        design.blocks = elements
            .map((element, index) => elementToBlock(element, index, design))
            .filter(Boolean);
    }

    const hasContent =
        design.blocks.length || design.background || design.high_level_description ||
        design.style.aesthetics || design.style.lighting;
    return hasContent ? design : null;
}

function elementToBlock(element, index, design) {
    if (!element || typeof element !== "object") return null;
    const rect = bboxToRect(element.bbox) || fallbackRect(index);
    const palette = cleanPalette(element.color_palette || [], ELEMENT_PALETTE_CAP);
    const desc = String(element.desc || "").trim();

    // A small model sometimes labels an object "text" and then describes it in
    // `desc` without ever giving a `text` field. Dropping it would silently
    // lose a block the model did place, so it becomes what it actually is.
    const text = String(element.text ?? "");
    if (String(element.type) === "text" && text.trim()) {
        return {
            id: makeBlockId(),
            type: "text",
            rect,
            text,
            font_preset_id: design.style.font_preset_id || "",
            weight: "Bold",
            // The text arrives exactly as it must be rendered, so re-casing it
            // in the editor would change what the image says.
            case: "As-typed",
            // ⚠️ The desc goes out VERBATIM (raw_desc), not as desc_override:
            // composing around it added a font snippet, size, colour and an
            // outline the caption never asked for, so pasting a prompt and
            // reading it back gave a different prompt. Outline off for the same
            // reason — the caption decides, not the editor default.
            legibility: { outline: false, solid_block: false },
            visual_only: false,
            color: palette[0] || "#FFFFFF",
            outline_color: "#000000",
            plate_color: "#1A1A1A",
            desc_override: "",
            raw_desc: desc,
            raw_palette: palette,
        };
    }

    if (!desc) return null;
    return {
        id: makeBlockId(),
        type: "obj",
        rect,
        desc,
        color_palette: palette,
    };
}

// Hue (0-360) of a #RRGGBB colour that carries a hue, or null for a neutral
// (grey, near-black, near-white) — those belong to any scene.
function chromaticHue(hex) {
    const m = /^#?([0-9a-f]{6})$/i.exec(String(hex || "").trim());
    if (!m) return null;
    const n = parseInt(m[1], 16);
    const r = ((n >> 16) & 255) / 255, g = ((n >> 8) & 255) / 255, b = (n & 255) / 255;
    const max = Math.max(r, g, b), min = Math.min(r, g, b);
    const l = (max + min) / 2;
    const d = max - min;
    if (d === 0) return null;
    const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    if (s < 0.35 || l < 0.12 || l > 0.94) return null;
    let h;
    if (max === r) h = ((g - b) / d) % 6;
    else if (max === g) h = (b - r) / d + 2;
    else h = (r - g) / d + 4;
    return (h * 60 + 360) % 360;
}

/**
 * The style's image palette, minus saturated accents that belong to nothing
 * in the idea.
 *
 * ⚠️ Ideogram tries to place EVERY palette colour somewhere. The "Frozen Ice"
 * idea took studio_3d_render's palette, whose neon pink (#FF2E97) is there for a
 * rim light; in an ice scene it had nowhere to go but an extra element — a pink
 * "РО" in the user's render, a pink first letter and a pink spark in our A/B
 * (same prompt without the pink: clean). An accent is dropped only when the idea
 * HAS colours of its own (text / background / object) and none is within 60° of
 * it; an idea without a colour identity keeps the style's palette whole — there
 * the accents ARE the intended look.
 *
 * @param {string[]} palette Style palette.
 * @param {string[]} ideaColors Colours the idea itself uses.
 * @returns {string[]} The palette to keep.
 */
export function harmonizeStylePalette(palette, ideaColors) {
    const list = Array.isArray(palette) ? palette : [];
    const anchors = (Array.isArray(ideaColors) ? ideaColors : [])
        .map(chromaticHue).filter((h) => h !== null);
    if (!anchors.length) return list.slice();
    const near = (h) => anchors.some((a) => {
        const diff = Math.abs(a - h) % 360;
        return Math.min(diff, 360 - diff) <= 60;
    });
    return list.filter((c) => {
        const h = chromaticHue(c);
        return h === null || near(h);
    });
}

export function applyCase(text, mode) {
    if (mode === "UPPERCASE") return (text || "").toUpperCase();
    if (mode === "Title") {
        // Mirror Python _apply_case/_title_case_word: per line, per space-split
        // word, uppercase only the FIRST Unicode letter and leave the rest
        // verbatim (do NOT lowercase the tail — keeps 'AI'→'AI', 'iPhone'→'IPhone',
        // and works for Cyrillic). The old /\w\S*/ + toLowerCase diverged from the
        // authoritative backend, so the WYSIWYG canvas preview now matches it.
        const titleWord = (word) => {
            const m = word.match(/\p{L}/u);
            if (!m) return word;
            const i = m.index;
            return word.slice(0, i) + m[0].toUpperCase() + word.slice(i + m[0].length);
        };
        return (text || "")
            .split("\n")
            .map((line) => line.split(" ").map(titleWord).join(" "))
            .join("\n");
    }
    return text || "";
}

const WEIGHT_PHRASE = { Thin: "fine, thin strokes", Bold: "bold weight" };
const CASE_PHRASE = { UPPERCASE: "all uppercase", Title: "title case" };
// CSS numeric weight per WEIGHTS value — for the WYSIWYG previews (editor + node).
export const WEIGHT_CSS = { Thin: 300, Regular: 400, Bold: 700 };
export function weightToCss(w) { return WEIGHT_CSS[w] || 700; }
// Size is derived from the DRAWN block height (not a manual picker), reinforcing
// the bbox the model already gets — so the rendered size IS the requested size.
export function sizePhraseFromRect(rect) {
    const h = (rect && Number(rect.h)) || 0;
    if (h >= 0.25) return "huge dominant hero headline";
    if (h >= 0.12) return "large prominent headline";
    if (h >= 0.06) return "medium body text";
    return "small caption text";
}

// Mirror of compose_text_desc(): ordered, non-empty slots joined with ", ".
export function composeTextDesc(block, fontsById) {
    // A pasted caption's finished desc goes out as is (mirror of Python): see
    // compose_text_desc. The editor clears raw_desc once a lettering control moves.
    const raw = String(block.raw_desc || "").trim();
    if (raw) return raw;
    const slots = [];
    // Slot 1 (lettering style): a per-block font_desc override wins over the chosen
    // font's snippet, so the inspector can SHOW this prose, let the user EDIT it, and
    // flip the font selector to "Custom" — without ever fighting the snippet.
    const fontDesc = (block.font_desc || "").trim();
    const preset = fontsById?.[block.font_preset_id || ""];
    slots.push(fontDesc || (preset?.desc_snippet || "").trim() || "bold clean sans-serif");

    const weight = WEIGHT_PHRASE[block.weight];
    if (weight) slots.push(weight);
    const casePhrase = CASE_PHRASE[block.case];
    if (casePhrase) slots.push(casePhrase);
    slots.push(sizePhraseFromRect(block.rect));

    const color = normHex(block.color);
    if (color === "#FFFFFF" && !fontDesc && block.font_preset_id === "grotesque_black") {
        slots.push("pure white lettering (#FFFFFF), uniform white fill");
    } else if (color) slots.push(`${color} colored letters`);

    const leg = block.legibility || {};
    if (leg.outline) {
        const oc = normHex(block.outline_color);
        slots.push(oc ? `with a ${oc} outline` : "with a thin dark outline");
    }
    if (leg.solid_block) {
        const pc = normHex(block.plate_color);
        slots.push(pc ? `on a solid ${pc} color block behind the text` : "on a solid color block behind the text");
    }
    // Rendering style (crisp / soft / blurry / glowing) is intentionally NOT
    // hardcoded — it comes from the font descriptor + the user's desc_override,
    // so a "soft blurry letters" override is never fought by a forced "crisp" hint.

    if (hasCyrillic(block.text || "")) slots.push("Cyrillic script, Russian text");

    if (["left","center","right"].includes(block.align)) slots.push(block.align + "-aligned lettering");
    const override = (block.desc_override || "").trim();
    if (override) slots.push(override);

    return slots.filter(Boolean).join(", ");
}

// ── Design state ──────────────────────────────────────────────────────────── //
export function makeDefaultDesign() {
    return {
        version: 1,
        language: DEFAULT_LANG,
        layout_id: "",
        aspect_ratio: DEFAULT_ASPECT_RATIO,
        megapixels: DEFAULT_MEGAPIXELS,
        high_level_description: "",
        background: "",
        background_palette: [],
        style: {
            preset_id: "",
            aesthetics: "",
            lighting: "",
            lighting_palette: [],
            medium: "graphic_design",
            photo: "",
            art_style: "",
            color_palette: [],
            font_preset_id: "",
        },
        blocks: [],
    };
}

let _uidCounter = 0;
export function makeBlockId() {
    _uidCounter += 1;
    return `b${Date.now().toString(36)}_${_uidCounter}`;
}

// Normalize a blocks array from an untrusted source (imported design file,
// hand-edited design_json): keep only object entries and guarantee the fields
// every editor/preview code path relies on — a unique string id (selection,
// drag and delete all key off [data-id]), a known type and a rect object.
export function sanitizeBlocks(blocks) {
    if (!Array.isArray(blocks)) return [];
    const seen = new Set();
    const out = [];
    for (const raw of blocks) {
        if (!raw || typeof raw !== "object" || Array.isArray(raw)) continue;
        const block = raw;
        if (typeof block.id !== "string" || !block.id || seen.has(block.id)) block.id = makeBlockId();
        seen.add(block.id);
        if (block.type !== "text" && block.type !== "obj") block.type = "obj";
        if (!block.rect || typeof block.rect !== "object") block.rect = { x: 0.1, y: 0.1, w: 0.4, h: 0.2 };
        if (block.asset && block.desc === block.asset.filename) block.desc = "";
        out.push(block);
    }
    return out;
}

export function parseDesign(raw) {
    if (!raw || typeof raw !== "string") return makeDefaultDesign();
    try {
        const data = JSON.parse(raw);
        if (!data || typeof data !== "object") return makeDefaultDesign();
        const design = { ...makeDefaultDesign(), ...data, style: { ...makeDefaultDesign().style, ...(data.style || {}) } };
        design.blocks = sanitizeBlocks(design.blocks);
        return design;
    } catch {
        return makeDefaultDesign();
    }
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

// Compute an artboard pixel box for a given aspect that fits inside (maxW,maxH).
export function aspectFitBox(aspect, maxW, maxH) {
    const ratio = aspectToRatio(aspect);
    let w = maxW;
    let h = w / ratio;
    if (h > maxH) {
        h = maxH;
        w = h * ratio;
    }
    return { w: Math.max(1, Math.round(w)), h: Math.max(1, Math.round(h)) };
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
    const r32 = (v) => Math.max(DIM_MULTIPLE, Math.round(v / DIM_MULTIPLE) * DIM_MULTIPLE);
    const width = r32(w), height = r32(h);
    return { w: Math.min(width, 6 * height), h: Math.min(height, 6 * width) };
}

// ── Backend calls ─────────────────────────────────────────────────────────── //
let _presetsCache = null;
export async function loadPresets() {
    if (_presetsCache) return _presetsCache;
    try {
        const response = await fetch(api.apiURL(`${ROUTE_BASE}/presets`));
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        const presets = await response.json();
        if (globalThis.LiteGraph?.registered_node_types?.TS_IdeogramDesigner) {
            const shared = await fetch(api.apiURL("/ts_ideogram/presets")).catch(() => null);
            if (shared?.ok) {
                const library = await shared.json();
                for (const kind of ["layouts", "styles", "fonts"]) {
                    const byId = new Map(presets[kind].map(item => [item.id, item]));
                    for (const item of library[kind] || []) {
                        if ((kind === "layouts" || kind === "fonts") && byId.has(item.id)) continue;
                        byId.set(item.id, item);
                    }
                    presets[kind] = [...byId.values()];
                }
                presets.designs = library.designs || [];
            }
        }
        _presetsCache = presets;
        return _presetsCache;
    } catch (error) {
        // Do NOT cache the failure: a transient error (server restarting) must
        // not leave the editor preset-less until a full page reload.
        console.error("[TS Ideogram] Failed to load presets:", error);
        return { layouts: [], styles: [], fonts: [], designs: [], aspect_ratios: ASPECT_RATIOS, default_aspect_ratio: DEFAULT_ASPECT_RATIO };
    }
}

export function fontsById(presets) {
    const map = {};
    (presets?.fonts || []).forEach((font) => {
        if (font?.id) map[font.id] = font;
    });
    return map;
}

export async function fetchCaptionPreview(designJson) {
    try {
        const response = await fetch(api.apiURL(`${ROUTE_BASE}/preview`), {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ design_json: designJson }),
        });
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        return await response.json();
    } catch (error) {
        console.warn("[TS Ideogram] Caption preview failed:", error);
        return null;
    }
}

// Filename of the graph-image reference cached by the node's execute() for
// this node id (the optional IMAGE input), or null. Lets the editor offer the
// connected image as a tracing underlay.
export async function fetchGraphRef(nodeId) {
    try {
        const r = await fetch(api.apiURL(`${ROUTE_BASE}/graph_ref?node_id=${encodeURIComponent(String(nodeId))}`));
        if (!r.ok) return null;
        const d = await r.json();
        return d && typeof d.filename === "string" && d.filename ? d.filename : null;
    } catch { return null; }
}

// Build a /view URL for an input-dir image (reference underlay).
export function inputViewUrl(filename, subfolder = "", type = "input") {
    const params = new URLSearchParams({ filename: filename || "", type, subfolder: subfolder || "" });
    return api.apiURL(`/view?${params.toString()}`);
}

// ── Curated style preset libraries ──────────────────────────────────────────── //
// Each preset carries a localized label (ru/en) and `v` — the English prompt
// fragment dropped verbatim into the matching style_description field. The
// caption stays plain prose, so the Python builder is untouched: these dropdowns
// only fill style.aesthetics / style.lighting / style.art_style|photo / background.

export const MOOD_PRESETS = [
    { id: "bold", ru: "Дерзко и сочно", en: "Bold & punchy", v: "bold and punchy, vibrant, high energy" },
    { id: "calm", ru: "Спокойно и минимально", en: "Calm & minimal", v: "calm, minimal, lots of negative space" },
    { id: "luxe", ru: "Премиально / люкс", en: "Luxurious", v: "luxurious, premium, elegant and refined" },
    { id: "retro", ru: "Ретро / винтаж", en: "Retro vintage", v: "retro vintage, nostalgic, aged texture" },
    { id: "cozy", ru: "Тёплый и уютный", en: "Warm & cozy", v: "warm and cozy, inviting, soft and friendly" },
    { id: "tech", ru: "Технологично / футуризм", en: "High-tech", v: "high-tech, futuristic, sleek and clean" },
    { id: "playful", ru: "Игриво и весело", en: "Playful & fun", v: "playful, fun, whimsical and cheerful" },
    { id: "cinematic", ru: "Драматично / кино", en: "Cinematic", v: "dramatic, cinematic, moody atmosphere" },
    { id: "organic", ru: "Натурально / эко", en: "Natural & organic", v: "natural, organic, earthy and handmade" },
    { id: "edgy", ru: "Гранж / андеграунд", en: "Grungy & edgy", v: "grungy, edgy, raw underground vibe" },
    { id: "dreamy", ru: "Мечтательно / пастель", en: "Dreamy pastel", v: "dreamy, soft pastel, ethereal and airy" },
    { id: "corporate", ru: "Деловой / чистый", en: "Clean corporate", v: "clean corporate, professional, trustworthy" },
];

export const LIGHTING_PRESETS = [
    { id: "daylight", ru: "Яркий дневной", en: "Bright daylight", v: "bright natural daylight" },
    { id: "studio", ru: "Мягкий студийный", en: "Soft studio", v: "soft even studio lighting" },
    { id: "golden", ru: "Золотой час", en: "Golden hour", v: "warm golden hour backlight" },
    { id: "dramatic", ru: "Драматичные тени", en: "Dramatic shadows", v: "dramatic chiaroscuro shadows, strong contrast" },
    { id: "neon", ru: "Неоновое свечение", en: "Neon glow", v: "vivid neon glow, colorful rim light" },
    { id: "backlit", ru: "Контровой свет", en: "Backlit rim", v: "strong backlight, glowing rim, silhouette" },
    { id: "overcast", ru: "Рассеянный пасмурный", en: "Soft overcast", v: "soft diffuse overcast light" },
    { id: "spotlight", ru: "Ночь / софит", en: "Night spotlight", v: "dark scene, focused spotlight" },
    { id: "highkey", ru: "Высокий ключ", en: "High-key", v: "high-key, bright and airy, minimal shadows" },
    { id: "lowkey", ru: "Низкий ключ", en: "Low-key", v: "low-key, deep shadows, moody" },
    { id: "godrays", ru: "Объёмные лучи света", en: "Sun beams", v: "volumetric god rays, atmospheric haze" },
    { id: "product", ru: "Предметный софтбокс", en: "Product softbox", v: "clean product softbox lighting, soft reflections" },
];

export const BACKGROUND_PRESETS = [
    { id: "solid", ru: "Сплошной цвет", en: "Solid color", v: "clean solid color background", colors: ["#0F172A", "#F1F5F9", "#2563EB", "#E2E8F0"] },
    { id: "gradient", ru: "Плавный градиент", en: "Smooth gradient", v: "smooth multi-tone gradient background", colors: ["#6D28D9", "#2563EB", "#06B6D4", "#F472B6"] },
    { id: "studio_dark", ru: "Тёмная студия", en: "Dark studio", v: "seamless dark studio backdrop with a soft vignette", colors: ["#0A0A0F", "#1A1A22", "#2A2A35", "#454552"] },
    { id: "studio_light", ru: "Светлая студия", en: "Light studio", v: "clean light seamless studio backdrop, soft falloff", colors: ["#FFFFFF", "#F2F4F7", "#E2E8F0", "#CBD5E1"] },
    { id: "bokeh", ru: "Размытие / боке", en: "Blurred bokeh", v: "blurred background with soft glowing bokeh orbs", colors: ["#1A1330", "#3B2A6B", "#FFB37D", "#FFE08A"] },
    { id: "neon_city", ru: "Неоновый город", en: "Neon city night", v: "blurred neon city street at night, glowing signs and wet reflections", colors: ["#0B0B16", "#1A0E2E", "#FF2E97", "#22D3FF", "#B026FF"] },
    { id: "dark_moody", ru: "Тёмный драматичный", en: "Dark moody", v: "dark moody atmospheric backdrop with drifting haze", colors: ["#08090C", "#14161C", "#22262F", "#3A3F4B"] },
    { id: "brick_wall", ru: "Кирпичная стена", en: "Brick wall", v: "dark textured brick wall at night, weathered mortar", colors: ["#1A1012", "#2E1A1A", "#5C2E2A", "#8A4B3C"] },
    { id: "sunset_sky", ru: "Закатное небо", en: "Sunset sky", v: "warm sunset sky with soft gradient clouds", colors: ["#2B1055", "#7B2D8E", "#FF6B6B", "#FF9E5E", "#FFD36E"] },
    { id: "cosmic_space", ru: "Космос / туманность", en: "Cosmic space", v: "deep space with stars and a colorful glowing nebula", colors: ["#05050F", "#140A2E", "#3B1E6B", "#7A2E8C", "#22D3FF"] },
    { id: "luxury_dark", ru: "Тёмный люкс", en: "Luxe dark", v: "dark elegant backdrop with subtle gold accents", colors: ["#0A0A0A", "#1A1A1A", "#C9A227", "#E8D8A0"] },
    { id: "nature_green", ru: "Природа / зелень", en: "Nature green", v: "lush green natural outdoor scenery with soft light", colors: ["#1B3A2B", "#2E6B4F", "#6BBF59", "#A7D88B", "#EAF3D6"] },
    { id: "abstract_fluid", ru: "Абстракция / флюид", en: "Abstract fluid", v: "abstract flowing liquid shapes, vivid and layered", colors: ["#3A0CA3", "#7209B7", "#F72585", "#4CC9F0", "#4361EE"] },
    { id: "paper_craft", ru: "Бумага / крафт", en: "Paper & craft", v: "textured kraft paper background, organic grain", colors: ["#F3E9D2", "#E4D2A8", "#C9A878", "#8A6E45"] },
    { id: "grunge", ru: "Гранж-текстура", en: "Grunge texture", v: "grungy distressed textured wall, raw and edgy", colors: ["#1C1B19", "#3A362E", "#6B6051", "#9A8C73"] },
    { id: "geometric", ru: "Геометрия / паттерн", en: "Geometric pattern", v: "bold geometric pattern background, repeating motif", colors: ["#0F172A", "#F1F5F9", "#FF2D55", "#FFD500", "#1E90FF"] },
    { id: "glow_mesh", ru: "Свечение / меш", en: "Glow mesh", v: "soft glowing mesh gradient, dreamy and ethereal", colors: ["#1A1330", "#5B3A8C", "#C77DFF", "#7DD3FC", "#FBC2EB"] },
    { id: "minimal", ru: "Минимальный / пусто", en: "Minimal / none", v: "minimal plain background, lots of whitespace", colors: ["#FFFFFF", "#FAFAFA", "#EEEEEE", "#111111"] },
];

/**
 * An idea's sentence with its on-image words in the design's language.
 *
 * Idea sentences are English and quote the English literal ('SWEET'), while a
 * Russian design puts the Russian one («СЛАДКО») into the text block — the
 * caption then asked for two different words at once.
 */
export function localizeBriefHld(brief, lang, background = "") {
    let sentence = String(brief?.v || "");
    if (background && !sentence.includes(background)) sentence += "\n" + background;
    for (const tx of brief?.texts || []) {
        const literal = lang === "en" ? (tx.en ?? tx.ru) : (tx.ru ?? tx.en);
        if (tx.en && literal && literal !== tx.en) sentence = sentence.split(tx.en).join(literal);
    }
    return sentence;
}

/**
 * Whether the design's scene sentence still describes its layers.
 *
 * ⚠️ Owner's case (05.10.2026): an idea's sentence named a "buy-now button" and
 * the headline 'SWEET'; the price plate was deleted and the headline retyped,
 * and Ideogram still drew the plate. The sentence is stale as soon as one of
 * the idea's layers is gone, or its text / description no longer is the idea's
 * — then build_caption writes the sentence from the layers instead. A sentence
 * the person wrote (or edited) is never stale: it is theirs.
 *
 * @param {object} design Editor state.
 * @param {object} briefsByLayout LAYOUT_BRIEFS.
 */
export function hldIsStale(design, briefsByLayout = LAYOUT_BRIEFS) {
    const sentence = String(design?.high_level_description || "").trim();
    const sceneOnly = design?.hld_scene_only && sentence === (design.hld_template_background || "").trim();
    if (!sentence && !sceneOnly) return false;
    const briefs = briefsByLayout?.[design?.layout_id] || [];
    const lang = design?.language || DEFAULT_LANG;
    const brief = briefs.find((b) => b.v === design?.hld_brief_v)
        || briefs.find((b) => b.v === sentence || localizeBriefHld(b, lang) === sentence);
    if (!brief) return false;
    if (!sceneOnly && sentence !== brief.v && sentence !== localizeBriefHld(brief, lang)
        && sentence !== localizeBriefHld(brief, lang, design.hld_template_background)) return false;
    const blocks = Array.isArray(design?.blocks) ? design.blocks : [];
    const same = (a, b) => String(a || "").trim() === String(b || "").trim();
    for (const object of brief.objects || []) {
        const block = blocks.find((b) => b?.type === "obj" && b.role === object.role);
        if (!block || !same(block.desc, object.desc)) return true;
    }
    for (const tx of brief.texts || []) {
        const block = blocks.find((b) => b?.type === "text" && b.role === tx.role);
        if (!block || block.visual_only) return true;
        if (!same(block.text, tx.en) && !same(block.text, tx.ru)) return true;
    }
    return false;
}

// Keep untouched catalogue prose only while its subject still matches the layers.
export function syncTemplateScene(design) {
    if (design.separate_scene) return false;
    const stale = hldIsStale(design);
    const old = design.high_level_description;
    if (stale) {
        design.hld_stale = true;
        if (!design.hld_scene_only) {
            design.hld_template_prompt ||= old;
            design.high_level_description = design.hld_template_background || "";
            design.hld_scene_only = true;
        }
    } else {
        delete design.hld_stale;
        if (design.hld_scene_only && old === (design.hld_template_background || "")) {
            design.high_level_description = design.hld_template_prompt;
        }
        delete design.hld_scene_only;
    }
    return old !== design.high_level_description;
}

// Advertising layouts share editable slots. Keep their order stable for saved artwork IDs.
function campaign(ru, en, style, scene, background, palette, product, headline, credit) {
    const rect = ([x, y, w, h]) => ({x, y, w, h});
    const line = (role, [ru, en, font, color, bounds]) => ({
        role, ru, en, font_preset_id:font, color, rect:rect(bounds),
        weight:role === "headline" ? "Bold" : "Regular",
        legibility:{outline:false, solid_block:false},
    });
    return {
        ru, en, v:scene, background, palette, style_preset_id:style,
        objects:[{role:"product", desc:product[0], rect:rect(product[1])}],
        texts:[line("headline", headline), line("cta", credit)],
    };
}

function mockup(ru, en, scene, background, artwork, x, y, size, palette) {
    return {
        ru, en, v:scene, background, palette, style_preset_id:"editorial",
        objects:[{role:"mockup_art", desc:artwork, rect:{x,y,w:size,h:size}}],
        texts:[],
    };
}

// Each built-in layout has editable briefs. The scene description is English,
// while the variant names and on-image copy follow the document language.
export const LAYOUT_BRIEFS = {
    youtube_thumbnail: [
        {
            ru: "Дизайн обложек",
            en: "Cover design",
            v: "A saturated golden yellow graphic-design tutorial banner. On the right third a smiling short-haired white Russian man, 32, trimmed beard, beige polo, points left. Across the left two thirds stack three thin wide horizontal examples: a dark stage with singers, black folded silk with a beauty portrait, black and yellow fitness strip. Red rounded play triangles and small floating white cards at the edges. Small tilted black masthead above the stack.",
            style_preset_id: "bold_commercial",
            objects: [{"role": "subject", "desc": "Smiling white Russian man aged 32 with short hair and a trimmed beard, wearing a beige polo and pointing left.", "rect": {"x": 0.02, "y": 0.07, "w": 0.97, "h": 0.92}}],
            texts: [{"role": "headline", "ru": "ДИЗАЙН ВИДЕООБЛОЖЕК", "en": "ДИЗАЙН ВИДЕООБЛОЖЕК", "rect": {"x": 0.06, "y": 0.07, "w": 0.63, "h": 0.14}, "color": "#FFFFFF", "font_preset_id": "grotesque_black", "weight": "Bold", "legibility": {"outline": false, "solid_block": false}}, {"role": "accent", "ru": "МУЗЫКА", "en": "МУЗЫКА", "rect": {"x": 0.23, "y": 0.29, "w": 0.3, "h": 0.075}, "color": "#FFFFFF", "font_preset_id": "grotesque_black", "weight": "Bold", "legibility": {"outline": false, "solid_block": false}}, {"role": "beauty", "ru": "КРАСОТА", "en": "КРАСОТА", "rect": {"x": 0.27, "y": 0.5, "w": 0.3, "h": 0.075}, "color": "#FFFFFF", "font_preset_id": "grotesque_black", "weight": "Bold", "legibility": {"outline": false, "solid_block": false}}, {"role": "sport", "ru": "СПОРТ И МОТИВАЦИЯ", "en": "СПОРТ И МОТИВАЦИЯ", "rect": {"x": 0.12, "y": 0.73, "w": 0.41, "h": 0.075}, "color": "#FFE04A", "font_preset_id": "grotesque_black", "weight": "Bold", "legibility": {"outline": false, "solid_block": false}}],
            replace_template_text: true,
            palette: ["#FFD42A", "#101015", "#EC302A"],
            background: "A saturated golden yellow graphic-design tutorial banner.",
        },
        {
            ru: "История кофейни",
            en: "Coffee empire",
            v: "Sepia archival Seattle coffee storefront fills the left half, a dark green Seattle skyline on the right, large round green and ivory mermaid coffee emblem at upper right. In the centre-right foreground a silver-haired clean-shaven businessman in his sixties in a dark jacket holds a takeaway coffee cup up at shoulder height. Serious half-smile, cinematic documentary cover, black vignette deepening towards the bottom. Storefront is dim and letterless.",
            style_preset_id: "cinematic",
            objects: [{"role": "subject", "desc": "Silver-haired clean-shaven businessman in his sixties in a dark jacket, holding a takeaway cup at shoulder height with a serious half-smile.", "rect": {"x": 0.25, "y": 0.0, "w": 0.68, "h": 0.85}}],
            texts: [{"role": "headline", "ru": "ОН ПРОДАВАЛ", "en": "ОН ПРОДАВАЛ", "rect": {"x": 0.08, "y": 0.78, "w": 0.55, "h": 0.16}, "color": "#FFFFFF", "font_preset_id": "grotesque_black", "weight": "Bold", "legibility": {"outline": false, "solid_block": false}}, {"role": "accent", "ru": "НЕ КОФЕ", "en": "НЕ КОФЕ", "rect": {"x": 0.64, "y": 0.78, "w": 0.32, "h": 0.16}, "color": "#FF2522", "font_preset_id": "grotesque_black", "weight": "Bold", "legibility": {"outline": false, "solid_block": false}}],
            replace_template_text: true,
            palette: ["#16251C", "#F2EBDB", "#FF2522"],
            background: "Sepia archival Seattle coffee storefront fills the left half, a dark green Seattle skyline on the right, large round green and ivory mermaid coffee emblem at upper right.",
        },
        {
            ru: "Кто дёргает за нити",
            en: "Puppet strings",
            v: "A widescreen documentary poster with a single bearded presenter isolated on the right and a graphic puppet tableau in the red field on the left. No lettering.",
            style_preset_id: "editorial",
            objects: [{"role": "subject", "desc": "A single photographic portrait of a white Russian man aged 36 with short side-parted chestnut hair, beard and green shirt. Direct serious eye contact. One uninterrupted close crop from forehead to chest on the far right.", "rect": {"x": 0.56, "y": 0.01, "w": 0.44, "h": 0.99}}],
            texts: [],
            replace_template_text: true,
            palette: ["#EF0012", "#111413", "#1B4738"],
            background: "Vermilion graphic field. At upper left a huge black gloved hand with four white strings descending to four tiny black walking silhouettes on the ground. Green banknotes at the upper corners.",
        },
        {
            ru: "Семь привычек",
            en: "Seven habits",
            v: "A whiteboard explainer, pure white paper, black felt-tip stick-figure on the lower left slumped at a desk under a scribble cloud, another stick figure on the right standing upright with a yellow glowing brain, pointing upwards. Tiny hand-drawn open book, target and trophy in the right margin. Broad curved arrow between the figures. Central hand-painted lettering stacked in three lines, alternating vermilion and black.",
            style_preset_id: "handcrafted_artistic",
            objects: [{"role": "subject", "desc": "Two black felt-tip stick figures: one slumped at a desk with a scribble cloud and one pointing upward with a glowing yellow brain; a broad curved arrow connects them.", "rect": {"x": 0, "y": 0.01, "w": 1, "h": 0.98}}],
            texts: [{"role": "headline", "ru": "7 ПРИВЫЧЕК", "en": "7 ПРИВЫЧЕК", "rect": {"x": 0.28, "y": 0.05, "w": 0.47, "h": 0.23}, "color": "#CC1519", "font_preset_id": "brush_marker", "weight": "Bold", "legibility": {"outline": false, "solid_block": false}}, {"role": "accent", "ru": "ДЛЯ ОСТРОГО", "en": "ДЛЯ ОСТРОГО", "rect": {"x": 0.27, "y": 0.34, "w": 0.49, "h": 0.21}, "color": "#141414", "font_preset_id": "brush_marker", "weight": "Bold", "legibility": {"outline": false, "solid_block": false}}, {"role": "third", "ru": "УМА", "en": "УМА", "rect": {"x": 0.39, "y": 0.58, "w": 0.25, "h": 0.2}, "color": "#CA171A", "font_preset_id": "brush_marker", "weight": "Bold", "legibility": {"outline": false, "solid_block": false}}, {"role": "before", "ru": "ДО", "en": "ДО", "rect": {"x": 0.1, "y": 0.88, "w": 0.13, "h": 0.09}, "color": "#141414", "font_preset_id": "grotesque_black", "weight": "Bold", "legibility": {"outline": false, "solid_block": false}}, {"role": "after", "ru": "ПОСЛЕ", "en": "ПОСЛЕ", "rect": {"x": 0.74, "y": 0.88, "w": 0.2, "h": 0.09}, "color": "#CA171A", "font_preset_id": "grotesque_black", "weight": "Bold", "legibility": {"outline": false, "solid_block": false}}],
            replace_template_text: true,
            palette: ["#FFFFFF", "#151515", "#D22021"],
            background: "A whiteboard explainer, pure white paper, black felt-tip stick-figure on the lower left slumped at a desk under a scribble cloud, another stick figure on the right standing upright with a yellow glowing brain, pointing upwards.",
        },
        {
            ru: "Цитата на чёрном",
            en: "Quote in the dark",
            v: "Almost black smoky background fading into dark oxblood at bottom right. On the right, close crop of an adult white Russian man in a plain black baseball cap and chunky square black eyeglasses, clean-shaven, touching cheek with index finger, looking thoughtfully towards the text. Three tightly stacked left-aligned lines in heavy uncondensed sans, white, red, white.",
            style_preset_id: "cinematic",
            objects: [{"role": "subject", "desc": "Close portrait of a clean-shaven white Russian man in a plain black baseball cap and chunky square glasses, touching his cheek with his index finger and looking left thoughtfully.", "rect": {"x": 0.54, "y": 0.02, "w": 0.46, "h": 0.98}}],
            texts: [{"role": "headline", "ru": "«БЕЗ ЭТОГО", "en": "«БЕЗ ЭТОГО", "rect": {"x": 0.04, "y": 0.28, "w": 0.5, "h": 0.15}, "color": "#FFFFFF", "font_preset_id": "grotesque_black", "weight": "Bold", "legibility": {"outline": false, "solid_block": false}}, {"role": "accent", "ru": "ТЫ ЗАСТРЯНЕШЬ", "en": "ТЫ ЗАСТРЯНЕШЬ", "rect": {"x": 0.04, "y": 0.45, "w": 0.54, "h": 0.15}, "color": "#FB2420", "font_preset_id": "grotesque_black", "weight": "Bold", "legibility": {"outline": false, "solid_block": false}}, {"role": "third", "ru": "НАВСЕГДА»", "en": "НАВСЕГДА»", "rect": {"x": 0.04, "y": 0.62, "w": 0.49, "h": 0.15}, "color": "#FFFFFF", "font_preset_id": "grotesque_black", "weight": "Bold", "legibility": {"outline": false, "solid_block": false}}],
            replace_template_text: true,
            palette: ["#0F0D0D", "#FFFDF4", "#F12320"],
            background: "Almost black smoky background fading into dark oxblood at bottom right.",
        },
        {
            ru: "От мечты до краха",
            en: "From dream to downfall",
            v: "Moody football documentary montage. One huge centrally framed dark curly-haired Argentine football legend with weathered face, frontal stare, grey desaturated skin; two much smaller young footballers in burgundy and gold jerseys flank him behind. Dim maroon stadium nearly black at top. Strong red grading below, serious archival texture. Lower headline in heavy italic sports lettering.",
            style_preset_id: "cinematic",
            objects: [{"role": "subject", "desc": "A weathered dark curly-haired football legend in a large desaturated frontal portrait, flanked by two smaller footballers in burgundy and gold jerseys.", "rect": {"x": 0.02, "y": 0.04, "w": 0.96, "h": 0.8}}],
            texts: [{"role": "headline", "ru": "ОТ МЕЧТЫ ДО", "en": "ОТ МЕЧТЫ ДО", "rect": {"x": 0.03, "y": 0.79, "w": 0.62, "h": 0.17}, "color": "#FFFFFF", "font_preset_id": "grotesque_black", "weight": "Bold", "legibility": {"outline": false, "solid_block": false}}, {"role": "accent", "ru": "КРАХА", "en": "КРАХА", "rect": {"x": 0.66, "y": 0.79, "w": 0.31, "h": 0.17}, "color": "#F02025", "font_preset_id": "grotesque_black", "weight": "Bold", "legibility": {"outline": false, "solid_block": false}}],
            replace_template_text: true,
            palette: ["#200E16", "#EEECE2", "#E72328"],
            background: "Moody football documentary montage.",
        },
        {
            ru: "Личный видеоканал",
            en: "Personal channel",
            v: "Purple and indigo widescreen channel banner with layered diagonal lavender shards. Just right of centre a white Russian man aged 32 in a blue-grey sweater and charcoal scarf, short brown hair, folded arms, shown to the hips. Flat amber name ribbon from left edge to his waist and red subscription bar on the right. Crisp high-contrast cutout, ample negative space at the top.",
            style_preset_id: "bold_commercial",
            objects: [{"role": "subject", "desc": "White Russian man aged 32 with short brown hair, blue-grey sweater and charcoal scarf, arms folded in a crisply cut hip-length portrait.", "rect": {"x": 0.39, "y": 0.1, "w": 0.34, "h": 0.9}}],
            texts: [{"role": "headline", "ru": "АЛЕКСЕЙ ВОЛКОВ", "en": "АЛЕКСЕЙ ВОЛКОВ", "rect": {"x": 0.04, "y": 0.49, "w": 0.43, "h": 0.13}, "color": "#282444", "font_preset_id": "grotesque_black", "weight": "Bold", "legibility": {"outline": false, "solid_block": false}}, {"role": "accent", "ru": "ПОДПИШИСЬ", "en": "ПОДПИШИСЬ", "rect": {"x": 0.7, "y": 0.63, "w": 0.29, "h": 0.12}, "color": "#FFFFFF", "font_preset_id": "grotesque_black", "weight": "Bold", "legibility": {"outline": false, "solid_block": false}}, {"role": "third", "ru": "НОВЫЕ ВИДЕО КАЖДЫЙ ДЕНЬ", "en": "НОВЫЕ ВИДЕО КАЖДЫЙ ДЕНЬ", "rect": {"x": 0.04, "y": 0.36, "w": 0.43, "h": 0.075}, "color": "#FFFFFF", "font_preset_id": "grotesque_black", "weight": "Bold", "legibility": {"outline": false, "solid_block": false}}],
            replace_template_text: true,
            palette: ["#54388F", "#F4A837", "#EF1928"],
            background: "Purple and indigo widescreen channel banner with layered diagonal lavender shards.",
        },
        {
            ru: "Футбольный трофей",
            en: "Football trophy",
            v: "A surreal football video thumbnail, no text. Close stadium portrait: on the left a smiling Cristiano Ronaldo likeness with white eyes as if wearing a flexible face mask, on the right a young adult short dark curly-haired footballer in a red jersey lifts the top of the mask by its hair with one hand and holds a gold globe football trophy beside his cheek with the other. Tight two-face crop, red sports fabric, vivid night-blue stadium, bright floodlights on both sides. No logos or labels.",
            style_preset_id: "cinematic",
            objects: [{"role": "subject", "desc": "A smiling Ronaldo-like face mask with white eyes alongside a short, dark curly-haired footballer in a red jersey, lifting the mask with one hand and holding a gold globe trophy with the other.", "rect": {"x": 0.01, "y": 0, "w": 0.98, "h": 1}}],
            texts: [],
            replace_template_text: true,
            palette: ["#102B42", "#C62931", "#CEA64A"],
            background: "A surreal football video thumbnail, no text.",
        },
        {
            ru: "Цена контроля",
            en: "The price of control",
            v: "Alternative cut of the red investigative poster. On left, a giant black hand dangling white puppet strings above three anonymous walking silhouettes and falling banknotes. On the right a short-haired bearded white Russian male journalist in a deep green shirt against a blazing red wall. Reserve a narrow black band at the bottom for a single question.",
            style_preset_id: "editorial",
            objects: [{"role": "subject", "desc": "A short-haired bearded white Russian journalist in a deep green shirt alongside a giant black hand, white puppet strings, anonymous silhouettes and falling banknotes.", "rect": {"x": 0, "y": 0, "w": 1, "h": 0.8}}],
            texts: [{"role": "headline", "ru": "КТО ДЁРГАЕТ", "en": "КТО ДЁРГАЕТ", "rect": {"x": 0.045, "y": 0.79, "w": 0.48, "h": 0.16}, "color": "#FFFFFF", "font_preset_id": "grotesque_black", "weight": "Bold", "legibility": {"outline": false, "solid_block": false}}, {"role": "accent", "ru": "ЗА НИТИ?", "en": "ЗА НИТИ?", "rect": {"x": 0.54, "y": 0.79, "w": 0.41, "h": 0.16}, "color": "#FFD664", "font_preset_id": "grotesque_black", "weight": "Bold", "legibility": {"outline": false, "solid_block": false}}],
            replace_template_text: true,
            palette: ["#E5252A", "#151515", "#FFCD54"],
            background: "Alternative cut of the red investigative poster.",
        },
        {
            ru: "Финальный свисток",
            en: "Final whistle",
            v: "Alternative cut of a sports documentary cover. A large desaturated face of a dark-haired former football captain at the centre, two smaller teammates in burgundy jerseys at the far edges. Red-black night stadium background. Low floodlights rim-light the players; one massive italic Cyrillic title along the bottom.",
            style_preset_id: "cinematic",
            objects: [{"role": "subject", "desc": "Large desaturated face of a dark-haired former football captain flanked by two smaller teammates in burgundy jerseys.", "rect": {"x": 0.025, "y": 0.025, "w": 0.95, "h": 0.79}}],
            texts: [{"role": "headline", "ru": "ПОСЛЕДНИЙ", "en": "ПОСЛЕДНИЙ", "rect": {"x": 0.035, "y": 0.79, "w": 0.55, "h": 0.16}, "color": "#FFFFFF", "font_preset_id": "grotesque_black", "weight": "Bold", "legibility": {"outline": false, "solid_block": false}}, {"role": "accent", "ru": "МАТЧ", "en": "МАТЧ", "rect": {"x": 0.61, "y": 0.79, "w": 0.35, "h": 0.16}, "color": "#EF292C", "font_preset_id": "grotesque_black", "weight": "Bold", "legibility": {"outline": false, "solid_block": false}}],
            replace_template_text: true,
            palette: ["#210D12", "#F3EDE1", "#E22D30"],
            background: "Alternative cut of a sports documentary cover.",
        },
    ],
    ad_poster: [
        {
            ru: "Архив обуви",
            en: "Footwear archive",
            v: "A single oxblood leather shoe sits beside a dusty empty footprint of its missing partner. Top-down hard studio light. The missing shoe communicates scarcity, without sale stickers. Compose the subject, headline and credit as one finished poster.",
            style_preset_id: "photoreal_product",
            objects: [{"role": "product", "desc": "One oxblood leather shoe beside the dusty footprint of its missing partner.", "rect": {"x": 0.06, "y": 0.08, "w": 0.88, "h": 0.68}}],
            texts: [{"role": "headline", "en": "Last pair", "ru": "Последняя пара", "font_preset_id": "grotesque_black", "color": "#302722", "rect": {"x": 0.07, "y": 0.7, "w": 0.8, "h": 0.16}, "legibility": {"outline": false, "solid_block": false}, "weight": "Bold"}, {"role": "cta", "en": "Archive collection", "ru": "Архивная коллекция", "color": "#302722", "font_preset_id": "humanist_sans", "rect": {"x": 0.08, "y": 0.9, "w": 0.76, "h": 0.045}, "legibility": {"outline": false, "solid_block": false}, "weight": "Regular"}],
            palette: ["#E4D9C6", "#302722", "#933F45"],
            background: "An uninterrupted #E4D9C6 field behind the subjects. Leave the typesetting area quiet.",
        },
        {
            ru: "Показ ателье",
            en: "Atelier runway",
            v: "An adult white Russian model, 32, platinum cropped waves, holds one edge of an opaque aubergine silk gown; the bias cut creates a single diagonal from her exposed shoulder across the whole page. Quiet fashion photograph. Compose the subject, headline and credit as one finished poster.",
            style_preset_id: "editorial",
            objects: [{"role": "product", "desc": "White Russian model aged 32 with cropped platinum waves, holding the edge of her opaque aubergine silk gown; the bias cut forms a long diagonal from her exposed shoulder.", "rect": {"x": 0.22, "y": 0.04, "w": 0.77, "h": 0.83}}],
            texts: [{"role": "headline", "en": "On the bias", "ru": "По косой", "font_preset_id": "didone_luxury", "color": "#F4E3D0", "rect": {"x": 0.055, "y": 0.1, "w": 0.55, "h": 0.24}, "legibility": {"outline": false, "solid_block": false}, "weight": "Regular"}, {"role": "cta", "en": "Evening runway", "ru": "Вечерний показ", "color": "#F4E3D0", "font_preset_id": "humanist_sans", "rect": {"x": 0.06, "y": 0.89, "w": 0.76, "h": 0.06}, "legibility": {"outline": false, "solid_block": false}, "weight": "Regular"}],
            palette: ["#291D2C", "#F4E3D0", "#BB929A"],
            background: "An uninterrupted #291D2C field behind the subjects. Leave the typesetting area quiet.",
        },
        {
            ru: "Кампания мастерской",
            en: "Workshop campaign",
            v: "A macro photograph of a torn indigo canvas work jacket held together by one high-visibility orange repair seam. Hands of a short-haired white Russian male tailor aged 45 keep the two panels under tension. Compose the subject, headline and credit as one finished poster.",
            style_preset_id: "editorial",
            objects: [{"role": "product", "desc": "A macro photograph of a torn indigo canvas work jacket held together by one high-visibility orange repair seam. Hands of a short-haired white Russian male tailor aged 45 keep the two panels under tension.", "rect": {"x": 0.13, "y": 0.19, "w": 0.76, "h": 0.63}}],
            texts: [{"role": "headline", "en": "Held by a seam", "ru": "Шов держит", "font_preset_id": "slab_serif_heavy", "color": "#F8E8CF", "rect": {"x": 0.07, "y": 0.05, "w": 0.85, "h": 0.13}, "legibility": {"outline": false, "solid_block": false}, "weight": "Bold"}, {"role": "cta", "en": "Workwear collection", "ru": "Рабочая коллекция", "font_preset_id": "humanist_sans", "color": "#F8E8CF", "rect": {"x": 0.1, "y": 0.87, "w": 0.8, "h": 0.055}, "legibility": {"outline": false, "solid_block": false}, "weight": "Regular"}],
            palette: ["#192C43", "#F8E8CF", "#E47736"],
            background: "An uninterrupted #192C43 field behind the subjects. Leave the typesetting area quiet.",
        },
        {
            ru: "Предметная премьера",
            en: "Object launch",
            v: "A small brushed aluminium desk lamp illuminates only a sharp wedge of apricot wall. The cone of light acts as the composition's largest geometric shape. No other furniture. Compose the subject, headline and credit as one finished poster.",
            style_preset_id: "photoreal_product",
            objects: [{"role": "product", "desc": "A small brushed-aluminium desk lamp casting a sharp wedge of light.", "rect": {"x": 0.03, "y": 0.04, "w": 0.7, "h": 0.9}}],
            texts: [{"role": "headline", "en": "First light", "ru": "Первый свет", "font_preset_id": "geometric_sans", "color": "#F7E7CF", "rect": {"x": 0.55, "y": 0.18, "w": 0.41, "h": 0.27}, "legibility": {"outline": false, "solid_block": false}, "weight": "Bold"}, {"role": "cta", "en": "Lamp premiere", "ru": "Премьера светильника", "color": "#F7E7CF", "font_preset_id": "humanist_sans", "rect": {"x": 0.53, "y": 0.81, "w": 0.42, "h": 0.09}, "legibility": {"outline": false, "solid_block": false}, "weight": "Regular"}],
            palette: ["#403847", "#F7E7CF", "#F9AC6C"],
            background: "An uninterrupted #403847 field behind the subjects. Leave the typesetting area quiet.",
        },
        {
            ru: "Музыкальная афиша",
            en: "Music campaign",
            v: "Seven scarlet loudspeaker cones photographed overhead like ripples in a pool, with one cone missing. The missing circle opens onto vivid blue. Festival screenprint with a strong single silhouette. Compose the subject, headline and credit as one finished poster.",
            style_preset_id: "bold_commercial",
            objects: [{"role": "product", "desc": "Scarlet speaker cones arranged like circular ripples, with one circle left empty.", "rect": {"x": 0.08, "y": 0.22, "w": 0.85, "h": 0.63}}],
            texts: [{"role": "headline", "en": "Open sound", "ru": "Открытый звук", "font_preset_id": "display_poster_sans", "color": "#FCE8D2", "rect": {"x": 0.05, "y": 0.06, "w": 0.8, "h": 0.14}, "legibility": {"outline": false, "solid_block": false}, "weight": "Bold"}, {"role": "cta", "en": "Tickets on sale", "ru": "Билеты в продаже", "font_preset_id": "humanist_sans", "color": "#FCE8D2", "rect": {"x": 0.55, "y": 0.89, "w": 0.4, "h": 0.05}, "legibility": {"outline": false, "solid_block": false}, "weight": "Regular"}],
            palette: ["#192D72", "#FCE8D2", "#E54E46"],
            background: "An uninterrupted #192D72 field behind the subjects. Leave the typesetting area quiet.",
        },
        {
            ru: "Меню шефа",
            en: "Chef’s menu",
            v: "A cream dinner plate becomes an edible clock. Twelve cherry tomato halves mark the hours around the rim, while a basil sprig and a fork meet at the centre as clock hands pointing to noon. Perfectly overhead food photography, warm midday shadows. Compose the subject, headline and credit as one finished poster.",
            style_preset_id: "gourmet_food",
            objects: [{"role": "product", "desc": "A cream plate arranged as a clock, twelve halved cherry tomatoes marking the hours and a basil sprig and fork pointing to noon.", "rect": {"x": 0.17, "y": 0.08, "w": 0.78, "h": 0.76}}],
            texts: [{"role": "headline", "en": "To the table", "ru": "К столу", "font_preset_id": "vintage_serif", "color": "#51352B", "rect": {"x": 0.06, "y": 0.66, "w": 0.66, "h": 0.17}, "legibility": {"outline": false, "solid_block": false}, "weight": "Regular"}, {"role": "cta", "en": "Summer menu", "ru": "Летнее меню", "color": "#51352B", "font_preset_id": "humanist_sans", "rect": {"x": 0.07, "y": 0.88, "w": 0.54, "h": 0.055}, "legibility": {"outline": false, "solid_block": false}, "weight": "Regular"}],
            palette: ["#F2E1BD", "#51352B", "#CA463A"],
            background: "An uninterrupted #F2E1BD field behind the subjects. Leave the typesetting area quiet.",
        },
        {
            ru: "Беговой сезон",
            en: "Track season",
            v: "A white Russian woman runner aged 29 with a tightly braided blonde ponytail crouches at the starting line. Her long cast shadow has already crossed it. Low evening sun, asphalt and a single lime lane marking. Compose the subject, headline and credit as one finished poster.",
            style_preset_id: "cinematic",
            objects: [{"role": "product", "desc": "White Russian runner aged 29 with a tightly braided blonde ponytail, crouching at the line with her elongated cast shadow already ahead of her.", "rect": {"x": 0.23, "y": 0.04, "w": 0.76, "h": 0.77}}],
            texts: [{"role": "headline", "en": "At the start", "ru": "На старте", "font_preset_id": "condensed_bold", "color": "#F3EFD9", "rect": {"x": 0.05, "y": 0.12, "w": 0.43, "h": 0.28}, "legibility": {"outline": false, "solid_block": false}, "weight": "Bold"}, {"role": "cta", "en": "Night race", "ru": "Ночной забег", "font_preset_id": "humanist_sans", "color": "#F3EFD9", "rect": {"x": 0.055, "y": 0.85, "w": 0.8, "h": 0.065}, "legibility": {"outline": false, "solid_block": false}, "weight": "Regular"}],
            palette: ["#202D30", "#F3EFD9", "#D5E854"],
            background: "An uninterrupted #202D30 field behind the subjects. Leave the typesetting area quiet.",
        },
        {
            ru: "Сезонная распродажа",
            en: "Seasonal sale",
            v: "A sneaker seen from directly above straddles the clean seam between two complementary paper fields. Its two matched halves illustrate the half-price offer. Sharp shoe silhouette with calm margins. Compose the subject, headline and credit as one finished poster.",
            style_preset_id: "photoreal_product",
            objects: [{"role": "product", "desc": "A sneaker seen from directly above, its clean silhouette divided into two matched halves.", "rect": {"x": 0.05, "y": 0.1, "w": 0.92, "h": 0.59}}],
            texts: [{"role": "headline", "en": "Half price", "ru": "Полцены", "font_preset_id": "grotesque_black", "color": "#282627", "rect": {"x": 0.08, "y": 0.69, "w": 0.83, "h": 0.15}, "legibility": {"outline": false, "solid_block": false}, "weight": "Bold"}, {"role": "cta", "en": "Footwear archive", "ru": "Архив обуви", "color": "#282627", "font_preset_id": "humanist_sans", "rect": {"x": 0.09, "y": 0.87, "w": 0.83, "h": 0.055}, "legibility": {"outline": false, "solid_block": false}, "weight": "Regular"}],
            palette: ["#F3CE74", "#282627", "#DB7553"],
            background: "An uninterrupted #F3CE74 field behind the subjects. Leave the typesetting area quiet.",
        },
        {
            ru: "Ремонт часов",
            en: "Watch service",
            v: "A watch balance wheel photographed on dark slate. A narrow sweep of brass dust completes its missing arc like a clock hand. Macro photography, directional edge lighting and generous negative space. Compose the subject, headline and credit as one finished poster.",
            style_preset_id: "photoreal_product",
            objects: [{"role": "product", "desc": "A watch balance wheel with a narrow sweep of brass dust completing its missing arc like a clock hand.", "rect": {"x": 0.02, "y": 0.16, "w": 0.96, "h": 0.68}}],
            texts: [{"role": "headline", "en": "Time in motion", "ru": "Ход времени", "font_preset_id": "humanist_sans", "color": "#F8E9CC", "rect": {"x": 0.06, "y": 0.04, "w": 0.85, "h": 0.13}, "legibility": {"outline": false, "solid_block": false}, "weight": "Bold"}, {"role": "cta", "en": "Watch workshop", "ru": "Часовая мастерская", "color": "#F8E9CC", "font_preset_id": "humanist_sans", "rect": {"x": 0.06, "y": 0.88, "w": 0.75, "h": 0.06}, "legibility": {"outline": false, "solid_block": false}, "weight": "Regular"}],
            palette: ["#1B2A31", "#F8E9CC", "#BD9356"],
            background: "An uninterrupted #1B2A31 field behind the subjects. Leave the typesetting area quiet.",
        },
        {
            ru: "Летняя программа",
            en: "Summer programme",
            v: "The white steps of a diving ladder continue as evenly spaced ripples across an emerald pool. Hard midday shadows; spare two-colour screenprinted travel poster, off-centre crop. Compose the subject, headline and credit as one finished poster.",
            style_preset_id: "retro_vintage",
            objects: [{"role": "product", "desc": "White diving-ladder steps whose straight lines continue as evenly spaced ripples.", "rect": {"x": 0.03, "y": 0.28, "w": 0.93, "h": 0.67}}],
            texts: [{"role": "headline", "en": "Open season", "ru": "Сезон открыт", "font_preset_id": "retro_70s_round", "color": "#153E43", "rect": {"x": 0.07, "y": 0.07, "w": 0.87, "h": 0.14}, "legibility": {"outline": false, "solid_block": false}, "weight": "Bold"}, {"role": "cta", "en": "June programme", "ru": "Афиша на июнь", "color": "#153E43", "font_preset_id": "humanist_sans", "rect": {"x": 0.07, "y": 0.23, "w": 0.69, "h": 0.05}, "legibility": {"outline": false, "solid_block": false}, "weight": "Regular"}],
            palette: ["#EAE4C9", "#153E43", "#51A88D"],
            background: "An uninterrupted #EAE4C9 field behind the subjects. Leave the typesetting area quiet.",
        },
        campaign("Холодный кофе · предметная съёмка", "Cold brew · hero shot", "photoreal_product",
            "A launch poster for iced coffee. A line of meltwater traces a crescent around a tall can. Low camera, razor sharp side reflections, deep negative space at the left.",
            "Petrol blue enamel surface fading into a dark teal studio wall, a narrow strip of reflected sunlight.", ["#062E35","#F9F4DE","#FF7D36"],
            ["A single slim tangerine aluminium can without lettering, raised silver pull tab, condensation and a single cracked ice cube at its foot.", [.52,.12,.41,.76]],
            ["Кофе со льдом","Coffee on ice","geometric_sans","#F9F4DE",[.05,.34,.44,.16]],
            ["Холодная заварка","Cold brew","mono_techno","#F9F4DE",[.05,.54,.43,.06]]),
        campaign("Чистка обуви · до и после", "Shoe care · before and after", "modern_clean",
            "Restoration service poster. Show the difference in a single photograph of a pair of shoes viewed straight down, dirty on the left and restored on the right. Precise parallel alignment.",
            "Seamless pale lilac paper. Diffuse daylight and short shadows directly beneath the shoes.", ["#E1DAFA","#281950","#F8F5ED"],
            ["Matching pair of canvas sneakers with toes pointing up. The left sneaker is stained by dried mud, the right sneaker pristine and freshly laced.", [.12,.24,.76,.55]],
            ["Как новые","Good as new","geometric_sans","#281950",[.08,.055,.84,.15]],
            ["Чистка кроссовок","Sneaker cleaning","humanist_sans","#281950",[.16,.845,.68,.075]]),
        campaign("Чай · продукт в действии", "Tea · product in use", "gourmet_food",
            "An intimate tea campaign. Catch an unbroken arc of hot tea pouring into a glass. A little steam catches the early sun. Quiet headline above the gesture.",
            "Deep walnut kitchen at dawn, soft amber reflections on the wooden counter, rich dark upper margin.", ["#321C14","#FDEAC5","#DF8C37"],
            ["A clear ribbed teapot tilted from the right, a fine stream of amber tea landing in a small low glass with a slice of quince.", [.1,.28,.84,.66]],
            ["Время для себя","Time for yourself","didone_luxury","#FDEAC5",[.06,.05,.88,.13]],
            ["Чай с айвой","Quince tea","humanist_sans","#FDEAC5",[.29,.19,.42,.065]]),
        campaign("Пекарня · наружная реклама", "Bakery · outdoor campaign", "bold_commercial",
            "A bakery billboard readable at a glance. A croissant becomes a rising sun. Large graphic scale with a clean horizon, one strong silhouette.",
            "Solid cobalt field and a flat warm yellow semicircle like sunrise at the lower edge.", ["#133CB2","#FFCE42","#FFFFFF"],
            ["One oversized golden croissant in a shallow upward curve, crisp flaky layers, a few scattered crumbs.", [.07,.34,.86,.46]],
            ["Утро хрустит","Morning crunch","grotesque_black","#FFFFFF",[.05,.065,.9,.18]],
            ["Пекарня","Bakery","geometric_sans","#102561",[.29,.845,.42,.08]]),
        campaign("Косметика · серия средств", "Skincare · collection", "premium_luxury",
            "A skincare range seen from overhead. Products follow the diagonal of a sweeping cream smear. Restrained magazine art direction and a wide quiet lower margin.",
            "Warm ivory travertine surface. Raking afternoon light projects long diagonal shadows toward the right.", ["#F5EDD9","#344932","#A2B174"],
            ["Three coordinating unmarked sage glass vessels with brushed brass caps: a tall pump bottle, a dropper and an open balm jar. A single smooth arc of cream.", [.09,.05,.82,.59]],
            ["Три шага","Three steps","didone_luxury","#344932",[.08,.68,.84,.145]],
            ["Уход за кожей","Skincare","humanist_sans","#344932",[.13,.862,.74,.065]]),
        campaign("Веломастерская · вакансия", "Bike workshop · recruitment", "editorial",
            "A recruitment campaign for a cycle repair workshop. Confident direct gaze, waist-up portrait on the right framed by the circle of a bike wheel. Leave the left side for the hiring message.",
            "Sunflower yellow painted workshop wall. Oblique late-day light and a faint spoke shadow.", ["#F7C534","#152B36","#345E85"],
            ["A fair-skinned Russian woman mechanic in her early thirties with a short chestnut bob, rolled denim sleeves and a canvas apron, holding a bicycle wheel upright.", [.5,.07,.49,.93]],
            ["Ищем мастера","Join our team","condensed_bold","#152B36",[.05,.24,.42,.29]],
            ["Велосервис","Bike repair","mono_techno","#152B36",[.055,.61,.41,.07]]),
        campaign("Керамика · история бренда", "Ceramics · maker story", "editorial",
            "An artisan studio campaign about touch. A close crop of hands shaping clay, concentric motion lines on the wheel, a tactile editorial photograph.",
            "Warm brick-red workshop in soft focus. Side light reveals airborne clay dust, dark upper margin.", ["#722E22","#FBE8D0","#BE7252"],
            ["Two clay-covered hands of an adult potter drawing a tall ribbed vase out of wet terracotta on a spinning wheel.", [.02,.26,.96,.74]],
            ["Тепло рук","Made by hand","vintage_serif","#FBE8D0",[.07,.04,.86,.135]],
            ["Школа керамики","Pottery school","humanist_sans","#FBE8D0",[.18,.19,.64,.06]]),
        campaign("Свет · обложка карусели", "Lighting · carousel opener", "studio_3d_render",
            "A question opens a lighting guide. The cone of light from a single lamp forms a geometric triangle. Crisp minimalist graphic arrangement with the question above.",
            "Flat midnight violet field. A warm apricot light cone on the lower right, smooth paper texture.", ["#261843","#FFC28C","#FAF1DA"],
            ["A vermilion pendant lamp with a wide shallow dome and a thin suspension cord, glowing underside.", [.54,.32,.4,.36]],
            ["Как выбрать свет?","Which light fits?","geometric_sans","#FAF1DA",[.06,.07,.88,.19]],
            ["Гид по лампам","Lamp guide","humanist_sans","#FAF1DA",[.06,.78,.45,.085]]),
        campaign("Садовый центр · предложение", "Plant shop · offer", "playful_fun",
            "An offer for a houseplant shop. A huge discount occupies the left half, a tall sculptural plant leans in from the right, clean playful retail graphic.",
            "Pale blush pink seamless studio paper with a subtle leaf shadow. Keep the left half clear.", ["#FFDAD6","#103D2A","#DA5932"],
            ["A sculptural monstera with three large split leaves in a glossy tomato-red cylindrical planter.", [.55,.085,.41,.84]],
            ["−30%","−30%","grotesque_black","#103D2A",[.04,.29,.49,.245]],
            ["На растения","On plants","geometric_sans","#103D2A",[.05,.59,.46,.085]]),
        campaign("Кинотеатр · финальный кадр", "Cinema · closing frame", "cinematic",
            "The closing frame of an independent cinema spot. One empty theatre seat in a shaft of light, a restrained centred invitation below. Atmospheric film grain.",
            "Deep ink auditorium with one warm overhead spotlight revealing suspended dust. Solid shadow at the foot of the frame.", ["#100F19","#FFF0DC","#AC203E"],
            ["One plush garnet velvet cinema seat, gently worn armrests with subtle brass trim, seen straight on.", [.275,.09,.45,.49]],
            ["После титров","After the credits","display_poster_sans","#FFF0DC",[.08,.65,.84,.15]],
            ["Киноклуб","Film club","humanist_sans","#FFF0DC",[.28,.855,.44,.065]]),
        campaign("Нарушение ритма · напиток","Break the pattern · drink","photoreal_product",
            "A graphic overhead beverage campaign. One contrasting can breaks the order in a meticulous rectangular array of parallel cans. Show each pull tab and its tiny cast shadow. Keep the top strip clear.",
            "Pale citrus yellow studio sweep lit by a single hard light from the upper left.", ["#FFE566","#143C38","#EF4E36"],
            ["A tight grid of mint soda cans lying flat with a single coral can turned diagonally in the middle, plain unmarked sleeves.",[.04,.28,.92,.68]],
            ["Вне ряда","Stand out","grotesque_black","#143C38",[.06,.04,.62,.15]],
            ["Лайм и мята","Lime and mint","humanist_sans","#143C38",[.06,.2,.52,.06]]),
        campaign("Взрыв ингредиентов · соус","Ingredient burst · hot sauce","gourmet_food",
            "A playful overhead print campaign. A radial burst of ingredients radiates from a hero bottle like a fiery sun, all ingredients sharply defined. Keep clear margins for the copy.",
            "Matte apricot paper under even studio light with tiny contact shadows.", ["#FFBE75","#741420","#F3481D"],
            ["One clear glass bottle of deep red sauce with a metal cap, surrounded by a precise sunburst of fresh red chillies and scattered chilli seeds.",[.13,.205,.74,.62]],
            ["Острый характер","Bold heat","condensed_bold","#741420",[.05,.035,.9,.145]],
            ["Соус чили","Chilli sauce","humanist_sans","#741420",[.25,.865,.5,.07]]),
        campaign("Баланс · упаковка","Balancing act · packaging","photoreal_product",
            "A sculptural still life for a soap maker. A precarious stack leans to the right while a perfectly straight column of type holds the left. Dry textures and strong midday shadows.",
            "Powder blue paper cyclorama with a clear horizon and an elongated shadow falling right.", ["#ACCDE2","#132D47","#E68D62"],
            ["Eight thick oval artisan soap bars in alternating terracotta, chalk and lavender, balancing on their curved edges in one improbable tower.",[.54,.08,.41,.83]],
            ["Баланс","Balance","didone_luxury","#132D47",[.045,.35,.46,.12]],
            ["Мыло ручной работы","Handmade soap","humanist_sans","#132D47",[.05,.51,.43,.09]]),
        campaign("В разрезе · конструкция обуви","Cutaway · footwear design","studio_3d_render",
            "A technical trail shoe campaign. A photoreal cutaway side elevation exposes the sole construction, every layer aligned with the shoe profile. One headline and a short feature caption. No technical labels.",
            "Very pale stone grey studio tabletop with a thin grounding shadow.", ["#ECEBE5","#172129","#EF552A"],
            ["A single laceless graphite slip-on running shoe resting flat in side profile, toe pointing left. A seamless one-piece knitted upper with a smooth low collar. A cutaway in the thick rubber sole reveals bright orange honeycomb foam.",[.06,.25,.88,.53]],
            ["Что внутри?","What’s inside?","geometric_sans","#172129",[.07,.06,.86,.14]],
            ["Ячеистая подошва","Honeycomb sole","mono_techno","#172129",[.12,.84,.76,.07]]),
        campaign("Силуэт · предметный дизайн","Silhouette · product design","modern_clean",
            "A striking two-tone design poster. An unmistakable profile and a single circle of negative space inside the handle. Flat screenprint, ample space between typography and silhouette.",
            "Solid vermilion background with a fine uncoated paper grain.", ["#FC492F","#211626","#FFF5CB"],
            ["A single nearly black flat silhouette of a designer watering can with an exceptionally long thin spout and an oversized round loop handle.",[.06,.23,.88,.55]],
            ["Форма воды","Shape of water","grotesque_black","#211626",[.05,.04,.9,.15]],
            ["Для дома и сада","Home and garden","geometric_sans","#211626",[.15,.84,.7,.07]]),
        campaign("Горный перевал · автомобиль","Alpine pass · automotive","cinematic",
            "A low, wide automotive campaign photograph on a winding alpine road immediately after rain. A single curve of wet asphalt mirrors the tail lights. Place the headline against the pale sky.",
            "Misty slate mountains dissolving into an overcast pearl sky, dark asphalt and distant snow.", ["#DFE8ED","#132635","#BE3421"],
            ["A single deep red touring estate car in rear three-quarter view with illuminated tail lights, fine rain on the paint and realistic tyre spray.",[.1,.4,.8,.42]],
            ["За поворотом","Around the bend","geometric_sans","#132635",[.055,.055,.89,.135]],
            ["Полный привод","All-wheel drive","mono_techno","#132635",[.085,.21,.53,.065]]),
        campaign("Мода · простор","Fashion · open space","editorial",
            "An airy coastal fashion editorial. A distant full-length model occupies the right third. A crosswind lifts the hem, echoing the line of the surf. Spare typography at the left.",
            "A pale sand spit with muted sage sea, a low distant horizon and vast milky sky.", ["#F1EADD","#472233","#923441"],
            ["A fair-skinned Russian woman in her thirties with a windswept platinum bob, a flowing burgundy trench coat and calf-high boots, standing in profile.",[.56,.23,.34,.68]],
            ["Линия ветра","Wind line","didone_luxury","#472233",[.05,.27,.46,.18]],
            ["Новая коллекция","New collection","humanist_sans","#472233",[.06,.49,.43,.065]]),
        campaign("Путешествия · северный маршрут","Travel · northern trail","retro_vintage",
            "A vintage travel screenprint. A coastal path winds toward a solitary lighthouse. Broad horizontal type follows the horizon. Layered silhouettes, economical shapes and speckled ink.",
            "An apricot sky above receding teal sea cliffs and white surf at sunrise.", ["#FFD9A2","#123E49","#CC543B"],
            ["A white lighthouse with a scarlet cap on a narrow headland, a winding ochre trail leading to its door.",[.05,.31,.9,.65]],
            ["На север","Go north","slab_serif_heavy","#123E49",[.08,.045,.84,.16]],
            ["Пешие туры","Walking tours","geometric_sans","#123E49",[.25,.215,.5,.06]]),
        campaign("Интерьер · взгляд из прихожей","Interior · through the doorway","editorial",
            "An interior design advert shot through a doorway. The dark hallway wall on the left carries the copy. A sunlit dining alcove on the right makes a second frame inside the photograph.",
            "Deep forest green plaster wall on the left and a tall opening on the right revealing a warm limewashed room.", ["#14362C","#FFF6D8","#AF7545"],
            ["A round oak breakfast table, bentwood chairs and a small amber vase, with a low linen pendant above them.",[.51,.18,.46,.69]],
            ["Ваша кухня","Your kitchen","vintage_serif","#FFF6D8",[.045,.32,.4,.17]],
            ["Дизайн на заказ","Custom design","humanist_sans","#FFF6D8",[.045,.55,.405,.07]]),
        campaign("Товар в руках · кожаные изделия","In hand · leather goods","premium_luxury",
            "Close tactile leather goods campaign, cropped below the face. The hands demonstrate the size of the wallet, fine stitching in focus. A restrained title above.",
            "A soft charcoal wool coat fills the frame, a warm strip of light grazes the knit.", ["#272528","#FFF0DC","#C47D3B"],
            ["Two adult hands gently holding a slim open cognac leather cardholder with saddle stitching and a single unmarked ivory card peeking out.",[.025,.32,.95,.65]],
            ["Под рукой","At hand","didone_luxury","#FFF0DC",[.08,.055,.84,.14]],
            ["Изделия из кожи","Leather goods","humanist_sans","#FFF0DC",[.16,.22,.68,.065]]),
    ],
    ad_mockup: [
        {...mockup("Городской билборд · обложка раздела","City billboard · section cover",
            "Photograph a huge square billboard mounted on a city townhouse above an intersection. The printed image fills the billboard edge to edge. Nearly frontal camera, slim metal frame and a slice of the street below.",
            "Blue hour, warm apartment windows, wet pavement and car light trails beneath the billboard.",
            "A poster of a monumental sliced blood orange on cobalt blue paper. Crisp pulp detail, no lettering.",.19,.11,.62,["#263552","#FF7928","#305FD9"]),catalogCover:true},
        mockup("Остановка · световой короб","Bus shelter · lightbox",
            "A street photograph of an illuminated square advertising lightbox built into a glass bus shelter. One print fills its glowing face. Frame it straight on with the roof and bench visible.",
            "Rain at dusk, blue glass panels, subtle mist and wet paving stones reflecting the light from the display.",
            "A backlit graphic of a luminous lemon jellyfish against a midnight ocean. No text.",.14,.13,.65,["#192D42","#FFC33A","#46A1B3"]),
        mockup("Метро · панель в вагоне","Metro · carriage panel",
            "Interior photograph of a subway car. A single square advertising poster sits in a thin frame on the wall over the empty bench seat, viewed head-on between vertical poles.",
            "Brushed steel trim, muted sea green bench, overhead strip lights and a dark tunnel window at the edge.",
            "An editorial illustration of a scarlet fox curled in a circle on ivory paper, flat cut-paper shapes without lettering.",.215,.105,.57,["#7BABA1","#FAE6C7","#DA4126"]),
        mockup("Витрина · за стеклом","Shop window · behind glass",
            "Street-level retail photograph. A square campaign print suspended on two fine cables behind a boutique window. The print dominates the left pane. Soft reflections confined to the edges of the glass.",
            "Late afternoon sunlight, travertine facade, slim bronze mullions and an oak display shelf on the right.",
            "A minimalist fashion poster showing a sculptural burgundy handbag with an oversized loop handle on pale pink paper, no lettering.",.09,.18,.62,["#B59272","#742335","#F5CFCE"]),
        mockup("Смартфон · рекламный пост","Smartphone · sponsored post",
            "Front view of a single black smartphone standing vertically on a small oak stand. A square photo is centered inside the screen, surrounded on all four sides by a white margin and the continuous black bezel. Clean minimal display.",
            "Out-of-focus sunlit cafe, pale oak counter and warm bokeh. The phone bezel is sharp and unobstructed.",
            "The phone screen shows violet headphones on mint green wallpaper, entirely within the black phone frame.",.36,.36,.28,["#DAC5AC","#613CB9","#9CF3D5"]),
    ],
    cultural_poster: [
        {
            ru: "Кино двух голосов",
            en: "Two-voice cinema",
            v: "Two ivory telephone receivers hang mouthpiece to mouthpiece in deep petrol darkness. Their coiled cords describe two profiles about to kiss. Tight still-life film photograph, one narrow copper rim light. Compose the subject, headline and credit as one finished poster.",
            style_preset_id: "cinematic",
            objects: [{"role": "product", "desc": "Two ivory telephone receivers hanging mouthpiece to mouthpiece, with coiled cords forming two profiles about to kiss.", "rect": {"x": 0.06, "y": 0.08, "w": 0.88, "h": 0.68}}],
            texts: [{"role": "headline", "en": "Before the tone", "ru": "До гудка", "font_preset_id": "didone_luxury", "color": "#F3E7CF", "rect": {"x": 0.07, "y": 0.7, "w": 0.8, "h": 0.16}, "legibility": {"outline": false, "solid_block": false}, "weight": "Regular"}, {"role": "cta", "en": "Short film night", "ru": "Ночь короткого метра", "color": "#F3E7CF", "font_preset_id": "humanist_sans", "rect": {"x": 0.08, "y": 0.9, "w": 0.76, "h": 0.045}, "legibility": {"outline": false, "solid_block": false}, "weight": "Regular"}],
            palette: ["#12272A", "#F3E7CF", "#D78155"],
            background: "An uninterrupted #12272A field behind the subjects. Leave the typesetting area quiet.",
        },
        {
            ru: "Фестиваль ритма",
            en: "Rhythm festival",
            v: "A giant red drum skin seen from above. Ten concentric overprinted rings shift progressively off centre towards a single apricot drumstick impact. Crisp optical screenprint, edges run off one side. Compose the subject, headline and credit as one finished poster.",
            style_preset_id: "bold_commercial",
            objects: [{"role": "product", "desc": "A red drum skin viewed from above; ten offset concentric overprinted rings radiate from a single apricot drumstick impact.", "rect": {"x": 0.22, "y": 0.04, "w": 0.77, "h": 0.83}}],
            texts: [{"role": "headline", "en": "Offbeat", "ru": "Сдвиг", "font_preset_id": "grotesque_black", "color": "#F7DBAE", "rect": {"x": 0.055, "y": 0.1, "w": 0.55, "h": 0.24}, "legibility": {"outline": false, "solid_block": false}, "weight": "Bold"}, {"role": "cta", "en": "Stage 02 · 21:00", "ru": "Сцена 02 · 21:00", "color": "#F7DBAE", "font_preset_id": "humanist_sans", "rect": {"x": 0.06, "y": 0.89, "w": 0.76, "h": 0.06}, "legibility": {"outline": false, "solid_block": false}, "weight": "Regular"}],
            palette: ["#311A43", "#F7DBAE", "#F14747"],
            background: "An uninterrupted #311A43 field behind the subjects. Leave the typesetting area quiet.",
        },
        {
            ru: "Выставка керамики",
            en: "Ceramics exhibition",
            v: "Two fired terracotta bowls balance rim to rim at one impossible point. The cast shadow resolves into a single upright vase. Warm stone plinth, low dawn light, tactile editorial still life. Compose the subject, headline and credit as one finished poster.",
            style_preset_id: "photoreal_product",
            objects: [{"role": "product", "desc": "Two fired terracotta bowls balancing rim to rim, their shared shadow resolving into one upright vase.", "rect": {"x": 0.13, "y": 0.19, "w": 0.76, "h": 0.63}}],
            texts: [{"role": "headline", "en": "Fulcrum", "ru": "Точка опоры", "font_preset_id": "vintage_serif", "color": "#3A3029", "rect": {"x": 0.07, "y": 0.05, "w": 0.85, "h": 0.13}, "legibility": {"outline": false, "solid_block": false}, "weight": "Regular"}, {"role": "cta", "en": "Ceramics exhibition", "ru": "Выставка керамики", "font_preset_id": "humanist_sans", "color": "#3A3029", "rect": {"x": 0.1, "y": 0.87, "w": 0.8, "h": 0.055}, "legibility": {"outline": false, "solid_block": false}, "weight": "Regular"}],
            palette: ["#E8DDC6", "#3A3029", "#B35535"],
            background: "An uninterrupted #E8DDC6 field behind the subjects. Leave the typesetting area quiet.",
        },
        {
            ru: "Ботанический эстамп",
            en: "Botanical print",
            v: "A tall midnight-blue fern unfurls from a pool of black ink. The last three leaflets turn into moths taking flight. Cyanotype and hand-cut linocut, fibrous cream paper exposed between leaves. Compose the subject, headline and credit as one finished poster.",
            style_preset_id: "handcrafted_artistic",
            objects: [{"role": "product", "desc": "A midnight-blue fern unfurling from pooled black ink, its last three leaflets turning into moths.", "rect": {"x": 0.03, "y": 0.04, "w": 0.7, "h": 0.9}}],
            texts: [{"role": "headline", "en": "Night garden", "ru": "Ночной сад", "font_preset_id": "slab_serif_heavy", "color": "#133E49", "rect": {"x": 0.55, "y": 0.18, "w": 0.41, "h": 0.27}, "legibility": {"outline": false, "solid_block": false}, "weight": "Bold"}, {"role": "cta", "en": "Botanical series", "ru": "Ботаническая серия", "color": "#133E49", "font_preset_id": "humanist_sans", "rect": {"x": 0.53, "y": 0.81, "w": 0.42, "h": 0.09}, "legibility": {"outline": false, "solid_block": false}, "weight": "Regular"}],
            palette: ["#E8E4CB", "#133E49", "#3F8983"],
            background: "An uninterrupted #E8E4CB field behind the subjects. Leave the typesetting area quiet.",
        },
        {
            ru: "Архитектурная афиша",
            en: "Architecture lecture",
            v: "Section drawing of a stairwell in charcoal on tracing paper; the only solid stair is a vermilion folded rectangle projecting a real shadow across the drawing. Architectural model photographed from above. Compose the subject, headline and credit as one finished poster.",
            style_preset_id: "editorial",
            objects: [{"role": "product", "desc": "A charcoal stairwell section with one projecting vermilion folded rectangle as its only solid stair.", "rect": {"x": 0.08, "y": 0.22, "w": 0.85, "h": 0.63}}],
            texts: [{"role": "headline", "en": "In section", "ru": "В разрезе", "font_preset_id": "geometric_sans", "color": "#242A30", "rect": {"x": 0.05, "y": 0.06, "w": 0.8, "h": 0.14}, "legibility": {"outline": false, "solid_block": false}, "weight": "Bold"}, {"role": "cta", "en": "Architecture lecture", "ru": "Лекция об архитектуре", "font_preset_id": "humanist_sans", "color": "#242A30", "rect": {"x": 0.55, "y": 0.89, "w": 0.4, "h": 0.05}, "legibility": {"outline": false, "solid_block": false}, "weight": "Regular"}],
            palette: ["#E4E2D9", "#242A30", "#D44C38"],
            background: "An uninterrupted #E4E2D9 field behind the subjects. Leave the typesetting area quiet.",
        },
        {
            ru: "Театральная премьера",
            en: "Theatre premiere",
            v: "A single worn theatre seat photographed straight on. Its long shadow has the unmistakable silhouette of a standing actor bowing. Empty lilac stage, one amber followspot. Compose the subject, headline and credit as one finished poster.",
            style_preset_id: "cinematic",
            objects: [{"role": "product", "desc": "A worn theatre seat casting the unmistakable silhouette of a standing actor bowing.", "rect": {"x": 0.17, "y": 0.08, "w": 0.78, "h": 0.76}}],
            texts: [{"role": "headline", "en": "Interval", "ru": "Антракт", "font_preset_id": "didone_luxury", "color": "#FBE7CD", "rect": {"x": 0.06, "y": 0.66, "w": 0.66, "h": 0.17}, "legibility": {"outline": false, "solid_block": false}, "weight": "Regular"}, {"role": "cta", "en": "Studio stage", "ru": "Малая сцена", "color": "#FBE7CD", "font_preset_id": "humanist_sans", "rect": {"x": 0.07, "y": 0.88, "w": 0.54, "h": 0.055}, "legibility": {"outline": false, "solid_block": false}, "weight": "Regular"}],
            palette: ["#302037", "#FBE7CD", "#EBAB55"],
            background: "An uninterrupted #302037 field behind the subjects. Leave the typesetting area quiet.",
        },
        {
            ru: "Джазовая ночь",
            en: "Jazz night",
            v: "A brass saxophone bell becomes the crescent moon in a midnight window. Cropped black silhouette of the instrument, one warm reflection, cobalt cut-paper city far below. Compose the subject, headline and credit as one finished poster.",
            style_preset_id: "handcrafted_artistic",
            objects: [{"role": "product", "desc": "A cropped black saxophone silhouette with a warm brass bell shaped like a crescent moon.", "rect": {"x": 0.23, "y": 0.04, "w": 0.76, "h": 0.77}}],
            texts: [{"role": "headline", "en": "Blue note", "ru": "Синяя нота", "font_preset_id": "condensed_bold", "color": "#F1D99A", "rect": {"x": 0.05, "y": 0.12, "w": 0.43, "h": 0.28}, "legibility": {"outline": false, "solid_block": false}, "weight": "Bold"}, {"role": "cta", "en": "Late set", "ru": "Поздний сет", "font_preset_id": "humanist_sans", "color": "#F1D99A", "rect": {"x": 0.055, "y": 0.85, "w": 0.8, "h": 0.065}, "legibility": {"outline": false, "solid_block": false}, "weight": "Regular"}],
            palette: ["#112944", "#F1D99A", "#D18F52"],
            background: "An uninterrupted #112944 field behind the subjects. Leave the typesetting area quiet.",
        },
        {
            ru: "Книжная ярмарка",
            en: "Book fair",
            v: "One open blue book seen from the side. Its cream pages form a rolling wave, and a single vermilion paper boat rides the crest of the page. Clean three-colour cut-paper illustration with a broad uninterrupted sky. Compose the subject, headline and credit as one finished poster.",
            style_preset_id: "retro_vintage",
            objects: [{"role": "product", "desc": "An open blue book seen from the side, its cream pages forming a wave ridden by a vermilion paper boat.", "rect": {"x": 0.05, "y": 0.1, "w": 0.92, "h": 0.59}}],
            texts: [{"role": "headline", "en": "Between lines", "ru": "Между строк", "font_preset_id": "vintage_serif", "color": "#213E56", "rect": {"x": 0.08, "y": 0.69, "w": 0.83, "h": 0.15}, "legibility": {"outline": false, "solid_block": false}, "weight": "Regular"}, {"role": "cta", "en": "Independent book fair", "ru": "Ярмарка малых издательств", "color": "#213E56", "font_preset_id": "humanist_sans", "rect": {"x": 0.09, "y": 0.87, "w": 0.83, "h": 0.055}, "legibility": {"outline": false, "solid_block": false}, "weight": "Regular"}],
            palette: ["#F2E6C7", "#213E56", "#E16D50"],
            background: "An uninterrupted #F2E6C7 field behind the subjects. Leave the typesetting area quiet.",
        },
        {
            ru: "Фестиваль движения",
            en: "Dance festival",
            v: "Two adult white Russian dancers, a woman with a dark chignon and a clean-shaven short-haired man, lean away from a shared handhold. Their joined arms draw the sole horizontal axis. Silver-gelatin photograph on a pale field. Compose the subject, headline and credit as one finished poster.",
            style_preset_id: "editorial",
            objects: [{"role": "product", "desc": "Two adult white Russian dancers, a woman with a dark chignon and a clean-shaven short-haired man, leaning away from a shared handhold with their joined arms horizontal.", "rect": {"x": 0.02, "y": 0.16, "w": 0.96, "h": 0.68}}],
            texts: [{"role": "headline", "en": "Counterweight", "ru": "Противовес", "font_preset_id": "humanist_sans", "color": "#202325", "rect": {"x": 0.06, "y": 0.04, "w": 0.85, "h": 0.13}, "legibility": {"outline": false, "solid_block": false}, "weight": "Bold"}, {"role": "cta", "en": "Contemporary dance", "ru": "Современный танец", "color": "#202325", "font_preset_id": "humanist_sans", "rect": {"x": 0.06, "y": 0.88, "w": 0.75, "h": 0.06}, "legibility": {"outline": false, "solid_block": false}, "weight": "Regular"}],
            palette: ["#DBDAD4", "#202325", "#B94D4B"],
            background: "An uninterrupted #DBDAD4 field behind the subjects. Leave the typesetting area quiet.",
        },
        {
            ru: "Фотовыставка",
            en: "Photography exhibition",
            v: "An inverted city tower exists only in a shallow puddle. A single yellow leaf breaks its reflection into ripples. Low street-level photograph, slate and muted silver, vast quiet pavement above. Compose the subject, headline and credit as one finished poster.",
            style_preset_id: "cinematic",
            objects: [{"role": "product", "desc": "The inverted reflection of a city tower in a shallow puddle, broken into ripples by one yellow leaf.", "rect": {"x": 0.03, "y": 0.28, "w": 0.93, "h": 0.67}}],
            texts: [{"role": "headline", "en": "After the rain", "ru": "После дождя", "font_preset_id": "geometric_sans", "color": "#F8EEDF", "rect": {"x": 0.07, "y": 0.07, "w": 0.87, "h": 0.14}, "legibility": {"outline": false, "solid_block": false}, "weight": "Bold"}, {"role": "cta", "en": "Photography exhibition", "ru": "Выставка фотографии", "color": "#F8EEDF", "font_preset_id": "humanist_sans", "rect": {"x": 0.07, "y": 0.23, "w": 0.69, "h": 0.05}, "legibility": {"outline": false, "solid_block": false}, "weight": "Regular"}],
            palette: ["#3B4950", "#F8EEDF", "#E2B24D"],
            background: "An uninterrupted #3B4950 field behind the subjects. Leave the typesetting area quiet.",
        },
    ],
    social_post: [
        {
            ru: "Инструкция на бумаге",
            en: "Paper tutorial",
            v: "Folded instruction sheet with an isolated hand study. A pair of adult hands demonstrating a single precise fold on ochre paper. Keep the typographic hierarchy clear.",
            style_preset_id: "editorial",
            aesthetics_id: "calm",
            lighting_id: "highkey",
            objects: [{"role": "illustration", "desc": "A pair of adult hands demonstrating a single precise fold on ochre paper.", "rect": {"x": 0.2, "y": 0.32, "w": 0.6, "h": 0.4}}],
            texts: [{"role": "headline", "en": "One fold", "ru": "Один сгиб", "font_preset_id": "humanist_sans", "color": "#242B28", "rect": {"x": 0.1, "y": 0.1, "w": 0.8, "h": 0.2}, "legibility": {"outline": false, "solid_block": false}, "weight": "Bold"}, {"role": "footer", "en": "Studio notes", "ru": "Из мастерской", "color": "#242B28", "font_preset_id": "humanist_sans", "rect": {"x": 0.1, "y": 0.8, "w": 0.8, "h": 0.08}, "legibility": {"outline": false, "solid_block": false}, "weight": "Regular"}],
            palette: ["#EFE4D3", "#242B28", "#287160"],
            background: "Use #EFE4D3 as the dominant background tone. Folded instruction sheet with an isolated hand study.",
        },
        {
            ru: "Литературная колонка",
            en: "Literary column",
            v: "Literary journal excerpt with a single engraved vignette. An engraved open book, one pencil line marking the edge of a page. Keep the typographic hierarchy clear.",
            style_preset_id: "editorial",
            aesthetics_id: "dreamy",
            lighting_id: "studio",
            objects: [{"role": "illustration", "desc": "An engraved open book, one pencil line marking the edge of a page.", "rect": {"x": 0.2, "y": 0.32, "w": 0.6, "h": 0.4}}],
            texts: [{"role": "headline", "en": "In the margins", "ru": "Поля страницы", "font_preset_id": "vintage_serif", "color": "#302644", "rect": {"x": 0.1, "y": 0.1, "w": 0.8, "h": 0.2}, "legibility": {"outline": false, "solid_block": false}, "weight": "Bold"}, {"role": "footer", "en": "Reader's notebook", "ru": "Из читательского дневника", "color": "#302644", "font_preset_id": "humanist_sans", "rect": {"x": 0.1, "y": 0.8, "w": 0.8, "h": 0.08}, "legibility": {"outline": false, "solid_block": false}, "weight": "Regular"}],
            palette: ["#D7D1E6", "#302644", "#72529B"],
            background: "Use #D7D1E6 as the dominant background tone. Literary journal excerpt with a single engraved vignette.",
        },
        {
            ru: "Модный журнал",
            en: "Fashion quarterly",
            v: "Independent fashion quarterly cover, masthead high and face fully readable. A white Russian fashion model, 30, brunette with a sculpted French bob, bare shoulder above an opaque black evening dress, direct gaze, natural skin texture. Keep the typographic hierarchy clear.",
            style_preset_id: "editorial",
            aesthetics_id: "cozy",
            lighting_id: "golden",
            objects: [{"role": "illustration", "desc": "A white Russian fashion model, 30, brunette with a sculpted French bob, bare shoulder above an opaque black evening dress, direct gaze, natural skin texture.", "rect": {"x": 0.13, "y": 0.14, "w": 0.83, "h": 0.85}}],
            texts: [{"role": "headline", "en": "SILHOUETTE", "ru": "СИЛУЭТ", "font_preset_id": "didone_luxury", "color": "#F9E6DF", "rect": {"x": 0.05, "y": 0.035, "w": 0.9, "h": 0.17}, "legibility": {"outline": false, "solid_block": false}, "weight": "Bold"}, {"role": "footer", "en": "Portrait issue • December", "ru": "Портрет • декабрь", "color": "#F9E6DF", "font_preset_id": "humanist_sans", "rect": {"x": 0.05, "y": 0.81, "w": 0.4, "h": 0.08}, "legibility": {"outline": false, "solid_block": false}, "weight": "Regular"}],
            palette: ["#291925", "#F9E6DF", "#EE809F"],
            background: "Use #291925 as the dominant background tone. Independent fashion quarterly cover, masthead high and face fully readable.",
        },
        {
            ru: "Театральный журнал",
            en: "Theatre magazine",
            v: "Portrait journal cover, narrow nameplate and one sharply lit profile. A white Russian stage actor, 37, short sandy hair and neat stubble, wool collar framing the profile. Keep the typographic hierarchy clear.",
            style_preset_id: "editorial",
            aesthetics_id: "cinematic",
            lighting_id: "dramatic",
            objects: [{"role": "illustration", "desc": "A white Russian stage actor, 37, short sandy hair and neat stubble, wool collar framing the profile.", "rect": {"x": 0.13, "y": 0.14, "w": 0.83, "h": 0.85}}],
            texts: [{"role": "headline", "en": "PROFILE", "ru": "ПРОФИЛЬ", "font_preset_id": "condensed_bold", "color": "#182C41", "rect": {"x": 0.05, "y": 0.035, "w": 0.9, "h": 0.17}, "legibility": {"outline": false, "solid_block": false}, "weight": "Bold"}, {"role": "footer", "en": "Faces of the new stage", "ru": "Лица нового театра", "font_preset_id": "humanist_sans", "color": "#182C41", "rect": {"x": 0.05, "y": 0.81, "w": 0.4, "h": 0.08}, "legibility": {"outline": false, "solid_block": false}, "weight": "Regular"}],
            palette: ["#DEE8EE", "#182C41", "#3468AD"],
            background: "Use #DEE8EE as the dominant background tone. Portrait journal cover, narrow nameplate and one sharply lit profile.",
        },
        {
            ru: "Галерейное приглашение",
            en: "Gallery invitation",
            v: "Gallery invitation on vellum over a vermilion field. An invitation slip and translucent vellum overlapping a painted gallery wall. Keep the typographic hierarchy clear.",
            style_preset_id: "editorial",
            aesthetics_id: "bold",
            lighting_id: "studio",
            objects: [{"role": "illustration", "desc": "An invitation slip overlapping a translucent vellum insert.", "rect": {"x": 0.2, "y": 0.32, "w": 0.6, "h": 0.4}}],
            texts: [{"role": "headline", "en": "After the opening", "ru": "После открытия", "font_preset_id": "geometric_sans", "color": "#223153", "rect": {"x": 0.1, "y": 0.1, "w": 0.8, "h": 0.2}, "legibility": {"outline": false, "solid_block": false}, "weight": "Bold"}, {"role": "footer", "en": "Gallery evening", "ru": "Вечер в галерее", "color": "#223153", "font_preset_id": "humanist_sans", "rect": {"x": 0.1, "y": 0.8, "w": 0.8, "h": 0.08}, "legibility": {"outline": false, "solid_block": false}, "weight": "Regular"}],
            palette: ["#EFE9D6", "#223153", "#D04537"],
            background: "Use #EFE9D6 as the dominant background tone. Gallery invitation on vellum over a vermilion field.",
        },
        {
            ru: "Данные в одном знаке",
            en: "Single-figure graphic",
            v: "Graphic study of a circular diagram in spot ink, with one large title and a quiet caption.",
            style_preset_id: "bold_commercial",
            aesthetics_id: "bold",
            lighting_id: "studio",
            objects: [{"role": "illustration", "desc": "An abstract circular ink diagram with irregular sectors and a fine drafting grid.", "rect": {"x": 0.221, "y": 0.32, "w": 0.558, "h": 0.4}}],
            texts: [{"role": "headline", "en": "Arc study", "ru": "Доля круга", "font_preset_id": "grotesque_black", "color": "#F4EEE2", "rect": {"x": 0.128, "y": 0.1, "w": 0.744, "h": 0.2}, "legibility": {"outline": false, "solid_block": false}, "weight": "Bold"}, {"role": "footer", "en": "Page geometry", "ru": "Геометрия листа", "font_preset_id": "humanist_sans", "color": "#F4EEE2", "rect": {"x": 0.128, "y": 0.8, "w": 0.744, "h": 0.08}, "legibility": {"outline": false, "solid_block": false}, "weight": "Regular"}],
            palette: ["#183A62", "#F4EEE2", "#FFB63F"],
            background: "Use #183A62 as the dominant background tone. Data feature, giant figure beside a restrained keyed diagram.",
        },
        {
            ru: "Дневник реставратора",
            en: "Restoration diary",
            v: "Conservation studio diptych with matching scale. Two matched details of a restored painted wooden panel, one cleaned, one still varnished. Keep the typographic hierarchy clear.",
            style_preset_id: "bold_commercial",
            aesthetics_id: "corporate",
            lighting_id: "overcast",
            objects: [{"role": "illustration", "desc": "Two matched details of a restored painted wooden panel, one cleaned, one still varnished.", "rect": {"x": 0.2, "y": 0.32, "w": 0.6, "h": 0.4}}],
            texts: [{"role": "headline", "en": "Beneath the varnish", "ru": "Под лаком", "font_preset_id": "vintage_serif", "color": "#37221D", "rect": {"x": 0.1, "y": 0.1, "w": 0.8, "h": 0.2}, "legibility": {"outline": false, "solid_block": false}, "weight": "Bold"}, {"role": "footer", "en": "Restoration diary", "ru": "Дневник реставратора", "font_preset_id": "humanist_sans", "color": "#37221D", "rect": {"x": 0.1, "y": 0.8, "w": 0.8, "h": 0.08}, "legibility": {"outline": false, "solid_block": false}, "weight": "Regular"}],
            palette: ["#E9DDD0", "#37221D", "#9D422C"],
            background: "Use #E9DDD0 as the dominant background tone. Conservation studio diptych with matching scale.",
        },
        {
            ru: "Журнальная графика",
            en: "Art journal",
            v: "Art journal plate, deckled paper and one asymmetric shape. A single hand-cut geometric paper shape casting a shallow shadow. Keep the typographic hierarchy clear.",
            style_preset_id: "editorial",
            aesthetics_id: "calm",
            lighting_id: "studio",
            objects: [{"role": "illustration", "desc": "A single hand-cut geometric paper shape casting a shallow shadow.", "rect": {"x": 0.2, "y": 0.32, "w": 0.6, "h": 0.4}}],
            texts: [{"role": "headline", "en": "Plane", "ru": "Плоскость", "font_preset_id": "geometric_sans", "color": "#1C302D", "rect": {"x": 0.1, "y": 0.1, "w": 0.8, "h": 0.2}, "legibility": {"outline": false, "solid_block": false}, "weight": "Bold"}, {"role": "footer", "en": "Study on paper", "ru": "Этюд на бумаге", "font_preset_id": "humanist_sans", "color": "#1C302D", "rect": {"x": 0.1, "y": 0.8, "w": 0.8, "h": 0.08}, "legibility": {"outline": false, "solid_block": false}, "weight": "Regular"}],
            palette: ["#EBECE4", "#1C302D", "#247E72"],
            background: "Use #EBECE4 as the dominant background tone. Art journal plate, deckled paper and one asymmetric shape.",
        },
        {
            ru: "Печатное приглашение",
            en: "Letterpress invitation",
            v: "Letterpress invitation with one blind-embossed detail. A folded invitation with a blind-embossed table motif. Keep the typographic hierarchy clear.",
            style_preset_id: "editorial",
            aesthetics_id: "playful",
            lighting_id: "golden",
            objects: [{"role": "illustration", "desc": "A folded invitation with a blind-embossed table motif.", "rect": {"x": 0.221, "y": 0.32, "w": 0.558, "h": 0.4}}],
            texts: [{"role": "headline", "en": "At one table", "ru": "За одним столом", "font_preset_id": "formal_script", "color": "#33242E", "rect": {"x": 0.128, "y": 0.1, "w": 0.744, "h": 0.2}, "legibility": {"outline": false, "solid_block": false}, "weight": "Bold"}, {"role": "footer", "en": "An invitation", "ru": "Приглашение", "color": "#33242E", "font_preset_id": "humanist_sans", "rect": {"x": 0.128, "y": 0.8, "w": 0.744, "h": 0.08}, "legibility": {"outline": false, "solid_block": false}, "weight": "Regular"}],
            palette: ["#F1B794", "#33242E", "#88425B"],
            background: "Use #F1B794 as the dominant background tone. Letterpress invitation with one blind-embossed detail.",
        },
        {
            ru: "Утренний комикс",
            en: "Morning cartoon",
            v: "Observational cartoon in two spot inks and generous margins. A dry-brush two-ink cartoon of a white Russian commuter aged 31 with short brown hair and a sleepy clean-shaven face peering into a tiny espresso cup. Keep the typographic hierarchy clear.",
            style_preset_id: "editorial",
            aesthetics_id: "playful",
            lighting_id: "daylight",
            objects: [{"role": "illustration", "desc": "A dry-brush two-ink cartoon of a white Russian commuter aged 31 with short brown hair and a sleepy clean-shaven face peering into a tiny espresso cup.", "rect": {"x": 0.2, "y": 0.32, "w": 0.6, "h": 0.4}}],
            texts: [{"role": "headline", "en": "Before coffee", "ru": "До первого кофе", "font_preset_id": "brush_marker", "color": "#28201D", "rect": {"x": 0.1, "y": 0.1, "w": 0.8, "h": 0.2}, "legibility": {"outline": false, "solid_block": false}, "weight": "Bold"}, {"role": "footer", "en": "Morning edition", "ru": "Утренний выпуск", "font_preset_id": "humanist_sans", "color": "#28201D", "rect": {"x": 0.1, "y": 0.8, "w": 0.8, "h": 0.08}, "legibility": {"outline": false, "solid_block": false}, "weight": "Regular"}],
            palette: ["#F3C54F", "#28201D", "#95391F"],
            background: "Use #F3C54F as the dominant background tone. Observational cartoon in two spot inks and generous margins.",
        },
    ],
    web_banner: [
        {
            ru: "Панель управления",
            en: "Dashboard launch",
            v: "Modular dashboard fragments on a calm baseline grid. A sleek silver laptop angled three-quarters on the right, screen glowing with a crisp SaaS dashboard UI of charts, metrics and a tidy sidebar Strong editorial hierarchy and quiet margins. Each line of copy appears once.",
            style_preset_id: "modern_clean",
            aesthetics_id: "tech",
            lighting_id: "highkey",
            objects: [{"role": "product", "desc": "A sleek silver laptop angled three-quarters on the right, screen glowing with a crisp SaaS dashboard UI of charts, metrics and a tidy sidebar", "rect": {"x": 0.58, "y": 0.12, "w": 0.38, "h": 0.76}}],
            texts: [{"role": "headline", "en": "Shift overview", "ru": "Смена на экране", "font_preset_id": "humanist_sans", "color": "#182C41", "rect": {"x": 0.05, "y": 0.16, "w": 0.5, "h": 0.28}, "legibility": {"outline": false, "solid_block": false}, "weight": "Bold"}, {"role": "subtitle", "en": "Tasks and deadlines in one view", "ru": "Задачи и сроки в одном окне", "color": "#182C41", "font_preset_id": "humanist_sans", "rect": {"x": 0.05, "y": 0.48, "w": 0.45, "h": 0.12}, "legibility": {"outline": false, "solid_block": false}, "weight": "Regular"}, {"role": "cta", "en": "Try the demo", "ru": "Открыть демо", "font_preset_id": "humanist_sans", "color": "#182C41", "rect": {"x": 0.05, "y": 0.64, "w": 0.26, "h": 0.075}, "legibility": {"outline": false, "solid_block": false}, "weight": "Regular"}],
            palette: ["#DEE8EE", "#182C41", "#3468AD"],
            background: "Use #DEE8EE as the dominant background tone. Modular dashboard fragments on a calm baseline grid.",
        },
        {
            ru: "Люди мастерской",
            en: "Workshop team",
            v: "Environmental group portrait in a daylight workshop. Four white Russian adult makers in a daylight workshop, two men with short hair, one bearded, and two women with a blonde braid and chestnut bob, studying a prototype together. Strong editorial hierarchy and quiet margins. Each line of copy appears once.",
            style_preset_id: "editorial",
            aesthetics_id: "cozy",
            lighting_id: "daylight",
            objects: [{"role": "product", "desc": "Four white Russian adult makers studying a prototype: two short-haired men, one bearded, and two women with a blonde braid and chestnut bob.", "rect": {"x": 0.04, "y": 0.12, "w": 0.38, "h": 0.76}}],
            texts: [{"role": "headline", "en": "Inside the workshop", "ru": "Люди цеха", "font_preset_id": "humanist_sans", "color": "#203328", "rect": {"x": 0.45, "y": 0.16, "w": 0.5, "h": 0.28}, "legibility": {"outline": false, "solid_block": false}, "weight": "Bold"}, {"role": "subtitle", "en": "Meet the people behind the work", "ru": "Истории нашей мастерской", "font_preset_id": "humanist_sans", "color": "#203328", "rect": {"x": 0.5, "y": 0.48, "w": 0.45, "h": 0.12}, "legibility": {"outline": false, "solid_block": false}, "weight": "Regular"}, {"role": "cta", "en": "Meet the team", "ru": "Познакомиться", "color": "#203328", "font_preset_id": "humanist_sans", "rect": {"x": 0.69, "y": 0.64, "w": 0.26, "h": 0.075}, "legibility": {"outline": false, "solid_block": false}, "weight": "Regular"}],
            palette: ["#D4DDD3", "#203328", "#936139"],
            background: "Use #D4DDD3 as the dominant background tone. Environmental group portrait in a daylight workshop.",
        },
        {
            ru: "Коллекция ателье",
            en: "Atelier collection",
            v: "Fashion campaign with draped tailoring and broad clear copy space. A white Russian woman of 31 with a brunette finger wave wearing an asymmetric silk blouse, confident three-quarter profile. Strong editorial hierarchy and quiet margins. Each line of copy appears once.",
            style_preset_id: "bold_commercial",
            aesthetics_id: "bold",
            lighting_id: "studio",
            objects: [{"role": "product", "desc": "A white Russian woman of 31 with a brunette finger wave wearing an asymmetric silk blouse, confident three-quarter profile.", "rect": {"x": 0.5933, "y": 0.12, "w": 0.3534, "h": 0.76}}],
            texts: [{"role": "headline", "en": "Along the seam", "ru": "По линии кроя", "font_preset_id": "didone_luxury", "color": "#382539", "rect": {"x": 0.0675, "y": 0.16, "w": 0.465, "h": 0.28}, "legibility": {"outline": false, "solid_block": false}, "weight": "Bold"}, {"role": "subtitle", "en": "The capsule collection", "ru": "Капсульная коллекция", "font_preset_id": "humanist_sans", "color": "#382539", "rect": {"x": 0.0658, "y": 0.48, "w": 0.4185, "h": 0.12}, "legibility": {"outline": false, "solid_block": false}, "weight": "Regular"}, {"role": "cta", "en": "Explore", "ru": "Смотреть", "color": "#382539", "font_preset_id": "humanist_sans", "rect": {"x": 0.0591, "y": 0.64, "w": 0.2418, "h": 0.075}, "legibility": {"outline": false, "solid_block": false}, "weight": "Regular"}],
            palette: ["#F1E8EA", "#382539", "#AA3867"],
            background: "Use #F1E8EA as the dominant background tone. Fashion campaign with draped tailoring and broad clear copy space.",
        },
        {
            ru: "Последние размеры",
            en: "Final sizes",
            v: "Shop-window blocks in two vivid complementary inks. A pair of premium sneakers floats on the right, catching studio highlights. Clean negative space, quiet margins. Each line of copy appears once.",
            style_preset_id: "bold_commercial",
            aesthetics_id: "bold",
            lighting_id: "dramatic",
            objects: [{"role": "product", "desc": "A pair of sleek unbranded leather sneakers floating diagonally, isolated on solid warm orange, smooth plain leather uppers.", "rect": {"x": 0.58, "y": 0.12, "w": 0.38, "h": 0.76}}],
            texts: [{"role": "headline", "en": "End of season", "ru": "Конец сезона", "font_preset_id": "grotesque_black", "color": "#28201D", "rect": {"x": 0.05, "y": 0.16, "w": 0.5, "h": 0.28}, "legibility": {"outline": false, "solid_block": false}, "weight": "Bold"}, {"role": "subtitle", "en": "Final sizes from the collection", "ru": "Последние размеры коллекции", "font_preset_id": "humanist_sans", "color": "#28201D", "rect": {"x": 0.05, "y": 0.48, "w": 0.45, "h": 0.12}, "legibility": {"outline": false, "solid_block": false}, "weight": "Regular"}, {"role": "cta", "en": "Browse", "ru": "Выбрать", "color": "#28201D", "font_preset_id": "humanist_sans", "rect": {"x": 0.05, "y": 0.64, "w": 0.26, "h": 0.075}, "legibility": {"outline": false, "solid_block": false}, "weight": "Regular"}],
            palette: ["#F3C54F", "#28201D", "#95391F"],
            background: "Use #F3C54F as the dominant background tone. Shop-window blocks in two vivid complementary inks.",
        },
        {
            ru: "Мобильный календарь",
            en: "Pocket calendar",
            v: "App detail isolated on translucent etched acrylic. A modern smartphone tilted slightly, screen showing a sleek minimal app interface with rounded cards and a vibrant accent color Strong editorial hierarchy and quiet margins. Each line of copy appears once.",
            style_preset_id: "modern_clean",
            aesthetics_id: "tech",
            lighting_id: "studio",
            objects: [{"role": "product", "desc": "A modern smartphone tilted slightly, screen showing a sleek minimal app interface with rounded cards and a vibrant accent color", "rect": {"x": 0.04, "y": 0.12, "w": 0.38, "h": 0.76}}],
            texts: [{"role": "headline", "en": "A day in order", "ru": "День по плану", "font_preset_id": "geometric_sans", "color": "#F3EBDB", "rect": {"x": 0.45, "y": 0.16, "w": 0.5, "h": 0.28}, "legibility": {"outline": false, "solid_block": false}, "weight": "Bold"}, {"role": "subtitle", "en": "Your pocket calendar", "ru": "Календарь на ладони", "font_preset_id": "humanist_sans", "color": "#F3EBDB", "rect": {"x": 0.5, "y": 0.48, "w": 0.45, "h": 0.12}, "legibility": {"outline": false, "solid_block": false}, "weight": "Regular"}, {"role": "cta", "en": "Download", "ru": "Скачать", "font_preset_id": "humanist_sans", "color": "#F3EBDB", "rect": {"x": 0.69, "y": 0.64, "w": 0.26, "h": 0.075}, "legibility": {"outline": false, "solid_block": false}, "weight": "Regular"}],
            palette: ["#13273B", "#F3EBDB", "#72C5D8"],
            background: "Use #13273B as the dominant background tone. App detail isolated on translucent etched acrylic.",
        },
        {
            ru: "Номерная коллекция",
            en: "Numbered edition",
            v: "Luxury object lit like a museum accession photograph. A luxury crystal perfume bottle with a gold cap, standing on a subtle pedestal, catching delicate soft highlights Strong editorial hierarchy and quiet margins. Each line of copy appears once.",
            style_preset_id: "premium_luxury",
            aesthetics_id: "luxe",
            lighting_id: "product",
            objects: [{"role": "product", "desc": "A faceted crystal perfume bottle with a gold cap on a low pedestal, with soft highlights on the facets.", "rect": {"x": 0.5933, "y": 0.12, "w": 0.3534, "h": 0.76}}],
            texts: [{"role": "headline", "en": "Numbered edition", "ru": "Номерная серия", "font_preset_id": "didone_luxury", "color": "#F6EBDB", "rect": {"x": 0.0675, "y": 0.16, "w": 0.465, "h": 0.28}, "legibility": {"outline": false, "solid_block": false}, "weight": "Bold"}, {"role": "subtitle", "en": "Hand-finished metal", "ru": "Ручная отделка металла", "font_preset_id": "humanist_sans", "color": "#F6EBDB", "rect": {"x": 0.0658, "y": 0.48, "w": 0.4185, "h": 0.12}, "legibility": {"outline": false, "solid_block": false}, "weight": "Regular"}, {"role": "cta", "en": "View details", "ru": "Рассмотреть", "color": "#F6EBDB", "font_preset_id": "humanist_sans", "rect": {"x": 0.0591, "y": 0.64, "w": 0.2418, "h": 0.075}, "legibility": {"outline": false, "solid_block": false}, "weight": "Regular"}],
            palette: ["#332B29", "#F6EBDB", "#B98762"],
            background: "Use #332B29 as the dominant background tone. Luxury object lit like a museum accession photograph.",
        },
        {
            ru: "Школа света",
            en: "Lighting workshop",
            v: "Workshop syllabus with pencil marks along one margin. A white Russian lighting instructor of 38, brunette hair tied back, arranging a small silver reflector beside a ceramic study object. Strong editorial hierarchy and quiet margins. Each line of copy appears once.",
            style_preset_id: "editorial",
            aesthetics_id: "corporate",
            lighting_id: "studio",
            objects: [{"role": "product", "desc": "A white Russian lighting instructor of 38, brunette hair tied back, arranging a small silver reflector beside a ceramic study object.", "rect": {"x": 0.58, "y": 0.12, "w": 0.38, "h": 0.76}}],
            texts: [{"role": "headline", "en": "School of light", "ru": "Школа света", "font_preset_id": "slab_serif_heavy", "color": "#242B28", "rect": {"x": 0.05, "y": 0.16, "w": 0.5, "h": 0.28}, "legibility": {"outline": false, "solid_block": false}, "weight": "Bold"}, {"role": "subtitle", "en": "A still-life lighting workshop", "ru": "Практикум по съёмке предметов", "font_preset_id": "humanist_sans", "color": "#242B28", "rect": {"x": 0.05, "y": 0.48, "w": 0.45, "h": 0.12}, "legibility": {"outline": false, "solid_block": false}, "weight": "Regular"}, {"role": "cta", "en": "Book a place", "ru": "Записаться", "color": "#242B28", "font_preset_id": "humanist_sans", "rect": {"x": 0.05, "y": 0.64, "w": 0.26, "h": 0.075}, "legibility": {"outline": false, "solid_block": false}, "weight": "Regular"}],
            palette: ["#EFE4D3", "#242B28", "#287160"],
            background: "Use #EFE4D3 as the dominant background tone. Workshop syllabus with pencil marks along one margin.",
        },
        {
            ru: "Архитектура платы",
            en: "Circuit architecture",
            v: "Electronic board trace enlarged into a graphic horizon. A bare midnight-blue printed circuit board, copper traces enlarged into a graphic horizon, one glowing status diode. Strong editorial hierarchy and quiet margins. Each line of copy appears once.",
            style_preset_id: "futuristic_tech",
            aesthetics_id: "tech",
            lighting_id: "neon",
            objects: [{"role": "product", "desc": "A bare midnight-blue printed circuit board, copper traces enlarged into a graphic horizon, one glowing status diode.", "rect": {"x": 0.04, "y": 0.12, "w": 0.38, "h": 0.76}}],
            texts: [{"role": "headline", "en": "Inside the circuit", "ru": "Внутри схемы", "font_preset_id": "mono_techno", "color": "#F1E5FE", "rect": {"x": 0.45, "y": 0.16, "w": 0.5, "h": 0.28}, "legibility": {"outline": false, "solid_block": false}, "weight": "Bold"}, {"role": "subtitle", "en": "The new board architecture", "ru": "Архитектура новой платы", "color": "#F1E5FE", "font_preset_id": "humanist_sans", "rect": {"x": 0.5, "y": 0.48, "w": 0.45, "h": 0.12}, "legibility": {"outline": false, "solid_block": false}, "weight": "Regular"}, {"role": "cta", "en": "Explore", "ru": "Изучить", "font_preset_id": "humanist_sans", "color": "#F1E5FE", "rect": {"x": 0.69, "y": 0.64, "w": 0.26, "h": 0.075}, "legibility": {"outline": false, "solid_block": false}, "weight": "Regular"}],
            palette: ["#20203E", "#F1E5FE", "#B490FF"],
            background: "Use #20203E as the dominant background tone. Electronic board trace enlarged into a graphic horizon.",
        },
        {
            ru: "Ботанический уход",
            en: "Botanical care",
            v: "Herbarium specimen contact print on flax paper. A natural amber glass bottle of eco skincare nestled among fresh green leaves and dewdrops Strong editorial hierarchy and quiet margins. Each line of copy appears once.",
            style_preset_id: "botanical_watercolor",
            aesthetics_id: "organic",
            lighting_id: "overcast",
            objects: [{"role": "product", "desc": "A natural amber glass bottle of eco skincare nestled among fresh green leaves and dewdrops", "rect": {"x": 0.5933, "y": 0.12, "w": 0.3534, "h": 0.76}}],
            texts: [{"role": "headline", "en": "Botanical blend", "ru": "Ботанический сбор", "font_preset_id": "vintage_serif", "color": "#1C302D", "rect": {"x": 0.0675, "y": 0.16, "w": 0.465, "h": 0.28}, "legibility": {"outline": false, "solid_block": false}, "weight": "Bold"}, {"role": "subtitle", "en": "Plant oils and herbal care", "ru": "Масла и травы для ухода", "font_preset_id": "humanist_sans", "color": "#1C302D", "rect": {"x": 0.0658, "y": 0.48, "w": 0.4185, "h": 0.12}, "legibility": {"outline": false, "solid_block": false}, "weight": "Regular"}, {"role": "cta", "en": "Find a blend", "ru": "Подобрать", "color": "#1C302D", "font_preset_id": "humanist_sans", "rect": {"x": 0.0591, "y": 0.64, "w": 0.2418, "h": 0.075}, "legibility": {"outline": false, "solid_block": false}, "weight": "Regular"}],
            palette: ["#EBECE4", "#1C302D", "#247E72"],
            background: "Use #EBECE4 as the dominant background tone. Herbarium specimen contact print on flax paper.",
        },
        {
            ru: "Архивная распродажа",
            en: "Archive sale",
            v: "Condensed numerals and one diagonal strip of price tape. Premium wireless headphones glowing under a sharp spotlight, gold accents gleaming against the dark, floating above a reflective surface Strong editorial hierarchy and quiet margins. Each line of copy appears once.",
            style_preset_id: "bold_commercial",
            aesthetics_id: "cinematic",
            lighting_id: "spotlight",
            objects: [{"role": "product", "desc": "Premium wireless headphones with gleaming gold trim and polished earcups, shown suspended in three-quarter view.", "rect": {"x": 0.58, "y": 0.12, "w": 0.38, "h": 0.76}}],
            texts: [{"role": "headline", "en": "Black Friday", "ru": "Чёрная пятница", "font_preset_id": "condensed_bold", "color": "#F7EEE1", "rect": {"x": 0.05, "y": 0.16, "w": 0.5, "h": 0.28}, "legibility": {"outline": false, "solid_block": false}, "weight": "Bold"}, {"role": "subtitle", "en": "From the archive sale", "ru": "Архивные модели в продаже", "color": "#F7EEE1", "font_preset_id": "humanist_sans", "rect": {"x": 0.05, "y": 0.48, "w": 0.45, "h": 0.12}, "legibility": {"outline": false, "solid_block": false}, "weight": "Regular"}, {"role": "cta", "en": "Shop the archive", "ru": "В каталог", "font_preset_id": "humanist_sans", "color": "#F7EEE1", "rect": {"x": 0.05, "y": 0.64, "w": 0.26, "h": 0.075}, "legibility": {"outline": false, "solid_block": false}, "weight": "Regular"}],
            palette: ["#181A21", "#F7EEE1", "#FF774B"],
            background: "Use #181A21 as the dominant background tone. Condensed numerals and one diagonal strip of price tape.",
        },
    ],
    book_cover: [
        {
            ru: "Деловое эссе",
            en: "Business essay",
            v: "Business essay jacket with one folded ledger as a visual metaphor. A single folded ruled ledger leaf on a dark green field; the sharp fold casts a deep shadow, no coin stacks or arrows. Strong editorial hierarchy and quiet margins. Each line of copy appears once.",
            style_preset_id: "premium_luxury",
            aesthetics_id: "luxe",
            lighting_id: "spotlight",
            objects: [{"role": "illustration", "desc": "A single folded ruled ledger leaf with a sharp crease and angular shadow.", "rect": {"x": 0.045, "y": 0.24, "w": 0.91, "h": 0.54}}],
            texts: [{"role": "title", "en": "The cost of choice", "ru": "Цена решения", "font_preset_id": "vintage_serif", "color": "#E9F1DF", "rect": {"x": 0.07, "y": 0.07, "w": 0.85, "h": 0.19}, "legibility": {"outline": false, "solid_block": false}, "weight": "Regular"}, {"role": "author", "en": "Lev Kruglov", "ru": "Лев Круглов", "color": "#E9F1DF", "rect": {"x": 0.25, "y": 0.86, "w": 0.5, "h": 0.065}, "legibility": {"outline": false, "solid_block": false}, "weight": "Regular", "font_preset_id": "humanist_sans"}],
            palette: ["#102E32", "#E9F1DF", "#B9D447"],
            background: "Use #102E32 as the dominant background tone. Business essay jacket with one folded ledger as a visual metaphor.",
        },
        {
            ru: "Камерный роман",
            en: "Literary portrait",
            v: "Literary portrait seen through frosted glass, quiet serif title. A white Russian woman of 34 with loose auburn waves, seen through frosted glass in a dark dress. Strong editorial hierarchy and quiet margins. Each line of copy appears once.",
            style_preset_id: "cinematic",
            aesthetics_id: "cinematic",
            lighting_id: "lowkey",
            objects: [{"role": "illustration", "desc": "A white Russian woman of 34 with loose auburn waves, seen through frosted glass in a dark dress.", "rect": {"x": 0.02, "y": 0.06, "w": 0.96, "h": 0.9}}],
            texts: [{"role": "title", "en": "Across the courtyard", "ru": "Окна напротив", "font_preset_id": "slab_serif_heavy", "color": "#302644", "rect": {"x": 0.07, "y": 0.07, "w": 0.85, "h": 0.19}, "legibility": {"outline": false, "solid_block": true}, "weight": "Regular"}, {"role": "author", "en": "Anna Luneva", "ru": "Анна Лунёва", "color": "#302644", "rect": {"x": 0.25, "y": 0.86, "w": 0.5, "h": 0.065}, "legibility": {"outline": false, "solid_block": false}, "weight": "Regular", "font_preset_id": "humanist_sans"}],
            palette: ["#D7D1E6", "#302644", "#72529B"],
            background: "Use #D7D1E6 as the dominant background tone. Literary portrait seen through frosted glass, quiet serif title.",
        },
        {
            ru: "Городской триллер",
            en: "Urban thriller",
            v: "Crime jacket, face cropped by a narrow bar of sodium light. A white Russian man of 40 with close-cropped dark hair and stubble, half hidden by his coat collar. Strong editorial hierarchy and quiet margins. Each line of copy appears once.",
            style_preset_id: "cinematic",
            aesthetics_id: "cinematic",
            lighting_id: "spotlight",
            objects: [{"role": "illustration", "desc": "A white Russian man of 40 with close-cropped dark hair and stubble, half hidden by his coat collar.", "rect": {"x": 0.045, "y": 0.24, "w": 0.91, "h": 0.54}}],
            texts: [{"role": "title", "en": "Return address", "ru": "Обратный адрес", "font_preset_id": "condensed_bold", "color": "#F7EEE1", "rect": {"x": 0.07, "y": 0.07, "w": 0.85, "h": 0.19}, "legibility": {"outline": false, "solid_block": false}, "weight": "Regular"}, {"role": "author", "en": "Gleb Rudin", "ru": "Глеб Рудин", "color": "#F7EEE1", "rect": {"x": 0.08, "y": 0.86, "w": 0.8, "h": 0.06}, "legibility": {"outline": false, "solid_block": false}, "weight": "Regular", "font_preset_id": "humanist_sans"}],
            palette: ["#181A21", "#F7EEE1", "#FF774B"],
            background: "Use #181A21 as the dominant background tone. Crime jacket, face cropped by a narrow bar of sodium light.",
        },
        {
            ru: "Иллюстрированное фэнтези",
            en: "Illustrated fantasy",
            v: "Painted fantasy landscape within an irregular woodcut silhouette. A cloaked white Russian woman adventurer of 34 with a long copper braid, standing on a cliff edge with her sword glinting, silhouetted against a crystal spire. Strong editorial hierarchy and quiet margins. Each line of copy appears once.",
            style_preset_id: "surreal_concept",
            aesthetics_id: "dreamy",
            lighting_id: "godrays",
            objects: [{"role": "illustration", "desc": "A cloaked white Russian adventurer aged 34 with a long copper braid and a raised, glinting sword.", "rect": {"x": 0.02, "y": 0.06, "w": 0.96, "h": 0.9}}],
            texts: [{"role": "title", "en": "The last ember", "ru": "Последний уголёк", "font_preset_id": "vintage_serif", "color": "#F5EDC8", "rect": {"x": 0.07, "y": 0.07, "w": 0.85, "h": 0.19}, "legibility": {"outline": false, "solid_block": false}, "weight": "Regular"}, {"role": "author", "en": "Vera Tal", "ru": "Вера Таль", "color": "#F5EDC8", "rect": {"x": 0.25, "y": 0.86, "w": 0.5, "h": 0.065}, "legibility": {"outline": false, "solid_block": false}, "weight": "Regular", "font_preset_id": "humanist_sans"}],
            palette: ["#263328", "#F5EDC8", "#CBB455"],
            background: "Use #263328 as the dominant background tone. Painted fantasy landscape within an irregular woodcut silhouette.",
        },
        {
            ru: "Сборник эссе",
            en: "Essay collection",
            v: "Essay jacket with one cobalt pencil stroke across eggshell stock. A single spontaneous cobalt pencil stroke sweeping across textured eggshell paper. Strong editorial hierarchy and quiet margins. Each line of copy appears once.",
            style_preset_id: "modern_clean",
            aesthetics_id: "calm",
            lighting_id: "highkey",
            objects: [{"role": "illustration", "desc": "A single spontaneous cobalt pencil stroke with a visible grain and tapered end.", "rect": {"x": 0.045, "y": 0.24, "w": 0.91, "h": 0.54}}],
            texts: [{"role": "title", "en": "Room to move", "ru": "Свободное поле", "font_preset_id": "humanist_sans", "color": "#223153", "rect": {"x": 0.07, "y": 0.07, "w": 0.85, "h": 0.19}, "legibility": {"outline": false, "solid_block": false}, "weight": "Regular"}, {"role": "author", "en": "Olga Berg", "ru": "Ольга Берг", "color": "#223153", "rect": {"x": 0.25, "y": 0.86, "w": 0.5, "h": 0.065}, "legibility": {"outline": false, "solid_block": false}, "weight": "Regular", "font_preset_id": "humanist_sans"}],
            palette: ["#EFE9D6", "#223153", "#D04537"],
            background: "Use #EFE9D6 as the dominant background tone. Essay jacket with one cobalt pencil stroke across eggshell stock.",
        },
        {
            ru: "Ночной детектив",
            en: "After-dark mystery",
            v: "Noir scene rendered in scratchboard with one lit window. A white Russian male detective of 52 with short hair beneath a felt hat and a neat beard, seen from behind on wet cobbles. Strong editorial hierarchy and quiet margins. Each line of copy appears once.",
            style_preset_id: "cinematic",
            aesthetics_id: "cinematic",
            lighting_id: "neon",
            objects: [{"role": "illustration", "desc": "White Russian detective aged 52, short-haired with a neat beard and a felt hat, seen from behind in his coat.", "rect": {"x": 0.02, "y": 0.06, "w": 0.96, "h": 0.9}}],
            texts: [{"role": "title", "en": "The sixth window", "ru": "Свет в шестом окне", "font_preset_id": "slab_serif_heavy", "color": "#EDF0E9", "rect": {"x": 0.07, "y": 0.07, "w": 0.85, "h": 0.19}, "legibility": {"outline": false, "solid_block": false}, "weight": "Regular"}, {"role": "author", "en": "Pyotr Lisov", "ru": "Пётр Лисов", "color": "#EDF0E9", "rect": {"x": 0.25, "y": 0.86, "w": 0.5, "h": 0.065}, "legibility": {"outline": false, "solid_block": false}, "weight": "Regular", "font_preset_id": "humanist_sans"}],
            palette: ["#171918", "#EDF0E9", "#95C7BB"],
            background: "Use #171918 as the dominant background tone. Noir scene rendered in scratchboard with one lit window.",
        },
        {
            ru: "История любви",
            en: "Love story",
            v: "Romance jacket, overlapping translucent portraits in rose light. An adult white Russian couple, a woman of 34 with chestnut curls and a clean-shaven man of 36 with short fair hair, foreheads just touching. Strong editorial hierarchy and quiet margins. Each line of copy appears once.",
            style_preset_id: "cinematic",
            aesthetics_id: "cozy",
            lighting_id: "golden",
            objects: [{"role": "illustration", "desc": "An adult white Russian couple, a woman of 34 with chestnut curls and a clean-shaven man of 36 with short fair hair, foreheads just touching.", "rect": {"x": 0.045, "y": 0.24, "w": 0.91, "h": 0.54}}],
            texts: [{"role": "title", "en": "When the snow melts", "ru": "Когда сойдёт снег", "font_preset_id": "didone_luxury", "color": "#382539", "rect": {"x": 0.07, "y": 0.07, "w": 0.85, "h": 0.19}, "legibility": {"outline": false, "solid_block": false}, "weight": "Regular"}, {"role": "author", "en": "Kira Vetrova", "ru": "Кира Ветрова", "color": "#382539", "rect": {"x": 0.08, "y": 0.86, "w": 0.8, "h": 0.06}, "legibility": {"outline": false, "solid_block": false}, "weight": "Regular", "font_preset_id": "humanist_sans"}],
            palette: ["#F1E8EA", "#382539", "#AA3867"],
            background: "Use #F1E8EA as the dominant background tone. Romance jacket, overlapping translucent portraits in rose light.",
        },
        {
            ru: "Научный атлас",
            en: "Science atlas",
            v: "An essay jacket on memory: a loose indigo thread loops around five brass pins on pale blue paper. A single straight section pulls taut across the middle. Title above, author below.",
            style_preset_id: "modern_clean",
            aesthetics_id: "corporate",
            lighting_id: "studio",
            objects: [{"role": "illustration", "desc": "A loose indigo thread passing through five small brass pins, with one section drawn taut.", "rect": {"x": 0.02, "y": 0.06, "w": 0.96, "h": 0.9}}],
            texts: [{"role": "title", "en": "Memory", "ru": "Память", "font_preset_id": "vintage_serif", "color": "#182C41", "rect": {"x": 0.1, "y": 0.07, "w": 0.8, "h": 0.13}, "legibility": {"outline": false, "solid_block": false}, "weight": "Regular"}, {"role": "author", "en": "Marina Sokolova", "ru": "Марина Соколова", "color": "#182C41", "rect": {"x": 0.08, "y": 0.86, "w": 0.8, "h": 0.06}, "legibility": {"outline": false, "solid_block": false}, "weight": "Regular", "font_preset_id": "humanist_sans"}],
            palette: ["#DEE8EE", "#182C41", "#3468AD"],
            background: "Pale blue cotton paper with completely clean margins.",
        },
        {
            ru: "Книга о лисёнке",
            en: "Fox picture book",
            v: "Gouache storybook jacket, gentle shapes and toothy paper. A cute round little fox with oversized sparkling eyes and a big happy grin, waving cheerfully from a patch of daisies. Strong editorial hierarchy and quiet margins. Each line of copy appears once.",
            style_preset_id: "playful_fun",
            aesthetics_id: "playful",
            lighting_id: "daylight",
            objects: [{"role": "illustration", "desc": "A round little fox with oversized sparkling eyes, a happy grin and one paw raised in a wave.", "rect": {"x": 0.045, "y": 0.24, "w": 0.91, "h": 0.54}}],
            texts: [{"role": "title", "en": "Fox and the warm wind", "ru": "Лис и тёплый ветер", "font_preset_id": "rounded_friendly", "color": "#33242E", "rect": {"x": 0.07, "y": 0.07, "w": 0.85, "h": 0.19}, "legibility": {"outline": false, "solid_block": false}, "weight": "Regular"}, {"role": "author", "en": "Irina Roscha", "ru": "Ирина Роща", "color": "#33242E", "rect": {"x": 0.25, "y": 0.86, "w": 0.5, "h": 0.065}, "legibility": {"outline": false, "solid_block": false}, "weight": "Regular", "font_preset_id": "humanist_sans"}],
            palette: ["#F1B794", "#33242E", "#88425B"],
            background: "Use #F1B794 as the dominant background tone. Gouache storybook jacket, gentle shapes and toothy paper.",
        },
        {
            ru: "Графическая проза",
            en: "Graphic jacket",
            v: "Single split in a solid ink field, debossed title. One bold symbolic shape: a perfect deep-black circle with a single clean fracture line cutting through its center. Strong editorial hierarchy and quiet margins. Each line of copy appears once.",
            style_preset_id: "editorial",
            aesthetics_id: "calm",
            lighting_id: "studio",
            objects: [{"role": "illustration", "desc": "One bold symbolic shape: a perfect deep-black circle with a single clean fracture line cutting through its center.", "rect": {"x": 0.02, "y": 0.06, "w": 0.96, "h": 0.9}}],
            texts: [{"role": "title", "en": "Fault line", "ru": "Разлом", "font_preset_id": "geometric_sans", "color": "#37221D", "rect": {"x": 0.07, "y": 0.07, "w": 0.85, "h": 0.19}, "legibility": {"outline": false, "solid_block": false}, "weight": "Regular"}, {"role": "author", "en": "Nina Zorina", "ru": "Нина Зорина", "color": "#37221D", "rect": {"x": 0.08, "y": 0.86, "w": 0.8, "h": 0.06}, "legibility": {"outline": false, "solid_block": false}, "weight": "Regular", "font_preset_id": "humanist_sans"}],
            palette: ["#E9DDD0", "#37221D", "#9D422C"],
            background: "Use #E9DDD0 as the dominant background tone. Single split in a solid ink field, debossed title.",
        },
    ],
    logo: [
        {
            ru: "Знак радиостудии",
            en: "Radio studio",
            v: "One interrupted circular broadcast wave whose cutout forms the profile of a speaking mouth. Flat dark ink, one signal-red dot sits at the opening. The mouth is negative space, never a second drawing. Present the mark as a flat identity master, centred on an unbroken ground. Keep the name and descriptor separate from the symbol.",
            style_preset_id: "modern_clean",
            objects: [{"role": "icon", "desc": "One interrupted circular broadcast wave whose cutout forms the profile of a speaking mouth. Flat dark ink, one signal-red dot sits at the opening. The mouth is negative space, never a second drawing.", "rect": {"x": 0.22, "y": 0.09, "w": 0.56, "h": 0.47}}],
            texts: [{"role": "wordmark", "en": "Airwave", "ru": "Эфир", "font_preset_id": "geometric_sans", "color": "#202D30", "rect": {"x": 0.1, "y": 0.6, "w": 0.8, "h": 0.15}, "legibility": {"outline": false, "solid_block": false}, "weight": "Bold"}, {"role": "tagline", "en": "Radio studio", "ru": "Радиостудия", "color": "#202D30", "rect": {"x": 0.16, "y": 0.8, "w": 0.68, "h": 0.055}, "legibility": {"outline": false, "solid_block": false}, "weight": "Regular", "font_preset_id": "humanist_sans"}],
            palette: ["#ECE7D8", "#202D30", "#D85348"],
            background: "An uninterrupted #ECE7D8 field behind the subjects. Leave the typesetting area quiet.",
        },
        {
            ru: "Архитектурное бюро",
            en: "Architecture studio",
            v: "Two blunt cobalt uprights joined by a single arch. The empty opening is also a narrow upward arrow. An architectural mark cut from one solid sheet; bold silhouette, no enclosing badge. Present the mark as a flat identity master, centred on an unbroken ground. Keep the name and descriptor separate from the symbol.",
            style_preset_id: "modern_clean",
            objects: [{"role": "icon", "desc": "Two blunt cobalt uprights joined by a single arch. The empty opening is also a narrow upward arrow. An architectural mark cut from one solid sheet; bold silhouette, no enclosing badge.", "rect": {"x": 0.22, "y": 0.09, "w": 0.56, "h": 0.47}}],
            texts: [{"role": "wordmark", "en": "Span", "ru": "Пролёт", "font_preset_id": "grotesque_black", "color": "#263B76", "rect": {"x": 0.1, "y": 0.6, "w": 0.8, "h": 0.15}, "legibility": {"outline": false, "solid_block": false}, "weight": "Bold"}, {"role": "tagline", "en": "Structures bureau", "ru": "Бюро конструкций", "color": "#263B76", "rect": {"x": 0.16, "y": 0.8, "w": 0.68, "h": 0.055}, "legibility": {"outline": false, "solid_block": false}, "weight": "Regular", "font_preset_id": "humanist_sans"}],
            palette: ["#E6E6D9", "#263B76", "#E17D44"],
            background: "An uninterrupted #E6E6D9 field behind the subjects. Leave the typesetting area quiet.",
        },
        {
            ru: "Марка литейной",
            en: "Foundry hallmark",
            v: "A flat vector foundry pictogram made of only two geometric shapes: a solid ivory trapezoid tilted forty-five degrees with a small triangular notch, and an orange right-angle stroke pouring from the notch into a solid orange square. Uniform solid fills on a dark green field; simple two-ink stencil. Present the mark as a flat identity master, centred on an unbroken ground. Keep the name and descriptor separate from the symbol.",
            style_preset_id: "modern_clean",
            objects: [{"role": "icon", "desc": "A two-ink foundry pictogram: a tilted ivory trapezoid with a notch and an orange right-angle stream ending in a square.", "rect": {"x": 0.22, "y": 0.09, "w": 0.56, "h": 0.47}}],
            texts: [{"role": "wordmark", "en": "Crucible", "ru": "Тигель", "font_preset_id": "slab_serif_heavy", "color": "#EAD8B9", "rect": {"x": 0.1, "y": 0.6, "w": 0.8, "h": 0.15}, "legibility": {"outline": false, "solid_block": false}, "weight": "Bold"}, {"role": "tagline", "en": "Independent foundry", "ru": "Малая литейная", "color": "#EAD8B9", "rect": {"x": 0.16, "y": 0.8, "w": 0.68, "h": 0.055}, "legibility": {"outline": false, "solid_block": false}, "weight": "Regular", "font_preset_id": "humanist_sans"}],
            palette: ["#282C2A", "#EAD8B9", "#D07A4D"],
            background: "An uninterrupted #282C2A field behind the subjects. Leave the typesetting area quiet.",
        },
        {
            ru: "Монограмма ателье",
            en: "Atelier monogram",
            v: "A sharply folded strip of silk forms a K-shaped monogram. One fold changes from burgundy to blush, showing the lining. Three broad planes, immaculate edges, spare fashion wordmark below. Present the mark as a flat identity master, centred on an unbroken ground. Keep the name and descriptor separate from the symbol.",
            style_preset_id: "modern_clean",
            objects: [{"role": "icon", "desc": "A sharply folded silk strip forming a K monogram, with three broad planes and a burgundy-to-blush lining at the fold.", "rect": {"x": 0.22, "y": 0.09, "w": 0.56, "h": 0.47}}],
            texts: [{"role": "wordmark", "en": "Selvedge", "ru": "Кромка", "font_preset_id": "didone_luxury", "color": "#53243A", "rect": {"x": 0.1, "y": 0.6, "w": 0.8, "h": 0.15}, "legibility": {"outline": false, "solid_block": false}, "weight": "Regular"}, {"role": "tagline", "en": "Textile atelier", "ru": "Текстильное ателье", "color": "#53243A", "rect": {"x": 0.16, "y": 0.8, "w": 0.68, "h": 0.055}, "legibility": {"outline": false, "solid_block": false}, "weight": "Regular", "font_preset_id": "humanist_sans"}],
            palette: ["#F3E6D9", "#53243A", "#BD7B83"],
            background: "An uninterrupted #F3E6D9 field behind the subjects. Leave the typesetting area quiet.",
        },
        {
            ru: "Игрушечная мастерская",
            en: "Toy workshop",
            v: "A spinning top and a rounded letterform share one droplet outline. Broad tangerine body, tiny black spindle, one curved cream stripe implying rotation. A playful identity that works as a stamp. Present the mark as a flat identity master, centred on an unbroken ground. Keep the name and descriptor separate from the symbol.",
            style_preset_id: "modern_clean",
            objects: [{"role": "icon", "desc": "A spinning top and a rounded letterform share one droplet outline. Broad tangerine body, tiny black spindle, one curved cream stripe implying rotation. A playful identity that works as a stamp.", "rect": {"x": 0.22, "y": 0.09, "w": 0.56, "h": 0.47}}],
            texts: [{"role": "wordmark", "en": "Spindle", "ru": "Юла", "font_preset_id": "rounded_friendly", "color": "#332D38", "rect": {"x": 0.1, "y": 0.6, "w": 0.8, "h": 0.15}, "legibility": {"outline": false, "solid_block": false}, "weight": "Bold"}, {"role": "tagline", "en": "Wooden toys", "ru": "Деревянные игрушки", "color": "#332D38", "rect": {"x": 0.16, "y": 0.8, "w": 0.68, "h": 0.055}, "legibility": {"outline": false, "solid_block": false}, "weight": "Regular", "font_preset_id": "humanist_sans"}],
            palette: ["#F5E9CE", "#332D38", "#E4773E"],
            background: "An uninterrupted #F5E9CE field behind the subjects. Leave the typesetting area quiet.",
        },
        {
            ru: "Лаборатория звука",
            en: "Sound laboratory",
            v: "A single thick square wave folds back into the outline of an ear. Monoline of constant width, round internal corners, pale mint on ink black. Only one continuous path. Present the mark as a flat identity master, centred on an unbroken ground. Keep the name and descriptor separate from the symbol.",
            style_preset_id: "modern_clean",
            objects: [{"role": "icon", "desc": "A single square wave of constant width folding into an ear outline, with rounded inner corners and a pale-mint stroke.", "rect": {"x": 0.22, "y": 0.09, "w": 0.56, "h": 0.47}}],
            texts: [{"role": "wordmark", "en": "Contour", "ru": "Контур", "font_preset_id": "mono_techno", "color": "#9CE2C6", "rect": {"x": 0.1, "y": 0.6, "w": 0.8, "h": 0.15}, "legibility": {"outline": false, "solid_block": false}, "weight": "Bold"}, {"role": "tagline", "en": "Audio lab", "ru": "Аудиолаборатория", "color": "#9CE2C6", "rect": {"x": 0.16, "y": 0.8, "w": 0.68, "h": 0.055}, "legibility": {"outline": false, "solid_block": false}, "weight": "Regular", "font_preset_id": "humanist_sans"}],
            palette: ["#17272A", "#9CE2C6", "#E6E4CF"],
            background: "An uninterrupted #17272A field behind the subjects. Leave the typesetting area quiet.",
        },
        {
            ru: "Знак обжарщика",
            en: "Roaster mark",
            v: "One black coffee bean split by a cream fissure that draws a mountain ridge. No cup, no steam, no surrounding circle. Two carved shapes, strong negative space, woodblock ink edge. Present the mark as a flat identity master, centred on an unbroken ground. Keep the name and descriptor separate from the symbol.",
            style_preset_id: "modern_clean",
            objects: [{"role": "icon", "desc": "One black coffee bean split by a cream fissure that draws a mountain ridge. No cup, no steam, no surrounding circle. Two carved shapes, strong negative space, woodblock ink edge.", "rect": {"x": 0.22, "y": 0.09, "w": 0.56, "h": 0.47}}],
            texts: [{"role": "wordmark", "en": "Fault", "ru": "Излом", "font_preset_id": "vintage_serif", "color": "#382F27", "rect": {"x": 0.1, "y": 0.6, "w": 0.8, "h": 0.15}, "legibility": {"outline": false, "solid_block": false}, "weight": "Regular"}, {"role": "tagline", "en": "Coffee roastery", "ru": "Кофейная обжарочная", "color": "#382F27", "rect": {"x": 0.16, "y": 0.8, "w": 0.68, "h": 0.055}, "legibility": {"outline": false, "solid_block": false}, "weight": "Regular", "font_preset_id": "humanist_sans"}],
            palette: ["#EADBBF", "#382F27", "#A25D3E"],
            background: "An uninterrupted #EADBBF field behind the subjects. Leave the typesetting area quiet.",
        },
        {
            ru: "Беговой клуб",
            en: "Running club",
            v: "Three parallel running lanes turn one hairpin bend into a forward-leaning V. Two flat inks and open counters, designed to read on a race bib from across the track. Present the mark as a flat identity master, centred on an unbroken ground. Keep the name and descriptor separate from the symbol.",
            style_preset_id: "modern_clean",
            objects: [{"role": "icon", "desc": "Three parallel running lanes turn one hairpin bend into a forward-leaning V. Two flat inks and open counters, designed to read on a race bib from across the track.", "rect": {"x": 0.22, "y": 0.09, "w": 0.56, "h": 0.47}}],
            texts: [{"role": "wordmark", "en": "Apex turn", "ru": "Вираж", "font_preset_id": "condensed_bold", "color": "#E8EFCF", "rect": {"x": 0.1, "y": 0.6, "w": 0.8, "h": 0.15}, "legibility": {"outline": false, "solid_block": false}, "weight": "Bold"}, {"role": "tagline", "en": "Running club", "ru": "Беговой клуб", "color": "#E8EFCF", "rect": {"x": 0.16, "y": 0.8, "w": 0.68, "h": 0.055}, "legibility": {"outline": false, "solid_block": false}, "weight": "Regular", "font_preset_id": "humanist_sans"}],
            palette: ["#182E32", "#E8EFCF", "#D5EA55"],
            background: "An uninterrupted #182E32 field behind the subjects. Leave the typesetting area quiet.",
        },
        {
            ru: "Ботаническая марка",
            en: "Botanical mark",
            v: "A single leaf in deep bottle green. Its central vein doubles as the stem of a small pipette, with a single suspended droplet. Delicate but unbroken silhouette above a quiet serif wordmark. Present the mark as a flat identity master, centred on an unbroken ground. Keep the name and descriptor separate from the symbol.",
            style_preset_id: "modern_clean",
            objects: [{"role": "icon", "desc": "A bottle-green leaf whose central vein doubles as a pipette stem, ending in one suspended droplet.", "rect": {"x": 0.22, "y": 0.09, "w": 0.56, "h": 0.47}}],
            texts: [{"role": "wordmark", "en": "Vein", "ru": "Жилка", "font_preset_id": "didone_luxury", "color": "#1C4E43", "rect": {"x": 0.1, "y": 0.6, "w": 0.8, "h": 0.15}, "legibility": {"outline": false, "solid_block": false}, "weight": "Regular"}, {"role": "tagline", "en": "Botanical care", "ru": "Ботанический уход", "color": "#1C4E43", "rect": {"x": 0.16, "y": 0.8, "w": 0.68, "h": 0.055}, "legibility": {"outline": false, "solid_block": false}, "weight": "Regular", "font_preset_id": "humanist_sans"}],
            palette: ["#F4EBDD", "#1C4E43", "#A88661"],
            background: "An uninterrupted #F4EBDD field behind the subjects. Leave the typesetting area quiet.",
        },
        {
            ru: "Бумажная мастерская",
            en: "Paper workshop",
            v: "One square of paper with a single corner folded diagonally; the exposed negative triangle becomes a small bird beak. An economical, geometric bird in ultramarine and warm yellow. Present the mark as a flat identity master, centred on an unbroken ground. Keep the name and descriptor separate from the symbol.",
            style_preset_id: "modern_clean",
            objects: [{"role": "icon", "desc": "One square of paper with a single corner folded diagonally; the exposed negative triangle becomes a small bird beak. An economical, geometric bird in ultramarine and warm yellow.", "rect": {"x": 0.22, "y": 0.09, "w": 0.56, "h": 0.47}}],
            texts: [{"role": "wordmark", "en": "Crease", "ru": "Сгиб", "font_preset_id": "geometric_sans", "color": "#233C80", "rect": {"x": 0.1, "y": 0.6, "w": 0.8, "h": 0.15}, "legibility": {"outline": false, "solid_block": false}, "weight": "Bold"}, {"role": "tagline", "en": "Paper workshop", "ru": "Бумажная мастерская", "color": "#233C80", "rect": {"x": 0.16, "y": 0.8, "w": 0.68, "h": 0.055}, "legibility": {"outline": false, "solid_block": false}, "weight": "Regular", "font_preset_id": "humanist_sans"}],
            palette: ["#E8E5D9", "#233C80", "#E2AA40"],
            background: "An uninterrupted #E8E5D9 field behind the subjects. Leave the typesetting area quiet.",
        },
    ],
    music_cover: [
        {
            ru: "Цианотипия",
            en: "Cyanotype",
            v: "Cyanotype cloud study printed on textured cotton. A swirling abstract mass of liquid color, fluid teal and amber smoke twisting through space with glowing emissive threads of light cutting across the composition Keep the typographic hierarchy clear.",
            style_preset_id: "editorial",
            aesthetics_id: "dreamy",
            lighting_id: "lowkey",
            objects: [{"role": "art", "desc": "A swirling abstract mass of liquid color, fluid teal and amber smoke twisting through space with glowing emissive threads of light cutting across the composition", "rect": {"x": 0.1, "y": 0.08, "w": 0.8, "h": 0.58}}],
            texts: [{"role": "title", "en": "Depth contours", "ru": "Изобаты", "font_preset_id": "vintage_serif", "color": "#F3EBDB", "rect": {"x": 0.1, "y": 0.7, "w": 0.8, "h": 0.16}, "legibility": {"outline": false, "solid_block": false}, "weight": "Regular"}, {"role": "artist", "en": "Kontur", "ru": "Контур", "color": "#F3EBDB", "rect": {"x": 0.344, "y": 0.875, "w": 0.312, "h": 0.06}, "legibility": {"outline": false, "solid_block": false}, "weight": "Regular", "font_preset_id": "humanist_sans"}],
            palette: ["#13273B", "#F3EBDB", "#72C5D8"],
            background: "Use #13273B as the dominant background tone. Cyanotype cloud study printed on textured cotton.",
        },
        {
            ru: "Камерный вокал",
            en: "Intimate vocal",
            v: "Intimate studio portrait in a slip of reflected window light. A white Russian singer of 32 with a dark blunt fringe in an opaque satin camisole, lips close to the microphone, soft side light on bare shoulders. Keep the typographic hierarchy clear.",
            style_preset_id: "cinematic",
            aesthetics_id: "cinematic",
            lighting_id: "dramatic",
            objects: [{"role": "art", "desc": "A white Russian singer of 32 with a dark blunt fringe in an opaque satin camisole, lips close to the microphone, soft side light on bare shoulders.", "rect": {"x": 0.1, "y": 0.08, "w": 0.8, "h": 0.58}}],
            texts: [{"role": "title", "en": "On the exhale", "ru": "На выдохе", "font_preset_id": "display_poster_sans", "color": "#382539", "rect": {"x": 0.1, "y": 0.7, "w": 0.8, "h": 0.16}, "legibility": {"outline": false, "solid_block": false}, "weight": "Regular"}, {"role": "artist", "en": "Lada", "ru": "Лада", "color": "#382539", "rect": {"x": 0.396, "y": 0.875, "w": 0.208, "h": 0.06}, "legibility": {"outline": false, "solid_block": false}, "weight": "Regular", "font_preset_id": "humanist_sans"}],
            palette: ["#F1E8EA", "#382539", "#AA3867"],
            background: "Use #F1E8EA as the dominant background tone. Intimate studio portrait in a slip of reflected window light.",
        },
        {
            ru: "Районный хип-хоп",
            en: "Neighbourhood hip-hop",
            v: "Direct-flash street portrait with rough-cut paper border. A white Russian rapper of 29 with a short buzz cut and trimmed beard, worn black jacket, direct gaze in hard flash. Keep the typographic hierarchy clear.",
            style_preset_id: "bold_commercial",
            aesthetics_id: "edgy",
            lighting_id: "lowkey",
            objects: [{"role": "art", "desc": "A white Russian rapper of 29 with a short buzz cut and trimmed beard, worn black jacket, direct gaze in hard flash.", "rect": {"x": 0.1, "y": 0.08, "w": 0.8, "h": 0.58}}],
            texts: [{"role": "title", "en": "Local frequency", "ru": "Районный эфир", "font_preset_id": "grotesque_black", "color": "#F7EEE1", "rect": {"x": 0.1, "y": 0.7, "w": 0.8, "h": 0.16}, "legibility": {"outline": false, "solid_block": false}, "weight": "Regular"}, {"role": "artist", "en": "Blok", "ru": "Блок", "color": "#F7EEE1", "rect": {"x": 0.396, "y": 0.875, "w": 0.208, "h": 0.06}, "legibility": {"outline": false, "solid_block": false}, "weight": "Regular", "font_preset_id": "humanist_sans"}],
            palette: ["#181A21", "#F7EEE1", "#FF774B"],
            background: "Use #181A21 as the dominant background tone. Direct-flash street portrait with rough-cut paper border.",
        },
        {
            ru: "Ночной синтвейв",
            en: "Night-drive synthwave",
            v: "Airbrushed sunset through reflective vehicle glass. A chrome 1980s sports car silhouette gliding down the neon grid road, its mirror-bright body reflecting the pink sunset and the laser-cyan horizon lines Keep the typographic hierarchy clear.",
            style_preset_id: "synthwave_retro",
            aesthetics_id: "retro",
            lighting_id: "neon",
            objects: [{"role": "art", "desc": "A mirror-bright chrome 1980s sports car in profile, with pink and cyan reflections tracing its bodywork.", "rect": {"x": 0.1, "y": 0.08, "w": 0.8, "h": 0.58}}],
            texts: [{"role": "title", "en": "Midnight arc", "ru": "Ночная дуга", "font_preset_id": "liquid_chrome", "color": "#F1E5FE", "rect": {"x": 0.1, "y": 0.7, "w": 0.8, "h": 0.16}, "legibility": {"outline": false, "solid_block": false}, "weight": "Regular"}, {"role": "artist", "en": "Spektr", "ru": "Спектр", "color": "#F1E5FE", "rect": {"x": 0.344, "y": 0.875, "w": 0.312, "h": 0.06}, "legibility": {"outline": false, "solid_block": false}, "weight": "Regular", "font_preset_id": "humanist_sans"}],
            palette: ["#20203E", "#F1E5FE", "#B490FF"],
            background: "Use #20203E as the dominant background tone. Airbrushed sunset through reflective vehicle glass.",
        },
        {
            ru: "Лоу-фай этюд",
            en: "Lo-fi study",
            v: "Domestic still life in pencil and diluted gouache. A white Russian woman of 28 with a loose blonde bun wearing headphones at a rainy window beside a sleeping cat. Keep the typographic hierarchy clear.",
            style_preset_id: "handcrafted_artistic",
            aesthetics_id: "cozy",
            lighting_id: "golden",
            objects: [{"role": "art", "desc": "A white Russian woman aged 28 with a loose blonde bun and headphones, seated beside a sleeping cat.", "rect": {"x": 0.1, "y": 0.08, "w": 0.8, "h": 0.58}}],
            texts: [{"role": "title", "en": "Courtyard noise", "ru": "Шум двора", "font_preset_id": "brush_marker", "color": "#203328", "rect": {"x": 0.1, "y": 0.7, "w": 0.8, "h": 0.16}, "legibility": {"outline": false, "solid_block": false}, "weight": "Regular"}, {"role": "artist", "en": "Slow gear", "ru": "Тихий ход", "color": "#203328", "rect": {"x": 0.266, "y": 0.875, "w": 0.468, "h": 0.06}, "legibility": {"outline": false, "solid_block": false}, "weight": "Regular", "font_preset_id": "humanist_sans"}],
            palette: ["#D4DDD3", "#203328", "#936139"],
            background: "Use #D4DDD3 as the dominant background tone. Domestic still life in pencil and diluted gouache.",
        },
        {
            ru: "Индустриальный метал",
            en: "Industrial metal",
            v: "Corroded metal relief lit tangentially. A monstrous horned skull wreathed in black smoke and cracked iron, eye sockets smoldering with ember-red light, rendered in harsh menacing texture Keep the typographic hierarchy clear.",
            style_preset_id: "surreal_concept",
            aesthetics_id: "cinematic",
            lighting_id: "lowkey",
            objects: [{"role": "art", "desc": "A monstrous horned skull wreathed in black smoke and cracked iron, eye sockets smoldering with ember-red light, rendered in harsh menacing texture", "rect": {"x": 0.1, "y": 0.08, "w": 0.8, "h": 0.58}}],
            texts: [{"role": "title", "en": "Mill scale", "ru": "Окалина", "font_preset_id": "display_poster_sans", "color": "#EDF0E9", "rect": {"x": 0.1, "y": 0.7, "w": 0.8, "h": 0.16}, "legibility": {"outline": false, "solid_block": false}, "weight": "Regular"}, {"role": "artist", "en": "Slag", "ru": "Шлак", "color": "#EDF0E9", "rect": {"x": 0.396, "y": 0.875, "w": 0.208, "h": 0.06}, "legibility": {"outline": false, "solid_block": false}, "weight": "Regular", "font_preset_id": "humanist_sans"}],
            palette: ["#171918", "#EDF0E9", "#95C7BB"],
            background: "Use #171918 as the dominant background tone. Corroded metal relief lit tangentially.",
        },
        {
            ru: "Инди-акварель",
            en: "Indie watercolour",
            v: "Watercolour field notes with pigment blooms at the edges. A watercolour portrait of a white Russian woman of 31 with red hair threaded through wildflowers. Keep the typographic hierarchy clear.",
            style_preset_id: "botanical_watercolor",
            aesthetics_id: "dreamy",
            lighting_id: "highkey",
            objects: [{"role": "art", "desc": "A watercolour portrait of a white Russian woman of 31 with red hair threaded through wildflowers.", "rect": {"x": 0.1, "y": 0.08, "w": 0.8, "h": 0.58}}],
            texts: [{"role": "title", "en": "Thaw", "ru": "Талая вода", "font_preset_id": "formal_script", "color": "#302644", "rect": {"x": 0.1, "y": 0.7, "w": 0.8, "h": 0.16}, "legibility": {"outline": false, "solid_block": false}, "weight": "Regular"}, {"role": "artist", "en": "Iva", "ru": "Ива", "color": "#302644", "rect": {"x": 0.422, "y": 0.875, "w": 0.156, "h": 0.06}, "legibility": {"outline": false, "solid_block": false}, "weight": "Regular", "font_preset_id": "humanist_sans"}],
            palette: ["#D7D1E6", "#302644", "#72529B"],
            background: "Use #D7D1E6 as the dominant background tone. Watercolour field notes with pigment blooms at the edges.",
        },
        {
            ru: "Танцевальный сингл",
            en: "Dance single",
            v: "Stroboscopic dance portrait with a single crisp face. A white Russian female dancer of 30 with long brunette curls, opaque sequined costume and a poised, sinuous silhouette. Keep the typographic hierarchy clear.",
            style_preset_id: "playful_fun",
            aesthetics_id: "playful",
            lighting_id: "neon",
            objects: [{"role": "art", "desc": "A white Russian female dancer of 30 with long brunette curls, opaque sequined costume and a poised, sinuous silhouette.", "rect": {"x": 0.1, "y": 0.08, "w": 0.8, "h": 0.58}}],
            texts: [{"role": "title", "en": "After the flash", "ru": "После вспышки", "font_preset_id": "display_poster_sans", "color": "#F9E6DF", "rect": {"x": 0.1, "y": 0.7, "w": 0.8, "h": 0.16}, "legibility": {"outline": false, "solid_block": false}, "weight": "Regular"}, {"role": "artist", "en": "Nika", "ru": "Ника", "color": "#F9E6DF", "rect": {"x": 0.396, "y": 0.875, "w": 0.208, "h": 0.06}, "legibility": {"outline": false, "solid_block": false}, "weight": "Regular", "font_preset_id": "humanist_sans"}],
            palette: ["#291925", "#F9E6DF", "#EE809F"],
            background: "Use #291925 as the dominant background tone. Stroboscopic dance portrait with a single crisp face.",
        },
        {
            ru: "Второй джазовый сет",
            en: "Second jazz set",
            v: "Silver-gelatin club photograph and small serif credits. A white Russian male saxophonist of 40 with short dark hair and a trimmed beard, head bowed into a solo, brass instrument catching a warm spotlight in an intimate jazz club. Keep the typographic hierarchy clear.",
            style_preset_id: "retro_vintage",
            aesthetics_id: "luxe",
            lighting_id: "spotlight",
            objects: [{"role": "art", "desc": "A white Russian saxophonist aged 40 with short dark hair and a trimmed beard, head bowed into a solo, holding a brass saxophone.", "rect": {"x": 0.1, "y": 0.08, "w": 0.8, "h": 0.58}}],
            texts: [{"role": "title", "en": "Second set", "ru": "Второй сет", "font_preset_id": "retro_70s_round", "color": "#F6EBDB", "rect": {"x": 0.1, "y": 0.7, "w": 0.8, "h": 0.16}, "legibility": {"outline": false, "solid_block": false}, "weight": "Regular"}, {"role": "artist", "en": "Sever Trio", "ru": "Трио Север", "color": "#F6EBDB", "rect": {"x": 0.24, "y": 0.875, "w": 0.52, "h": 0.06}, "legibility": {"outline": false, "solid_block": false}, "weight": "Regular", "font_preset_id": "humanist_sans"}],
            palette: ["#332B29", "#F6EBDB", "#B98762"],
            background: "Use #332B29 as the dominant background tone. Silver-gelatin club photograph and small serif credits.",
        },
        {
            ru: "Эмбиент-пейзаж",
            en: "Ambient landscape",
            v: "Sparse horizon traced in graphite on warm grey. One small luminous circle hovering low in the gradient field, its faint glow the only focal point in the vast serene emptiness Keep the typographic hierarchy clear.",
            style_preset_id: "modern_clean",
            aesthetics_id: "calm",
            lighting_id: "highkey",
            objects: [{"role": "art", "desc": "One small luminous circle with a faint diffuse glow.", "rect": {"x": 0.1, "y": 0.08, "w": 0.8, "h": 0.58}}],
            texts: [{"role": "title", "en": "Interval", "ru": "Интервал", "font_preset_id": "geometric_sans", "color": "#182C41", "rect": {"x": 0.1, "y": 0.7, "w": 0.8, "h": 0.16}, "legibility": {"outline": false, "solid_block": false}, "weight": "Regular"}, {"role": "artist", "en": "Polus", "ru": "Полюс", "color": "#182C41", "rect": {"x": 0.37, "y": 0.875, "w": 0.26, "h": 0.06}, "legibility": {"outline": false, "solid_block": false}, "weight": "Regular", "font_preset_id": "humanist_sans"}],
            palette: ["#DEE8EE", "#182C41", "#3468AD"],
            background: "Use #DEE8EE as the dominant background tone. Sparse horizon traced in graphite on warm grey.",
        },
    ],
    product_card: [
        {
            ru: "Бутылка в студии",
            en: "Studio bottle",
            v: "Glass bottle shadow study on glazed ceramic. a single hero product standing perfectly centered, crisply lit with soft shadows and a gentle reflection on the glossy floor Keep the typographic hierarchy clear.",
            style_preset_id: "photoreal_product",
            aesthetics_id: "calm",
            lighting_id: "studio",
            objects: [{"role": "product", "desc": "A pristine unlabeled teal glass bottle with a smooth uninterrupted blank glass surface, upright and front facing.", "rect": {"x": 0.18, "y": 0.1, "w": 0.64, "h": 0.5}}],
            texts: [{"role": "name", "en": "PureLine Bottle", "ru": "Бутылка PureLine", "font_preset_id": "geometric_sans", "color": "#1C302D", "rect": {"x": 0.1, "y": 0.64, "w": 0.8, "h": 0.12}, "legibility": {"outline": false, "solid_block": false}, "weight": "Bold"}, {"role": "price", "en": "$29", "ru": "2 990 ₽", "color": "#1C302D", "rect": {"x": 0.1, "y": 0.82, "w": 0.255, "h": 0.068}, "legibility": {"outline": false, "solid_block": false}, "weight": "Bold", "font_preset_id": "geometric_sans"}],
            palette: ["#EBECE4", "#1C302D", "#247E72"],
            background: "Use #EBECE4 as the dominant background tone. Glass bottle shadow study on glazed ceramic.",
        },
        {
            ru: "Сыворотка и портрет",
            en: "Serum portrait",
            v: "Beauty macro with natural pores and a satin highlight on the cheek. Serum bottle beside the face of a white Russian woman of 34 with brushed-back chestnut hair, bare shoulder and unretouched skin. Keep the typographic hierarchy clear.",
            style_preset_id: "editorial",
            aesthetics_id: "luxe",
            lighting_id: "studio",
            objects: [{"role": "product", "desc": "Serum bottle beside the face of a white Russian woman of 34 with brushed-back chestnut hair, bare shoulder and unretouched skin.", "rect": {"x": 0.18, "y": 0.1, "w": 0.64, "h": 0.5}}],
            texts: [{"role": "name", "en": "Radiance Serum", "ru": "Сыворотка «Сияние»", "font_preset_id": "vintage_serif", "color": "#382539", "rect": {"x": 0.1, "y": 0.64, "w": 0.8, "h": 0.12}, "legibility": {"outline": false, "solid_block": false}, "weight": "Bold"}, {"role": "price", "en": "$48", "ru": "4 800 ₽", "color": "#382539", "rect": {"x": 0.645, "y": 0.82, "w": 0.255, "h": 0.068}, "legibility": {"outline": false, "solid_block": false}, "weight": "Bold", "font_preset_id": "geometric_sans"}],
            palette: ["#F1E8EA", "#382539", "#AA3867"],
            background: "Use #F1E8EA as the dominant background tone. Beauty macro with natural pores and a satin highlight on the cheek.",
        },
        {
            ru: "Аудиотехника",
            en: "Personal audio",
            v: "Technical exploded-view arrangement with one precise reflection. a sleek wireless earbuds case floating mid-air, brushed metal finish glinting with a cyan rim light and a soft reflection beneath Keep the typographic hierarchy clear.",
            style_preset_id: "futuristic_tech",
            aesthetics_id: "tech",
            lighting_id: "neon",
            objects: [{"role": "product", "desc": "a sleek wireless earbuds case floating mid-air, brushed metal finish glinting with a cyan rim light and a soft reflection beneath", "rect": {"x": 0.2024, "y": 0.1, "w": 0.5952, "h": 0.5}}],
            texts: [{"role": "name", "en": "AeroBuds Pro", "ru": "Наушники AeroBuds Pro", "font_preset_id": "mono_techno", "color": "#182C41", "rect": {"x": 0.128, "y": 0.64, "w": 0.744, "h": 0.12}, "legibility": {"outline": false, "solid_block": false}, "weight": "Bold"}, {"role": "price", "en": "$129", "ru": "12 900 ₽", "color": "#182C41", "rect": {"x": 0.1, "y": 0.82, "w": 0.3, "h": 0.068}, "legibility": {"outline": false, "solid_block": false}, "weight": "Bold", "font_preset_id": "geometric_sans"}],
            palette: ["#DEE8EE", "#182C41", "#3468AD"],
            background: "Use #DEE8EE as the dominant background tone. Technical exploded-view arrangement with one precise reflection.",
        },
        {
            ru: "Бургер в разрезе",
            en: "Burger cross-section",
            v: "Side-lit food cross-section above a single uninterrupted golden yellow background. a juicy gourmet burger with melting cheese and crisp greens, steam rising, fresh ingredients glistening around it Keep the typographic hierarchy clear.",
            style_preset_id: "gourmet_food",
            aesthetics_id: "cozy",
            lighting_id: "golden",
            objects: [{"role": "product", "desc": "a juicy gourmet burger with melting cheese and crisp greens, steam rising, fresh ingredients glistening around it", "rect": {"x": 0.18, "y": 0.1, "w": 0.64, "h": 0.5}}],
            texts: [{"role": "name", "en": "Classic Smash Burger", "ru": "Бургер «Классика»", "font_preset_id": "grotesque_black", "color": "#28201D", "rect": {"x": 0.1, "y": 0.64, "w": 0.8, "h": 0.12}, "legibility": {"outline": false, "solid_block": false}, "weight": "Bold"}, {"role": "price", "en": "$9.90", "ru": "490 ₽", "color": "#28201D", "rect": {"x": 0.1, "y": 0.82, "w": 0.17, "h": 0.068}, "legibility": {"outline": false, "solid_block": false}, "weight": "Bold", "font_preset_id": "geometric_sans"}],
            palette: ["#F3C54F", "#28201D", "#95391F"],
            background: "Use #F3C54F as the dominant background tone. Side-lit food cross-section above a single uninterrupted golden yellow background.",
        },
        {
            ru: "Шерстяное пальто",
            en: "Wool lookbook",
            v: "Lookbook portrait beside a tactile swatch of wool. A white Russian woman of 35 with a short ash-blonde bob wearing a heavy wool coat, one hand lifting its lapel. Keep the typographic hierarchy clear.",
            style_preset_id: "editorial",
            aesthetics_id: "luxe",
            lighting_id: "studio",
            objects: [{"role": "product", "desc": "A white Russian woman of 35 with a short ash-blonde bob wearing a heavy wool coat, one hand lifting its lapel.", "rect": {"x": 0.18, "y": 0.1, "w": 0.64, "h": 0.5}}],
            texts: [{"role": "name", "en": "Tailored Wool Coat", "ru": "Шерстяное пальто", "font_preset_id": "vintage_serif", "color": "#203328", "rect": {"x": 0.1, "y": 0.64, "w": 0.8, "h": 0.12}, "legibility": {"outline": false, "solid_block": false}, "weight": "Bold"}, {"role": "price", "en": "$189", "ru": "18 900 ₽", "color": "#203328", "rect": {"x": 0.6, "y": 0.82, "w": 0.3, "h": 0.068}, "legibility": {"outline": false, "solid_block": false}, "weight": "Bold", "font_preset_id": "geometric_sans"}],
            palette: ["#D4DDD3", "#203328", "#936139"],
            background: "Use #D4DDD3 as the dominant background tone. Lookbook portrait beside a tactile swatch of wool.",
        },
        {
            ru: "Ботанический бальзам",
            en: "Botanical balm",
            v: "Botanical balm arranged with its raw ingredient. a natural skincare jar in frosted amber glass resting on smooth river stones, surrounded by fresh green leaves Keep the typographic hierarchy clear.",
            style_preset_id: "botanical_watercolor",
            aesthetics_id: "organic",
            lighting_id: "daylight",
            objects: [{"role": "product", "desc": "a natural skincare jar in frosted amber glass resting on smooth river stones, surrounded by fresh green leaves", "rect": {"x": 0.2024, "y": 0.1, "w": 0.5952, "h": 0.5}}],
            texts: [{"role": "name", "en": "Pure Botanic Balm", "ru": "Натуральный бальзам", "font_preset_id": "formal_script", "color": "#242B28", "rect": {"x": 0.128, "y": 0.64, "w": 0.744, "h": 0.12}, "legibility": {"outline": false, "solid_block": false}, "weight": "Bold"}, {"role": "price", "en": "$24", "ru": "2 400 ₽", "color": "#242B28", "rect": {"x": 0.1, "y": 0.82, "w": 0.255, "h": 0.068}, "legibility": {"outline": false, "solid_block": false}, "weight": "Bold", "font_preset_id": "geometric_sans"}],
            palette: ["#EFE4D3", "#242B28", "#287160"],
            background: "Use #EFE4D3 as the dominant background tone. Botanical balm arranged with its raw ingredient.",
        },
        {
            ru: "Парфюм за стеклом",
            en: "Fragrance in glass",
            v: "Fragrance photographed through a smoked-glass prism. a faceted crystal perfume flacon with a polished gold cap, catching a sharp dramatic highlight against the dark luxurious backdrop Keep the typographic hierarchy clear.",
            style_preset_id: "premium_luxury",
            aesthetics_id: "luxe",
            lighting_id: "spotlight",
            objects: [{"role": "product", "desc": "A faceted crystal perfume flacon with a polished gold cap and a sharp highlight along the glass facets.", "rect": {"x": 0.18, "y": 0.1, "w": 0.64, "h": 0.5}}],
            texts: [{"role": "name", "en": "Noir Élégance", "ru": "Noir Élégance", "font_preset_id": "didone_luxury", "color": "#F6EBDB", "rect": {"x": 0.1, "y": 0.64, "w": 0.8, "h": 0.12}, "legibility": {"outline": false, "solid_block": false}, "weight": "Bold"}, {"role": "price", "en": "$240", "ru": "24 000 ₽", "color": "#F6EBDB", "rect": {"x": 0.1, "y": 0.82, "w": 0.3, "h": 0.068}, "legibility": {"outline": false, "solid_block": false}, "weight": "Bold", "font_preset_id": "geometric_sans"}],
            palette: ["#332B29", "#F6EBDB", "#B98762"],
            background: "Use #332B29 as the dominant background tone. Fragrance photographed through a smoked-glass prism.",
        },
        {
            ru: "Витрина распродажи",
            en: "Sale display",
            v: "Retail markdown on a folded two-tone paper plinth. a popular sneaker shown at a punchy dynamic angle with a bold red discount starburst badge bursting beside it Keep the typographic hierarchy clear.",
            style_preset_id: "bold_commercial",
            aesthetics_id: "bold",
            lighting_id: "studio",
            objects: [{"role": "product", "desc": "A sneaker in an energetic three-quarter view, with a clear outline, textured upper and defined outsole.", "rect": {"x": 0.18, "y": 0.1, "w": 0.64, "h": 0.5}}],
            texts: [{"role": "name", "en": "Mega Sale!", "ru": "Мега Распродажа!", "font_preset_id": "grotesque_black", "color": "#223153", "rect": {"x": 0.1, "y": 0.64, "w": 0.8, "h": 0.12}, "legibility": {"outline": false, "solid_block": false}, "weight": "Bold"}, {"role": "price", "en": "$49 -50%", "ru": "4 900 ₽ −50%", "color": "#223153", "rect": {"x": 0.4, "y": 0.82, "w": 0.5, "h": 0.08}, "legibility": {"outline": false, "solid_block": false}, "weight": "Regular"}],
            palette: ["#EFE9D6", "#223153", "#D04537"],
            background: "Use #EFE9D6 as the dominant background tone. Retail markdown on a folded two-tone paper plinth.",
        },
        {
            ru: "Цитрусовый фреш",
            en: "Citrus press",
            v: "A restrained juice bar price card. One glass of fresh orange juice and a single small price aligned under its name.",
            style_preset_id: "gourmet_food",
            aesthetics_id: "bold",
            lighting_id: "studio",
            objects: [{"role": "product", "desc": "a chilled glass bottle of citrus soda covered in beaded condensation, a dynamic splash of juice frozen mid-air around it", "rect": {"x": 0.2024, "y": 0.1, "w": 0.5952, "h": 0.5}}],
            texts: [{"role": "name", "en": "Fresh orange juice", "ru": "Апельсиновый фреш", "font_preset_id": "humanist_sans", "color": "#F4EEE2", "rect": {"x": 0.128, "y": 0.64, "w": 0.744, "h": 0.12}, "legibility": {"outline": false, "solid_block": false}, "weight": "Bold"}, {"role": "price", "en": "$3.50", "ru": "180 ₽", "color": "#F4EEE2", "rect": {"x": 0.1, "y": 0.82, "w": 0.17, "h": 0.068}, "legibility": {"outline": false, "solid_block": false}, "weight": "Bold", "font_preset_id": "geometric_sans"}],
            palette: ["#183A62", "#F4EEE2", "#FFB63F"],
            background: "Seamless midnight blue with soft indirect reflections.",
        },
        {
            ru: "Свечная мастерская",
            en: "Chandler’s workshop",
            v: "Candle wick and wax edge photographed in warm raking light. a hand-poured soy candle in a textured ceramic vessel with a tied twine label, wax surface softly catching the warm light Keep the typographic hierarchy clear.",
            style_preset_id: "handcrafted_artistic",
            aesthetics_id: "cozy",
            lighting_id: "golden",
            objects: [{"role": "product", "desc": "a hand-poured soy candle in a textured ceramic vessel with a tied twine label, wax surface softly catching the warm light", "rect": {"x": 0.18, "y": 0.1, "w": 0.64, "h": 0.5}}],
            texts: [{"role": "name", "en": "Handmade Candle", "ru": "Свеча ручной работы", "font_preset_id": "brush_marker", "color": "#37221D", "rect": {"x": 0.1, "y": 0.64, "w": 0.8, "h": 0.12}, "legibility": {"outline": false, "solid_block": false}, "weight": "Bold"}, {"role": "price", "en": "$18", "ru": "1 800 ₽", "color": "#37221D", "rect": {"x": 0.1, "y": 0.82, "w": 0.255, "h": 0.068}, "legibility": {"outline": false, "solid_block": false}, "weight": "Bold", "font_preset_id": "geometric_sans"}],
            palette: ["#E9DDD0", "#37221D", "#9D422C"],
            background: "Use #E9DDD0 as the dominant background tone. Candle wick and wax edge photographed in warm raking light.",
        },
    ],
    packaging_label: [
        {
            ru: "Резервная серия",
            en: "Reserve edition",
            v: "Fine engraved border and disciplined reserve-label hierarchy. An elegant frosted-glass bottle with a deep matte-black label, embossed gold foil border and a slim brushed-metal cap, standing in pristine focus Keep the typographic hierarchy clear.",
            style_preset_id: "premium_luxury",
            aesthetics_id: "luxe",
            lighting_id: "spotlight",
            objects: [{"role": "product", "desc": "An elegant frosted-glass bottle with a deep matte-black label, embossed gold foil border and a slim brushed-metal cap, standing in pristine focus", "rect": {"x": 0.2, "y": 0.24, "w": 0.6, "h": 0.5}}],
            texts: [{"role": "brand", "en": "AURELIA", "ru": "АВРЕЛИЯ", "font_preset_id": "didone_luxury", "color": "#F6EBDB", "rect": {"x": 0.15, "y": 0.08, "w": 0.7, "h": 0.12}, "legibility": {"outline": false, "solid_block": false}, "weight": "Bold"}, {"role": "product_name", "en": "Signature Reserve", "ru": "Особый резерв", "color": "#F6EBDB", "rect": {"x": 0.12, "y": 0.79, "w": 0.76, "h": 0.08}, "legibility": {"outline": false, "solid_block": false}, "weight": "Regular"}, {"role": "detail", "en": "Limited Edition · 500 ml", "ru": "Лимитированная серия · 500 мл", "color": "#F6EBDB", "rect": {"x": 0.2, "y": 0.89, "w": 0.6, "h": 0.07}, "legibility": {"outline": false, "solid_block": false}, "weight": "Regular"}],
            palette: ["#332B29", "#F6EBDB", "#B98762"],
            background: "Use #332B29 as the dominant background tone. Fine engraved border and disciplined reserve-label hierarchy.",
        },
        {
            ru: "Травы на крафте",
            en: "Herbs on kraft",
            v: "Botanical field engraving on natural kraft. A rustic brown kraft pouch with a kraft-paper label, hand-inked botanical line drawings of herbs and a natural twine tie Keep the typographic hierarchy clear.",
            style_preset_id: "handcrafted_artistic",
            aesthetics_id: "organic",
            lighting_id: "daylight",
            objects: [{"role": "product", "desc": "A rustic brown kraft pouch with a kraft-paper label, hand-inked botanical line drawings of herbs and a natural twine tie", "rect": {"x": 0.2, "y": 0.24, "w": 0.6, "h": 0.5}}],
            texts: [{"role": "brand", "en": "Greenroot", "ru": "Зелёный корень", "font_preset_id": "brush_marker", "color": "#203328", "rect": {"x": 0.15, "y": 0.08, "w": 0.7, "h": 0.12}, "legibility": {"outline": false, "solid_block": false}, "weight": "Bold"}, {"role": "product_name", "en": "Wild Herb Blend", "ru": "Дикие травы", "color": "#203328", "rect": {"x": 0.12, "y": 0.79, "w": 0.76, "h": 0.08}, "legibility": {"outline": false, "solid_block": false}, "weight": "Regular"}, {"role": "detail", "en": "100% Natural · Handmade", "ru": "100% натурально · ручная работа", "color": "#203328", "rect": {"x": 0.2, "y": 0.89, "w": 0.6, "h": 0.07}, "legibility": {"outline": false, "solid_block": false}, "weight": "Regular"}],
            palette: ["#D4DDD3", "#203328", "#936139"],
            background: "Use #D4DDD3 as the dominant background tone. Botanical field engraving on natural kraft.",
        },
        {
            ru: "Косметическая линия",
            en: "Skincare line",
            v: "Cosmetic label with milky lacquer and narrow serif. A pearlescent ivory cosmetic jar with a polished rose-gold lid and a glossy cream label in soft serif type, catching gentle highlights Keep the typographic hierarchy clear.",
            style_preset_id: "premium_luxury",
            aesthetics_id: "luxe",
            lighting_id: "studio",
            objects: [{"role": "product", "desc": "A pearlescent ivory cosmetic jar with a polished rose-gold lid and a glossy cream label in soft serif type, catching gentle highlights", "rect": {"x": 0.2, "y": 0.24, "w": 0.6, "h": 0.5}}],
            texts: [{"role": "brand", "en": "Lumière", "ru": "Люмьер", "font_preset_id": "didone_luxury", "color": "#382539", "rect": {"x": 0.15, "y": 0.08, "w": 0.7, "h": 0.12}, "legibility": {"outline": false, "solid_block": false}, "weight": "Bold"}, {"role": "product_name", "en": "Radiance Cream", "ru": "Крем сияния", "color": "#382539", "rect": {"x": 0.12, "y": 0.79, "w": 0.76, "h": 0.08}, "legibility": {"outline": false, "solid_block": false}, "weight": "Regular"}, {"role": "detail", "en": "Day & Night · 50 ml", "ru": "День и ночь · 50 мл", "color": "#382539", "rect": {"x": 0.2, "y": 0.89, "w": 0.6, "h": 0.07}, "legibility": {"outline": false, "solid_block": false}, "weight": "Regular"}],
            palette: ["#F1E8EA", "#382539", "#AA3867"],
            background: "Use #F1E8EA as the dominant background tone. Cosmetic label with milky lacquer and narrow serif.",
        },
        {
            ru: "Марка пивоварни",
            en: "Brewery label",
            v: "Two-ink hop illustration in a compact brewery lockup. An amber glass beer bottle with a bold illustrated label featuring a roaring stag emblem, ornate vintage lettering and crackled retro texture, condensation beading on the glass Keep the typographic hierarchy clear.",
            style_preset_id: "retro_vintage",
            aesthetics_id: "retro",
            lighting_id: "lowkey",
            objects: [{"role": "product", "desc": "An amber glass beer bottle with a bold illustrated label featuring a roaring stag emblem, ornate vintage lettering and crackled retro texture, condensation beading on the glass", "rect": {"x": 0.2, "y": 0.24, "w": 0.6, "h": 0.5}}],
            texts: [{"role": "brand", "en": "Iron Stag", "ru": "Железный олень", "font_preset_id": "retro_70s_round", "color": "#E9F1DF", "rect": {"x": 0.15, "y": 0.08, "w": 0.7, "h": 0.12}, "legibility": {"outline": false, "solid_block": false}, "weight": "Bold"}, {"role": "product_name", "en": "Hazy IPA", "ru": "Мутный IPA", "color": "#E9F1DF", "rect": {"x": 0.12, "y": 0.79, "w": 0.76, "h": 0.08}, "legibility": {"outline": false, "solid_block": false}, "weight": "Regular"}, {"role": "detail", "en": "Brewed Small · 6.5% ABV", "ru": "Малая партия · 6,5%", "color": "#E9F1DF", "rect": {"x": 0.2, "y": 0.89, "w": 0.6, "h": 0.07}, "legibility": {"outline": false, "solid_block": false}, "weight": "Regular"}],
            palette: ["#102E32", "#E9F1DF", "#B9D447"],
            background: "Use #102E32 as the dominant background tone. Two-ink hop illustration in a compact brewery lockup.",
        },
        {
            ru: "Кофейный лот",
            en: "Coffee lot",
            v: "Roaster's lot ticket with a punched corner and monospaced details. A matte dark-brown coffee bag with a kraft label, a richly illustrated mountain-and-bean emblem, a sealed valve and confident hand-lettered type Keep the typographic hierarchy clear.",
            style_preset_id: "handcrafted_artistic",
            aesthetics_id: "cozy",
            lighting_id: "golden",
            objects: [{"role": "product", "desc": "A matte dark-brown coffee bag with a kraft label, a richly illustrated mountain-and-bean emblem, a sealed valve and confident hand-lettered type", "rect": {"x": 0.2, "y": 0.24, "w": 0.6, "h": 0.5}}],
            texts: [{"role": "brand", "en": "Ember Roasters", "ru": "Угольная обжарка", "font_preset_id": "brush_marker", "color": "#37221D", "rect": {"x": 0.15, "y": 0.08, "w": 0.7, "h": 0.12}, "legibility": {"outline": false, "solid_block": false}, "weight": "Bold"}, {"role": "product_name", "en": "Dark Roast", "ru": "Тёмная обжарка", "color": "#37221D", "rect": {"x": 0.12, "y": 0.79, "w": 0.76, "h": 0.08}, "legibility": {"outline": false, "solid_block": false}, "weight": "Regular"}, {"role": "detail", "en": "Whole Bean · 250 g", "ru": "Зерно · 250 г", "color": "#37221D", "rect": {"x": 0.2, "y": 0.89, "w": 0.6, "h": 0.07}, "legibility": {"outline": false, "solid_block": false}, "weight": "Regular"}],
            palette: ["#E9DDD0", "#37221D", "#9D422C"],
            background: "Use #E9DDD0 as the dominant background tone. Roaster's lot ticket with a punched corner and monospaced details.",
        },
        {
            ru: "Острые снеки",
            en: "Spiced snacks",
            v: "Bold snack wrapper with hand-cut pepper shapes. A glossy bright-orange snack bag bursting with color, featuring a cheeky grinning chili mascot, bold rounded type and a tempting pile of crisps spilling from the open top Keep the typographic hierarchy clear.",
            style_preset_id: "playful_fun",
            aesthetics_id: "playful",
            lighting_id: "daylight",
            objects: [{"role": "product", "desc": "A glossy bright-orange snack bag bursting with color, featuring a cheeky grinning chili mascot, bold rounded type and a tempting pile of crisps spilling from the open top", "rect": {"x": 0.2, "y": 0.24, "w": 0.6, "h": 0.5}}],
            texts: [{"role": "brand", "en": "Crunch Buddies", "ru": "Хрустики", "font_preset_id": "rounded_friendly", "color": "#28201D", "rect": {"x": 0.15, "y": 0.08, "w": 0.7, "h": 0.12}, "legibility": {"outline": false, "solid_block": false}, "weight": "Bold"}, {"role": "product_name", "en": "Spicy Crisps", "ru": "Острые чипсы", "color": "#28201D", "rect": {"x": 0.12, "y": 0.79, "w": 0.76, "h": 0.08}, "legibility": {"outline": false, "solid_block": false}, "weight": "Regular"}, {"role": "detail", "en": "Extra Crunchy · 120 g", "ru": "Супер-хруст · 120 г", "color": "#28201D", "rect": {"x": 0.2, "y": 0.89, "w": 0.6, "h": 0.07}, "legibility": {"outline": false, "solid_block": false}, "weight": "Regular"}],
            palette: ["#F3C54F", "#28201D", "#95391F"],
            background: "Use #F3C54F as the dominant background tone. Bold snack wrapper with hand-cut pepper shapes.",
        },
        {
            ru: "Номерной аромат",
            en: "Numbered fragrance",
            v: "Perfume label with blind embossing and a hairline frame. A slim rectangular clear-glass perfume flacon holding pale-amber liquid, a thin silver collar and a minimal frosted label, standing solitary in soft light Keep the typographic hierarchy clear.",
            style_preset_id: "modern_clean",
            aesthetics_id: "calm",
            lighting_id: "highkey",
            objects: [{"role": "product", "desc": "A slim rectangular clear-glass perfume flacon holding pale-amber liquid, a thin silver collar and a minimal frosted label, standing solitary in soft light", "rect": {"x": 0.2, "y": 0.24, "w": 0.6, "h": 0.5}}],
            texts: [{"role": "brand", "en": "NOIR", "ru": "НУАР", "font_preset_id": "geometric_sans", "color": "#EDF0E9", "rect": {"x": 0.15, "y": 0.08, "w": 0.7, "h": 0.12}, "legibility": {"outline": false, "solid_block": false}, "weight": "Bold"}, {"role": "product_name", "en": "Eau de Parfum", "ru": "Парфюмерная вода", "color": "#EDF0E9", "rect": {"x": 0.12, "y": 0.79, "w": 0.76, "h": 0.08}, "legibility": {"outline": false, "solid_block": false}, "weight": "Regular"}, {"role": "detail", "en": "No. 7 · 75 ml", "ru": "№ 7 · 75 мл", "color": "#EDF0E9", "rect": {"x": 0.2, "y": 0.89, "w": 0.6, "h": 0.07}, "legibility": {"outline": false, "solid_block": false}, "weight": "Regular"}],
            palette: ["#171918", "#EDF0E9", "#95C7BB"],
            background: "Use #171918 as the dominant background tone. Perfume label with blind embossing and a hairline frame.",
        },
        {
            ru: "Аптечная серия",
            en: "Pharmacy series",
            v: "Clinical white stock and a precise dosage grid. A clean white pharmaceutical bottle with a glossy white-and-blue label, a precise dosage panel and a tamper-evident cap, lit evenly with sterile clarity Keep the typographic hierarchy clear.",
            style_preset_id: "modern_clean",
            aesthetics_id: "corporate",
            lighting_id: "product",
            objects: [{"role": "product", "desc": "A clean white pharmaceutical bottle with a glossy white-and-blue label, a precise dosage panel and a tamper-evident cap, lit evenly with sterile clarity", "rect": {"x": 0.2, "y": 0.24, "w": 0.6, "h": 0.5}}],
            texts: [{"role": "brand", "en": "MediCare", "ru": "МедиКэр", "font_preset_id": "geometric_sans", "color": "#1C302D", "rect": {"x": 0.15, "y": 0.08, "w": 0.7, "h": 0.12}, "legibility": {"outline": false, "solid_block": false}, "weight": "Bold"}, {"role": "product_name", "en": "Vitamin D3", "ru": "Витамин D3", "color": "#1C302D", "rect": {"x": 0.12, "y": 0.79, "w": 0.76, "h": 0.08}, "legibility": {"outline": false, "solid_block": false}, "weight": "Regular"}, {"role": "detail", "en": "60 Tablets · 2000 IU", "ru": "60 таблеток · 2000 МЕ", "color": "#1C302D", "rect": {"x": 0.2, "y": 0.89, "w": 0.6, "h": 0.07}, "legibility": {"outline": false, "solid_block": false}, "weight": "Regular"}],
            palette: ["#EBECE4", "#1C302D", "#247E72"],
            background: "Use #EBECE4 as the dominant background tone. Clinical white stock and a precise dosage grid.",
        },
        {
            ru: "Архивная аптека",
            en: "Apothecary archive",
            v: "Herbarium etching and a narrow archival label. An amber apothecary bottle with a cork stopper and an aged cream label framed by ornate Victorian borders, classic serif lettering and a faded engraved emblem Keep the typographic hierarchy clear.",
            style_preset_id: "retro_vintage",
            aesthetics_id: "retro",
            lighting_id: "lowkey",
            objects: [{"role": "product", "desc": "An amber apothecary bottle with a cork stopper and an aged cream label framed by ornate Victorian borders, classic serif lettering and a faded engraved emblem", "rect": {"x": 0.2, "y": 0.24, "w": 0.6, "h": 0.5}}],
            texts: [{"role": "brand", "en": "Apothecary No. 1", "ru": "Аптека №1", "font_preset_id": "retro_70s_round", "color": "#242B28", "rect": {"x": 0.15, "y": 0.08, "w": 0.7, "h": 0.12}, "legibility": {"outline": false, "solid_block": false}, "weight": "Bold"}, {"role": "product_name", "en": "Herbal Tincture", "ru": "Травяная настойка", "color": "#242B28", "rect": {"x": 0.12, "y": 0.79, "w": 0.76, "h": 0.08}, "legibility": {"outline": false, "solid_block": false}, "weight": "Regular"}, {"role": "detail", "en": "Est. 1898 · 100 ml", "ru": "Основано в 1898 · 100 мл", "color": "#242B28", "rect": {"x": 0.2, "y": 0.89, "w": 0.6, "h": 0.07}, "legibility": {"outline": false, "solid_block": false}, "weight": "Regular"}],
            palette: ["#EFE4D3", "#242B28", "#287160"],
            background: "Use #EFE4D3 as the dominant background tone. Herbarium etching and a narrow archival label.",
        },
        {
            ru: "Спортивное питание",
            en: "Sports nutrition",
            v: "Vertical athletic wordmark on matte ripstop texture. A muscular matte-black protein tub with aggressive electric-lime accents, sharp angular graphics, bold stenciled type and a chrome screw lid, lit with high contrast Keep the typographic hierarchy clear.",
            style_preset_id: "bold_commercial",
            aesthetics_id: "bold",
            lighting_id: "dramatic",
            objects: [{"role": "product", "desc": "A muscular matte-black protein tub with aggressive electric-lime accents, sharp angular graphics, bold stenciled type and a chrome screw lid, lit with high contrast", "rect": {"x": 0.2, "y": 0.24, "w": 0.6, "h": 0.5}}],
            texts: [{"role": "brand", "en": "TITAN FUEL", "ru": "ТИТАН ФЬЮЛ", "font_preset_id": "grotesque_black", "color": "#F4EEE2", "rect": {"x": 0.15, "y": 0.08, "w": 0.7, "h": 0.12}, "legibility": {"outline": false, "solid_block": false}, "weight": "Bold"}, {"role": "product_name", "en": "Whey Protein", "ru": "Сывороточный протеин", "color": "#F4EEE2", "rect": {"x": 0.12, "y": 0.79, "w": 0.76, "h": 0.08}, "legibility": {"outline": false, "solid_block": false}, "weight": "Regular"}, {"role": "detail", "en": "30g Protein · 2 kg", "ru": "30 г белка · 2 кг", "color": "#F4EEE2", "rect": {"x": 0.2, "y": 0.89, "w": 0.6, "h": 0.07}, "legibility": {"outline": false, "solid_block": false}, "weight": "Regular"}],
            palette: ["#183A62", "#F4EEE2", "#FFB63F"],
            background: "Use #183A62 as the dominant background tone. Vertical athletic wordmark on matte ripstop texture.",
        },
    ],
    merch_print: [
        {
            ru: "Мастерская печати",
            en: "Print studio",
            v: "Oversized typographic lockup with one hand-painted underline. A bold vector lightning bolt smashing through a cracked circular emblem, rendered in crisp monochrome with one electric-yellow accent and thick confident outlines. Keep the typographic hierarchy clear.",
            style_preset_id: "streetwear_vector",
            aesthetics_id: "bold",
            lighting_id: "dramatic",
            objects: [{"role": "illustration", "desc": "A bold vector lightning bolt smashing through a cracked circular emblem, rendered in crisp monochrome with one electric-yellow accent and thick confident outlines.", "rect": {"x": 0.25, "y": 0.46, "w": 0.5, "h": 0.34}}],
            texts: [{"role": "slogan", "en": "Own hand", "ru": "Свой почерк", "font_preset_id": "graffiti_urban", "color": "#223153", "rect": {"x": 0.08, "y": 0.14, "w": 0.84, "h": 0.3}, "legibility": {"outline": false, "solid_block": false}, "weight": "Bold"}, {"role": "accent", "en": "Print studio", "ru": "Студия печати", "color": "#223153", "rect": {"x": 0.3, "y": 0.84, "w": 0.4, "h": 0.08}, "legibility": {"outline": false, "solid_block": false}, "weight": "Regular"}],
            palette: ["#EFE9D6", "#223153", "#D04537"],
            background: "Use #EFE9D6 as the dominant background tone. Oversized typographic lockup with one hand-painted underline.",
        },
        {
            ru: "Клубный маскот",
            en: "Club mascot",
            v: "Athletic mascot in solid cut shapes for screen printing. A snarling bulldog mascot with bared teeth and a spiked collar, drawn as sharp vector shapes in stark black-and-white with a single blood-red accent. Keep the typographic hierarchy clear.",
            style_preset_id: "streetwear_vector",
            aesthetics_id: "edgy",
            lighting_id: "lowkey",
            objects: [{"role": "illustration", "desc": "A snarling bulldog mascot with bared teeth and a spiked collar, drawn as sharp vector shapes in stark black-and-white with a single blood-red accent.", "rect": {"x": 0.25, "y": 0.46, "w": 0.5, "h": 0.34}}],
            texts: [{"role": "slogan", "en": "Wild squad", "ru": "Дикий состав", "font_preset_id": "graffiti_urban", "color": "#28201D", "rect": {"x": 0.08, "y": 0.14, "w": 0.84, "h": 0.3}, "legibility": {"outline": false, "solid_block": false}, "weight": "Bold"}, {"role": "accent", "en": "Club edition", "ru": "Клубный тираж", "color": "#28201D", "rect": {"x": 0.3, "y": 0.84, "w": 0.4, "h": 0.08}, "legibility": {"outline": false, "solid_block": false}, "weight": "Regular"}],
            palette: ["#F3C54F", "#28201D", "#95391F"],
            background: "Use #F3C54F as the dominant background tone. Athletic mascot in solid cut shapes for screen printing.",
        },
        {
            ru: "Кино и поп-арт",
            en: "Pop-art cinema",
            v: "Fashion portrait in coarse halftone and two overprinted inks. A white Russian adult woman of 30 with a blonde beehive, cat-eye sunglasses and an amused sideways glance in graphic halftone. Keep the typographic hierarchy clear.",
            style_preset_id: "playful_fun",
            aesthetics_id: "playful",
            lighting_id: "studio",
            objects: [{"role": "illustration", "desc": "A white Russian adult woman of 30 with a blonde beehive, cat-eye sunglasses and an amused sideways glance in graphic halftone.", "rect": {"x": 0.25, "y": 0.46, "w": 0.5, "h": 0.34}}],
            texts: [{"role": "slogan", "en": "Close up", "ru": "Крупный план", "font_preset_id": "rounded_friendly", "color": "#382539", "rect": {"x": 0.08, "y": 0.14, "w": 0.84, "h": 0.3}, "legibility": {"outline": false, "solid_block": false}, "weight": "Bold"}, {"role": "accent", "en": "Film society", "ru": "Клуб кино", "color": "#382539", "rect": {"x": 0.3, "y": 0.84, "w": 0.4, "h": 0.08}, "legibility": {"outline": false, "solid_block": false}, "weight": "Regular"}],
            palette: ["#F1E8EA", "#382539", "#AA3867"],
            background: "Use #F1E8EA as the dominant background tone. Fashion portrait in coarse halftone and two overprinted inks.",
        },
        {
            ru: "Вечерний скейт",
            en: "Night skate",
            v: "Skate-deck graphic built from torn photocopies. A worn skateboard deck snapped in half mid-air with sparks flying, drawn in raw monochrome vector with a single neon-green accent and distressed grunge edges. Keep the typographic hierarchy clear.",
            style_preset_id: "streetwear_vector",
            aesthetics_id: "edgy",
            lighting_id: "dramatic",
            objects: [{"role": "illustration", "desc": "A worn skateboard deck snapped in half mid-air with sparks flying, drawn in raw monochrome vector with a single neon-green accent and distressed grunge edges.", "rect": {"x": 0.25, "y": 0.46, "w": 0.5, "h": 0.34}}],
            texts: [{"role": "slogan", "en": "Asphalt", "ru": "Асфальт", "font_preset_id": "graffiti_urban", "color": "#F1E5FE", "rect": {"x": 0.08, "y": 0.14, "w": 0.84, "h": 0.3}, "legibility": {"outline": false, "solid_block": false}, "weight": "Bold"}, {"role": "accent", "en": "Night session", "ru": "Вечерний заезд", "color": "#F1E5FE", "rect": {"x": 0.3, "y": 0.84, "w": 0.4, "h": 0.08}, "legibility": {"outline": false, "solid_block": false}, "weight": "Regular"}],
            palette: ["#20203E", "#F1E5FE", "#B490FF"],
            background: "Use #20203E as the dominant background tone. Skate-deck graphic built from torn photocopies.",
        },
        {
            ru: "Полевой клуб",
            en: "Field club",
            v: "Topographic contour drawing in three flat inks. A circular vintage adventure badge framing snow-capped pine-covered peaks under a setting sun, rendered in muted forest-green, burnt-orange and cream with retro line work. Keep the typographic hierarchy clear.",
            style_preset_id: "retro_vintage",
            aesthetics_id: "retro",
            lighting_id: "golden",
            objects: [{"role": "illustration", "desc": "A circular vintage adventure badge framing snow-capped pine-covered peaks under a setting sun, rendered in muted forest-green, burnt-orange and cream with retro line work.", "rect": {"x": 0.25, "y": 0.46, "w": 0.5, "h": 0.34}}],
            texts: [{"role": "slogan", "en": "Above the treeline", "ru": "Выше леса", "font_preset_id": "retro_70s_round", "color": "#203328", "rect": {"x": 0.08, "y": 0.14, "w": 0.84, "h": 0.3}, "legibility": {"outline": false, "solid_block": false}, "weight": "Bold"}, {"role": "accent", "en": "Field club", "ru": "Полевой клуб", "color": "#203328", "rect": {"x": 0.3, "y": 0.84, "w": 0.4, "h": 0.08}, "legibility": {"outline": false, "solid_block": false}, "weight": "Regular"}],
            palette: ["#D4DDD3", "#203328", "#936139"],
            background: "Use #D4DDD3 as the dominant background tone. Topographic contour drawing in three flat inks.",
        },
        {
            ru: "Кадр из манги",
            en: "Manga frame",
            v: "Manga-inspired crop with speed hatching in a single direction. An adult white Russian skater of 26 with short spiked dark hair, expressive eyes and a determined grin, drawn in energetic manga hatching. Keep the typographic hierarchy clear.",
            style_preset_id: "playful_fun",
            aesthetics_id: "playful",
            lighting_id: "backlit",
            objects: [{"role": "illustration", "desc": "An adult white Russian skater of 26 with short spiked dark hair, expressive eyes and a determined grin, drawn in energetic manga hatching.", "rect": {"x": 0.25, "y": 0.46, "w": 0.5, "h": 0.34}}],
            texts: [{"role": "slogan", "en": "Next frame", "ru": "Следующий кадр", "font_preset_id": "rounded_friendly", "color": "#F4EEE2", "rect": {"x": 0.08, "y": 0.14, "w": 0.84, "h": 0.3}, "legibility": {"outline": false, "solid_block": false}, "weight": "Bold"}, {"role": "accent", "en": "Drawn in ink", "ru": "Рисовано тушью", "color": "#F4EEE2", "rect": {"x": 0.3, "y": 0.84, "w": 0.4, "h": 0.08}, "legibility": {"outline": false, "solid_block": false}, "weight": "Regular"}],
            palette: ["#183A62", "#F4EEE2", "#FFB63F"],
            background: "Use #183A62 as the dominant background tone. Manga-inspired crop with speed hatching in a single direction.",
        },
        {
            ru: "Ночная гравюра",
            en: "Night engraving",
            v: "Blackletter-inspired mark with a single carved rose. An ornate horned skull crowned with thorny roses and intertwined serpents, drawn in intricate fine black line work with cold silver highlights and deep crimson shadows. Keep the typographic hierarchy clear.",
            style_preset_id: "handcrafted_artistic",
            aesthetics_id: "cinematic",
            lighting_id: "lowkey",
            objects: [{"role": "illustration", "desc": "An ornate horned skull crowned with thorny roses and intertwined serpents, drawn in intricate fine black line work with cold silver highlights and deep crimson shadows.", "rect": {"x": 0.25, "y": 0.46, "w": 0.5, "h": 0.34}}],
            texts: [{"role": "slogan", "en": "Thorns", "ru": "Шипы", "font_preset_id": "brush_marker", "color": "#FFE0BA", "rect": {"x": 0.08, "y": 0.14, "w": 0.84, "h": 0.3}, "legibility": {"outline": false, "solid_block": false}, "weight": "Bold"}, {"role": "accent", "en": "Midnight press", "ru": "Ночная печать", "color": "#FFE0BA", "rect": {"x": 0.3, "y": 0.84, "w": 0.4, "h": 0.08}, "legibility": {"outline": false, "solid_block": false}, "weight": "Regular"}],
            palette: ["#4C172B", "#FFE0BA", "#F2A665"],
            background: "Use #4C172B as the dominant background tone. Blackletter-inspired mark with a single carved rose.",
        },
        {
            ru: "Утренний кофе",
            en: "Morning coffee",
            v: "Deadpan coffee illustration with dry brush edges. A goofy cartoon cat slumped over a coffee mug with bloodshot tired eyes and a deadpan expression, drawn in bright friendly flat illustration with thick comedic outlines. Keep the typographic hierarchy clear.",
            style_preset_id: "playful_fun",
            aesthetics_id: "playful",
            lighting_id: "highkey",
            objects: [{"role": "illustration", "desc": "A goofy cartoon cat slumped over a coffee mug with bloodshot tired eyes and a deadpan expression, drawn in bright friendly flat illustration with thick comedic outlines.", "rect": {"x": 0.25, "y": 0.46, "w": 0.5, "h": 0.34}}],
            texts: [{"role": "slogan", "en": "Coffee first", "ru": "Сначала кофе", "font_preset_id": "rounded_friendly", "color": "#242B28", "rect": {"x": 0.08, "y": 0.14, "w": 0.84, "h": 0.3}, "legibility": {"outline": false, "solid_block": false}, "weight": "Bold"}, {"role": "accent", "en": "Slow start", "ru": "Медленный старт", "color": "#242B28", "rect": {"x": 0.3, "y": 0.84, "w": 0.4, "h": 0.08}, "legibility": {"outline": false, "solid_block": false}, "weight": "Regular"}],
            palette: ["#EFE4D3", "#242B28", "#287160"],
            background: "Use #EFE4D3 as the dominant background tone. Deadpan coffee illustration with dry brush edges.",
        },
        {
            ru: "Синтвейв на ткани",
            en: "Synthwave print",
            v: "Airbrushed sunset rings and offset geometric lettering. A retro-futuristic palm-lined horizon with a giant banded neon sun and a chrome sports car gliding along the glowing grid into the sunset haze. Keep the typographic hierarchy clear.",
            style_preset_id: "synthwave_retro",
            aesthetics_id: "retro",
            lighting_id: "neon",
            objects: [{"role": "illustration", "desc": "A chrome sports car in three-quarter view with clean retro-futuristic body lines and neon highlights.", "rect": {"x": 0.25, "y": 0.46, "w": 0.5, "h": 0.34}}],
            texts: [{"role": "slogan", "en": "Sunset shift", "ru": "Закатная смена", "font_preset_id": "liquid_chrome", "color": "#F9E6DF", "rect": {"x": 0.08, "y": 0.14, "w": 0.84, "h": 0.3}, "legibility": {"outline": false, "solid_block": false}, "weight": "Bold"}, {"role": "accent", "en": "Side B", "ru": "Сторона Б", "color": "#F9E6DF", "rect": {"x": 0.3, "y": 0.84, "w": 0.4, "h": 0.08}, "legibility": {"outline": false, "solid_block": false}, "weight": "Regular"}],
            palette: ["#291925", "#F9E6DF", "#EE809F"],
            background: "Use #291925 as the dominant background tone. Airbrushed sunset rings and offset geometric lettering.",
        },
        {
            ru: "В одну линию",
            en: "Single contour",
            v: "One uninterrupted contour with generous breathing room. A poised white Russian woman of 35 with a short wavy bob, her profile drawn in one uninterrupted charcoal line. Keep the typographic hierarchy clear.",
            style_preset_id: "modern_clean",
            aesthetics_id: "calm",
            lighting_id: "highkey",
            objects: [{"role": "illustration", "desc": "A poised white Russian woman of 35 with a short wavy bob, her profile drawn in one uninterrupted charcoal line.", "rect": {"x": 0.25, "y": 0.46, "w": 0.5, "h": 0.34}}],
            texts: [{"role": "slogan", "en": "In one line", "ru": "В одну линию", "font_preset_id": "geometric_sans", "color": "#1C302D", "rect": {"x": 0.08, "y": 0.14, "w": 0.84, "h": 0.3}, "legibility": {"outline": false, "solid_block": false}, "weight": "Bold"}, {"role": "accent", "en": "Contour series", "ru": "Контурная серия", "color": "#1C302D", "rect": {"x": 0.3, "y": 0.84, "w": 0.4, "h": 0.08}, "legibility": {"outline": false, "solid_block": false}, "weight": "Regular"}],
            palette: ["#EBECE4", "#1C302D", "#247E72"],
            background: "Use #EBECE4 as the dominant background tone. One uninterrupted contour with generous breathing room.",
        },
    ],
    material_typography: [
        {
            ru: "Ледяные буквы",
            en: "Frozen Ice",
            v: "Translucent fractures and trapped air under cold side light. The letters themselves are the material study. Keep the typographic hierarchy clear.",
            style_preset_id: "studio_3d_render",
            aesthetics_id: "cinematic",
            lighting_id: "backlit",
            objects: [],
            texts: [{"role": "hero", "en": "FROST", "ru": "ХОЛОД", "font_preset_id": "ice_crystal", "color": "#BFE6FF", "rect": {"x": 0.13, "y": 0.16, "w": 0.74, "h": 0.5}, "legibility": {"outline": false, "solid_block": false}, "weight": "Regular"}, {"role": "caption", "en": "Ice study", "ru": "Этюд во льду", "color": "#182C41", "rect": {"x": 0.22, "y": 0.83, "w": 0.56, "h": 0.07}, "legibility": {"outline": false, "solid_block": false}, "weight": "Regular", "font_preset_id": "humanist_sans"}],
            palette: ["#DEE8EE", "#182C41", "#3468AD"],
            background: "Use #DEE8EE as the dominant background tone. Translucent fractures and trapped air under cold side light.",
        },
        {
            ru: "Сочные фрукты",
            en: "Ripe Fruit",
            v: "Fruit skin pores and fresh cross-sections form letter strokes. The letters themselves are the material study. Keep the typographic hierarchy clear.",
            style_preset_id: "gourmet_food",
            aesthetics_id: "playful",
            lighting_id: "product",
            objects: [],
            texts: [{"role": "hero", "en": "JUICY", "ru": "СОЧНО", "font_preset_id": "fresh_fruit", "color": "#FF5A3C", "rect": {"x": 0.13, "y": 0.16, "w": 0.74, "h": 0.5}, "legibility": {"outline": false, "solid_block": false}, "weight": "Regular"}, {"role": "caption", "en": "Flesh and rind", "ru": "Буквы из мякоти", "color": "#33242E", "rect": {"x": 0.22, "y": 0.83, "w": 0.56, "h": 0.07}, "legibility": {"outline": false, "solid_block": false}, "weight": "Regular", "font_preset_id": "humanist_sans"}],
            palette: ["#F1B794", "#33242E", "#88425B"],
            background: "Use #F1B794 as the dominant background tone. Fruit skin pores and fresh cross-sections form letter strokes.",
        },
        {
            ru: "Расплавленное золото",
            en: "Molten Gold",
            v: "Hammered gold-foil strokes with deep occlusion. The letters themselves are the material study. Keep the typographic hierarchy clear.",
            style_preset_id: "premium_luxury",
            aesthetics_id: "luxe",
            lighting_id: "lowkey",
            objects: [],
            texts: [{"role": "hero", "en": "GOLD", "ru": "ЗОЛОТО", "font_preset_id": "molten_gold", "color": "#FFC83D", "rect": {"x": 0.13, "y": 0.16, "w": 0.74, "h": 0.5}, "legibility": {"outline": false, "solid_block": false}, "weight": "Regular"}, {"role": "caption", "en": "Hammered foil", "ru": "Чеканка по металлу", "color": "#F6EBDB", "rect": {"x": 0.22, "y": 0.83, "w": 0.56, "h": 0.07}, "legibility": {"outline": false, "solid_block": false}, "weight": "Regular", "font_preset_id": "humanist_sans"}],
            palette: ["#332B29", "#F6EBDB", "#B98762"],
            background: "Use #332B29 as the dominant background tone. Hammered gold-foil strokes with deep occlusion.",
        },
        {
            ru: "Неоновое стекло",
            en: "Neon Glass",
            v: "One centered neon word made of bent glass tubes, photographed straight on against a flat matte navy wall. Broad empty margins on both sides. One small caption below.",
            style_preset_id: "neon_signage",
            aesthetics_id: "tech",
            lighting_id: "neon",
            objects: [],
            texts: [{"role": "hero", "en": "GLOW", "ru": "СВЕЧЕНИЕ", "font_preset_id": "neon_tube", "color": "#FF3CAC", "rect": {"x": 0.12, "y": 0.29, "w": 0.76, "h": 0.21}, "legibility": {"outline": false, "solid_block": false}, "weight": "Regular"}, {"role": "caption", "en": "Tube workshop", "ru": "Мастерская трубки", "color": "#F1E5FE", "rect": {"x": 0.22, "y": 0.83, "w": 0.56, "h": 0.07}, "legibility": {"outline": false, "solid_block": false}, "weight": "Regular", "font_preset_id": "humanist_sans"}],
            palette: ["#20203E", "#F1E5FE", "#B490FF"],
            background: "A single seamless nonreflective matte wall in deep navy #20203E, softly illuminated by pink light.",
        },
        {
            ru: "Прозрачное стекло",
            en: "Clear Glass",
            v: "Optical refraction against a ruled paper ground. The letters themselves are the material study. Keep the typographic hierarchy clear.",
            style_preset_id: "modern_clean",
            aesthetics_id: "calm",
            lighting_id: "studio",
            objects: [],
            texts: [{"role": "hero", "en": "CLEAR", "ru": "ЯСНО", "font_preset_id": "clear_glass", "color": "#DCEAF5", "rect": {"x": 0.13, "y": 0.16, "w": 0.74, "h": 0.5}, "legibility": {"outline": false, "solid_block": false}, "weight": "Regular"}, {"role": "caption", "en": "Optical study", "ru": "Оптическая проба", "color": "#1C302D", "rect": {"x": 0.22, "y": 0.83, "w": 0.56, "h": 0.07}, "legibility": {"outline": false, "solid_block": false}, "weight": "Regular", "font_preset_id": "humanist_sans"}],
            palette: ["#EBECE4", "#1C302D", "#247E72"],
            background: "Use #EBECE4 as the dominant background tone. Optical refraction against a ruled paper ground.",
        },
        {
            ru: "Цветущие буквы",
            en: "Blooming Flowers",
            v: "Pressed petals arranged around clearly open counters. The letters themselves are the material study. Keep the typographic hierarchy clear.",
            style_preset_id: "botanical_watercolor",
            aesthetics_id: "dreamy",
            lighting_id: "highkey",
            objects: [],
            texts: [{"role": "hero", "en": "FLORA", "ru": "ФЛОРА", "font_preset_id": "lush_floral", "color": "#FF8FB1", "rect": {"x": 0.13, "y": 0.16, "w": 0.74, "h": 0.5}, "legibility": {"outline": false, "solid_block": false}, "weight": "Regular"}, {"role": "caption", "en": "Botanical alphabet", "ru": "Ботанический алфавит", "color": "#382539", "rect": {"x": 0.22, "y": 0.83, "w": 0.56, "h": 0.07}, "legibility": {"outline": false, "solid_block": false}, "weight": "Regular", "font_preset_id": "humanist_sans"}],
            palette: ["#F1E8EA", "#382539", "#AA3867"],
            background: "Use #F1E8EA as the dominant background tone. Pressed petals arranged around clearly open counters.",
        },
        {
            ru: "Пылающий огонь",
            en: "Blazing Fire",
            v: "Ember edges and dark charcoal cores. The letters themselves are the material study. Keep the typographic hierarchy clear.",
            style_preset_id: "cinematic",
            aesthetics_id: "cinematic",
            lighting_id: "lowkey",
            objects: [],
            texts: [{"role": "hero", "en": "BLAZE", "ru": "ПЛАМЯ", "font_preset_id": "flames_fire", "color": "#FF7A18", "rect": {"x": 0.13, "y": 0.16, "w": 0.74, "h": 0.5}, "legibility": {"outline": false, "solid_block": false}, "weight": "Regular"}, {"role": "caption", "en": "Charcoal series", "ru": "Серия угля", "color": "#F7EEE1", "rect": {"x": 0.22, "y": 0.83, "w": 0.56, "h": 0.07}, "legibility": {"outline": false, "solid_block": false}, "weight": "Regular", "font_preset_id": "humanist_sans"}],
            palette: ["#181A21", "#F7EEE1", "#FF774B"],
            background: "Use #181A21 as the dominant background tone. Ember edges and dark charcoal cores.",
        },
        {
            ru: "Хром и жидкий металл",
            en: "Liquid Chrome",
            v: "Polished metal reflecting long rectangular studio cards. The letters themselves are the material study. Keep the typographic hierarchy clear.",
            style_preset_id: "futuristic_tech",
            aesthetics_id: "tech",
            lighting_id: "studio",
            objects: [],
            texts: [{"role": "hero", "en": "CHROME", "ru": "ХРОМ", "font_preset_id": "liquid_chrome", "color": "#D8DEE9", "rect": {"x": 0.13, "y": 0.16, "w": 0.74, "h": 0.5}, "legibility": {"outline": false, "solid_block": false}, "weight": "Regular"}, {"role": "caption", "en": "Polished surface", "ru": "Блеск металла", "color": "#EDF0E9", "rect": {"x": 0.1, "y": 0.83, "w": 0.8, "h": 0.07}, "legibility": {"outline": false, "solid_block": false}, "weight": "Regular", "font_preset_id": "humanist_sans"}],
            palette: ["#171918", "#EDF0E9", "#95C7BB"],
            background: "Use #171918 as the dominant background tone. Polished metal reflecting long rectangular studio cards.",
        },
        {
            ru: "Брызги воды",
            en: "Water Splash",
            v: "High-speed water sculpture with crisp specular edges. The letters themselves are the material study. Keep the typographic hierarchy clear.",
            style_preset_id: "photoreal_product",
            aesthetics_id: "bold",
            lighting_id: "studio",
            objects: [],
            texts: [{"role": "hero", "en": "SPLASH", "ru": "БРЫЗГИ", "font_preset_id": "water_splash", "color": "#5CC8FF", "rect": {"x": 0.13, "y": 0.16, "w": 0.74, "h": 0.5}, "legibility": {"outline": false, "solid_block": false}, "weight": "Regular"}, {"role": "caption", "en": "Fraction of a second", "ru": "Доля секунды", "color": "#F3EBDB", "rect": {"x": 0.22, "y": 0.83, "w": 0.56, "h": 0.07}, "legibility": {"outline": false, "solid_block": false}, "weight": "Regular", "font_preset_id": "humanist_sans"}],
            palette: ["#13273B", "#F3EBDB", "#72C5D8"],
            background: "Use #13273B as the dominant background tone. High-speed water sculpture with crisp specular edges.",
        },
        {
            ru: "Мягкий пушистый мех",
            en: "Fluffy Fur",
            v: "A typographic textile specimen photographed under broad soft light. One short word shaped from brushed ochre fur with clearly open counters. Small neutral caption beneath.",
            style_preset_id: "studio_3d_render",
            aesthetics_id: "cozy",
            lighting_id: "studio",
            objects: [],
            texts: [{"role": "hero", "en": "PILE", "ru": "ВОРС", "font_preset_id": "soft_fur", "color": "#E8C9A0", "rect": {"x": 0.13, "y": 0.16, "w": 0.74, "h": 0.5}, "legibility": {"outline": false, "solid_block": false}, "weight": "Regular"}, {"role": "caption", "en": "Textile study", "ru": "Текстильный этюд", "color": "#302644", "rect": {"x": 0.22, "y": 0.83, "w": 0.56, "h": 0.07}, "legibility": {"outline": false, "solid_block": false}, "weight": "Regular", "font_preset_id": "humanist_sans"}],
            palette: ["#D7D1E6", "#302644", "#72529B"],
            background: "Use #D7D1E6 as the dominant background tone. Short brushed fibres following each letter stroke.",
        },
    ],
    neon_sign: [
        {
            ru: "Вечерний вход",
            en: "Evening entrance",
            v: "Rose tubing on smoked tile. a small hand-bent pink neon underline curl beneath the script, its glass tube glowing hot magenta-pink with a faint warm halo Keep the typographic hierarchy clear.",
            style_preset_id: "neon_signage",
            aesthetics_id: "cozy",
            lighting_id: "neon",
            objects: [{"role": "icon", "desc": "a small hand-bent pink neon underline curl beneath the script, its glass tube glowing hot magenta-pink with a faint warm halo", "rect": {"x": 0.4, "y": 0.74, "w": 0.2, "h": 0.16}}],
            texts: [{"role": "hero", "en": "OPEN", "ru": "ОТКРЫТО", "rect": {"x": 0.12, "y": 0.22, "w": 0.76, "h": 0.3}, "legibility": {"outline": false, "solid_block": false}, "weight": "Regular", "color": "#EC7499"}, {"role": "subtitle", "en": "Evening entrance", "ru": "Вечерний вход", "color": "#F1E9CA", "rect": {"x": 0.26, "y": 0.6, "w": 0.48, "h": 0.08}, "legibility": {"outline": false, "solid_block": false}, "weight": "Regular", "font_preset_id": "humanist_sans"}],
            palette: ["#281A26", "#EC7499", "#F1E9CA"],
            background: "Use #281A26 as the dominant background tone. Rose tubing on smoked tile.",
        },
        {
            ru: "Ночной бар",
            en: "Late bar",
            v: "Cobalt tubular letters on dark enamel. a glowing electric-blue neon cocktail-glass icon beside the letters, its hand-bent glass tube buzzing cold cobalt against the dark brick Keep the typographic hierarchy clear.",
            style_preset_id: "neon_signage",
            aesthetics_id: "edgy",
            lighting_id: "neon",
            objects: [{"role": "icon", "desc": "A small cocktail-glass icon drawn from a glowing electric-blue glass tube.", "rect": {"x": 0.4, "y": 0.74, "w": 0.2, "h": 0.16}}],
            texts: [{"role": "hero", "en": "BAR", "ru": "БАР", "rect": {"x": 0.12, "y": 0.22, "w": 0.76, "h": 0.3}, "legibility": {"outline": false, "solid_block": false}, "weight": "Regular", "color": "#548DFA"}, {"role": "subtitle", "en": "After ten", "ru": "После десяти", "color": "#F1E9CA", "rect": {"x": 0.26, "y": 0.6, "w": 0.48, "h": 0.08}, "legibility": {"outline": false, "solid_block": false}, "weight": "Regular", "font_preset_id": "humanist_sans"}],
            palette: ["#121F38", "#548DFA", "#F1E9CA"],
            background: "Use #121F38 as the dominant background tone. Cobalt tubular letters on dark enamel.",
        },
        {
            ru: "Круглосуточная закусочная",
            en: "All-night diner",
            v: "Tall letter stack fitted to a narrow diner window. a small glowing ruby-red neon arrow pointing down beneath the words, its bent glass tube buzzing warmly against the wet brick Keep the typographic hierarchy clear.",
            style_preset_id: "neon_signage",
            aesthetics_id: "retro",
            lighting_id: "neon",
            objects: [{"role": "icon", "desc": "A small hand-bent ruby-red neon arrow pointing downward.", "rect": {"x": 0.4, "y": 0.74, "w": 0.2, "h": 0.16}}],
            texts: [{"role": "hero", "en": "OPEN 24 HOURS", "ru": "ОТКРЫТО 24 ЧАСА", "rect": {"x": 0.12, "y": 0.22, "w": 0.76, "h": 0.3}, "legibility": {"outline": false, "solid_block": false}, "weight": "Regular", "color": "#FFAA45"}, {"role": "subtitle", "en": "Night shift", "ru": "Ночная смена", "color": "#F1E9CA", "rect": {"x": 0.26, "y": 0.6, "w": 0.48, "h": 0.08}, "legibility": {"outline": false, "solid_block": false}, "weight": "Regular", "font_preset_id": "humanist_sans"}],
            palette: ["#27221A", "#FFAA45", "#F1E9CA"],
            background: "Use #27221A as the dominant background tone. Tall letter stack fitted to a narrow diner window.",
        },
        {
            ru: "Танцевальный зал",
            en: "Dance hall",
            v: "Fine ruby heart line against warm plaster. an oversized hand-bent neon heart outlined in hot magenta glass tubes, pulsing and glowing with one tube flickering on the edge of burning out Keep the typographic hierarchy clear.",
            style_preset_id: "neon_signage",
            aesthetics_id: "bold",
            lighting_id: "neon",
            objects: [{"role": "icon", "desc": "an oversized hand-bent neon heart outlined in hot magenta glass tubes, pulsing and glowing with one tube flickering on the edge of burning out", "rect": {"x": 0.4, "y": 0.74, "w": 0.2, "h": 0.16}}],
            texts: [{"role": "hero", "en": "LOVE", "ru": "ЛЮБОВЬ", "rect": {"x": 0.12, "y": 0.22, "w": 0.76, "h": 0.3}, "legibility": {"outline": false, "solid_block": false}, "weight": "Regular", "color": "#EB555E"}, {"role": "subtitle", "en": "Dance hall", "ru": "Танцевальный зал", "color": "#F1E9CA", "rect": {"x": 0.26, "y": 0.6, "w": 0.48, "h": 0.08}, "legibility": {"outline": false, "solid_block": false}, "weight": "Regular", "font_preset_id": "humanist_sans"}],
            palette: ["#361920", "#EB555E", "#F1E9CA"],
            background: "Use #361920 as the dominant background tone. Fine ruby heart line against warm plaster.",
        },
        {
            ru: "Коктейльная стойка",
            en: "Cocktail counter",
            v: "Mint tube above fluted bar glass. a tilted glowing martini-glass icon in minty-green neon glass tubes, its olive depicted as a tiny ruby-red bulb against the dark brick Keep the typographic hierarchy clear.",
            style_preset_id: "neon_signage",
            aesthetics_id: "retro",
            lighting_id: "neon",
            objects: [{"role": "icon", "desc": "A tilted mint-green neon martini glass with a tiny ruby-red olive bulb.", "rect": {"x": 0.4, "y": 0.74, "w": 0.2, "h": 0.16}}],
            texts: [{"role": "hero", "en": "COCKTAILS", "ru": "КОКТЕЙЛИ", "rect": {"x": 0.12, "y": 0.22, "w": 0.76, "h": 0.3}, "legibility": {"outline": false, "solid_block": false}, "weight": "Regular", "color": "#6BE4B5"}, {"role": "subtitle", "en": "Bar service", "ru": "Стойка открыта", "color": "#F1E9CA", "rect": {"x": 0.26, "y": 0.6, "w": 0.48, "h": 0.08}, "legibility": {"outline": false, "solid_block": false}, "weight": "Regular", "font_preset_id": "humanist_sans"}],
            palette: ["#132E2C", "#6BE4B5", "#F1E9CA"],
            background: "Use #132E2C as the dominant background tone. Mint tube above fluted bar glass.",
        },
        {
            ru: "Закрыто до утра",
            en: "Closed till morning",
            v: "Red tube and visible ceramic standoffs. a dim red neon dash beneath the word, one segment of its glass tube gone dark and unlit against the rain-soaked brick Keep the typographic hierarchy clear.",
            style_preset_id: "neon_signage",
            aesthetics_id: "cinematic",
            lighting_id: "lowkey",
            objects: [{"role": "icon", "desc": "A dim red neon dash with one segment of glass completely unlit.", "rect": {"x": 0.4, "y": 0.74, "w": 0.2, "h": 0.16}}],
            texts: [{"role": "hero", "en": "CLOSED", "ru": "ЗАКРЫТО", "rect": {"x": 0.12, "y": 0.22, "w": 0.76, "h": 0.3}, "legibility": {"outline": false, "solid_block": false}, "weight": "Regular", "color": "#FF5C48"}, {"role": "subtitle", "en": "Until morning", "ru": "До утра", "color": "#F1E9CA", "rect": {"x": 0.26, "y": 0.6, "w": 0.48, "h": 0.08}, "legibility": {"outline": false, "solid_block": false}, "weight": "Regular", "font_preset_id": "humanist_sans"}],
            palette: ["#322126", "#FF5C48", "#F1E9CA"],
            background: "Use #322126 as the dominant background tone. Red tube and visible ceramic standoffs.",
        },
        {
            ru: "Вход со двора",
            en: "Courtyard entrance",
            v: "Arrow assembled from parallel amber tubes. a bright yellow-orange neon arrow pointing left, built from chasing hand-bent glass tube segments that suggest sequential motion Keep the typographic hierarchy clear.",
            style_preset_id: "neon_signage",
            aesthetics_id: "bold",
            lighting_id: "neon",
            objects: [{"role": "icon", "desc": "a bright yellow-orange neon arrow pointing left, built from chasing hand-bent glass tube segments that suggest sequential motion", "rect": {"x": 0.4, "y": 0.74, "w": 0.2, "h": 0.16}}],
            texts: [{"role": "hero", "en": "THIS WAY", "ru": "СЮДА", "rect": {"x": 0.12, "y": 0.22, "w": 0.76, "h": 0.3}, "legibility": {"outline": false, "solid_block": false}, "weight": "Regular", "color": "#FFD343"}, {"role": "subtitle", "en": "Courtyard entrance", "ru": "Вход со двора", "color": "#F1E9CA", "rect": {"x": 0.26, "y": 0.6, "w": 0.48, "h": 0.08}, "legibility": {"outline": false, "solid_block": false}, "weight": "Regular", "font_preset_id": "humanist_sans"}],
            palette: ["#272621", "#FFD343", "#F1E9CA"],
            background: "Use #272621 as the dominant background tone. Arrow assembled from parallel amber tubes.",
        },
        {
            ru: "Студия звука",
            en: "Sound studio",
            v: "Violet script suspended in a hazy stairwell. a small glowing neon crescent-moon icon in soft violet glass tubes beside the word, blending into the lavender halo against the dark brick Keep the typographic hierarchy clear.",
            style_preset_id: "neon_signage",
            aesthetics_id: "dreamy",
            lighting_id: "neon",
            objects: [{"role": "icon", "desc": "A small soft-violet neon crescent moon with a delicate lavender halo.", "rect": {"x": 0.4, "y": 0.74, "w": 0.2, "h": 0.16}}],
            texts: [{"role": "hero", "en": "DREAM", "ru": "МЕЧТАЙ", "rect": {"x": 0.12, "y": 0.22, "w": 0.76, "h": 0.3}, "legibility": {"outline": false, "solid_block": false}, "weight": "Regular", "color": "#BF8CFC"}, {"role": "subtitle", "en": "Sound studio", "ru": "Студия звука", "color": "#F1E9CA", "rect": {"x": 0.26, "y": 0.6, "w": 0.48, "h": 0.08}, "legibility": {"outline": false, "solid_block": false}, "weight": "Regular", "font_preset_id": "humanist_sans"}],
            palette: ["#21182F", "#BF8CFC", "#F1E9CA"],
            background: "Use #21182F as the dominant background tone. Violet script suspended in a hazy stairwell.",
        },
        {
            ru: "Первая чашка",
            en: "First cup",
            v: "Warm amber glass on espresso-brown tile. a tiny glowing steaming-cup icon in warm amber neon glass tubes, with two delicate curling steam lines rising above the brimming cup Keep the typographic hierarchy clear.",
            style_preset_id: "neon_signage",
            aesthetics_id: "cozy",
            lighting_id: "neon",
            objects: [{"role": "icon", "desc": "a tiny glowing steaming-cup icon in warm amber neon glass tubes, with two delicate curling steam lines rising above the brimming cup", "rect": {"x": 0.4, "y": 0.74, "w": 0.2, "h": 0.16}}],
            texts: [{"role": "hero", "en": "COFFEE", "ru": "КОФЕ", "rect": {"x": 0.12, "y": 0.22, "w": 0.76, "h": 0.3}, "legibility": {"outline": false, "solid_block": false}, "weight": "Regular", "color": "#FFAE57"}, {"role": "subtitle", "en": "Seven AM", "ru": "Семь утра", "color": "#F1E9CA", "rect": {"x": 0.26, "y": 0.6, "w": 0.48, "h": 0.08}, "legibility": {"outline": false, "solid_block": false}, "weight": "Regular", "font_preset_id": "humanist_sans"}],
            palette: ["#2B211C", "#FFAE57", "#F1E9CA"],
            background: "Use #2B211C as the dominant background tone. Warm amber glass on espresso-brown tile.",
        },
        {
            ru: "Дорожный мотель",
            en: "Roadside motel",
            v: "Weathered motel fascia with alternating live and dim segments. a tall narrow turquoise neon vacancy-bar beneath the word, its glass tube buzzing and stuttering with a dying half-lit flicker Keep the typographic hierarchy clear.",
            style_preset_id: "neon_signage",
            aesthetics_id: "cinematic",
            lighting_id: "lowkey",
            objects: [{"role": "icon", "desc": "a tall narrow turquoise neon vacancy-bar beneath the word, its glass tube buzzing and stuttering with a dying half-lit flicker", "rect": {"x": 0.4, "y": 0.74, "w": 0.2, "h": 0.16}}],
            texts: [{"role": "hero", "en": "HOTEL", "ru": "ОТЕЛЬ", "rect": {"x": 0.12, "y": 0.22, "w": 0.76, "h": 0.3}, "legibility": {"outline": false, "solid_block": false}, "weight": "Regular", "color": "#E87763"}, {"role": "subtitle", "en": "Rooms available", "ru": "Свободные номера", "color": "#F1E9CA", "rect": {"x": 0.26, "y": 0.6, "w": 0.48, "h": 0.08}, "legibility": {"outline": false, "solid_block": false}, "weight": "Regular", "font_preset_id": "humanist_sans"}],
            palette: ["#253234", "#E87763", "#F1E9CA"],
            background: "Use #253234 as the dominant background tone. Weathered motel fascia with alternating live and dim segments.",
        },
    ],
    food_typography_ad: [
        {
            ru: "Арбузная долька",
            en: "Watermelon slice",
            v: "Watermelon rind stripes echoed in broad display letters. A tall frosted glass of watermelon cooler sweating with cold condensation, packed with crushed ice and a glossy wedge of seed-studded watermelon perched on the rim, droplets running down its sides. Keep the typographic hierarchy clear.",
            style_preset_id: "gourmet_food",
            aesthetics_id: "bold",
            lighting_id: "daylight",
            objects: [{"role": "product", "desc": "A tall frosted glass of watermelon cooler sweating with cold condensation, packed with crushed ice and a glossy wedge of seed-studded watermelon perched on the rim, droplets running down its sides.", "rect": {"x": 0.18, "y": 0.34, "w": 0.64, "h": 0.42}}],
            texts: [{"role": "headline", "en": "Watermelon", "ru": "Арбуз", "rect": {"x": 0.08, "y": 0.05, "w": 0.84, "h": 0.26}, "legibility": {"outline": false, "solid_block": false}, "weight": "Bold"}, {"role": "price", "en": "Slice · 299 RUB", "ru": "Долька · 299 ₽", "color": "#E9F1DF", "rect": {"x": 0.34, "y": 0.825, "w": 0.32, "h": 0.08}, "legibility": {"outline": false, "solid_block": false}, "weight": "Regular"}],
            palette: ["#102E32", "#E9F1DF", "#B9D447"],
            background: "Use #102E32 as the dominant background tone. Watermelon rind stripes echoed in broad display letters.",
        },
        {
            ru: "Свежая цедра",
            en: "Citrus zest",
            v: "Citrus wedges and transparent juice illuminated from behind. A chilled clear bottle of cold-pressed citrus juice glowing vivid orange, beaded with condensation, flanked by halved oranges and lemons bursting with a fine spritz of zest. Keep the typographic hierarchy clear.",
            style_preset_id: "gourmet_food",
            aesthetics_id: "bold",
            lighting_id: "daylight",
            objects: [{"role": "product", "desc": "A chilled clear bottle of cold-pressed citrus juice glowing vivid orange, beaded with condensation, flanked by halved oranges and lemons bursting with a fine spritz of zest.", "rect": {"x": 0.18, "y": 0.34, "w": 0.64, "h": 0.42}}],
            texts: [{"role": "headline", "en": "Zest", "ru": "Цедра", "rect": {"x": 0.08, "y": 0.05, "w": 0.84, "h": 0.26}, "legibility": {"outline": false, "solid_block": false}, "weight": "Bold"}, {"role": "price", "en": "Fresh juice · 199 RUB", "ru": "Фреш · 199 ₽", "color": "#28201D", "rect": {"x": 0.34, "y": 0.825, "w": 0.32, "h": 0.08}, "legibility": {"outline": false, "solid_block": false}, "weight": "Regular"}],
            palette: ["#F3C54F", "#28201D", "#95391F"],
            background: "Use #F3C54F as the dominant background tone. Citrus wedges and transparent juice illuminated from behind.",
        },
        {
            ru: "Ягоды и сливки",
            en: "Berries and cream",
            v: "Berry pulp and cream in a painterly overhead crop. A tall layered berry parfait in a clear glass, alternating bands of whipped cream, glossy strawberries, blueberries and raspberries, topped with a swirl of cream and a single mint sprig. Keep the typographic hierarchy clear.",
            style_preset_id: "gourmet_food",
            aesthetics_id: "dreamy",
            lighting_id: "studio",
            objects: [{"role": "product", "desc": "A tall layered berry parfait in a clear glass, alternating bands of whipped cream, glossy strawberries, blueberries and raspberries, topped with a swirl of cream and a single mint sprig.", "rect": {"x": 0.18, "y": 0.34, "w": 0.64, "h": 0.42}}],
            texts: [{"role": "headline", "en": "Berries & cream", "ru": "Крем и ягоды", "rect": {"x": 0.08, "y": 0.05, "w": 0.84, "h": 0.26}, "legibility": {"outline": false, "solid_block": false}, "weight": "Bold"}, {"role": "price", "en": "Serving · 349 RUB", "ru": "Порция · 349 ₽", "color": "#382539", "rect": {"x": 0.34, "y": 0.825, "w": 0.32, "h": 0.08}, "legibility": {"outline": false, "solid_block": false}, "weight": "Regular"}],
            palette: ["#F1E8EA", "#382539", "#AA3867"],
            background: "Use #F1E8EA as the dominant background tone. Berry pulp and cream in a painterly overhead crop.",
        },
        {
            ru: "Тропический натюрморт",
            en: "Tropical still life",
            v: "Tropical fruit cut into offset geometric planes. A frosty tropical smoothie bowl brimming with sliced mango, kiwi, dragonfruit and pineapple wedges, drizzled with coconut and dusted with seeds, glistening under bright sun. Keep the typographic hierarchy clear.",
            style_preset_id: "gourmet_food",
            aesthetics_id: "playful",
            lighting_id: "daylight",
            objects: [{"role": "product", "desc": "A frosty tropical smoothie bowl brimming with sliced mango, kiwi, dragonfruit and pineapple wedges, drizzled with coconut and dusted with seeds, glistening under bright sun.", "rect": {"x": 0.18, "y": 0.34, "w": 0.64, "h": 0.42}}],
            texts: [{"role": "headline", "en": "Tropics", "ru": "Тропики", "color": "#141414", "rect": {"x": 0.08, "y": 0.05, "w": 0.84, "h": 0.26}, "legibility": {"outline": false, "solid_block": false}, "weight": "Bold"}, {"role": "price", "en": "Mix · 399 RUB", "ru": "Микс · 399 ₽", "color": "#F4EEE2", "rect": {"x": 0.34, "y": 0.825, "w": 0.32, "h": 0.08}, "legibility": {"outline": false, "solid_block": false}, "weight": "Regular"}],
            palette: ["#183A62", "#F4EEE2", "#FFB63F"],
            background: "Use #183A62 as the dominant background tone. Tropical fruit cut into offset geometric planes.",
        },
        {
            ru: "Яблоко в разрезе",
            en: "Apple cross-section",
            v: "Green apple skin in an immaculate macro cross-section. A whole mirror-shiny green apple with dewy taut skin, flanked by crunchy fresh-cut apple slices spritzed with a tart cooling mist, droplets gleaming on every surface. Keep the typographic hierarchy clear.",
            style_preset_id: "gourmet_food",
            aesthetics_id: "calm",
            lighting_id: "studio",
            objects: [{"role": "product", "desc": "A whole mirror-shiny green apple with dewy taut skin, flanked by crunchy fresh-cut apple slices spritzed with a tart cooling mist, droplets gleaming on every surface.", "rect": {"x": 0.18, "y": 0.34, "w": 0.64, "h": 0.42}}],
            texts: [{"role": "headline", "en": "Crisp", "ru": "С хрустом", "rect": {"x": 0.08, "y": 0.05, "w": 0.84, "h": 0.26}, "legibility": {"outline": false, "solid_block": false}, "weight": "Bold"}, {"role": "price", "en": "Per kg · 149 RUB", "ru": "Килограмм · 149 ₽", "color": "#203328", "rect": {"x": 0.34, "y": 0.825, "w": 0.32, "h": 0.08}, "legibility": {"outline": false, "solid_block": false}, "weight": "Regular"}],
            palette: ["#D4DDD3", "#203328", "#936139"],
            background: "Use #D4DDD3 as the dominant background tone. Green apple skin in an immaculate macro cross-section.",
        },
        {
            ru: "Кисть муската",
            en: "Muscat grapes",
            v: "A grape cluster lit like a Dutch still life. A premium tall glass bottle of grape nectar with an elegant minimalist label, deep-purple liquid glowing within, set beside dewy frosted clusters of purple and emerald grapes. Keep the typographic hierarchy clear.",
            style_preset_id: "premium_luxury",
            aesthetics_id: "luxe",
            lighting_id: "golden",
            objects: [{"role": "product", "desc": "A premium tall glass bottle of grape nectar with an elegant minimalist label, deep-purple liquid glowing within, set beside dewy frosted clusters of purple and emerald grapes.", "rect": {"x": 0.18, "y": 0.34, "w": 0.64, "h": 0.42}}],
            texts: [{"role": "headline", "en": "Muscat", "ru": "Мускат", "color": "#141414", "rect": {"x": 0.08, "y": 0.05, "w": 0.84, "h": 0.26}, "legibility": {"outline": false, "solid_block": false}, "weight": "Bold"}, {"role": "price", "en": "Bunch · 790 RUB", "ru": "Кисть · 790 ₽", "color": "#FFE0BA", "rect": {"x": 0.34, "y": 0.825, "w": 0.32, "h": 0.08}, "legibility": {"outline": false, "solid_block": false}, "weight": "Regular"}],
            palette: ["#4C172B", "#FFE0BA", "#F2A665"],
            background: "Use #4C172B as the dominant background tone. A grape cluster lit like a Dutch still life.",
        },
        {
            ru: "Гранатовые зёрна",
            en: "Pomegranate arils",
            v: "Pomegranate arils arranged like translucent garnets. A cracked-open pomegranate half overflowing with glossy ruby arils glistening like cut jewels, surrounded by a few dynamic crimson juice splashes frozen mid-air. Keep the typographic hierarchy clear.",
            style_preset_id: "bold_commercial",
            aesthetics_id: "bold",
            lighting_id: "dramatic",
            objects: [{"role": "product", "desc": "A cracked-open pomegranate half overflowing with glossy ruby arils glistening like cut jewels, surrounded by a few dynamic crimson juice splashes frozen mid-air.", "rect": {"x": 0.18, "y": 0.34, "w": 0.64, "h": 0.42}}],
            texts: [{"role": "headline", "en": "Ruby", "ru": "Рубин", "rect": {"x": 0.08, "y": 0.05, "w": 0.84, "h": 0.26}, "legibility": {"outline": false, "solid_block": false}, "weight": "Bold"}, {"role": "price", "en": "Glass · 259 RUB", "ru": "Стакан · 259 ₽", "color": "#F9E6DF", "rect": {"x": 0.34, "y": 0.825, "w": 0.32, "h": 0.08}, "legibility": {"outline": false, "solid_block": false}, "weight": "Regular"}],
            palette: ["#291925", "#F9E6DF", "#EE809F"],
            background: "Use #291925 as the dominant background tone. Pomegranate arils arranged like translucent garnets.",
        },
        {
            ru: "К завтраку",
            en: "Breakfast bowl",
            v: "Breakfast still life in angled morning window light. A wholesome granola breakfast bowl with creamy yogurt swirled with banana coins, peach slices and bright berries, scattered with crunchy clusters and a drizzle of honey. Keep the typographic hierarchy clear.",
            style_preset_id: "gourmet_food",
            aesthetics_id: "cozy",
            lighting_id: "golden",
            objects: [{"role": "product", "desc": "A wholesome granola breakfast bowl with creamy yogurt swirled with banana coins, peach slices and bright berries, scattered with crunchy clusters and a drizzle of honey.", "rect": {"x": 0.18, "y": 0.34, "w": 0.64, "h": 0.42}}],
            texts: [{"role": "headline", "en": "Breakfast", "ru": "К завтраку", "rect": {"x": 0.08, "y": 0.05, "w": 0.84, "h": 0.26}, "legibility": {"outline": false, "solid_block": false}, "weight": "Bold"}, {"role": "price", "en": "Bowl · 229 RUB", "ru": "Боул · 229 ₽", "color": "#242B28", "rect": {"x": 0.34, "y": 0.825, "w": 0.32, "h": 0.08}, "legibility": {"outline": false, "solid_block": false}, "weight": "Regular"}],
            palette: ["#EFE4D3", "#242B28", "#287160"],
            background: "Use #EFE4D3 as the dominant background tone. Breakfast still life in angled morning window light.",
        },
        {
            ru: "Спелое манго",
            en: "Ripe mango",
            v: "Carved mango halves casting sharply stepped shadows. A tall creamy mango lassi in a frosted glass, thick golden swirl topped with diced ripe mango cubes oozing nectar and a sprig of mint, condensation beading on the glass. Keep the typographic hierarchy clear.",
            style_preset_id: "gourmet_food",
            aesthetics_id: "bold",
            lighting_id: "daylight",
            objects: [{"role": "product", "desc": "A tall creamy mango lassi in a frosted glass, thick golden swirl topped with diced ripe mango cubes oozing nectar and a sprig of mint, condensation beading on the glass.", "rect": {"x": 0.18, "y": 0.34, "w": 0.64, "h": 0.42}}],
            texts: [{"role": "headline", "en": "Mango", "ru": "Манго", "color": "#141414", "rect": {"x": 0.08, "y": 0.05, "w": 0.84, "h": 0.26}, "legibility": {"outline": false, "solid_block": false}, "weight": "Bold"}, {"role": "price", "en": "Each · 269 RUB", "ru": "Плод · 269 ₽", "color": "#33242E", "rect": {"x": 0.34, "y": 0.825, "w": 0.32, "h": 0.08}, "legibility": {"outline": false, "solid_block": false}, "weight": "Regular"}],
            palette: ["#F1B794", "#33242E", "#88425B"],
            background: "Use #F1B794 as the dominant background tone. Carved mango halves casting sharply stepped shadows.",
        },
        {
            ru: "Черешня в сиропе",
            en: "Cherries in syrup",
            v: "Black cherries in garnet syrup on a pale porcelain dish. A swirl of glossy cherry sorbet piled high in a crisp waffle cone, topped with a pair of mirror-bright red cherries on slender stems with tiny drips clinging to their skins. Keep the typographic hierarchy clear.",
            style_preset_id: "playful_fun",
            aesthetics_id: "playful",
            lighting_id: "studio",
            objects: [{"role": "product", "desc": "A swirl of glossy cherry sorbet piled high in a crisp waffle cone, topped with a pair of mirror-bright red cherries on slender stems with tiny drips clinging to their skins.", "rect": {"x": 0.18, "y": 0.34, "w": 0.64, "h": 0.42}}],
            texts: [{"role": "headline", "en": "Sweet cherry", "ru": "Черешня", "color": "#141414", "rect": {"x": 0.08, "y": 0.05, "w": 0.84, "h": 0.26}, "legibility": {"outline": false, "solid_block": false}, "weight": "Bold"}, {"role": "price", "en": "Serving · 159 RUB", "ru": "Порция · 159 ₽", "color": "#37221D", "rect": {"x": 0.34, "y": 0.825, "w": 0.32, "h": 0.08}, "legibility": {"outline": false, "solid_block": false}, "weight": "Regular"}],
            palette: ["#E9DDD0", "#37221D", "#9D422C"],
            background: "Use #E9DDD0 as the dominant background tone. Black cherries in garnet syrup on a pale porcelain dish.",
        },
    ],
    logo_emblem: [
        {
            ru: "Кофейня — горный обжарщик",
            en: "Mountain Coffee Roastery",
            v: "Contour-map ring enclosing a cut-paper summit. A finely engraved emblem of a steaming coffee cup cradled between twin mountain peaks, rendered in deep espresso brown and burnt amber with double pinstripe rings and tiny star separators. Keep the typographic hierarchy clear.",
            style_preset_id: "retro_vintage",
            aesthetics_id: "retro",
            lighting_id: "studio",
            objects: [{"role": "icon", "desc": "A finely engraved emblem of a steaming coffee cup cradled between twin mountain peaks, rendered in deep espresso brown and burnt amber with double pinstripe rings and tiny star separators.", "rect": {"x": 0.34, "y": 0.34, "w": 0.32, "h": 0.32}}],
            texts: [{"role": "title", "en": "MOUNTAIN ROAST", "ru": "ГОРНАЯ ОБЖАРКА", "font_preset_id": "retro_70s_round", "color": "#203328", "rect": {"x": 0.15, "y": 0.13, "w": 0.7, "h": 0.16}, "legibility": {"outline": false, "solid_block": false}, "weight": "Bold"}, {"role": "tagline", "en": "Altitude series", "ru": "Высотная серия", "color": "#203328", "rect": {"x": 0.22, "y": 0.75, "w": 0.56, "h": 0.08}, "legibility": {"outline": false, "solid_block": false}, "weight": "Regular"}],
            palette: ["#D4DDD3", "#203328", "#936139"],
            background: "Use #D4DDD3 as the dominant background tone. Contour-map ring enclosing a cut-paper summit.",
        },
        {
            ru: "Крафтовая пивоварня",
            en: "Craft Brewery Seal",
            v: "Engraved hop cone paired with blocky brewer's initials. A centred icon of crossed wheat sheaves arching over a foaming beer barrel, ringed by a beaded border and hop-leaf flourishes in antique gold and oxblood red. Keep the typographic hierarchy clear.",
            style_preset_id: "premium_luxury",
            aesthetics_id: "luxe",
            lighting_id: "studio",
            objects: [{"role": "icon", "desc": "A centred icon of crossed wheat sheaves arching over a foaming beer barrel, ringed by a beaded border and hop-leaf flourishes in antique gold and oxblood red.", "rect": {"x": 0.34, "y": 0.34, "w": 0.32, "h": 0.32}}],
            texts: [{"role": "title", "en": "IRON HOPS", "ru": "ЖЕЛЕЗНЫЙ ХМЕЛЬ", "font_preset_id": "didone_luxury", "color": "#E9F1DF", "rect": {"x": 0.15, "y": 0.13, "w": 0.7, "h": 0.16}, "legibility": {"outline": false, "solid_block": false}, "weight": "Bold"}, {"role": "tagline", "en": "Fermentation works", "ru": "Цех брожения", "color": "#E9F1DF", "rect": {"x": 0.22, "y": 0.75, "w": 0.56, "h": 0.08}, "legibility": {"outline": false, "solid_block": false}, "weight": "Regular"}],
            palette: ["#102E32", "#E9F1DF", "#B9D447"],
            background: "Use #102E32 as the dominant background tone. Engraved hop cone paired with blocky brewer's initials.",
        },
        {
            ru: "Барбершоп для джентльменов",
            en: "Barbershop Emblem",
            v: "Spare engraved scissors crossed over a barber's comb. A central icon of a crossed straight razor and comb beneath a striped barber pole, encircled by a fine rope border in ivory and brushed steel blue with crisp engraved lines. Keep the typographic hierarchy clear.",
            style_preset_id: "editorial",
            aesthetics_id: "corporate",
            lighting_id: "highkey",
            objects: [{"role": "icon", "desc": "A central icon of a crossed straight razor and comb beneath a striped barber pole, encircled by a fine rope border in ivory and brushed steel blue with crisp engraved lines.", "rect": {"x": 0.34, "y": 0.34, "w": 0.32, "h": 0.32}}],
            texts: [{"role": "title", "en": "SHARP & CO.", "ru": "БРИТВА И КО.", "font_preset_id": "vintage_serif", "color": "#EDF0E9", "rect": {"x": 0.15, "y": 0.13, "w": 0.7, "h": 0.16}, "legibility": {"outline": false, "solid_block": false}, "weight": "Bold"}, {"role": "tagline", "en": "Barber shop", "ru": "Цирюльня", "color": "#EDF0E9", "rect": {"x": 0.22, "y": 0.75, "w": 0.56, "h": 0.08}, "legibility": {"outline": false, "solid_block": false}, "weight": "Regular"}],
            palette: ["#171918", "#EDF0E9", "#95C7BB"],
            background: "Use #171918 as the dominant background tone. Spare engraved scissors crossed over a barber's comb.",
        },
        {
            ru: "Серфинг и океан",
            en: "Surf Coast Badge",
            v: "Breaking wave cut from a circular negative space. A central emblem of a breaking wave cradling a vintage longboard with a rising sun behind, framed by a dotted ring and small palm motifs in washed turquoise and coral. Keep the typographic hierarchy clear.",
            style_preset_id: "retro_vintage",
            aesthetics_id: "retro",
            lighting_id: "daylight",
            objects: [{"role": "icon", "desc": "A central emblem of a breaking wave cradling a vintage longboard with a rising sun behind, framed by a dotted ring and small palm motifs in washed turquoise and coral.", "rect": {"x": 0.34, "y": 0.34, "w": 0.32, "h": 0.32}}],
            texts: [{"role": "title", "en": "WILD COAST", "ru": "ДИКИЙ БЕРЕГ", "font_preset_id": "retro_70s_round", "color": "#F3EBDB", "rect": {"x": 0.15, "y": 0.13, "w": 0.7, "h": 0.16}, "legibility": {"outline": false, "solid_block": false}, "weight": "Bold"}, {"role": "tagline", "en": "Wave school", "ru": "Школа волн", "color": "#F3EBDB", "rect": {"x": 0.22, "y": 0.75, "w": 0.56, "h": 0.08}, "legibility": {"outline": false, "solid_block": false}, "weight": "Regular"}],
            palette: ["#13273B", "#F3EBDB", "#72C5D8"],
            background: "Use #13273B as the dominant background tone. Breaking wave cut from a circular negative space.",
        },
        {
            ru: "Горный поход — заповедник",
            en: "Wilderness Outdoors Crest",
            v: "Woven expedition patch with simple silhouettes. A central icon of a pine tree before a snow-capped mountain under a compass star, bordered by a notched ring and tiny arrowheads in cream and burnt orange with a worn enamel-pin finish. Keep the typographic hierarchy clear.",
            style_preset_id: "handcrafted_artistic",
            aesthetics_id: "organic",
            lighting_id: "studio",
            objects: [{"role": "icon", "desc": "A central icon of a pine tree before a snow-capped mountain under a compass star, bordered by a notched ring and tiny arrowheads in cream and burnt orange with a worn enamel-pin finish.", "rect": {"x": 0.34, "y": 0.34, "w": 0.32, "h": 0.32}}],
            texts: [{"role": "title", "en": "GREAT NORTH", "ru": "ВЕЛИКИЙ СЕВЕР", "font_preset_id": "brush_marker", "color": "#F5EDC8", "rect": {"x": 0.15, "y": 0.13, "w": 0.7, "h": 0.16}, "legibility": {"outline": false, "solid_block": false}, "weight": "Bold"}, {"role": "tagline", "en": "Field club", "ru": "Полевой клуб", "color": "#F5EDC8", "rect": {"x": 0.22, "y": 0.75, "w": 0.56, "h": 0.08}, "legibility": {"outline": false, "solid_block": false}, "weight": "Regular"}],
            palette: ["#263328", "#F5EDC8", "#CBB455"],
            background: "Use #263328 as the dominant background tone. Woven expedition patch with simple silhouettes.",
        },
        {
            ru: "Ремесленная пекарня",
            en: "Artisan Bakery Mark",
            v: "Wheat sheaf drawn as a one-colour wood engraving. A central emblem of a crusty round loaf with a wheat stalk and rolling pin crossed beneath it, ringed by a delicate scalloped border in toasted brown and honey gold. Keep the typographic hierarchy clear.",
            style_preset_id: "handcrafted_artistic",
            aesthetics_id: "cozy",
            lighting_id: "product",
            objects: [{"role": "icon", "desc": "A central emblem of a crusty round loaf with a wheat stalk and rolling pin crossed beneath it, ringed by a delicate scalloped border in toasted brown and honey gold.", "rect": {"x": 0.34, "y": 0.34, "w": 0.32, "h": 0.32}}],
            texts: [{"role": "title", "en": "GOLDEN CRUST", "ru": "ЗОЛОТАЯ КОРОЧКА", "font_preset_id": "brush_marker", "color": "#28201D", "rect": {"x": 0.15, "y": 0.13, "w": 0.7, "h": 0.16}, "legibility": {"outline": false, "solid_block": false}, "weight": "Bold"}, {"role": "tagline", "en": "Wood-fired oven", "ru": "Печь на дровах", "color": "#28201D", "rect": {"x": 0.22, "y": 0.75, "w": 0.56, "h": 0.08}, "legibility": {"outline": false, "solid_block": false}, "weight": "Regular"}],
            palette: ["#F3C54F", "#28201D", "#95391F"],
            background: "Use #F3C54F as the dominant background tone. Wheat sheaf drawn as a one-colour wood engraving.",
        },
        {
            ru: "Мотоклуб и гараж",
            en: "Motorcycle Garage Patch",
            v: "Enamel garage badge with a winged piston. A central icon of a winged engine piston with crossed wrenches and a single flame, encircled by a heavy chain-link ring in chrome silver and racing red with a distressed sticker finish. Keep the typographic hierarchy clear.",
            style_preset_id: "streetwear_vector",
            aesthetics_id: "bold",
            lighting_id: "studio",
            objects: [{"role": "icon", "desc": "A central icon of a winged engine piston with crossed wrenches and a single flame, encircled by a heavy chain-link ring in chrome silver and racing red with a distressed sticker finish.", "rect": {"x": 0.34, "y": 0.34, "w": 0.32, "h": 0.32}}],
            texts: [{"role": "title", "en": "ROUTE 66", "ru": "ТРАССА 66", "font_preset_id": "graffiti_urban", "color": "#F7EEE1", "rect": {"x": 0.15, "y": 0.13, "w": 0.7, "h": 0.16}, "legibility": {"outline": false, "solid_block": false}, "weight": "Bold"}, {"role": "tagline", "en": "Engine works", "ru": "Моторный цех", "color": "#F7EEE1", "rect": {"x": 0.22, "y": 0.75, "w": 0.56, "h": 0.08}, "legibility": {"outline": false, "solid_block": false}, "weight": "Regular"}],
            palette: ["#181A21", "#F7EEE1", "#FF774B"],
            background: "Use #181A21 as the dominant background tone. Enamel garage badge with a winged piston.",
        },
        {
            ru: "Винодельня и виноград",
            en: "Vineyard Estate Seal",
            v: "Fine vineyard contour lines within a heraldic oval. A central emblem of a grape cluster draped over a curling vine with a sunlit hilltop villa behind, framed by a fine laurel wreath in aged gold and dusty plum with embossed-foil detail. Keep the typographic hierarchy clear.",
            style_preset_id: "premium_luxury",
            aesthetics_id: "luxe",
            lighting_id: "product",
            objects: [{"role": "icon", "desc": "A central emblem of a grape cluster draped over a curling vine with a sunlit hilltop villa behind, framed by a fine laurel wreath in aged gold and dusty plum with embossed-foil detail.", "rect": {"x": 0.34, "y": 0.34, "w": 0.32, "h": 0.32}}],
            texts: [{"role": "title", "en": "VALLE D'ORO", "ru": "ВАЛЛЕ Д'ОРО", "font_preset_id": "didone_luxury", "color": "#FFE0BA", "rect": {"x": 0.15, "y": 0.13, "w": 0.7, "h": 0.16}, "legibility": {"outline": false, "solid_block": false}, "weight": "Bold"}, {"role": "tagline", "en": "Estate bottled", "ru": "Усадебный розлив", "color": "#FFE0BA", "rect": {"x": 0.22, "y": 0.75, "w": 0.56, "h": 0.08}, "legibility": {"outline": false, "solid_block": false}, "weight": "Regular"}],
            palette: ["#4C172B", "#FFE0BA", "#F2A665"],
            background: "Use #4C172B as the dominant background tone. Fine vineyard contour lines within a heraldic oval.",
        },
        {
            ru: "Морской — компас и якорь",
            en: "Nautical Compass Badge",
            v: "Compass points pared to four flat wedges. A central icon of a brass compass rose over a crossed anchor and oar, ringed by a twisted rope border with tiny ship wheels in pale sea-foam and weathered brass engraving. Keep the typographic hierarchy clear.",
            style_preset_id: "retro_vintage",
            aesthetics_id: "retro",
            lighting_id: "overcast",
            objects: [{"role": "icon", "desc": "A central icon of a brass compass rose over a crossed anchor and oar, ringed by a twisted rope border with tiny ship wheels in pale sea-foam and weathered brass engraving.", "rect": {"x": 0.34, "y": 0.34, "w": 0.32, "h": 0.32}}],
            texts: [{"role": "title", "en": "NORTH STAR", "ru": "ПОЛЯРНАЯ ЗВЕЗДА", "font_preset_id": "retro_70s_round", "color": "#F4EEE2", "rect": {"x": 0.15, "y": 0.13, "w": 0.7, "h": 0.16}, "legibility": {"outline": false, "solid_block": false}, "weight": "Bold"}, {"role": "tagline", "en": "Yacht club", "ru": "Яхтенный клуб", "color": "#F4EEE2", "rect": {"x": 0.22, "y": 0.75, "w": 0.56, "h": 0.08}, "legibility": {"outline": false, "solid_block": false}, "weight": "Regular"}],
            palette: ["#183A62", "#F4EEE2", "#FFB63F"],
            background: "Use #183A62 as the dominant background tone. Compass points pared to four flat wedges.",
        },
        {
            ru: "Острый соус — огненный перец",
            en: "Hot Sauce Firebrand",
            v: "Flame and pepper joined into a single silhouette. A central emblem of a flaming chili pepper wreathed in licking flames above a stylised skull, encircled by a jagged sunburst ring in molten orange and charred black with a bold woodcut grain. Keep the typographic hierarchy clear.",
            style_preset_id: "bold_commercial",
            aesthetics_id: "calm",
            lighting_id: "highkey",
            objects: [{"role": "icon", "desc": "A central emblem of a flaming chili pepper wreathed in licking flames above a stylised skull, encircled by a jagged sunburst ring in molten orange and charred black with a bold woodcut grain.", "rect": {"x": 0.34, "y": 0.34, "w": 0.32, "h": 0.32}}],
            texts: [{"role": "title", "en": "DRAGON HEAT", "ru": "ДРАКОНИЙ ЖАР", "font_preset_id": "grotesque_black", "color": "#223153", "rect": {"x": 0.15, "y": 0.13, "w": 0.7, "h": 0.16}, "legibility": {"outline": false, "solid_block": false}, "weight": "Bold"}, {"role": "tagline", "en": "Pepper works", "ru": "Перечная мастерская", "color": "#223153", "rect": {"x": 0.22, "y": 0.75, "w": 0.56, "h": 0.08}, "legibility": {"outline": false, "solid_block": false}, "weight": "Regular"}],
            palette: ["#EFE9D6", "#223153", "#D04537"],
            background: "Use #EFE9D6 as the dominant background tone. Flame and pepper joined into a single silhouette.",
        },
    ],
    logo_mascot: [
        {
            ru: "Лисёнок-обжарщик кофе",
            en: "Coffee-roaster fox",
            v: "Fox profile cut from two warm ink shapes. A friendly round-cheeked cartoon fox with rust-orange fur and a creamy belly, big bright eyes, clutching a tiny steaming espresso cup in both paws and grinning warmly. Keep the typographic hierarchy clear.",
            style_preset_id: "playful_fun",
            aesthetics_id: "cozy",
            lighting_id: "golden",
            objects: [{"role": "mascot", "desc": "A friendly round-cheeked cartoon fox with rust-orange fur and a creamy belly, big bright eyes, clutching a tiny steaming espresso cup in both paws and grinning warmly.", "rect": {"x": 0.22, "y": 0.06, "w": 0.56, "h": 0.5}}],
            texts: [{"role": "wordmark", "en": "FOX ROAST", "ru": "ЛИСИЙ ОБЖАР", "font_preset_id": "rounded_friendly", "color": "#37221D", "rect": {"x": 0.12, "y": 0.59, "w": 0.76, "h": 0.18}, "legibility": {"outline": false, "solid_block": false}, "weight": "Bold"}, {"role": "tagline", "en": "Small batch roasters", "ru": "Малая обжарочная", "color": "#37221D", "rect": {"x": 0.2, "y": 0.81, "w": 0.6, "h": 0.07}, "legibility": {"outline": false, "solid_block": false}, "weight": "Regular"}],
            palette: ["#E9DDD0", "#37221D", "#9D422C"],
            background: "Use #E9DDD0 as the dominant background tone. Fox profile cut from two warm ink shapes.",
        },
        {
            ru: "Робот-доставщик пиццы",
            en: "Pizza delivery robot",
            v: "Rounded courier robot carrying a distinctly square pizza box. A cheerful boxy delivery robot with rounded metal limbs, glowing friendly eye-screen and a red cap, balancing a fresh gooey pizza slice on one outstretched hand. Keep the typographic hierarchy clear.",
            style_preset_id: "bold_commercial",
            aesthetics_id: "bold",
            lighting_id: "studio",
            objects: [{"role": "mascot", "desc": "A cheerful boxy delivery robot with rounded metal limbs, glowing friendly eye-screen and a red cap, balancing a fresh gooey pizza slice on one outstretched hand.", "rect": {"x": 0.22, "y": 0.06, "w": 0.56, "h": 0.5}}],
            texts: [{"role": "wordmark", "en": "PIZZA BOT", "ru": "ПИЦЦА БОТ", "font_preset_id": "grotesque_black", "color": "#F7EEE1", "rect": {"x": 0.12, "y": 0.59, "w": 0.76, "h": 0.18}, "legibility": {"outline": false, "solid_block": false}, "weight": "Bold"}, {"role": "tagline", "en": "Oven to door", "ru": "Доставка из печи", "color": "#F7EEE1", "rect": {"x": 0.2, "y": 0.81, "w": 0.6, "h": 0.07}, "legibility": {"outline": false, "solid_block": false}, "weight": "Regular"}],
            palette: ["#181A21", "#F7EEE1", "#FF774B"],
            background: "Use #181A21 as the dominant background tone. Rounded courier robot carrying a distinctly square pizza box.",
        },
        {
            ru: "Сова-наставник для онлайн-школы",
            en: "Wise owl tutor",
            v: "Owl face built from two open-book shapes. A scholarly wide-eyed owl with fluffy teal-and-cream plumage, tiny round golden glasses and a small graduation tassel, perched proudly with an attentive friendly expression. Keep the typographic hierarchy clear.",
            style_preset_id: "playful_fun",
            aesthetics_id: "corporate",
            lighting_id: "lowkey",
            objects: [{"role": "mascot", "desc": "A scholarly wide-eyed owl with fluffy teal-and-cream plumage, tiny round golden glasses and a small graduation tassel, perched proudly with an attentive friendly expression.", "rect": {"x": 0.22, "y": 0.06, "w": 0.56, "h": 0.5}}],
            texts: [{"role": "wordmark", "en": "OWL ACADEMY", "ru": "СОВА АКАДЕМИЯ", "font_preset_id": "rounded_friendly", "color": "#302644", "rect": {"x": 0.12, "y": 0.59, "w": 0.76, "h": 0.18}, "legibility": {"outline": false, "solid_block": false}, "weight": "Bold"}, {"role": "tagline", "en": "Book studio", "ru": "Книжная студия", "color": "#302644", "rect": {"x": 0.2, "y": 0.81, "w": 0.6, "h": 0.07}, "legibility": {"outline": false, "solid_block": false}, "weight": "Regular"}],
            palette: ["#D7D1E6", "#302644", "#72529B"],
            background: "Use #D7D1E6 as the dominant background tone. Owl face built from two open-book shapes.",
        },
        {
            ru: "Кит-космонавт для стартапа",
            en: "Astronaut whale startup",
            v: "Whale silhouette traced by an orbital arc. A dreamy plump whale mascot in a clear glass space helmet, soft violet body with cyan glowing markings, fins gently spread as it floats weightless among tiny twinkling stars. Keep the typographic hierarchy clear.",
            style_preset_id: "surreal_concept",
            aesthetics_id: "tech",
            lighting_id: "neon",
            objects: [{"role": "mascot", "desc": "A plump violet whale mascot in a clear glass space helmet, with cyan markings and gently spread fins.", "rect": {"x": 0.22, "y": 0.06, "w": 0.56, "h": 0.5}}],
            texts: [{"role": "wordmark", "en": "WHALE ORBIT", "ru": "КИТ ОРБИТА", "font_preset_id": "display_poster_sans", "color": "#F3EBDB", "rect": {"x": 0.12, "y": 0.59, "w": 0.76, "h": 0.18}, "legibility": {"outline": false, "solid_block": false}, "weight": "Bold"}, {"role": "tagline", "en": "Orbital lab", "ru": "Орбитальная лаборатория", "color": "#F3EBDB", "rect": {"x": 0.2, "y": 0.81, "w": 0.6, "h": 0.07}, "legibility": {"outline": false, "solid_block": false}, "weight": "Regular"}],
            palette: ["#13273B", "#F3EBDB", "#72C5D8"],
            background: "Use #13273B as the dominant background tone. Whale silhouette traced by an orbital arc.",
        },
        {
            ru: "Медведь-пекарь",
            en: "Baker bear",
            v: "Bear in a flour-dusted apron rendered as a woodcut. A plump brown bear mascot in a flour-dusted apron and small baker's cap, warm friendly smile, proudly cradling a fresh golden loaf of bread in both paws. Keep the typographic hierarchy clear.",
            style_preset_id: "playful_fun",
            aesthetics_id: "cozy",
            lighting_id: "golden",
            objects: [{"role": "mascot", "desc": "A plump brown bear mascot in a flour-dusted apron and small baker's cap, warm friendly smile, proudly cradling a fresh golden loaf of bread in both paws.", "rect": {"x": 0.22, "y": 0.06, "w": 0.56, "h": 0.5}}],
            texts: [{"role": "wordmark", "en": "BEAR BAKERY", "ru": "МИШКА ПЕКАРНЯ", "font_preset_id": "rounded_friendly", "color": "#242B28", "rect": {"x": 0.12, "y": 0.59, "w": 0.76, "h": 0.18}, "legibility": {"outline": false, "solid_block": false}, "weight": "Bold"}, {"role": "tagline", "en": "Sourdough bakery", "ru": "Хлеб на закваске", "color": "#242B28", "rect": {"x": 0.2, "y": 0.81, "w": 0.6, "h": 0.07}, "legibility": {"outline": false, "solid_block": false}, "weight": "Regular"}],
            palette: ["#EFE4D3", "#242B28", "#287160"],
            background: "Use #EFE4D3 as the dominant background tone. Bear in a flour-dusted apron rendered as a woodcut.",
        },
        {
            ru: "Ленивец для йога-студии",
            en: "Zen sloth yoga",
            v: "Sloth suspended from a single brushstroke. A serene smiling sloth mascot with soft sage-green fur, half-closed peaceful eyes, hanging gently from a leafy branch in a calm cross-legged meditation pose. Keep the typographic hierarchy clear.",
            style_preset_id: "playful_fun",
            aesthetics_id: "calm",
            lighting_id: "overcast",
            objects: [{"role": "mascot", "desc": "A serene smiling sloth mascot with soft sage-green fur, half-closed peaceful eyes, hanging gently from a leafy branch in a calm cross-legged meditation pose.", "rect": {"x": 0.22, "y": 0.06, "w": 0.56, "h": 0.5}}],
            texts: [{"role": "wordmark", "en": "ZEN SLOTH", "ru": "ДЗЕН ЛЕНИВЕЦ", "font_preset_id": "rounded_friendly", "color": "#203328", "rect": {"x": 0.12, "y": 0.59, "w": 0.76, "h": 0.18}, "legibility": {"outline": false, "solid_block": false}, "weight": "Bold"}, {"role": "tagline", "en": "Movement studio", "ru": "Студия движения", "color": "#203328", "rect": {"x": 0.2, "y": 0.81, "w": 0.6, "h": 0.07}, "legibility": {"outline": false, "solid_block": false}, "weight": "Regular"}],
            palette: ["#D4DDD3", "#203328", "#936139"],
            background: "Use #D4DDD3 as the dominant background tone. Sloth suspended from a single brushstroke.",
        },
        {
            ru: "Дракончик-геймер",
            en: "Gamer dragon",
            v: "Dragon rendered in stepped arcade geometry. A spunky baby dragon mascot with deep purple scales and tiny horns, fiery-glow eyes, gripping a glowing game controller in clawed hands with an excited fierce grin. Keep the typographic hierarchy clear.",
            style_preset_id: "playful_fun",
            aesthetics_id: "edgy",
            lighting_id: "dramatic",
            objects: [{"role": "mascot", "desc": "A spunky baby dragon mascot with deep purple scales and tiny horns, fiery-glow eyes, gripping a glowing game controller in clawed hands with an excited fierce grin.", "rect": {"x": 0.22, "y": 0.06, "w": 0.56, "h": 0.5}}],
            texts: [{"role": "wordmark", "en": "DRAGON PLAY", "ru": "ДРАКОН ИГРА", "font_preset_id": "rounded_friendly", "color": "#F1E5FE", "rect": {"x": 0.12, "y": 0.59, "w": 0.76, "h": 0.18}, "legibility": {"outline": false, "solid_block": false}, "weight": "Bold"}, {"role": "tagline", "en": "Arcade club", "ru": "Аркадный клуб", "color": "#F1E5FE", "rect": {"x": 0.2, "y": 0.81, "w": 0.6, "h": 0.07}, "legibility": {"outline": false, "solid_block": false}, "weight": "Regular"}],
            palette: ["#20203E", "#F1E5FE", "#B490FF"],
            background: "Use #20203E as the dominant background tone. Dragon rendered in stepped arcade geometry.",
        },
        {
            ru: "Пингвин-сёрфер",
            en: "Surfer penguin",
            v: "Penguin balanced on a longboard, flat coastal colours. A cool penguin mascot in dark sunglasses, balancing confidently on a tiny tropical surfboard with flippers out, riding a small curling turquoise wave with a relaxed grin. Keep the typographic hierarchy clear.",
            style_preset_id: "playful_fun",
            aesthetics_id: "playful",
            lighting_id: "daylight",
            objects: [{"role": "mascot", "desc": "A cool penguin mascot in dark sunglasses, balancing confidently on a tiny tropical surfboard with flippers out, riding a small curling turquoise wave with a relaxed grin.", "rect": {"x": 0.22, "y": 0.06, "w": 0.56, "h": 0.5}}],
            texts: [{"role": "wordmark", "en": "SURF PENGUIN", "ru": "СЁРФ ПИНГВИН", "font_preset_id": "rounded_friendly", "color": "#F4EEE2", "rect": {"x": 0.12, "y": 0.59, "w": 0.76, "h": 0.18}, "legibility": {"outline": false, "solid_block": false}, "weight": "Bold"}, {"role": "tagline", "en": "Coastal school", "ru": "Береговая школа", "color": "#F4EEE2", "rect": {"x": 0.2, "y": 0.81, "w": 0.6, "h": 0.07}, "legibility": {"outline": false, "solid_block": false}, "weight": "Regular"}],
            palette: ["#183A62", "#F4EEE2", "#FFB63F"],
            background: "Use #183A62 as the dominant background tone. Penguin balanced on a longboard, flat coastal colours.",
        },
        {
            ru: "Лев-чемпион для фитнес-бренда",
            en: "Champion lion fitness",
            v: "Lion mane constructed from athletic chevrons. A powerful muscular lion mascot with a proud golden mane, flexing both arms in a champion pose, fierce confident eyes and a strong determined expression. Keep the typographic hierarchy clear.",
            style_preset_id: "bold_commercial",
            aesthetics_id: "bold",
            lighting_id: "spotlight",
            objects: [{"role": "mascot", "desc": "A powerful muscular lion mascot with a proud golden mane, flexing both arms in a champion pose, fierce confident eyes and a strong determined expression.", "rect": {"x": 0.22, "y": 0.06, "w": 0.56, "h": 0.5}}],
            texts: [{"role": "wordmark", "en": "LION FIT", "ru": "ЛЕВ ФИТ", "font_preset_id": "grotesque_black", "color": "#28201D", "rect": {"x": 0.12, "y": 0.59, "w": 0.76, "h": 0.18}, "legibility": {"outline": false, "solid_block": false}, "weight": "Bold"}, {"role": "tagline", "en": "Athletics club", "ru": "Клуб атлетики", "color": "#28201D", "rect": {"x": 0.2, "y": 0.81, "w": 0.6, "h": 0.07}, "legibility": {"outline": false, "solid_block": false}, "weight": "Regular"}],
            palette: ["#F3C54F", "#28201D", "#95391F"],
            background: "Use #F3C54F as the dominant background tone. Lion mane constructed from athletic chevrons.",
        },
        {
            ru: "Котик-садовод",
            en: "Gardener cat",
            v: "Gardener cat framed by two clean leaf silhouettes. A gentle whiskered cat mascot in a woven straw hat and tiny gardening apron, soft fur and kind eyes, cradling a little terracotta pot with a fresh green sprout. Keep the typographic hierarchy clear.",
            style_preset_id: "playful_fun",
            aesthetics_id: "organic",
            lighting_id: "golden",
            objects: [{"role": "mascot", "desc": "A gentle whiskered cat mascot in a woven straw hat and tiny gardening apron, soft fur and kind eyes, cradling a little terracotta pot with a fresh green sprout.", "rect": {"x": 0.22, "y": 0.06, "w": 0.56, "h": 0.5}}],
            texts: [{"role": "wordmark", "en": "GARDEN CAT", "ru": "КОТ САДОВОД", "font_preset_id": "rounded_friendly", "color": "#1C302D", "rect": {"x": 0.12, "y": 0.59, "w": 0.76, "h": 0.18}, "legibility": {"outline": false, "solid_block": false}, "weight": "Bold"}, {"role": "tagline", "en": "Urban nursery", "ru": "Городской питомник", "color": "#1C302D", "rect": {"x": 0.2, "y": 0.81, "w": 0.6, "h": 0.07}, "legibility": {"outline": false, "solid_block": false}, "weight": "Regular"}],
            palette: ["#EBECE4", "#1C302D", "#247E72"],
            background: "Use #EBECE4 as the dominant background tone. Gardener cat framed by two clean leaf silhouettes.",
        },
    ],
    art_hero: [
        {
            ru: "Воин с трещинами расплавленного золота",
            en: "Cracked-Gold Warrior Portrait",
            v: "Portrait modelled like blackened bronze repaired with gold. A sculpture cast from a white Russian male model of 44 with short hair and a beard, face of blackened bronze repaired with fine gold seams. Preserve the depth and relative scale of the subjects.",
            style_preset_id: "cinematic",
            aesthetics_id: "cinematic",
            lighting_id: "lowkey",
            objects: [{"role": "hero_subject", "desc": "A sculpture cast from a white Russian male model of 44 with short hair and a beard, face of blackened bronze repaired with fine gold seams.", "rect": {"x": 0.05, "y": 0.04, "w": 0.9, "h": 0.92}}],
            texts: [],
            palette: ["#332B29", "#F6EBDB", "#B98762"],
            background: "Use #332B29 as the dominant background tone. Portrait modelled like blackened bronze repaired with gold.",
        },
        {
            ru: "Кит из звёздной пыли",
            en: "Cosmic Whale of Stardust",
            v: "Star clusters define the silhouette against a deep blue void. A colossal humpback whale gliding majestically through deep space, its translucent body woven from swirling violet-and-teal nebulae and glittering stardust, constellations mapped across its flanks and fins trailing luminous galactic mist. Preserve the depth and relative scale of the subjects.",
            style_preset_id: "surreal_concept",
            aesthetics_id: "dreamy",
            lighting_id: "godrays",
            objects: [{"role": "hero_subject", "desc": "A colossal humpback whale with translucent violet-and-teal flanks, constellations across its body and luminous mist trailing from its fins.", "rect": {"x": 0.05, "y": 0.04, "w": 0.9, "h": 0.92}}],
            texts: [],
            palette: ["#13273B", "#F3EBDB", "#72C5D8"],
            background: "Use #13273B as the dominant background tone. Star clusters define the silhouette against a deep blue void.",
        },
        {
            ru: "Балерина из жидкого стекла",
            en: "Liquid-Glass Ballerina",
            v: "A dancer modelled in refractive cast glass with caustics. A cast-glass sculpture of a white Russian ballerina of 32, hair in a tight ballet bun, caught mid-pirouette in a flowing glass tutu. Preserve the depth and relative scale of the subjects.",
            style_preset_id: "studio_3d_render",
            aesthetics_id: "calm",
            lighting_id: "studio",
            objects: [{"role": "hero_subject", "desc": "A cast-glass sculpture of a white Russian ballerina of 32, hair in a tight ballet bun, caught mid-pirouette in a flowing glass tutu.", "rect": {"x": 0.05, "y": 0.04, "w": 0.9, "h": 0.92}}],
            texts: [],
            palette: ["#DEE8EE", "#182C41", "#3468AD"],
            background: "Use #DEE8EE as the dominant background tone. A dancer modelled in refractive cast glass with caustics.",
        },
        {
            ru: "Лис в пылающей осенней листве",
            en: "Autumn-Ember Fox",
            v: "Fox pelt resolved into layered translucent autumn leaves. A majestic red fox standing alert with one paw raised, its dense fur rendered in fiery amber and crimson tipped with backlit gold, ears pricked and sharp watchful eyes catching the warm light. Preserve the depth and relative scale of the subjects.",
            style_preset_id: "cinematic",
            aesthetics_id: "cinematic",
            lighting_id: "golden",
            objects: [{"role": "hero_subject", "desc": "A majestic red fox standing alert with one paw raised, its dense fur rendered in fiery amber and crimson tipped with backlit gold, ears pricked and sharp watchful eyes catching the warm light.", "rect": {"x": 0.05, "y": 0.04, "w": 0.9, "h": 0.92}}],
            texts: [],
            palette: ["#E9DDD0", "#37221D", "#9D422C"],
            background: "Use #E9DDD0 as the dominant background tone. Fox pelt resolved into layered translucent autumn leaves.",
        },
        {
            ru: "Парящий самурайский шлем",
            en: "Floating Samurai Helmet",
            v: "Museum photograph of lacquer and fine woven cord. An ornate antique samurai kabuto helmet floating dead-centre, lacquered black iron with delicate gold inlay and intricate dragon engravings, a deep-red horsehair crest and curved menpo mask catching the dramatic rim light in museum-grade detail. Preserve the depth and relative scale of the subjects.",
            style_preset_id: "premium_luxury",
            aesthetics_id: "luxe",
            lighting_id: "backlit",
            objects: [{"role": "hero_subject", "desc": "An ornate antique samurai kabuto helmet floating dead-centre, lacquered black iron with delicate gold inlay and intricate dragon engravings, a deep-red horsehair crest and curved menpo mask catching the dramatic rim light in museum-grade detail.", "rect": {"x": 0.05, "y": 0.04, "w": 0.9, "h": 0.92}}],
            texts: [],
            palette: ["#171918", "#EDF0E9", "#95C7BB"],
            background: "Use #171918 as the dominant background tone. Museum photograph of lacquer and fine woven cord.",
        },
        {
            ru: "Богиня из цветущих лиан",
            en: "Goddess of Blooming Vines",
            v: "Botanical portrait in layered egg tempera. Botanical portrait based on a white Russian woman of 36 with wavy chestnut hair, her features formed by moss, petals and leaves. Preserve the depth and relative scale of the subjects.",
            style_preset_id: "surreal_concept",
            aesthetics_id: "organic",
            lighting_id: "godrays",
            objects: [{"role": "hero_subject", "desc": "Botanical portrait based on a white Russian woman of 36 with wavy chestnut hair, her features formed by moss, petals and leaves.", "rect": {"x": 0.05, "y": 0.04, "w": 0.9, "h": 0.92}}],
            texts: [],
            palette: ["#F1E8EA", "#382539", "#AA3867"],
            background: "Use #F1E8EA as the dominant background tone. Botanical portrait in layered egg tempera.",
        },
        {
            ru: "Хрустальный колибри",
            en: "Crystal Hummingbird",
            v: "Mineral facets casting coloured shadows on limestone. A single hummingbird hovering in mid-air, its body and outstretched blurred wings carved from faceted prismatic crystal that splits light into tiny scattered rainbows, glassy edges catching crisp highlights. Preserve the depth and relative scale of the subjects.",
            style_preset_id: "studio_3d_render",
            aesthetics_id: "dreamy",
            lighting_id: "studio",
            objects: [{"role": "hero_subject", "desc": "A single hummingbird hovering in mid-air, its body and outstretched blurred wings carved from faceted prismatic crystal that splits light into tiny scattered rainbows, glassy edges catching crisp highlights.", "rect": {"x": 0.05, "y": 0.04, "w": 0.9, "h": 0.92}}],
            texts: [],
            palette: ["#EBECE4", "#1C302D", "#247E72"],
            background: "Use #EBECE4 as the dominant background tone. Mineral facets casting coloured shadows on limestone.",
        },
        {
            ru: "Космонавт в океанской бездне",
            en: "Astronaut in the Deep",
            v: "Diver's-eye study of pressure, silt and isolated light. A white Russian female astronaut aged 37 with dark blonde hair tucked under her cap, suspended weightless in the deep, curved visor reflecting jellyfish and cold blue light. Preserve the depth and relative scale of the subjects.",
            style_preset_id: "cinematic",
            aesthetics_id: "cinematic",
            lighting_id: "lowkey",
            objects: [{"role": "hero_subject", "desc": "A white Russian astronaut aged 37 with dark blonde hair tucked under her cap, floating in a spacesuit with jellyfish reflected in the curved visor.", "rect": {"x": 0.05, "y": 0.04, "w": 0.9, "h": 0.92}}],
            texts: [],
            palette: ["#102E32", "#E9F1DF", "#B9D447"],
            background: "Use #102E32 as the dominant background tone. Diver's-eye study of pressure, silt and isolated light.",
        },
        {
            ru: "Лев из расплавленной лавы",
            en: "Molten-Lava Lion",
            v: "Basalt surface with narrow seams of molten orange. A powerful lion's head emerging from darkness, its full mane formed of cracking molten lava and rising embers, glowing orange fissures threading through obsidian-black skin, eyes burning like coals as sparks drift upward. Preserve the depth and relative scale of the subjects.",
            style_preset_id: "surreal_concept",
            aesthetics_id: "bold",
            lighting_id: "dramatic",
            objects: [{"role": "hero_subject", "desc": "A lion's head with obsidian skin fissured by orange light, a mane of cracking molten lava and coal-bright eyes.", "rect": {"x": 0.05, "y": 0.04, "w": 0.9, "h": 0.92}}],
            texts: [],
            palette: ["#181A21", "#F7EEE1", "#FF774B"],
            background: "Use #181A21 as the dominant background tone. Basalt surface with narrow seams of molten orange.",
        },
        {
            ru: "Журавль-оригами в тумане",
            en: "Origami Crane in Mist",
            v: "Folded paper visible against a soft field of mist. A single elegant white paper origami crane perched on a moss-covered grey stone, its crisp folded planes and sharp creases catching gentle morning light, casting soft delicate shadows. Preserve the depth and relative scale of the subjects.",
            style_preset_id: "editorial",
            aesthetics_id: "calm",
            lighting_id: "overcast",
            objects: [{"role": "hero_subject", "desc": "A white origami crane with crisp folded planes and sharp creases, perched on a mossy grey stone.", "rect": {"x": 0.05, "y": 0.04, "w": 0.9, "h": 0.92}}],
            texts: [],
            palette: ["#D4DDD3", "#203328", "#936139"],
            background: "Use #D4DDD3 as the dominant background tone. Folded paper visible against a soft field of mist.",
        },
    ],
    art_composition: [
        {
            ru: "Маяк и одинокая чайка",
            en: "Lighthouse and lone gull",
            v: "Coastal etching with a single pale opening in the sky. A weathered white lighthouse with a tarnished iron lantern room, peeling paint and a faint warm beam, perched atop dark wet basalt rocks slick with spray. Preserve the depth and relative scale of the subjects.",
            style_preset_id: "cinematic",
            aesthetics_id: "cinematic",
            lighting_id: "golden",
            objects: [{"role": "foreground_subject", "desc": "A weathered white lighthouse with peeling paint, an iron lantern room and a faint warm beam.", "rect": {"x": 0.24, "y": 0.3, "w": 0.16, "h": 0.55}}, {"role": "background_counterpoint", "desc": "A small grey-and-white gull with outstretched wings.", "rect": {"x": 0.7, "y": 0.42, "w": 0.09, "h": 0.26}}, {"role": "midground_accent", "desc": "A low, curling bank of sea mist.", "rect": {"x": 0.46, "y": 0.66, "w": 0.14, "h": 0.12}}],
            texts: [],
            palette: ["#13273B", "#F3EBDB", "#72C5D8"],
            background: "Use #13273B as the dominant background tone. Coastal etching with a single pale opening in the sky.",
        },
        {
            ru: "Чаепитие у дождливого окна",
            en: "Tea by the rainy window",
            v: "Intimate oil study on linen with droplets picked out in light. A steaming hand-thrown ceramic cup of dark tea on a worn wooden sill, a delicate curl of vapour rising and catching warm lamplight. Preserve the depth and relative scale of the subjects.",
            style_preset_id: "cinematic",
            aesthetics_id: "cinematic",
            lighting_id: "godrays",
            objects: [{"role": "foreground_subject", "desc": "A hand-thrown ceramic cup of dark tea with a delicate rising curl of steam.", "rect": {"x": 0.24, "y": 0.3, "w": 0.16, "h": 0.55}}, {"role": "background_counterpoint", "desc": "Soft amber silhouettes of distant windows and streetlamps.", "rect": {"x": 0.7, "y": 0.42, "w": 0.09, "h": 0.26}}, {"role": "midground_accent", "desc": "Glistening raindrops and narrow vertical rivulets on a window pane.", "rect": {"x": 0.46, "y": 0.66, "w": 0.14, "h": 0.12}}],
            texts: [],
            palette: ["#E9DDD0", "#37221D", "#9D422C"],
            background: "Use #E9DDD0 as the dominant background tone. Intimate oil study on linen with droplets picked out in light.",
        },
        {
            ru: "Путник на горном гребне",
            en: "Wanderer on the ridge",
            v: "Alpine panorama in layered cut-paper planes. A white Russian male hiker of 41 with short brown hair and beard, a small silhouette on a mountain ridge. Preserve the depth and relative scale of the subjects.",
            style_preset_id: "cinematic",
            aesthetics_id: "cinematic",
            lighting_id: "backlit",
            objects: [{"role": "foreground_subject", "desc": "A small silhouette of a white Russian hiker aged 41 with short brown hair and beard.", "rect": {"x": 0.24, "y": 0.3, "w": 0.16, "h": 0.55}}, {"role": "background_counterpoint", "desc": "A towering, sharp granite peak dusted with snow.", "rect": {"x": 0.7, "y": 0.42, "w": 0.09, "h": 0.26}}, {"role": "midground_accent", "desc": "A wind-scoured rocky ridge with thin streaks of snow and steep flanks.", "rect": {"x": 0.46, "y": 0.66, "w": 0.14, "h": 0.12}}],
            texts: [],
            palette: ["#D4DDD3", "#203328", "#936139"],
            background: "Use #D4DDD3 as the dominant background tone. Alpine panorama in layered cut-paper planes.",
        },
        {
            ru: "Лодка на рассветном озере",
            en: "Boat on the dawn lake",
            v: "Long-lens dawn photograph, low contrast and a clear horizon. A small weathered wooden rowboat drifting idle on still water, its faint expanding wake catching warm peach dawn light. Preserve the depth and relative scale of the subjects.",
            style_preset_id: "cinematic",
            aesthetics_id: "calm",
            lighting_id: "golden",
            objects: [{"role": "foreground_subject", "desc": "A small weathered wooden rowboat with a faint expanding wake.", "rect": {"x": 0.24, "y": 0.3, "w": 0.16, "h": 0.55}}, {"role": "background_counterpoint", "desc": "Layered silhouettes of dark forested mountains.", "rect": {"x": 0.7, "y": 0.42, "w": 0.09, "h": 0.26}}, {"role": "midground_accent", "desc": "A low ribbon of pale horizontal fog.", "rect": {"x": 0.46, "y": 0.66, "w": 0.14, "h": 0.12}}],
            texts: [],
            palette: ["#F1B794", "#33242E", "#88425B"],
            background: "Use #F1B794 as the dominant background tone. Long-lens dawn photograph, low contrast and a clear horizon.",
        },
        {
            ru: "Красный зонт в снегопаде",
            en: "Red umbrella in snowfall",
            v: "Telephoto snowfall compressing the figure and street. A white Russian woman of 39 with dark blonde hair tucked into her coat, under a crimson umbrella in snowfall. Preserve the depth and relative scale of the subjects.",
            style_preset_id: "cinematic",
            aesthetics_id: "cinematic",
            lighting_id: "dramatic",
            objects: [{"role": "foreground_subject", "desc": "A white Russian woman aged 39 with dark blonde hair tucked into her coat, holding a crimson umbrella.", "rect": {"x": 0.24, "y": 0.3, "w": 0.16, "h": 0.55}}, {"role": "background_counterpoint", "desc": "Bare black winter trees with snow-dusted branches.", "rect": {"x": 0.7, "y": 0.42, "w": 0.09, "h": 0.26}}, {"role": "midground_accent", "desc": "A grey wrought-iron lamppost with a dimly glowing glass globe.", "rect": {"x": 0.46, "y": 0.66, "w": 0.14, "h": 0.12}}],
            texts: [],
            palette: ["#EFE9D6", "#223153", "#D04537"],
            background: "Use #EFE9D6 as the dominant background tone. Telephoto snowfall compressing the figure and street.",
        },
        {
            ru: "Кит под лучом света",
            en: "Whale beneath the light shaft",
            v: "Submerged view with particulate detail only in the light shaft. A colossal humpback whale gliding gracefully through the water, its barnacled pectoral fins extended and pale grooved underside catching the light. Preserve the depth and relative scale of the subjects.",
            style_preset_id: "cinematic",
            aesthetics_id: "cinematic",
            lighting_id: "godrays",
            objects: [{"role": "foreground_subject", "desc": "A humpback whale with spread barnacled fins and a pale grooved underside.", "rect": {"x": 0.24, "y": 0.3, "w": 0.16, "h": 0.55}}, {"role": "background_counterpoint", "desc": "A lone scuba diver suspended weightlessly with limbs loosely bent.", "rect": {"x": 0.7, "y": 0.42, "w": 0.09, "h": 0.26}}, {"role": "midground_accent", "desc": "Glittering plankton and tiny upward-drifting bubbles.", "rect": {"x": 0.46, "y": 0.66, "w": 0.14, "h": 0.12}}],
            texts: [],
            palette: ["#102E32", "#E9F1DF", "#B9D447"],
            background: "Use #102E32 as the dominant background tone. Submerged view with particulate detail only in the light shaft.",
        },
        {
            ru: "Скамья под цветущей сакурой",
            en: "Bench under the cherry tree",
            v: "Woodblock spring landscape with uneven printed edges. An empty weathered wooden park bench with peeling green paint, sitting quietly amid scattered fallen blossom petals. Preserve the depth and relative scale of the subjects.",
            style_preset_id: "fine_art_painting",
            aesthetics_id: "dreamy",
            lighting_id: "golden",
            objects: [{"role": "foreground_subject", "desc": "An empty wooden park bench with peeling green paint.", "rect": {"x": 0.24, "y": 0.3, "w": 0.16, "h": 0.55}}, {"role": "background_counterpoint", "desc": "An old cherry tree with gnarled dark branches heavy with pink blossom.", "rect": {"x": 0.7, "y": 0.42, "w": 0.09, "h": 0.26}}, {"role": "midground_accent", "desc": "Loose pink cherry petals suspended mid-fall.", "rect": {"x": 0.46, "y": 0.66, "w": 0.14, "h": 0.12}}],
            texts: [],
            palette: ["#F1E8EA", "#382539", "#AA3867"],
            background: "Use #F1E8EA as the dominant background tone. Woodblock spring landscape with uneven printed edges.",
        },
        {
            ru: "Космонавт на алой пустоши",
            en: "Astronaut on red plains",
            v: "Wide desert plate with a very small figure for scale. A white Russian male astronaut of 42 with short fair hair, in a scuffed white spacesuit standing small on a barren plain, a long shadow on red dust. Preserve the depth and relative scale of the subjects.",
            style_preset_id: "cinematic",
            aesthetics_id: "cinematic",
            lighting_id: "daylight",
            objects: [{"role": "foreground_subject", "desc": "A white Russian astronaut aged 42 with short fair hair, in a scuffed white spacesuit.", "rect": {"x": 0.24, "y": 0.3, "w": 0.16, "h": 0.55}}, {"role": "background_counterpoint", "desc": "An immense luminous pale crescent planet.", "rect": {"x": 0.7, "y": 0.42, "w": 0.09, "h": 0.26}}, {"role": "midground_accent", "desc": "Scattered crimson boulders, wind-carved ridges and fine drifting dust.", "rect": {"x": 0.46, "y": 0.66, "w": 0.14, "h": 0.12}}],
            texts: [],
            palette: ["#181A21", "#F7EEE1", "#FF774B"],
            background: "Use #181A21 as the dominant background tone. Wide desert plate with a very small figure for scale.",
        },
        {
            ru: "Лиса в зимнем лесу",
            en: "Fox in the winter wood",
            v: "Winter wildlife in graphite and one restrained spot colour. A vivid russet fox standing alert with ears pricked and bushy tail low, its warm breath misting visibly in the freezing air. Preserve the depth and relative scale of the subjects.",
            style_preset_id: "cinematic",
            aesthetics_id: "organic",
            lighting_id: "golden",
            objects: [{"role": "foreground_subject", "desc": "A russet fox standing alert with ears pricked, bushy tail lowered and warm breath visible in the air.", "rect": {"x": 0.24, "y": 0.3, "w": 0.16, "h": 0.55}}, {"role": "background_counterpoint", "desc": "A receding stand of slender, pale birch trunks.", "rect": {"x": 0.7, "y": 0.42, "w": 0.09, "h": 0.26}}, {"role": "midground_accent", "desc": "Untouched powder snow draped over low branches and the ground.", "rect": {"x": 0.46, "y": 0.66, "w": 0.14, "h": 0.12}}],
            texts: [],
            palette: ["#DEE8EE", "#182C41", "#3468AD"],
            background: "Use #DEE8EE as the dominant background tone. Winter wildlife in graphite and one restrained spot colour.",
        },
        {
            ru: "Виолончелистка в пустом зале",
            en: "Cellist in the empty hall",
            v: "Concert-hall photograph with an amber pool on the stage. A white Russian female cellist of 36 with a brunette chignon in black concert dress, bow arm lit on stage. Preserve the depth and relative scale of the subjects.",
            style_preset_id: "cinematic",
            aesthetics_id: "cinematic",
            lighting_id: "spotlight",
            objects: [{"role": "foreground_subject", "desc": "A white Russian cellist aged 36 with a brunette chignon and black concert dress, drawing her bow.", "rect": {"x": 0.24, "y": 0.3, "w": 0.16, "h": 0.55}}, {"role": "background_counterpoint", "desc": "Receding rows of empty crimson velvet theatre seats.", "rect": {"x": 0.7, "y": 0.42, "w": 0.09, "h": 0.26}}, {"role": "midground_accent", "desc": "Fine dust motes tracing a narrow shaft of warm light.", "rect": {"x": 0.46, "y": 0.66, "w": 0.14, "h": 0.12}}],
            texts: [],
            palette: ["#332B29", "#F6EBDB", "#B98762"],
            background: "Use #332B29 as the dominant background tone. Concert-hall photograph with an amber pool on the stage.",
        },
    ],
    surreal_scene: [
        {
            ru: "Кит плывёт в облачном небе",
            en: "Whale in cloud sky",
            v: "Cloudscape in meticulous gouache, whale casting a cloud shadow. a colossal humpback whale gliding weightlessly through the air, its barnacled skin catching warm dawn light, vast pectoral fins spread like wings Preserve the depth and relative scale of the subjects.",
            style_preset_id: "surreal_concept",
            aesthetics_id: "dreamy",
            lighting_id: "godrays",
            objects: [{"role": "primary", "desc": "A colossal humpback whale with barnacled skin and vast pectoral fins spread like wings.", "rect": {"x": 0.3, "y": 0.1, "w": 0.4, "h": 0.62}}, {"role": "secondary", "desc": "Golden migrating birds streaming from the whale's flukes in a long tapering ribbon.", "rect": {"x": 0.04, "y": 0.55, "w": 0.34, "h": 0.4}}, {"role": "accent", "desc": "A tiny wooden rowboat carrying a single glowing lantern.", "rect": {"x": 0.5, "y": 0.16, "w": 0.4, "h": 0.34}}],
            texts: [],
            palette: ["#DEE8EE", "#182C41", "#3468AD"],
            background: "Use #DEE8EE as the dominant background tone. Cloudscape in meticulous gouache, whale casting a cloud shadow.",
        },
        {
            ru: "Дверь посреди пустыни",
            en: "Doorway in the desert",
            v: "Architectural still life, desert door casting an impossible shadow. a solitary weathered antique wooden door standing open and unsupported in the middle of the dunes, its faded paint peeling Preserve the depth and relative scale of the subjects.",
            style_preset_id: "surreal_concept",
            aesthetics_id: "cinematic",
            lighting_id: "golden",
            objects: [{"role": "primary", "desc": "A freestanding antique wooden door, ajar, with peeling paint.", "rect": {"x": 0.3, "y": 0.1, "w": 0.4, "h": 0.62}}, {"role": "secondary", "desc": "A torrent of clear turquoise water gushing through the doorway.", "rect": {"x": 0.04, "y": 0.55, "w": 0.34, "h": 0.4}}, {"role": "accent", "desc": "Silver fish leaping through the cascade.", "rect": {"x": 0.5, "y": 0.16, "w": 0.4, "h": 0.34}}],
            texts: [],
            palette: ["#F3C54F", "#28201D", "#95391F"],
            background: "Use #F3C54F as the dominant background tone. Architectural still life, desert door casting an impossible shadow.",
        },
        {
            ru: "Чаепитие на спине черепахи",
            en: "Tea party on a turtle",
            v: "Natural-history plate with tiny porcelain details. an ancient giant tortoise with a moss-covered domed shell, wading slowly through the shallow lake, deeply wrinkled and serene Preserve the depth and relative scale of the subjects.",
            style_preset_id: "surreal_concept",
            aesthetics_id: "cozy",
            lighting_id: "lowkey",
            objects: [{"role": "primary", "desc": "An ancient, deeply wrinkled giant tortoise with a moss-covered domed shell.", "rect": {"x": 0.3, "y": 0.1, "w": 0.4, "h": 0.62}}, {"role": "secondary", "desc": "A miniature porcelain tea set with steaming cups and a tilted brass chandelier balanced on the shell.", "rect": {"x": 0.04, "y": 0.55, "w": 0.34, "h": 0.4}}, {"role": "accent", "desc": "A loose swarm of glowing fireflies.", "rect": {"x": 0.5, "y": 0.16, "w": 0.4, "h": 0.34}}],
            texts: [],
            palette: ["#D4DDD3", "#203328", "#936139"],
            background: "Use #D4DDD3 as the dominant background tone. Natural-history plate with tiny porcelain details.",
        },
        {
            ru: "Лестница в перевёрнутый океан",
            en: "Stairs to an upside-down ocean",
            v: "One-point staircase aligned to an inverted tidal horizon. a spiral white marble staircase rising from the meadow and dissolving upward into the hanging inverted ocean Preserve the depth and relative scale of the subjects.",
            style_preset_id: "surreal_concept",
            aesthetics_id: "dreamy",
            lighting_id: "highkey",
            objects: [{"role": "primary", "desc": "A spiral white marble staircase whose upper steps dissolve into water.", "rect": {"x": 0.3, "y": 0.1, "w": 0.4, "h": 0.62}}, {"role": "secondary", "desc": "Translucent luminous jellyfish with long trailing tendrils.", "rect": {"x": 0.04, "y": 0.55, "w": 0.34, "h": 0.4}}, {"role": "accent", "desc": "A slender deer climbing the staircase with its gaze lifted.", "rect": {"x": 0.5, "y": 0.16, "w": 0.4, "h": 0.34}}],
            texts: [],
            palette: ["#13273B", "#F3EBDB", "#72C5D8"],
            background: "Use #13273B as the dominant background tone. One-point staircase aligned to an inverted tidal horizon.",
        },
        {
            ru: "Город в стеклянном пузыре",
            en: "City in a glass bubble",
            v: "Hand-blown glass with a miniature city refracted through it. a delicate translucent soap bubble with rainbow sheen sliding across its curved surface, glowing softly from within Preserve the depth and relative scale of the subjects.",
            style_preset_id: "surreal_concept",
            aesthetics_id: "cinematic",
            lighting_id: "backlit",
            objects: [{"role": "primary", "desc": "A translucent soap bubble with a rainbow sheen and a soft inner glow.", "rect": {"x": 0.3, "y": 0.1, "w": 0.4, "h": 0.62}}, {"role": "secondary", "desc": "A miniature city of crooked golden towers with twinkling windows inside the bubble.", "rect": {"x": 0.04, "y": 0.55, "w": 0.34, "h": 0.4}}, {"role": "accent", "desc": "A weathered stone hand balancing the bubble on an outstretched fingertip.", "rect": {"x": 0.5, "y": 0.16, "w": 0.4, "h": 0.34}}],
            texts: [],
            palette: ["#EBECE4", "#1C302D", "#247E72"],
            background: "Use #EBECE4 as the dominant background tone. Hand-blown glass with a miniature city refracted through it.",
        },
        {
            ru: "Дерево с планетами вместо плодов",
            en: "Tree bearing planets",
            v: "Botanical engraving with planetary fruit at varied distances. a gnarled ancient tree with twisting bark growing on a small floating island, its branches heavy with ripe glowing planets instead of fruit Preserve the depth and relative scale of the subjects.",
            style_preset_id: "surreal_concept",
            aesthetics_id: "cinematic",
            lighting_id: "spotlight",
            objects: [{"role": "primary", "desc": "An ancient tree with twisted bark and ripe glowing planets growing from its branches.", "rect": {"x": 0.3, "y": 0.1, "w": 0.4, "h": 0.62}}, {"role": "secondary", "desc": "A cracked-open planet whose interior reveals a swirling miniature galaxy.", "rect": {"x": 0.04, "y": 0.55, "w": 0.34, "h": 0.4}}, {"role": "accent", "desc": "A child reaching upward from a ladder of stacked weathered books.", "rect": {"x": 0.5, "y": 0.16, "w": 0.4, "h": 0.34}}],
            texts: [],
            palette: ["#20203E", "#F1E5FE", "#B490FF"],
            background: "Use #20203E as the dominant background tone. Botanical engraving with planetary fruit at varied distances.",
        },
        {
            ru: "Кит-аэростат над затопленным городом",
            en: "Airship-whale over a flooded city",
            v: "Airborne whale over flooded concrete in cinematic morning haze. a translucent glass whale rigged like a floating airship with brass fittings and rope rigging, drifting low over the water Preserve the depth and relative scale of the subjects.",
            style_preset_id: "surreal_concept",
            aesthetics_id: "cinematic",
            lighting_id: "overcast",
            objects: [{"role": "primary", "desc": "A translucent glass whale airship with brass fittings and rope rigging.", "rect": {"x": 0.3, "y": 0.1, "w": 0.4, "h": 0.62}}, {"role": "secondary", "desc": "A glass greenhouse dome suspended from the whale's belly and filled with lush plants.", "rect": {"x": 0.04, "y": 0.55, "w": 0.34, "h": 0.4}}, {"role": "accent", "desc": "Soft, broken reflections of the whale and rooftops in water.", "rect": {"x": 0.5, "y": 0.16, "w": 0.4, "h": 0.34}}],
            texts: [],
            palette: ["#263328", "#F5EDC8", "#CBB455"],
            background: "Use #263328 as the dominant background tone. Airborne whale over flooded concrete in cinematic morning haze.",
        },
        {
            ru: "Человек-облако на скамейке",
            en: "Cloud-headed figure on a bench",
            v: "Still park photograph, cloud as the figure's head. a lone figure in a vintage tailored suit seated calmly on a bench, with a swirling dark thunderstorm cloud where the head should be Preserve the depth and relative scale of the subjects.",
            style_preset_id: "surreal_concept",
            aesthetics_id: "cinematic",
            lighting_id: "dramatic",
            objects: [{"role": "primary", "desc": "A figure in a vintage tailored suit with a dark swirling thundercloud in place of its head.", "rect": {"x": 0.3, "y": 0.1, "w": 0.4, "h": 0.62}}, {"role": "secondary", "desc": "A wet wrought-iron bench with ornate scrollwork.", "rect": {"x": 0.04, "y": 0.55, "w": 0.34, "h": 0.4}}, {"role": "accent", "desc": "A narrow vertical column of softly falling rain.", "rect": {"x": 0.5, "y": 0.16, "w": 0.4, "h": 0.34}}],
            texts: [],
            palette: ["#D7D1E6", "#302644", "#72529B"],
            background: "Use #D7D1E6 as the dominant background tone. Still park photograph, cloud as the figure's head.",
        },
        {
            ru: "Кит из оригами и лунный свет",
            en: "Origami whale and moonlight",
            v: "Creased paper whale in a nocturnal silver-gelatin landscape. an enormous origami whale folded from yellowed old maps, its translucent paper body glowing softly from within with captured moonlight Preserve the depth and relative scale of the subjects.",
            style_preset_id: "surreal_concept",
            aesthetics_id: "dreamy",
            lighting_id: "backlit",
            objects: [{"role": "primary", "desc": "An enormous origami whale folded from yellowed maps, with a glow visible through its paper.", "rect": {"x": 0.3, "y": 0.1, "w": 0.4, "h": 0.62}}, {"role": "secondary", "desc": "A luminous full moon nestled inside the paper whale.", "rect": {"x": 0.04, "y": 0.55, "w": 0.34, "h": 0.4}}, {"role": "accent", "desc": "Small folded paper birds peeling away from the whale's fins.", "rect": {"x": 0.5, "y": 0.16, "w": 0.4, "h": 0.34}}],
            texts: [],
            palette: ["#171918", "#EDF0E9", "#95C7BB"],
            background: "Use #171918 as the dominant background tone. Creased paper whale in a nocturnal silver-gelatin landscape.",
        },
        {
            ru: "Музыкант с виолончелью из воды",
            en: "Cellist of liquid water",
            v: "Stage photograph with a translucent instrument flowing onto the floor. A white Russian male cellist of 42 with short ash-brown hair and a trim beard, playing a cello made of flowing water. Preserve the depth and relative scale of the subjects.",
            style_preset_id: "surreal_concept",
            aesthetics_id: "luxe",
            lighting_id: "dramatic",
            objects: [{"role": "primary", "desc": "White Russian cellist aged 42 with short ash-brown hair and a trim beard, playing a cello made of flowing water.", "rect": {"x": 0.3, "y": 0.1, "w": 0.4, "h": 0.62}}, {"role": "secondary", "desc": "Silver fish leaping from the liquid cello.", "rect": {"x": 0.04, "y": 0.55, "w": 0.34, "h": 0.4}}, {"role": "accent", "desc": "A sheet music stand with pages dissolving into pale moths.", "rect": {"x": 0.5, "y": 0.16, "w": 0.4, "h": 0.34}}],
            texts: [],
            palette: ["#F1E8EA", "#382539", "#AA3867"],
            background: "Use #F1E8EA as the dominant background tone. Stage photograph with a translucent instrument flowing onto the floor.",
        },
    ],
};

// The section artwork is also a selectable design. Appending it preserves the
// indices of the ten existing variants in the editor and their preview names.
import {artworkId, templateScenes} from "./_template_scenes.js";

const SECTION_COVER_SCENES = {
    "youtube_thumbnail": "Widescreen cinematic video cover: a short-haired white Russian cinematographer in his thirties holds a large split diopter directly in front of one eye. Half his face in hot vermilion and the other in icy blue. Central close crop with a dark studio on either side, face and lens tack sharp. No lettering.",
    "ad_poster": "An orange lacquer chair balanced on one leg against fuchsia seamless paper. Long diagonal studio shadow. A minimal and witty furniture campaign. Square 1:1, one finished image for a design catalogue. No captions, mockup frame, badges or watermarks.",
    "social_post": "Fashion quarterly cover portrait. White Russian woman aged 32, platinum finger waves, black sculptural off-shoulder dress, bare collarbone, small silver earring, direct gaze and warm grey backdrop. Compose with generous headroom like a magazine cover. Square 1:1, one finished image for a design catalogue. No captions, mockup frame, badges or watermarks.",
    "web_banner": "Cobalt transparent acrylic interface panes staggered in deep perspective over a pale cream surface. One small orange gesture and broad left margin. Graphic technology campaign. Square 1:1, one finished image for a design catalogue. No captions, mockup frame, badges or watermarks.",
    "book_cover": "A folded ivory paper staircase carved through an upright oxblood clothbound book. Tactile bookbinding detail, directional raking light, isolated on deep claret. Square 1:1, one finished image for a design catalogue. No captions, mockup frame, badges or watermarks.",
    "logo": "A single two-colour identity mark: two interlocking paper loops cut from persimmon and graphite stock creating a perfectly legible square counter. Overhead on limestone. Square 1:1, one finished image for a design catalogue. No captions, mockup frame, badges or watermarks.",
    "music_cover": "A translucent plum vinyl record partly slips out of a brushed-silver sleeve. A flash reflection makes a sharp crescent through the grooves. Close cropped underground record artwork. Square 1:1, one finished image for a design catalogue. No captions, mockup frame, badges or watermarks.",
    "product_card": "A single jade glazed refill bottle with an offset black pump on a frosted pale green glass shelf. Carefully controlled highlights, precise contact shadow, premium catalogue still life. Square 1:1, one finished image for a design catalogue. No captions, mockup frame, badges or watermarks.",
    "packaging_label": "A stack of three folded cosmetic cartons in persimmon, cream and forest green, crisp die cuts and embossed blind circles, no brands. Architectural packaging photograph. Square 1:1, one finished image for a design catalogue. No captions, mockup frame, badges or watermarks.",
    "merch_print": "Close-up of inked scarlet and cream linocut of a running wolf on washed charcoal cotton. Clear graphic contour, fine thread texture visible across the print. Square 1:1, one finished image for a design catalogue. No captions, mockup frame, badges or watermarks.",
    "material_typography": "A single sculptural uppercase Cyrillic letter Ж in translucent aquamarine glass, one edge wrapped in hammered brass. Bold geometric silhouette with physically accurate caustic on aubergine board. Square 1:1, one finished image for a design catalogue. No captions, mockup frame, badges or watermarks.",
    "neon_sign": "A hand-bent tubular neon arrow in mandarin orange and ice blue, mounted on glossy dark petrol tiles. Realistic wiring and ceramic supports; dusk reflected in enamel. Square 1:1, one finished image for a design catalogue. No captions, mockup frame, badges or watermarks.",
    "food_typography_ad": "Giant sculptural Cyrillic letter О carved from a blood orange, pulp glistening, peel curling onto matte lilac surface. Frontal graphic fruit advertisement, hard side sun. Square 1:1, one finished image for a design catalogue. No captions, mockup frame, badges or watermarks.",
    "logo_emblem": "An original circular brass die engraved with a swallow crossing a rising sun. Beside it a single blind impression on indigo cotton-rag paper. Strong balanced stamp design. Square 1:1, one finished image for a design catalogue. No captions, mockup frame, badges or watermarks.",
    "logo_mascot": "A quick-witted auburn fox mascot carrying a small espresso cup, one eyebrow raised, cut-paper graphic in rust, turquoise and cream. Simple ownable silhouette. Square 1:1, one finished image for a design catalogue. No captions, mockup frame, badges or watermarks.",
    "art_hero": "Museum close-up of a white Russian woman's face aged 38 with short waves, sculpted in translucent smoke-coloured glass with one internal gold leaf seam. Rich near-black backdrop. Square 1:1, one finished image for a design catalogue. No captions, mockup frame, badges or watermarks.",
    "art_composition": "A tiny red sail at the mouth of a misty river framed by a foreground branch and distant slate cliffs. Layered Japanese woodblock print on warm paper. Square 1:1, one finished image for a design catalogue. No captions, mockup frame, badges or watermarks.",
    "surreal_scene": "An open cobalt umbrella floating upside down in a pale peach sky, carrying a miniature green island with one cypress. Its perfect shadow falls onto a distant pink salt flat. Meticulous dreamlike painted realism. Square 1:1, one finished image for a design catalogue. No captions, mockup frame, badges or watermarks.",
    "cultural_poster": "A conceptual gallery poster photographed straight on. A single arch made from folded vermilion paper casts the shadow of a theatre curtain across warm cream paper. Precise cut paper, directional light, a sharply defined generous margin. Square finished artwork, no writing."
};
const SECTION_COVER_SUBJECTS = {
    youtube_thumbnail: "A short-haired white Russian cinematographer in his thirties holding a large split diopter in front of one eye; one side of his face is hot vermilion and the other icy blue.",
    ad_poster: "One orange lacquer chair balanced on one leg, casting a long diagonal shadow.",
    social_post: "A white Russian woman aged 32 with platinum finger waves, a sculptural black off-shoulder dress, bare collarbone, a small silver earring and a direct gaze.",
    web_banner: "Staggered cobalt transparent acrylic interface panes with a small orange accent.",
    book_cover: "An upright oxblood clothbound book with a folded ivory paper staircase carved through its pages.",
    logo: "Two interlocking paper loops in persimmon and graphite forming a crisp square counter.",
    music_cover: "A translucent plum vinyl record partly removed from a brushed-silver sleeve, with a bright crescent across its grooves.",
    product_card: "A jade-glazed refill bottle with an offset black pump, clean contours and a controlled specular highlight.",
    packaging_label: "Three folded cosmetic cartons in persimmon, cream and forest green, with crisp die cuts and blind-embossed circles.",
    merch_print: "A scarlet-and-cream linocut of a running wolf printed on washed charcoal cotton, with fine thread texture visible through the ink.",
    material_typography: "A sculptural uppercase Cyrillic Ж in translucent aquamarine glass with one edge wrapped in hammered brass.",
    neon_sign: "A hand-bent mandarin-orange and ice-blue neon arrow with visible wiring and ceramic supports.",
    food_typography_ad: "A sculptural Cyrillic О carved from a blood orange, with glistening pulp and curling peel.",
    logo_emblem: "A circular brass die engraved with a swallow crossing a rising sun, alongside a crisp blind impression of the same mark.",
    logo_mascot: "A cut-paper auburn fox mascot carrying an espresso cup, one eyebrow raised, in rust, turquoise and cream.",
    art_hero: "A translucent smoke-glass sculpture of a white Russian woman's face, aged 38 with short waves and a single internal gold-leaf seam.",
    art_composition: "A tiny red sail at a river mouth, framed by a foreground branch and distant slate cliffs.",
    surreal_scene: "An upside-down open cobalt umbrella carrying a miniature green island with one cypress.",
    cultural_poster: "An arch of folded vermilion paper casting the distinct silhouette of a theatre curtain.",
};
for (const [layoutId, scene] of Object.entries(SECTION_COVER_SCENES)) {
    const rect = { x: 0, y: 0, w: 1, h: 1 };
    const subject = SECTION_COVER_SUBJECTS[layoutId];
    LAYOUT_BRIEFS[layoutId].push({
        ru: "Обложка раздела", en: "Section cover", v: scene,
        sectionCover: true, coverAspect: layoutId === "youtube_thumbnail" ? "16x9" : "1x1",
        coverBlocks: [{ type: "obj", role: "section_artwork", rect, desc_en: subject }],
        objects: [{ role: "section_artwork", rect, desc: subject }], texts: [],
    });
}


// ── Localization ───────────────────────────────────────────────────────────── //
for (const [layoutId, variants] of Object.entries(LAYOUT_BRIEFS)) {
    variants.forEach((brief, index) => {
        const pair = templateScenes[artworkId(layoutId, brief, index)];
        if (pair) [brief.scene, brief.sceneBackground] = pair;
    });
}

const I18N = {
    en: {
        clear: "Clear all", mp_label: "MP",
        add_text: "+ Text", add_obj: "+ Object",
        reference: "Underlay", clear_ref: "Remove underlay", cancel: "Cancel", save: "Save",
        card_template: "Layout", layout_preset: "Layout template",
        layout_none: "— pick a template —",
        card_style: "Style",
        visual_style: "Visual style",
        tip_visual_style: "Pick a complete visual style — art style, lighting, mood and palette at once. It instantly recolours the canvas; you can still fine-tune everything below.",
        visual_style_hint: "A complete look in one click (art style + palette) — recolours the canvas; refine the details below.",
        hld: "Main idea", resize_idea: "Drag to resize the prompt, or use the up and down arrow keys.", aesthetics: "Mood & vibe",
        lighting: "Lighting", art_style: "Art style",
        image_palette: "Image colors (up to {n})", background: "Background", add_color: "Add color",
        lighting_colors: "Lighting colors (up to {n})", background_colors: "Background colors (up to {n})",
        hld_hint: "One sentence describing the whole image — the model leans on this most. E.g. a bold summer-sale poster for a sneaker brand.",
        hld_stale_note: "The layers no longer match this idea (a layer was removed or its text changed), so the scene sentence is now written from the layers — see the JSON prompt below.",
        aesthetics_hint: "The overall feel in a few words. Example: bold and punchy, calm and minimal, retro, luxurious. Safe to leave blank.",
        lighting_hint: "How the scene is lit. Example: bright daylight, soft studio light, moody shadows, neon glow. Safe to leave blank.",
        art_style_hint: "Shown for every image type except Photo — the drawing/rendering style. Example: flat vector, watercolor, low-poly 3D, bold poster graphics.",
        image_palette_hint: "Optional palette the whole image sticks to — add up to {n} colors. Leave empty to let Ideogram choose.",
        lighting_colors_hint: "Up to {n} colors that tint the light (folded into the lighting description). Empty = neutral light.",
        background_colors_hint: "Up to {n} colors the background sticks to (folded into the background description). Empty = Ideogram chooses.",
        background_hint: "What sits behind everything — the backdrop behind your text and objects. Example: smooth orange-to-pink gradient, blurred city street, dark marble. Leave empty for a plain background.",
        block_text_title: "Text block", block_obj_title: "Object",
        text_literal: "Text (rendered literally)",
        text_options: "Advanced", object_options: "Advanced",
        font_preset: "Text style",
        weight: "Weight", case: "Case", text_color: "Text color", outline_color: "Outline color", plate_color: "Plate color",
        legibility: "Legibility", leg_outline: "Outline", leg_block: "Plate",
        visual_only: "Manual text (visual-only — empty placeholder for a hand overlay)",
        override: "Extra description (override, appended last)",
        block_palette: "Block palette (up to {n})", desc_preview: "Final description",
        obj_desc: "Description",
        select_block: "Select a block on the canvas, or add a new one (+ Text / + Object).",
        visual_only_preview: "(visual-only) this area becomes an empty placeholder — add the text by hand in Figma/Photoshop.",
        export_btn: "⬇ Export", import_btn: "⬆ Import",
        import_done: "Imported: {n}", import_empty: "No valid presets in the file",
        custom_tag: "custom",
        // Mirrors the shared launcher so the pack never carries two names for
        // the same control (js/_theme.js owns the wording).
        empty_hint: "Open the interface to start", edit_btn: getOpenInterfaceLabel("en"),
        badge_text: "Text", badge_obj: "Object", bbox_label: "bbox [y,x,y,x]",
        tip_add_text: "Drops a new text block on the canvas — type the words you want printed on the image.",
        tip_add_obj: "Adds an object block — describe a thing to place in the scene, like a product or icon.",
        tip_duplicate: "Makes an exact copy of the selected block, so you can reuse it without starting over (Ctrl+D).",
        tip_delete: "Removes the block you've selected from the canvas. Other blocks stay untouched.",
        tip_clear: "Wipes every block and starts you with a clean, empty canvas.",
        tip_undo: "Undo the last change (Ctrl+Z).",
        tip_redo: "Redo the undone change (Ctrl+Shift+Z or Ctrl+Y).",
        tip_language: "Switches the interface and new blocks between Russian and English — pick what you're comfy with.",
        tip_aspect: "Sets the shape of your image — wide, tall, or square — to match where it'll be used.",
        tip_megapixels: "Slide to set how detailed the final image is — higher means sharper but a bit slower.",
        tip_reference: "Upload a picture to show faintly behind the canvas, so you can trace your layout over it.",
        tip_clear_ref: "Removes the faint reference picture from behind the canvas.",
        tip_cancel: "Closes the editor and throws away any changes you made here.",
        tip_save: "Saves your design back to the node and closes the editor — your work is kept.",
        tip_layout_preset: "Pick a ready-made layout to drop in text and object blocks with a matching aspect ratio and background.",
        tip_add_color: "Add a color: opens the color picker so you can pin one more shade to this palette.",
        tip_palette_swatch: "Click a color to remove it from the palette.",
        tip_obj_desc: "Describe what this graphic shows — e.g. a smiling sneaker, a coffee cup. Ideogram draws it here.",
        tip_text_literal: "Type the exact words you want to appear — these letters are drawn on the image as-is.",
        tip_font_preset: "The text style — the lettering's typographic character. Ideogram can't use a typeface by name, so this sets a type DESCRIPTION (the real lever). Set weight, case and color below.",
        tip_weight: "How thick the letters look — from delicate Thin up to chunky Bold.",
        tip_case: "How the letters are cased: as you typed, ALL CAPS, or Title Style.",
        tip_text_color: "Pick the color of these letters — tap the swatch to choose any shade.",
        tip_outline_color: "The color of the outline around the letters.",
        tip_plate_color: "The color of the solid plate behind the text.",
        tip_leg_outline: "Adds an outline around the letters so they stand out on busy backgrounds. Pick its color below.",
        tip_leg_block: "Puts the text on a solid color plate behind it, like a sticker. Pick its color below.",
        tip_visual_only: "Leaves this spot blank so you can drop the text in by hand later in Figma or Photoshop.",
        tip_override: "Add any extra wording for this block — it's tacked on at the very end of the description.",
        tip_preset_prompt: "The exact prompt text this preset feeds the model. Edit it freely — the selector above flips to “Custom” the moment you change it.",
        tip_style_prompt: "The style's look in words (art-style or photo description) — the prose the model reads. Editing it makes a custom look and unlinks the preset.",
        tip_font_prompt: "The lettering description Ideogram actually reads. Edit it to fine-tune the type look; the font selector above flips to “Custom”.",
        tip_block_palette: "Set the colors just for this block — add a few swatches with the ＋ button.",
        tip_edit_design: "Opens the full editor so you can add text, objects, and tweak the whole design.",
        tip_dims_pill: "Shows the final image size in pixels (width × height). Just a hint — nothing to click.",
        tip_node_canvas: "A live preview of your design. Double-click anywhere here to open the editor.",
        tip_block_rect: "A block on the canvas — click to select, drag to move, double-click to edit its text, Alt+drag to clone it.",
        tip_resize_handle: "Drag a corner or edge to resize the selected block.",
        opt_none: "(none)", opt_custom: "Custom…",
        layers_title: "Layers", layers_empty: "No layers yet — add text or an object below.",
        layer_untitled: "(untitled)", layout_settings: "Layout settings",
        align_left:"Left", align_center:"Center", align_right:"Right",
        json_prompt: "JSON prompt", copy: "Copy", copied: "Copied!",
        tip_copy_json: "Copy the ready JSON prompt to the clipboard.",
        json_edit: "Edit", json_done: "Done",
        tip_json_edit: "Edit or paste an Ideogram JSON prompt here: the artboard follows it as you type. Ctrl+V with a JSON prompt anywhere in the editor does the same.",
        json_applied: "Layout updated from the prompt.",
        json_invalid: "Not an Ideogram JSON prompt yet — the layout waits.",
        object_preset: "Object preset",
        tip_object_preset: "Choose a card to replace this layer’s description and keep its size and position.",
        card_auto: "Auto layout", auto_idea: "Your idea",
        auto_idea_ph: "Describe the image in plain words — the model writes the Ideogram JSON and lays the blocks out for you.",
        auto_generate: "Generate layout", auto_from_image: "Read from image",
        auto_running: "Generating...", auto_reading: "Reading the image...",
        auto_need_idea: "Type an idea first.", auto_need_ref: "Pick a reference image first (Reference, above).",
        auto_applied: "Layout built — drag the blocks to adjust.",
        auto_unparsed: "The model did not return a usable caption. Try again.",
        auto_failed: "Failed: {msg}",
        tip_auto_card: "Describe the image, or read an existing one, and the model writes an Ideogram 4 caption. Its elements carry bounding boxes, so the result lands on the artboard as editable blocks.",
        tip_auto_from_image: "Uses the reference image above: the model reconstructs its layout, objects, text and style as an editable design.",
        auto_bigger: "Bigger model (Qwen 4B)",
        tip_auto_bigger: "On: Qwen 4B writes the caption — better structure and layouts. Off: Qwen 2B, faster and half the VRAM. The same switch as 'bigger model' on the node; it also drives the node's Prompt mode.",
        card_design: "Design preset", design_saved: "Saved designs", design_load: "— load a design —",
        design_apply: "↻ Load", design_save: "💾 Save", design_name_prompt: "Design name:",
        tip_design_card: "Save, load, export and import the WHOLE design — layout, style, objects, text and prompt tweaks — as one reusable preset stored in the node folder.",
        tip_design_load: "Pick one of your saved designs, then press Load to drop it onto the canvas.",
        tip_design_apply: "Load the selected saved design — replaces everything currently on the canvas.",
        tip_design_save: "Save the current design as a named preset in the node folder.",
        tip_design_export: "Download the current design as a JSON file to back it up or share it.",
        tip_design_import: "Load design JSON file(s) from your computer into your saved designs.",
        tip_design_delete: "Delete the selected saved design from the node folder.",
        design_delete_confirm: "Delete this saved design?",
        clear_confirm: "Clear the whole design? Blocks, style, background and colors will all be reset.",
        tip_layers: "Your blocks as a stack — the top of the list is the front of the image.",
        tip_layer_row: "Click to select; drag up/down to change overlap. Higher = closer to the front.",
        tip_layer_up: "Move one step toward the front.",
        tip_layer_down: "Move one step toward the back.",
    },
    ru: {
        clear: "Очистить всё", mp_label: "МП",
        add_text: "+ Текст", add_obj: "+ Объект",
        reference: "Подложка", clear_ref: "Удалить подложку", cancel: "Отмена", save: "Сохранить",
        card_template: "Макет", layout_preset: "Шаблон-лейаут",
        layout_none: "— выберите шаблон —",
        card_style: "Стиль",
        visual_style: "Визуальный стиль",
        tip_visual_style: "Выберите целиком визуальный стиль — художественный стиль, свет, настроение и палитра сразу. Канвас мгновенно перекрашивается; ниже всё можно донастроить.",
        visual_style_hint: "Готовый визуальный стиль одним кликом (худ. стиль + палитра) — перекрашивает канвас; детали правьте ниже.",
        hld: "Главная идея", resize_idea: "Потяните, чтобы изменить высоту промпта, или воспользуйтесь стрелками вверх и вниз.", aesthetics: "Настроение и вайб",
        lighting: "Освещение", art_style: "Художественный стиль",
        image_palette: "Цвета изображения (до {n})", background: "Фон", add_color: "Добавить цвет",
        lighting_colors: "Цвета освещения (до {n})", background_colors: "Цвета фона (до {n})",
        hld_hint: "Одно предложение про всю картинку — модель опирается на него сильнее всего. Например: яркий постер летней распродажи кроссовок.",
        hld_stale_note: "Слои больше не совпадают с этой идеей (слой удалён или изменён его текст), поэтому описание сцены теперь собирается из слоёв — см. JSON-промпт ниже.",
        aesthetics_hint: "Общее ощущение в паре слов. Например: дерзко и сочно, спокойно и минимально, ретро, премиально. Можно оставить пустым.",
        lighting_hint: "Как освещена сцена. Например: яркий дневной свет, мягкий студийный, драматичные тени, неоновое свечение. Можно оставить пустым.",
        art_style_hint: "Показывается для всех типов, кроме «Фото» — стиль отрисовки. Например: плоский вектор, акварель, low-poly 3D, плакатная графика.",
        image_palette_hint: "Необязательная палитра, которой держится вся картинка — до {n} цветов. Оставьте пустым — Ideogram подберёт сам.",
        lighting_colors_hint: "До {n} цветов, которыми подкрашен свет (вшиваются в описание освещения). Пусто — нейтральный свет.",
        background_colors_hint: "До {n} цветов, которых держится фон (вшиваются в описание фона). Пусто — Ideogram подберёт сам.",
        background_hint: "Что находится позади всего — задний фон под текстом и объектами. Например: плавный градиент из оранжевого в розовый, размытая улица, тёмный мрамор. Пусто — простой фон.",
        block_text_title: "Текстовый блок", block_obj_title: "Объект",
        text_literal: "Текст (рендерится буква-в-букву)",
        text_options: "Дополнительно", object_options: "Дополнительно",
        font_preset: "Стиль текста",
        weight: "Вес", case: "Регистр", text_color: "Цвет текста", outline_color: "Цвет обводки", plate_color: "Цвет плашки",
        legibility: "Читаемость", leg_outline: "Обводка", leg_block: "Плашка",
        visual_only: "Текст вручную (пустая плашка под ручной оверлей)",
        override: "Доп. описание (добавляется в конец)",
        block_palette: "Палитра блока (до {n})", desc_preview: "Итоговое описание для модели:",
        obj_desc: "Описание",
        select_block: "Выберите блок на холсте или добавьте новый (+ Текст / + Объект).",
        visual_only_preview: "(visual-only) область станет пустой плашкой без текста — добавьте надпись вручную в Figma/Photoshop.",
        export_btn: "⬇ Экспорт", import_btn: "⬆ Импорт",
        import_done: "Импортировано: {n}", import_empty: "В файле нет валидных пресетов",
        custom_tag: "свой",
        empty_hint: "Откройте интерфейс, чтобы начать", edit_btn: getOpenInterfaceLabel("ru"),
        badge_text: "Текст", badge_obj: "Объект", bbox_label: "рамка [y,x,y,x]",
        tip_add_text: "Добавляет на холст новый текстовый блок — впишите слова, которые должны быть на картинке.",
        tip_add_obj: "Добавляет блок-объект — опишите предмет для сцены, например товар или иконку.",
        tip_duplicate: "Делает точную копию выбранного блока, чтобы не создавать его заново (Ctrl+D).",
        tip_delete: "Удаляет выбранный блок с холста. Остальные блоки остаются на месте.",
        tip_clear: "Стирает все блоки и даёт чистый пустой холст для нового старта.",
        tip_undo: "Отменить последнее изменение (Ctrl+Z).",
        tip_redo: "Вернуть отменённое изменение (Ctrl+Shift+Z или Ctrl+Y).",
        tip_language: "Переключает интерфейс и новые блоки между русским и английским — выберите удобный.",
        tip_aspect: "Задаёт форму картинки — широкую, высокую или квадрат — под место, где она будет.",
        tip_megapixels: "Ползунком задаёте детализацию картинки — больше значит чётче, но чуть дольше.",
        tip_reference: "Загрузите картинку — она проступит фоном, чтобы выкладывать макет поверх неё.",
        tip_clear_ref: "Убирает картинку-подсказку из-под холста.",
        tip_cancel: "Закрывает редактор и отменяет все изменения, что вы тут сделали.",
        tip_save: "Сохраняет дизайн в ноду и закрывает редактор — ваша работа остаётся.",
        tip_layout_preset: "Выберите готовый лейаут — он расставит блоки текста и объектов с подходящим форматом и фоном.",
        tip_add_color: "Добавить цвет: откроет палитру выбора, чтобы закрепить ещё один оттенок в наборе.",
        tip_palette_swatch: "Нажмите на цвет, чтобы убрать его из палитры.",
        tip_obj_desc: "Опишите, что здесь нарисовать — например, улыбающийся кроссовок или чашка кофе. Ideogram это и нарисует.",
        tip_text_literal: "Впишите точные слова, которые должны появиться — эти буквы рисуются на картинке буква-в-букву.",
        tip_font_preset: "Стиль текста — типографический характер букв. Ideogram не умеет шрифт по имени, поэтому это задаёт ОПИСАНИЕ типа (реальный рычаг). Вес, регистр и цвет — ниже.",
        tip_weight: "Насколько толстые буквы — от тонких до жирных.",
        tip_case: "Как оформить буквы: как набрали, ВСЕ ЗАГЛАВНЫЕ или С Заглавных.",
        tip_text_color: "Выберите цвет этих букв — нажмите на квадратик и подберите любой оттенок.",
        tip_outline_color: "Цвет обводки вокруг букв.",
        tip_plate_color: "Цвет сплошной плашки под текстом.",
        tip_leg_outline: "Добавит обводку вокруг букв, чтобы они читались на пёстром фоне. Цвет — ниже.",
        tip_leg_block: "Положит текст на сплошную цветную плашку, как на наклейке. Цвет — ниже.",
        tip_visual_only: "Оставит здесь пустое место, чтобы вы потом сами вписали текст в Figma или Photoshop.",
        tip_override: "Допишите что угодно про этот блок — это добавится в самый конец его описания.",
        tip_preset_prompt: "Точный текст промта, который этот пресет отдаёт модели. Меняйте свободно — селектор выше переключится в «Своё», как только вы что-то измените.",
        tip_style_prompt: "Облик стиля словами (описание art-style или фото) — проза, которую читает модель. Правка делает кастомный облик и отвязывает пресет.",
        tip_font_prompt: "Описание начертания, которое реально читает Ideogram. Правьте, чтобы подстроить вид букв; селектор шрифта выше переключится в «Своё».",
        tip_block_palette: "Задайте цвета только для этого блока — добавьте пару образцов кнопкой ＋.",
        tip_edit_design: "Открывает полный редактор: добавляйте текст, объекты и настраивайте весь дизайн.",
        tip_dims_pill: "Показывает итоговый размер картинки в пикселях (ширина × высота). Просто подсказка.",
        tip_node_canvas: "Живой предпросмотр дизайна. Дважды кликните здесь, чтобы открыть редактор.",
        tip_block_rect: "Блок на холсте — кликните, чтобы выбрать, тяните для перемещения, двойной клик — редактировать текст, Alt+перетаскивание — скопировать.",
        tip_resize_handle: "Тяните за угол или край, чтобы изменить размер выбранного блока.",
        opt_none: "(не задано)", opt_custom: "Своё…",
        layers_title: "Слои", layers_empty: "Пока нет слоёв — добавьте текст или объект ниже.",
        layer_untitled: "(без названия)", layout_settings: "Параметры макета",
        align_left:"Слева", align_center:"По центру", align_right:"Справа",
        json_prompt: "JSON-промпт", copy: "Копировать", copied: "Скопировано!",
        tip_copy_json: "Скопировать готовый JSON-промпт в буфер обмена.",
        json_edit: "Изменить", json_done: "Готово",
        tip_json_edit: "Правьте или вставьте сюда JSON-промпт Ideogram — раскладка на холсте следует за ним по мере ввода. Ctrl+V с JSON-промптом в любом месте редактора делает то же.",
        json_applied: "Раскладка обновлена по промпту.",
        json_invalid: "Пока не похоже на JSON-промпт Ideogram — раскладка ждёт.",
        object_preset: "Пресет объекта",
        tip_object_preset: "Выберите карточку, чтобы заменить описание этого слоя. Размер и положение сохранятся.",
        card_auto: "Авто-макет", auto_idea: "Ваша идея",
        auto_idea_ph: "Опишите картинку обычными словами — модель напишет Ideogram-JSON и разложит блоки.",
        auto_generate: "Собрать макет", auto_from_image: "Считать с картинки",
        auto_running: "Генерация...", auto_reading: "Читаем картинку...",
        auto_need_idea: "Сначала введите идею.", auto_need_ref: "Сначала выберите референс (Референс, выше).",
        auto_applied: "Макет собран — потяните блоки, чтобы поправить.",
        auto_unparsed: "Модель не вернула пригодный капшен. Попробуйте ещả раз.",
        auto_failed: "Не удалось: {msg}",
        tip_auto_card: "Опишите картинку или считайте готовую — модель напишет капшен Ideogram 4. У его элементов есть bbox, поэтому результат ложится на артборд редактируемыми блоками.",
        tip_auto_from_image: "Использует референс выше: модель восстанавливает его макет, объекты, текст и стиль как редактируемый дизайн.",
        auto_bigger: "Крупнее модель (Qwen 4B)",
        tip_auto_bigger: "Включено — капшен пишет Qwen 4B: лучше структура и раскладка. Выключено — Qwen 2B: быстрее и вдвое меньше видеопамяти. Это та же галочка «крупнее модель», что на ноде; она же управляет режимом «Промпт».",
        card_design: "Пресет дизайна", design_saved: "Сохранённые дизайны", design_load: "— загрузить дизайн —",
        design_apply: "↻ Загрузить", design_save: "💾 Сохранить", design_name_prompt: "Имя дизайна:",
        tip_design_card: "Сохраняйте, загружайте, экспортируйте и импортируйте ВЕСЬ дизайн — макет, стиль, объекты, тексты и правки промтов — одним пресетом в папке ноды.",
        tip_design_load: "Выберите сохранённый дизайн и нажмите «Загрузить», чтобы выложить его на холст.",
        tip_design_apply: "Загрузить выбранный сохранённый дизайн — заменит всё, что сейчас на холсте.",
        tip_design_save: "Сохранить текущий дизайн именованным пресетом в папке ноды.",
        tip_design_export: "Скачать текущий дизайн в JSON-файл — для бэкапа или чтобы поделиться.",
        tip_design_import: "Загрузить JSON-файлы дизайнов с компьютера в ваши сохранённые дизайны.",
        tip_design_delete: "Удалить выбранный сохранённый дизайн из папки ноды.",
        design_delete_confirm: "Удалить этот сохранённый дизайн?",
        clear_confirm: "Очистить весь дизайн? Блоки, стиль, фон и цвета будут сброшены.",
        tip_layers: "Ваши блоки стопкой — верх списка это передний план картинки.",
        tip_layer_row: "Клик — выбрать; тяните вверх/вниз, чтобы менять перекрытие. Выше = ближе к переднему плану.",
        tip_layer_up: "На шаг к переднему плану.",
        tip_layer_down: "На шаг к заднему плану.",
    },
};

const SEG_LABELS = {
    weight: { en: { Thin: "Thin", Regular: "Regular", Bold: "Bold" },
              ru: { Thin: "Тонкий", Regular: "Обычный", Bold: "Жирный" } },
    case: { en: { "As-typed": "As-typed", UPPERCASE: "UPPERCASE", Title: "Title" },
            ru: { "As-typed": "Как есть", UPPERCASE: "ВЕРХНИЙ", Title: "Заголовок" } },
};

export function t(key, lang = DEFAULT_LANG, vars) {
    const table = I18N[lang] || I18N.ru;
    let s = table[key] != null ? table[key] : (I18N.ru[key] != null ? I18N.ru[key] : key);
    if (vars) for (const k of Object.keys(vars)) s = s.split(`{${k}}`).join(vars[k]);
    return s;
}

export function segLabel(group, value, lang = DEFAULT_LANG) {
    return SEG_LABELS[group]?.[lang]?.[value] ?? SEG_LABELS[group]?.en?.[value] ?? value;
}

export function localizedName(item, lang = DEFAULT_LANG) {
    return (item && (item[`name_${lang}`] || item.name_en || item.name_ru || item.id)) || "";
}

export function localizedDesc(item, lang = DEFAULT_LANG) {
    return (item && (item[`desc_${lang}`] || item.desc_en || item.desc_ru || "")) || "";
}

// ── Layout templates ──────────────────────────────────────────────────────── //
export function layoutsList(presets) { return presets?.layouts || []; }

// Instantiate a layout template's placeholder blocks for the given language.
export function instantiateLayout(layout, lang = DEFAULT_LANG) {
    const blocks = (layout?.blocks || []).map((b) => {
        const rect = { ...(b.rect || { x: 0.1, y: 0.1, w: 0.4, h: 0.2 }) };
        if (b.type === "obj") {
            return {
                id: makeBlockId(), type: "obj", rect,
                desc: b.desc_en || "", role: b.role || "",
                color_palette: Array.isArray(b.color_palette) ? b.color_palette : [],
            };
        }
        const text = lang === "en" ? (b.text_en ?? b.text_ru ?? "") : (b.text_ru ?? b.text_en ?? "");
        // A layout may carry its own legibility (e.g. material lettering wants the
        // outline OFF) and a per-block desc_override (the material/effect hint);
        // fall back to the historical default when absent.
        const leg = (b.legibility && typeof b.legibility === "object")
            ? { outline: !!b.legibility.outline, solid_block: !!b.legibility.solid_block }
            : { outline: true, solid_block: false };
        return {
            id: makeBlockId(), type: "text", rect, text,
            font_preset_id: b.font_preset_id || "grotesque_black",
            weight: b.weight || "Bold", case: b.case || "As-typed",
            color: normHex(b.color) || "#FFFFFF",
            outline_color: normHex(b.outline_color) || "#000000",
            plate_color: normHex(b.plate_color) || "#1A1A1A",
            legibility: leg,
            visual_only: false, desc_override: String(b.desc_override || ""), role: b.role || "",
        };
    });
    return {
        blocks,
        aspect_ratio: layout?.aspect_ratio || DEFAULT_ASPECT_RATIO,
        background: layout?.background_en || "",
        high_level_description: layout?.high_level_description_en || "",
    };
}


// CSS font-family approximation per font preset id — for the canvas style preview only.
const FONT_FAMILY = {
    grotesque_black: "'Arial Black','Helvetica Neue',Arial,sans-serif",
    geometric_sans: "'Century Gothic',Futura,'Trebuchet MS',sans-serif",
    condensed_bold: "'Arial Narrow','Roboto Condensed',sans-serif",
    display_poster_sans: "Impact,Haettenschweiler,'Arial Black',sans-serif",
    slab_serif_heavy: "Rockwell,'Roboto Slab',Georgia,serif",
    rounded_friendly: "'Varela Round','Comic Sans MS','Trebuchet MS',sans-serif",
    stencil_block: "Stencil,'Arial Black',sans-serif",
    humanist_sans: "'Segoe UI','Open Sans',Verdana,sans-serif",
    retro_70s_round: "'Cooper Black','Comic Sans MS',serif",
    comic_cartoon: "'Comic Sans MS','Chalkboard SE',cursive",
    mono_techno: "'Consolas','Courier New',monospace",
    vintage_serif: "Georgia,'Times New Roman',serif",
    graffiti_urban: "Impact,sans-serif",
    didone_luxury: "Didot,'Bodoni MT','Playfair Display',Georgia,serif",
    formal_script: "'Segoe Script','Brush Script MT',cursive",
    brush_marker: "'Segoe Script','Bradley Hand',cursive",
    // Material / effect lettering treatments — preview families approximate the
    // letterform shape; the actual material is rendered by Ideogram from desc_snippet.
    ice_crystal: "Impact,'Arial Black',sans-serif",
    neon_tube: "'Segoe Script','Brush Script MT',cursive",
    fresh_fruit: "'Cooper Black','Arial Rounded MT Bold',sans-serif",
    soft_fur: "'Varela Round','Comic Sans MS',sans-serif",
    water_splash: "'Brush Script MT','Segoe Script',cursive",
    carved_stone: "Rockwell,'Roboto Slab',Georgia,serif",
    clear_glass: "'Century Gothic',Futura,'Trebuchet MS',sans-serif",
    liquid_chrome: "Impact,'Arial Black',sans-serif",
    molten_gold: "Didot,'Bodoni MT','Playfair Display',Georgia,serif",
    flames_fire: "Impact,'Arial Black',sans-serif",
    balloon_3d: "'Cooper Black','Arial Rounded MT Bold',sans-serif",
    lush_floral: "'Segoe Script','Brush Script MT',cursive",
    carved_wood: "Rockwell,'Roboto Slab',Georgia,serif",
    dripping_paint: "Impact,sans-serif",
    plate_live: "Impact,'Arial Narrow',sans-serif",
    plate_highlight: "'Arial Black',Arial,sans-serif",
    plate_sport: "Impact,'Arial Black',sans-serif",
    plate_editorial: "Didot,'Bodoni MT',Georgia,serif",
    plate_caption: "'Segoe UI',Verdana,sans-serif",
    plate_sticker: "'Arial Rounded MT Bold','Trebuchet MS',sans-serif",
    plate_tape: "'Courier New',monospace",
    plate_tech: "Consolas,'Courier New',monospace",
};
export function fontFamilyForPreset(id) { return FONT_FAMILY[id] || "'Segoe UI',sans-serif"; }

// ── Palette → gradient (shared by the editor artboard/blocks + node canvas) ── //
export function hexToRgb(hex) {
    const h = normHex(hex);
    if (!h) return null;
    return { r: parseInt(h.slice(1, 3), 16), g: parseInt(h.slice(3, 5), 16), b: parseInt(h.slice(5, 7), 16) };
}

export function hexToRgba(hex, alpha = 1) {
    const c = hexToRgb(hex);
    return c ? `rgba(${c.r},${c.g},${c.b},${alpha})` : `rgba(0,0,0,${alpha})`;
}

// Deterministic blob anchor points (percent) for the layered "mesh" gradient.
export const MESH_POSITIONS = [
    [18, 20], [82, 24], [26, 78], [78, 80], [50, 12], [12, 54], [88, 62], [44, 92],
];

// CSS background for a palette. alpha<1 → translucent (block tint).
//   0 colors → "" (caller falls back to a default).
//   1 color  → soft single-color tint.
//   ≥2 + mesh=false → clean diagonal multi-stop gradient (block fills).
//   ≥2 + mesh=true  → layered radial "mesh" gradient (image artboard).
export function paletteGradientCss(colors, { alpha = 1, angle = 135, mesh = true } = {}) {
    const pal = cleanPalette(colors || [], IMAGE_PALETTE_CAP);
    if (!pal.length) return "";
    if (pal.length === 1) {
        return `linear-gradient(${angle}deg, ${hexToRgba(pal[0], alpha)}, ${hexToRgba(pal[0], alpha * 0.4)})`;
    }
    const stops = pal
        .map((hex, i) => `${hexToRgba(hex, alpha)} ${Math.round((i / (pal.length - 1)) * 100)}%`)
        .join(", ");
    const linear = `linear-gradient(${angle}deg, ${stops})`;
    if (!mesh) return linear;
    const layers = pal.map((hex, i) => {
        const [px, py] = MESH_POSITIONS[i % MESH_POSITIONS.length];
        return `radial-gradient(circle at ${px}% ${py}%, ${hexToRgba(hex, alpha)} 0%, ${hexToRgba(hex, 0)} 55%)`;
    });
    layers.push(linear);
    return layers.join(", ");
}
