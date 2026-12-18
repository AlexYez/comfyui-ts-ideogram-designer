// Full-screen modal editor for TS_IdeogramDesignerStandalone (v2).
//
// Mounted on document.body (fixed overlay) so it works identically in Nodes 1.0
// (LiteGraph) and Nodes 2.0 (Vue). Two-level presets: a layout template (what to
// make → instantiates placeholder blocks) and a style (aesthetic → palette +
// fonts + style_description). Localized RU/EN UI, double-click inline editing of
// text/object blocks, a stylized canvas preview, and custom-preset saving.
//
import { api } from "/scripts/api.js";
import { openTemplateLibrary } from "./_template_library.js";
import { changeLayoutAspect, templateAspect } from "./_layout_format.js";
import { objectSample, previewType, previewBackground, previewSubject, proofBackground, templateSample } from "./_layer_preview.js";
import { objectPresets } from "./_object_presets.js";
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
    IMAGE_PALETTE_CAP,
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
    composeTextDesc,
    fetchCaptionPreview,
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
    localizedDesc,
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
.ts-ideoe-descprev{font-size:var(--ts-fs-sm);color:var(--ts-success);background:var(--ts-sunken);border:1px solid var(--ts-border-soft);border-radius:6px;padding:6px 8px;white-space:pre-wrap;word-break:break-word}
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
.ts-ideoe-jsonhead{display:flex;align-items:center;justify-content:space-between;gap:8px}
.ts-ideoe-jsonhead h3{flex:1 1 auto}
/* The view is clickable (it opens the editable prompt), the field looks like it. */
.ts-ideoe-card pre.ts-ideoe-json{cursor:text}
.ts-ideoe-jsonedit{display:block;width:100%;box-sizing:border-box;min-height:300px;max-height:none;resize:vertical;color:var(--ts-text);outline:none}
.ts-ideoe-jsonedit:focus{border-color:var(--ts-accent-line)}
.ts-ideoe-jsonstatus{margin-top:6px;font-size:var(--ts-fs-xs);color:var(--ts-muted)}
.ts-ideoe-jsonstatus.is-ok{color:var(--ts-success)}
.ts-ideoe-jsonstatus.is-bad{color:var(--ts-warning)}
/* Monospace stack is intentional (code block) — there is no --ts-* mono token. */
.ts-ideoe-json{margin:0;max-height:300px;overflow:auto;background:var(--ts-sunken);border:1px solid var(--ts-border-soft);border-radius:6px;padding:8px 10px;font-family:Consolas,'SF Mono','Courier New',monospace;font-size:var(--ts-fs-sm);line-height:1.5;color:var(--ts-muted);white-space:pre;tab-size:2}
/* Syntax-highlight palette: five mutually distinguishable hues that carry
   meaning (key/string/number/bool/null). Deliberately not themed — the token
   set has one accent plus semantics, which cannot encode five token classes. */
.ts-ideoe-json .tsj-key{color:#7dd3fc}
.ts-ideoe-json .tsj-str{color:#a6e3a1}
.ts-ideoe-json .tsj-num{color:#fab387}
.ts-ideoe-json .tsj-bool{color:#cba6f7}
.ts-ideoe-json .tsj-null{color:#6b7688}
.ts-ideoe-copybtn{padding:4px 10px;font-size:var(--ts-fs-sm)}
.ts-ideoe-copybtn.ok{background:var(--ts-success);border-color:var(--ts-success);color:var(--ts-bg)}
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

export function openIdeogramEditor(node, { design, presets, onSave, onCoverSelected, onTemplateSelected, showLayout, magicControl, characterReferences, objectReference, characterPreview, promptLabel, portraitCount, characterNumbers, formatControl, host, language, inspectorState, historyStudio, restoreHistory }) {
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
    // Set by close(): stops the layout retry loop and in-flight JSON refreshes.
    let closed = false;

    const overlay = el("div", `${TS_UI_CLASS} ts-ideoe-overlay ts-ideoe`);
    const shell = el("div", "ts-ideoe-shell");

    // ── Header ──────────────────────────────────────────────────────────── //
    const header = el("div", "ts-ideoe-header");
    const title = el("div", "ts-ideoe-title", "TS Ideogram Designer");

    const addText = el("button", "ts-ideoe-btn");
    const addObj = el("button", "ts-ideoe-btn");
    // Duplicate/Delete are icon buttons in the narrow layers footer (text labels
    // would force the panel wider); their meaning lives in the hover tooltips.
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

    const refBtn = el("button", "ts-ideoe-btn");
    const refClear = el("button", "ts-ideoe-btn ghost");
    const cancelBtn = el("button", "ts-ideoe-btn");
    const saveBtn = el("button", "ts-ideoe-btn primary");

    // Block CRUD (+Text/+Object/Duplicate/Delete) lives in the layers panel
    // footer now; the header keeps only document-level controls.
    header.append(title, el("div", "ts-ideoe-spacer"),
        undoBtn, redoBtn, langSeg, aspectSel, mpWrap, refBtn, refClear, clearBtn, cancelBtn, saveBtn);

    // Hover tooltips for every toolbar control (localized at show time).
    tip(addText, "tip_add_text"); tip(addObj, "tip_add_obj");
    tip(undoBtn, "tip_undo"); tip(redoBtn, "tip_redo");
    tip(clearBtn, "tip_clear"); tip(aspectSel, "tip_aspect");
    tip(mpInput, "tip_megapixels"); tip(refBtn, "tip_reference"); tip(refClear, "tip_clear_ref");
    tip(cancelBtn, "tip_cancel"); tip(saveBtn, "tip_save");
    langButtons.forEach(([, b]) => tip(b, "tip_language"));

    function relabelHeader() {
        addText.textContent = tr("add_text");
        addObj.textContent = tr("add_obj");
        layersTitle.textContent = tr("layers_title");
        inspectorTitle.textContent = tr("layout_settings");
        refBtn.textContent = tr("reference");
        refClear.textContent = tr("clear_ref");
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
    // Selected-block settings live UNDER the layers list (same left column) so
    // switching blocks never means scrolling the right inspector.
    const blockPanel = el("div", "ts-ideoe-blockpanel");
    layersPanel.append(layersHead, layersList, layersFoot, blockPanel);
    const backgroundRow = el("button", "studio-background-layer");
    backgroundRow.type = "button";
    const backgroundSwatch = el("span", "ts-ideoe-lchip");
    const backgroundName = el("strong", "", tr("background"));
    const backgroundSummary = el("span", "studio-background-summary");
    backgroundRow.append(backgroundSwatch, backgroundName, backgroundSummary);
    backgroundRow.onclick = () => selectBlock(backgroundId);
    if (host) layersList.after(backgroundRow);

    const inspector = el("div", "ts-ideoe-inspector");
    const inspectorHead = el("div", "ts-ideoe-inspector__head");
    const inspectorTitle = el("div", "ts-ideoe-inspector__title", "General settings");
    inspectorHead.append(inspectorTitle);
    const inspectorScroll = el("div", "ts-ideoe-inspector__scroll");
    inspector.append(inspectorHead, inspectorScroll);

    // Live JSON-prompt panel (bottom of the general-settings column): polls the
    // server-authoritative caption builder (/ts_ideogram_studio/preview, no JS/Python
    // drift) and shows it pretty-printed with a copy button. Built once and
    // re-appended on every renderInspector so its <pre> ref stays stable.
    const jsonCardEl = el("div", "ts-ideoe-card");
    const jsonHead = el("div", "ts-ideoe-jsonhead");
    const jsonTitle = el("h3", null, "JSON");
    const copyBtn = el("button", "ts-ideoe-btn ghost small ts-ideoe-copybtn");
    tip(copyBtn, "tip_copy_json");
    // Two-way prompt: the panel can also be EDITED (or a ready prompt pasted
    // into it) and the artboard follows — captionToDesign lays the caption
    // back out as blocks. View mode keeps the highlighted, server-built text.
    const editJsonBtn = el("button", "ts-ideoe-btn ghost small");
    tip(editJsonBtn, "tip_json_edit");
    jsonHead.append(jsonTitle, editJsonBtn, copyBtn);
    const jsonPre = el("pre", "ts-ideoe-json", "—");
    tip(jsonPre, "tip_json_edit");
    const jsonEdit = el("textarea", "ts-ideoe-json ts-ideoe-jsonedit");
    jsonEdit.spellcheck = false;
    jsonEdit.style.display = "none";
    const jsonStatus = el("div", "ts-ideoe-jsonstatus");
    jsonStatus.style.display = "none";
    jsonCardEl.append(jsonHead, jsonPre, jsonEdit, jsonStatus);
    const jsonDetails = el("details", "studio-json");
    if (host) {
        jsonTitle.hidden = true;
        jsonDetails.append(el("summary", null, tr("json_prompt")), jsonCardEl);
        jsonDetails.ontoggle = () => { if (jsonDetails.open) refreshJson(false); };
    } else magicControl?.(jsonCardEl);
    function previewVisible() {
        return !host || (jsonDetails.open && inspectorScroll.dataset.tab === "settings");
    }
    let jsonEditing = false;
    function relabelJson() {
        jsonTitle.textContent = tr("json_prompt");
        copyBtn.classList.remove("ok");
        copyBtn.textContent = tr("copy");
        editJsonBtn.textContent = tr(jsonEditing ? "json_done" : "json_edit");
    }
    function prettyJson(s) { try { return JSON.stringify(JSON.parse(s), null, 2); } catch { return s; } }
    // Color-highlight a JSON string into SAFE html: keys / strings / numbers /
    // booleans / null each get a token class; punctuation keeps the base color.
    function escapeHtml(s) { return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;"); }
    function highlightJson(s) {
        return escapeHtml(s).replace(
            /("(?:\\.|[^"\\])*")(\s*:)?|(\b-?\d+(?:\.\d+)?(?:[eE][+\-]?\d+)?\b)|(\btrue\b|\bfalse\b)|(\bnull\b)/g,
            (m, str, colon, num, bool, nul) => {
                if (str != null) return `<span class="tsj-${colon ? "key" : "str"}">${str}</span>${colon || ""}`;
                if (num != null) return `<span class="tsj-num">${num}</span>`;
                if (bool != null) return `<span class="tsj-bool">${bool}</span>`;
                if (nul != null) return `<span class="tsj-null">${nul}</span>`;
                return m;
            },
        );
    }
    let previewTimer, saveTimer;
    function schedulePreview() {
        clearTimeout(previewTimer);
        if (!previewVisible()) return;
        previewTimer = setTimeout(() => refreshJson(false), 300);
    }
    let lastJsonSig = null;
    let jsonReqId = 0;
    // The scene sentence of an idea stops describing the artboard once its
    // layers are deleted or rewritten; the flag tells build_caption to write
    // the sentence from the layers instead (see hldIsStale).
    let hldNoteEl = null;
    function syncHldStale() {
        // Written only when true: an untouched design keeps the exact shape it
        // had (no new key, no spurious change).
        if (syncTemplateScene(work) && layerIdea) layerIdea.value = work.high_level_description;
        if (host) refreshBackground();
        if (hldNoteEl) hldNoteEl.style.display = work.hld_stale ? "" : "none";
    }

    async function refreshJson(force) {
        if (closed) return;
        syncHldStale();
        if (!previewVisible()) return;
        const dj = JSON.stringify(historyStudio
            ? {...work, studio:{modeSettings:{designer:historyStudio().modeSettings}}}
            : work);
        if (!force && dj === lastJsonSig) return;  // only re-fetch when the design changed
        const myReq = ++jsonReqId;
        const res = await fetchCaptionPreview(dj);
        if (closed || myReq !== jsonReqId) return;  // superseded or the editor closed — drop the stale answer
        if (!res) return;  // transient failure: keep the last good panel + signature so the next tick retries
        lastJsonSig = dj;
        const text = res.json_prompt ? prettyJson(res.json_prompt) : "";
        if (text) jsonPre.innerHTML = highlightJson(text); else jsonPre.textContent = "—";
    }
    copyBtn.addEventListener("click", async () => {
        const text = jsonPre.textContent || "";
        let ok = false;
        try { await navigator.clipboard.writeText(text); ok = true; }
        catch {
            try {
                const ta = el("textarea"); ta.value = text;
                ta.style.position = "fixed"; ta.style.opacity = "0";
                document.body.appendChild(ta); ta.select();
                ok = document.execCommand("copy"); ta.remove();
            } catch { ok = false; }
        }
        if (ok) { copyBtn.classList.add("ok"); copyBtn.textContent = tr("copied"); setTimeout(relabelJson, 1200); }
    });

    // ── Prompt → layout ──────────────────────────────────────────────────── //
    let jsonApplyTimer = null;
    let jsonStatusTimer = null;
    function showJsonStatus(key, good, linger = 0) {
        clearTimeout(jsonStatusTimer);
        jsonStatus.textContent = tr(key);
        jsonStatus.classList.toggle("is-ok", good);
        jsonStatus.classList.toggle("is-bad", !good);
        jsonStatus.style.display = "";
        if (linger) jsonStatusTimer = setTimeout(() => { if (!jsonEditing) jsonStatus.style.display = "none"; }, linger);
    }
    /** Lay a caption out on the artboard; false when the text is not one yet. */
    function applyJsonText(text) {
        const caption = parseCaptionObject(String(text || ""));
        const design = caption ? captionToDesign(caption, work) : null;
        if (!design) return false;
        // While the textarea is focused the inspector must not be rebuilt:
        // re-appending its card would steal the caret mid-typing.
        loadDesignIntoEditor(design, { keepInspector: jsonEditing });
        return true;
    }
    function enterJsonEdit() {
        if (jsonEditing) return;
        jsonEditing = true;
        const shown = jsonPre.textContent || "";
        jsonEdit.value = shown === "—" ? "" : shown;
        jsonPre.style.display = "none";
        jsonEdit.style.display = "";
        jsonStatus.style.display = "none";
        relabelJson();
        jsonEdit.focus();
    }
    function exitJsonEdit() {
        if (!jsonEditing) return;
        clearTimeout(jsonApplyTimer);
        if (jsonEdit.value.trim()) applyJsonText(jsonEdit.value);
        jsonEditing = false;
        jsonEdit.style.display = "none";
        jsonPre.style.display = "";
        jsonStatus.style.display = "none";
        relabelJson();
        renderInspector();  // catch up on the style fields the prompt changed
        refreshJson(true);  // and show the prompt as the server builds it
        parkFocus();
    }
    editJsonBtn.addEventListener("click", () => (jsonEditing ? exitJsonEdit() : enterJsonEdit()));
    jsonPre.addEventListener("click", enterJsonEdit);
    jsonEdit.addEventListener("input", () => {
        clearTimeout(jsonApplyTimer);
        jsonApplyTimer = setTimeout(() => {
            if (!jsonEditing || closed) return;
            const ok = applyJsonText(jsonEdit.value);
            showJsonStatus(ok ? "json_applied" : "json_invalid", ok);
        }, 400);
    });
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
        if (host) schedulePreview();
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
        renderInspector();  // includes refreshJson(true)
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
    const jsonTimer = host ? null : setInterval(() => { parkFocus(); pushHistory(); refreshJson(false); }, 500);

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
        if (cfg.percent) targetEl.style.height = readPanelSize(cfg) + "%";
        divEl.addEventListener("pointerdown", (ev) => {
            ev.preventDefault();
            const startY = ev.clientY;
            const unit = cfg.percent ? Math.max(1, targetEl.parentElement.clientHeight / 100) : 1;
            const startH = targetEl.getBoundingClientRect().height;
            divEl.classList.add("is-drag");
            function onMove(e) {
                targetEl.style.height = `${clamp((startH + e.clientY - startY) / unit, cfg.min, cfg.max)}${cfg.percent ? "%" : "px"}`;
            }
            function onUp() {
                activeDragCleanup = null;
                window.removeEventListener("pointermove", onMove);
                window.removeEventListener("pointerup", onUp);
                window.removeEventListener("pointercancel", onUp);
                divEl.classList.remove("is-drag");
                savePanelSize(cfg, targetEl.getBoundingClientRect().height / unit);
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
    let showLayers, overview;
    if (host) {
        const nav = el("nav", "studio-design-tabs");
        const ideaBox = el("section", "ts-ideoe-card studio-layer-idea");

        layerIdea = attachPromptTags(el("div", "ts-ideoe-prompt"), promptLabel, portraitCount, 1, characterNumbers);
        layerIdea.dataset.help = "idea";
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
        const promptGroup = el("details", "studio-prompt-group");
        promptGroup.open = inspectorState?.promptOpen ?? true;
        const summary = el("summary", "", promptLabel);
        summary.dataset.help = "idea";
        promptGroup.append(summary, promptField);
        ideaBox.append(promptGroup);
        magicControl?.(promptGroup);
        promptGroup.ontoggle = () => {
            if (inspectorState && promptGroup.isConnected) inspectorState.promptOpen = promptGroup.open;
        };
        characterReferences?.(ideaBox, promptGroup);
        const upper = overview = el("div", "studio-layer-overview");
        upper.addEventListener("scroll", () => {
            if (!upper.scrollTop) upper.style.removeProperty("--overview-space");
        }, {passive:true});
        upper.append(ideaBox, layersHead, layersList, backgroundRow, layersFoot);
        const divider = makeVResizer(upper, {def:60, min:28, max:75, key:"ts.ideogram.split", percent:true});
        divider.title = studioText(uiLanguage(), "resizePanel");
        layersPanel.append(nav, upper, divider, blockPanel, inspectorScroll);
        const panes = [upper, divider, blockPanel];
        const tabs = [
            [tr("layers_title"), "layers"],
            [studioText(uiLanguage(), "templates"), "templates"],
            ["⚙", "settings"],
        ];
        let previousTab = "layers";
        function selectTab(key) {
            if (key !== "settings") previousTab = key;
            for (const pane of panes) pane.hidden = key !== "layers";
            inspectorScroll.hidden = key === "layers";
            inspectorScroll.dataset.tab = key;
            if (previewVisible()) schedulePreview();
            header.dataset.tab = key;
            if (inspectorState) inspectorState.tab = key;
            for (const tab of nav.querySelectorAll("[data-key]")) tab.setAttribute("aria-pressed", String(tab.dataset.key === key));
        }
        for (const [label, key] of tabs) {
            const tab = el("button", "ts-ui-btn", label);
            tab.type = "button";
            tab.dataset.key = key;
            if (key === "settings") tab.title = tab.ariaLabel = tr("layout_settings");
            tab.onclick = () => {
                if (key === "settings" && header.dataset.tab === "settings") return selectTab(previousTab);
                selectTab(key);
                if (key === "templates") browseTemplates();
            };
            nav.append(tab);
        }
        showLayers = () => selectTab("layers");
        selectTab(inspectorState?.tab || (work.blocks.length ? "layers" : "templates"));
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
        host.parentElement.querySelector(".studio-design-views")?.append(history);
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
        if (host && !ev.target.closest?.("button, .ts-ideoe-artboard, .ts-ideoe-lrow")) return;
        const t = document.activeElement;
        const tag = t?.tagName;
        if (t === keyAnchor || tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || t?.isContentEditable) return;
        keyAnchor.focus({preventScroll:true});
    });

    // Hidden file inputs are parked off-screen rather than display:none — some
    // browsers refuse a programmatic .click() on a collapsed/undisplayed input
    // (CLAUDE.md §12.5.11). Both are opened via .click() below.
    const hideFileInput = (input) => {
        input.style.position = "fixed";
        input.style.left = "-9999px";
        input.style.top = "-9999px";
        input.style.opacity = "0";
        input.style.pointerEvents = "none";
    };

    const fileInput = el("input");
    fileInput.type = "file";
    fileInput.accept = "image/*";
    hideFileInput(fileInput);
    overlay.appendChild(fileInput);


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
    function applyStylePreview() {
        if (host) previewBackground(artboard, proofBackground(work));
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
        schedulePreview();
    }

    // Re-run the text auto-fit on the EXISTING block DOM. Block geometry is in
    // percent, so panel/stage resizes only need a refit — not the full DOM
    // rebuild renderBlocks does (which is far too heavy per resize event).
    function refitBlocks() {
        blocksLayer.querySelectorAll(host ? ".ts-ideoe-block__text" : ".ts-ideoe-block__text, .ts-ideoe-block__obj").forEach((n) => fitText(n));
    }

    function renderReference() {
        refClear.hidden = !work.ref?.filename;
        if (refImgEl) { refImgEl.remove(); refImgEl = null; }
        const ref = work.ref;
        if (ref?.filename && !work.ref_hidden) {
            refImgEl = el("img", "ts-ideoe-ref");
            refImgEl.src = inputViewUrl(ref.filename, ref.subfolder, ref.type);
            artboard.insertBefore(refImgEl, grid);
        }
        applyStylePreview();
    }

    async function uploadReference(file) {
        if (!file) return;
        try {
            const form = new FormData();
            form.append("image", file, file.name);
            // ⚠️ Без overwrite. Он затирал одноимённый файл в input/ — а на него
            // мог ссылаться LoadImage в чужом графе. Имя всё равно берётся из
            // ответа сервера (data.name), поэтому дедуплицированное подхватится
            // само. `type` шлют все остальные загрузки пака; здесь его не было.
            form.append("type", "input");
            const resp = await api.fetchApi("/upload/image", { method: "POST", body: form });
            if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
            const data = await resp.json();
            work.ref = { filename: data.name, subfolder: data.subfolder || "", type: data.type || "input" };
            work.ref_cleared = false;
            work.ref_hidden = false;
            work.ref_explicit = true;
            if (host && !closed) { pushHistory(); onSave(JSON.parse(JSON.stringify(work))); }
            renderReference();
        } catch (error) {
            console.error("[TS Ideogram] reference upload failed:", error);
        }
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
                div.classList.toggle("has-character-reference", !!portrait);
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
                selectBlock(block.id);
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
            const number = characterPreview?.(block.id, block.role)?.characterNumber;
            if (number) return studioText(uiLanguage(), "characterSlot") + " " + number;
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
        layersCount.textContent = String(work.blocks.length);
        layersList.innerHTML = "";
        if (!work.blocks.length) {
            layersList.appendChild(el("div", "ts-ideoe-empty", tr("layers_empty")));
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
            acts.append(up, down, del);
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
            if (!moved) { if (commit) selectBlock(block.id); return; }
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
                text: work.language === "en" ? "TEXT" : "ТЕКСТ", font_preset_id: styleFont,
                weight: "Bold", case: "UPPERCASE",
                legibility: { outline: true, solid_block: false },
                visual_only: false, color: "#FFFFFF", outline_color: "#000000", plate_color: "#1A1A1A", desc_override: "",
            }
            : {
                id: makeBlockId(), type: "obj", rect: { x: 0.55, y: 0.2, w: 0.4, h: 0.7 },
                desc: work.language === "en" ? "subject / graphic element" : "субъект / графика", color_palette: [],
            };
    }

    function addBlock(type) {
        const block = createBlock(type);
        work.blocks.push(block);
        selectBlock(block.id);
    }

    function placeImages(assets, sizes, clientX, clientY) {
        if (inlineEl) inlineEl.blur();
        flushInput();
        pushHistory();
        showLayout?.();
        const box = artboardSize();
        const cx = (clientX - box.left) / Math.max(1,box.w);
        const cy = (clientY - box.top) / Math.max(1,box.h);
        for (const [i,asset] of assets.entries()) {
            const ratio = sizes[i] * box.h / box.w;
            const w = Math.min(.45, .45 * ratio);
            const h = Math.min(.45, .45 / ratio);
            const x = clamp(cx - w/2 + .025*(i%8), 0, 1-w);
            const y = clamp(cy - h/2 + .025*(i%8), 0, 1-h);
            work.blocks.push({id:makeBlockId(),type:"obj",asset,desc:"",rect:{x,y,w,h}});
        }
        selectBlock(work.blocks.at(-1).id,true);
        pushHistory();
        onSave(structuredClone(work));
    }

    function placeCharacter(blockId, clientX, clientY, bind) {
        if (inlineEl) inlineEl.blur();
        flushInput();
        pushHistory();
        const box = artboardSize();
        const existing = work.blocks.find(b => b.type === "obj" && !b.asset && b.id === blockId);
        const block = existing || createBlock("obj");
        if (!existing) {
            const height = Math.min(box.h * .6, box.w * .6);
            block.rect = {w:height * .75 / box.w, h:height / box.h};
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
        if (id) showLayers?.();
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
                for (const row of layersList.children) row.classList.toggle("is-selected", row.dataset.id === id);
            }
            renderBlockPanel();
        }
        if (host && (previous !== id || reveal)) blockPanel.scrollTop = 0;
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
        openTemplateLibrary(overlay, libraries.templates, layouts, work.layout_id, work.hld_brief_v, uiLanguage(), (layout, variant, artwork) => {
            applyLayout(layout, variant);
            if (artwork) {
                work.catalogArtwork = artwork;
                previewSignature = visualState();
                syncCatalogArtwork();
            }
            showLayers?.();
            if (host) { pushHistory(); onSave(structuredClone(work)); }
        });
    }

    function beginTemplate() {
        delete work.separate_scene;
        delete work.hld_stale;
        delete work.hld_scene_only;
        delete work.hld_template_prompt;
        delete work.hld_template_background;
        delete work.hld_brief_v;
        delete work.hld_cover_subject;
        delete work.background_explicit;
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

    function templateCard() {
        const card = el("div", "ts-ideoe-card");
        card.appendChild(el("h3", null, tr("card_template")));
        const sel = el("select");
        sel.dataset.layoutPicker = "";
        const none = el("option", null, tr("layout_none")); none.value = ""; sel.appendChild(none);
        layouts.forEach((L) => {
            const o = el("option", null, localizedName(L, uiLanguage()) + (L.custom ? ` (${tr("custom_tag")})` : ""));
            o.value = L.id;
            if (L.id === work.layout_id) o.selected = true;
            sel.appendChild(o);
        });
        sel.addEventListener("change", () => {
            const L = layouts.find((x) => x.id === sel.value);
            if (!L) { work.layout_id = ""; return; }
            applyLayout(L);
        });
        const r = el("div", "ts-ideoe-row");
        tip(sel, "tip_layout_preset");
        r.append(el("label", null, tr("layout_preset")), sel);
        card.appendChild(r);
        if (host) r.hidden = true;
        const cur = layouts.find((x) => x.id === work.layout_id);
        if (cur) card.appendChild(el("div", "ts-ideoe-hint", localizedDesc(cur, uiLanguage())));
        briefRow(card);  // Main idea — sits right after the layout it belongs to
        magicControl?.(card);
        if (presets?.designs?.length) {
            const saved = el("select");
            saved.append(new Option(tr("design_load"), ""));
            for (const item of presets.designs) saved.append(new Option(item.name || item.id, item.id));
            const label = el("label", "ts-ideoe-row", tr("design_saved"));
            label.append(saved);
            card.append(label);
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
        }
        return card;
    }

    // A labelled field row with the control + a one-line plain-language hint
    // underneath. `hintVars` feeds {n}-style placeholders in the hint string.
    function fieldRow(card, labelKey, hintKey, control, hintVars) {
        const r = row(labelKey);
        if (hintKey) tip(control, hintKey, hintVars);  // hover tooltip mirrors the inline hint
        r.appendChild(control);
        card.appendChild(r);
        if (hintKey) card.appendChild(el("div", "ts-ideoe-hint", tr(hintKey, hintVars)));
    }

    // A "none / presets… / custom" dropdown that writes a single style field.
    // The curated presets supply model-ready prose; "Custom…" reveals a text box
    // so any value (including one loaded from an older design) is still editable.
    // A preset selector with an ALWAYS-visible editable prompt field below it: the
    // field shows the exact prose this preset feeds the model; the moment the user
    // edits it the selector flips to "Custom". Picking a preset fills the field;
    // "None" clears it. Shared by mood / lighting / background (and mirrored by the
    // style + font rows) — one consistent "see & tweak the prompt" pattern.
    function presetSelectRow(card, labelKey, tipKey, presets, getVal, setVal, onPreset) {
        const r = row(labelKey);
        const sel = el("select");
        tip(sel, tipKey);
        const optNone = el("option", null, tr("opt_none")); optNone.value = "__none__"; sel.appendChild(optNone);
        presets.forEach((p) => {
            const o = el("option", null, p[uiLanguage()] || p.en); o.value = p.id; sel.appendChild(o);
        });
        const optCustom = el("option", null, tr("opt_custom")); optCustom.value = "__custom__"; sel.appendChild(optCustom);
        const prompt = el("textarea", "ts-ideoe-prompt"); prompt.rows = 2;
        tip(prompt, "tip_preset_prompt");
        const syncSelect = () => {
            const cur = getVal();
            const match = presets.find((p) => p.v === cur);
            sel.value = !cur ? "__none__" : match ? match.id : "__custom__";
        };
        prompt.value = getVal() || "";
        syncSelect();
        sel.addEventListener("change", () => {
            if (sel.value === "__none__") { setVal(""); prompt.value = ""; onPreset?.(null); }
            else if (sel.value === "__custom__") { setVal(prompt.value || ""); prompt.focus(); }
            else { const p = presets.find((x) => x.id === sel.value); setVal(p ? p.v : ""); prompt.value = p ? p.v : ""; onPreset?.(p || null); }
            onStyleChange();
        });
        // Editing the prose = a manual override → flip the selector to "Custom"
        // (without touching the palette: only an explicit preset/None pick does that).
        prompt.addEventListener("input", () => { setVal(prompt.value); sel.value = "__custom__"; onStyleChange(); });
        r.append(sel, prompt);
        card.appendChild(r);
    }

    // Apply one of the curated style presets to work.style (the LOOK only).
    // Shared by the style dropdown and by ideas (which reference a style by id).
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
            delete work.background_explicit;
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

    // Main idea (high_level_description). A per-layout dropdown of curated briefs
    // when the active layout has them; choosing a character brief also syncs the
    // subject object (so the preview AND the final image match the idea). Falls
    // back to a free single-line input when the layout has no briefs.
    function briefRow(card) {
        const briefs = LAYOUT_BRIEFS[work.layout_id] || [];
        if (!briefs.length) {
            const hld = el("input");
            hld.type = "text";
            hld.value = work.high_level_description || "";
            hld.addEventListener("input", () => { work.high_level_description = hld.value; });
            fieldRow(card, "hld", "hld_hint", hld);
            return;
        }
        const r = row("hld");
        const sel = el("select");
        tip(sel, "hld_hint");
        const optNone = el("option", null, tr("opt_none")); optNone.value = "__none__"; sel.appendChild(optNone);
        briefs.forEach((b, i) => { const o = el("option", null, b[uiLanguage()] || b.en); o.value = String(i); sel.appendChild(o); });
        const optCustom = el("option", null, tr("opt_custom")); optCustom.value = "__custom__"; sel.appendChild(optCustom);
        const custom = el("input"); custom.type = "text"; custom.placeholder = tr("opt_custom"); custom.style.marginTop = "5px";
        const cur = work.high_level_description || "";
        const idx = briefs.findIndex((b) => b.v === cur || (b.scene === cur && b.v === work.hld_brief_v) || localizeBriefHld(b, work.language) === cur);
        sel.value = !cur ? "__none__" : idx >= 0 ? String(idx) : "__custom__";
        custom.value = cur;
        custom.style.display = sel.value === "__custom__" ? "" : "none";
        sel.addEventListener("change", () => {
            if (sel.value === "__none__") { work.high_level_description = ""; custom.style.display = "none"; }
            else if (sel.value === "__custom__") { custom.style.display = ""; work.high_level_description = custom.value || ""; custom.focus(); }
            else {
                // A full scene: look (style preset) + background + per-role
                // objects & texts all populate the canvas.
                const next = briefs[Number(sel.value)];
                if (next.sectionCover || work.blocks.some(b => b.role === "section_artwork")) {
                    applyLayout(layouts.find(l => l.id === work.layout_id), next);
                } else {
                    beginTemplate();
                    delete work.formatFrame;
                    work.aspect_ratio = templateAspect({id:work.layout_id}) || work.aspect_ratio;
                    applyBrief(next);
                    layoutArtboard();
                    updateDimsReadout();
                }
                custom.style.display = "none";
            }
            renderBlocks();
            renderLayers();
            renderBlockPanel();
            renderInspector();   // reflect the idea's applied style/background + live prompt
        });
        custom.addEventListener("input", () => { work.high_level_description = custom.value; });
        r.append(sel, custom);
        card.appendChild(r);
        // Says why the JSON panel's scene sentence is not the idea's any more.
        hldNoteEl = el("div", "ts-ideoe-hint", tr("hld_stale_note"));
        hldNoteEl.style.display = hldIsStale(work, LAYOUT_BRIEFS) ? "" : "none";
        card.appendChild(hldNoteEl);
    }

    // Merged "Style" card — everything about how the image LOOKS: the main idea,
    // then curated preset dropdowns (art style, mood, lighting, background) and
    // the image palette. Placement lives in the Layout card above; together they
    // are the design's two components.
    function sceneBackground() {
        if (work.background_explicit || work.background) return work.background || "";
        return work.hld_stale || (work.hld_template_prompt && work.high_level_description === work.hld_template_prompt)
            ? work.hld_template_background || "" : "";
    }

    function refreshBackground() {
        const description = sceneBackground();
        backgroundSummary.textContent = description || (work.background_palette || []).join(" · ") || tr("opt_none");
        backgroundRow.title = description || tr("background_hint");
        backgroundSwatch.style.background = paletteGradientCss(work.background_palette || [], {alpha:1, mesh:false}) || "var(--ts-surface)";
        backgroundRow.setAttribute("aria-pressed", String(selectedId === backgroundId));
    }

    function backgroundControls(card) {
        presetSelectRow(card, "background", "background_hint", BACKGROUND_PRESETS,
            sceneBackground, value => {
                const inherited = work.hld_template_background;
                // A manual replacement must not keep the catalog's dominant background color.
                if (!work.background_explicit && inherited && sceneBackground() === inherited && value !== inherited) {
                    work.background_palette = [];
                    palette.dispatchEvent(new Event("palettechange"));
                }
                if (!work.separate_scene && inherited && (work.high_level_description === work.hld_template_prompt ||
                    (work.hld_scene_only && work.high_level_description === inherited))) {
                    work.high_level_description = work.high_level_description.replace(inherited, "").trim();
                    work.hld_template_prompt = work.hld_template_prompt?.replace(inherited, "").trim();
                    work.hld_template_background = "";
                    if (layerIdea) layerIdea.value = work.high_level_description;
                }
                work.background = value;
                work.background_explicit = true;
                applyStylePreview();
                refreshBackground();
            },
            preset => {
                work.background_palette = preset?.colors?.slice() || [];
                palette.dispatchEvent(new Event("palettechange"));
                refreshBackground();
            });
        const palette = paletteRow(card, "background_colors", "background_colors_hint", ELEMENT_PALETTE_CAP,
            () => work.background_palette, colors => {
                work.background = sceneBackground();
                work.background_explicit = true;
                work.background_palette = colors;
                refreshBackground();
                onStyleChange();
            });
    }

    function styleCard() {
        const card = el("div", "ts-ideoe-card");
        card.appendChild(el("h3", null, tr("card_style")));

        stylePresetRow(card);  // "Visual style" — the 18 curated looks (merged with art-style)
        presetSelectRow(card, "aesthetics", "aesthetics_hint", MOOD_PRESETS,
            () => work.style.aesthetics, (v) => { work.style.aesthetics = v; });
        presetSelectRow(card, "lighting", "lighting_hint", LIGHTING_PRESETS,
            () => work.style.lighting, (v) => { work.style.lighting = v; work.style.lighting_explicit = true; });
        paletteRow(card, "lighting_colors", "lighting_colors_hint", ELEMENT_PALETTE_CAP,
            () => work.style.lighting_palette, (n) => { work.style.lighting_palette = n; onStyleChange(); });
        if (!host) backgroundControls(card);

        // Colors for the WHOLE image (also tints the artboard preview).
        paletteRow(card, "image_palette", "image_palette_hint", IMAGE_PALETTE_CAP,
            () => work.style.color_palette, (n) => { work.style.color_palette = n; onStyleChange(); });
        return card;
    }

    // Ready-made STYLE presets (the curated look: medium + aesthetics + lighting +
    // photo/art_style + palette + font vibe). Picking one applies the whole look
    // and re-tints the canvas immediately; the sub-controls below stay editable.
    function stylePresetRow(card) {
        if (!stylePresets.length) return;
        const r = row("visual_style");
        const sel = el("select");
        tip(sel, "tip_visual_style");
        const none = el("option", null, tr("opt_none")); none.value = ""; sel.appendChild(none);
        stylePresets.forEach((s) => {
            const o = el("option", null, localizedName(s, uiLanguage()));
            o.value = s.id;
            if (s.id === work.style.preset_id) o.selected = true;
            sel.appendChild(o);
        });
        // The style's descriptive look — the prose the model reads: art_style for
        // graphics, photo for photography. Always visible + editable; editing it
        // makes a custom look and clears the preset link (selector → "None").
        const isPhoto = () => String(work.style.medium || "") === "photograph";
        const getProse = () => (isPhoto() ? work.style.photo : work.style.art_style) || "";
        const setProse = (v) => { if (isPhoto()) work.style.photo = v; else work.style.art_style = v; };
        const prompt = el("textarea", "ts-ideoe-prompt"); prompt.rows = 2;
        tip(prompt, "tip_style_prompt");
        prompt.value = getProse();
        sel.addEventListener("change", () => {
            if (!sel.value) { work.style.preset_id = ""; onStyleChange(); return; }
            applyStylePresetById(sel.value);
            renderBlocks();      // re-tint the artboard from the style's palette
            renderInspector();   // reflect the applied look in the sub-controls + this prompt
        });
        prompt.addEventListener("input", () => { setProse(prompt.value); work.style.preset_id = ""; sel.value = ""; onStyleChange(); });
        r.append(sel, prompt);
        card.appendChild(r);
        card.appendChild(el("div", "ts-ideoe-hint", tr("visual_style_hint")));
    }

    // A label + palette swatches + optional hint line, for an image / background /
    // lighting color set.
    function paletteRow(card, labelKey, hintKey, cap, getArr, setArr) {
        const r = row2(labelKey, { n: cap });
        const palette = buildPalette(getArr, setArr, cap, uiLanguage());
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
            const item = selected();
            preview.hidden = !item;
            if (item) preview.src = objectArtwork(item.id);
            else preview.removeAttribute("src");
            label.textContent = item ? title + " · " + localizedName(item, lang) : title;
        }
        descEl.addEventListener("input", refresh);
        const variants = LAYOUT_BRIEFS[work.layout_id] || [];
        const variant = variants.findIndex(brief => brief.v === work.hld_brief_v);
        picker.onclick = () => openObjectLibrary(overlay, libraries.objects, work.layout_id, variant, selected()?.id, lang, item => {
            if (item.desc_snippet === sel.desc) return;
            pushHistory();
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
            card.append(bboxRow);
        }
        card.appendChild(el("h3", null, sel.asset ? studioText(uiLanguage(),"imageLayer")
            : sel.type === "obj" ? tr("block_obj_title") : tr("block_text_title")));

        const bboxRow = el("div", "ts-ideoe-bbox");
        bboxReadoutEl = bboxRow;
        card.appendChild(bboxRow);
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
            } else tip(ta, "tip_obj_desc");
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
            card.insertBefore(literal, bboxRow);
            advancedOptions("text_options");
        }
        // "Стиль текста" — the ONE styling dropdown. Each option is a complete
        // typographic style (font_preset_id → desc_snippet, the only lever
        // Ideogram reads); it always reflects the current selection. Weight /
        // case / size / color / legibility below are separate, orthogonal knobs.
        const fontRow = row("font_preset");
        const fontSel = el("select");
        fontList.forEach((f) => {
            const o = el("option", null, localizedName(f, uiLanguage()));
            o.value = f.id;
            fontSel.appendChild(o);
        });
        const fontCustomOpt = el("option", null, tr("opt_custom")); fontCustomOpt.value = "__custom__"; fontSel.appendChild(fontCustomOpt);
        tip(fontSel, "tip_font_preset");
        // Editable lettering prose: a per-block font_desc override (slot 1) wins over
        // the font's snippet. Always visible; editing it flips the font to "Custom".
        const resolveSnippet = () => (fontMap[sel.font_preset_id]?.desc_snippet || "").trim();
        const fontPrompt = el("textarea", "ts-ideoe-prompt"); fontPrompt.rows = 2;
        tip(fontPrompt, "tip_font_prompt");
        const hasOverride = () => !!String(sel.font_desc || "").trim();
        let picker, specimen, pickerLabel;
        const updatePicker = () => {
            if (!picker) return;
            const lang = uiLanguage();
            const chosen = fontMap[fontSel.value];
            const current = chosen ? localizedName(chosen, lang) : tr("opt_custom");
            pickerLabel.textContent = studioText(lang, "fontLabel") + " · " + current;
            specimen.hidden = !chosen?.category || sel.font_preset_id !== chosen.id;
            if (!specimen.hidden) {
                specimen.src = fontArtwork(chosen.id);
                specimen.alt = studioText(lang, "fontSpecimen") + " · " + current;
            } else specimen.removeAttribute("src");
        };
        // A desc that came verbatim from a pasted caption (raw_desc) is shown
        // and edited right here; it stays verbatim while only its prose changes.
        const isRaw = () => !!String(sel.raw_desc || "").trim();
        fontSel.value = isRaw() || hasOverride() ? "__custom__" : (sel.font_preset_id || fontList[0]?.id || "");
        fontPrompt.value = isRaw() ? sel.raw_desc : hasOverride() ? sel.font_desc : resolveSnippet();
        // Any OTHER lettering control ends verbatim mode: its prose moves into the
        // lettering slot, so nothing the caption said is lost, and the desc is
        // composed from the controls again (size, colour, outline...).
        const leaveRaw = () => {
            if (!isRaw()) return;
            sel.font_desc = String(sel.raw_desc).trim();
            delete sel.raw_desc;
            delete sel.raw_palette;
            fontSel.value = "__custom__";
            fontPrompt.value = sel.font_desc;
        };
        fontSel.addEventListener("change", () => {
            const choice = fontSel.value;
            const previousBacking = fontMap[sel.font_preset_id]?.backing;
            const backing = fontMap[choice]?.backing;
            leaveRaw();
            fontSel.value = choice;
            if (choice === "__custom__") { sel.font_desc = String(sel.font_desc || "").trim() || resolveSnippet(); fontPrompt.value = sel.font_desc; fontPrompt.focus(); }
            else { sel.font_preset_id = choice; sel.font_desc = ""; fontPrompt.value = resolveSnippet(); }
            if (backing) {
                const leg = sel.legibility ??= {};
                sel.before_backing ??= {color:sel.color, plate_color:sel.plate_color, outline:leg.outline, solid_block:leg.solid_block};
                sel.color = backing.color;
                sel.plate_color = backing.plate_color;
                leg.outline = false;
                leg.solid_block = true;
            } else if (choice !== "__custom__" && previousBacking && sel.before_backing) {
                const old = sel.before_backing;
                if (sel.color === previousBacking.color) sel.color = old.color;
                if (sel.plate_color === previousBacking.plate_color) sel.plate_color = old.plate_color;
                if (sel.legibility?.solid_block) sel.legibility.solid_block = old.solid_block;
                if (sel.legibility?.outline === false) sel.legibility.outline = old.outline;
                delete sel.before_backing;
            }
            updatePicker();
            renderBlocks(); renderDescPreview();
            if (choice !== "__custom__" && (backing || previousBacking)) {
                pushHistory();
                if (host) onSave(structuredClone(work));
                renderBlockPanel();
            }
        });
        fontPrompt.addEventListener("input", () => {
            if (isRaw()) sel.raw_desc = fontPrompt.value;
            else { sel.font_desc = fontPrompt.value; fontSel.value = "__custom__"; }
            updatePicker();
            renderBlocks(); renderDescPreview();
        });
        fontRow.append(fontSel, fontPrompt);
        card.appendChild(fontRow);
        if (host) {
            const lang = uiLanguage();
            picker = el("button", "ts-ui-btn studio-font-launch");
            picker.type = "button";
            picker.ariaHasPopup = "dialog";
            specimen = el("img", "studio-font-specimen");
            pickerLabel = el("span");
            picker.append(specimen, pickerLabel);
            updatePicker();
            picker.onclick = () => openFontLibrary(overlay, libraries.fonts, fontList, fontSel.value, lang, f => {
                fontSel.value = f.id;
                fontSel.dispatchEvent(new Event("change", {bubbles:true}));
                pushHistory();
                onSave(structuredClone(work));
            });
            outerCard.insertBefore(picker, card.parentElement);
        }

        if (!host) {
            const textRow = row("text_literal");
            const ta = el("textarea");
            tip(ta, "tip_text_literal");
            ta.value = sel.text || "";
            ta.addEventListener("input", () => { sel.text = ta.value; updateContent(sel); });
            textRow.appendChild(ta);
            card.appendChild(textRow);
        }

        const segRow = row("weight");
        segRow.appendChild(tip(buildSegmented(WEIGHTS, () => sel.weight, (v) => { leaveRaw(); sel.weight = v; renderBlocks(); renderDescPreview(); }, (o) => segLabel("weight", o, uiLanguage())), "tip_weight"));
        card.appendChild(segRow);

        const caseRow = row("case");
        caseRow.appendChild(tip(buildSegmented(CASES, () => sel.case, (v) => { leaveRaw(); sel.case = v; renderBlocks(); renderDescPreview(); }, (o) => segLabel("case", o, uiLanguage())), "tip_case"));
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
            leaveRaw(); sel.color = value; showInk(value); updatePicker(); renderBlocks(); renderDescPreview();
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
            outerCard.insertBefore(colorRow, card.parentElement);
            const align = buildSegmented(["left","center","right"], () => sel.align || "center", value => {
                leaveRaw();
                sel.align = value;
                renderBlocks();
                renderDescPreview();
            }, value => tr("align_" + value));
            align.classList.add("studio-align");
            outerCard.insertBefore(align, card.parentElement);
        }
        else card.append(colorRow);

        const legRow = row("legibility");
        const checks = el("div", "ts-ideoe-checks");
        [["outline", "leg_outline", "tip_leg_outline"], ["solid_block", "leg_block", "tip_leg_block"]].forEach(([key, lblKey, tipKey]) => {
            const c = el("label", "ts-ideoe-check");
            tip(c, tipKey);
            const cb = el("input"); cb.type = "checkbox"; cb.checked = !!sel.legibility?.[key];
            // Rebuild the card so the matching color picker shows/hides, and the
            // outline/plate now render live on the canvas.
            cb.addEventListener("change", () => { leaveRaw(); (sel.legibility ??= {})[key] = cb.checked; renderBlocks(); renderLayers(); renderBlockPanel(); });
            c.append(cb, el("span", "studio-check-label", tr(lblKey)));
            checks.appendChild(c);
        });
        legRow.appendChild(checks);
        card.appendChild(legRow);

        // Per-effect colors — only shown when the effect is enabled.
        if (sel.legibility?.outline) {
            const r = row("outline_color");
            const ci = el("input"); ci.type = "color"; ci.value = normHex(sel.outline_color) || "#000000";
            tip(ci, "tip_outline_color");
            ci.addEventListener("input", () => { leaveRaw(); sel.outline_color = ci.value.toUpperCase(); renderBlocks(); renderDescPreview(); });
            r.appendChild(ci);
            card.appendChild(r);
        }
        if (sel.legibility?.solid_block) {
            const r = row("plate_color");
            const ci = el("input"); ci.type = "color"; ci.value = normHex(sel.plate_color) || "#1A1A1A";
            tip(ci, "tip_plate_color");
            ci.addEventListener("input", () => { leaveRaw(); sel.plate_color = ci.value.toUpperCase(); renderBlocks(); renderDescPreview(); });
            r.appendChild(ci);
            card.appendChild(r);
        }

        const voRow = el("label", "ts-ideoe-check");
        tip(voRow, "tip_visual_only");
        const vo = el("input"); vo.type = "checkbox"; vo.checked = !!sel.visual_only;
        vo.addEventListener("change", () => { sel.visual_only = vo.checked; renderBlocks(); renderLayers(); renderDescPreview(); });
        voRow.append(vo, el("span", "studio-check-label", tr("visual_only")));
        card.appendChild(voRow);

        const ovRow = row("override");
        const ov = el("input"); ov.type = "text"; ov.value = sel.desc_override || "";
        tip(ov, "tip_override");
        ov.addEventListener("input", () => { leaveRaw(); sel.desc_override = ov.value; renderDescPreview(); });
        ovRow.appendChild(ov);
        card.appendChild(ovRow);

        const prevRow = row("desc_preview");
        const prev = el("div", "ts-ideoe-descprev");
        prevRow.appendChild(prev);
        card.appendChild(prevRow);

        function renderDescPreview() {
            prev.textContent = sel.visual_only ? tr("visual_only_preview") : composeTextDesc(sel, fontMap);
        }
        outerCard._renderDescPreview = renderDescPreview;
        renderDescPreview();
        return outerCard;
    }

    let currentBlockCard = null;
    function renderDescPreview() { currentBlockCard?._renderDescPreview?.(); }

    function renderInspector() {
        if (layerIdea) layerIdea.value = work.high_level_description || "";
        inspectorScroll.innerHTML = "";
        inspectorScroll.appendChild(templateCard());
        if (host) {
            const doc = el("section", "ts-ideoe-card");
            doc.append(el("h3", null, tr("layout_settings")));
            formatControl(doc, work.aspect_ratio, resizeLayout);
            doc.append(refBtn, refClear);
            inspectorScroll.append(doc);
        }
        inspectorScroll.appendChild(styleCard());
        relabelJson();
        inspectorScroll.appendChild(host ? jsonDetails : jsonCardEl);  // live JSON prompt at the bottom
        refreshJson(true);
        parkFocus();  // the rebuild may have removed the focused field
    }

    // The selected block's settings render in the LEFT column, under the layers
    // list — so switching blocks never scrolls the general-settings inspector.
    function syncSelection() {
        if (!host) return;
        if (!selectedId && overview.scrollTop && layersPanel.classList.contains("studio-layer-active")) {
            // Retain just enough space to keep the last visible rows anchored on deselection.
            const free = layersPanel.getBoundingClientRect().bottom - layersFoot.getBoundingClientRect().bottom;
            overview.style.setProperty("--overview-space", Math.max(0, Math.ceil(free)) + "px");
        } else if (selectedId) overview.style.removeProperty("--overview-space");
        layersPanel.classList.toggle("studio-layer-active", !!selectedId);
        refreshBackground();
        const active = getSelected();
        const ref = active?.type === "obj" && characterPreview?.(active.id, active.role);
        for (const card of layersPanel.querySelectorAll(".studio-character-card"))
            card.classList.toggle("is-bound", !!ref && card.dataset.characterId === ref.characterId);
    }
    function renderBlockPanel() {
        syncSelection();
        if (inspectorState) rememberFields(blockPanel, inspectorState);
        blockPanel.innerHTML = "";
        blockPanel.dataset.inspectorScope = "layer-" + selectedId;
        if (inspectorState) inspectorState.selected = selectedId;
        currentBlockCard = blockCard();
        blockPanel.appendChild(currentBlockCard);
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
    function loadDesignIntoEditor(d, { keepInspector = false } = {}) {
        if (!d || typeof d !== "object") return;
        const fresh = JSON.parse(JSON.stringify(d));
        Object.keys(work).forEach((k) => delete work[k]);
        Object.assign(work, fresh);
        work.blocks = sanitizeBlocks(work.blocks);
        work.style = work.style || {};
        previewSignature = work.catalogArtwork ? visualState() : "";
        if (!LANGS.includes(work.language)) work.language = DEFAULT_LANG;
        userSetSubjects.clear();
        selectedId = work.blocks[0]?.id || null;
        relabelHeader();
        layoutArtboard();
        renderReference();
        renderBlocks();
        renderLayers();
        renderBlockPanel();
        if (!keepInspector) renderInspector();
    }

    // ── Wiring ──────────────────────────────────────────────────────────── //
    addText.addEventListener("click", () => addBlock("text"));
    addObj.addEventListener("click", () => addBlock("obj"));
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
        schedulePreview();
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
        delete work.background_explicit;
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
    refBtn.addEventListener("click", () => fileInput.click());
    refClear.addEventListener("click", () => { work.ref = null; work.ref_cleared = true; renderReference(); });
    fileInput.addEventListener("change", () => { uploadReference(fileInput.files?.[0]); fileInput.value = ""; parkFocus(); });

    stageWrap.addEventListener("dragover", (e) => e.preventDefault());
    stageWrap.addEventListener("drop", (e) => {
        e.preventDefault();
        const file = Array.from(e.dataTransfer?.files || []).find((f) => f.type.startsWith("image/"));
        if (file) uploadReference(file);
    });
    function onPaste(e) {
        if (host && !overlay.contains(document.activeElement)) return;
        const item = Array.from(e.clipboardData?.items || []).find((i) => i.type.startsWith("image/"));
        const file = item?.getAsFile?.();
        if (file) { uploadReference(file); return; }
        // A ready Ideogram JSON prompt pasted with no field focused is laid out
        // right away. Pasting into any field stays ordinary text pasting.
        const target = document.activeElement;
        if (target && target !== keyAnchor && overlay.contains(target)) return;
        const text = e.clipboardData?.getData?.("text") || "";
        if (!text.trim().startsWith("{") && !text.includes('"compositional_deconstruction"')) return;
        if (applyJsonText(text)) {
            e.preventDefault();
            refreshJson(true);
            showJsonStatus("json_applied", true, 2500);
        }
    }
    document.addEventListener("paste", onPaste);

    stageWrap.addEventListener("pointerdown", (e) => {
        if (inlineEl) return;
        if ([stageWrap, stage, artboard, grid, blocksLayer].includes(e.target)) selectBlock(null);
    });

    function close() {
        if (closed) return;
        closed = true;  // stops the ensureLaidOut retry loop + in-flight JSON refreshes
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
        clearInterval(jsonTimer);
        clearTimeout(previewTimer);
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
        if (host && !overlay.contains(document.activeElement) && !host.parentElement.querySelector(".studio-history")?.contains(document.activeElement)) return;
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
        // otherwise it must stay the native copy (e.g. text selected in the JSON panel).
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
                clearTimeout(previewTimer);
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
        return {flush, close, refreshCharacters, placeImages, placeCharacter, browseTemplates, checkpoint:pushHistory, focusCanvas:() => keyAnchor.focus({preventScroll:true}), setMegapixels(value) {
            work.megapixels = value;
            renderBlocks();
            updateDimsReadout();
            flush();
        }};
    }}





