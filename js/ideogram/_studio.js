import {proofSettings, checkCutout} from "./_layer_preview.js";
import {button, element, syncSlider} from "./_studio_dom.js";
import {styleControl} from "./_image_styles.js";
import {renderEditCanvas} from "./_edit_canvas.js";
import { api } from "/scripts/api.js";
import { app } from "/scripts/app.js";
import { getUiLanguage, TS_UI_CLASS } from "../_theme.js";
import { captionToDesign, dimsFromAspectMp, makeDefaultDesign, inputViewUrl, makeBlockId, normHex } from "./_ideogram_shared.js";
import { openIdeogramEditor } from "./_ideogram_editor.js";
import { openReferenceCrop } from "./_reference_crop.js";
import { studioLocale, studioText } from "./_studio_locale.js";
import { attachStudioHelp } from "./_studio_help.js";
import { attachPromptTags, promptReferenceMime, promptTagMime } from "./_prompt_tags.js";
import { rememberFields, restoreFields } from "./_inspector_state.js";

const mime = "application/x-timesaver-artius-asset";
const characterMime = "application/x-timesaver-designer-character";
const maxReferences = 5;
const profilesConfig = {
    fast: {label:"Fast", min:2, max:8, initial:3},
    standard: {label:"Standard", min:4, max:16, initial:12},
};
function stepsFor(settings, quality) {
    const {min, max, initial} = profilesConfig[quality];
    const value = settings[quality + "Steps"];
    return Number.isInteger(value) ? Math.max(min, Math.min(max, value)) : initial;
}
function qualityOf(settings) {
    if (settings.quality === "preview") return "fast";
    return settings.quality ?? (settings.preview ? "fast" : "standard");
}
const sheet = document.createElement("link");
sheet.rel = "stylesheet";
sheet.href = new URL("./studio.css?matte=2", import.meta.url).href;
document.head.append(sheet);
const view = ref => inputViewUrl(ref.filename, ref.subfolder || "", ref.type || "input");
function applyAccent(root, value) {
    const accent = normHex(value) || "#9A8CC7";
    const [red, green, blue] = accent.slice(1).match(/../g).map(pair => {
        const channel = parseInt(pair, 16) / 255;
        return channel <= .04045 ? channel / 12.92 : ((channel + .055) / 1.055) ** 2.4;
    });
    const luminance = .2126 * red + .7152 * green + .0722 * blue;
    root.style.setProperty("--ts-accent", accent);
    root.style.setProperty("--studio-on-accent", luminance > .179 ? "#000" : "#fff");
}
async function upload(file) {
    const form = new FormData();
    form.append("image", file, file.name);
    form.append("subfolder", "ts-ideogram");
    const response = await api.fetchApi("/upload/image", { method: "POST", body: form });
    if (!response.ok)
        throw Error(await response.text());
    const asset = await response.json();
    return { filename: asset.name, subfolder: asset.subfolder, type: "input" };
}
async function droppedFiles(data) {
    const payload = data.getData(mime);
    if (!payload)
        return [...data.files];
    const assets = JSON.parse(payload);
    return Promise.all([].concat(assets).map(async (asset) => {
        const url = new URL(asset.file_url || asset.url, location.href);
        if (url.origin !== location.origin)
            throw Error("Invalid Artius URL");
        const resp = await fetch(url);
        if (!resp.ok)
            throw Error(await resp.text());
        const blob = await resp.blob();
        return new File([blob], asset.name || asset.filename || "image.png", { type: blob.type });
    }));
}
export function openStudio(node, options) {
    // Import the active legacy workspace once. Keep the node's wire protocol
    // stable: Designer owns the canvas, Edit owns an active source and mask.
    const original = options.getDesign();
    const previous = original.studio || {};
    const legacy = options.mode === "prompt";
    const editing = options.mode === "edit" && (previous.source || options.graphRef);
    const studio = {...previous, unified:true};
    delete studio.snapback;
    if (studio.modeSettings?.edit && "snapback" in studio.modeSettings.edit) {
        studio.modeSettings = {...studio.modeSettings, edit:{...studio.modeSettings.edit}};
        delete studio.modeSettings.edit.snapback;
    }
    let initial = original;
    if (legacy) {
        const profile = previous.modeSettings?.prompt || {};
        initial = {...makeDefaultDesign(),high_level_description:options.getPrompt(),
            aspect_ratio:profile.aspect || original.aspect_ratio, megapixels:profile.workingMP || original.megapixels};
        studio.modeSettings = {...studio.modeSettings, designer:{...profile}};
        studio.characterReferences = (previous.promptReferences || []).map((r,i) =>
            ({...r,characterId:r.characterId || makeBlockId(),characterNumber:r.characterNumber || i+1,
              referenceRole:r.referenceRole || (r.characterId ? "character" : "product")}));
        if (node.properties.studioResults?.prompt) node.properties.studioResults.designer = node.properties.studioResults.prompt;
        else delete (node.properties.studioResults || {}).designer;
    }
    options.mode = editing ? "edit" : "designer";
    options.setMode(options.mode);
    options.onSave({...initial,studio});
    const root = element(document.body, "section", null, TS_UI_CLASS + " ts-studio");
    root.tabIndex = -1;
    root.focus();
    const header = element(root, "header");
    const body = element(root, "main");
    const assets = element(body, "aside", null, "studio-assets");
    const divider = element(body, "div", null, "studio-assets-divider");
    divider.setAttribute("role", "separator");
    divider.setAttribute("aria-label", "Artius Browser");
    divider.setAttribute("aria-orientation", "vertical");
    divider.tabIndex = 0;
    function resizeAssets(width) {
        const px = Math.max(180, Math.min(root.clientWidth * .72, width));
        root.style.setProperty("--studio-assets-width", px + "px");
        divider.setAttribute("aria-valuenow", Math.round(px));
    }
    resizeAssets(Number(localStorage.getItem("ts.ideogram.assetsWidth")) || root.clientWidth * .24);
    divider.onpointerdown = e => { divider.setPointerCapture(e.pointerId); e.preventDefault(); };
    divider.onpointermove = e => { if (divider.hasPointerCapture(e.pointerId)) resizeAssets(e.clientX); };
    divider.onlostpointercapture = () => localStorage.setItem("ts.ideogram.assetsWidth", assets.offsetWidth);
    divider.onkeydown = e => {
        if (!["ArrowLeft", "ArrowRight"].includes(e.key)) return;
        e.preventDefault();
        resizeAssets(assets.offsetWidth + (e.key === "ArrowRight" ? 16 : -16));
        localStorage.setItem("ts.ideogram.assetsWidth", assets.offsetWidth);
    };
    const workspace = element(body, "section", null, "studio-work");
    const browserToggle = button(body, "", toggleArtius);
    workspace.before(browserToggle);
    browserToggle.classList.add("studio-browser-toggle");
    browserToggle.innerHTML = '<svg aria-hidden="true" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M6 3l5 5-5 5"/></svg>';
    function syncBrowserToggle() {
        browserToggle.setAttribute("aria-expanded", String(!!mounted));
        browserToggle.ariaLabel = tr(mounted ? "collapseBrowser" : "openBrowser");
        browserToggle.dataset.help = mounted ? "collapseBrowser" : "browser";
        if (fold) fold.ariaLabel = tr("collapseBrowser");
    }
    let panelObserver;
    function attachPanelDivider(panel) {
        const container = panel.parentElement;
        const handle = document.createElement("div");
        handle.className = "studio-panel-divider";
        handle.tabIndex = 0;
        handle.setAttribute("role", "separator");
        handle.setAttribute("aria-label", tr("resizePanel"));
        handle.title = tr("resizePanel");
        panel.before(handle);
        let stacked, key, min, max, size, drag;
        function setSize(value) {
            size = Math.round(Math.max(min, Math.min(max, value)));
            panel.style.flex = "0 0 " + size + "px";
            handle.setAttribute("aria-valuenow", size);
        }
        function measure() {
            stacked = getComputedStyle(container).flexDirection === "column";
            const span = stacked ? container.clientHeight : container.clientWidth;
            max = Math.max(0, span - (stacked ? 107 : 247));
            min = Math.min(max, stacked ? 246 : 225);
            key = stacked ? "ts.ideogram.studioInspectorHeight" : "ts.ideogram.studioInspectorWidth";
            handle.setAttribute("aria-orientation", stacked ? "horizontal" : "vertical");
            handle.setAttribute("aria-valuemin", min);
            handle.setAttribute("aria-valuemax", max);
            setSize(Number(localStorage.getItem(key)) || (stacked ? span * .46 : Math.min(356, Math.max(258, span * .22))));
        }
        measure();
        panelObserver = new ResizeObserver(measure);
        panelObserver.observe(container);
        const coordinate = e => stacked ? e.clientY : e.clientX;
        handle.onpointerdown = e => {
            if (e.button !== 0 || !e.isPrimary) return;
            e.preventDefault();
            handle.focus();
            drag = { start: coordinate(e), size };
            handle.setPointerCapture(e.pointerId);
        };
        handle.onpointermove = e => {
            if (drag && handle.hasPointerCapture(e.pointerId)) setSize(drag.size + drag.start - coordinate(e));
        };
        handle.onlostpointercapture = () => {
            if (drag) localStorage.setItem(key, size);
            drag = null;
        };
        handle.onkeydown = e => {
            const keys = stacked ? ["ArrowUp", "ArrowDown"] : ["ArrowLeft", "ArrowRight"];
            if (!keys.includes(e.key)) return;
            e.preventDefault();
            e.stopPropagation();
            setSize(size + (e.key === keys[0] ? 16 : -16));
            localStorage.setItem(key, size);
        };
    }
    const notice = element(root, "div", null, "studio-notice");
    notice.setAttribute("role", "status");
    let noticeTimer;
    function showNotice(message) {
        if (!root.isConnected) return;
        clearTimeout(noticeTimer);
        notice.textContent = message;
        noticeTimer = setTimeout(() => { notice.textContent = ""; }, 6500);
    }
    const meter = element(root, "div", null, "studio-progress");
    const bar = element(meter, "progress");
    meter.hidden = true;
    const jobs = node._tsStudioJobs ??= new Map();
    const views = node._tsStudioViews ??= {};
    const forMode = m => [...jobs.values()].find(item => item.mode === m);
    const obsoleteLayout = item => item?.mode === "designer" &&
        item.templateRevision !== options.getDesign().templateRevision;
    const showingRun = item => !!item?.generation && !obsoleteLayout(item);
    let job = forMode(options.mode), frame = job?.frame || "", submitting = false;
    let paintEditFrame = null;
    let refreshEditView = null;
    const subscriptions = new AbortController();
    function listen(name, fn) { api.addEventListener(name, e => fn(e.detail), {signal:subscriptions.signal}); }
    function finish(item) {
        if (!jobs.delete(item.id)) return;
        if (item.frame) URL.revokeObjectURL(item.frame);
        if (job === item) {
            frame = "";
            job = null;
            result = views[mode] ?? !!node.properties.studioResults?.[mode];
        }
    }
    function progress(item, max, value, label, message) {
        Object.assign(item,{max,value,label,message,started:true});
        if (item === job) displayProgress();
    }
    function displayProgress() {
        meter.hidden = !job;
        if (!job) return;
        if (job.max) { bar.max = job.max; bar.value = job.value; }
        else bar.removeAttribute("value");
        const status = !job.started && job.position
            ? tr("queued") + " · " + job.position
            : [job.message, job.label].filter(Boolean).join(" · ") || tr(job.started ? "generating" : "queued");
        bar.ariaLabel = status;
        bar.dataset.studioTitle = status;
    }
    listen("ts_ideogram_magic_progress", e => {
        const item = jobs.get(e.prompt_id);
        if (!item || String(e.node) !== String(node.id)) return;
        item.magicActive = true;
        const stage = e.passes === 2
            ? `${e.pass}/2 — ${tr(e.pass === 1 ? "promptBrief" : "promptComposition")}`
            : tr("enhancing");
        progress(item, e.limit, e.tokens, `${e.tokens} ${tr("tokens")}`, stage);
    });
    listen("progress", e => {
        const item = jobs.get(e.prompt_id);
        if (!item || String(e.node) !== String(node.id)) return;
        if (item.magicActive && e.max !== item.steps) return;
        const sampling = item.generation && e.max === item.steps;
        if (sampling) {
            item.step = e.value;
            if (item.step >= Math.min(3, item.steps) && item.pendingFrame) {
                showFrame(item,item.pendingFrame);
                item.pendingFrame = null;
            }
        }
        progress(item,e.max,e.value,sampling ? e.value + " / " + e.max : String(e.value),
            sampling ? tr(e.value === e.max ? "decoding" : "generating") : tr(item.generation ? "enhancing" : "recognizing"));
    });
    function showFrame(item,blob) {
        if (obsoleteLayout(item)) return;
        const previous = item.frame;
        item.frame = URL.createObjectURL(blob);
        if (item === job) {
            frame = item.frame;
            paintEditFrame?.(frame);
            const img = workspace.querySelector(".studio-live");
            if (img) img.src = frame;
        }
        if (previous) URL.revokeObjectURL(previous);
    }
    listen("b_preview_with_metadata", e => {
        const item = jobs.get(e.jobId);
        if (!item?.generation || String(e.displayNodeId ?? e.nodeId) !== String(node.id)) return;
        if ((item.step || 0) < Math.min(3, item.steps)) item.pendingFrame = e.blob;
        else showFrame(item,e.blob);
    });
    listen("executed", e => {
        if (jobs.has(e.prompt_id) && String(e.display_node ?? e.node) === String(node.id))
            node._tsStudioExecuted?.(e.output, jobs.get(e.prompt_id));
    });
    listen("execution_success", async e => {
        const finished = jobs.get(e.prompt_id);
        if (!finished) return;
        // History is committed just after the success event. Recover the result
        // when the graph widget missed the executed notification.
        for (const delay of [100, 400, 1000]) {
            await new Promise(resolve => setTimeout(resolve, delay));
            if (!jobs.has(finished.id) || !root.isConnected) return;
            try {
                const response = await api.fetchApi("/history/" + encodeURIComponent(finished.id));
                if (!response.ok) continue;
                const record = (await response.json())[finished.id];
                const message = record?.outputs?.[String(node.id)];
                if (message && jobs.has(finished.id)) {
                    node._tsStudioExecuted(message,finished);
                    return;
                }
            } catch { /* Retry while this run still owns the stage. */ }
        }
        if (jobs.has(finished.id)) {
            finish(finished);
            if (mode === finished.mode) {
                refreshCurrentView();
                showNotice(tr("noResult"));
            } else updateQueueControls();
        }
    });
    for (const name of ["execution_error", "execution_interrupted"])
        listen(name, e => {
            const item = jobs.get(e.prompt_id);
            if (!item) return;
            finish(item);
            if (item.mode === mode) {
                refreshCurrentView();
                showNotice(e.exception_message || tr("interrupted"));
            } else updateQueueControls();
        });
    let mode = options.mode, editor, mounted, fold, result = showingRun(job) || (views[mode] ?? !!node.properties?.studioResults?.[mode]), settingsOpen = false;
    const design = options.getDesign;
    const stored = () => design().studio || {};
    const prefs = () => ({...stored(), ...stored().modeSettings?.[mode]});
    const lang = () => studioLocale(stored().locale || getUiLanguage());
    const tr = key => studioText(lang(), key);
    const helpEnabled = () => localStorage.getItem("ts.ideogram.tooltips") !== "off";
    const detachHelp = attachStudioHelp(root, lang, helpEnabled);
    const scopedKeys = new Set(["quality","enhance","imageStyle","stylePrompts","referenceMP","workingMP","aspect","customFormat","lastCustomFormat"]);
    const styleViews = {};
    const designStudioKeys = ["characterReferences","characterNumberCounter","separateCharacters","recognitionSource","exactType"];
    function historyStudio() {
        const studio = stored();
        const snapshot = {modeSettings:studio.modeSettings?.designer || {}};
        for (const key of designStudioKeys) if (key in studio) snapshot[key] = studio[key];
        return snapshot;
    }
    function restoreHistory(work) {
        const snapshot = work.studio;
        const studio = {...stored(), modeSettings:{...stored().modeSettings,designer:snapshot.modeSettings}};
        for (const key of designStudioKeys) {
            if (key in snapshot) studio[key] = snapshot[key];
            else delete studio[key];
        }
        options.onSave({...work, studio:{...studio,...proofSettings(work,{...studio,...snapshot.modeSettings})}});
        render();
        editor?.focusCanvas();
    }
    // Only rendering inputs belong here. Tool selection, zoom, language and
    // inspector state must not invalidate a result or interfere with undo.
    function resultSignature() {
        const state = prefs(), quality = qualityOf(state);
        const seed = mode === "designer" && state.fixedSeed === undefined && isSectionCover(design()) ? 42 : state.seed ?? 42;
        const inputs = [mode, quality, stepsFor(state, quality), seed, workingMP(),
            !!state.enhance, state.imageStyle, state.stylePrompts, state.referenceMP ?? "auto"];
        if (mode === "edit") inputs.push(source(),state.references,state.instruction,state.strokes,true);
        if (mode === "designer") {
            const {studio,ref,ref_hidden,ref_cleared,ref_explicit,language,...layout} = design();
            inputs.push(layout,state.characterReferences,state.exactType !== false);
        }
        const data = JSON.stringify(inputs);
        let hash = 2166136261;
        for (let i=0; i<data.length; ++i) hash = Math.imul(hash ^ data.charCodeAt(i), 16777619);
        return (hash >>> 0).toString(36);
    }
    let staleTimer;
    function checkResult() {
        clearTimeout(staleTimer);
        staleTimer = setTimeout(() => {
            if (!root.isConnected) return;
            const button = root.querySelector("[data-result-view]");
            if (!button) return;
            const signature = node.properties.studioSignatures?.[mode];
            const stale = !!node.properties.studioResults?.[mode] && !job && !!signature && signature !== resultSignature();
            button.classList.toggle("studio-stale", stale);
            if (stale) button.setAttribute("aria-description", tr("oldResult"));
            else button.removeAttribute("aria-description");
        }, 140);
    }
    function change(values, layout = design()) {
        checkResult();
        const studio = {...stored()};
        const scoped = {...studio.modeSettings?.[mode]};
        for (const [key,value] of Object.entries(values)) {
            if (scopedKeys.has(key)) scoped[key] = value;
            else studio[key] = value;
        }
        studio.modeSettings = {...studio.modeSettings, [mode]:scoped};
        options.onSave({...layout, version:2, studio});
    }
    function aspectLabel(aspect) {
        const [width,height] = aspect.split("x").map(Number);
        if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width <= 0 || height <= 0) return aspect;
        let a = width, b = height;
        while (b) [a,b] = [b,a % b];
        return (width/a)+"x"+(height/a);
    }
    function canvasAspect() {
        return design().aspect_ratio || "1x1";
    }
    function workingMP() {
        return (mode !== "designer" && prefs().workingMP) || design().megapixels || 1.048576;
    }
    function isSectionCover(work) {
        return mode === "designer" && work.blocks?.length === 1 && work.blocks[0].role === "section_artwork";
    }
    const inspectorViews = node._tsInspectorViews ??= new Map();
    let activeInspector;
    function disposeEditor() {
        if (activeInspector) {
            const { panel, state } = activeInspector;
            rememberFields(panel, state);
            state.scroll = (panel.querySelector(".studio-layer-overview") || panel).scrollTop;
            state.layerScroll = panel.querySelector(".ts-ideoe-blockpanel")?.scrollTop;
            state.strip = panel.querySelector(".studio-ref-strip")?.scrollLeft || 0;
            activeInspector = null;
        }
        panelObserver?.disconnect();
        editor?.flush();
        editor?.close();
        editor = null;
    }
    function close() {
        clearTimeout(noticeTimer);
        detachHelp();
        if (!job) views[mode] = result;
        subscriptions.abort();
        clearInterval(queueTimer);
        disposeEditor();
        unmountBrowser();
        root.remove();
        document.removeEventListener("keydown", key, true);
        delete node._tsStudioClose;
        delete node._tsStudioExecuted;
    }
    function dismissSettings() {
        settingsOpen = false;
        root.querySelector(".studio-settings")?.remove();
        header.querySelector(".studio-preferences")?.setAttribute("aria-expanded", "false");
    }
    document.addEventListener("pointerdown", e => {
        if (settingsOpen && !e.composedPath().some(el => el.matches?.(".studio-settings,.studio-preferences")))
            dismissSettings();
    }, {capture:true, signal:subscriptions.signal});
    root.addEventListener("pointerdown",e=>{
        if (!e.target.closest(".studio-size-pop,.studio-format-quick") && root.querySelector(".studio-size-pop")) {
            root.querySelector(".studio-size-pop").remove();
            updateQueueControls();
        }
    },true);
    function key(e) {
        if (e.key === "Escape" && root.querySelector(".studio-size-pop")) {
            root.querySelector(".studio-size-pop").remove();
            updateQueueControls();
            e.stopPropagation();
            return;
        }
        if (settingsOpen && e.key === "Escape") {
            e.preventDefault();
            e.stopPropagation();
            dismissSettings();
            header.querySelector(".studio-preferences")?.focus();
            return;
        }
        if (e.composedPath().some(el => el.localName?.startsWith("ts-artius"))) return;
        if (document.querySelector("ts-artius-browser-viewer")?.style.pointerEvents === "auto") return;
        if (e.target.closest?.(".ts-ideoe-inline, dialog, [role=dialog]")) return;
        if (e.key === "Escape" && root.contains(document.activeElement)) {
            e.preventDefault();
            e.stopPropagation();
            close();
        }
    }
    document.addEventListener("keydown", key, true);
    node._tsStudioClose = close;
    function handle(fn) {
        return async (...args) => { try {
            await fn(...args);
        }
        catch (e) {
            showNotice(e.message);
        } };
    }
    function choose(callback) {
        const file = document.createElement("input");
        file.type = "file";
        file.accept = "image/*";
        file.onchange = handle(async () => { if (file.files[0])
            await callback(await upload(file.files[0])); });
        file.click();
    }
    let graphAsset = options.graphRef ? { filename: options.graphRef, type: "input" } : null;
    // Older workflows could persist the Edit or cached graph image as an implicit underlay.
    const previousRef = design().ref;
    if (previousRef?.filename && !design().ref_explicit) {
        const path = ref => [ref?.type || "input", ref?.subfolder, ref?.filename].filter(Boolean).join("/");
        if (path(previousRef) === path(prefs().source) || path(previousRef) === path(graphAsset))
            options.onSave({ ...design(), ref: null, ref_cleared: true });
    }
    function source() { return mode === "edit" ? prefs().source || (!prefs().editSourceCleared && graphAsset) : design().ref; }
    function hasLayout(work=design()) {
        return !!(work.blocks?.length || work.layout_id || work.background_image || work.background || work.background_palette?.length || work.style?.preset_id);
    }
    function enterWorkspace(next, work) {
        disposeEditor();
        mode = next;
        options.setMode(next);
        options.onSave(work);
        job = forMode(next);
        frame = job?.frame || "";
        views[next] = result = false;
        render();
    }
    function activateSource(ref, fromResult=false) {
        if (job || submitting) return;
        editor?.flush();
        const current = design(), state = stored(), profile = prefs();
        if (!fromResult && mode === "designer" && !current.blocks.length && state.characterReferences?.length >= maxReferences)
            throw Error(tr("sourceLimit"));
        if (!fromResult && mode === "edit" && state.strokes?.length && !window.confirm(tr("maskReplace"))) return false;
        const shared = {...state.modeSettings?.edit, quality:qualityOf(profile),enhance:!!profile.enhance,
            workingMP:workingMP(), referenceMP:profile.referenceMP ?? "auto",imageStyle:profile.imageStyle,stylePrompts:profile.stylePrompts};
        const next = {...state,source:ref, editSourceCleared:false, strokes:[],
            references:fromResult ? [] : mode === "edit" ? state.references || []
                : current.blocks.length ? [] : (state.characterReferences || []).map(({layoutBlock,...photo})=>photo),
            instruction:fromResult ? "" : mode === "edit" ? state.instruction || "" : current.blocks.length ? "" : current.high_level_description || "",
            modeSettings:{...state.modeSettings,edit:shared}};
        delete (node.properties.studioResults || {}).edit;
        delete (node.properties.studioCaptions || {}).edit;
        enterWorkspace("edit",{...current,studio:next});
        return true;
    }
    function leaveEdit(state) {
        const next = {...state, editSourceCleared:true, strokes:[], references:[], instruction:""};
        delete next.source;
        delete next.referencesCounter;
        for (const key of ["studioResults","studioCaptions","studioSignatures"]) delete (node.properties[key] || {}).edit;
        return next;
    }
    function detachSource(confirmed=false) {
        if (job || submitting) return;
        if (confirmed !== true && prefs().strokes?.length && !window.confirm(tr("maskRemove"))) return;
        const state = leaveEdit(stored());
        enterWorkspace("designer",{...design(),studio:state});
    }
    async function useResult(ref) {
        const response = await fetch(view(ref));
        if (!response.ok) throw Error(tr("invalid"));
        const blob = await response.blob();
        const input = await upload(new File([blob],ref.filename,{type:blob.type}));
        if (root.isConnected && node.properties.studioResults?.[mode] === ref) activateSource(input,true);
    }
    async function sourceToLayout(aspect) {
        if (job || submitting || !source()) return;
        const warning = prefs().strokes?.length ? "maskToLayer" : design().blocks.length ? "sourceConfirm" : null;
        if (warning && !window.confirm(tr(warning))) return;
        const ref = source();
        const img = new Image();
        img.src = view(ref);
        await img.decode();
        if (!root.isConnected || mode !== "edit" || source()?.filename !== ref.filename) return;
        const state = stored(), profile = prefs();
        const base = {...makeDefaultDesign(),aspect_ratio:aspectLabel(img.naturalWidth+"x"+img.naturalHeight),
            megapixels:workingMP(),high_level_description:state.instruction || "",
            blocks:[{type:"obj",asset:ref,id:makeBlockId(),desc:"",rect:{x:0,y:0,w:1,h:1}}],
            studio:{...leaveEdit(state),characterReferences:state.references || [],
                modeSettings:{...state.modeSettings,designer:{...state.modeSettings?.designer,
                quality:qualityOf(profile),enhance:!!profile.enhance,referenceMP:profile.referenceMP,imageStyle:profile.imageStyle,stylePrompts:profile.stylePrompts}}}};
        delete (node.properties.studioResults || {}).designer;
        inspectorViews.delete("designer");
        enterWorkspace("designer",base);
        if (typeof aspect === "string" && aspect !== base.aspect_ratio) {
            editor.resizeLayout(aspect);
            editor.flush();
            editor.checkpoint();
        }
    }
    function unmountBrowser() {
        fold?.remove();
        fold = null;
        mounted?.unmount();
        mounted = null;
    }
    function toggleArtius() {
        if (mounted) {
            unmountBrowser();
            assets.replaceChildren();
        }
        else {
            if (!window.tsArtiusBrowser?.mountPanel) {
                showNotice(tr("missing"));
                return;
            }
            const host = element(assets, "div", null, "studio-mount");
            mounted = window.tsArtiusBrowser.mountPanel(host);
            const title = host.firstElementChild?.shadowRoot?.querySelector(".ts-title");
            fold = button(title || assets, "", toggleArtius);
            fold.classList.add("studio-fold");
            fold.title = fold.ariaLabel = tr("collapseBrowser");
            fold.style.cssText = "display:grid;place-items:center;flex:none;width:26px;height:26px;min-width:0;min-height:0;padding:0;border-radius:5px;cursor:pointer;color:inherit";
            fold.innerHTML = '<svg aria-hidden="true" width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"><path d="m4 4 8 8m0-8-8 8"/></svg>';
        }
        assets.hidden = !mounted;
        syncBrowserToggle();
    }
    function validateGeneration() {
        const edit = mode === "edit";
        const key = edit ? "references" : "characterReferences";
        const settings = prefs();
        checkCapacity(key, 0);
        const prompt = (edit ? settings.instruction : design().high_level_description)?.trim() || "";
        if (edit) {
            if (!source()) throw Error(tr("need"));
            if (!prompt && !settings.imageStyle?.length) throw Error(tr("needEdit"));
            const strokes = settings.strokes || [];
            if (strokes.at(-1)?.tool === "erase" && (!strokes.some(s => s.tool !== "erase") ||
                workspace.querySelector("canvas[data-edit-source]")?.hasMaskInk?.() === false))
                throw Error(tr("emptyMask"));
        } else if (!prompt && !hasLayout()) throw Error(tr("needPrompt"));
        for (const [,role,num] of prompt.matchAll(/@(Reference|Референс|Character|Персонаж|Product|Предмет) (\d+)\b/giu)) {
            if (!characterGroups(key).some(g => Number(g.number) === Number(num)))
                throw Error(tr("missingTag"));
        }
    }
    function run(recognition = false, readSource = false, recognitionAsset = null) {
        if (job || submitting) return;
        return handle(async () => {
            submitting = true;
            let pendingSeed;
            try {
            editor?.flush();
            if (!recognition && !readSource) {
                validateGeneration();
            }
            const runMode = mode, prompt = options.getPrompt(), hasSource = !!source();
            views[mode] = result;
            const generation = !recognition && !readSource;
            const locked = prefs().fixedSeed ?? (runMode === "designer" && isSectionCover(design()));
            if (generation && !locked) {
                const seed = crypto.getRandomValues(new Uint32Array(1))[0];
                pendingSeed = {seed, previous:stored().seed};
                change({seed});
            }
            const work = structuredClone(design());
            const settings = prefs();
            const seed = locked && settings.fixedSeed === undefined ? 42 : settings.seed ?? 42;
            const quality = qualityOf(settings);
            // Keep the serialized key order stable even if the workflow had no
            // lock flag. ComfyUI compares design_json as a string for caching.
            const {fixedSeed, ...jobSettings} = settings;
            work.studio = { ...jobSettings, seed, fixedSeed:generation ? true : fixedSeed };
            for (const profile of Object.keys(profilesConfig))
                work.studio[profile + "Steps"] = stepsFor(settings, profile);
            // Keep the selected profile scoped to its tab, including PNG replays.
            for (const key of ["preview","quality","imageStyle","stylePrompts"]) {
                if (stored()[key] === undefined) delete work.studio[key];
                else work.studio[key] = stored()[key];
            }
            work.studio.modeSettings = {...settings.modeSettings,
                [runMode]:{...settings.modeSettings?.[runMode], quality}};
            if (mode === "edit") work.studio.workingMP = workingMP();
            if (generation && runMode === "designer") {
                Object.assign(work.studio, proofSettings(work, settings));
            }
            if (generation) work.studio.resultSignature = resultSignature();
            const { output, workflow } = await app.graphToPrompt();
            const id = String(node.id), target = output[id];
            if (!target)
                throw Error(tr("connect"));
            if (recognition && (!target.inputs.canvas_clip || (!recognitionAsset && !hasSource && !work.studio.recognitionSource && !target.inputs.image)))
                throw Error(tr("need"));
            // Trim only the execution graph. Keep both branches in the PNG workflow.
            if (recognition || readSource || quality !== "fast") delete target.inputs.fast_model;
            if (runMode === "designer" && (hasLayout(work) || !settings.enhance)) delete target.inputs.magic_clip;
            if (!recognition && !readSource) {
                const fast = quality === "fast";
                if (fast) delete target.inputs.model;
                if (!target.inputs[fast ? "fast_model" : "model"] || !target.inputs.canvas_clip || !target.inputs.vae)
                    throw Error(tr(fast ? "connectFast" : "connect"));
            }
            if (recognition) {
                work.ref = recognitionAsset || work.ref || work.studio.recognitionSource;
                work.studio.action = "recognize";
                work.studio.ticket = crypto.randomUUID();
                for (const port of ["model", "magic_clip", "vae"])
                    delete target.inputs[port];
            }
            if (readSource) {
                if (!target.inputs.image)
                    throw Error(tr("need"));
                work.studio.action = "source";
                for (const port of ["model", "canvas_clip", "magic_clip", "vae"])
                    delete target.inputs[port];
            }
            target.inputs.design_json = JSON.stringify(work);
            target.inputs.mode = runMode;
            target.inputs.auto_prompt = prompt;
            const workflowNode = workflow.nodes.find(n => String(n.id) === id);
            if (workflowNode) Object.assign(workflowNode.properties, {
                design_json: target.inputs.design_json, mode: runMode, auto_prompt: prompt
            });
            const graph = {};
            function collect(key) {
                if (graph[key] || !output[key])
                    return;
                graph[key] = output[key];
                for (const v of Object.values(output[key].inputs))
                    if (Array.isArray(v))
                        collect(v[0]);
            }
            collect(id);
            const response = await api.queuePrompt(0, { output: graph, workflow });
            pendingSeed = null;
            options.trackRun?.(response.prompt_id);
            const item = {id:response.prompt_id, mode:runMode, readSource, ticket:work.studio.ticket, recognitionRef:work.ref,
                templateRevision:work.templateRevision,
                generation:!recognition && !readSource, steps:stepsFor(settings, quality)};
            jobs.set(item.id,item);
            if (!root.isConnected) return;
            job = forMode(mode);
            if (showingRun(item) && mode === runMode) result = true;
            submitting = false;
            refreshCurrentView();
            syncQueue();
            } finally {
                submitting = false;
                if (pendingSeed && stored().seed === pendingSeed.seed && !stored().fixedSeed)
                    change({seed:pendingSeed.previous});
            }
        })();
    }
    let syncing = false;
    async function syncQueue() {
        if (syncing || !jobs.size || !root.isConnected) return;
        syncing = true;
        const snapshot = [...jobs.values()];
        try {
            const response = await api.fetchApi("/queue");
            if (!response.ok) return;
            const queue = await response.json();
            for (const item of snapshot) {
                if (!root.isConnected || !jobs.has(item.id)) continue;
                const running = queue.queue_running.some(row => row[1] === item.id);
                const index = queue.queue_pending.findIndex(row => row[1] === item.id);
                if (running || index >= 0) {
                    item.started = running;
                    item.position = index + 1;
                    item.missing = 0;
                    continue;
                }
                const history = await api.fetchApi("/history/" + encodeURIComponent(item.id));
                if (!history.ok || !root.isConnected || !jobs.has(item.id)) continue;
                const record = (await history.json())[item.id];
                const output = record?.outputs?.[String(node.id)];
                if (output) node._tsStudioExecuted?.(output,item);
                else if (record || (item.missing = (item.missing || 0) + 1) >= 3) {
                    finish(item);
                    if (mode === item.mode) refreshCurrentView();
                }
            }
            if (root.isConnected) updateQueueControls();
        } catch { /* Reconcile after the next successful server response. */ }
        finally { syncing = false; }
    }
    const queueTimer = setInterval(syncQueue, 1200);
    async function stop(item) {
        if (item.stopping || !jobs.has(item.id)) return;
        item.stopping = true;
        updateQueueControls();
        try {
            // Delete first: if Comfy dequeues between calls, the targeted interrupt handles it.
            for (const [path,body] of [["/queue",{delete:[item.id]}],["/interrupt",{prompt_id:item.id}]]) {
                const response = await api.fetchApi(path,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(body)});
                if (!response.ok) throw Error(await response.text());
            }
            await syncQueue();
        } catch (error) {
            item.stopping = false;
            updateQueueControls();
            throw error;
        }
    }
    function updateQueueControls() {
        const action = header.querySelector(".studio-run");
        if (action) {
            action.textContent = job ? tr(job.stopping ? "stopping" : job.started ? "stop" : "cancelQueued") : "▶ " + tr("run");
            action.disabled = job ? !!job.stopping : submitting || !!root.querySelector(".studio-ratio-fields [aria-invalid=true]");
        }
        displayProgress();
    }
    node._tsStudioExecuted = (msg,item) => {
        if (!msg || !item || !jobs.has(item.id) || !root.isConnected) return;
        if (obsoleteLayout(item)) {
            finish(item);
            updateQueueControls();
            return;
        }
        if (msg.graph_ref?.[0]) {
            graphAsset = { filename: msg.graph_ref[0], type: "input" };
            if (item.readSource) {
                finish(item);
                updateQueueControls();
                handle(activateSource)(graphAsset);
                return;
            }
        }
        if (msg.recognized && msg.ticket?.[0] === item.ticket) {
            let caption, replacement;
            try {
                caption = JSON.parse(msg.recognized[0]);
                replacement = captionToDesign(caption, {language:design().language, megapixels:design().megapixels});
            } catch {
                // A failed recognition must leave the current layout editable.
            }
            if (replacement?.blocks.length) {
                disposeEditor();
                const ref = item.recognitionRef || graphAsset;
                const [w,h] = String(caption.aspect_ratio || "").split(":").map(Number);
                if (Number.isSafeInteger(w) && Number.isSafeInteger(h) && w > 0 && h > 0) {
                    replacement.aspect_ratio = aspectLabel(w+"x"+h);
                } else replacement.aspect_ratio = design().aspect_ratio;
                for (const block of replacement.blocks) {
                    block.recognized = true;
                    block.trace = {filename:ref?.filename, rect:{...block.rect}, content:block.text || block.desc};
                }
                const state = {...leaveEdit(stored()),characterReferences:[]};
                options.onSave({...replacement, ref, ref_explicit:true, studio:state});
                mode = "designer";
                options.setMode(mode);
                inspectorViews.delete(mode);
                views.designer = false;
                delete (node.properties.studioResults || {}).designer;
                delete (node.properties.studioCaptions || {}).designer;
                if (mode === "designer") result = false;
            } else showNotice(tr("noLayout"));
        }
        else if (msg.images?.[0]) {
            const key = msg.mode?.[0] || item.mode;
            node.properties.studioSignatures = {...node.properties.studioSignatures, [key]:msg.result_signature?.[0]};
            checkResult();
            node.properties.studioResults = {...node.properties.studioResults, [key]:msg.images[0]};
            node.properties.studioCaptions = {...node.properties.studioCaptions, [key]:msg.caption?.[0]};
            if (key === mode) result = true;
        }
        views[item.mode] = !!msg.images?.[0];
        finish(item);
        if (item.mode === mode && !item.generation) result = false;
        if (msg.recognized || msg.images?.[0] && item.mode === mode && mode === "edit") render();
        else if (item.mode === mode) refreshCurrentView();
        else updateQueueControls();
    };
    function switcher(parent, name, checked, update, help) {
        const row = element(parent, "label", null, "studio-switch");
        if (help) row.dataset.help = help;
        element(row, "span", name, "studio-check-label");
        const input = element(row, "input");
        input.type = "checkbox";
        input.setAttribute("role", "switch");
        input.checked = checked;
        input.onchange = () => update(input.checked);
        return row;
    }
    function seedControl(group) {
        group.replaceChildren();
        const legacyCover = mode === "designer" && prefs().fixedSeed === undefined && isSectionCover(design());
        group.dataset.legacyCover = String(legacyCover);
        const initial = legacyCover ? 42 : prefs().seed;
        let fixed = prefs().fixedSeed ?? legacyCover;
        const field = element(group, "input");
        field.type = "text";
        field.inputMode = "numeric";
        field.ariaLabel = tr("seedValue");
        field.dataset.help = "seedValue";
        field.value = initial ?? 42;
        const lock = button(group, "", () => {
            fixed = !fixed;
            // The header can outlive a random run. Read its accepted seed
            // instead of the hidden field's value from the previous render.
            if (fixed) field.value = prefs().seed ?? 42;
            change({fixedSeed:fixed, seed:Number(field.value)});
            updateLock();
        });
        lock.classList.add("studio-seed-lock");
        lock.dataset.help = "fixedSeed";
        lock.ariaLabel = tr("fixedSeed");
        lock.innerHTML = '<svg aria-hidden="true" width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="5" y="11" width="14" height="10" rx="2"/><path class="studio-lock-closed" d="M8 11V7a4 4 0 0 1 8 0v4"/><path class="studio-lock-open" d="M8 11V7a4 4 0 0 1 7.5-2"/><path d="M12 15v2"/></svg>';
        function updateLock() {
            lock.setAttribute("aria-pressed", String(fixed));
            field.hidden = !fixed;
        }
        updateLock();
        field.onchange = () => {
            const seed = Number(field.value);
            if (!/^\d+$/.test(field.value) || !Number.isSafeInteger(seed)) {
                field.value = prefs().seed ?? initial ?? 42;
                return;
            }
            change({fixedSeed:true, seed});
        };
    }
    function settings() {
        const box = element(header, "div", null, "studio-settings");
        element(box, "strong", tr("samplingSteps"));
        for (const [profile, {label, min, max}] of Object.entries(profilesConfig)) {
            const key = profile + "Steps";
            const row = element(box, "label", null, "studio-step-row");
            row.dataset.help = key;
            element(row, "span", label);
            const slider = element(row, "input");
            const count = element(row, "output");
            Object.assign(slider, {type:"range", min, max, step:1, name:key,
                ariaLabel:label + " · " + tr("samplingSteps"), value:stepsFor(stored(), profile)});
            syncSlider(slider);
            count.value = slider.value;
            slider.oninput = () => {
                syncSlider(slider);
                count.value = slider.value;
                change({[key]:slider.valueAsNumber});
            };
        }
        const refsLabel = element(box, "label", tr("refSize"));
        const refs = element(refsLabel, "select");
        refs.dataset.help = "refs";
        refs.style.display = "block";
        refs.style.width = "100%";
        element(refs, "option", tr("autoSize")).value = "auto";
        for (const n of referenceLevels)
            element(refs, "option", n.toLocaleString(lang()) + " " + tr("mpUnit")).value = n;
        refs.value = prefs().referenceMP ?? "auto";
        refs.onchange = () => change({referenceMP:refs.value === "auto" ? "auto" : Number(refs.value)});
        if (mode === "designer")
            switcher(box, tr("exactType"), prefs().exactType !== false,
                exactType => change({exactType}), "exactType");
        element(box, "strong", tr("color"));
        const row = element(box, "div", null, "studio-row");
        for (const color of ["#ea766d", "#ed964b", "#e1bb4f", "#59b67e", "#56b8bf", "#608dd4", "#9a8cc7"]) {
            const b = button(row, "", () => {
                custom.value = color;
                custom.oninput();
            });
            b.classList.add("studio-accent-swatch");
            b.style.background = color;
            b.title = color;
            b.setAttribute("aria-label", color);
        }
        const custom = element(box, "input");
        custom.type = "color";
        custom.dataset.help = "color";
        custom.value = prefs().accent || "#9a8cc7";
        custom.oninput = () => { change({ accent: custom.value }); applyAccent(root, custom.value); };
        element(box, "label", tr("language"));
        const select = element(box, "select");
        select.ariaLabel = tr("language");
        for (const [v, t] of [["", tr("follow")], ["ru", "Русский"], ["en", "English"]])
            element(select, "option", t).value = v;
        select.value = stored().locale || "";
        select.onchange = () => { change({ locale: select.value }); render(); };
        switcher(box, tr("tooltips"), helpEnabled(), value => {
            localStorage.setItem("ts.ideogram.tooltips", value ? "on" : "off");
        }, "tips");
    }
    const outputLevels = [1,2,3,4], referenceLevels = [.5,1,2,4,16];
    const mpUnit = 1024**2 / 1e6;
    function refreshQuality() {
        const levels = outputLevels, value = workingMP()/mpUnit;
        const field = header.querySelector('[data-quality="output"]');
        if (!field) return;
        const index = levels.reduce((best,n,i) => Math.abs(n-value)<Math.abs(levels[best]-value) ? i : best,0);
        const input = field.querySelector("input");
        input.value = index;
        syncSlider(input);
        const displayed = Math.abs(levels[index] - value) < 0.05 ? levels[index] : Math.round(value*100)/100;
        const txt = displayed.toLocaleString(lang()) + " " + tr("mpUnit");
        field.querySelector("output").textContent = txt;
        input.setAttribute("aria-valuetext", txt);
        const dims = dimsFromAspectMp(canvasAspect(), workingMP());
        const ratio = workspace.querySelector(".studio-format-quick");
        if (ratio && mode === "designer") ratio.textContent = aspectLabel(canvasAspect()).replace("x",":");
        field.title = mode === "edit" ? tr("editResolution") : dims.w + " × " + dims.h;
    }
    function qualitySliders() {
        const box = element(header,"div",null,"studio-quality");
        const levels = outputLevels, title = "workingSize";
        const label = element(box,"label");
        label.dataset.quality = "output";
        label.dataset.help = title;
        element(label,"span",tr(title));
        const input = element(label,"input");
        input.type = "range"; input.min = 0; input.max = levels.length-1; input.step = 1;
        element(label,"output");
        input.ariaLabel = tr(title);
        input.oninput = () => {
            const value = levels[Number(input.value)];
            if (mode !== "designer") change({workingMP:value*mpUnit});
            else if (editor) editor.setMegapixels(value*mpUnit);
            else options.onSave({...design(),megapixels:value*mpUnit});
            refreshQuality();
        };
        input.onchange = () => editor?.checkpoint();
        refreshQuality();
    }
    function resetMode() {
        if (job || submitting || !window.confirm(tr(mode === "edit" ? "resetEditConfirm" : "resetConfirm"))) return;
        disposeEditor();
        const current = design(), studio = {...stored()}, modes = {...studio.modeSettings};
        for (const key of ["prompt","edit"]) {
            modes[key] = {aspect:current.aspect_ratio,workingMP:current.megapixels || 1.048576,...modes[key]};
        }
        modes[mode] = {quality:"standard",enhance:false,referenceMP:"auto",workingMP:1.048576,aspect:"1x1",customFormat:null,lastCustomFormat:null};
        studio.modeSettings = modes;
        if (mode === "edit") {
            options.onSave({...current,studio});
            detachSource(true);
            return;
        } else {
            inspectorViews.delete("designer");
            for (const key of ["visualGuide","exactType","proofObjects","proofBackground","proofBackdrop"]) delete studio[key];
            delete studio.recognitionSource;
            delete studio.characterReferences;
            delete studio.characterNumberCounter;
            delete studio.separateCharacters;
        }
        delete studio.imageStyle;
        delete studio.stylePrompts;
        const clean = {...makeDefaultDesign(),ref_cleared:true,aspect_ratio:"1x1",megapixels:1.048576};
        options.onSave({...clean,studio});
        delete (node.properties.studioResults || {})[mode];
        delete (node.properties.studioCaptions || {})[mode];
        result = false;
        render();
    }
    function setPhotoBackground(ref) {
        if (prefs().characterReferences?.length >= maxReferences) throw Error(tr("imageSlotLimit"));
        editor?.placeBackground(ref);
    }
    const addImage = async ref => {
        const target = editor;
        if (!target || mode !== "designer") return;
        const image = new Image();
        image.src = view(ref);
        await image.decode();
        if (editor !== target || !root.isConnected) return;
        if (prefs().characterReferences?.length >= maxReferences && design().layout_id !== "ad_mockup")
            throw Error(tr("imageSlotLimit"));
        placeObjects([ref],[image.naturalWidth/image.naturalHeight]);
    };
    function refreshCurrentView() {
        render();
    }
    function render() {
        root.querySelector(".studio-size-pop")?.remove();
        const oldEditCanvas = workspace.querySelector("canvas[data-edit-source]");
        paintEditFrame = null;
        refreshEditView = null;
        disposeEditor();
        root.querySelector(".studio-settings")?.remove();
        header.replaceChildren(meter);
        workspace.replaceChildren();
        root.lang = lang();
        applyAccent(root, prefs().accent);
        const brand = element(header, "strong", null, "studio-brand");
        element(brand, "span", "TS");
        brand.append(" Ideogram Designer");
        const tools = element(header, "div", null, "studio-tools");
        qualitySliders();
        const actions = element(header, "div", null, "studio-header-actions");
        const generationOptions = element(actions, "div", null, "studio-generation-options");
        seedControl(element(generationOptions, "div", null, "studio-seed"));
        const profiles = element(generationOptions, "div", null, "studio-profiles");
        profiles.setAttribute("role", "group");
        profiles.ariaLabel = tr("quality");
        function syncProfile() {
            const selected = qualityOf(prefs());
            for (const option of profiles.children)
                option.setAttribute("aria-pressed", String(option.dataset.quality === selected));
        }
        for (const [quality, {label}] of Object.entries(profilesConfig)) {
            const option = button(profiles, label, () => {
                if (quality === qualityOf(prefs())) return;
                change({quality});
                syncProfile();
                editor?.checkpoint();
            });
            option.dataset.quality = quality;
            option.dataset.help = quality;
        }
        syncProfile();
        const runButton = button(actions, "▶ " + tr("run"), handle(() => job ? stop(job) : run()), true);
        runButton.classList.add("studio-run");
        runButton.disabled = submitting;
        const preferences = button(actions, "⚙", () => {
            if (settingsOpen) return dismissSettings();
            settingsOpen = true;
            settings();
            preferences.setAttribute("aria-expanded", "true");
        });
        preferences.classList.add("studio-preferences");
        preferences.setAttribute("aria-expanded", String(settingsOpen));
        preferences.title = preferences.ariaLabel = tr("settings");
        const closeButton = button(actions, "", close);
        closeButton.classList.add("studio-close");
        closeButton.title = closeButton.ariaLabel = tr("close");
        if (settingsOpen)
            settings();
        syncBrowserToggle();
        const saved = node.properties?.studioResults?.[mode];
        let sourceButton, resultButton;
        function selectView(showResult) {
            if (result === showResult) return;
            result = showResult;
            refreshCurrentView();
        }
        const viewsBar = element(tools, "div", null, "studio-design-views");
        sourceButton = button(viewsBar, tr(mode === "edit" ? "source" : "layout"), () => selectView(false), !result);
        sourceButton.dataset.help = mode === "edit" ? "originalView" : "layout";
        resultButton = button(viewsBar, tr("result"), () => selectView(true), result);
        resultButton.disabled = !saved;
        resultButton.dataset.resultView = "";
        const actionsBar = document.createDocumentFragment();
        if (saved) {
            const edit = button(viewsBar, "", handle(() => useResult(saved)));
            edit.dataset.action = "use-result";
            edit.dataset.help = "useResult";
            edit.title = edit.ariaLabel = tr("useResult");
            edit.innerHTML = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M13 5H5a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-8M17 3a2.8 2.8 0 0 1 4 4L12 16l-5 1 1-5z"/></svg>';
            edit.disabled = !!job || !result;
        }
        if (mode === "edit") {
            const back = button(actionsBar,tr("detachSource"),detachSource);
            back.disabled = !!job;
            back.dataset.action = "detach";
            const layers = button(actionsBar,tr("sourceLayers"),handle(() => sourceToLayout()));
            layers.disabled = !!job;
            layers.dataset.help = "sourceLayers";
            const recognize = button(actionsBar,tr("recognize"),()=>run(true,false,source()));
            recognize.disabled = !!job;
        }
        checkResult();
        if (node.inputs?.some(i => i.name === "image" && i.link != null))
            button(actionsBar, tr("fromGraph"), () => run(false, true));
        let underlay;
        if (mode === "designer" && design().ref?.filename) {
            underlay = switcher(actionsBar, tr("underlay"), !design().ref_hidden, visible => {
                disposeEditor();
                options.onSave({...design(), ref_hidden:!visible});
                render();
            });
        }
        if (underlay) underlay.dataset.underlay = "";
        const content = element(workspace, "div", null, "studio-content");
        const viewKey = mode;
        if (!inspectorViews.has(viewKey)) inspectorViews.set(viewKey, {heights:new Map(), expanded:new Set()});
        const state = inspectorViews.get(viewKey);
        if (mode === "designer") {
            editor = openIdeogramEditor(node, { design: design(), presets: options.presets, magicControl, inspectorState:state,
                pasteImage: handle(async file => {
                    const ref = await upload(file);
                    if (content.isConnected) await addImage(ref);
                }), historyStudio, restoreHistory,
                onTemplateSelected: () => {
                    delete (node.properties.studioResults || {}).designer;
                    delete (node.properties.studioCaptions || {}).designer;
                    views.designer = false;
                    frame = "";
                    resultButton.disabled = true;
                    underlay?.remove();
                },
                showLayout: () => {
                    if (!result) return;
                    result = views.designer = false;
                    content.querySelector(".studio-stage")?.remove();
                    content.querySelector(".ts-ideoe-stagewrap").hidden = false;
                    sourceButton.classList.add("active");
                    resultButton.classList.remove("active");
                    viewsBar.querySelector('[data-action="use-result"]')?.remove();
                },
                characterReferences: (side, field) => referenceField(side, field, "characterReferences"),
                editSource:()=>choose(activateSource), uploadObject:()=>choose(addImage),
                uploadBackground:()=>choose(setPhotoBackground),
                objectReference, characterPreview: (id, role) => selectedReference(characterGroups(), id, role)?.photos[0]?.ref,
                promptLabel: tr("text"), portraitCount: (prefs().characterReferences || []).length,
                characterNumbers: characterGroups().map(group => group.number),
                applyPresetSettings: (preset, load) => {
                    const state = preset.studio;
                    const profile = state.modeSettings?.designer || {};
                    const values = {};
                    for (const key of scopedKeys) values[key] = profile[key];
                    for (const key of designStudioKeys) values[key] = state[key];
                    change(values);
                    load();
                    render();
                },
                onCoverSelected: () => {
                    change({quality:"standard", enhance:false});
                    syncProfile();
                    for (const input of root.querySelectorAll(".studio-magic input")) input.checked = false;
                },
                host: content, language: lang(), onSave: d => {
                    const changed = (design().layout_id === "ad_mockup") !== (d.layout_id === "ad_mockup")
                        || hasImageLayers(design()) !== hasImageLayers(d);
                    options.onSave({ ...d, studio: {...stored(), ...proofSettings(d,prefs())} });
                    checkResult();
                    if (changed) refreshReferences("characterReferences");
                    refreshQuality();
                    const seedGroup = header.querySelector(".studio-seed");
                    if (seedGroup && seedGroup.dataset.legacyCover !== String(prefs().fixedSeed === undefined && isSectionCover(d)))
                        seedControl(seedGroup);
                } });
            const inspectorTabs = content.querySelector(".studio-design-tabs");
            const toolbar = element(inspectorTabs, "div", null, "studio-layout-actions");
            const templates = inspectorTabs.querySelector('[data-key="templates"]');
            toolbar.append(templates);
            const recognizeButton = button(toolbar, tr("recognize"), () => {
                if (source() || prefs().recognitionSource || node.inputs?.some(i => i.name === "image" && i.link != null)) run(true);
                else choose(ref => run(true, false, ref));
            });
            recognizeButton.dataset.dropAction = "recognize";
            recognizeButton.title = tr("dropRecognize");
            recognizeButton.dataset.short = tr("scanLayout");
            for (const [control, path] of [
                [templates, "M3 3h7v10H3zM14 3h7v6h-7zM3 17h7v4H3zM14 13h7v8h-7z"],
                [recognizeButton, "M3 8V3h5m8 0h5v5M3 16v5h5m8 0h5v-5M7 8h10v8H7zM7 12h10M11 8v8"],
            ]) {
                const label = control.textContent;
                control.ariaLabel = label;
                control.innerHTML = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round" stroke-linecap="round" aria-hidden="true"><path d="' + path + '"/></svg>';
                element(control, "span", label);
            }
            inspectorFormat(toolbar);
            inspectorTabs.append(actionsBar);
            if (result) {
                const canvas = content.querySelector(".ts-ideoe-stagewrap");
                canvas.hidden = true;
                const stage = element(canvas.parentElement, "div", null, "studio-stage");
                canvas.after(stage);
                const live = showingRun(job) && job.mode === mode;
                if (saved || live) {
                    const img = element(stage, "img", null, live ? "studio-live" : "");
                    if (live && !saved) {
                        // Leave the layout visible until the first decoded preview.
                        canvas.hidden = false;
                        stage.style.display = "none";
                        img.onload = () => {
                            if (!stage.isConnected) return;
                            canvas.hidden = true;
                            stage.style.removeProperty("display");
                            img.onload = null;
                        };
                    }
                    if (live && frame) img.src = frame;
                    else if (saved) img.src = view(saved);
                }
            }
        }
        else {
            const stage = element(content, "div", null, "studio-stage");
            const side = element(content, "aside", null, "studio-inspector");
            const editTabs = element(side, "nav", null, "studio-design-tabs");
            editTabs.append(actionsBar);
            const {slider, setMasked} = editControls(side);
            inspectorFormat(editTabs);
            refreshEditView = (previousCanvas = stage.querySelector("canvas[data-edit-source]")) => {
                const output = node.properties.studioResults?.edit;
                sourceButton.classList.toggle("active", !result);
                resultButton.classList.toggle("active", result);
                resultButton.disabled = !output && !job?.generation;
                stage.replaceChildren();
                paintEditFrame = renderEditCanvas(stage, {
                    ref:source(), saved:output, oldCanvas:previousCanvas, slider,
                    showResult:result, sampling:result && !!job?.generation, initialFrame:frame,
                    tr, view, prefs, accent:() => root.style.getPropertyValue("--ts-accent"),
                    acceptsImageDrop:data => data.types.includes("Files") || data.types.includes(mime),
                    chooseSource:() => choose(activateSource),
                    setMasked,
                    onStroke:(stroke, hasInk) => {
                        const previous = prefs().strokes || [];
                        if (hasInk) change({strokes:[...previous, stroke]});
                        else if (previous.length) change({strokes:[]});
                    },
                });
                updateQueueControls();
            };
            refreshEditView(oldEditCanvas);
        }
        const panel = content.querySelector(".ts-ideoe-layers, .studio-inspector");
        attachPanelDivider(panel);
        activeInspector = {panel, state};
        panel.addEventListener("focusout", e => rememberFields(panel, state, e.target), true);
        panel.addEventListener("focusin", () => rememberFields(panel, state));
        restoreFields(panel, state, true);
        (panel.querySelector(".studio-layer-overview") || panel).scrollTop = state.scroll || 0;
        const layerOptions = panel.querySelector(".ts-ideoe-blockpanel");
        if (layerOptions) layerOptions.scrollTop = state.layerScroll || 0;
        const strip = panel.querySelector(".studio-ref-strip");
        if (strip) strip.scrollLeft = state.strip || 0;
        updateQueueControls();
    }
    function magicControl(parent) {
        switcher(parent, "Prompt Enhance", !!prefs().enhance, v => {
            change({enhance:v});
            for (const input of root.querySelectorAll(".studio-magic input")) input.checked = v;
        }, "magic");
        parent.lastElementChild.classList.add("studio-magic");
    }
    function stylePicker(parent) {
        styleControl(parent, {
            root, items:options.presets.imageStyles, state:styleViews[mode] ??= {}, lang:lang(),
            legacyItems:options.presets.legacyImageStyles,
            selected:() => prefs().imageStyle,
            promptHost:parent.closest(".ts-ideoe-layers, .studio-inspector").querySelector(".studio-layer-idea, .studio-edit-prompt"),
            overrides:() => prefs().stylePrompts || {},
            edit:stylePrompts => change({stylePrompts}),
            update:(imageStyle,stylePrompts) => {
                change({imageStyle,stylePrompts});
                editor?.checkpoint();
            },
        });
    }
    const firstReference = key => key === "references" ? 2 : 1;
    function characterGroups(key = "characterReferences") {
        const characterReferences = prefs()[key] || [];
        const separateCharacters = key !== "characterReferences" || prefs().separateCharacters;
        const groups = new Map();
        for (const [index, ref] of characterReferences.entries()) {
            const id = ref.characterId || ("legacy-" + (separateCharacters ? index : 0));
            if (!groups.has(id)) groups.set(id, {id, photos:[], number:ref.characterNumber || groups.size + 1});
            const group = groups.get(id);
            if (!group.layoutBlock && design().blocks.some(block => block.type === "obj" && !block.asset && block.id === ref.layoutBlock)) {
                group.layoutBlock = ref.layoutBlock;
            }
            group.photos.push({ref, index});
        }
        // Removing the first angle must not reorder the remaining reference cards.
        // Keep original photo indices for crop, removal and prompt image numbers.
        return [...groups.values()].sort((a,b) => a.number - b.number);
    }
    function characterPhotos(groups) {
        const photos = [];
        for (const group of groups) {
            for (const {ref, index} of group.photos) photos[index] = {...ref, characterId:group.id, characterNumber:group.number, layoutBlock:group.layoutBlock};
        }
        return photos.filter(Boolean);
    }
    function saveCharacterPhotos(list, numberCounter = Math.max(prefs().characterNumberCounter || 0, ...characterGroups().map(group => group.number)), beforeSave) {
        editor?.checkpoint();
        beforeSave?.();
        change({characterReferences:list, characterNumberCounter:numberCounter});
        editor?.checkpoint();
    }
    function addCharacterPhotos(photos, groupId, together, role="character") {
        const groups = characterGroups();
        if (groupId && !groups.some(group => group.id === groupId)) return;
        let nextNumber = Math.max(prefs().characterNumberCounter || 0, ...groups.map(group => group.number));
        const existing = groups.find(group => group.id === groupId);
        const shared = existing || (together ? {id:makeBlockId(), number:++nextNumber} : null);
        const added = photos.map(photo => ({...photo, referenceRole:existing?.photos[0]?.ref.referenceRole || role, characterId:shared?.id || makeBlockId(), characterNumber:shared?.number || ++nextNumber}));
        saveCharacterPhotos([...characterPhotos(groups), ...added], nextNumber);
    }
    function appendReferences(key, photos, groupId, together, role) {
        if (key === "characterReferences" && design().layout_id === "ad_mockup")
            return addCharacterPhotos(photos, undefined, false);
        if (key === "characterReferences") return addCharacterPhotos(photos, groupId, together, role);
        const current = prefs()[key] || [];
        if (!groupId) {
            if (!role) return change({[key]: [...current,...photos]});
            let n = Math.max(prefs()[key+"Counter"] || 0,...current.map(x=>x.characterNumber || 0));
            const id = makeBlockId(), number = ++n;
            const added = photos.map((photo,i)=>({...photo,referenceRole:role,
                characterId:together || !i ? id : makeBlockId(),characterNumber:together || !i ? number : ++n}));
            return change({[key]:[...current,...added],[key+"Counter"]:n});
        }
        const groups = characterGroups(key);
        const group = groups.find(item => item.id === groupId);
        if (!group) return;
        const first = group.photos[0];
        const id = first.ref.characterId || makeBlockId();
        const counter = key + "Counter";
        const number = first.ref.characterNumber || Math.max(prefs()[counter] || 0,
            ...current.map(ref => ref.characterNumber || 0)) + 1;
        const bind = ref => ({...ref, characterId:id, characterNumber:number,referenceRole:first.ref.referenceRole || "product"});
        const list = current.slice();
        list[first.index] = bind(first.ref);
        if (!first.ref.characterId) {
            const slot = firstReference(key) + first.index;
            rewriteReferences(key, (token, image) => Number(image) === slot ? "@" + tr(bind(first.ref).referenceRole + "Slot") + " " + number : token);
        }
        change({[key]: [...list, ...photos.map(bind)], [counter]: Math.max(prefs()[counter] || 0, number)});
    }
    function rewriteReferences(key, replace, idea) {
        const edit = key === "references";
        const prompt = idea ? idea.value : edit ? prefs().instruction || "" : options.getPrompt();
        const updated = prompt.replace(/\bimage ([1-5])\b|@(?:Reference|Референс|Character|Персонаж|Product|Предмет) (\d+)\b/giu, replace);
        if (prompt === updated) return;
        if (idea) {
            idea.value = updated;
            idea.oninput();
            editor?.flush();
        } else if (edit) change({instruction:updated});
        else options.setPrompt(updated);
    }
    function groupName(group) {
        return tr("autoSlot") + " " + group.number;
    }
    function selectedReference(groups, id, role) {
        return groups.find(group => group.layoutBlock === id) || (role === "mockup_art" ? groups[0] : undefined);
    }
    const photoKey = "characterReferences";
    function bindPhotos(id, photos, role="auto") {
        const groups = characterGroups();
        const group = groups.find(g=>g.layoutBlock === id);
        const characterId = group?.id || makeBlockId();
        const counter = Math.max(prefs().characterNumberCounter || 0,...groups.map(g=>g.number));
        const characterNumber = group?.number || counter + 1;
        const referenceRole = group?.photos[0].ref.referenceRole || role;
        change({characterNumberCounter:Math.max(counter,characterNumber), characterReferences:[
            ...characterPhotos(groups),...photos.map(ref=>({...ref,characterId,characterNumber,referenceRole,layoutBlock:id}))
        ]});
    }
    function attachPhotos(id, photos) {
        const block = design().blocks.find(item => item.id === id);
        if (block?.role === "logo" && !selectedReference(characterGroups(), id)) {
            if (photos.length !== 1) throw Error(tr("invalid"));
            if ((prefs()[photoKey] || []).length >= maxReferences) throw Error(tr("imageSlotLimit"));
            editor.editObject(id, target => { target.asset = photos[0]; });
        } else {
            checkCapacity(photoKey,photos.length);
            editor.editObject(id, () => bindPhotos(id,photos));
        }
        refreshReferences(photoKey);
    }
    function placeObjects(files, sizes, x, y) {
        if (design().layout_id === "ad_mockup") return editor.placeImages(files,sizes,x,y);
        checkCapacity(photoKey,files.length);
        editor.placeImages(files,sizes,x,y,blocks=>{
            const groups = characterGroups();
            const list = characterPhotos(groups);
            let number = Math.max(prefs().characterNumberCounter || 0,...groups.map(g=>g.number));
            for (const block of blocks) {
                list.push({...block.asset, characterId:makeBlockId(), characterNumber:++number,
                    referenceRole:"auto", layoutBlock:block.id});
                delete block.asset;
            }
            change({characterReferences:list,characterNumberCounter:number});
        });
        refreshReferences(photoKey);
    }
    function preserveControl(parent, block, group) {
        const row = element(parent,"label",null,"studio-preserve");
        element(row,"span",tr("preserve"));
        const picker = element(row,"select");
        const original = block.asset ? "whole" : group.photos[0].ref.referenceRole || "character";
        row.dataset.help = original + "Role";
        for (const role of ["auto","character","product","whole"]) {
            const opt = element(picker,"option",tr("keep_"+role));
            opt.value = role;
            opt.disabled = role === "whole" && group?.photos.length > 1;
        }
        picker.value = original;
        picker.onchange = handle(() => {
            const role = picker.value;
            picker.value = original;
            const groups = characterGroups();
            if (role === "whole" && group.photos.length !== 1) return;
            editor.editObject(block.id, target=>{
                if (target.asset) {
                    bindPhotos(block.id,[target.asset],role);
                    delete target.asset;
                    delete target.removeBackground;
                } else if (role === "whole") {
                    const {filename,subfolder,type} = group.photos[0].ref;
                    target.asset = {filename,subfolder,type};
                    change({characterReferences:characterPhotos(groups.filter(g=>g.id!==group.id))});
                    rewriteReferences(photoKey,(tag,image,num)=>Number(num)===group.number ? "" : tag,
                        workspace.querySelector("[data-prompt-tags]"));
                } else {
                    change({characterReferences:characterPhotos(groups).map(r=>r.characterId===group.id ? {...r,referenceRole:role}:r)});
                }
            });
            refreshReferences(photoKey);
        });
    }
    function objectReference(parent, block, repaint) {
        if (block.asset) {
            preserveControl(parent,block);
            const row = switcher(parent, tr("removeBackground"), !!block.removeBackground, async enabled => {
                const input = row.querySelector("input");
                editor?.focusCanvas();
                input.disabled = true;
                try {
                    if (enabled) await checkCutout(block.asset);
                    if (!row.isConnected) return;
                    if (enabled) block.removeBackground = true;
                    else delete block.removeBackground;
                    repaint();
                } catch {
                    input.checked = !!block.removeBackground;
                    showNotice(tr("cutoutUnavailable"));
                } finally {
                    input.disabled = false;
                }
            }, "removeBackground");
            row.classList.add("studio-remove-background");
            element(parent, "small", tr("imageLayerHint"), "studio-layer-hint");
            return;
        }
        const groups = characterGroups();
        const mockup = block.role === "mockup_art";
        const selected = selectedReference(groups, block.id, block.role);
        if (!mockup) {
            if (selected) preserveControl(parent,block,selected);
            if ((prefs()[photoKey] || []).length < referenceLimit(photoKey)) {
                const control = button(parent, tr(selected ? "addView" : "uploadPhoto"), () => choose(ref=>attachPhotos(block.id,[ref])));
                control.dataset.attach = block.id;
            }
        }
        if (!groups.length) return;
        const title = tr(mockup ? "refs" : "objectReference");
        const field = element(parent, "div", null, "ts-ideoe-row studio-object-reference");
        element(field, "span", title);
        const picker = element(field, "details", null, "studio-object-reference-picker");
        const summary = element(picker, "summary", null, "studio-object-reference-choice");
        summary.ariaLabel = title;
        if (mockup) summary.title = tr("mockupHint");
        else summary.dataset.help = "objectReference";
        function showChoice(item, group) {
            if (group) {
                for (const {ref} of group.photos) {
                    const image = element(item, "img");
                    image.src = view(ref);
                    image.alt = "";
                }
            }
            element(item, "span", group ? (mockup ? "№" + group.number : groupName(group)) : tr("noObjectReference"));
        }
        showChoice(summary, selected);
        if (selected && !mockup && selected.photos[0].ref.referenceRole !== "auto") element(parent, "small", tr(selected.photos[0].ref.referenceRole === "product" ? "productLayerHint" : "portraitLayerHint"), "studio-layer-hint");
        const choices = element(picker, "div", null, "studio-object-reference-list");
        for (const group of mockup ? groups : [null, ...groups]) {
            const choice = button(choices, "", () => {
                for (const member of groups) {
                    if (member === group) member.layoutBlock = block.id;
                    else if (member.layoutBlock === block.id) delete member.layoutBlock;
                }
                saveCharacterPhotos(characterPhotos(groups));
                editor?.refreshCharacters();
                root.querySelector(".studio-object-reference summary")?.focus({preventScroll:true});
            });
            choice.classList.add("studio-object-reference-choice");
            choice.ariaPressed = String(group === (selected || null));
            showChoice(choice, group);
        }
        picker.onfocusout = event => {
            if (!picker.contains(event.relatedTarget)) picker.open = false;
        };
        picker.onkeydown = event => {
            if (event.key === "Escape" && picker.open) {
                event.stopPropagation();
                picker.open = false;
                summary.focus();
            }
        };
    }
    function refreshReferences(key) {
        const refs = workspace.querySelector(`.studio-refs[data-references="${key}"]`);
        if (!refs) return;
        const box = refs.parentElement.querySelector(`[data-references="${key}"]`);
        const field = box.querySelector("[data-prompt-tags]");
        const photos = prefs()[key] || [];
        const character = key === "characterReferences";
        const numbers = character ? characterGroups().map(group => group.number) : photos.map(ref => ref.characterNumber).filter(Boolean);
        const value = character ? field.value : key === "references" ? prefs().instruction || "" : options.getPrompt();
        field.updateReferences(photos.length, numbers, value);
        const scroll = refs.querySelector(".studio-ref-strip").scrollLeft;
        referenceField(refs.parentElement, box, key, refs);
        refs.querySelector(".studio-ref-strip").scrollLeft = scroll;
        if (character) editor?.refreshCharacters();
    }
    function referenceField(side, promptBox, key, existing) {
        promptBox.dataset.references = key;
        const refs = existing || element(side, "section", null, "studio-refs");
        refs.replaceChildren();
        refs.dataset.references = key;
        const file = element(refs, "input");
        file.type = "file";
        file.accept = "image/*";
        file.multiple = true;
        file.hidden = true;
        const character = key === "characterReferences";
        const mockup = character && design().layout_id === "ad_mockup";
        const hint = tr(mockup ? "mockupHint" : character ? "characterHint" : "dropRefs");
        const refLabel = tr("refs");
        const used = (prefs()[key] || []).length;
        const limit = referenceLimit(key);
        if (character && !mockup) refs.dataset.help = "characterDrop";
        else delete refs.dataset.help;
        const defaultRole = "auto";
        const strip = element(refs, "div", null, "studio-ref-strip");
        strip.ariaLabel = refLabel + " · " + used + "/" + limit;
        strip.setAttribute("role", "group");
        const feedback = element(refs, "small", null, "studio-ref-feedback");
        feedback.setAttribute("role", "status");

        let targetGroup;
        file.onchange = handle(async () => {
            const startMode = mode;
            const groupId = targetGroup;
            checkCapacity(key, file.files.length);
            const added = await Promise.all([...file.files].map(upload));
            if (!added.length || !refs.isConnected || startMode !== mode) return;
            checkCapacity(key, added.length);
            appendReferences(key, added, groupId, !!groupId, defaultRole);
            refreshReferences(key);
        });
        function updatePhotos(list, beforeSave) {
            if (character) saveCharacterPhotos(list, undefined, beforeSave);
            else {
                beforeSave?.();
                change({[key]:list});
            }
            refreshReferences(key);
        }
        const promptField = () => promptBox.querySelector("[data-prompt-tags]");
        const insertToken = token => {
            promptField().insertReference(token);
        };
        function rolePicker(parent, group, currentRole) {
            const picker = element(parent, "label", null, "studio-ref-role");
            picker.dataset.help = currentRole + "Role";
            picker.dataset.role = currentRole;
            const icon = currentRole === "auto"
                ? "M12 3 14.5 9.5 21 12 14.5 14.5 12 21 9.5 14.5 3 12 9.5 9.5Z M20 1v6 M17 4h6"
                : currentRole === "product"
                ? "M12 2 3 7v10l9 5 9-5V7zM3 7l9 5 9-5M12 12v10"
                : "M17 7a5 5 0 1 1-10 0 5 5 0 1 1 10 0M3 22v-2a7 6 0 0 1 7-6h4a7 6 0 0 1 7 6v2";
            picker.innerHTML = '<svg width="14" height="14" aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"><path d="' + icon + '"/></svg>';
            element(picker, "span", tr("keep_"+currentRole));
            const select = element(picker, "select");
            select.ariaLabel = tr("preserve") + " " + group.number;
            for (const role of ["auto", "character", "product"])
                element(select, "option", tr("keep_"+role)).value = role;
            select.value = currentRole;
            select.onchange = () => {
                const role = select.value;
                if (role === currentRole) return;
                const list = character ? characterPhotos(characterGroups()) : [...prefs()[key]];
                const first = group.photos[0];
                const number = character || first.ref.characterNumber ? group.number :
                    Math.max(prefs()[key+"Counter"] || 0,...list.map(r=>r.characterNumber || 0)) + 1;
                for (const {index} of group.photos)
                    list[index] = {...list[index], characterId:group.id, characterNumber:number, referenceRole:role};
                const token = "@" + tr("autoSlot") + " " + number;
                updatePhotos(list, () => rewriteReferences(key, (tag, image, id) => {
                    if (Number(id) === number || (!first.ref.characterId && !character &&
                            Number(image) === firstReference(key) + first.index)) return token;
                    return tag;
                }, character ? promptField() : null));
                Array.from(refs.querySelectorAll(".studio-character-card"))
                    .find(card => card.dataset.characterId === group.id)?.querySelector("select")?.focus({preventScroll:true});
            };
        }
        function dragReference(control, token) {
            control.draggable = true;
            control.ondragstart = event => {
                if (event.target.closest(".studio-ref-role")) return event.preventDefault();
                event.stopPropagation();
                event.dataTransfer.clearData();
                event.dataTransfer.setData(promptReferenceMime, token);
                const card = control.closest(".studio-character-card");
                if (character && !mockup && card)
                    event.dataTransfer.setData(characterMime, card.dataset.characterId);
                const photo = card?.querySelector("img");
                if (photo?.naturalWidth) event.dataTransfer.setDragImage(photo, photo.width / 2, photo.height / 2);
                event.dataTransfer.effectAllowed = "copy";
            };
        }
        function referenceTile(card, ref, i, token) {
            const tile = element(card, "div", null, "studio-ref-tile");
            const crop = button(tile, "", () => openReferenceCrop({
                ref, view, upload, tr, parent:root,
                save: updated => {
                    const list = [...(prefs()[key] || [])];
                    if (JSON.stringify(list[i]) !== JSON.stringify(ref)) return;
                    list[i] = {...ref, ...updated};
                    updatePhotos(list);
                }
            }));
            crop.title = crop.ariaLabel = tr("crop") + " · " + ref.filename;
            const thumbnail = element(crop, "img", null, "studio-thumb");
            thumbnail.decoding = "async";
            thumbnail.src = view(ref);
            element(crop, "span", "⌗", "studio-crop-icon");
            const slot = String(firstReference(key) + i);
            dragReference(thumbnail, token);
            const del = button(tile, "×", () => {
                const list = character ? characterPhotos(characterGroups()) : prefs()[key];
                const removed = list[i];
                const last = removed.characterId && list.filter(item => item.characterId === removed.characterId).length === 1;
                const rewrite = () => rewriteReferences(key, (tag, image, person) => {
                    if (person) return last && Number(person) === removed.characterNumber ? "" : tag;
                    if (Number(image) === Number(slot)) return "";
                    return Number(image) > Number(slot) && Number(image) < firstReference(key) + list.length
                        ? "image " + (Number(image) - 1) : tag;
                }, character ? promptField() : null);
                updatePhotos(list.filter((_, k) => k !== i), rewrite);
            });
            del.title = del.ariaLabel = tr("removeRef") + " · " + ref.filename;
        }
        function addButton(parent, title, groupId) {
            const add = button(parent, "", () => {
                targetGroup = groupId;
                file.value = "";
                file.click();
            });
            add.classList.add("studio-ref-add");
            add.hidden = used >= limit;
            add.ariaLabel = title;
            add.title = title + ". " + hint;
        }
        for (const group of characterGroups(key)) {
            const legacy = !character && !group.photos[0].ref.characterId;
            const card = element(strip, "div", null, "studio-character-card");
            card.dataset.references = key;
            card.dataset.characterId = group.id;
            const label = legacy ? "image " + (firstReference(key) + group.photos[0].index) : groupName(group);
            const token = legacy ? label : "@" + label;
            card.dataset.role = group.photos[0].ref.referenceRole || (legacy ? "product" : "character");
            const head = element(card, "div", null, "studio-ref-head");
            const tag = button(head, mockup ? "№" + group.number : legacy ? label.split(" ")[1] : String(group.number), () => insertToken(token));
            tag.classList.add("studio-character-tag");
            if (!mockup) rolePicker(head, group, card.dataset.role);
            tag.title = tag.ariaLabel = mockup ? hint : tr(character ? "placeCharacter" : "insertCharacter") + " · " + label;
            if (character && !mockup) dragReference(card, token);
            dragReference(tag, token);
            const photos = element(card, "div", null, "studio-character-photos");
            card.style.setProperty("--studio-group-size", group.photos.length);
            for (const {ref, index:photoIndex} of group.photos) referenceTile(photos, ref, photoIndex, token);
            if (!mockup) addButton(photos, tr("addCharacterPhoto") + " · " + label, group.id);
        }
        addButton(strip, tr("addReference")+" · "+strip.ariaLabel);
        strip.lastElementChild.dataset.action = "add-reference";
        strip.classList.toggle("studio-dense", !mockup && used >= 3);
        strip.style.setProperty("--studio-photo-count", Math.max(1,used));
    }
    function hasImageLayers(work) {
        return !!work.background_image || work.blocks?.some(b => b.type === "obj" && b.asset) || false;
    }
    function referenceLimit(key) {
        const guide = key === "characterReferences" && design().layout_id !== "ad_mockup" && hasImageLayers(design());
        return maxReferences - Number(key === "references" || guide);
    }
    function checkCapacity(key, count) {
        if ((prefs()[key]?.length || 0) + count > referenceLimit(key)) {
            const feedback = workspace.querySelector(`.studio-refs[data-references="${key}"] .studio-ref-feedback`);
            const message = tr(key === "characterReferences" && hasImageLayers(design()) ? "imageSlotLimit" : "referenceCountLimit");
            if (feedback) feedback.textContent = message;
            throw Error(message);
        }
    }
    function promptControls(side, value, update, references, help) {
        const promptBox = element(side, "div", null, "studio-edit-prompt");
        const photos = prefs()[references] || [];
        const field = attachPromptTags(element(promptBox, "div"), tr("text"), photos.length, firstReference(references),
            photos.map(ref => ref.characterNumber).filter(Boolean));
        field.dataset.inspectorKey = "studioPrompt";
        if (help) field.dataset.help = help;
        field.value = value;
        field.oninput = () => update(field.value);
        field.dataset.placeholder = tr("emptyEdit");
        magicControl(promptBox);
        referenceField(side, promptBox, references);
    }
    function inspectorFormat(nav) {
        const parent = element(nav, "div", null, "studio-format-actions");
        stylePicker(parent);
        const editing = mode === "edit";
        let ratio = editing ? "" : aspectLabel(canvasAspect());
        const control = button(parent, ratio.replace("x",":") || "…", () => {
            const box = root.querySelector(".studio-size-pop");
            if (box) { box.remove(); updateQueueControls(); return; }
            ratio = editing ? control.textContent.replace(":", "x") : aspectLabel(canvasAspect());
            const panel = element(root,"div",null,"studio-size-pop");
            const rect = control.getBoundingClientRect();
            panel.style.top = Math.max(6, Math.min(innerHeight - 310, rect.bottom + 5)) + "px";
            panel.style.right = Math.max(6, innerWidth - rect.right) + "px";
            formatControl(panel,ratio,(value,custom) => {
                if (editing) {
                    ratio = value;
                    return;
                }
                editor.resizeLayout(value);
                editor.flush();
                change({customFormat:custom ? value : null, ...(custom ? {lastCustomFormat:value} : {})});
                editor.checkpoint();
                refreshQuality();
            });
            if (editing) {
                element(panel,"small",tr("sourceFormatHint"));
                const apply = button(panel,tr("sourceLayers"),handle(async () => {
                    if (panel.querySelector("[aria-invalid=true]")) return;
                    await sourceToLayout(ratio);
                }));
                apply.disabled = !!job || submitting;
            }
        });
        control.classList.add("studio-format-quick");
        control.ariaLabel = tr("formatQuick");
        const reset = button(parent, "", resetMode);
        reset.classList.add("studio-reset-mode");
        reset.title = reset.ariaLabel = tr("resetMode");
        reset.innerHTML = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 6h18M9 6V3h6v3M5 6l1 15h12l1-15M10 10v7m4-7v7"/></svg>';
        reset.disabled = !!job || submitting;
        if (editing) {
            control.disabled = true;
            const image = new Image();
            image.onload = () => {
                ratio = aspectLabel(image.naturalWidth+"x"+image.naturalHeight);
                control.textContent = ratio.replace("x",":");
                control.disabled = false;
            };
            image.onerror = () => { control.textContent = "—"; };
            if (source()) image.src = view(source());
        }
    }
    function formatControl(side, ratio, applyAspect) {
        const format = element(side, "section", null, "studio-section studio-format");
        const presets = ["1x1", "16x9", "9x16", "2x3", "3x2"];
        let custom = !presets.includes(ratio);
        function draw() {
            format.replaceChildren();
            element(format, "strong", tr("format"));
            const grid = element(format, "div", null, "studio-format-grid");
            grid.setAttribute("role", "group");
            grid.ariaLabel = tr("format");
            const selectFormat = (value, isCustom) => {
                ratio = value;
                custom = isCustom;
                applyAspect(value,isCustom);
                header.querySelector(".studio-run").disabled = !!job?.stopping;
            };
            for (const value of [...presets, "custom"]) {
                const isCustom = value === "custom";
                const active = isCustom ? custom : !custom && ratio === value;
                const tile = button(grid, "", () => {
                    if (isCustom) custom = true;
                    else selectFormat(value, false);
                    draw();
                    if (isCustom) format.querySelector(".studio-ratio-fields input")?.focus();
                });
                tile.dataset.ratio = value;
                tile.setAttribute("aria-pressed", String(active));
                const icon = element(tile, "span", null, "studio-format-icon");
                icon.setAttribute("aria-hidden", "true");
                if (isCustom) icon.textContent = "＋";
                else {
                    const [w,h] = value.split("x").map(Number);
                    const shape = element(icon, "i");
                    shape.style.width = 28*w/Math.max(w,h) + "px";
                    shape.style.height = 28*h/Math.max(w,h) + "px";
                }
                element(tile, "span", isCustom ? tr("customRatio") : value.replace("x", ":"));
            }
            if (!custom) return;
            const fields = element(format, "div", null, "studio-ratio-fields");
            const inputs = ratio.split("x").map((part,i) => {
                if (i) element(fields, "span", "∶");
                const label = element(fields, "label", tr(i ? "ratioHeight" : "ratioWidth"));
                const input = element(label, "input");
                input.type = "number";
                input.min = 1;
                input.max = 999999;
                input.value = part;
                return input;
            });
            const error = element(format, "small", tr("ratioError"));
            error.hidden = true;
            error.setAttribute("role", "alert");
            const update = () => {
                const [w,h] = inputs.map(i => i.valueAsNumber);
                const valid = inputs.every(i => i.value && i.validity.valid) && w/h >= 1/6 && w/h <= 6;
                error.hidden = valid;
                for (const input of inputs) input.setAttribute("aria-invalid", String(!valid));
                header.querySelector(".studio-run").disabled = job ? !!job.stopping : !valid;
                if (!valid) return;
                selectFormat(w+"x"+h, true);
            };
            for (const input of inputs) input.oninput = update;
        }
        draw();
    }
    function editControls(side) {
        promptControls(side, prefs().instruction || "", instruction => change({instruction}), "references", "editPrompt");
        const maskBox = element(side, "section", null, "studio-section");
        maskBox.classList.add("studio-mask");
        const status = element(maskBox, "strong", null, "studio-mask-status");
        status.setAttribute("role", "status");
        status.title = tr("editResolution");
        const tools = element(maskBox, "div", null, "studio-row");
        for (const id of ["paint", "erase"]) {
            const b = button(tools, tr(id), () => {
                change({maskTool:id});
                for (const item of tools.children) item.classList.toggle("active", item === b);
            }, (prefs().maskTool || "paint") === id);
        }
        const label = element(maskBox, "label");
        const slider = element(maskBox, "input");
        slider.type = "range";
        slider.ariaLabel = tr("brush");
        slider.dataset.inspectorKey = "brushSize";
        slider.min = 1;
        slider.max = 512;
        slider.value = prefs().brush || 48;
        const size = () => {
            syncSlider(slider);
            label.textContent = tr("size") + " · " + slider.value + " px";
        };
        size();
        slider.addEventListener("input", () => { change({brush:Number(slider.value)}); size(); });
        const clear = button(maskBox, tr("clear"), () => {
            change({strokes:[]});
            setMasked(false);
            if (!result) refreshEditView();
        });
        const output = header.querySelector('[data-quality="output"]');
        function setMasked(active) {
            if (maskBox.dataset.masked === String(active)) return;
            maskBox.dataset.masked = String(active);
            clear.disabled = !active;
            status.textContent = tr(active ? "maskActive" : "fullFrame");
            if (output) {
                output.classList.toggle("studio-crop", active);
                output.querySelector("span").textContent = tr(active ? "cropArea" : "workingSize");
                output.querySelector("input").ariaLabel = tr(active ? "cropArea" : "workingSize");
            }
        }
        setMasked(!!prefs().strokes?.some(stroke => stroke.tool !== "erase" && stroke.points?.length));
        return {slider, setMasked};
    }
    function clearDropHint() {
        root.querySelectorAll("[data-layer-drop]").forEach(el => delete el.dataset.layerDrop);
    }
    const dropZone = e => workspace.contains(e.target);
    root.ondragover = e => {
        if (!dropZone(e)) return clearDropHint();
        e.preventDefault();
        const board = e.target.closest(".ts-ideoe-artboard");
        const types = e.dataTransfer.types;
        const character = types.includes(characterMime);
        const external = types.includes(mime) || types.includes("Files");
        const open = external && e.target.closest('[data-attach],[data-drop-action="source"],[data-drop-action="layer"],[data-drop-action="background"],[data-drop-action="recognize"]');
        if (open) {
            clearDropHint();
            open.dataset.layerDrop = "";
            return;
        }
        const refs = external && e.target.closest(".studio-character-card,[data-references]");
        const target = refs || (character || external) && board;
        if (!target) return clearDropHint();
        if (character) e.dataTransfer.dropEffect = "copy";
        if (target.dataset.layerDrop) return;
        clearDropHint();
        if (refs) {
            const key = mode === "designer" && design().layout_id === "ad_mockup" ? "dropArtwork"
                : refs.dataset.characterId ? "addView" : "addReference";
            refs.dataset.layerDrop = tr(key);
        } else board.dataset.layerDrop = tr(character ? "dropPortrait" : "dropLayer");
    };
    root.addEventListener("dragleave", e => {
        if (!e.relatedTarget || !workspace.contains(e.relatedTarget)) clearDropHint();
    });
    root.addEventListener("dragend", clearDropHint);
    root.addEventListener("drop", handle(async (e) => {
        if (!dropZone(e)) return;
        clearDropHint();
        if (mode === "designer" && editor && e.dataTransfer.types.includes(characterMime)
                && e.target.closest(".ts-ideoe-artboard")) {
            e.preventDefault();
            e.stopPropagation();
            const groups = characterGroups();
            const group = groups.find(g => g.id === e.dataTransfer.getData(characterMime));
            const hit = e.target.closest(".ts-ideoe-block.is-obj")?.dataset.id;
            if (group && hit && design().blocks.some(b=>b.id===hit && !b.asset)) {
                for (const other of groups) if (other.layoutBlock===hit) delete other.layoutBlock;
                group.layoutBlock = hit;
                saveCharacterPhotos(characterPhotos(groups));
                refreshReferences(photoKey);
                return;
            }
            if (group) editor.placeCharacter(group.layoutBlock, e.clientX, e.clientY, (id, layout) => {
                group.layoutBlock = id;
                change({characterReferences:characterPhotos(groups)}, layout);
            }, group.photos[0].ref.referenceRole === "product");
            return;
        }
        if (e.dataTransfer.types.includes(promptTagMime) || e.dataTransfer.types.includes(promptReferenceMime)) return;
        e.preventDefault();
        e.stopPropagation();
        if (e.target.closest('[data-drop-action="background"]')) {
            const files = await droppedFiles(e.dataTransfer);
            if (files.length !== 1) throw Error(tr("invalid"));
            return setPhotoBackground(await upload(files[0]));
        }
        if (e.target.closest('[data-drop-action="source"]')) {
            const files = await droppedFiles(e.dataTransfer);
            if (files.length !== 1 || !files[0].type.startsWith("image/")) throw Error(tr("invalid"));
            activateSource(await upload(files[0]));
            return;
        }
        if (e.target.closest('[data-drop-action="recognize"]')) {
            if (job || submitting) throw Error(tr("recognizeBusy"));
            const files = await droppedFiles(e.dataTransfer);
            if (files.length !== 1 || !files[0].type.startsWith("image/")) throw Error(tr("dropRecognize"));
            const ref = await upload(files[0]);
            if (root.isConnected && mode === "designer") await run(true, false, ref);
            return;
        }
        const dropEditor = editor, dropX = e.clientX, dropY = e.clientY;
        const hit = e.target.closest(".ts-ideoe-block.is-obj")?.dataset.id;
        const attachId = e.target.closest("[data-attach]")?.dataset.attach ||
            design().blocks?.find(b=>hit && b.id===hit && !b.asset && b.role!=="mockup_art")?.id;
        const layerTarget = e.target.closest('[data-drop-action="layer"],[data-attach]');
        const refsTarget = layerTarget ? null : e.target.closest("[data-references]");
        const dropMode = mode;
        const sourceTarget = e.target.closest('[data-drop-action="edit-source"]');
        sourceTarget?.classList.remove("studio-drop-active");
        if (mode === "edit" && !refsTarget && !sourceTarget) return;
        const key = refsTarget?.dataset.references || (mode === "edit" ? "references" : "");
        if (mode === "designer" && !key && !layerTarget && !e.target.closest(".ts-ideoe-artboard")) {
            showNotice(tr("dropTargetHint"));
            return;
        }
        const checkDrop = count => {
            if (mode === "designer" && !key && design().layout_id !== "ad_mockup"
                    && prefs().characterReferences?.length >= maxReferences) throw Error(tr("imageSlotLimit"));
            if (key) checkCapacity(key, Math.max(0, count - Number(mode === "edit" && !refsTarget)));
        };
        const payload = e.dataTransfer.getData(mime);
        checkDrop(payload ? [].concat(JSON.parse(payload)).length : e.dataTransfer.files.length);
        const files = await droppedFiles(e.dataTransfer);
        const sizes = [];
        const imported = [];
        for (const f of files) {
            if (!f.type.startsWith("image/"))
                throw Error(tr("invalid"));
            if (mode === "designer" && !key) {
                const picture = new Image();
                picture.src = URL.createObjectURL(f);
                try {
                    await picture.decode();
                    sizes.push(picture.naturalWidth / picture.naturalHeight);
                } catch {
                    throw Error(tr("invalid"));
                } finally {
                    URL.revokeObjectURL(picture.src);
                }
            }
            imported.push(await upload(f));
        }
        if (!imported.length || !root.isConnected || mode !== dropMode || (mode === "designer" && dropEditor !== editor))
            return;
        checkDrop(imported.length);
        if (refsTarget) {
            appendReferences(key, imported, refsTarget?.dataset.characterId, !!refsTarget.dataset.characterId,"auto");
            refreshReferences(key);
            return;
        }
        if (mode === "designer") {
            if (attachId) return attachPhotos(attachId,imported);
            placeObjects(imported,sizes,layerTarget ? undefined : dropX,layerTarget ? undefined : dropY);
            return;
        }
        if (mode === "edit") {
            if (!activateSource(imported[0])) return;
            if (imported.length > 1) {
                appendReferences("references",imported.slice(1),null,false,"product");
                refreshReferences("references");
            }
        }
    }), true);
    assets.hidden = true;
    render();
    syncQueue();
}


