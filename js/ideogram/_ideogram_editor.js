// Full-screen modal editor for TS_IdeogramDesignerStandalone (v2).
//
// Mounted on document.body (fixed overlay) so it works identically in Nodes 1.0
// (LiteGraph) and Nodes 2.0 (Vue). Two-level presets: a layout template (what to
// make → instantiates placeholder blocks) and a style (aesthetic → palette +
// fonts + style_description). Localized RU/EN UI, double-click inline editing of
// text/object blocks, a stylized canvas preview, and custom-preset saving.
//
import { api } from "/scripts/api.js";
import { syncPresetCopy } from "./_video_presets.js";
import { openTemplateLibrary } from "./_template_library.js";
import { changeLayoutAspect, templateAspect } from "./_layout_format.js";
import { objectSample, previewType, previewBackground, previewSubject, proofBackground, templateSample } from "./_layer_preview.js";
import { objectPresets } from "./_object_presets.js";
import { backgroundGroups, backgroundPresets } from "./_background_presets.js";
import { openPresetLibrary } from "./_preset_library.js";
import { objectArtwork, openObjectLibrary } from "./_object_library.js";
import { fontArtwork, openFontLibrary } from "./_font_library.js";
import { rememberFields, restoreFields } from "./_inspector_state.js";
import { attachPromptTags } from "./_prompt_tags.js";
import { objectLabel } from "./_object_label.js";
import { studioLocale, studioText } from "./_studio_locale.js";

import {
    CASES,
    DEFAULT_LANG,
    setWidgetValue,
    ELEMENT_PALETTE_CAP,
    LANGS,
    ROUTE_BASE,
    WEIGHTS,
    applyCase,
    captionToDesign,
    harmonizeStylePalette,
    parseCaptionObject,
    BACKGROUND_PRESETS,
    LAYOUT_BRIEFS,
    LIGHTING_PRESETS,
    MOOD_PRESETS,
    aspectFitBox,
    ASPECT_RATIOS,
    clamp,
    cleanPalette,
    hldIsStale,
    syncTemplateScene,
    localizeBriefHld,
    loadPresets,
    DEFAULT_MEGAPIXELS,
    dimsFromAspectMp,
    MAX_MEGAPIXELS,
    MIN_MEGAPIXELS,
    fontFamilyForPreset,
    fontsById as buildFontsById,
    fracToBbox,
    instantiateLayout,
    inputViewUrl,
    layoutsList,
    localizedName,
    makeBlockId,
    normHex,
    paletteGradientCss,
    sanitizeBlocks,
    segLabel,
    t,
    weightToCss,
} from "./_ideogram_shared.js";

import { TS_UI_CLASS, ensureThemeStyles, askConfirm }
    from "../_theme.js";

const STYLE_ID = "ts-ideogram-editor-styles";

function ensureStyles() {
    // Colours come from the shared --ts-* tokens in js/_theme.js; this
    // stylesheet is layout only. Never hard-code chrome colours here.
    ensureThemeStyles();
    if (document.getElementById(STYLE_ID)) return;
    const style = document.createElement("style");
    style.id = STYLE_ID;
    style.textContent = `
.ts-ideoe-overlay{position:fixed;inset:0;z-index:11000;display:flex;flex-direction:column;background:var(--ts-scrim);backdrop-filter:blur(3px);color:var(--ts-text);font-family:var(--ts-font);font-size:var(--ts-fs-lg)}
.ts-ideoe-shell{position:absolute;inset:24px;display:flex;flex-direction:column;background:var(--ts-bg);border:1px solid var(--ts-border-soft);border-radius:14px;overflow:hidden;box-shadow:0 24px 80px var(--ts-shadow-tint)}
.ts-ideoe-header{display:flex;align-items:center;gap:8px;padding:10px 14px;border-bottom:1px solid var(--ts-border-soft);background:var(--ts-elevated);flex:0 0 auto;flex-wrap:wrap}
/* 14px has no --ts-fs-* token; kept literal so the title keeps out-ranking the
   13px body size. Sizing is unchanged by this migration. */
.ts-ideoe-title{font-weight:700;font-size:14px;letter-spacing:.02em}
.ts-ideoe-title small{color:var(--ts-muted);font-weight:400;margin-left:8px}
.ts-ideoe-spacer{flex:1 1 auto}
.ts-ideoe-body{flex:1 1 auto;display:flex;min-height:0}
.ts-ideoe-stagewrap{flex:1 1 auto;position:relative;display:flex;align-items:center;justify-content:center;min-width:0;background:var(--ts-checker);overflow:hidden}
.ts-ideoe-stage{position:relative;outline:none}
/* A blank artboard follows the theme until a palette or artwork is applied. */
.ts-ideoe-artboard{position:absolute;left:0;top:0;background:var(--studio-artboard,var(--ts-surface));box-shadow:0 0 0 1px var(--ts-border-strong), 0 10px 40px var(--ts-shadow-tint);overflow:hidden}
/* Alignment grid is drawn OVER the artwork: achromatic white at 5% so it reads
   on any user background. Deliberately not themed. */
.ts-ideoe-artboard .grid{position:absolute;inset:0;background-image:linear-gradient(rgba(255,255,255,.05) 1px,transparent 1px),linear-gradient(90deg,rgba(255,255,255,.05) 1px,transparent 1px);background-size:10% 10%;pointer-events:none}
.ts-ideoe-ref{position:absolute;inset:0;width:100%;height:100%;object-fit:cover;pointer-events:none}
.ts-ideoe-block{position:absolute;box-sizing:border-box;border:1.5px solid var(--ts-accent);background:var(--ts-accent-soft);cursor:move;overflow:hidden;border-radius:2px}
/* Type-distinguishing tints: hue comes from the semantic tokens, the soft fill
   is mixed from them (declaration is simply dropped on browsers without
   color-mix, leaving the block readable via its border). */
.ts-ideoe-block.is-obj{border-color:var(--ts-success);background:color-mix(in srgb,var(--ts-success) 16%,transparent)}
.ts-ideoe-block.is-visual{border-style:dashed;border-color:var(--ts-muted);background:color-mix(in srgb,var(--ts-muted) 12%,transparent)}
.ts-ideoe-block.is-selected{overflow:visible;box-shadow:0 0 0 2px var(--ts-accent), 0 0 0 4px var(--ts-accent-line)}
/* Block label/text/object caption sit ON TOP of the user's artwork — kept
   achromatic (dark-on-white chip, white text with a dark shadow) so they stay
   legible over arbitrary artwork instead of over UI chrome. */
.ts-ideoe-block__label{position:absolute;left:0;top:0;max-width:100%;padding:1px 5px;font-size:var(--ts-fs-sm);font-weight:600;color:#0b0e13;background:rgba(255,255,255,.82);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;pointer-events:none;border-bottom-right-radius:4px}
.ts-ideoe-block__text{position:absolute;inset:0;display:flex;align-items:center;justify-content:center;text-align:center;padding:6px;font-weight:800;line-height:1.05;text-shadow:0 1px 2px rgba(0,0,0,.7);white-space:pre-wrap;overflow:hidden;pointer-events:none}
.ts-ideoe-block__obj{position:absolute;inset:0;display:flex;align-items:center;justify-content:center;text-align:center;padding:8px;font-size:var(--ts-fs);font-weight:600;color:rgba(255,255,255,.85);overflow:hidden;pointer-events:none}
.ts-ideoe-handle{position:absolute;width:11px;height:11px;background:var(--ts-accent);border:1px solid var(--ts-accent-contrast);border-radius:2px;z-index:6}
.ts-ideoe-handle.nw{left:-6px;top:-6px;cursor:nwse-resize}.ts-ideoe-handle.ne{right:-6px;top:-6px;cursor:nesw-resize}
.ts-ideoe-handle.sw{left:-6px;bottom:-6px;cursor:nesw-resize}.ts-ideoe-handle.se{right:-6px;bottom:-6px;cursor:nwse-resize}
.ts-ideoe-handle.n{left:50%;top:-6px;transform:translateX(-50%);cursor:ns-resize}.ts-ideoe-handle.s{left:50%;bottom:-6px;transform:translateX(-50%);cursor:ns-resize}
.ts-ideoe-handle.w{left:-6px;top:50%;transform:translateY(-50%);cursor:ew-resize}.ts-ideoe-handle.e{right:-6px;top:50%;transform:translateY(-50%);cursor:ew-resize}
.ts-ideoe textarea.ts-ideoe-inline{position:absolute;z-index:500;width:auto;box-sizing:border-box;border:2px solid var(--ts-accent);border-radius:3px;background:var(--ts-elevated);color:var(--ts-text);caret-color:var(--ts-accent);font:700 14px/1.2 var(--ts-font);padding:6px 8px;resize:none;outline:none;text-align:center;box-shadow:var(--ts-shadow)}
.ts-ideoe-inspector{flex:0 0 340px;display:flex;flex-direction:column;background:var(--ts-bg);min-height:0;min-width:0}
.ts-ideoe-inspector__head{display:flex;align-items:center;padding:9px 12px;border-bottom:1px solid var(--ts-border-soft);background:var(--ts-elevated);flex:0 0 auto}
.ts-ideoe-inspector__title{font-weight:700;font-size:var(--ts-fs-sm);letter-spacing:.06em;text-transform:uppercase;color:var(--ts-text)}
.ts-ideoe-inspector__scroll{flex:1 1 auto;overflow-y:auto;padding:12px;display:flex;flex-direction:column;gap:12px}
.ts-ideoe-card{border:1px solid var(--ts-border-soft);border-radius:10px;background:var(--ts-elevated);padding:10px;display:flex;flex-direction:column;gap:8px}
.ts-ideoe-card h3{margin:0;font-size:var(--ts-fs-sm);text-transform:uppercase;letter-spacing:.06em;color:var(--ts-muted)}
.ts-ideoe-row{display:flex;flex-direction:column;gap:4px}
.ts-ideoe-row label{font-size:var(--ts-fs-sm);color:var(--ts-muted)}
.ts-ideoe-hint{font-size:var(--ts-fs-sm);color:var(--ts-muted);line-height:1.4;margin:2px 0 0}
.ts-ideoe input[type=text],.ts-ideoe textarea,.ts-ideoe-inspector input[type=text],.ts-ideoe-inspector textarea,.ts-ideoe-inspector select{width:100%;box-sizing:border-box;background:var(--ts-sunken);border:1px solid var(--ts-border-soft);border-radius:6px;color:var(--ts-text);padding:6px 8px;font-size:var(--ts-fs);font-family:inherit;outline:none}
.ts-ideoe-inspector textarea{resize:vertical;min-height:46px}
.ts-ideoe-inspector input:focus,.ts-ideoe-inspector textarea:focus,.ts-ideoe-inspector select:focus{border-color:var(--ts-accent-line)}
.ts-ideoe-seg{display:flex;border:1px solid var(--ts-border-soft);border-radius:6px;overflow:hidden}
.ts-ideoe-seg button{flex:1 1 auto;background:var(--ts-sunken);color:var(--ts-muted);border:0;border-right:1px solid var(--ts-border-soft);padding:5px 4px;font-size:var(--ts-fs-sm);cursor:pointer}
.ts-ideoe-seg button:last-child{border-right:0}
.ts-ideoe-seg button.is-on{background:var(--ts-accent);color:var(--ts-accent-contrast);font-weight:700}
.ts-ideoe-langseg{display:inline-flex;border:1px solid var(--ts-border-soft);border-radius:8px;overflow:hidden}
.ts-ideoe-langseg button{background:var(--ts-sunken);color:var(--ts-muted);border:0;border-right:1px solid var(--ts-border-soft);padding:6px 11px;font-size:var(--ts-fs);font-weight:700;cursor:pointer}
.ts-ideoe-langseg button:last-child{border-right:0}
.ts-ideoe-langseg button.is-on{background:var(--ts-accent);color:var(--ts-accent-contrast)}
.ts-ideoe-checks{display:flex;flex-wrap:wrap;gap:8px}
.ts-ideoe-check{display:flex;align-items:center;gap:5px;font-size:var(--ts-fs-sm);color:var(--ts-text);cursor:pointer}
.ts-ideoe-pal{display:flex;flex-wrap:wrap;gap:5px;align-items:center}
/* Swatch ring and its hover "×" sit ON a user-chosen colour, so they stay
   achromatic white/black rather than following the UI theme. */
.ts-ideoe-sw{width:20px;height:20px;border-radius:4px;border:1px solid rgba(255,255,255,.25);position:relative;cursor:pointer}
.ts-ideoe-sw:hover::after{content:"×";position:absolute;inset:0;display:flex;align-items:center;justify-content:center;color:#fff;font-size:var(--ts-fs);background:rgba(0,0,0,.45);border-radius:4px}
.ts-ideoe-paladd{position:relative;overflow:hidden;display:inline-flex;align-items:center;gap:4px;height:20px;padding:0 9px;border:1px dashed var(--ts-border);border-radius:5px;background:var(--ts-elevated);color:var(--ts-muted);font-size:var(--ts-fs-sm);cursor:pointer;white-space:nowrap}
.ts-ideoe-paladd:hover{border-color:var(--ts-accent);color:var(--ts-text)}
.ts-ideoe-palinput{position:absolute;inset:0;width:100%;height:100%;margin:0;padding:0;border:0;opacity:0;cursor:pointer}
.ts-ideoe-prompt{width:100%;box-sizing:border-box;margin-top:5px;font:inherit;font-size:var(--ts-fs-sm);line-height:1.4;color:var(--ts-text);background:var(--ts-sunken);border:1px solid var(--ts-border-soft);border-radius:6px;padding:5px 7px;resize:vertical;min-height:38px}
.ts-ideoe-prompt:focus{outline:none;border-color:var(--ts-accent-line)}
.ts-ideoe-bbox{font-size:var(--ts-fs-xs);color:var(--ts-faint);font-variant-numeric:tabular-nums}
.ts-ideoe-btn{display:inline-flex;align-items:center;gap:5px;border:1px solid var(--ts-border);background:var(--ts-surface);color:var(--ts-text);border-radius:8px;padding:6px 11px;font-size:var(--ts-fs);cursor:pointer;font-weight:600;white-space:nowrap}
.ts-ideoe-btn:hover{background:var(--ts-surface-hover)}
.ts-ideoe-btn.primary{background:var(--ts-accent);border-color:var(--ts-accent-strong);color:var(--ts-accent-contrast)}
.ts-ideoe-btn.primary:hover{background:var(--ts-accent-strong)}
.ts-ideoe-btn.danger{background:var(--ts-surface);border-color:var(--ts-danger);color:var(--ts-danger)}
.ts-ideoe-btn.ghost{background:transparent}
.ts-ideoe-btn.small{padding:5px 9px;font-size:var(--ts-fs-sm)}
.ts-ideoe-btn:disabled{opacity:.35;cursor:default;pointer-events:none}
.ts-ideoe-keyanchor{position:fixed;left:-9999px;top:-9999px;width:2px;height:2px;opacity:0;pointer-events:none;resize:none}
.ts-ideoe-select{background:var(--ts-sunken);border:1px solid var(--ts-border-soft);border-radius:6px;color:var(--ts-text);padding:6px 8px;font-size:var(--ts-fs)}
.ts-ideoe-mp{display:inline-flex;align-items:center;gap:6px;border:1px solid var(--ts-border-soft);border-radius:8px;padding:3px 8px;background:var(--ts-sunken)}
.ts-ideoe-mplabel{font-size:var(--ts-fs-sm);color:var(--ts-muted)}
.ts-ideoe-mpinput{width:54px;background:var(--ts-elevated);border:1px solid var(--ts-border-soft);border-radius:5px;color:var(--ts-text);padding:4px 6px;font-size:var(--ts-fs);text-align:center}
.ts-ideoe-dims{font-size:var(--ts-fs-sm);color:var(--ts-accent);font-variant-numeric:tabular-nums;min-width:74px;text-align:right}
.ts-ideoe-mprange{-webkit-appearance:none;appearance:none;width:92px;height:4px;border-radius:3px;background:var(--ts-border-soft);outline:none;cursor:pointer}
.ts-ideoe-mprange::-webkit-slider-thumb{-webkit-appearance:none;appearance:none;width:14px;height:14px;border-radius:50%;background:var(--ts-accent);border:1px solid var(--ts-accent-strong);cursor:pointer}
.ts-ideoe-mprange::-moz-range-thumb{width:13px;height:13px;border:1px solid var(--ts-accent-strong);border-radius:50%;background:var(--ts-accent);cursor:pointer}
.ts-ideoe-mpval{font-size:var(--ts-fs-sm);color:var(--ts-text);font-variant-numeric:tabular-nums;min-width:24px;text-align:center}
.ts-ideoe-btnrow{display:flex;gap:6px;flex-wrap:wrap;align-items:center}
.ts-ideoe-auto__idea{width:100%;box-sizing:border-box;resize:vertical;min-height:56px;
  font-family:var(--ts-font);font-size:var(--ts-fs-sm);color:var(--ts-text);
  background:var(--ts-sunken);border:1px solid var(--ts-border-soft);border-radius:var(--ts-radius-sm);padding:6px 8px}
.ts-ideoe-auto__idea:focus-visible{outline:2px solid var(--ts-accent);outline-offset:1px}
.ts-ideoe-auto__status{min-height:14px;font-size:var(--ts-fs-sm);color:var(--ts-muted)}
.ts-ideoe-auto__status.is-error{color:var(--ts-danger)}
.ts-ideoe-auto__status.is-ok{color:var(--ts-success)}
.ts-ideoe-tip{position:fixed;z-index:12000;max-width:300px;background:var(--ts-elevated);color:var(--ts-text);border:1px solid var(--ts-border);border-radius:8px;padding:7px 10px;font-size:var(--ts-fs);line-height:1.45;box-shadow:var(--ts-shadow);pointer-events:none;opacity:0;transition:opacity .12s ease;white-space:normal}
.ts-ideoe-empty{color:var(--ts-faint);font-size:var(--ts-fs);text-align:center;padding:24px 8px}
.ts-ideoe-layers{flex:0 0 252px;display:flex;flex-direction:column;background:var(--ts-bg);min-height:0;min-width:0}
.ts-ideoe-blockpanel{flex:1 1 auto;min-height:0;overflow-y:auto;padding:10px;display:flex;flex-direction:column;gap:10px}
.ts-ideoe-resizer{flex:0 0 6px;cursor:col-resize;background:transparent;position:relative;z-index:6;align-self:stretch}
.ts-ideoe-resizer::after{content:"";position:absolute;left:2px;top:0;bottom:0;width:2px;background:var(--ts-border-soft);transition:background .1s}
.ts-ideoe-resizer:hover::after,.ts-ideoe-resizer.is-drag::after{background:var(--ts-accent)}
.ts-ideoe-vresizer{flex:0 0 7px;cursor:row-resize;background:transparent;position:relative}
.ts-ideoe-vresizer::after{content:"";position:absolute;top:2px;left:6px;right:6px;height:3px;border-radius:2px;background:var(--ts-border);transition:background .1s}
.ts-ideoe-vresizer:hover::after,.ts-ideoe-vresizer.is-drag::after{background:var(--ts-accent)}
.ts-ideoe-layers__head{display:flex;align-items:center;gap:7px;padding:9px 11px;border-bottom:1px solid var(--ts-border-soft);background:var(--ts-elevated);flex:0 0 auto}
.ts-ideoe-layers__title{font-weight:700;font-size:var(--ts-fs-sm);letter-spacing:.06em;text-transform:uppercase;color:var(--ts-text)}
.ts-ideoe-layers__count{font-size:var(--ts-fs-xs);color:var(--ts-faint);background:var(--ts-surface);border-radius:8px;padding:1px 7px;font-variant-numeric:tabular-nums}
.ts-ideoe-layers__list{flex:0 0 auto;min-height:56px;overflow-y:auto;padding:6px;display:flex;flex-direction:column;gap:4px}
.ts-ideoe-layers__foot{flex:0 0 auto;display:grid;grid-template-columns:1fr 1fr;gap:5px;padding:8px;border-top:1px solid var(--ts-border-soft);background:var(--ts-elevated)}
.ts-ideoe-layers__foot .ts-ideoe-btn{justify-content:center;padding:6px 4px}
.ts-ideoe-lrow{display:flex;align-items:center;gap:7px;padding:5px 6px;border:1px solid var(--ts-border-soft);border-radius:8px;background:var(--ts-elevated);cursor:grab;position:relative;touch-action:none}
.ts-ideoe-lrow:hover{border-color:var(--ts-border);background:var(--ts-surface-hover)}
.ts-ideoe-lrow.is-selected{border-color:var(--ts-accent);background:var(--ts-accent-soft);box-shadow:0 0 0 1px var(--ts-accent-line)}
.ts-ideoe-lrow.is-placeholder{opacity:.45;background:var(--ts-sunken);border-style:dashed;border-color:var(--ts-accent-line)}
.ts-ideoe-lrow.is-placeholder>*{visibility:hidden}
.ts-ideoe-ldrag{position:fixed;z-index:13000;pointer-events:none;margin:0;border-color:var(--ts-accent);background:var(--ts-surface-active);box-shadow:var(--ts-shadow);transform:scale(1.04);opacity:.97;cursor:grabbing}
/* Chip background is painted inline by JS from the block's own colour, so the
   glyph on top stays a fixed dark ink rather than a theme token. */
.ts-ideoe-lchip{flex:0 0 auto;width:24px;height:24px;border-radius:6px;display:flex;align-items:center;justify-content:center;font-size:var(--ts-fs);font-weight:800;color:#0b0e13;box-shadow:inset 0 0 0 1px rgba(0,0,0,.2)}
.ts-ideoe-lbody{flex:1 1 auto;min-width:0;display:flex;flex-direction:column;gap:1px;pointer-events:none}
.ts-ideoe-lname{font-size:var(--ts-fs);color:var(--ts-text);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;font-weight:600;line-height:1.25}
.ts-ideoe-lmeta{font-size:var(--ts-fs-xs);color:var(--ts-faint);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;line-height:1.2}
.ts-ideoe-lacts{position:absolute;right:3px;top:50%;transform:translateY(-50%);display:flex;gap:1px;opacity:0;transition:opacity .1s ease;background:var(--ts-elevated);border:1px solid var(--ts-border-soft);border-radius:6px;padding:2px;pointer-events:none}
.ts-ideoe-lrow:hover .ts-ideoe-lacts,.ts-ideoe-lrow.is-selected .ts-ideoe-lacts{opacity:1;pointer-events:auto}
.ts-ideoe-lact{width:19px;height:19px;display:flex;align-items:center;justify-content:center;border:0;background:transparent;color:var(--ts-muted);border-radius:4px;cursor:pointer;font-size:var(--ts-fs-xs);line-height:1;padding:0}
.ts-ideoe-lact:hover{background:var(--ts-surface-hover);color:var(--ts-text)}
.ts-ideoe-lact.danger:hover{background:var(--ts-surface-hover);color:var(--ts-danger)}
`;
    document.head.appendChild(style);
}

function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text != null) node.textContent = text;
    return node;
}

// Attach a localized hover tooltip: store the i18n KEY (resolved to the current
// language at show time, so tooltips follow the RU/EN switch for free).
function tip(node, key, vars) {
    if (node && key) {
        node.dataset.tip = key;
        if (vars && vars.n != null) node.dataset.tipN = String(vars.n);
    }
    return node;
}

function buildSegmented(options, getValue, onPick, labelFn) {
    const wrap = el("div", "ts-ideoe-seg");
    const buttons = [];
    options.forEach((opt) => {
        const btn = el("button", null, labelFn ? labelFn(opt) : opt);
        btn.addEventListener("click", () => { onPick(opt); refresh(); });
        wrap.appendChild(btn);
        buttons.push([opt, btn]);
    });
    function refresh() {
        const cur = getValue();
        buttons.forEach(([opt, btn]) => btn.classList.toggle("is-on", opt === cur));
    }
    refresh();
    return wrap;
}

function buildPalette(getArr, setArr, cap, lang) {
    const wrap = el("div", "ts-ideoe-pal");
    function render() {
        wrap.innerHTML = "";
        const arr = getArr() || [];
        arr.forEach((hex, i) => {
            const sw = el("div", "ts-ideoe-sw");
            sw.style.background = hex;
            tip(sw, "tip_palette_swatch");
            sw.addEventListener("click", () => {
                const next = arr.slice();
                next.splice(i, 1);
                setArr(next);
                render();
            });
            wrap.appendChild(sw);
        });
        if (arr.length < cap) {
            // A real <input type=color> overlaying the button: the native picker
            // anchors to the input's on-screen box, so it pops up right at the
            // button and tracks inspector scroll. A <label> wrapper activates the
            // input on click natively — the old zero-size hidden input + synthetic
            // .click() mis-anchored the popup (far below / off-screen when scrolled,
            // which read as "nothing happens" in the lower block palette).
            const add = el("label", "ts-ideoe-paladd");
            tip(add, "tip_add_color");
            const picker = el("input", "ts-ideoe-palinput");
            picker.type = "color";
            picker.ariaLabel = t("add_color", lang);
            picker.value = "#3A72FF";
            picker.addEventListener("change", () => {
                const hex = normHex(picker.value);
                if (hex) {
                    const next = (getArr() || []).slice();
                    if (!next.includes(hex)) next.push(hex);
                    setArr(cleanPalette(next, cap));
                }
                render();
            });
            // Keep the click from reaching inspector/stage handlers; never
            // preventDefault — the default action is what opens the picker.
            picker.addEventListener("click", (ev) => ev.stopPropagation());
            add.append(document.createTextNode(`＋ ${t("add_color", lang)}`), picker);
            wrap.appendChild(add);
        }
    }
    wrap.addEventListener("palettechange", render);
    render();
    return wrap;
}

// Shrink a text element's font-size (binary search) so it fits its own box on
// both axes — the WYSIWYG auto-fit, since the node has no explicit font-size
// control. Must be called after the element is in the DOM and sized.
function fitText(textEl, iters = 12) {
    const boxW = textEl.clientWidth;
    const boxH = textEl.clientHeight;
    if (boxW < 4 || boxH < 4) return;
    let lo = 6, hi = Math.max(8, boxH), best = 6;
    for (let i = 0; i < iters && lo <= hi; i++) {
        const mid = (lo + hi) >> 1;
        textEl.style.fontSize = `${mid}px`;
        if (textEl.scrollWidth <= boxW && textEl.scrollHeight <= boxH) { best = mid; lo = mid + 1; }
        else { hi = mid - 1; }
    }
    textEl.style.fontSize = `${best}px`;
}

export function openIdeogramEditor(node, { design, presets, onSave, onCoverSelected, onTemplateSelected, applyPresetSettings, showLayout, magicControl, characterReferences, objectReference, editSource, uploadObject, uploadBackground, characterPreview, promptLabel, portraitCount, characterNumbers, pasteImage, host, language, inspectorState, historyStudio, restoreHistory }) {
    ensureStyles();

    const work = JSON.parse(JSON.stringify(design));
    let layerIdea;
    const libraries = node._tsLibraryViews ??= {templates:{}, objects:{}, fonts:{}};
    work.blocks = sanitizeBlocks(work.blocks);
    work.style = work.style || {};
    if (!LANGS.includes(work.language)) work.language = DEFAULT_LANG;
    const layouts = layoutsList(presets);
    const stylePresets = presets?.styles || [];
    const MOOD_BY_ID = Object.fromEntries(MOOD_PRESETS.map((m) => [m.id, m]));
    const LIGHT_BY_ID = Object.fromEntries(LIGHTING_PRESETS.map((m) => [m.id, m]));
    const BG_BY_ID = Object.fromEntries(BACKGROUND_PRESETS.map((m) => [m.id, m]));
    const fontList = presets?.fonts || [];
    const fontMap = buildFontsById(presets);
    const uiLanguage = () => studioLocale(language || work.language);
    const tr = (key, vars) => t(key, uiLanguage(), vars);
    // Old editors saved the UI placeholder as part of the generation prompt.
    for (const block of work.blocks) {
        if (block.type === "obj" && !block.asset &&
            ["subject / graphic element", "субъект / графика"].includes(block.desc)) block.desc = "";
    }

    const backgroundId = "@background";
    let selectedId = host && inspectorState?.selected === backgroundId ? backgroundId : work.blocks.find(b => b.id === inspectorState?.selected)?.id || (host ? null : work.blocks[0]?.id || null);
    let lastClickInfo = { id: null, t: 0 };
    // Block ids whose object the user set explicitly via the object-preset
    // dropdown — a later brief change must NOT clobber these (hierarchy:
    // explicit object preset > brief subject > layout default).
    const userSetSubjects = new Set();
    // Teardown for an in-progress pointer drag (layer reorder / panel resize), so
    // closing the editor mid-drag can't leak window listeners or a floating clone.
    let activeDragCleanup = null;
    // Set by close(): stops the layout retry loop.
    let closed = false;

    const overlay = el("div", `${TS_UI_CLASS} ts-ideoe-overlay ts-ideoe`);
    const shell = el("div", "ts-ideoe-shell");

    // ── Header ──────────────────────────────────────────────────────────── //
    const header = el("div", "ts-ideoe-header");
    const title = el("div", "ts-ideoe-title", "TS Ideogram Designer");

    const addText = el("button", "ts-ideoe-btn");
    const addObj = el("button", "ts-ideoe-btn");
    const paths = {
        duplicate: "M8 8h11v11H8z M5 15H3V3h12v2",
        delete: "M6 6l12 12M18 6L6 18",
        layer_up: "M5 15l7-7 7 7",
        layer_down: "M5 9l7 7 7-7",
    };
    function layerButton(action, className) {
        const button = tip(el("button", className), "tip_" + action);
        button.type = "button";
        button.ariaLabel = tr("tip_" + action);
        button.innerHTML = `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${paths[action]}"/></svg>`;
        return button;
    }
    const dupBtn = layerButton("duplicate", "ts-ideoe-btn");
    const delBtn = layerButton("delete", "ts-ideoe-btn danger");
    const undoBtn = el("button", "ts-ideoe-btn", "↶");
    const redoBtn = el("button", "ts-ideoe-btn", "↷");
    undoBtn.disabled = true;
    redoBtn.disabled = true;
    const clearBtn = el("button", "ts-ideoe-btn danger");

    const langSeg = el("div", "ts-ideoe-langseg");
    const langButtons = LANGS.map((lng) => {
        const b = el("button", null, lng.toUpperCase());
        b.addEventListener("click", () => setLanguage(lng));
        langSeg.appendChild(b);
        return [lng, b];
    });

    const aspectSel = el("select", "ts-ideoe-select");
    ASPECT_RATIOS.forEach((ar) => {
        const o = el("option", null, ar);
        o.value = ar;
        aspectSel.appendChild(o);
    });

    const mpWrap = el("div", "ts-ideoe-mp");
    const mpLabel = el("span", "ts-ideoe-mplabel");
    const mpInput = el("input", "ts-ideoe-mprange");
    mpInput.type = "range";
    mpInput.min = String(MIN_MEGAPIXELS);
    mpInput.max = String(MAX_MEGAPIXELS);
    mpInput.step = "0.1";
    const mpVal = el("span", "ts-ideoe-mpval");
    const dimsReadout = el("span", "ts-ideoe-dims");
    mpWrap.append(mpLabel, mpInput, mpVal, dimsReadout);

    const cancelBtn = el("button", "ts-ideoe-btn");
    const saveBtn = el("button", "ts-ideoe-btn primary");

    // Block CRUD (+Text/+Object/Duplicate/Delete) lives in the layers panel
    // footer now; the header keeps only document-level controls.
    header.append(title, el("div", "ts-ideoe-spacer"),
        undoBtn, redoBtn, langSeg, aspectSel, mpWrap, clearBtn, cancelBtn, saveBtn);

    // Hover tooltips for every toolbar control (localized at show time).
    tip(addText, "tip_add_text"); tip(addObj, "tip_add_obj");
    tip(undoBtn, "tip_undo"); tip(redoBtn, "tip_redo");
    tip(clearBtn, "tip_clear"); tip(aspectSel, "tip_aspect");
    tip(mpInput, "tip_megapixels");
    tip(cancelBtn, "tip_cancel"); tip(saveBtn, "tip_save");
    langButtons.forEach(([, b]) => tip(b, "tip_language"));

    function relabelHeader() {
        addText.textContent = tr("add_text").replace(/^[+＋]\s*/, "");
        addObj.textContent = tr("add_obj").replace(/^[+＋]\s*/, "");
        layersTitle.textContent = tr("layers_title");
        inspectorTitle.textContent = tr("layout_settings");
        cancelBtn.textContent = tr("cancel");
        saveBtn.textContent = tr("save");
        clearBtn.textContent = tr("clear");
        mpLabel.textContent = tr("mp_label");
        mpInput.value = String(work.megapixels ?? DEFAULT_MEGAPIXELS);
        mpVal.textContent = Number(work.megapixels ?? DEFAULT_MEGAPIXELS).toFixed(1);
        if (![...aspectSel.options].some(option => option.value === work.aspect_ratio))
            aspectSel.add(new Option(work.aspect_ratio.replace("x", ":"), work.aspect_ratio));
        aspectSel.value = work.aspect_ratio;
        updateDimsReadout();
        langButtons.forEach(([lng, b]) => b.classList.toggle("is-on", lng === work.language));
    }

    function updateDimsReadout() {
        const d = dimsFromAspectMp(work.aspect_ratio, work.megapixels ?? DEFAULT_MEGAPIXELS);
        dimsReadout.textContent = `${d.w}×${d.h}`;
    }

    // ── Body ────────────────────────────────────────────────────────────── //
    const body = el("div", "ts-ideoe-body");
    const stageWrap = el("div", "ts-ideoe-stagewrap");
    const stage = el("div", "ts-ideoe-stage");
    const artboard = el("div", "ts-ideoe-artboard");
    const grid = el("div", "grid");
    let refImgEl = null;
    // The catalog ID tracks untouched templates for aspect changes only.
    function visualState() {
        return JSON.stringify([work.layout_id, work.blocks, work.style, work.high_level_description,
            work.background, work.background_palette, work.ref, work.language]);
    }
    let previewSignature = work.catalogArtwork ? visualState() : "";
    function syncCatalogArtwork() {
        if (work.catalogArtwork && visualState() !== previewSignature) delete work.catalogArtwork;
    }
    const blocksLayer = el("div");
    blocksLayer.style.cssText = "position:absolute;inset:0";
    artboard.append(grid, blocksLayer);
    stage.appendChild(artboard);
    stageWrap.appendChild(stage);

    // Layers panel (left): the block stack, frontmost at the top — mirrors a
    // Photoshop layers list. Selection + drag-reorder drive the canvas z-order
    // (which is simply the work.blocks array order).
    const layersPanel = el("div", "ts-ideoe-layers");
    const layersHead = el("div", "ts-ideoe-layers__head");
    const layersTitle = el("div", "ts-ideoe-layers__title", "Layers");
    const layersCount = el("div", "ts-ideoe-layers__count", "0");
    tip(layersHead, "tip_layers");
    layersHead.append(layersTitle, layersCount);
    const layersList = el("div", "ts-ideoe-layers__list");
    const layersFoot = el("div", "ts-ideoe-layers__foot");
    layersFoot.append(addText, addObj, dupBtn, delBtn);
    const blockPanel = el("div", "ts-ideoe-blockpanel");
    layersPanel.append(layersHead, layersList, layersFoot, blockPanel);
    const backgroundRow = el("button", "studio-background-layer");
    backgroundRow.type = "button";
    const backgroundSwatch = el("span", "ts-ideoe-lchip");
    const backgroundName = el("strong", "", tr("background"));
    backgroundRow.append(backgroundSwatch, backgroundName);
    backgroundRow.onclick = () => {
        selectBlock(selectedId === backgroundId ? null : backgroundId);
        backgroundRow.focus({preventScroll:true});
    };
    if (host) {
        backgroundRow.classList.add("ts-ideoe-btn");
        const photo = el("button","ts-ideoe-btn",studioText(uiLanguage(),"scenePhoto"));
        photo.onclick = editSource;
        photo.dataset.dropAction = "source";
        photo.dataset.help = "openSource";
        addObj.dataset.dropAction = "layer";
        backgroundRow.dataset.dropAction = "background";
        layersFoot.replaceChildren(photo, backgroundRow, addText, addObj);
        const icons = ["M3 5h18v14H3z M3 16l6-6 4 4 3-3 5 5 M16 8h1",
            "M3 4h18v16H3z M3 17l7-9 8 12", "M5 8V5h14v3 M12 5v14 M9 19h6",
            "M12 2 3 7v10l9 5 9-5V7zM3 7l9 5 9-5M12 12v10"];
        [...layersFoot.children].forEach((btn, i) => {
            btn.style.setProperty("--scene-icon", 'url("data:image/svg+xml,' + encodeURIComponent(
                '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="black" stroke-width="1.8" stroke-linejoin="round"><path d="'+icons[i]+'"/></svg>') + '")');
        });
    }

    const inspector = el("div", "ts-ideoe-inspector");
    const inspectorHead = el("div", "ts-ideoe-inspector__head");
    const inspectorTitle = el("div", "ts-ideoe-inspector__title", "General settings");
    inspectorHead.append(inspectorTitle);
    const inspectorScroll = el("div", "ts-ideoe-inspector__scroll");
    inspector.append(inspectorHead, inspectorScroll);

    let saveTimer;
    // The scene sentence of an idea stops describing the artboard once its
    // layers are deleted or rewritten; the flag tells build_caption to write
    // the sentence from the layers instead (see hldIsStale).
    function syncHldStale() {
        // Written only when true: an untouched design keeps the exact shape it
        // had (no new key, no spurious change).
        if ((syncPresetCopy(work) || syncTemplateScene(work)) && layerIdea) layerIdea.value = work.high_level_description;
        if (host) refreshBackground();
    }

    /** Lay a caption out on the artboard; false when the text is not one yet. */
    function applyJsonText(text) {
        const caption = parseCaptionObject(String(text || ""));
        const design = caption ? captionToDesign(caption, work) : null;
        if (!design) return false;
        loadDesignIntoEditor(design);
        return true;
    }

    // ── Undo / redo: snapshot history of the whole editor state ──────────── //
    // The studio commits completed gestures and groups successive input in one field.
    const HISTORY_MAX = 100;
    const history = inspectorState ? (inspectorState.history ??= {stack:[],sel:[],index:-1}) : {stack:[],sel:[],index:-1};
    let groupedField = null;

    function updateHistoryButtons() {
        undoBtn.disabled = history.index <= 0;
        redoBtn.disabled = history.index >= history.stack.length - 1;
    }

    function pushHistory(field = null) {
        if (closed || activeDragCleanup || inlineEl) return;
        // The flag is derived from the layers: brought up to date BEFORE the
        // snapshot, or it would land as an undo step of its own one tick later.
        syncHldStale();
        syncCatalogArtwork();
        const snap = JSON.stringify(historyStudio ? {...work, studio:historyStudio()} : work);
        const merge = field && field === groupedField && history.index > 0 && history.index === history.stack.length - 1;
        groupedField = field;
        if (snap === history.stack[history.index]) return false;
        if (merge) {
            history.stack[history.index] = snap;
            history.sel[history.index] = selectedId;
            return true;
        }
        history.stack.length = history.index + 1;  // editing after undo kills the redo tail
        history.sel.length = history.index + 1;
        history.stack.push(snap);
        history.sel.push(selectedId);
        if (history.stack.length > HISTORY_MAX) { history.stack.shift(); history.sel.shift(); }
        history.index = history.stack.length - 1;
        updateHistoryButtons();
        return true;
    }

    function applyHistorySnapshot() {
        const snap = history.stack[history.index];
        if (!snap) return;
        // Mutate `work` in place (same contract as loadDesignIntoEditor) so
        // every closure keeps its reference; block ids persist through the
        // JSON round-trip, so the selection can be restored exactly.
        const fresh = JSON.parse(snap);
        Object.keys(work).forEach((k) => delete work[k]);
        Object.assign(work, fresh);
        work.blocks = sanitizeBlocks(work.blocks);
        work.style = work.style || {};
        previewSignature = work.catalogArtwork ? visualState() : "";
        selectedId = history.sel[history.index] ?? null;
        if (selectedId && selectedId !== backgroundId && !work.blocks.some((b) => b.id === selectedId)) {
            selectedId = work.blocks[0]?.id || null;
        }
        userSetSubjects.clear();  // ownership marks describe edits that were just rewound
        if (restoreHistory) {
            inspectorState.selected = selectedId;
            restoreHistory(work);
            return;
        }
        relabelHeader();
        layoutArtboard();
        renderReference();
        renderBlocks();
        renderLayers();
        renderBlockPanel();
        renderInspector();
        updateHistoryButtons();
    }

    function performUndo() {
        if (activeDragCleanup || inlineEl) return;
        pushHistory();  // flush edits made since the last tick, so they undo first
        if (history.index <= 0) return;
        history.index -= 1;
        applyHistorySnapshot();
    }

    function performRedo() {
        if (activeDragCleanup || inlineEl) return;
        pushHistory();
        if (history.index >= history.stack.length - 1) return;
        history.index += 1;
        applyHistorySnapshot();
    }

    // The tick doubles as a focus safety net: parkFocus() reclaims any escape
    // route the explicit call sites below miss (worst case ~500ms exposure).
    const historyTimer = host ? null : setInterval(() => { parkFocus(); pushHistory(); }, 500);

    // Resizable, fluid panels: drag the dividers to set the layers/inspector
    // widths (and the vertical divider for the layers-list height); the stage
    // flexes to fill the rest. All sizes persist per-user via readPanelSize.
    // The left column now holds the layers list AND the selected block's
    // settings, so it needs more room than the layers-only version (new key
    // invalidates the old narrow saved width).
    const LAYERS_W = { def: host ? 315 : 252, min: 200, max: 430, key: host ? "ts.ideogram.studioInspectorWidth" : "ts.ideoe.leftW" };
    const INSPECTOR_W = { def: 340, min: 268, max: 520, key: "ts.ideoe.inspectorW" };
    function readPanelSize(cfg) {
        try { const v = parseInt(localStorage.getItem(cfg.key), 10); if (Number.isFinite(v)) return clamp(v, cfg.min, cfg.max); } catch { /* ignore */ }
        return cfg.def;
    }
    function savePanelSize(cfg, w) { try { localStorage.setItem(cfg.key, String(Math.round(w))); } catch { /* ignore */ } }
    if (!host) layersPanel.style.flex = `0 0 ${readPanelSize(LAYERS_W)}px`;
    inspector.style.flex = `0 0 ${readPanelSize(INSPECTOR_W)}px`;
    function makeResizer(panel, cfg, grow) {
        // grow = +1 when dragging right enlarges the panel (a LEFT-side panel),
        // -1 when dragging right shrinks it (a RIGHT-side panel).
        const divEl = el("div", "ts-ideoe-resizer");
        divEl.addEventListener("pointerdown", (ev) => {
            ev.preventDefault();
            const startX = ev.clientX;
            const startW = panel.getBoundingClientRect().width;
            divEl.classList.add("is-drag");
            function onMove(e) {
                const w = clamp(startW + grow * (e.clientX - startX), cfg.min, cfg.max);
                panel.style.flex = `0 0 ${w}px`;
                layoutArtboard();
                refitBlocks();
            }
            function onUp() {
                activeDragCleanup = null;
                window.removeEventListener("pointermove", onMove);
                window.removeEventListener("pointerup", onUp);
                window.removeEventListener("pointercancel", onUp);
                divEl.classList.remove("is-drag");
                savePanelSize(cfg, panel.getBoundingClientRect().width);
            }
            window.addEventListener("pointermove", onMove);
            window.addEventListener("pointerup", onUp);
            window.addEventListener("pointercancel", onUp);
            activeDragCleanup = onUp;
        });
        return divEl;
    }
    // Vertical divider between the layers list and the block settings (same
    // column): drag to resize the layers area; the height persists.
    const LAYERS_LIST_H = { def: 200, min: 80, max: 640, key: "ts.ideoe.listH" };
    if (!host) layersList.style.height = `${readPanelSize(LAYERS_LIST_H)}px`;
    function makeVResizer(targetEl, cfg) {
        const divEl = el("div", "ts-ideoe-vresizer");
        divEl.addEventListener("pointerdown", (ev) => {
            ev.preventDefault();
            const startY = ev.clientY;
            const startH = targetEl.getBoundingClientRect().height;
            divEl.classList.add("is-drag");
            function onMove(e) {
                targetEl.style.height = `${clamp(startH + e.clientY - startY, cfg.min, cfg.max)}px`;
            }
            function onUp() {
                activeDragCleanup = null;
                window.removeEventListener("pointermove", onMove);
                window.removeEventListener("pointerup", onUp);
                window.removeEventListener("pointercancel", onUp);
                divEl.classList.remove("is-drag");
                savePanelSize(cfg, targetEl.getBoundingClientRect().height);
            }
            window.addEventListener("pointermove", onMove);
            window.addEventListener("pointerup", onUp);
            window.addEventListener("pointercancel", onUp);
            activeDragCleanup = onUp;
        });
        return divEl;
    }
    if (!host) layersPanel.insertBefore(makeVResizer(layersList, LAYERS_LIST_H), blockPanel);

    // Columns: general settings on the LEFT, layers + block settings on the
    // RIGHT (the stage flexes between). The grow sign flips with the side.
    let overview;
    if (host) {
        const nav = el("nav", "studio-design-tabs");
        const ideaBox = el("section", "ts-ideoe-card studio-layer-idea");

        layerIdea = attachPromptTags(el("div", "ts-ideoe-prompt"), promptLabel, portraitCount, 1, characterNumbers);
        layerIdea.dataset.help = "idea";
        layerIdea.dataset.placeholder = studioText(uiLanguage(),"emptyIdea");
        layerIdea.dataset.inspectorKey = "idea";
        layerIdea.oninput = () => { work.high_level_description = layerIdea.value; };
        const promptField = el("div", "studio-idea-field");
        const resize = el("button", "studio-idea-resize");
        resize.type = "button";
        resize.title = resize.ariaLabel = tr("resize_idea");
        const setHeight = height => { layerIdea.style.height = Math.max(80, height) + "px"; };
        let drag;
        resize.onpointerdown = event => {
            if (event.button !== 0 || !event.isPrimary) return;
            event.preventDefault();
            drag = {y:event.clientY, height:layerIdea.offsetHeight};
            resize.setPointerCapture(event.pointerId);
        };
        resize.onpointermove = event => {
            if (drag && resize.hasPointerCapture(event.pointerId))
                setHeight(drag.height + event.clientY - drag.y);
        };
        resize.onlostpointercapture = () => { drag = null; };
        resize.onkeydown = event => {
            if (!["ArrowUp", "ArrowDown"].includes(event.key)) return;
            event.preventDefault();
            event.stopPropagation();
            setHeight(layerIdea.offsetHeight + (event.key === "ArrowUp" ? -24 : 24));
        };
        promptField.append(layerIdea, resize);
        ideaBox.append(promptField);
        magicControl?.(promptField);
        characterReferences?.(ideaBox, promptField);
        const upper = overview = el("div", "studio-layer-overview");
        upper.append(ideaBox, layersFoot, layersHead, layersList);
        const templates = el("button", "ts-ui-btn", studioText(uiLanguage(), "templates"));
        templates.type = "button";
        templates.dataset.key = templates.dataset.help = "templates";
        templates.onclick = browseTemplates;
        nav.append(templates);
        if (presets?.designs?.length) upper.append(savedDesigns());
        layersPanel.append(nav, upper, blockPanel);
        body.append(stageWrap, layersPanel);
    } else body.append(inspector, makeResizer(inspector, INSPECTOR_W, +1), stageWrap,
        makeResizer(layersPanel, LAYERS_W, -1), layersPanel);
    shell.append(header, body);
    overlay.appendChild(shell);
    (host || document.body).appendChild(overlay);
    if (host) {
        overlay.classList.add("ts-studio-embedded");
        for (const control of [title, cancelBtn, saveBtn, langSeg]) control.hidden = true;
        const history = el("div", "studio-history");
        history.append(undoBtn, redoBtn);
        host.closest(".ts-studio").querySelector(".studio-design-views")?.append(history);
        header.hidden = true;
    }

    // Keyboard-focus anchor. ComfyUI's own hotkey service (window capture,
    // registered before ours — unbeatable by event order) skips events whose
    // target is a text field; without this, Ctrl+Z inside the editor reaches
    // the GRAPH's ChangeTracker, undoes the node-add and tears the modal down.
    // Keeping focus parked on a hidden read-only textarea makes every editor
    // hotkey invisible to the graph, while onKey below special-cases the
    // anchor so OUR shortcuts still fire. Trade-off: Tab-navigation between
    // editor buttons is sacrificed (focus snaps back) — acceptable for a
    // pointer-driven canvas tool.
    const keyAnchor = el("textarea", "ts-ideoe-keyanchor");
    keyAnchor.readOnly = true;
    keyAnchor.tabIndex = -1;
    keyAnchor.setAttribute("aria-hidden", "true");
    overlay.appendChild(keyAnchor);
    // Re-park whenever focus has escaped the modal entirely (onto <body> or a
    // canvas-world element): every such state re-arms ComfyUI's own hotkeys.
    // Escapes happen after inline-editor teardown, window.prompt/confirm/alert,
    // file dialogs, and any inspector re-render that removes the focused field.
    // Never steals focus from a live field INSIDE the modal.
    function parkFocus() {
        if (closed || host) return;
        const t = document.activeElement;
        if (!t || t === document.body || !overlay.contains(t)) keyAnchor.focus();
    }
    overlay.addEventListener("focusin", (ev) => {
        if (host || ev.target.closest?.("dialog, [role=separator]")) return;
        const t = ev.target;
        if (t === keyAnchor) return;
        const tag = t?.tagName;
        if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || t?.isContentEditable) return;
        keyAnchor.focus();  // buttons don't need to hold focus; keep hotkeys armed
    });
    // Clicking empty stage/canvas areas blurs whatever field had focus onto
    // <body>; re-park it on the anchor or the next Ctrl+Z would hit the graph.
    overlay.addEventListener("pointerup", (ev) => {
        if (ev.target.closest?.("dialog, [role=separator], summary, [contenteditable], [draggable=true]")) return;
        if (host && !ev.target.closest?.("button, .ts-ideoe-stagewrap, .ts-ideoe-artboard, .ts-ideoe-lrow")) return;
        const t = document.activeElement;
        const tag = t?.tagName;
        if (t === keyAnchor || tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || t?.isContentEditable) return;
        keyAnchor.focus({preventScroll:true});
    });

    // ── Tooltips: one floating bubble, shown on hover over any [data-tip] ───── //
    // The element stores the i18n KEY; the text is resolved in the current
    // language at show time, so tooltips localize together with the rest of the UI.
    const tipEl = el("div", "ts-ideoe-tip");
    overlay.appendChild(tipEl);
    let tipTimer = null;
    let tipTarget = null;
    function positionTip(target) {
        const r = target.getBoundingClientRect();
        const tr2 = tipEl.getBoundingClientRect();
        let left = r.left + r.width / 2 - tr2.width / 2;
        let top = r.bottom + 8;
        left = Math.max(8, Math.min(left, window.innerWidth - tr2.width - 8));
        if (top + tr2.height > window.innerHeight - 8) top = Math.max(8, r.top - tr2.height - 8);
        tipEl.style.left = `${left}px`;
        tipEl.style.top = `${top}px`;
    }
    function showTip(target) {
        const key = target.dataset.tip;
        if (!key) return;
        const vars = target.dataset.tipN != null ? { n: target.dataset.tipN } : undefined;
        tipEl.textContent = tr(key, vars);
        tipEl.style.opacity = "1";
        positionTip(target);
    }
    function hideTip() { tipTarget = null; clearTimeout(tipTimer); tipEl.style.opacity = "0"; }
    overlay.addEventListener("mouseover", (e) => {
        if (host) return; // Embedded controls use the studio's shared help.
        const tEl = e.target.closest?.("[data-tip]");
        if (!tEl || tEl === tipTarget) return;
        tipTarget = tEl;
        clearTimeout(tipTimer);
        tipTimer = setTimeout(() => { if (tipTarget === tEl) showTip(tEl); }, 350);
    });
    overlay.addEventListener("mouseout", (e) => {
        const tEl = e.target.closest?.("[data-tip]");
        if (tEl && tEl === tipTarget) hideTip();
    });
    overlay.addEventListener("pointerdown", hideTip, true);

    // ── Artboard sizing + style preview ─────────────────────────────────── //
    function layoutArtboard() {
        const availW = stageWrap.clientWidth - 32;
        const availH = stageWrap.clientHeight - 32;
        if (availW <= 0 || availH <= 0) return;
        const box = aspectFitBox(work.aspect_ratio, availW, availH);
        stage.style.width = `${box.w}px`;
        stage.style.height = `${box.h}px`;
        artboard.style.width = `${box.w}px`;
        artboard.style.height = `${box.h}px`;
    }
    function artboardSize() {
        const r = artboard.getBoundingClientRect();
        return { w: r.width || 1, h: r.height || 1, left: r.left, top: r.top };
    }
    function photoFill() {
        const ref = work.background_image;
        return ref && 'center / cover no-repeat url("' + inputViewUrl(ref.filename, ref.subfolder, ref.type) + '")';
    }
    function applyStylePreview() {
        if (work.background_image) {
            artboard.style.background = photoFill();
            return;
        }
        const preset = selectedBackground();
        if (host) previewBackground(artboard, preset ? "" : proofBackground(work));
        if (preset) {
            artboard.style.background = 'center / 100% 100% no-repeat url("' + backgroundArtwork(preset.id) + '")';
            return;
        }
        if (work.templateRevision && !work.background_explicit) {
            artboard.style.background = "color-mix(in srgb, var(--studio-artboard, var(--ts-surface)) 22%, #888)";
            return;
        }
        // The artboard tint reflects the whole-image palette AND the background
        // palette, so switching either set of colours is visible on the canvas.
        const pal = [...(work.style?.color_palette || []), ...(work.background_palette || [])];
        const css = paletteGradientCss(pal, { alpha: 1, mesh: true });
        artboard.style.background = css || "";
    }

    function onStyleChange() {
        renderBlocks();
    }

    // Re-run the text auto-fit on the EXISTING block DOM. Block geometry is in
    // percent, so panel/stage resizes only need a refit — not the full DOM
    // rebuild renderBlocks does (which is far too heavy per resize event).
    function refitBlocks() {
        blocksLayer.querySelectorAll(host ? ".ts-ideoe-block__text" : ".ts-ideoe-block__text, .ts-ideoe-block__obj").forEach((n) => fitText(n));
    }

    function renderReference() {
        if (refImgEl) { refImgEl.remove(); refImgEl = null; }
        const ref = work.ref;
        if (ref?.filename && !work.ref_hidden) {
            refImgEl = el("img", "ts-ideoe-ref");
            refImgEl.src = inputViewUrl(ref.filename, ref.subfolder, ref.type);
            artboard.insertBefore(refImgEl, grid);
        }
        applyStylePreview();
    }

    // ── Blocks ──────────────────────────────────────────────────────────── //
    function getSelected() {
        return work.blocks.find((b) => b.id === selectedId) || null;
    }

    function addHandles(div, block) {
        for (const dir of ["nw", "ne", "sw", "se", "n", "s", "e", "w"]) {
            const handle = el("div", "ts-ideoe-handle " + dir);
            tip(handle, "tip_resize_handle");
            handle.addEventListener("pointerdown", ev => startDrag(ev, block, dir));
            div.append(handle);
        }
    }

    function blockElement(id) {
        return [...blocksLayer.children].find(div => div.dataset.id === id);
    }

    function presetImage(block) {
        if (!host || block.type !== "obj" || block.asset || !block.desc) return "";
        return templateSample(work,block) || objectSample(block);
    }

    function updateContent(block) {
        syncCatalogArtwork();
        const div = blockElement(block.id);
        const row = [...layersList.children].find(item => item.dataset.id === block.id);
        const name = layerName(block);
        if (row) row.querySelector(".ts-ideoe-lname").textContent = name;
        if (!div) return;
        const trace = block.trace;
        if (trace) div.classList.toggle("is-traced", !work.ref_hidden && !!trace.filename &&
            trace.filename === work.ref?.filename && trace.content === (block.text || block.desc) &&
            ["x","y","w","h"].every(key => trace.rect?.[key] === block.rect?.[key]));
        const text = div.querySelector(".ts-ideoe-block__text");
        if (text) {
            text.textContent = applyCase(block.text || "", block.case);
            fitText(text);
            if (host) previewType(text,block,work);
        }
        if (block.type === "obj" && !div.classList.contains("has-character-reference")
                && (div.dataset.preset || "") !== presetImage(block)) {
            renderBlocks();
            if (row) row.querySelector(".ts-ideoe-lchip")?.replaceWith(layerChip(block));
            return;
        }
        const label = div.querySelector(".ts-ideoe-block__obj:not(:has(img))");
        if (label) label.textContent = name;
    }

    function renderBlocks() {
        syncCatalogArtwork();
        applyStylePreview();
        blocksLayer.innerHTML = "";
        work.blocks.forEach((block, i) => {
            const r = block.rect || { x: 0.1, y: 0.1, w: 0.3, h: 0.2 };
            const div = el("div", "ts-ideoe-block");
            div.dataset.id = block.id;
            // Stack by array order so the layers panel reorder is visible on the
            // canvas (last in the array = frontmost). Selection no longer forces
            // a block on top — z-order must reflect the real layer order.
            div.style.zIndex = String(i + 1);
            tip(div, "tip_block_rect");
            div.classList.toggle("is-obj", block.type === "obj");
            div.classList.toggle("is-visual", block.type === "text" && !!block.visual_only);
            div.classList.toggle("is-selected", block.id === selectedId);
            const trace = block.trace;
            div.classList.toggle("is-traced", !work.ref_hidden && !!trace?.filename && trace.filename === work.ref?.filename
                && trace.content === (block.text || block.desc)
                && ["x","y","w","h"].every(key => trace.rect?.[key] === r[key]));
            div.style.left = `${r.x * 100}%`;
            div.style.top = `${r.y * 100}%`;
            div.style.width = `${r.w * 100}%`;
            div.style.height = `${r.h * 100}%`;
            // WYSIWYG: a block's own palette tints/gradients its rectangle live.
            const bpal = cleanPalette(block.color_palette || [], ELEMENT_PALETTE_CAP);
            if (bpal.length) div.style.background = paletteGradientCss(bpal, { alpha: 0.55, mesh: false });

            let textEl = null;
            let fitEl = null;  // the content element auto-fitted to the block (text OR obj)
            if (block.type === "text" && !block.visual_only) {
                const leg = block.legibility || {};
                // Plate (solid_block) — a solid color block behind the text;
                // overrides the type tint so it shows live in the editor.
                if (leg.solid_block) div.style.background = normHex(block.plate_color) || "#1A1A1A";
                textEl = el("div", "ts-ideoe-block__text");
                textEl.textContent = applyCase(block.text || "", block.case);
                textEl.style.color = normHex(block.color) || "#ffffff";
                textEl.style.fontFamily = fontFamilyForPreset(block.font_preset_id);
                textEl.style.fontWeight = weightToCss(block.weight);
                textEl.style.textAlign = block.align || "center";
                textEl.style.justifyContent = block.align === "left" ? "flex-start" : block.align === "right" ? "flex-end" : "center";
                textEl.style.paintOrder = "stroke fill";
                textEl.style.letterSpacing = /condensed|narrow|compact/i.test(block.font_preset_id) ? "-.035em" : "normal";
                if (leg.outline) {
                    const oc = normHex(block.outline_color) || "#000000";
                    textEl.style.webkitTextStroke = `0.065em ${oc}`;
                    textEl.style.textShadow = `0 1px 3px ${oc}`;
                } else {
                    textEl.style.webkitTextStroke = "0";
                    textEl.style.textShadow = "0 1px 2px rgba(0,0,0,.7)";
                }
                div.appendChild(textEl);
                if (host) previewType(textEl,block,work);
                fitEl = textEl;
            } else if (block.type === "obj") {
                const portrait = !block.asset && characterPreview?.(block.id, block.role);
                const asset = portrait || block.asset;
                const preset = asset ? "" : presetImage(block);
                if (preset) div.dataset.preset = preset;
                div.classList.toggle("has-character-reference", !!portrait && !["auto","product"].includes(portrait.referenceRole));
                const objEl = el("div", "ts-ideoe-block__obj", asset || preset ? "" : layerName(block));
                if (asset || preset) {
                    const image = new Image();
                    image.decoding = "async";
                    if (asset) image.src = inputViewUrl(asset.filename, asset.subfolder, asset.type);
                    else if (!preset.startsWith("{")) image.src = objectArtwork(preset);
                    image.alt = "";
                    image.draggable = false;
                    image.style.cssText = "width:100%;height:100%;object-fit:contain";
                    objEl.append(image);
                    if (block.asset && block.removeBackground) previewSubject(image,block.asset,"",true);
                    else if (block.role !== "mockup_art" && (portrait || preset))
                        previewSubject(image,portrait,preset);
                }
                div.appendChild(objEl);
                if (!host && !asset) fitEl = objEl;
            }
            const label = el("div", "ts-ideoe-block__label",
                block.type === "obj" ? tr("badge_obj") : (block.visual_only ? "↳" : tr("badge_text")));
            div.appendChild(label);

            if (block.id === selectedId) addHandles(div, block);

            // Single click → select + drag. Manual double-click detection (the
            // native dblclick is suppressed by startDrag's preventDefault).
            div.addEventListener("pointerdown", (ev) => {
                if (ev.target.classList.contains("ts-ideoe-handle")) return;
                // Alt+drag clones the block and drags the copy (original stays put).
                if (ev.altKey) {
                    ev.preventDefault();
                    ev.stopPropagation();
                    lastClickInfo = { id: null, t: 0 };
                    startDrag(ev, cloneBlockAt(block), "move");
                    return;
                }
                const now = Date.now();
                if (lastClickInfo.id === block.id && now - lastClickInfo.t < 350) {
                    lastClickInfo = { id: null, t: 0 };
                    ev.preventDefault();
                    ev.stopPropagation();
                    startInlineEdit(block);
                    return;
                }
                lastClickInfo = { id: block.id, t: now };
                selectBlock(block.id, true);
                startDrag(ev, block, "move");
            });
            blocksLayer.appendChild(div);
            if (fitEl) fitText(fitEl);
        });
    }

    // ── Layers panel (left) ─────────────────────────────────────────────── //
    function layerName(block) {
        if (block.type === "obj") {
            if (block.asset) return studioText(uiLanguage(),"imageLayer") + " · " + block.asset.filename;
            const assigned = characterPreview?.(block.id, block.role);
            if (assigned?.characterNumber) return studioText(uiLanguage(), "autoSlot") + " " + assigned.characterNumber;
            if (block.role === "logo") return studioText(uiLanguage(),"logoSlot");
            if (block.role === "presenter") return studioText(uiLanguage(),"presenterSlot");
            const desc = (block.desc || "").trim();
            const preset = objectPresets.find(item => item.desc_snippet === desc);
            if (preset) return localizedName(preset, uiLanguage());
            return objectLabel(desc, block.role, uiLanguage(), tr("badge_obj"));
        }
        const text = (block.text || "").split("\n")[0].trim();
        return text || tr("layer_untitled");
    }
    function layerChip(block) {
        const chip = el("div", "ts-ideoe-lchip");
        // Layer-type chips are editor chrome (not artwork), so they follow the
        // theme. CSS variables resolve here because the chip lives inside the
        // token-scoped overlay.
        const asset = block.type === "obj" && (block.asset || characterPreview?.(block.id, block.role));
        const preset = asset ? "" : presetImage(block);
        if (asset || preset) {
            const image = new Image();
            image.decoding = "async";
            if (asset) image.src = inputViewUrl(asset.filename, asset.subfolder, asset.type);
            else if (!preset.startsWith("{")) image.src = objectArtwork(preset);
            image.alt = "";
            image.draggable = false;
            chip.append(image);
            if (block.asset && block.removeBackground) previewSubject(image,block.asset,"",true);
            else if (block.role !== "mockup_art" && (preset || asset && !block.asset))
                previewSubject(image,asset,preset);
        } else if (block.type === "obj") { chip.textContent = "◇"; chip.style.background = "var(--ts-surface)"; chip.style.color = "var(--ts-text)"; }
        else if (block.visual_only) { chip.textContent = "↳"; chip.style.background = "var(--ts-muted)"; }
        else { chip.textContent = "T"; chip.style.background = "var(--ts-accent)"; }
        return chip;
    }

    function renderLayers() {
        if (host) {
            layersHead.hidden = layersList.hidden = !work.blocks.length;
        }
        layersCount.textContent = String(work.blocks.length);
        layersList.replaceChildren();
        if (!work.blocks.length) {
            if (!host) layersList.appendChild(el("div", "ts-ideoe-empty", tr("layers_empty")));
            return;
        }
        // Visual top→bottom = front→back, i.e. the reverse of the array (last = front).
        for (let i = work.blocks.length - 1; i >= 0; i -= 1) {
            const block = work.blocks[i];
            const rowEl = el("div", "ts-ideoe-lrow");
            rowEl.dataset.id = block.id;
            rowEl.classList.toggle("is-selected", block.id === selectedId);
            tip(rowEl, "tip_layer_row");
            const bodyEl = el("div", "ts-ideoe-lbody");
            if (host) {
                bodyEl.setAttribute("role", "button");
                bodyEl.tabIndex = 0;
                bodyEl.setAttribute("aria-expanded", String(selectedId === block.id));
                bodyEl.onkeydown = event => {
                    if (event.key !== "Enter" && event.key !== " ") return;
                    event.preventDefault();
                    event.stopPropagation();
                    selectBlock(selectedId === block.id ? null : block.id);
                    bodyEl.focus({preventScroll:true});
                };
            }
            bodyEl.append(
                el("div", "ts-ideoe-lname", layerName(block)),
            );
            const acts = el("div", "ts-ideoe-lacts");
            const up = layerButton("layer_up", "ts-ideoe-lact");
            up.addEventListener("click", (e) => { e.stopPropagation(); moveBlock(block.id, +1); });
            const down = layerButton("layer_down", "ts-ideoe-lact");
            down.addEventListener("click", (e) => { e.stopPropagation(); moveBlock(block.id, -1); });
            const del = layerButton("delete", "ts-ideoe-lact danger");
            del.addEventListener("click", (e) => { e.stopPropagation(); selectedId = block.id; deleteSelected(); });
            acts.append(up, down);
            if (host) {
                const duplicate = layerButton("duplicate", "ts-ideoe-lact");
                duplicate.onclick = event => {
                    event.stopPropagation();
                    cloneBlockAt(block, 0.03);
                };
                acts.append(duplicate);
            }
            acts.append(del);
            rowEl.append(layerChip(block), bodyEl, acts);
            rowEl.addEventListener("pointerdown", (e) => startLayerDrag(e, block, rowEl));
            layersList.appendChild(rowEl);
        }
        parkFocus();  // a focused layer button may just have been removed
    }

    // Reorder by one step. dir +1 = toward the front (end of array), -1 = back.
    function moveBlock(id, dir) {
        const i = work.blocks.findIndex((b) => b.id === id);
        const j = i + dir;
        if (i < 0 || j < 0 || j >= work.blocks.length) return;
        const arr = work.blocks;
        [arr[i], arr[j]] = [arr[j], arr[i]];
        renderBlocks();
        renderLayers();
    }
    function moveToFront(id) {
        const i = work.blocks.findIndex((b) => b.id === id);
        if (i < 0) return;
        work.blocks.push(work.blocks.splice(i, 1)[0]);
        renderBlocks();
        renderLayers();
    }
    function moveToBack(id) {
        const i = work.blocks.findIndex((b) => b.id === id);
        if (i < 0) return;
        work.blocks.unshift(work.blocks.splice(i, 1)[0]);
        renderBlocks();
        renderLayers();
    }

    // Pointer-based drag reorder: live-move the row in the DOM, then read the
    // resulting order back on release (top→bottom = front→back → reverse to array).
    // A sub-threshold press is treated as a plain click → select.
    function startLayerDrag(ev, block, rowEl) {
        if (ev.target.closest(".ts-ideoe-lact")) return;  // action buttons handle themselves
        const startY = ev.clientY;
        const startRect = rowEl.getBoundingClientRect();
        const grabDX = ev.clientX - startRect.left;
        const grabDY = ev.clientY - startRect.top;
        let moved = false;
        let clone = null;  // the "picked up" row that follows the cursor
        function rowAfter(clientY) {
            const rows = [...layersList.querySelectorAll(".ts-ideoe-lrow")].filter((r) => r !== rowEl);
            for (const r of rows) {
                const rect = r.getBoundingClientRect();
                if (clientY < rect.top + rect.height / 2) return r;
            }
            return null;
        }
        function onMove(e) {
            if (!moved && Math.abs(e.clientY - startY) < 4) return;
            if (!moved) {
                moved = true;
                // Lift a floating clone that tracks the cursor; the original row
                // becomes a dashed placeholder marking the live drop slot.
                clone = rowEl.cloneNode(true);
                clone.classList.add("ts-ideoe-ldrag");
                clone.classList.remove("is-selected");
                clone.style.width = `${startRect.width}px`;
                document.body.appendChild(clone);
                rowEl.classList.add("is-placeholder");
            }
            e.preventDefault();
            clone.style.left = `${e.clientX - grabDX}px`;
            clone.style.top = `${e.clientY - grabDY}px`;
            const after = rowAfter(e.clientY);
            if (after === null) layersList.appendChild(rowEl);
            else if (after !== rowEl) layersList.insertBefore(rowEl, after);
        }
        let done = false;
        function endDrag(commit) {
            if (done) return;
            done = true;
            activeDragCleanup = null;
            window.removeEventListener("pointermove", onMove);
            window.removeEventListener("pointerup", onUp);
            window.removeEventListener("pointercancel", onCancel);
            if (clone) { clone.remove(); clone = null; }
            rowEl.classList.remove("is-placeholder");
            if (!moved) {
                if (commit) selectBlock(host && selectedId === block.id ? null : block.id);
                return;
            }
            if (!commit) { renderLayers(); return; }  // cancelled mid-drag → restore order from data
            const ids = [...layersList.querySelectorAll(".ts-ideoe-lrow")].map((r) => r.dataset.id);
            const byId = new Map(work.blocks.map((b) => [b.id, b]));
            work.blocks = ids.map((id) => byId.get(id)).filter(Boolean).reverse();
            renderBlocks();
            renderLayers();
            if (host) { pushHistory(); onSave(structuredClone(work)); }
        }
        function onUp() { endDrag(true); }
        function onCancel() { endDrag(false); }
        window.addEventListener("pointermove", onMove);
        window.addEventListener("pointerup", onUp);
        window.addEventListener("pointercancel", onCancel);
        activeDragCleanup = () => endDrag(false);
    }

    // ── Inline (double-click) editing on the canvas ─────────────────────── //
    let inlineEl = null;
    // Set while an inline editor is open, so a modal teardown can release its
    // document-level listener (only commit/cancel would otherwise remove it).
    let inlineCancel = null;
    function startInlineEdit(block) {
        if (inlineEl) inlineEl.remove();
        if (block.type === "text" && block.visual_only) return;
        const r = block.rect || { x: 0.1, y: 0.1, w: 0.4, h: 0.2 };
        const ab = artboardSize();
        const ta = el("textarea", "ts-ideoe-inline");
        if (block.type === "obj") ta.placeholder = tr("badge_obj");
        ta.value = block.type === "obj" ? (block.desc || "") : (block.text || "");
        // Match the on-canvas rendered font size EXACTLY so the text never changes
        // size when entering/leaving edit mode — identical for every block type.
        const innerSel = block.type === "obj" ? ".ts-ideoe-block__obj" : ".ts-ideoe-block__text";
        // block.id may come from a loaded/imported workflow (untrusted) — escape it
        // so a metacharacter id can't throw a SyntaxError inside this handler.
        let renderedEl = null;
        try { renderedEl = blocksLayer.querySelector(`[data-id="${CSS.escape(String(block.id))}"] ${innerSel}`); } catch { renderedEl = null; }
        const rendered = renderedEl ? parseFloat(getComputedStyle(renderedEl).fontSize) || 0 : 0;
        const fs = Math.round(rendered || Math.max(18, Math.min(r.h * ab.h * 0.5, 64)));
        ta.style.fontSize = `${fs}px`;
        if (renderedEl && block.type === "text") {
            const css = getComputedStyle(renderedEl);
            for (const key of ["fontFamily","fontWeight","letterSpacing","textAlign"]) ta.style[key] = css[key];
        }
        if (block.type === "obj") ta.style.fontWeight = "600";
        // Editor box: at least the block's size, but tall/wide enough for the font,
        // and kept inside the artboard.
        const w = Math.max(120, r.w * ab.w);
        const h = Math.max(fs + 28, r.h * ab.h);
        ta.style.width = `${w}px`;
        ta.style.height = `${h}px`;
        ta.style.left = `${clamp(r.x * ab.w, 0, Math.max(0, ab.w - w))}px`;
        ta.style.top = `${clamp(r.y * ab.h, 0, Math.max(0, ab.h - h))}px`;
        artboard.appendChild(ta);
        inlineEl = ta;
        ta.focus();
        ta.select();

        function onDocDown(ev) {
            if (!inlineEl) return;
            if (ta.contains(ev.target)) return;  // clicks inside the editor are fine
            commit();
        }
        function teardown() {
            document.removeEventListener("pointerdown", onDocDown, true);
            inlineCancel = null;
        }
        const commit = () => {
            if (!inlineEl) return;
            const v = ta.value;
            inlineEl = null;
            teardown();
            if (block.type === "obj") block.desc = v; else block.text = v;
            ta.remove();
            renderBlocks();
            renderLayers();
            renderBlockPanel();
            if (host) { pushHistory(); onSave(structuredClone(work)); }
            parkFocus();  // ta.remove() dropped focus onto <body> — a Ctrl+Z here must stay editor-scoped
        };
        const cancel = () => {
            if (!inlineEl) return;
            inlineEl = null;
            teardown();
            ta.remove();
            parkFocus();
        };
        inlineCancel = cancel;
        // Reliable outside-click commit: a capture-phase document listener fires
        // even when the clicked area (stage/artboard/inspector) is non-focusable,
        // which the textarea's blur alone does not catch. Registered synchronously
        // — the opening pointerdown already passed document's capture phase, so it
        // won't self-trigger.
        document.addEventListener("pointerdown", onDocDown, true);
        ta.addEventListener("blur", commit);
        ta.addEventListener("keydown", (ev) => {
            ev.stopPropagation();
            if (ev.key === "Escape") { ev.preventDefault(); cancel(); }
            else if (ev.key === "Enter" && (ev.ctrlKey || ev.metaKey)) { ev.preventDefault(); commit(); }
        });
        ["pointerdown", "pointermove", "pointerup", "dblclick"].forEach((e) =>
            ta.addEventListener(e, (ev) => ev.stopPropagation()));
    }

    // ── Drag / resize ───────────────────────────────────────────────────── //
    function startDrag(ev, block, mode) {
        ev.preventDefault();
        ev.stopPropagation();
        if (host) keyAnchor.focus({preventScroll:true});
        const ab = artboardSize();
        const start = { mx: ev.clientX, my: ev.clientY, ...block.rect };
        // A plain click — or a double-click with a tiny jiggle — must NOT move the
        // block: only activate a MOVE once the pointer travels past a threshold.
        // Resize handles are a deliberate grab, so they activate immediately.
        let active = mode !== "move";
        let frame = 0;
        function onMove(e) {
            if (!active) {
                if (Math.abs(e.clientX - start.mx) < 4 && Math.abs(e.clientY - start.my) < 4) return;
                active = true;
            }
            const dx = (e.clientX - start.mx) / ab.w;
            const dy = (e.clientY - start.my) / ab.h;
            let { x, y, w, h } = start;
            if (mode === "move") {
                x = clamp(start.x + dx, 0, 1 - start.w);
                y = clamp(start.y + dy, 0, 1 - start.h);
            } else {
                if (mode.includes("e")) w = clamp(start.w + dx, 0.02, 1 - start.x);
                if (mode.includes("s")) h = clamp(start.h + dy, 0.02, 1 - start.y);
                if (mode.includes("w")) { const nx = clamp(start.x + dx, 0, start.x + start.w - 0.02); w = start.w + (start.x - nx); x = nx; }
                if (mode.includes("n")) { const ny = clamp(start.y + dy, 0, start.y + start.h - 0.02); h = start.h + (start.y - ny); y = ny; }
            }
            block.rect = { x, y, w, h };
            if (!frame) frame = requestAnimationFrame(paint);
        }
        function paint() {
            frame = 0;
            const {x, y, w, h} = block.rect;
            const div = blockElement(block.id);
            if (div) {
                div.style.left = `${x * 100}%`;
                div.style.top = `${y * 100}%`;
                div.style.width = `${w * 100}%`;
                div.style.height = `${h * 100}%`;
                if (mode !== "move" && block.type === "text") {
                    const txt = div.querySelector(".ts-ideoe-block__text, .ts-ideoe-block__obj");
                    if (txt) fitText(txt, 8);  // live re-fit while resizing (text + obj)
                }
            }
            updateBboxReadout();
        }
        function onUp() {
            activeDragCleanup = null;
            window.removeEventListener("pointermove", onMove);
            window.removeEventListener("pointerup", onUp);
            window.removeEventListener("pointercancel", onUp);
            if (frame) { cancelAnimationFrame(frame); paint(); }
            if (active) updateContent(block);
            if (active && host) { pushHistory(); onSave(structuredClone(work)); }
        }
        window.addEventListener("pointermove", onMove);
        window.addEventListener("pointerup", onUp);
        window.addEventListener("pointercancel", onUp);
        activeDragCleanup = onUp;
    }

    // ── Block CRUD ──────────────────────────────────────────────────────── //
    function createBlock(type) {
        const styleFont = work.style?.font_preset_id || fontList[0]?.id || "grotesque_black";
        return type === "text"
            ? {
                id: makeBlockId(), type: "text", rect: { x: 0.1, y: 0.1, w: 0.5, h: 0.18 },
                text: tr("badge_text").toUpperCase(), font_preset_id: styleFont,
                weight: "Bold", case: "UPPERCASE",
                legibility: { outline: true, solid_block: false },
                visual_only: false, color: "#FFFFFF", outline_color: "#000000", plate_color: "#1A1A1A", desc_override: "",
            }
            : {
                id: makeBlockId(), type: "obj", rect: { x: 0.55, y: 0.2, w: 0.4, h: 0.7 },
                desc: "", color_palette: [],
            };
    }

    function addBlock(type) {
        const block = createBlock(type);
        work.blocks.push(block);
        selectBlock(block.id);
    }

    function editObject(id, mutate) {
        const block = work.blocks.find(b => b.id === id && b.type === "obj");
        if (!block) return;
        flushInput();
        pushHistory();
        mutate(block);
        selectBlock(id, true);
        renderBlockPanel();
        onSave(structuredClone(work));
        pushHistory();
    }
    function placeImages(assets, sizes, clientX, clientY, bind) {
        if (inlineEl) inlineEl.blur();
        flushInput();
        pushHistory();
        showLayout?.();
        const box = artboardSize();
        const cx = clientX == null ? .5 : (clientX - box.left) / Math.max(1,box.w);
        const cy = clientY == null ? .5 : (clientY - box.top) / Math.max(1,box.h);
        for (const [i,asset] of assets.entries()) {
            const ratio = sizes[i] * box.h / box.w;
            const w = Math.min(.45, .45 * ratio);
            const h = Math.min(.45, .45 / ratio);
            const x = clamp(cx - w/2 + .025*(i%8), 0, 1-w);
            const y = clamp(cy - h/2 + .025*(i%8), 0, 1-h);
            work.blocks.push({id:makeBlockId(),type:"obj",asset,desc:"",rect:{x,y,w,h}});
        }
        if (bind) bind(work.blocks.slice(-assets.length));
        selectBlock(work.blocks.at(-1).id,true);
        pushHistory();
        onSave(structuredClone(work));
    }

    function placeCharacter(blockId, clientX, clientY, bind, product=false) {
        if (inlineEl) inlineEl.blur();
        flushInput();
        pushHistory();
        const box = artboardSize();
        const existing = work.blocks.find(b => b.type === "obj" && !b.asset && b.id === blockId);
        const block = existing || createBlock("obj");
        if (!existing) {
            const height = Math.min(box.h, box.w) * (product ? .42 : .6);
            block.rect = {w:height * (product ? 1 : .75) / box.w, h:height / box.h};
            block.desc = "";
            work.blocks.push(block);
        }
        const r = block.rect;
        r.x = clamp((clientX - box.left) / box.w - r.w / 2, 0, 1 - r.w);
        r.y = clamp((clientY - box.top) / box.h - r.h / 2, 0, 1 - r.h);
        syncHldStale();
        syncCatalogArtwork();
        bind(block.id, structuredClone(work));
        selectBlock(block.id, true);
        pushHistory();
        onSave(structuredClone(work));
    }

    // The one clone path shared by Duplicate / Ctrl+V / Alt-drag: deep-copy with
    // a fresh id, optionally nudged so the copy doesn't sit exactly on the
    // original, appended + selected (selectBlock repaints everything).
    function cloneBlockAt(src, offset = 0) {
        const copy = JSON.parse(JSON.stringify(src));
        copy.id = makeBlockId();
        if (offset) {
            const rc = copy.rect || { x: 0.1, y: 0.1, w: 0.4, h: 0.2 };
            copy.rect = { ...rc, x: clamp((rc.x || 0) + offset, 0, Math.max(0,1-rc.w)), y: clamp((rc.y || 0) + offset, 0, Math.max(0,1-rc.h)) };
        }
        work.blocks.push(copy);
        selectBlock(copy.id);
        return copy;
    }

    function duplicateSelected() {
        const sel = getSelected();
        if (sel) cloneBlockAt(sel, 0.03);
    }

    // Internal block clipboard (Ctrl+C / Ctrl+V).
    let clipboardBlock = null;
    function copySelected() {
        const sel = getSelected();
        if (sel) clipboardBlock = JSON.parse(JSON.stringify(sel));
    }
    function pasteBlock() {
        if (clipboardBlock) cloneBlockAt(clipboardBlock, 0.03);
    }

    function deleteSelected() {
        const i = work.blocks.findIndex((b) => b.id === selectedId);
        if (i < 0) return;
        pushHistory();
        work.blocks.splice(i, 1);
        selectedId = work.blocks[Math.max(0, i - 1)]?.id || null;
        renderBlocks();
        renderLayers();
        renderBlockPanel();
        pushHistory();
        if (host) onSave(structuredClone(work));
    }

    function selectBlock(id, reveal = false) {
        if (id && host) keyAnchor.focus({preventScroll:true});
        const previous = selectedId;
        selectedId = id;
        const structuralChange = work.blocks.length !== blocksLayer.childElementCount || (id && id !== backgroundId && !blockElement(id));
        if (previous !== id || structuralChange) {
            if (structuralChange) {
                renderBlocks();
                renderLayers();
            } else {
                for (const div of blocksLayer.children) {
                    const active = div.dataset.id === id;
                    div.classList.toggle("is-selected", active);
                    if (active) addHandles(div, getSelected());
                    else div.querySelectorAll(".ts-ideoe-handle").forEach(handle => handle.remove());
                }
                for (const row of layersList.querySelectorAll(".ts-ideoe-lrow")) {
                    const active = row.dataset.id === id;
                    row.classList.toggle("is-selected", active);
                    if (host) row.querySelector(".ts-ideoe-lbody").setAttribute("aria-expanded", String(active));
                }
            }
            renderBlockPanel();
        }
        if (host && id && (previous !== id || reveal)) revealSettings();
    }

    // ── Inspector ───────────────────────────────────────────────────────── //
    let bboxReadoutEl = null;
    function updateBboxReadout() {
        const sel = getSelected();
        if (bboxReadoutEl && sel?.rect) {
            const b = fracToBbox(sel.rect.x, sel.rect.y, sel.rect.w, sel.rect.h);
            bboxReadoutEl.textContent = `${tr("bbox_label")} = [${b.join(", ")}]  (0–1000)`;
        }
    }

    function row(labelKey) {
        const r = el("div", "ts-ideoe-row");
        r.appendChild(el("label", null, tr(labelKey)));
        return r;
    }

    function browseTemplates() {
        openTemplateLibrary(overlay, libraries.templates, layouts, work.layout_id, work.scenePreset || work.hld_brief_v, uiLanguage(), (layout, variant, artwork) => {
            if (variant?.design && applyPresetSettings) {
                flushInput();
                pushHistory();
                beginTemplate();
                const preset = structuredClone(variant.design);
                preset.scenePreset = variant.id;
                preset.layout_id = layout.id;
                preset.language = work.language;
                applyPresetSettings(preset, () => {
                    loadDesignIntoEditor(preset);
                    pushHistory();
                    onSave(structuredClone(work));
                });
                return;
            }
            applyLayout(layout, variant);
            if (artwork) {
                work.catalogArtwork = artwork;
                previewSignature = visualState();
                syncCatalogArtwork();
            }
            if (host) { pushHistory(); onSave(structuredClone(work)); }
        });
    }

    function beginTemplate() {
        delete work.scenePreset;
        delete work.separate_scene;
        delete work.hld_stale;
        delete work.hld_scene_only;
        delete work.hld_template_prompt;
        delete work.hld_template_background;
        delete work.hld_brief_v;
        delete work.hld_cover_subject;
        delete work.background_custom;
        delete work.backgroundOrigin;
        delete work.background_image; delete work.background_explicit;
        work.templateRevision = makeBlockId();
        work.ref = null;
        work.ref_cleared = true;
        delete work.ref_explicit;
        delete work.ref_hidden;
        renderReference();
        showLayout?.();
        onTemplateSelected?.();
    }

    function applyLayout(L, variant) {
        beginTemplate();
        delete work.catalogArtwork;
        delete work.formatFrame;
        const cover = variant?.sectionCover;
        const inst = instantiateLayout(cover ? { ...L, blocks: variant.coverBlocks, aspect_ratio: variant.coverAspect } : L, work.language);
        work.layout_id = L.id;
        work.blocks = inst.blocks;
        userSetSubjects.clear();  // fresh layout → fresh objects; drop stale ownership
        work.aspect_ratio = templateAspect(L) || inst.aspect_ratio;
        if (LAYOUT_BRIEFS[L.id] || L.megapixels != null)
            work.megapixels = L.megapixels ?? DEFAULT_MEGAPIXELS;
        if (inst.background) work.background = inst.background;
        // Default the Main idea to this layout's first curated brief (so the
        // dropdown opens on a strong, on-theme idea); fall back to the
        // layout's own high_level_description for layouts without briefs.
        const briefs = LAYOUT_BRIEFS[L.id];
        if (briefs?.length) {
            if (cover) onCoverSelected?.();
            work.style = {};
            work.background = "";
            work.background_palette = [];
            applyBrief(variant || briefs[0]);
        } else work.high_level_description = inst.high_level_description || "";
        selectedId = host ? null : work.blocks[0]?.id || null;
        layoutArtboard();
        renderBlocks();
        renderLayers();
        renderBlockPanel();
        renderInspector();
        relabelHeader();
    }

    function savedDesigns() {
        const saved = el("select");
        saved.append(new Option(tr("design_load"), ""));
        for (const item of presets.designs) saved.append(new Option(item.name || item.id, item.id));
        const label = el("label", "ts-ideoe-row", tr("design_saved"));
        label.append(saved);
        saved.onchange = async () => {
            if (!saved.value) return;
            const id = saved.value;
            const response = await fetch(api.apiURL("/ts_ideogram/design?id=" + encodeURIComponent(id)));
            if (!response.ok || closed || saved.value !== id) return;
            const item = await response.json();
            if (item.design && !closed && saved.value === id) {
                loadDesignIntoEditor(item.design);
                onSave?.(structuredClone(work));
            }
        };
        return label;
    }

    // Apply one of the curated style presets to work.style (the LOOK only).
    function applyStylePresetById(id) {
        const s = stylePresets.find((x) => x.id === id);
        if (!s) return false;
        work.style.preset_id = s.id;
        work.style.medium = s.medium || "graphic_design";
        // A visual style is a COMPLETE look: also seed mood + lighting from the preset
        // (so a direct style pick fills those rows too). In the idea flow applyBrief
        // overrides them right after with the idea's named mood/lighting sub-presets.
        if (s.aesthetics) work.style.aesthetics = s.aesthetics;
        if (s.lighting) {
            work.style.lighting = s.lighting;
            delete work.style.lighting_explicit;
        }
        work.style.photo = s.photo || "";
        work.style.art_style = s.art_style || "";
        work.style.color_palette = Array.isArray(s.color_palette) ? s.color_palette.slice() : [];
        if (s.font_preset_id) work.style.font_preset_id = s.font_preset_id;
        return true;
    }

    // Apply a full "main idea": its look (style preset reference) + environment +
    // the per-role object descriptions and headline texts — so the WHOLE scene
    // (objects, background, text, style, lighting, mood) appears on the canvas.
    // Blocks the user has manually overridden are left untouched.
    function applyBrief(brief) {
        if (!brief) return;
        const bg = BG_BY_ID[brief.background_id];
        const background = brief.sceneBackground || bg?.v || brief.background || "";
        if (brief.replace_template_text) {
            const roles = new Set((LAYOUT_BRIEFS[work.layout_id] || []).flatMap(item => (item.texts || []).map(t => t.role)));
            const wanted = new Set(brief.texts.map(t => t.role));
            work.blocks = work.blocks.filter(b => b.type !== "text" || !roles.has(b.role) || wanted.has(b.role));
            for (const tx of brief.texts) {
                if (!work.blocks.some(b => b.type === "text" && b.role === tx.role)) {
                    work.blocks.push(...instantiateLayout({ blocks: [{ type: "text", role: tx.role, rect: tx.rect }] }, work.language).blocks);
                }
            }
            if (!work.blocks.some(b => b.id === selectedId)) selectedId = work.blocks[0]?.id || null;
        }
        if (brief.v) {
            delete work.hld_scene_only;
            delete work.hld_stale;
            delete work.background_custom;
            delete work.backgroundOrigin;
            delete work.background_image; delete work.background_explicit;
            work.separate_scene = !!brief.scene;
            work.high_level_description = brief.scene || localizeBriefHld(brief, work.language, background);
            work.hld_brief_v = brief.v;
            work.hld_template_background = background;
            work.hld_template_prompt = work.high_level_description;
            if (brief.sectionCover) work.hld_cover_subject = brief.objects[0].desc;
            else delete work.hld_cover_subject;
        }
        if (brief.style_preset_id) applyStylePresetById(brief.style_preset_id);
        // Named sub-presets — set each field to the preset's own text/colours so the
        // dropdowns below show a REAL selection (not "Custom"), and the background
        // carries its baked-in palette (which tints the canvas).
        const mood = MOOD_BY_ID[brief.aesthetics_id];
        if (mood) work.style.aesthetics = mood.v;
        const light = LIGHT_BY_ID[brief.lighting_id];
        if (light) work.style.lighting = light.v;
        work.background = brief.scene ? background : "";
        if (bg) {
            work.background_palette = Array.isArray(bg.colors) ? bg.colors.slice() : [];
        } else if (background) {
            work.background_palette = brief.palette?.slice(0, 1) || [];
        }
        const objByRole = {};
        (brief.objects || []).forEach((o) => { if (o && o.role) objByRole[o.role] = o; });
        const txtByRole = {};
        (brief.texts || []).forEach((tx) => { if (tx && tx.role) txtByRole[tx.role] = tx; });
        work.blocks.forEach((b) => {
            if (userSetSubjects.has(b.id)) return;
            if (b.type === "obj" && Object.prototype.hasOwnProperty.call(objByRole, b.role)) {
                const subject = objByRole[b.role];
                b.desc = subject.desc || "";
                b.template_desc = b.desc;
                if (subject.rect) b.rect = { ...subject.rect };
            } else if (b.type === "text" && Object.prototype.hasOwnProperty.call(txtByRole, b.role)) {
                const tx = txtByRole[b.role];
                if (tx.rect) b.rect = { ...tx.rect };
                if (tx.legibility) b.legibility = { ...tx.legibility };
                if (tx.weight) b.weight = tx.weight;
                b.text = (work.language === "en" ? (tx.en ?? tx.ru) : (tx.ru ?? tx.en)) || b.text;
                // The idea also carries this slot's lettering treatment (the material
                // font + its colour), so e.g. a "Fluffy Fur" idea actually renders fur
                // — not the layout's default material.
                if (tx.font_preset_id) b.font_preset_id = tx.font_preset_id;
                if (tx.color) b.color = tx.color;
                if (tx.desc_override !== undefined) b.desc_override = tx.desc_override;
            }
        });
        // The style's palette is generic; an accent foreign to THIS idea turns
        // into an extra element in the render (see harmonizeStylePalette).
        // ⚠️ Anchors are the colours the idea gives its SUBJECTS (lettering set by
        // the idea, object palettes) — not the background preset: a background
        // only describes the backdrop, and anchoring on it stripped the mango's
        // orange from "Mango Season" and the red from "Hot Sauce" (measured over
        // all 180 ideas). Layout-default lettering colours are not the idea's.
        if (brief.palette) {
            work.style.color_palette = brief.palette.slice();
        } else if (brief.style_preset_id && Array.isArray(work.style.color_palette)) {
            const ideaColors = [
                ...(brief.texts || []).map((tx) => tx?.color).filter(Boolean),
                ...work.blocks.filter((b) => b.type === "obj").flatMap((b) => b.color_palette || []),
            ];
            work.style.color_palette = harmonizeStylePalette(work.style.color_palette, ideaColors);
        }
    }

    function sceneBackground() {
        if (work.background_explicit || work.background) return work.background || "";
        return work.hld_stale || (work.hld_template_prompt && work.high_level_description === work.hld_template_prompt)
            ? work.hld_template_background || "" : "";
    }

    const backgroundArtwork = id => new URL("./background-previews/" + id + ".webp", import.meta.url).href;
    function selectedBackground() {
        if (work.background_custom) return null;
        return backgroundPresets.find(item => item.v === work.background);
    }
    function refreshBackground() {
        const description = sceneBackground();
        const preset = selectedBackground();
        backgroundRow.title = preset ? localizedName(preset, uiLanguage()) : description || tr("background_hint");
        const fill = paletteGradientCss(work.background_palette || [], {alpha:1, mesh:false});
        backgroundSwatch.style.background = work.background_image ? photoFill() : preset ? 'center / cover url("' + backgroundArtwork(preset.id) + '")' : fill || "";
        backgroundSwatch.classList.toggle("is-empty", !work.background_image && !preset && !fill);
        backgroundRow.setAttribute("aria-expanded", String(selectedId === backgroundId));
    }
    function placeBackground(photo) {
        flushInput();
        pushHistory();
        showLayout?.();
        setBackground("", false, [], photo);
        selectBlock(backgroundId, true);
        pushHistory();
        onSave(structuredClone(work));
    }
    function setBackground(value, custom, colors = [], photo) {
        delete work.backgroundOrigin;
        if (photo) work.background_image = photo;
        else delete work.background_image;
        const inherited = work.hld_template_background;
        if (!work.separate_scene && inherited && (work.high_level_description === work.hld_template_prompt ||
            (work.hld_scene_only && work.high_level_description === inherited))) {
            work.high_level_description = work.high_level_description.replace(inherited, "").trim();
            work.hld_template_prompt = work.hld_template_prompt?.replace(inherited, "").trim();
            work.hld_template_background = "";
            if (layerIdea) layerIdea.value = work.high_level_description;
        }
        work.background = value;
        work.background_explicit = true;
        work.background_palette = colors;
        if (custom) work.background_custom = true;
        else delete work.background_custom;
        applyStylePreview();
        refreshBackground();
        onStyleChange();
    }
    function backgroundControls(card) {
        const lang = uiLanguage();
        const text = key => studioText(lang, key);
        const preset = selectedBackground() || backgroundPresets.find(item => item.id === work.backgroundOrigin);
        const actions = el("div", "studio-background-actions");
        function action(title, click) {
            const b = el("button", "ts-ui-btn", title);
            b.type = "button";
            b.onclick = click;
            actions.append(b);
            return b;
        }
        function choose(value) {
            flushInput();
            showLayout?.();
            if (value && work.ref?.filename && !work.ref_hidden) {
                work.ref_hidden = true;
                const toggle = host?.querySelector(".studio-design-tabs [data-underlay] input");
                if (toggle) toggle.checked = false;
                renderReference();
            }
            setBackground(value, false);
            renderBlockPanel();
            if (host) {
                pushHistory();
                onSave(structuredClone(work));
                revealSettings();
            }
        }
        const gallery = action(text("backgroundLibrary"), () => openPresetLibrary(overlay, {
            state: libraries.backgrounds ??= {}, lang, selected:preset?.id, kind:"background",
            groups:[["all","Все","All"], ...backgroundGroups], items:backgroundPresets,
            artwork:backgroundArtwork, titleKey:"backgroundLibrary", searchKey:"findBackground",
            emptyKey:"noBackgrounds", choose:item => choose(item.v),
        }));
        if (preset) {
            const preview = el("img");
            preview.src = backgroundArtwork(preset.id);
            preview.alt = "";
            gallery.replaceChildren(preview, el("span", "", localizedName(preset, lang)));
            gallery.ariaLabel = text("backgroundLibrary") + " · " + gallery.textContent;
            gallery.title = gallery.ariaLabel;
        }
        gallery.setAttribute("aria-pressed", String(!!preset));
        if (uploadBackground) action(text("scenePhoto"), uploadBackground);
        const clear = action("×", () => choose(""));
        clear.title = clear.ariaLabel = text("clearBackground");
        card.append(actions);
        const prompt = el("textarea", "ts-ideoe-prompt");
        prompt.rows = 2;
        prompt.ariaLabel = tr("background");
        prompt.placeholder = text("describeBackground");
        prompt.value = sceneBackground();
        function syncBackgroundField() {
            const item = selectedBackground();
            gallery.setAttribute("aria-pressed", String(!!item));
            if (preset) {
                gallery.querySelector("span").textContent = localizedName(preset, lang) + (item ? "" : " · " + text("presetEdited"));
            } else {
                gallery.textContent = text("backgroundLibrary");
                gallery.title = gallery.ariaLabel = gallery.textContent;
            }
            clear.hidden = !work.background_image && !prompt.value && !work.background_palette?.length;
        }
        function edit(colors) {
            setBackground(prompt.value, prompt.value !== preset?.v, colors, work.background_image);
            if (preset && prompt.value && work.background_custom) work.backgroundOrigin = preset.id;
            syncBackgroundField();
        }
        syncBackgroundField();
        prompt.oninput = () => edit(work.background_palette);
        card.append(prompt);
        paletteRow(card, "background_colors", null, ELEMENT_PALETTE_CAP,
            () => work.background_palette, edit);
    }

    function paletteRow(card, labelKey, hintKey, cap, getArr, setArr) {
        const r = row2(labelKey, { n: cap });
        const palette = buildPalette(getArr, setArr, cap, uiLanguage());
        if (labelKey === "background_colors") {
            r.classList.add("studio-background-colors");
            r.firstElementChild.textContent = studioText(uiLanguage(), "shortColors");
            tip(palette, "background_colors_hint", {n:cap});
        }
        r.appendChild(palette);
        card.appendChild(r);
        if (hintKey) card.appendChild(el("div", "ts-ideoe-hint", tr(hintKey, { n: cap })));
        return palette;
    }

    function row2(labelKey, vars) {
        const r = el("div", "ts-ideoe-row");
        r.appendChild(el("label", null, tr(labelKey, vars)));
        return r;
    }

    function objectPresetRow(card, sel, descEl) {
        const lang = uiLanguage();
        const title = studioText(lang, "objectLibrary");
        const picker = el("button", "ts-ui-btn studio-object-launch");
        picker.type = "button";
        picker.ariaHasPopup = "dialog";
        tip(picker, "tip_object_preset");
        const preview = el("img");
        preview.alt = "";
        const label = el("span");
        picker.append(preview, label);
        const selected = () => objectPresets.find(item => item.desc_snippet === sel.desc);
        function refresh() {
            const exact = selected();
            const item = exact || objectPresets.find(entry => entry.id === sel.objectOrigin);
            preview.hidden = !item;
            if (item) preview.src = objectArtwork(item.id);
            else preview.removeAttribute("src");
            label.textContent = item ? title + " · " + localizedName(item, lang) + (exact ? "" : " · " + studioText(lang,"presetEdited")) : title;
        }
        descEl.addEventListener("input", refresh);
        const variants = LAYOUT_BRIEFS[work.layout_id] || [];
        const variant = variants.findIndex(brief => brief.v === work.hld_brief_v);
        picker.onclick = () => openObjectLibrary(overlay, libraries.objects, work.layout_id, variant, selected()?.id, lang, item => {
            if (item.desc_snippet === sel.desc) return;
            pushHistory();
            sel.objectOrigin = item.id;
            sel.desc = descEl.value = item.desc_snippet;
            userSetSubjects.add(sel.id);
            refresh();
            renderBlocks();
            renderLayers();
            pushHistory();
            if (host) onSave(structuredClone(work));
        });
        refresh();
        card.append(picker);
    }

    const expandedOptions = inspectorState?.expanded || new Set();
    function blockCard() {
        if (host && selectedId === backgroundId) {
            const panel = el("div", "ts-ideoe-card");
            backgroundControls(panel);
            return panel;
        }
        const sel = getSelected();
        if (!sel) { bboxReadoutEl = null; return el("div", "ts-ideoe-empty", tr("select_block")); }
        let card = el("div", "ts-ideoe-card");
        const outerCard = card;
        function advancedOptions(title) {
            if (!host) return;
            const details = el("details", "studio-layer-options");
            details.open = expandedOptions.has(sel.id);
            details.append(el("summary", null, tr(title)));
            details.ontoggle = () => {
                if (!details.isConnected) return;
                if (details.open) expandedOptions.add(sel.id);
                else expandedOptions.delete(sel.id);
            };
            card = el("div", "studio-layer-options-body");
            details.append(card);
            outerCard.append(details);
            return details;

        }
        if (!host) card.appendChild(el("h3", null, sel.asset ? studioText(uiLanguage(),"imageLayer")
            : sel.type === "obj" ? tr("block_obj_title") : tr("block_text_title")));

        const bboxRow = el("div", "ts-ideoe-bbox");
        bboxReadoutEl = bboxRow;
        if (!host) card.appendChild(bboxRow);
        updateBboxReadout();

        if (sel.type === "obj") {
            if (objectReference) {
                const slot = el("div", "studio-character-choice");
                card.append(slot);
                objectReference(slot, sel, () => {
                    if (closed || !work.blocks.includes(sel)) return;
                    renderBlocks();
                    renderLayers();
                    pushHistory();
                    onSave(structuredClone(work));
                });
            }
            const dRow = row("obj_desc");
            const ta = el("textarea");
            if (sel.asset) {
                ta.placeholder = studioText(uiLanguage(),"imageDirection");
                ta.dataset.help = "imageDirection";
            } else {
                ta.placeholder = tr("badge_obj");
                tip(ta, "tip_obj_desc");
            }
            ta.value = sel.desc || "";
            ta.addEventListener("input", () => { sel.desc = ta.value; updateContent(sel); });
            dRow.appendChild(ta);
            if (!sel.asset) objectPresetRow(card, sel, ta);
            card.appendChild(dRow);
            advancedOptions("object_options");
            const palRow = row2("block_palette", { n: ELEMENT_PALETTE_CAP });
            palRow.appendChild(buildPalette(() => sel.color_palette, (n) => { sel.color_palette = n; renderBlocks(); }, ELEMENT_PALETTE_CAP, uiLanguage()));
            card.appendChild(palRow);
            return outerCard;
        }

        if (host) {
            const literal = el("label", "ts-ideoe-row", studioText(uiLanguage(), "layerText"));
            const field = el("textarea");
            field.rows = 2;
            field.value = sel.text || "";
            field.oninput = () => { sel.text = field.value; updateContent(sel); };
            literal.append(field);
            card.append(literal);
        }
        // The gallery owns presets. Direct edits override the lettering description.
        const fontRow = row("font_preset");
        let selectedFont;
        const resolveSnippet = () => (fontMap[sel.font_preset_id]?.desc_snippet || "").trim();
        const fontPrompt = el("textarea", "ts-ideoe-prompt"); fontPrompt.rows = 2;
        tip(fontPrompt, "tip_font_prompt");
        const hasOverride = () => !!String(sel.font_desc || "").trim();
        let picker, specimen, pickerLabel;
        const updatePicker = () => {
            if (!picker) return;
            const lang = uiLanguage();
            const chosen = fontMap[sel.font_preset_id];
            const current = chosen ? localizedName(chosen, lang) : tr("opt_custom");
            pickerLabel.textContent = studioText(lang, "fontLibrary") + (chosen ? " · " + current : "") + (selectedFont === "__custom__" ? " · " + studioText(lang,"presetEdited") : "");
            specimen.hidden = !chosen?.category;
            if (!specimen.hidden) {
                specimen.src = fontArtwork(chosen.id);
                specimen.alt = studioText(lang, "fontSpecimen") + " · " + current;
            } else specimen.removeAttribute("src");
        };
        // A desc that came verbatim from a pasted caption (raw_desc) is shown
        // and edited right here; it stays verbatim while only its prose changes.
        const isRaw = () => !!String(sel.raw_desc || "").trim();
        selectedFont = sel.font_custom || isRaw() || hasOverride() ? "__custom__" : (sel.font_preset_id || fontList[0]?.id || "");
        fontPrompt.value = isRaw() ? sel.raw_desc : [hasOverride() ? sel.font_desc : resolveSnippet(), sel.desc_override].filter(Boolean).join(", ");
        // Any OTHER lettering control ends verbatim mode: its prose moves into the
        // lettering slot, so nothing the caption said is lost, and the desc is
        // composed from the controls again (size, colour, outline...).
        const leaveRaw = () => {
            if (!isRaw()) return;
            sel.font_desc = String(sel.raw_desc).trim();
            delete sel.raw_desc;
            delete sel.raw_palette;
            selectedFont = "__custom__";
            fontPrompt.value = sel.font_desc;
        };
        function chooseFont(choice) {
            const previousBacking = fontMap[sel.font_preset_id]?.backing;
            const backing = fontMap[choice]?.backing;
            leaveRaw();
            delete sel.font_custom;
            delete sel.desc_override;
            selectedFont = choice;
            sel.font_preset_id = choice;
            sel.font_desc = "";
            fontPrompt.value = resolveSnippet();
            if (backing) {
                const leg = sel.legibility ??= {};
                sel.before_backing ??= {color:sel.color, plate_color:sel.plate_color, outline:leg.outline, solid_block:leg.solid_block};
                sel.color = backing.color;
                sel.plate_color = backing.plate_color;
                leg.outline = false;
                leg.solid_block = true;
            } else if (previousBacking && sel.before_backing) {
                const old = sel.before_backing;
                if (sel.color === previousBacking.color) sel.color = old.color;
                if (sel.plate_color === previousBacking.plate_color) sel.plate_color = old.plate_color;
                if (sel.legibility?.solid_block) sel.legibility.solid_block = old.solid_block;
                if (sel.legibility?.outline === false) sel.legibility.outline = old.outline;
                delete sel.before_backing;
            }
            updatePicker();
            renderBlocks();
            pushHistory();
            if (host) onSave(structuredClone(work));
            if (backing || previousBacking) renderBlockPanel();
        }
        fontPrompt.addEventListener("input", () => {
            delete sel.desc_override;
            if (isRaw() && fontPrompt.value.trim()) sel.raw_desc = fontPrompt.value;
            else {
                delete sel.raw_desc;
                delete sel.raw_palette;
                sel.font_desc = fontPrompt.value;
                if (!fontPrompt.value.trim()) delete sel.font_preset_id;
                sel.font_custom = true;
                selectedFont = "__custom__";
            }
            updatePicker();
            renderBlocks();
        });
        fontRow.append(fontPrompt);
        card.appendChild(fontRow);
        const lang = uiLanguage();
        picker = el("button", "ts-ui-btn studio-font-launch");
        picker.type = "button";
        picker.ariaHasPopup = "dialog";
        picker.ariaLabel = studioText(lang, "fontLibrary");
        tip(picker, "tip_font_preset");
        specimen = el("img", "studio-font-specimen");
        pickerLabel = el("span");
        picker.append(specimen, pickerLabel);
        outerCard.insertBefore(picker, fontRow);
        updatePicker();
        picker.onclick = () => openFontLibrary(overlay, libraries.fonts, fontList, selectedFont, lang, f => chooseFont(f.id));


        if (!host) {
            const textRow = row("text_literal");
            const ta = el("textarea");
            tip(ta, "tip_text_literal");
            ta.value = sel.text || "";
            ta.addEventListener("input", () => { sel.text = ta.value; updateContent(sel); });
            textRow.appendChild(ta);
            card.appendChild(textRow);
        }

        const typography = advancedOptions("object_options");
        const segRow = row("weight");
        segRow.appendChild(tip(buildSegmented(WEIGHTS, () => sel.weight, (v) => { leaveRaw(); sel.weight = v; renderBlocks(); }, (o) => segLabel("weight", o, uiLanguage())), "tip_weight"));
        card.appendChild(segRow);

        const caseRow = row("case");
        caseRow.appendChild(tip(buildSegmented(CASES, () => sel.case, (v) => { leaveRaw(); sel.case = v; renderBlocks(); }, (o) => segLabel("case", o, uiLanguage())), "tip_case"));
        card.appendChild(caseRow);

        const colorRow = row("text_color");
        colorRow.classList.add("studio-ink-row");
        const colors = [
            ["#FFFFFF", "Белый", "White"], ["#181818", "Графит", "Graphite"], ["#FFF3D6", "Слоновая кость", "Ivory"],
            ["#FFD338", "Лимонный", "Lemon"], ["#FF783D", "Мандариновый", "Tangerine"], ["#E84952", "Кармин", "Carmine"],
            ["#EA68A2", "Розовый", "Rose"], ["#A688FF", "Лавандовый", "Lavender"], ["#478BFF", "Васильковый", "Cornflower"],
            ["#46D0C6", "Бирюзовый", "Turquoise"], ["#88D77A", "Зелёный", "Leaf green"], ["#BCC5D3", "Серебристый", "Silver"],
        ];
        const ru = uiLanguage() === "ru";
        const controls = el("div", "studio-ink-controls");
        const color = el("input");
        color.type = "color";
        color.ariaLabel = tr("text_color");
        tip(color, "tip_text_color");
        const hex = el("input");
        hex.type = "text";
        hex.maxLength = 7;
        hex.ariaLabel = studioText(uiLanguage(), "hexTextColor");
        hex.spellcheck = false;
        const swatches = el("div", "studio-ink-swatches");
        function showInk(value) {
            color.value = value;
            hex.value = value;
            for (const button of swatches.children) button.setAttribute("aria-pressed", String(button.dataset.hex === value));
        }
        function applyInk(value) {
            leaveRaw(); sel.color = value; showInk(value); updatePicker(); renderBlocks();
        }
        for (const [value, nameRu, nameEn] of colors) {
            const button = el("button");
            button.type = "button";
            button.dataset.hex = value;
            button.title = button.ariaLabel = (ru ? nameRu : nameEn) + " " + value;
            button.style.setProperty("--ink", value);
            button.onclick = () => applyInk(value);
            swatches.append(button);
        }
        color.oninput = () => applyInk(color.value.toUpperCase());
        hex.onchange = () => {
            const value = normHex("#" + hex.value.trim().replace(/^#/, ""));
            if (value) applyInk(value);
            else showInk(normHex(sel.color) || "#FFFFFF");
        };
        hex.onkeydown = event => { if (event.key === "Enter") hex.blur(); };
        showInk(normHex(sel.color) || "#FFFFFF");
        controls.append(color, hex);
        colorRow.append(controls, swatches);
        if (host) {
            outerCard.append(colorRow);
            const align = buildSegmented(["left","center","right"], () => sel.align || "center", value => {
                leaveRaw();
                sel.align = value;
                renderBlocks();

            }, value => tr("align_" + value));
            align.classList.add("studio-align");
            outerCard.append(align);
        }
        else card.append(colorRow);

        const effects = el("div", "studio-type-effects");
        for (const [key, caption, inkKey, fallback] of [
            ["outline", "leg_outline", "outline_color", "#000000"],
            ["solid_block", "leg_block", "plate_color", "#1A1A1A"],
        ]) {
            const group = el("div", "studio-type-effect");
            const toggle = tip(el("button", "ts-ui-btn", tr(caption)), "tip_" + caption);
            toggle.type = "button";
            const ink = tip(el("input"), "tip_" + inkKey);
            ink.type = "color";
            ink.ariaLabel = tr(inkKey);
            ink.value = normHex(sel[inkKey]) || fallback;
            function sync() {
                const enabled = !!sel.legibility?.[key];
                toggle.setAttribute("aria-pressed", String(enabled));
                ink.hidden = !enabled;
            }
            toggle.onclick = () => {
                leaveRaw();
                const settings = sel.legibility ??= {};
                settings[key] = !settings[key];
                sync();
                updatePicker();
                renderBlocks();
            };
            ink.oninput = () => {
                leaveRaw();
                sel[inkKey] = ink.value.toUpperCase();
                updatePicker();
                renderBlocks();
            };
            sync();
            group.append(toggle, ink);
            effects.append(group);
        }
        card.append(effects);
        if (typography) outerCard.append(typography);
        // Keep existing manual placeholders reversible without offering new ones.
        if (sel.visual_only) {
            const restore = el("button", "ts-ui-btn", studioText(lang, "restoreText"));
            restore.type = "button";
            restore.onclick = () => {
                sel.visual_only = false;
                renderBlocks();
                renderLayers();
                renderBlockPanel();
            };
            outerCard.append(restore);
        }
        return outerCard;
    }

    function renderInspector() {
        if (layerIdea) layerIdea.value = work.high_level_description || "";
        syncHldStale();
        parkFocus();  // the rebuild may have removed the focused field
    }

    // Keep the list still when switching visible rows. Canvas selections may
    // need to reveal a row outside the current viewport.
    function revealSettings() {
        const row = selectedId === backgroundId ? layersFoot : layersList.querySelector(".is-selected");
        if (!row) return;
        const viewport = overview.getBoundingClientRect();
        const rect = row.getBoundingClientRect();
        if (rect.top < viewport.top) overview.scrollTop += rect.top - viewport.top;
        else if (rect.bottom > viewport.bottom) overview.scrollTop += rect.bottom - viewport.bottom;
    }
    function syncSelection() {
        if (!host) return;
        blockPanel.hidden = selectedId !== backgroundId && !getSelected();
        refreshBackground();
        const active = getSelected();
        const ref = active?.type === "obj" && characterPreview?.(active.id, active.role);
        for (const card of layersPanel.querySelectorAll(".studio-character-card"))
            card.classList.toggle("is-bound", !!ref && card.dataset.characterId === ref.characterId);
    }
    function renderBlockPanel() {
        syncSelection();
        if (inspectorState) rememberFields(blockPanel, inspectorState);
        if (blockPanel.dataset.inspectorScope !== "layer-" + selectedId) blockPanel.scrollTop = 0;
        blockPanel.innerHTML = "";
        blockPanel.dataset.inspectorScope = "layer-" + selectedId;
        if (inspectorState) inspectorState.selected = selectedId;
        blockPanel.appendChild(blockCard());
        if (inspectorState) restoreFields(blockPanel, inspectorState, false);
        parkFocus();  // the rebuild may have removed the focused field
    }

    // ── Language ────────────────────────────────────────────────────────── //
    function setLanguage(lang) {
        if (!LANGS.includes(lang) || lang === work.language) return;
        work.language = lang;
        relabelHeader();
        renderInspector();
        renderLayers();
        renderBlockPanel();
        renderBlocks();
    }

    // Replace the whole editor state with a loaded design (mutate `work` in place
    // so every closure keeps its reference), then repaint everything.
    function loadDesignIntoEditor(d) {
        if (!d || typeof d !== "object") return;
        const fresh = JSON.parse(JSON.stringify(d));
        Object.keys(work).forEach((k) => delete work[k]);
        Object.assign(work, fresh);
        work.blocks = sanitizeBlocks(work.blocks);
        work.style = work.style || {};
        previewSignature = work.catalogArtwork ? visualState() : "";
        if (!LANGS.includes(work.language)) work.language = DEFAULT_LANG;
        userSetSubjects.clear();
        selectedId = work.scenePreset ? null : work.blocks[0]?.id || null;
        relabelHeader();
        layoutArtboard();
        renderReference();
        renderBlocks();
        renderLayers();
        renderBlockPanel();
        renderInspector();
    }

    // ── Wiring ──────────────────────────────────────────────────────────── //
    addText.addEventListener("click", () => addBlock("text"));
    addObj.addEventListener("click", () => {
        if (!host) return addBlock("obj");
        const lang = uiLanguage();
        const variant = (LAYOUT_BRIEFS[work.layout_id] || []).findIndex(b => b.v === work.hld_brief_v);
        function insert(item) {
            flushInput();
            pushHistory();
            showLayout?.();
            const block = createBlock("obj");
            block.desc = item?.desc_snippet || "";
            work.blocks.push(block);
            if (item) userSetSubjects.add(block.id);
            selectBlock(block.id, true);
            pushHistory();
            onSave(structuredClone(work));
        }
        openObjectLibrary(overlay, libraries.objects, work.layout_id, variant, null, lang, insert,
            [[studioText(lang,"uploadPhoto"),uploadObject],[studioText(lang,"describeObj"),()=>insert()]]);
    });
    dupBtn.addEventListener("click", duplicateSelected);
    delBtn.addEventListener("click", deleteSelected);
    undoBtn.addEventListener("click", performUndo);
    redoBtn.addEventListener("click", performRedo);
    function resizeLayout(value) {
        showLayout?.();
        syncCatalogArtwork();
        changeLayoutAspect(work, value);
        if (work.catalogArtwork) previewSignature = visualState();
        if (layerIdea && layerIdea.value !== work.high_level_description)
            layerIdea.value = work.high_level_description || "";
        layoutArtboard();
        renderBlocks();
        updateBboxReadout();
        updateDimsReadout();
        if (host) onSave(structuredClone(work));
    }
    aspectSel.addEventListener("change", () => resizeLayout(aspectSel.value));
    mpInput.addEventListener("input", () => {
        let mp = parseFloat(mpInput.value);
        if (!(mp > 0)) mp = DEFAULT_MEGAPIXELS;
        mp = Math.max(MIN_MEGAPIXELS, Math.min(MAX_MEGAPIXELS, mp));
        work.megapixels = mp;
        mpVal.textContent = mp.toFixed(1);
        updateDimsReadout();
    });
    // async: подтверждение спрашивает диалог ComfyUI, а он отвечает обещанием.
    clearBtn.addEventListener("click", async () => {
        const st = work.style || {};
        const hasContent = work.blocks.length || work.ref
            || (st.color_palette || []).length || (work.background_palette || []).length || (st.lighting_palette || []).length
            || work.background || work.high_level_description
            || st.aesthetics || st.lighting || st.photo || st.art_style || st.preset_id;
        const confirmed = !hasContent || await askConfirm(tr("clear_confirm"));
        parkFocus();  // диалог мог увести фокус на <body>
        if (!confirmed || closed) return;
        // Wipe everything that is "content" — blocks, style, ALL colour palettes
        // (image + background + lighting), background, brief and the reference
        // underlay. Keep document settings the user set: aspect / MP / language.
        work.blocks = [];
        work.layout_id = "";
        delete work.separate_scene;
        delete work.hld_stale;
        delete work.hld_scene_only;
        delete work.hld_template_prompt;
        delete work.hld_template_background;
        delete work.hld_brief_v;
        delete work.hld_cover_subject;
        delete work.background_custom;
        delete work.backgroundOrigin;
        delete work.background_image; delete work.background_explicit;
        delete work.formatFrame;
        work.background = "";
        work.background_palette = [];
        work.high_level_description = "";
        work.ref = null;
        work.ref_cleared = true;  // explicit wipe — don't re-add the graph underlay
        work.style = {
            preset_id: "", aesthetics: "", lighting: "", medium: "graphic_design",
            photo: "", art_style: "", color_palette: [], lighting_palette: [], font_preset_id: "",
        };
        selectedId = null;
        renderReference();   // drops the underlay + repaints the (now empty) style preview
        if (host) onSave(structuredClone(work));
        renderBlocks();
        renderLayers();
        renderBlockPanel();
        renderInspector();
    });
    function onPaste(e) {
        if (host && !overlay.contains(document.activeElement)) return;
        const item = Array.from(e.clipboardData?.items || []).find((i) => i.type.startsWith("image/"));
        const file = item?.getAsFile?.();
        if (file && pasteImage) {
            e.preventDefault();
            pasteImage(file);
            return;
        }
        // A ready Ideogram JSON prompt pasted with no field focused is laid out
        // right away. Pasting into any field stays ordinary text pasting.
        const target = document.activeElement;
        if (target && target !== keyAnchor && overlay.contains(target)) return;
        const text = e.clipboardData?.getData?.("text") || "";
        if (!text.trim().startsWith("{") && !text.includes('"compositional_deconstruction"')) return;
        if (applyJsonText(text)) {
            e.preventDefault();
            pushHistory();
            onSave?.(structuredClone(work));
        }
    }
    document.addEventListener("paste", onPaste);

    stageWrap.addEventListener("pointerdown", (e) => {
        if (inlineEl) return;
        if ([stageWrap, stage, artboard, grid, blocksLayer].includes(e.target)) selectBlock(null);
    });

    function close() {
        if (closed) return;
        closed = true;  // stops the ensureLaidOut retry loop
        if (node && node._tsIdeoEditorClose === close) delete node._tsIdeoEditorClose;
        if (activeDragCleanup) { try { activeDragCleanup(); } catch { /* ignore */ } activeDragCleanup = null; }
        // An open inline editor holds a capture-phase document listener that only
        // its own commit/cancel removes. Closing the modal around it (node
        // removal, workflow-tab switch) would leave it — and the whole editor
        // closure — alive. Save() commits the text first via inlineEl.blur().
        if (inlineCancel) { try { inlineCancel(); } catch { /* ignore */ } inlineCancel = null; }
        document.removeEventListener("paste", onPaste);
        window.removeEventListener("keydown", onKey, true);
        resizeObserver.disconnect();
        clearInterval(historyTimer);
        clearTimeout(saveTimer);
        clearTimeout(commitTimer);
        if (node?._tsFlushInput === flushInput) delete node._tsFlushInput;
        overlay.remove();
    }
    function commit() {
        if (inlineEl) inlineEl.blur();
        syncHldStale();
        onSave?.(JSON.parse(JSON.stringify(work)));
        close();
    }
    cancelBtn.addEventListener("click", close);
    saveBtn.addEventListener("click", commit);
    // A handled shortcut must be invisible to ComfyUI: the graph keeps ITS OWN
    // Ctrl+Z/Delete handlers, and letting Ctrl+Z through undoes graph actions —
    // e.g. reverts the node-add, which deletes the node under the open editor
    // and tears the modal down mid-edit. Hence stop() on every handled branch,
    // and the listener sits on window in the CAPTURE phase (below) so it runs
    // before ComfyUI's own document/bubble handlers.
    function onKey(e) {
        if (e.target.closest?.("dialog")) return;
        const stop = () => { e.preventDefault(); e.stopPropagation(); };
        if (host && !overlay.contains(document.activeElement)) {
            const studio = host.closest(".ts-studio");
            if (!studio || studio.querySelector("dialog[open]")) return;
            const active = document.activeElement;
            if (active !== document.body && active !== studio && !studio.querySelector(".studio-history")?.contains(active)) return;
        }
        if (inlineEl) return;
        if (e.key === "Escape" && !host) { e.stopPropagation(); close(); return; }
        // Don't hijack shortcuts while typing in a REAL panel field — let native
        // copy/paste/delete work there. The hidden keyAnchor is ours: with focus
        // parked on it the editor shortcuts fire while ComfyUI's hotkey service
        // (which skips text-field targets) stays out of the graph.
        const active = document.activeElement;
        const tag = active?.tagName;
        if ((tag === "TEXTAREA" || tag === "INPUT" || tag === "SELECT" || active?.isContentEditable) && active !== keyAnchor) return;
        if (e.key === "Delete" || e.key === "Backspace") {
            stop();
            if (!e.repeat && getSelected()) deleteSelected();
            return;
        }
        const mod = e.ctrlKey || e.metaKey;
        if (!mod) return;
        // e.code is the physical key, so these work on any layout (incl. Cyrillic).
        // Ctrl+C only grabs the BLOCK when no text is selected on the page —
        // otherwise it must stay the native copy.
        if (e.code === "KeyC") { if (getSelected() && !window.getSelection()?.toString()) { copySelected(); stop(); } }
        else if (e.code === "KeyV") { if (clipboardBlock) { pasteBlock(); stop(); } }
        else if (e.code === "KeyD") { if (getSelected()) { duplicateSelected(); stop(); } }
        else if (e.code === "KeyZ") { stop(); if (e.shiftKey) performRedo(); else performUndo(); }
        else if (e.code === "KeyY") { stop(); performRedo(); }
        // Photoshop-style z-order: Ctrl+]/[ one step, Ctrl+Shift+]/[ to front/back.
        else if (e.code === "BracketRight") { const s = getSelected(); if (s) { stop(); e.shiftKey ? moveToFront(s.id) : moveBlock(s.id, +1); } }
        else if (e.code === "BracketLeft") { const s = getSelected(); if (s) { stop(); e.shiftKey ? moveToBack(s.id) : moveBlock(s.id, -1); } }
    }
    window.addEventListener("keydown", onKey, true);
    // Let the node widget tear the editor down if the node dies while it is open
    // (workflow switch / node deletion) — see _tsIdeoCleanup in _ideogram_node.js.
    if (node && !host) node._tsIdeoEditorClose = close;

    let resizeFrame;
    const resizeObserver = new ResizeObserver(() => {
        if (resizeFrame) return;
        resizeFrame = requestAnimationFrame(() => {
            resizeFrame = 0;
            if (!closed) { layoutArtboard(); refitBlocks(); }
        });
    });
    resizeObserver.observe(stageWrap);

    // ── Initial paint (synchronous + retry; robust to layout timing) ────── //
    function fullRender() { layoutArtboard(); renderReference(); renderBlocks(); }
    pushHistory();  // seed: the state the editor opened with is undo step 0
    if (!host) keyAnchor.focus();
    relabelHeader();
    renderInspector();
    renderLayers();
    renderBlockPanel();
    fullRender();
    updateHistoryButtons();
    requestAnimationFrame(() => { if (!closed) fullRender(); });
    let layoutAttempts = 0;
    (function ensureLaidOut() {
        if (closed || stage.getBoundingClientRect().width >= 2 || layoutAttempts >= 40) return;
        layoutAttempts += 1;
        fullRender();
        setTimeout(ensureLaidOut, 50);
    })();
    function flushInput() {
        if (!saveTimer || closed) return;
        clearTimeout(saveTimer);
        saveTimer = null;
        pushHistory(pendingField);
        onSave(structuredClone(work));
    }
    let pendingField, commitTimer;
    if (host) {
        node._tsFlushInput = flushInput;
        const flush = () => {
            if (inlineEl) inlineEl.blur();
            flushInput();
            syncHldStale();
            syncCatalogArtwork();
            onSave(structuredClone(work));
        };
        function remember(event) {
            if (event.target.closest("dialog")) return;
            if (event.type === "input" && event.target.matches("textarea, input[type=text], [contenteditable]")) {
                if (pendingField !== event.target) flushInput();
                pendingField = event.target;
                clearTimeout(saveTimer);
                saveTimer = setTimeout(flushInput, 180);
                syncCatalogArtwork();
                return;
            }
            // Capture listeners run before the actual button handler, even
            // before a microtask checkpoint for trusted browser clicks.
            clearTimeout(commitTimer);
            commitTimer = setTimeout(() => {
                if (closed) return;
                flushInput();
                if (pushHistory()) onSave(structuredClone(work));
            }, 0);
        }
        overlay.addEventListener("focusout", flushInput);
        overlay.addEventListener("keyup", event => {
            if (event.ctrlKey || event.metaKey || event.key === "Delete" || event.key === "Backspace") {
                if (event.target === keyAnchor || !event.target.matches("input, textarea, [contenteditable]")) remember(event);
            }
        });
        for (const event of ["input", "change", "click"]) overlay.addEventListener(event, remember, true);
        function refreshCharacters() {
            syncSelection();
            const slot = blockPanel.querySelector(".studio-character-choice");
            const block = getSelected();
            if (slot && block?.type === "obj" && !block.asset) {
                slot.replaceChildren();
                objectReference(slot, block);
            }
            renderBlocks();
            renderLayers();
        }
        return {flush, close, editObject, placeBackground, resizeLayout, refreshCharacters, placeImages, placeCharacter, browseTemplates, checkpoint:pushHistory, focusCanvas:() => keyAnchor.focus({preventScroll:true}), setMegapixels(value) {
            work.megapixels = value;
            renderBlocks();
            updateDimsReadout();
            flush();
        }};
    }}





