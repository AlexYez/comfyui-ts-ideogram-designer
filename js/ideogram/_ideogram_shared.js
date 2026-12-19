// Shared constants + pure utilities for the TS Ideogram Designer front-end.
// The node launcher (_ideogram_node.js) and the modal editor
// (_ideogram_editor.js) both import from here. Keep the data-shaping helpers
// (fracToBbox, composeTextDesc) in sync with the Python side
// (nodes/ideogram/_ideogram_helpers.py). The authoritative caption is built
// by the backend (/ts_ideogram_studio/preview); the JS mirrors only drive previews.

import { api } from "/scripts/api.js";

import { getOpenInterfaceLabel } from "../_theme.js";
import { hideWidget as sharedHideWidget } from "../_dom_widget.js";

import { LAYOUT_BRIEFS } from "./_layout_briefs.js";

import { DEFAULT_ASPECT_RATIO, DEFAULT_MEGAPIXELS, aspectToRatio } from "./_geometry.js";

export { LAYOUT_BRIEFS, DEFAULT_ASPECT_RATIO, DEFAULT_MEGAPIXELS, aspectToRatio };
export { MIN_MEGAPIXELS, MAX_MEGAPIXELS, DIM_MULTIPLE, dimsFromAspectMp, fracToBbox } from "./_geometry.js";
export const NODE_NAME = "TS_IdeogramDesignerStandalone";
export const DESIGN_INPUT = "design_json";
export const ROUTE_BASE = "/ts_ideogram_studio";

export const ASPECT_RATIOS = [
    "1x4", "1x3", "1x2", "9x16", "10x16", "2x3", "3x4", "4x5",
    "1x1", "5x4", "4x3", "3x2", "16x10", "16x9", "2x1", "3x1", "4x1",
];
export const DEFAULT_LANG = "ru";
export const LANGS = ["ru", "en"];
export const WEIGHTS = ["Thin", "Regular", "Bold"];
export const CASES = ["As-typed", "UPPERCASE", "Title"];
export const IMAGE_PALETTE_CAP = 16;
export const ELEMENT_PALETTE_CAP = 5;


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

// ── Backend calls ─────────────────────────────────────────────────────────── //
let _presetsCache = null;
let _presetsRequest = null;
export async function loadPresets() {
    if (_presetsCache) return _presetsCache;
    _presetsRequest ??= fetchPresets().finally(() => { _presetsRequest = null; });
    return _presetsRequest;
}

async function fetchPresets() {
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

// ── Localization ───────────────────────────────────────────────────────────── //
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
        object_options: "Advanced",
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
        tip_font_preset: "Choose a lettering sample and edit its description below. Weight, case, outline and backplate are under Advanced.",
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
        tip_font_prompt: "Describe the shape and character of the letters. Enter the actual words in the text field above.",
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
        object_options: "Дополнительно",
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
        tip_font_preset: "Выберите начертание и отредактируйте описание под ним. Толщина, регистр, обводка и подложка находятся в разделе «Дополнительно».",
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
        tip_font_prompt: "Опишите форму и характер букв. Саму надпись введите в поле текста выше.",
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
