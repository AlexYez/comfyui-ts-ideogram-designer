// In-node preview widget for TS_IdeogramDesignerStandalone.
//
// Renders a fluid, aspect-correct preview of the current design (reference
// underlay + block rectangles + labels), the shared "Open Interface" launcher
// that opens the full-screen modal editor, and a one-line summary. Fluid sizing + Nodes 1.0 /
// Nodes 2.0 (Vue) compatibility follow the verified sam_media_loader patterns:
// addDOMWidget with getMinHeight/getMaxHeight (no widget.computeSize), DPR
// canvas, ResizeObserver, syncDomSize, cleanup on removal.

import {
    DEFAULT_LANG,
    DESIGN_INPUT,
    MESH_POSITIONS,
    NODE_NAME,
    WEIGHT_CSS,
    applyCase,
    aspectFitBox,
    cleanPalette,
    dimsFromAspectMp,

    fontFamilyForPreset,
    hexToRgba,
    hideWidget,
    inputViewUrl,
    loadPresets,
    localizedName,
    makeDefaultDesign,
    normHex,
    parseDesign,
    readPersistedDesign,
    setWidgetValue,
    stopPropagation,
    t,
    hldIsStale,
} from "./_ideogram_shared.js";

import { openStudio } from "./_studio.js";
import { api } from "/scripts/api.js";

import {
    TS_UI_CLASS,
    createOpenInterfaceButton,
    ensureThemeStyles,
    getThemeColors,
    getUiLanguage,
    pickLocaleStrings,
    setOpenInterfaceLabel,
} from "../_theme.js";

const STYLE_ID = "ts-ideogram-studio-node-styles";
const DOM_WIDGET_NAME = "ts_ideogram_studio_node";
const DEFAULT_NODE_SIZE = [320, 300];
const MIN_NODE_WIDTH = 240;
const MIN_NODE_HEIGHT = 220;
const PAD = 10;
// Tall enough for the shared launcher button (which is bigger than the
// node's old inline button) plus breathing room, so it cannot spill over
// the artboard drawn underneath.
const TOOLBAR_H = 44;
const TOP_CHROME = TOOLBAR_H;
const SUMMARY_H = 22;
const MODE_INPUT = "mode";
const AUTO_PROMPT_INPUT = "auto_prompt";


// Node-chrome strings follow the ComfyUI UI locale (the design document keeps
// its own language; this is interface, not content).
const CHROME_STRINGS = {
    en: {
        mode_designer: "Designer",
        mode_prompt: "Generate", mode_edit: "Edit", tip_mode_edit: "Edit an image",
        tip_mode_designer: "Build the caption in the visual editor.",
        tip_mode_prompt: "Write a prompt to pass through as a caption.",
        prompt_ph: "Describe the picture in your own words, any language. Text that must appear in the image goes in quotes.",
        prompt_summary_raw: "Text to image",
    },
    ru: {
        mode_designer: "Дизайнер",
        mode_prompt: "Генерация", mode_edit: "Редактирование", tip_mode_edit: "Редактировать изображение",
        tip_mode_designer: "Собрать капшен в визуальном редакторе.",
        tip_mode_prompt: "Передать свой промпт в капшен.",
        prompt_ph: "Опишите картинку своими словами, на любом языке. Текст, который должен быть на изображении, — в кавычках.",
        prompt_summary_raw: "Генерация по тексту",
    },
};

const NODE_MODES = ["designer", "prompt", "edit"];

function ensureStyles() {
    // Colours come from the shared --ts-* tokens in js/_theme.js; this
    // stylesheet is layout only. Never hard-code chrome colours here.
    ensureThemeStyles();
    if (document.getElementById(STYLE_ID)) return;
    const style = document.createElement("style");
    style.id = STYLE_ID;
    style.textContent = `
.ts-ideo-node{position:relative;width:100%;height:100%;min-height:0;box-sizing:border-box;color:var(--ts-text);font-family:var(--ts-font);background:var(--ts-checker);border:1px solid var(--ts-border-soft);border-radius:var(--ts-radius-lg);overflow:hidden;user-select:none}
.ts-ideo-node__canvas{position:absolute;inset:0;display:block;width:100%;height:100%}
.ts-ideo-node__toolbar{position:absolute;top:6px;left:6px;right:6px;height:${TOOLBAR_H - 8}px;display:flex;align-items:center;justify-content:center;gap:6px;z-index:3}
.ts-ideo-node__pill{margin-left:auto;flex:0 0 auto;font-size:var(--ts-fs-xs);color:var(--ts-faint);white-space:nowrap;font-variant-numeric:tabular-nums}
.ts-ideo-node__summary{position:absolute;left:6px;right:6px;bottom:6px;height:${SUMMARY_H - 6}px;display:flex;align-items:center;gap:8px;font-size:var(--ts-fs-sm);color:var(--ts-muted);background:var(--ts-elevated);border:1px solid var(--ts-border-soft);border-radius:8px;padding:0 8px;z-index:3;font-variant-numeric:tabular-nums;white-space:nowrap;overflow:hidden}
.ts-ideo-node__warn{color:var(--ts-warning)}
/* Every other child of .ts-ideo-node is position:absolute, so its
   min-content height is 0 and the Nodes 2.0 (Vue) layout collapses the
   widget to a 2px sliver at node-creation time — the toolbar then floats
   over the bare graph canvas and its launcher button is unclickable until a
   manual resize. This hidden in-flow spacer gives the container a real
   min-content height so Vue grants it space immediately. */
.ts-ideo-node__spacer{flex:0 0 auto;width:1px;height:${MIN_NODE_HEIGHT - TOP_CHROME}px;visibility:hidden;pointer-events:none}
`;
    document.head.appendChild(style);
}

function removeDomWidget(node) {
    if (!Array.isArray(node?.widgets)) return;
    for (let i = node.widgets.length - 1; i >= 0; i -= 1) {
        if (node.widgets[i]?.name !== DOM_WIDGET_NAME) continue;
        (node.widgets[i].element || node.widgets[i].el || node.widgets[i].container)?.remove?.();
        node.widgets.splice(i, 1);
    }
}

// Canvas mirror of paletteGradientCss (_ideogram_shared.js): paint a palette
// onto a rect so the node preview matches the editor's WYSIWYG colors.
// mesh=true → layered radial blobs (artboard); mesh=false → diagonal gradient
// (block fills). Returns true if it painted anything.
function paintPaletteRect(ctx, colors, x, y, w, h, { alpha = 1, mesh = true } = {}) {
    const pal = cleanPalette(colors || [], 16);
    if (!pal.length) return false;
    ctx.save();
    ctx.beginPath();
    ctx.rect(x, y, w, h);
    ctx.clip();
    if (pal.length === 1) {
        ctx.globalAlpha = alpha;
        ctx.fillStyle = pal[0];
        ctx.fillRect(x, y, w, h);
    } else {
        const g = ctx.createLinearGradient(x, y, x + w, y + h);
        pal.forEach((c, i) => g.addColorStop(i / (pal.length - 1), c));
        ctx.globalAlpha = alpha;
        ctx.fillStyle = g;
        ctx.fillRect(x, y, w, h);
        if (mesh) {
            const rad = Math.max(w, h) * 0.55;
            pal.slice(0, 6).forEach((c, i) => {
                const [px, py] = MESH_POSITIONS[i % MESH_POSITIONS.length];
                const cx = x + (px / 100) * w;
                const cy = y + (py / 100) * h;
                const rg = ctx.createRadialGradient(cx, cy, 0, cx, cy, rad);
                rg.addColorStop(0, hexToRgba(c, alpha * 0.85));
                rg.addColorStop(1, hexToRgba(c, 0));
                ctx.fillStyle = rg;
                ctx.fillRect(x, y, w, h);
            });
        }
    }
    ctx.restore();
    return true;
}

// Word-wrap a single line to fit maxW (keeps an over-long word on its own line).
function wrapLine(ctx, line, maxW) {
    const words = line.split(" ");
    const out = [];
    let cur = "";
    for (const word of words) {
        const test = cur ? `${cur} ${word}` : word;
        if (!cur || ctx.measureText(test).width <= maxW) cur = test;
        else { out.push(cur); cur = word; }
    }
    if (cur) out.push(cur);
    return out;
}

// Canvas mirror of the editor's styled+auto-fitted block text: binary-search the
// font size so the word-wrapped lines fit the box on both axes, then draw
// centered with an outline or soft shadow — so the node preview matches the
// full editor WYSIWYG (editor uses white-space:pre-wrap + fitText).
function drawFittedText(ctx, text, x, y, w, h, { fontFamily, weight, color, outline, outlineColor, maxSize }) {
    if (!text || w < 3 || h < 3) return;
    const rawLines = String(text).split("\n");
    let lo = 4, hi = Math.max(4, Math.min(maxSize || h, h)), best = 4, bestLines = rawLines;
    for (let i = 0; i < 12 && lo <= hi; i += 1) {
        const mid = (lo + hi) >> 1;
        ctx.font = `${weight} ${mid}px ${fontFamily}`;
        let wrapped = [];
        for (const rl of rawLines) wrapped = wrapped.concat(wrapLine(ctx, rl, w));
        const totalH = wrapped.length * mid * 1.12;
        const fits = totalH <= h && wrapped.every((l) => ctx.measureText(l).width <= w);
        if (fits) { best = mid; bestLines = wrapped; lo = mid + 1; } else { hi = mid - 1; }
    }
    ctx.font = `${weight} ${best}px ${fontFamily}`;
    const lineH = best * 1.12;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    let ty = y + h / 2 - (bestLines.length * lineH) / 2 + lineH / 2;
    for (const line of bestLines) {
        if (outline) {
            ctx.lineWidth = Math.max(1, best * 0.1);
            ctx.lineJoin = "round";
            ctx.strokeStyle = outlineColor || "rgba(0,0,0,.85)";
            ctx.strokeText(line, x + w / 2, ty);
        } else {
            ctx.shadowColor = "rgba(0,0,0,.7)";
            ctx.shadowBlur = best * 0.08;
            ctx.shadowOffsetY = best * 0.04;
        }
        ctx.fillStyle = color;
        ctx.fillText(line, x + w / 2, ty);
        ctx.shadowColor = "transparent";
        ctx.shadowBlur = 0;
        ctx.shadowOffsetY = 0;
        ty += lineH;
    }
    ctx.textAlign = "start";
    ctx.textBaseline = "alphabetic";
}

export function setupIdeogramNode(node) {
    if (!node || typeof node.addDOMWidget !== "function") return;
    if (typeof node._tsIdeoCleanup === "function") {
        try { node._tsIdeoCleanup(); } catch { /* ignore */ }
    }
    removeDomWidget(node);
    ensureStyles();
    hideWidget(node, DESIGN_INPUT);
    hideWidget(node, MODE_INPUT);
    hideWidget(node, AUTO_PROMPT_INPUT);
    const C = pickLocaleStrings(CHROME_STRINGS);
    const persist = (name, value) => {
        setWidgetValue(node, name, value);
        node.properties = node.properties || {};
        node.properties[name] = value;
    };
    const readPersisted = (name, fallback) => {
        // Both channels are checked in turn, not merged with ?? — a widget
        // holding its (empty) default would otherwise mask the properties
        // mirror that actually carries the restored value. Today hideWidget
        // removes the widget from node.widgets, so only the mirror is ever
        // found; this keeps working if that ever stops being true
        // (CLAUDE.md §12.5.13).
        const usable = (value) => value !== undefined && value !== null && value !== "";
        const widgetValue = node.widgets?.find((x) => x?.name === name)?.value;
        if (usable(widgetValue)) return widgetValue;
        const mirrored = node.properties?.[name];
        return usable(mirrored) ? mirrored : fallback;
    };

    node.resizable = true;
    // ⚠️ `node.size?.[0] || DEFAULT` — ловушка: LiteGraph выдаёт ноде размер
    // ДО расширения, поэтому левая часть всегда истинна и заводской размер
    // никогда не применялся. Нода оставалась ниже задуманного, и её нижний ряд
    // не помещался. Растём до своего размера по умолчанию; сохранённый workflow
    // перезапишет его своим.
    node.size = [
        Math.max(Number(node.size?.[0]) || 0, DEFAULT_NODE_SIZE[0], MIN_NODE_WIDTH),
        Math.max(Number(node.size?.[1]) || 0, DEFAULT_NODE_SIZE[1], MIN_NODE_HEIGHT),
    ];
    node.min_size = [MIN_NODE_WIDTH, MIN_NODE_HEIGHT];

    const state = {
        design: parseDesign(readPersistedDesign(node)),
        presets: { styles: [], fonts: [] },
        refImg: null,
        refKey: "",
    };

    const container = document.createElement("div");
    container.className = `${TS_UI_CLASS} ts-ideo-node`;

    const canvas = document.createElement("canvas");
    canvas.className = "ts-ideo-node__canvas";

    const toolbar = document.createElement("div");
    toolbar.className = "ts-ideo-node__toolbar";
    // The launcher is chrome, so both its label and its tooltip follow the
    // ComfyUI UI locale via getUiLanguage(). Two TS nodes side by side never
    // disagree on the wording, and it never drifts into the design document's
    // language (which still drives the rest of this panel).
    const editBtn = createOpenInterfaceButton(() => openEditor(), {
        description: t("tip_edit_design", getUiLanguage()),
    });
    // Retained as a stable query hook (e2e test, user CSS); the look comes
    // from the shared launcher classes.
    editBtn.classList.add("ts-ideo-node__btn");
    const aspectPill = document.createElement("span");
    aspectPill.className = "ts-ideo-node__pill";
    aspectPill.textContent = "16x9";

    toolbar.append(editBtn);

    const summary = document.createElement("div");
    summary.className = "ts-ideo-node__summary";


    const spacer = document.createElement("div");
    spacer.className = "ts-ideo-node__spacer";
    container.append(spacer, canvas, toolbar, summary);
    stopPropagation(container, [
        "pointerdown", "pointerup", "pointermove", "mousedown", "mouseup",
        "wheel", "click", "dblclick", "contextmenu",
    ]);
    const widgetOptions = {
        serialize: false,
        hideOnZoom: false,
        getMinHeight: () => MIN_NODE_HEIGHT - 30,
        getMaxHeight: () => 8192,
        afterResize: () => requestRedraw(),
    };
    const domWidget = node.addDOMWidget(DOM_WIDGET_NAME, "div", container, widgetOptions);
    const domWidgetEl = domWidget?.element || domWidget?.el || domWidget?.container;

    function currentMode() {
        const mode = String(readPersisted(MODE_INPUT, "designer"));
        return NODE_MODES.includes(mode) ? mode : "designer";
    }

    function setMode(mode) {
        const next = NODE_MODES.includes(mode) ? mode : "designer";
        if (String(readPersisted(MODE_INPUT, "")) !== next) persist(MODE_INPUT, next);
        container.classList.toggle("is-prompt", next === "prompt");
        node._tsIdeoShowResult?.();
        updateSummary();
        requestRedraw();
    }

    function ensureKnownMode() {
        setMode(currentMode());
    }


    function syncDomSize() {
        if (domWidgetEl) {
            domWidgetEl.style.width = "100%";
            domWidgetEl.style.height = "100%";
            domWidgetEl.style.minHeight = "0";
            domWidgetEl.style.overflow = "hidden";
        }
        container.style.width = "100%";
        container.style.height = "100%";
        container.style.minHeight = "0";
    }

    function updateSummary() {
        const blocks = state.design.blocks || [];
        const texts = blocks.filter((b) => b.type === "text" && !b.visual_only).length;
        const placeholders = blocks.filter((b) => b.type === "text" && b.visual_only).length;
        const objs = blocks.filter((b) => b.type === "obj").length;
        const lang = state.design.studio?.locale || getUiLanguage();
        const styleObj = (state.presets.styles || []).find((s) => s.id === state.design.style?.preset_id);
        const styleName = styleObj ? localizedName(styleObj, lang) : (state.design.style?.preset_id || "—");
        setOpenInterfaceLabel(editBtn, undefined, t("tip_edit_design", getUiLanguage()));
        // Tooltips are chrome, not document content — they follow the UI
        // locale like the launcher (the summary counts keep the design's
        // own language: they describe the document).
        canvas.title = t("tip_node_canvas", getUiLanguage());
        const dims = dimsFromAspectMp(state.design.aspect_ratio, state.design.megapixels);
        aspectPill.textContent = `${dims.w}×${dims.h}`;
        aspectPill.title = t("tip_dims_pill", getUiLanguage());
        summary.innerHTML = "";
        const main = document.createElement("span");
        main.style.cssText = "min-width:0;overflow:hidden;text-overflow:ellipsis";
        if (container.classList.contains("is-prompt")) {
            main.textContent = C.prompt_summary_raw;
            summary.append(main, aspectPill);
            return;
        }
        const txtWord = lang === "en" ? "text" : "текст";
        const objWord = lang === "en" ? "obj" : "об.";
        main.textContent = `${texts} ${txtWord} · ${objs} ${objWord}${placeholders ? ` · ${placeholders}↳` : ""} · ${styleName}`;
        summary.append(main, aspectPill);
    }

    function ensureRefImage() {
        const ref = state.design.ref_hidden ? null : state.design.ref;
        const key = ref ? `${ref.filename}|${ref.subfolder || ""}|${ref.type || "input"}` : "";
        if (key === state.refKey) return;
        state.refKey = key;
        state.refImg = null;
        if (!ref?.filename) {
            requestRedraw();
            return;
        }
        const img = new Image();
        img.onload = () => { if (state.refKey === key) { state.refImg = img; requestRedraw(); } };
        // Repaint on failure too, or the canvas keeps showing the previous frame.
        img.onerror = () => { if (state.refKey === key) { state.refImg = null; requestRedraw(); } };
        img.src = inputViewUrl(ref.filename, ref.subfolder, ref.type);
    }

    function resizeCanvas() {
        const rect = canvas.getBoundingClientRect();
        const dpr = window.devicePixelRatio || 1;
        const w = Math.max(1, Math.floor(rect.width * dpr));
        const h = Math.max(1, Math.floor(rect.height * dpr));
        if (canvas.width !== w || canvas.height !== h) {
            canvas.width = w;
            canvas.height = h;
        }
        return { rectWidth: rect.width, rectHeight: rect.height, dpr };
    }

    function draw() {
        const { rectWidth, rectHeight, dpr } = resizeCanvas();
        const ctx = canvas.getContext("2d");
        if (!ctx || rectWidth <= 0 || rectHeight <= 0) return;
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        ctx.clearRect(0, 0, rectWidth, rectHeight);

        const availW = rectWidth - PAD * 2;
        const availH = rectHeight - TOP_CHROME - SUMMARY_H - PAD;
        if (availW <= 4 || availH <= 4) return;
        const box = aspectFitBox(state.design.aspect_ratio, availW, availH);
        const ax = PAD + (availW - box.w) / 2;
        const ay = TOP_CHROME + (availH - box.h) / 2;

        // Artboard background: a reference underlay wins, else the style palette
        // mesh gradient (matches the editor artboard).
        const stylePal = state.design.style?.color_palette || [];
        // Canvas cannot read CSS variables, so the preview pulls resolved
        // theme colours instead (cached inside getThemeColors).
        const tsColors = getThemeColors();
        ctx.fillStyle = tsColors.sunken;
        ctx.fillRect(ax, ay, box.w, box.h);
        if (state.refImg) {
            ctx.save();
            ctx.globalAlpha = 0.65;
            ctx.drawImage(state.refImg, ax, ay, box.w, box.h);
            ctx.restore();
        } else {
            paintPaletteRect(ctx, stylePal, ax, ay, box.w, box.h, { alpha: 1, mesh: true });
        }
        ctx.strokeStyle = tsColors.border;
        ctx.lineWidth = 1;
        ctx.strokeRect(ax + 0.5, ay + 0.5, box.w - 1, box.h - 1);

        const lang = state.design.studio?.locale || getUiLanguage();
        for (const block of state.design.blocks || []) {
            const r = block.rect;
            if (!r) continue;
            const bx = ax + r.x * box.w;
            const by = ay + r.y * box.h;
            const bw = Math.max(2, r.w * box.w);
            const bh = Math.max(2, r.h * box.h);
            const isText = block.type === "text";
            const visualOnly = isText && block.visual_only;
            const accent = visualOnly ? tsColors.muted : isText ? tsColors.accent : tsColors.success;
            ctx.save();
            // A block's own palette tints its rectangle; else a faint type accent.
            if (!paintPaletteRect(ctx, block.color_palette, bx, by, bw, bh, { alpha: 0.5, mesh: false })) {
                ctx.globalAlpha = 0.12;
                ctx.fillStyle = accent;
                ctx.fillRect(bx, by, bw, bh);
            }
            ctx.globalAlpha = 1;
            ctx.strokeStyle = accent;
            ctx.lineWidth = 1.5;
            if (visualOnly) ctx.setLineDash([4, 3]);
            ctx.strokeRect(bx + 0.5, by + 0.5, bw - 1, bh - 1);
            ctx.setLineDash([]);
            // WYSIWYG content — mirrors the editor's renderBlocks typography so the
            // node preview is a faithful small copy of the full editor.
            ctx.beginPath();
            ctx.rect(bx, by, bw, bh);
            ctx.clip();
            const pad = Math.max(2, Math.min(bw, bh) * 0.07);
            if (isText && !visualOnly) {
                const leg = block.legibility || {};
                if (leg.solid_block) {  // plate behind the text
                    ctx.fillStyle = normHex(block.plate_color) || "#1A1A1A";
                    ctx.fillRect(bx, by, bw, bh);
                }
                drawFittedText(ctx, applyCase(block.text || "", block.case),
                    bx + pad, by + pad, bw - pad * 2, bh - pad * 2, {
                        fontFamily: fontFamilyForPreset(block.font_preset_id),
                        weight: WEIGHT_CSS[block.weight] || 700,
                        color: normHex(block.color) || "#FFFFFF",
                        outline: !!leg.outline,
                        outlineColor: normHex(block.outline_color) || "#000000",
                    });
            } else if (block.type === "obj") {
                drawFittedText(ctx, block.desc || t("badge_obj", lang),
                    bx + pad, by + pad, bw - pad * 2, bh - pad * 2, {
                        fontFamily: "'Segoe UI',Tahoma,sans-serif", weight: 600,
                        color: "rgba(233,238,246,.88)", outline: false,
                    });
            } else if (visualOnly) {
                ctx.fillStyle = "rgba(154,166,184,.75)";
                ctx.font = `${Math.max(8, Math.min(bw, bh) * 0.4)}px 'Segoe UI',sans-serif`;
                ctx.textAlign = "center";
                ctx.textBaseline = "middle";
                ctx.fillText("↳", bx + bw / 2, by + bh / 2);
                ctx.textAlign = "start";
                ctx.textBaseline = "alphabetic";
            }
            ctx.restore();
        }

        if (!(state.design.blocks || []).length) {
            ctx.fillStyle = tsColors.faint;
            ctx.font = "12px 'Segoe UI', sans-serif";
            ctx.textAlign = "center";
            ctx.textBaseline = "middle";
            ctx.fillText(t("empty_hint", state.design.language || DEFAULT_LANG), ax + box.w / 2, ay + box.h / 2);
            ctx.textAlign = "start";
        }
    }

    let redrawScheduled = false;
    function requestRedraw() {
        if (redrawScheduled) return;
        redrawScheduled = true;
        requestAnimationFrame(() => {
            redrawScheduled = false;
            draw();
        });
    }

    function applyDesign(design) {
        state.design = design || makeDefaultDesign();
        container.style.setProperty("--ts-accent", state.design.studio?.accent || "#9a8cc7");
        const json = JSON.stringify(state.design);
        setWidgetValue(node, DESIGN_INPUT, json);
        if (node.setProperty) {
            node.setProperty(DESIGN_INPUT, json);
        } else {
            node.properties ||= {};
            node.properties[DESIGN_INPUT] = json;
        }
        ensureRefImage();
        updateSummary();
        // The editor writes through here too, so the Auto panel's dropdowns
        // follow whatever it changed.
        node._tsIdeoSyncAutoDims?.();
        requestRedraw();
        node.setDirtyCanvas(true, true);
    }

    async function openEditor() {
        if (!state.presets.fonts?.length && !state.presets.styles?.length) {
            state.presets = await loadPresets();
        }
        // The Edit source can use the cached image while its input link is current.
        const imageLink = node.inputs?.find(input => input.name === "image")?.link;
        const graphRef = imageLink != null && imageLink === node.properties?.graphImageLink
            ? node.properties.graphImage : null;
        node._tsStudioClose?.();
        openStudio(node, {
            mode: currentMode(), setMode, getDesign: () => state.design,
            getPrompt: () => String(readPersisted(AUTO_PROMPT_INPUT, "") || ""),
            setPrompt: value => persist(AUTO_PROMPT_INPUT, value),
            design: state.design,
            presets: state.presets,
            graphRef,
            trackRun: id => pendingRuns.add(id),
            onSave: (design) => applyDesign(design),
        });
    }

    // The launcher factory already wires the click (and stops propagation);
    // a second listener here opened the editor twice, stacking two overlays.
    canvas.addEventListener("dblclick", (e) => { e.stopPropagation(); openEditor(); });

    const resultImage = document.createElement("img");
    resultImage.style.cssText = "position:absolute;inset:40px 0 24px;display:none;width:100%;height:calc(100% - 64px);object-fit:contain";
    canvas.after(resultImage);
    resultImage.ondblclick = openEditor;
    const showResult = () => {
        const ref = node.properties?.studioResults?.[currentMode()];
        resultImage.style.display = ref ? "block" : "none";
        canvas.style.display = ref ? "none" : "";
        if (ref) resultImage.src = inputViewUrl(ref.filename, ref.subfolder, ref.type);
    };
    node._tsIdeoShowResult = showResult;
    const pendingRuns = new Set();
    const outputListeners = new AbortController();
    function recordOutput(message) {
        if (message.graph_ref?.[0]) {
            node.properties.graphImage = message.graph_ref[0];
            node.properties.graphImageLink = node.inputs?.find(input => input.name === "image")?.link;
        }
        if (message.images?.[0]) {
            const key = message.mode?.[0] || currentMode();
            node.properties.studioResults = {...node.properties.studioResults, [key]:message.images[0]};
            node.properties.studioCaptions = {...node.properties.studioCaptions, [key]:message.caption?.[0]};
            showResult();
        }
    }
    const executed = node.onExecuted;
    node.onExecuted = function(message) {
        executed?.apply(this, arguments);
        recordOutput(message);
    };
    api.addEventListener("executed", ({detail}) => {
        if (String(detail.display_node ?? detail.node) === String(node.id) && pendingRuns.delete(detail.prompt_id))
            recordOutput(detail.output);
    }, {signal:outputListeners.signal});
    for (const event of ["execution_success", "execution_error", "execution_interrupted"])
        api.addEventListener(event, ({detail}) => pendingRuns.delete(detail.prompt_id), {signal:outputListeners.signal});
    const prevOnResize = node.onResize;
    node.onResize = function onResize() {
        const r = prevOnResize?.apply(this, arguments);
        syncDomSize();
        requestRedraw();
        return r;
    };

    // "bigger model" and "enhance prompt" are ordinary widgets (like TS Super
    // Prompt's): keep the Prompt-mode summary saying what a run will do.
    const resizeObserver = new ResizeObserver(() => requestRedraw());
    resizeObserver.observe(container);

    node._tsIdeoApplyDesign = applyDesign;
    node._tsIdeoSync = () => {

        ensureKnownMode();
        state.design = parseDesign(readPersistedDesign(node));
        // A design saved before the stale-sentence check (or edited without
        // reopening the editor) gets its flag here, so the queued caption does
        // not ask for layers that are gone. Written only when it changes.
        const stale = hldIsStale(state.design);
        if (Boolean(state.design.hld_stale) !== stale) {
            const fixed = { ...state.design };
            if (stale) fixed.hld_stale = true;
            else delete fixed.hld_stale;
            applyDesign(fixed);
            return;
        }
        ensureRefImage();
        updateSummary();
        showResult();
        requestRedraw();
    };
    node._tsIdeoCleanup = () => {
        outputListeners.abort();
        pendingRuns.clear();
        // Tear down an editor left open for this node (its close() also removes
        // the document-level keydown/paste listeners and the JSON poll timer).
        try { node._tsIdeoEditorClose?.(); } catch { /* ignore */ }
        node._tsStudioClose?.(); resizeObserver.disconnect();
        for (const item of node._tsStudioJobs?.values() || []) {
            if (item.frame) URL.revokeObjectURL(item.frame);
        }
        node._tsStudioJobs?.clear();
    };

    const prevOnRemoved = node.onRemoved;
    node.onRemoved = function onRemoved() {
        try { node._tsIdeoCleanup?.(); } catch { /* ignore */ }
        return prevOnRemoved?.apply(this, arguments);
    };

    // Initial load
    ensureKnownMode();
    syncDomSize();
    updateSummary();
    ensureRefImage();
    requestRedraw();
    loadPresets().then((presets) => {
        state.presets = presets;
        updateSummary();
    });
}

export { DOM_WIDGET_NAME, NODE_NAME };





