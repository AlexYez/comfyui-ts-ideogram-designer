import {proofSettings, checkCutout} from "./_layer_preview.js";
import {button, element} from "./_studio_dom.js";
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
sheet.href = new URL("./studio.css", import.meta.url).href;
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
            min = Math.min(max, stacked ? 100 : 225);
            key = stacked ? "ts.ideogram.studioInspectorHeight" : "ts.ideogram.studioInspectorWidth";
            handle.setAttribute("aria-orientation", stacked ? "horizontal" : "vertical");
            handle.setAttribute("aria-valuemin", min);
            handle.setAttribute("aria-valuemax", max);
            setSize(Number(localStorage.getItem(key)) || (stacked ? span * .36 : Math.min(356, Math.max(258, span * .22))));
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
    const count = element(meter, "span");
    root.insertBefore(meter, body);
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
        count.textContent = [job.message, job.label].filter(Boolean).join(" · ") || tr(job.started ? "generating" : "queued");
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
    const scopedKeys = new Set(["quality","enhance","imageStyle","snapback","referenceMP","workingMP","aspect","customFormat","lastCustomFormat"]);
    const styleViews = {};
    const designStudioKeys = ["characterReferences","characterNumberCounter","separateCharacters","recognitionSource"];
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
            !!state.enhance, state.imageStyle, state.referenceMP ?? "auto"];
        if (mode === "edit") inputs.push(source(),state.references,state.instruction,state.strokes,state.snapback !== false);
        if (mode === "prompt") inputs.push(options.getPrompt(),state.promptReferences,canvasAspect());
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
    function canvasAspect() {
        return (mode === "prompt" && prefs().aspect) || design().aspect_ratio || "1x1";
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
    function key(e) {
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
    function setSource(ref) {
        disposeEditor();
        if (mode === "edit") {
            delete (node.properties.studioResults || {}).edit;
            delete (node.properties.studioCaptions || {}).edit;
            change({ source: ref, strokes: [] });
        }
        else
            options.onSave({ ...design(), ref, ref_cleared: false, ref_hidden:false, ref_explicit: true });
        result = false;
        render();
    }
    function unmountBrowser() {
        fold?.remove();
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
        render();
    }
    function run(recognition = false, readSource = false, recognitionAsset = null) {
        if (job || submitting) return;
        return handle(async () => {
            submitting = true;
            let pendingSeed;
            try {
            editor?.flush();
            if (!recognition && !readSource) {
                checkCapacity({designer:"characterReferences", edit:"references", prompt:"promptReferences"}[mode], 0);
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
            for (const key of ["preview","quality","imageStyle"]) {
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
            if (runMode === "designer") delete target.inputs.magic_clip;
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
        for (const tab of header.querySelectorAll("nav [data-mode]")) {
            const item = forMode(tab.dataset.mode);
            tab.dataset.state = item ? (item.started ? "running" : "queued") : "";
            tab.title = tr(tab.dataset.mode) + (item ? " · " + tr(item.started ? "generating" : "queued") : "");
        }
        const action = header.querySelector(".studio-run");
        if (action) {
            action.textContent = job ? tr(job.stopping ? "stopping" : job.started ? "stop" : "cancelQueued") : "▶ " + tr("run");
            action.disabled = job ? !!job.stopping : submitting || !!workspace.querySelector(".studio-ratio-fields [aria-invalid=true]");
        }
        displayProgress();
        if (job && !job.started && job.position) count.textContent = tr("queued") + " · " + job.position;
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
            if (item.readSource && item.mode === "designer") {
                disposeEditor();
                options.onSave({ ...design(), ref: graphAsset, ref_cleared: false, ref_hidden:false, ref_explicit: true });
            }
            if (item.readSource && item.mode === "edit") change({source:graphAsset, strokes:[]});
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
                    let a = w, b = h;
                    while (b) [a,b] = [b,a % b];
                    replacement.aspect_ratio = (w/a) + "x" + (h/a);
                } else replacement.aspect_ratio = design().aspect_ratio;
                for (const block of replacement.blocks) {
                    block.recognized = true;
                    block.trace = {filename:ref?.filename, rect:{...block.rect}, content:block.text || block.desc};
                }
                options.onSave({...replacement, ref, ref_explicit:true, studio:stored()});
                delete (node.properties.studioResults || {}).designer;
                delete (node.properties.studioCaptions || {}).designer;
                if (mode === "designer") result = false;
            } else if (mode === "designer") showNotice(tr("noLayout"));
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
        if (item.mode === mode) refreshCurrentView();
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
            count.value = slider.value;
            slider.oninput = () => {
                count.value = slider.value;
                change({[key]:slider.valueAsNumber});
            };
        }
        const refsLabel = element(box, "label", tr("refSize") + " · " + tr(mode));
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
        const displayed = Math.abs(levels[index] - value) < 0.05 ? levels[index] : Math.round(value*100)/100;
        const txt = displayed.toLocaleString(lang()) + " " + tr("mpUnit");
        field.querySelector("output").textContent = txt;
        input.setAttribute("aria-valuetext", txt);
        const dims = dimsFromAspectMp(canvasAspect(), workingMP());
        field.title = mode === "edit" ? tr("editResolution") : dims.w + " × " + dims.h;
    }
    function qualitySliders() {
        const box = element(header,"div",null,"studio-quality");
        const levels = outputLevels, title = "workingSize";
        const label = element(box,"label");
        label.dataset.quality = "output";
        label.dataset.help = title;
        element(label,"span",tr(title));
        element(label,"output");
        const input = element(label,"input");
        input.type = "range"; input.min = 0; input.max = levels.length-1; input.step = 1;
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
        if (job || submitting || !window.confirm(tr("resetConfirm") + " " + tr(mode) + "?")) return;
        disposeEditor();
        const current = design(), studio = {...stored()}, modes = {...studio.modeSettings};
        for (const key of ["prompt","edit"]) {
            modes[key] = {aspect:current.aspect_ratio,workingMP:current.megapixels || 1.048576,...modes[key]};
        }
        modes[mode] = {quality:"standard",enhance:false,referenceMP:"auto",workingMP:1.048576,aspect:"1x1",customFormat:null,lastCustomFormat:null};
        studio.modeSettings = modes;
        if (mode === "edit") {
            modes.edit.snapback = true;
            for (const key of ["source","references","referencesCounter","instruction","maskTool","brush","strokes"]) delete studio[key];
            studio.editSourceCleared = true;
        } else if (mode === "prompt") {
            options.setPrompt("");
            delete studio.promptReferences;
            delete studio.promptReferencesCounter;
        } else {
            for (const key of ["visualGuide","exactType","proofObjects","proofBackground"]) delete studio[key];
            delete studio.recognitionSource;
            delete studio.characterReferences;
            delete studio.characterNumberCounter;
            delete studio.separateCharacters;
        }
        const clean = mode === "designer" ? {...makeDefaultDesign(),ref_cleared:true,aspect_ratio:"1x1",megapixels:1.048576} : current;
        options.onSave({...clean,studio});
        delete (node.properties.studioResults || {})[mode];
        delete (node.properties.studioCaptions || {})[mode];
        result = false;
        render();
    }
    function refreshCurrentView() {
        if (mode === "edit" && refreshEditView) refreshEditView();
        else render();
    }
    function render() {
        const oldEditCanvas = workspace.querySelector("canvas[data-edit-source]");
        paintEditFrame = null;
        refreshEditView = null;
        disposeEditor();
        root.querySelector(".studio-settings")?.remove();
        header.replaceChildren();
        workspace.replaceChildren();
        root.lang = lang();
        applyAccent(root, prefs().accent);
        const brand = element(header, "strong", null, "studio-brand");
        element(brand, "span", "TS");
        brand.append(" Ideogram Designer");
        const tabs = element(header, "nav");
        for (const m of ["prompt", "designer", "edit"])
            button(tabs, tr(m), () => {
                disposeEditor();
                if (!job) views[mode] = result;
                mode = m;
                job = forMode(m);
                frame = job?.frame || "";
                options.setMode(m);
                result = showingRun(job) || (views[m] ?? false);
                render();
            }, m === mode).dataset.mode = m;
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
        const tools = element(workspace, "div", null, "studio-tools");
        if (mounted) tools.classList.add("with-browser");
        if (!mounted)
            button(element(tools, "div", null, "studio-browser-launch"), "Artius Browser", toggleArtius);
        const reset = button(tools, tr("resetMode"), resetMode);
        reset.classList.add("studio-reset-mode");
        reset.disabled = !!job || submitting;
        const saved = node.properties?.studioResults?.[mode];
        let sourceButton, resultButton, copyResult;
        function selectView(showResult) {
            if (result === showResult) return;
            result = showResult;
            refreshCurrentView();
        }
        if (mode !== "prompt") {
            const viewsBar = mode === "designer" ? element(tools, "div", null, "studio-design-views") : tools;
            sourceButton = button(viewsBar, tr(mode === "edit" ? "source" : "layout"), () => selectView(false), !result);
            resultButton = button(viewsBar, tr("result"), () => selectView(true), result);
            resultButton.disabled = !saved;
            resultButton.dataset.resultView = "";
        } else header.querySelector('[data-mode="prompt"]').dataset.resultView = "";
        checkResult();
        if (mode === "designer" && result && saved && node.properties.studioCaptions?.designer) {
            copyResult = button(tools, tr("copyPrompt"), handle(async () => {
                const caption = node.properties.studioCaptions?.[mode];
                if (!caption) return;
                await navigator.clipboard.writeText(caption);
                showNotice(tr("promptCopied"));
            }));
        }
        if (node.inputs?.some(i => i.name === "image" && i.link != null) && mode !== "prompt")
            button(tools, tr("fromGraph"), () => run(false, true));
        let underlay;
        if (mode === "designer" && !result && design().ref?.filename) {
            underlay = switcher(tools, tr("underlay"), !design().ref_hidden, visible => {
                disposeEditor();
                options.onSave({...design(), ref_hidden:!visible});
                render();
            });
        }
        const content = element(workspace, "div", null, "studio-content");
        const viewKey = mode;
        if (!inspectorViews.has(viewKey)) inspectorViews.set(viewKey, {heights:new Map(), expanded:new Set()});
        const state = inspectorViews.get(viewKey);
        if (mode === "designer") {
            editor = openIdeogramEditor(node, { design: design(), presets: options.presets, magicControl, formatControl, inspectorState:state, historyStudio, restoreHistory,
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
                    copyResult?.remove();
                },
                characterReferences: (side, field) => referenceField(side, field, "characterReferences"),
                objectReference, characterPreview: (id, role) => selectedReference(characterGroups(), id, role)?.photos[0]?.ref,
                promptLabel: tr("text"), portraitCount: (prefs().characterReferences || []).length,
                characterNumbers: characterGroups().map(group => group.number),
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
            const recognizeButton = button(inspectorTabs, tr("recognize"), () => {
                if (source() || prefs().recognitionSource || node.inputs?.some(i => i.name === "image" && i.link != null)) run(true);
                else choose(ref => run(true, false, ref));
            });
            recognizeButton.dataset.dropAction = "recognize";
            recognizeButton.title = tr("dropRecognize");
            inspectorTabs.querySelector("[data-key=settings]").before(recognizeButton);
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
            if (mode === "edit") {
                const slider = editControls(side);
                refreshEditView = (previousCanvas = stage.querySelector("canvas[data-edit-source]")) => {
                    const output = node.properties.studioResults?.edit;
                    sourceButton.classList.toggle("active", !result);
                    resultButton.classList.toggle("active", result);
                    resultButton.disabled = !output && !job?.generation;
                    reset.disabled = !!job || submitting;
                    stage.replaceChildren();
                    paintEditFrame = renderEditCanvas(stage, {
                        ref:source(), saved:output, oldCanvas:previousCanvas, slider,
                        showResult:result, sampling:result && !!job?.generation, initialFrame:frame,
                        tr, view, prefs, accent:() => root.style.getPropertyValue("--ts-accent"),
                        acceptsImageDrop:data => data.types.includes("Files") || data.types.includes(mime),
                        chooseSource:() => choose(ref => {
                            if (root.isConnected && mode === "edit") setSource(ref);
                        }),
                        onStroke:stroke => change({strokes:[...(prefs().strokes || []), stroke]}),
                    });
                    updateQueueControls();
                };
                refreshEditView(oldEditCanvas);
            } else {
                const live = result && job?.generation && job.mode === mode;
                const src = live && frame || (saved && view(saved));
                if (src)
                    element(stage, "img", null, live ? "studio-live" : "").src = src;
                else {
                    const paper = element(stage, "div", null, "studio-blank");
                    const ratio = canvasAspect();
                    const [w,h] = ratio.split("x").map(Number);
                    paper.style.setProperty("--paper-ratio", w / h);
                    element(paper, "span", tr("emptyCanvas"));
                    element(paper, "small", ratio.replace("x"," : "));
                    if (live) {
                        const img = element(stage, "img", null, "studio-live");
                        img.style.display = "none";
                        img.onload = () => {
                            paper.remove();
                            img.style.removeProperty("display");
                            img.onload = null;
                        };
                    }
                }
            }
            if (mode === "prompt") promptFields(side);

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
        styleControl(parent, {
            root, items:options.presets.imageStyles, state:styleViews[mode] ??= {}, lang:lang(),
            legacyItems:options.presets.legacyImageStyles,
            selected:() => prefs().imageStyle,
            update:imageStyle => {
                change({imageStyle});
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
        return [...groups.values()];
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
    function addCharacterPhotos(photos, groupId, together) {
        const groups = characterGroups();
        if (groupId && !groups.some(group => group.id === groupId)) return;
        let nextNumber = Math.max(prefs().characterNumberCounter || 0, ...groups.map(group => group.number));
        const existing = groups.find(group => group.id === groupId);
        const shared = existing || (together ? {id:makeBlockId(), number:++nextNumber} : null);
        const added = photos.map(photo => ({...photo, characterId:shared?.id || makeBlockId(), characterNumber:shared?.number || ++nextNumber}));
        saveCharacterPhotos([...characterPhotos(groups), ...added], nextNumber);
    }
    function appendReferences(key, photos, groupId, together) {
        if (key === "characterReferences" && design().layout_id === "ad_mockup")
            return addCharacterPhotos(photos, undefined, false);
        if (key === "characterReferences") return addCharacterPhotos(photos, groupId, together);
        const current = prefs()[key] || [];
        if (!groupId) return change({[key]: [...current, ...photos]});
        const groups = characterGroups(key);
        const group = groups.find(item => item.id === groupId);
        if (!group) return;
        const first = group.photos[0];
        const id = first.ref.characterId || makeBlockId();
        const counter = key + "Counter";
        const number = first.ref.characterNumber || Math.max(prefs()[counter] || 0,
            ...current.map(ref => ref.characterNumber || 0)) + 1;
        const bind = ref => ({...ref, characterId:id, characterNumber:number});
        const list = current.slice();
        list[first.index] = bind(first.ref);
        if (!first.ref.characterId) {
            const slot = firstReference(key) + first.index;
            rewriteReferences(key, (token, image) => Number(image) === slot ? "@" + tr("characterSlot") + " " + number : token);
        }
        change({[key]: [...list, ...photos.map(bind)], [counter]: Math.max(prefs()[counter] || 0, number)});
    }
    function rewriteReferences(key, replace, idea) {
        const edit = key === "references";
        const prompt = idea ? idea.value : edit ? prefs().instruction || "" : options.getPrompt();
        const updated = prompt.replace(/\bimage ([1-5])\b|@(?:Character|Персонаж) (\d+)\b/giu, replace);
        if (prompt === updated) return;
        if (idea) {
            idea.value = updated;
            idea.oninput();
        } else if (edit) change({instruction:updated});
        else options.setPrompt(updated);
    }
    function selectedReference(groups, id, role) {
        return groups.find(group => group.layoutBlock === id) || (role === "mockup_art" ? groups[0] : undefined);
    }
    function objectReference(parent, block, repaint) {
        if (block.asset) {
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
        if (!groups.length) return;
        const mockup = block.role === "mockup_art";
        const selected = selectedReference(groups, block.id, block.role);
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
            element(item, "span", group ? (mockup ? "№" : tr("characterSlot") + " ") + group.number : tr("noObjectReference"));
        }
        showChoice(summary, selected);
        if (selected && !mockup) element(parent, "small", tr("portraitLayerHint"), "studio-layer-hint");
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
        const refLabel = tr(character && !mockup ? "characterRefs" : "refs");
        const used = (prefs()[key] || []).length;
        const limit = referenceLimit(key);
        if (character && !mockup) refs.dataset.help = "characterDrop";
        else delete refs.dataset.help;
        element(refs, "small", refLabel + " · " + used + "/" + limit, "studio-character-count");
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
            if (!added.length || !root.isConnected || startMode !== mode) return;
            checkCapacity(key, added.length);
            appendReferences(key, added, groupId, true);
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
            if (promptBox.matches("details")) promptBox.open = true;
            promptField().insertReference(token);
        };
        function dragReference(control, token) {
            control.draggable = true;
            control.ondragstart = event => {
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
        function referenceTile(card, ref, i, characterToken, groupId) {
            const tile = element(card, "div", null, "studio-ref-tile");
            if (!characterToken) {
                tile.dataset.references = key;
                tile.dataset.characterId = groupId;
            }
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
            const token = "image " + slot;
            dragReference(thumbnail, characterToken || token);
            if (!characterToken) {
                const number = button(tile, slot, () => insertToken(token));
                number.classList.add("studio-ref-number");
                number.ariaLabel = number.title = tr("insertReference") + " " + token;
                addButton(tile, tr("addView"), groupId);
            }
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
            del.title = del.ariaLabel = tr("removeRef") + " · " + (characterToken ? ref.filename : slot);
        }
        function addButton(parent, title, groupId) {
            const add = button(parent, "", () => {
                targetGroup = groupId;
                file.click();
            });
            add.classList.add("studio-ref-add");
            add.hidden = used >= limit;
            add.ariaLabel = title;
            add.title = title + ". " + hint;
        }
        for (const group of characterGroups(key)) {
            if (!character && !group.photos[0].ref.characterId) {
                const {ref, index} = group.photos[0];
                referenceTile(strip, ref, index, null, group.id);
                continue;
            }
            const card = element(strip, "div", null, "studio-character-card");
            card.dataset.references = key;
            card.dataset.characterId = group.id;
            const label = tr("characterSlot") + " " + group.number;
            const token = "@" + label;
            const tag = button(card, mockup ? "№" + group.number : label, () => insertToken(token));
            tag.classList.add("studio-character-tag");
            tag.title = tag.ariaLabel = mockup ? hint : tr(character ? "placeCharacter" : "insertCharacter") + " · " + label;
            if (character && !mockup) dragReference(card, token);
            dragReference(tag, token);
            const photos = element(card, "div", null, "studio-character-photos");
            for (const {ref, index:photoIndex} of group.photos) referenceTile(photos, ref, photoIndex, token);
            if (!mockup) addButton(photos, tr("addCharacterPhoto") + " · " + label, group.id);
        }
        addButton(strip, character && !mockup ? tr("addCharacter") : strip.ariaLabel);
    }
    function hasImageLayers(work) {
        return work.blocks?.some(b => b.type === "obj" && b.asset) || false;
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
        const promptBox = element(side, "label", null, "studio-section");
        element(promptBox, "strong", tr("text"));
        const photos = prefs()[references] || [];
        const field = attachPromptTags(element(promptBox, "div"), tr("text"), photos.length, firstReference(references),
            photos.map(ref => ref.characterNumber).filter(Boolean));
        field.dataset.inspectorKey = "studioPrompt";
        if (help) field.dataset.help = help;
        field.value = value;
        field.oninput = () => update(field.value);
        magicControl(side);
        if (mode === "edit") {
            switcher(side, "Snapback", prefs().snapback !== false, snapback => change({snapback}), "snapback");
        }
        referenceField(side, promptBox, references);
    }
    function promptFields(side) {
        promptControls(side, options.getPrompt(), value => { options.setPrompt(value); checkResult(); }, "promptReferences");
        formatControl(side, canvasAspect());
    }
    function formatControl(side, ratio, applyAspect) {
        const format = element(side, "section", null, "studio-section studio-format");
        function draw() {
            format.replaceChildren();
            element(format, "strong", tr("format"));
            const grid = element(format, "div", null, "studio-format-grid");
            grid.setAttribute("role", "group");
            grid.ariaLabel = tr("format");
            const presets = ["1x1", "16x9", "9x16", "2x3", "3x2"];
            const custom = !presets.includes(ratio) || prefs().customFormat === ratio;
            const selectFormat = (value, isCustom) => {
                ratio = value;
                if (applyAspect) applyAspect(value);
                change({...(applyAspect ? {} : {aspect:value}), customFormat:isCustom ? value : null,
                    ...(isCustom ? {lastCustomFormat:value} : {})});
                refreshQuality();
                header.querySelector(".studio-run").disabled = !!job?.stopping;
                const paper = workspace.querySelector(".studio-blank");
                if (paper) {
                    const [w,h] = value.split("x").map(Number);
                    paper.style.setProperty("--paper-ratio", w/h);
                    paper.querySelector("small").textContent = w+" : "+h;
                }
            };
            for (const value of [...presets, "custom"]) {
                const isCustom = value === "custom";
                const active = isCustom ? custom : !custom && ratio === value;
                const tile = button(grid, "", () => {
                    selectFormat(isCustom ? prefs().lastCustomFormat || ratio : value, isCustom);
                    draw();
                    if (isCustom) workspace.querySelector(".studio-ratio-fields input")?.focus();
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
        const size = () => label.textContent = tr("size") + " · " + slider.value + " px";
        size();
        slider.addEventListener("input", () => { change({brush:Number(slider.value)}); size(); });
        button(maskBox, tr("clear"), () => {
            change({strokes:[]});
            if (!result) refreshEditView();
        });
        return slider;
    }
    function clearDropHint() {
        workspace.querySelectorAll("[data-layer-drop]").forEach(el => delete el.dataset.layerDrop);
    }
    workspace.ondragover = e => {
        e.preventDefault();
        if (mode !== "designer") return;
        const board = e.target.closest(".ts-ideoe-artboard");
        const types = e.dataTransfer.types;
        const character = types.includes(characterMime);
        const external = types.includes(mime) || types.includes("Files");
        const refs = external && e.target.closest('[data-references="characterReferences"]');
        const target = refs || (character || external) && board;
        if (!target) return clearDropHint();
        if (character) e.dataTransfer.dropEffect = "copy";
        if (target.dataset.layerDrop) return;
        clearDropHint();
        if (refs) {
            const key = design().layout_id === "ad_mockup" ? "dropArtwork"
                : refs.dataset.characterId ? "addCharacterPhoto" : "addCharacter";
            refs.dataset.layerDrop = tr(key);
        } else board.dataset.layerDrop = tr(character ? "dropPortrait" : "dropLayer");
    };
    workspace.addEventListener("dragleave", e => {
        if (!e.relatedTarget || !workspace.contains(e.relatedTarget)) clearDropHint();
    });
    workspace.addEventListener("dragend", clearDropHint);
    workspace.addEventListener("drop", handle(async (e) => {
        clearDropHint();
        if (mode === "designer" && editor && e.dataTransfer.types.includes(characterMime)
                && e.target.closest(".ts-ideoe-artboard")) {
            e.preventDefault();
            e.stopPropagation();
            const groups = characterGroups();
            const group = groups.find(g => g.id === e.dataTransfer.getData(characterMime));
            if (group) editor.placeCharacter(group.layoutBlock, e.clientX, e.clientY, (id, layout) => {
                group.layoutBlock = id;
                change({characterReferences:characterPhotos(groups)}, layout);
            });
            return;
        }
        if (e.dataTransfer.types.includes(promptTagMime) || e.dataTransfer.types.includes(promptReferenceMime)) return;
        e.preventDefault();
        e.stopPropagation();
        if (e.target.closest('[data-drop-action="recognize"]')) {
            if (job || submitting) throw Error(tr("recognizeBusy"));
            const files = await droppedFiles(e.dataTransfer);
            if (files.length !== 1 || !files[0].type.startsWith("image/")) throw Error(tr("dropRecognize"));
            const ref = await upload(files[0]);
            if (root.isConnected && mode === "designer") await run(true, false, ref);
            return;
        }
        const dropEditor = editor, dropX = e.clientX, dropY = e.clientY;
        const refsTarget = e.target.closest("[data-references]");
        const dropMode = mode;
        const sourceTarget = e.target.closest('[data-drop-action="edit-source"]');
        sourceTarget?.classList.remove("studio-drop-active");
        if (mode === "edit" && !refsTarget && !sourceTarget) return;
        const key = refsTarget?.dataset.references || (mode === "prompt" ? "promptReferences" : mode === "edit" ? "references" : "");
        if (mode === "designer" && !key && !e.target.closest(".ts-ideoe-artboard")) {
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
        if (mode === "prompt" || refsTarget) {
            appendReferences(key, imported, refsTarget?.dataset.characterId, false);
            refreshReferences(key);
            return;
        }
        if (mode === "designer") {
            editor?.placeImages(imported,sizes,dropX,dropY);
            return;
        }
        disposeEditor();
        if (mode === "edit") {
            change({ source: imported[0], strokes: [], references: [...(prefs().references || []), ...imported.slice(1)] });
        }
        result = false;
        render();
    }), true);
    assets.hidden = true;
    render();
    syncQueue();
}


