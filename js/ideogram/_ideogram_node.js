import {
    DESIGN_INPUT,
    LAYOUT_BRIEFS,
    NODE_NAME,
    hideWidget,
    syncTemplateScene,
    loadPresets,
    makeDefaultDesign,
    parseDesign,
    readPersistedDesign,
    setWidgetValue,
    stopPropagation,
    t,
} from "./_ideogram_shared.js";
import { openStudio } from "./_studio.js";
import { api } from "/scripts/api.js";
import {
    TS_UI_CLASS,
    createOpenInterfaceButton,
    ensureThemeStyles,
    getUiLanguage,
    setOpenInterfaceLabel,
} from "../_theme.js";

const DOM_WIDGET_NAME = "ts_ideogram_studio_node";
const LAUNCHER_HEIGHT = 42;
const MIN_NODE_WIDTH = 240;
const MODE_INPUT = "mode";
const AUTO_PROMPT_INPUT = "auto_prompt";
const NODE_MODES = ["designer", "prompt", "edit"];

export function setupIdeogramNode(node) {
    if (!node || typeof node.addDOMWidget !== "function" || node._tsIdeoCleanup) return;

    ensureThemeStyles();
    hideWidget(node, DESIGN_INPUT);
    hideWidget(node, MODE_INPUT);
    hideWidget(node, AUTO_PROMPT_INPUT);
    // Keep ComfyUI's output records for history and other consumers, while
    // presenting the per-mode result only inside the fullscreen studio.
    node.hideOutputImages = true;

    const persist = (name, value) => {
        setWidgetValue(node, name, value);
        node.properties ||= {};
        node.properties[name] = value;
    };
    const currentMode = () => {
        const mode = node.properties?.[MODE_INPUT];
        return NODE_MODES.includes(mode) ? mode : "designer";
    };
    const setMode = mode => {
        const next = NODE_MODES.includes(mode) ? mode : "designer";
        if (node.properties?.[MODE_INPUT] !== next) persist(MODE_INPUT, next);
    };

    let design = parseDesign(readPersistedDesign(node));
    let presets;
    let removed = false;
    const pendingRuns = new Set();

    function applyDesign(next) {
        design = next || makeDefaultDesign();
        const json = JSON.stringify(design);
        if (node.properties?.[DESIGN_INPUT] === json) return;
        setWidgetValue(node, DESIGN_INPUT, json);
        node.setProperty(DESIGN_INPUT, json);
    }
    function syncDesign() {
        setMode(currentMode());
        design = parseDesign(readPersistedDesign(node));
        const preset = LAYOUT_BRIEFS[design.layout_id]?.find(brief => brief.v === design.hld_brief_v);
        let changed = false;
        // Migrate the retired profile on load so saved workflows and copies
        // carry the current profile even before the user opens Studio.
        for (const settings of [design.studio, ...Object.values(design.studio?.modeSettings || {})]) {
            if (settings?.quality === "preview") {
                settings.quality = "fast";
                changed = true;
            }
        }
        // Older PNGs used a hidden one-shot seed override. Make it visible.
        const replay = node.properties?.ideogramReplay;
        if (replay?.mode === currentMode() && Number.isSafeInteger(replay.seed)) {
            design.studio = {...design.studio, seed:replay.seed, fixedSeed:true};
            delete node.properties.ideogramReplay;
            changed = true;
        }
        if (preset) {
            for (const block of design.blocks) {
                if (block.type !== "obj" || block.desc !== preset.v) continue;
                const subject = preset.objects?.find(item => item.role === block.role)?.desc;
                if (!subject || subject === block.desc) continue;
                block.desc = subject;
                block.template_desc = subject;
                if (preset.sectionCover) design.hld_cover_subject = subject;
                changed = true;
            }
        }
        const stale = design.hld_stale;
        if (syncTemplateScene(design) || stale !== design.hld_stale) changed = true;
        if (changed) applyDesign(design);
    }

    async function openEditor() {
        presets ??= loadPresets();
        const library = await presets;
        if (removed) return;
        const imageLink = node.inputs?.find(input => input.name === "image")?.link;
        const graphRef = imageLink != null && imageLink === node.properties?.graphImageLink
            ? node.properties.graphImage : null;
        node._tsStudioClose?.();
        syncDesign();
        openStudio(node, {
            mode: currentMode(),
            setMode,
            getDesign: () => design,
            getPrompt: () => String(node.properties?.[AUTO_PROMPT_INPUT] ?? ""),
            setPrompt: value => persist(AUTO_PROMPT_INPUT, value),
            design,
            presets: library,
            graphRef,
            trackRun: id => pendingRuns.add(id),
            onSave: applyDesign,
        });
    }

    const container = document.createElement("div");
    container.className = `${TS_UI_CLASS} ts-ideo-node`;
    container.style.cssText = "width:100%;height:100%;min-height:42px;display:grid;place-items:center";
    const launcher = createOpenInterfaceButton(openEditor, {description:t("tip_edit_design", getUiLanguage())});
    launcher.classList.add("ts-ideo-node__btn");
    container.append(launcher);
    stopPropagation(container, ["pointerdown", "pointerup", "mousedown", "mouseup", "dblclick", "contextmenu"]);
    node.addDOMWidget(DOM_WIDGET_NAME, "div", container, {
        serialize: false,
        hideOnZoom: false,
        getMinHeight: () => LAUNCHER_HEIGHT,
        getMaxHeight: () => LAUNCHER_HEIGHT,
    });

    function syncCompactNode() {
        // Legacy graphs can carry null indices, rejected by the clipboard schema.
        node.outputs?.forEach((output, index) => {
            output.slot_index ??= index;
        });
        syncDesign();
        setOpenInterfaceLabel(launcher, undefined, t("tip_edit_design", getUiLanguage()));
        const [, height] = node.computeSize();
        const width = Math.max(node.size[0], MIN_NODE_WIDTH);
        node.setSize([width, height]);
    }

    function recordOutput(message) {
        if (!message) return;
        if (message.graph_ref?.[0]) {
            node.properties.graphImage = message.graph_ref[0];
            node.properties.graphImageLink = node.inputs?.find(input => input.name === "image")?.link;
        }
        if (message.images?.[0]) {
            const key = message.mode?.[0] || currentMode();
            if (key === "designer" && message.template_revision &&
                message.template_revision[0] !== (design.templateRevision || "")) return;
            node.properties.studioSignatures = {...node.properties.studioSignatures, [key]:message.result_signature?.[0]};
            node.properties.studioResults = {...node.properties.studioResults, [key]:message.images[0]};
            node.properties.studioCaptions = {...node.properties.studioCaptions, [key]:message.caption?.[0]};
        }
    }

    const executed = node.onExecuted;
    node.onExecuted = function(message) {
        executed?.apply(this, arguments);
        recordOutput(message);
    };
    const outputListeners = new AbortController();
    api.addEventListener("executed", ({detail}) => {
        if (String(detail.display_node ?? detail.node) === String(node.id) && pendingRuns.delete(detail.prompt_id))
            recordOutput(detail.output);
    }, {signal:outputListeners.signal});
    for (const event of ["execution_success", "execution_error", "execution_interrupted"])
        api.addEventListener(event, ({detail}) => pendingRuns.delete(detail.prompt_id), {signal:outputListeners.signal});

    // Graph saves and clipboard copies can occur during a typing burst.
    const serialize = node.serialize;
    node.serialize = function(...args) {
        this._tsFlushInput?.();
        return serialize.apply(this, args);
    };
    node._tsIdeoSync = syncCompactNode;
    const configured = node.onConfigure;
    node.onConfigure = function() {
        const result = configured?.apply(this, arguments);
        syncCompactNode();
        return result;
    };
    node._tsIdeoCleanup = () => {
        removed = true;
        outputListeners.abort();
        pendingRuns.clear();
        node._tsStudioClose?.();
        for (const item of node._tsStudioJobs?.values() || []) {
            if (item.frame) URL.revokeObjectURL(item.frame);
        }
        node._tsStudioJobs?.clear();
    };
    const prevOnRemoved = node.onRemoved;
    node.onRemoved = function() {
        try { node._tsIdeoCleanup(); } finally { prevOnRemoved?.apply(this, arguments); }
    };

    syncCompactNode();
}

export { NODE_NAME };
