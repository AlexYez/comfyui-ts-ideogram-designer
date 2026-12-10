import { api } from "/scripts/api.js";
import { app } from "/scripts/app.js";
import { getUiLanguage, TS_UI_CLASS } from "../_theme.js";
import { captionToDesign, dimsFromAspectMp, makeDefaultDesign, inputViewUrl, makeBlockId } from "./_ideogram_shared.js";
import { openIdeogramEditor } from "./_ideogram_editor.js";
import { openReferenceCrop } from "./_reference_crop.js";
import { labels } from "./_studio_locale.js";

const mime = "application/x-timesaver-artius-asset";
const sheet = document.createElement("link");
sheet.rel = "stylesheet";
sheet.href = new URL("./studio.css", import.meta.url).href;
document.head.append(sheet);
function element(parent, tag, text, cls) {
    const item = document.createElement(tag);
    if (text)
        item.textContent = text;
    if (cls)
        item.className = cls;
    parent.append(item);
    return item;
}
function button(parent, text, action, active = false) {
    const b = element(parent, "button", text, "ts-ui-btn");
    b.type = "button";
    b.classList.toggle("active", active);
    b.onclick = action;
    return b;
}
const view = ref => inputViewUrl(ref.filename, ref.subfolder || "", ref.type || "input");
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
    const status = element(root, "footer");
    const meter = element(root, "div", null, "studio-progress");
    const bar = element(meter, "progress");
    const count = element(meter, "span");
    root.insertBefore(meter, body);
    meter.hidden = true;
    const jobs = node._tsStudioJobs ??= new Map();
    const views = node._tsStudioViews ??= {};
    const forMode = m => [...jobs.values()].find(item => item.mode === m);
    let job = forMode(options.mode), frame = job?.frame || "", submitting = false;
    let paintEditFrame = null;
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
        count.textContent = job.label || tr(job.started ? "generating" : "queued");
        status.textContent = job.message || count.textContent;
    }
    listen("ts_ideogram_magic_progress", e => {
        const item = jobs.get(e.prompt_id);
        if (!item || String(e.node) !== String(node.id)) return;
        item.magicActive = true;
        progress(item,e.limit,e.tokens,tr("enhancing") + " · " + e.pass + "/" + e.passes + " · " + e.tokens + " " + tr("tokens"),tr("enhancing"));
    });
    listen("progress", e => {
        const item = jobs.get(e.prompt_id);
        if (!item || String(e.node) !== String(node.id)) return;
        if (item.magicActive && e.max !== item.steps) return;
        const sampling = item.generation && e.max === item.steps;
        if (sampling) {
            item.step = e.value;
            if (item.step >= 3 && item.pendingFrame) {
                showFrame(item,item.pendingFrame);
                item.pendingFrame = null;
            }
        }
        progress(item,e.max,e.value,sampling ? e.value + " / " + e.max : String(e.value),
            sampling ? tr(e.value === e.max ? "decoding" : "generating") : tr(item.generation ? "enhancing" : "recognizing"));
    });
    function showFrame(item,blob) {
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
        if ((item.step || 0) < 3) item.pendingFrame = e.blob;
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
                render();
                status.textContent = tr("noResult");
            } else updateQueueControls();
        }
    });
    for (const name of ["execution_error", "execution_interrupted"])
        listen(name, e => {
            const item = jobs.get(e.prompt_id);
            if (!item) return;
            finish(item);
            if (item.mode === mode) {
                render();
                status.textContent = e.exception_message || tr("interrupted");
            } else updateQueueControls();
        });
    let mode = options.mode, editor, mounted, fold, result = !!job?.generation || (views[mode] ?? !!node.properties?.studioResults?.[mode]), settingsOpen = false;
    const design = options.getDesign;
    const stored = () => design().studio || {};
    const prefs = () => ({...stored(), ...stored().modeSettings?.[mode]});
    const lang = () => prefs().locale || getUiLanguage();
    const tr = key => (labels[lang()] || labels.en)[key];
    const scopedKeys = new Set(["preview","enhance","referenceMP","workingMP","aspect","customFormat","lastCustomFormat"]);
    function change(values) {
        const studio = {...stored()};
        const scoped = {...studio.modeSettings?.[mode]};
        for (const [key,value] of Object.entries(values)) {
            if (scopedKeys.has(key)) scoped[key] = value;
            else studio[key] = value;
        }
        studio.modeSettings = {...studio.modeSettings, [mode]:scoped};
        options.onSave({...design(), version:2, studio});
    }
    function canvasAspect() {
        return (mode === "prompt" && prefs().aspect) || design().aspect_ratio || "1x1";
    }
    function workingMP() {
        return (mode !== "designer" && prefs().workingMP) || design().megapixels || 1.048576;
    }
    function disposeEditor() {
        editor?.flush();
        editor?.close();
        editor = null;
    }
    function close() {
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
            status.textContent = e.message;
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
        if (mode === "edit")
            change({ source: ref, strokes: [] });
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
                status.textContent = tr("missing");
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
            try {
            editor?.flush();
            const runMode = mode, prompt = options.getPrompt(), hasSource = !!source();
            views[mode] = result;
            const work = structuredClone(design());
            const isCover = mode === "designer" && work.blocks?.length === 1 && work.blocks[0].role === "section_artwork";
            work.studio = { ...prefs(), seed: isCover ? 42 : crypto.getRandomValues(new Uint32Array(1))[0] };
            if (mode === "edit") work.studio.workingMP = workingMP();
            const { output, workflow } = await app.graphToPrompt();
            const id = String(node.id), target = output[id];
            if (!target)
                throw Error(tr("connect"));
            if (recognition && (!target.inputs.canvas_clip || (!recognitionAsset && !hasSource && !work.studio.recognitionSource && !target.inputs.image)))
                throw Error(tr("need"));
            if (!recognition && !readSource && (!target.inputs.model || !target.inputs.canvas_clip || !target.inputs.vae))
                throw Error(tr("connect"));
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
            options.trackRun?.(response.prompt_id);
            const item = {id:response.prompt_id, mode:runMode, readSource, ticket:work.studio.ticket, recognitionRef:work.ref,
                generation:!recognition && !readSource, steps:work.studio.preview ? 4 : 12};
            jobs.set(item.id,item);
            if (!root.isConnected) return;
            job = forMode(mode);
            if (item.generation && mode === runMode) result = true;
            submitting = false;
            render();
            syncQueue();
            } finally { submitting = false; }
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
                    if (mode === item.mode) render();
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
        if (action && job) {
            action.textContent = tr(job.stopping ? "stopping" : job.started ? "stop" : "cancelQueued");
            action.disabled = !!job.stopping;
        }
        displayProgress();
        if (job && !job.started && job.position) count.textContent = tr("queued") + " · " + job.position;
    }
    node._tsStudioExecuted = (msg,item) => {
        if (!msg || !item || !jobs.has(item.id) || !root.isConnected) return;
        if (msg.graph_ref?.[0]) {
            graphAsset = { filename: msg.graph_ref[0], type: "input" };
            if (item.readSource && item.mode === "designer") {
                disposeEditor();
                options.onSave({ ...design(), ref: graphAsset, ref_cleared: false, ref_hidden:false, ref_explicit: true });
            }
            if (item.readSource && item.mode === "edit") change({source:graphAsset, strokes:[]});
        }
        if (msg.recognized && msg.ticket?.[0] === item.ticket) {
            const caption = JSON.parse(msg.recognized[0]);
            const replacement = captionToDesign(caption, {language:design().language, megapixels:design().megapixels});
            if (replacement?.blocks.length) {
                disposeEditor();
                const ref = item.recognitionRef || graphAsset;
                const [w,h] = caption.aspect_ratio.split(":").map(Number);
                let a = w, b = h;
                while (b) [a,b] = [b,a % b];
                replacement.aspect_ratio = (w/a) + "x" + (h/a);
                for (const block of replacement.blocks) {
                    block.recognized = true;
                    block.trace = {filename:ref?.filename, rect:{...block.rect}, content:block.text || block.desc};
                }
                options.onSave({...replacement, ref, ref_explicit:true, studio:stored()});
                delete (node.properties.studioResults || {}).designer;
                delete (node.properties.studioCaptions || {}).designer;
                if (mode === "designer") result = false;
            }
        }
        else if (msg.images?.[0]) {
            const key = msg.mode?.[0] || item.mode;
            node.properties.studioResults = {...node.properties.studioResults, [key]:msg.images[0]};
            node.properties.studioCaptions = {...node.properties.studioCaptions, [key]:msg.caption?.[0]};
            if (key === mode) result = true;
        }
        views[item.mode] = !!msg.images?.[0];
        finish(item);
        if (item.mode === mode && !item.generation) result = false;
        if (item.mode === mode) render();
        else updateQueueControls();
        if (item.mode === mode) status.textContent = msg.images?.[0]?.filename || tr("ready");
    };
    function switcher(parent, name, checked, update) {
        const row = element(parent, "label", name, "studio-switch");
        const input = element(row, "input");
        input.type = "checkbox";
        input.setAttribute("role", "switch");
        input.checked = checked;
        input.onchange = () => update(input.checked);
    }
    function settings() {
        const box = element(root, "div", null, "studio-settings");
        element(box, "strong", tr("color"));
        const row = element(box, "div", null, "studio-row");
        for (const color of ["#ea766d", "#ed964b", "#e1bb4f", "#59b67e", "#56b8bf", "#608dd4", "#9a8cc7"]) {
            const b = button(row, "", () => { change({ accent: color }); render(); });
            b.style.background = color;
            b.title = color;
            b.setAttribute("aria-label", color);
        }
        const custom = element(box, "input");
        custom.type = "color";
        custom.value = prefs().accent || "#9a8cc7";
        custom.oninput = () => { change({ accent: custom.value }); root.style.setProperty("--ts-accent", custom.value); };
        element(box, "label", tr("language"));
        const select = element(box, "select");
        for (const [v, t] of [["", tr("follow")], ["ru", "Русский"], ["en", "English"]])
            element(select, "option", t).value = v;
        select.value = prefs().locale || "";
        select.onchange = () => { change({ locale: select.value }); render(); };
    }
    const outputLevels = [1,2,3,4], referenceLevels = [.5,1,2,4,16];
    const mpUnit = 1024**2 / 1e6;
    function refreshQuality() {
        for (const [id, levels, value] of [["output",outputLevels,workingMP()/mpUnit],["refs",referenceLevels,prefs().referenceMP || 1]]) {
            const field = header.querySelector('[data-quality="'+id+'"]');
            if (!field) continue;
            const index = levels.reduce((best,n,i) => Math.abs(n-value)<Math.abs(levels[best]-value) ? i : best,0);
            const input = field.querySelector("input");
            input.value = index;
            const displayed = Math.abs(levels[index] - value) < 0.05 ? levels[index] : Math.round(value*100)/100;
            const txt = displayed.toLocaleString(lang()) + " " + tr("mpUnit");
            field.querySelector("output").textContent = txt;
            input.setAttribute("aria-valuetext", txt);
            const dims = dimsFromAspectMp(canvasAspect(), workingMP());
            field.title = id === "refs" ? tr("referenceLimit") : mode === "edit" ? tr("editResolution") : dims.w + " × " + dims.h;
        }
    }
    function qualitySliders() {
        const box = element(header,"div",null,"studio-quality");
        for (const [id, levels, title] of [["output",outputLevels,"workingSize"],["refs",referenceLevels,"refs"]]) {
            const label = element(box,"label");
            label.dataset.quality = id;
            element(label,"span",tr(title));
            element(label,"output");
            const input = element(label,"input");
            input.type = "range"; input.min = 0; input.max = levels.length-1; input.step = 1;
            input.ariaLabel = tr(title);
            input.oninput = () => {
                const value = levels[Number(input.value)];
                if (id === "refs") change({referenceMP:value});
                else if (mode !== "designer") change({workingMP:value*mpUnit});
                else if (editor) editor.setMegapixels(value*mpUnit);
                else options.onSave({...design(),megapixels:value*mpUnit});
                refreshQuality();
            };
        }
        refreshQuality();
    }
    function resetMode() {
        if (job || submitting || !window.confirm(tr("resetConfirm") + " " + tr(mode) + "?")) return;
        disposeEditor();
        const current = design(), studio = {...stored()}, modes = {...studio.modeSettings};
        for (const key of ["prompt","edit"]) {
            modes[key] = {aspect:current.aspect_ratio,workingMP:current.megapixels || 1.048576,...modes[key]};
        }
        modes[mode] = {preview:false,enhance:false,referenceMP:1,workingMP:1.048576,aspect:"1x1",customFormat:null,lastCustomFormat:null};
        studio.modeSettings = modes;
        if (mode === "edit") {
            for (const key of ["source","references","instruction","maskTool","brush","strokes"]) delete studio[key];
            studio.editSourceCleared = true;
        } else if (mode === "prompt") {
            options.setPrompt("");
            delete studio.promptReferences;
        } else delete studio.recognitionSource;
        const clean = mode === "designer" ? {...makeDefaultDesign(),ref_cleared:true,aspect_ratio:"1x1",megapixels:1.048576} : current;
        options.onSave({...clean,studio});
        delete (node.properties.studioResults || {})[mode];
        delete (node.properties.studioCaptions || {})[mode];
        node._tsIdeoShowResult?.();
        result = false;
        render();
    }
    function render() {
        const oldEditCanvas = workspace.querySelector("canvas[data-edit-source]");
        paintEditFrame = null;
        disposeEditor();
        root.querySelector(".studio-settings")?.remove();
        header.replaceChildren();
        workspace.replaceChildren();
        root.style.setProperty("--ts-accent", prefs().accent || "#9a8cc7");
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
                result = !!job?.generation || (views[m] ?? false);
                render();
            }, m === mode).dataset.mode = m;
        qualitySliders();
        const preferences = button(header, "⚙", () => {
            if (settingsOpen) return dismissSettings();
            settingsOpen = true;
            settings();
            preferences.setAttribute("aria-expanded", "true");
        });
        preferences.classList.add("studio-preferences");
        preferences.setAttribute("aria-expanded", String(settingsOpen));
        preferences.title = preferences.ariaLabel = tr("settings");
        switcher(header, "Preview", !!prefs().preview, v => change({ preview: v }));
        const runButton = button(header, "▶ " + tr("run"), handle(() => job ? stop(job) : run()), true);
        runButton.classList.add("studio-run");
        runButton.disabled = submitting;
        const closeButton = button(header, "", close);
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
        if (mode !== "prompt") {
            button(tools, tr(mode === "edit" ? "source" : "layout"), () => { result = false; render(); }, !result);
            const b = button(tools, tr("result"), () => { result = true; render(); }, result);
            b.disabled = !saved;
        }
        if (node.inputs?.some(i => i.name === "image" && i.link != null) && mode !== "prompt")
            button(tools, tr("fromGraph"), () => run(false, true));
        if (mode === "designer" && !result && design().ref?.filename) {
            switcher(tools, tr("underlay"), !design().ref_hidden, visible => {
                disposeEditor();
                options.onSave({...design(), ref_hidden:!visible});
                render();
            });
        }
        const designActions = mode === "designer" ? document.createElement("section") : null;
        if (designActions) {
            if (result) button(designActions, tr("templates"), () => {
                result = false;
                render();
                editor?.browseTemplates();
            });
            designActions.className = "studio-design-actions";

            button(designActions, tr("recognize"), () => {
                if (source() || prefs().recognitionSource || node.inputs?.some(i => i.name === "image" && i.link != null)) run(true);
                else choose(ref => run(true, false, ref));
            });

        }
        const content = element(workspace, "div", null, "studio-content");
        if (mode === "designer" && !result) {
            editor = openIdeogramEditor(node, { design: design(), presets: options.presets, magicControl, formatControl,
                onCoverSelected: () => {
                    change({preview:false, enhance:false, seed:42});
                    header.querySelector(".studio-switch input").checked = false;
                    for (const input of root.querySelectorAll(".studio-magic input")) input.checked = false;
                },
                host: content, language: lang(), onSave: d => { options.onSave({ ...d, studio: stored() }); refreshQuality(); } });
            content.querySelector(".ts-ideoe-layers").append(designActions);
        }
        else {
            const stage = element(content, "div", null, "studio-stage");
            const side = element(content, "aside", null, "studio-inspector");
            if (designActions) side.append(designActions);
            if (mode === "edit")
                edit(stage, side, saved, oldEditCanvas);
            else if (result && job?.generation && job.mode === mode) {
                const img = element(stage, "img", null, "studio-live");
                if (frame) img.src = frame;
                else if (saved) img.src = view(saved);
            }
            else if (mode === "designer") {
                if (saved)
                    element(stage, "img").src = view(saved);
            }
            else {
                if (saved)
                    element(stage, "img").src = view(saved);
                else {
                    const paper = element(stage, "div", null, "studio-blank");
                    const ratio = canvasAspect();
                    const [w,h] = ratio.split("x").map(Number);
                    paper.style.setProperty("--paper-ratio", w / h);
                    element(paper, "span", tr("emptyCanvas"));
                    element(paper, "small", ratio.replace("x"," : "));
                }
            }
            if (mode === "prompt") promptFields(side);

        }
        status.textContent = saved?.filename || "";
        updateQueueControls();
    }
    function magicControl(parent) {
        switcher(parent, "Magic Prompt", !!prefs().enhance, v => {
            change({enhance:v});
            for (const input of root.querySelectorAll(".studio-magic input")) input.checked = v;
        });
        parent.lastElementChild.classList.add("studio-magic");
    }
    function referenceField(side, promptBox, key) {
        promptBox.dataset.references = key;
        const refs = element(side, "section", null, "studio-refs");
        refs.dataset.references = key;
        const file = element(refs, "input");
        file.type = "file";
        file.accept = "image/*";
        file.multiple = true;
        file.hidden = true;
        const add = button(refs, "+ " + tr("refs"), () => file.click());
        add.title = tr("dropRefs");
        element(refs, "small", tr("dropRefs"));
        file.onchange = handle(async () => {
            const added = await Promise.all([...file.files].map(upload));
            if (!added.length || !root.isConnected) return;
            change({[key]: [...(prefs()[key] || []), ...added]});
            render();
        });
        for (const [i, ref] of (prefs()[key] || []).entries()) {
            const tile = element(refs, "div", null, "studio-ref-tile");
            const crop = button(tile, "", () => openReferenceCrop({
                ref, view, upload, tr, parent:root,
                save: updated => {
                    const list = [...(prefs()[key] || [])];
                    if (list[i] !== ref) return;
                    list[i] = updated;
                    change({[key]:list});
                    render();
                }
            }));
            crop.title = crop.ariaLabel = tr("crop") + " · " + ref.filename;
            element(crop, "img", null, "studio-thumb").src = view(ref);
            element(crop, "span", "⌗", "studio-crop-icon");
            const del = button(tile, "×", () => {
                change({[key]: prefs()[key].filter((_, k) => k !== i)});
                render();
            });
            del.title = del.ariaLabel = tr("removeRef") + " " + (i + 1);

        }
    }
    function promptFields(side) {
        const promptBox = element(side, "label", null, "studio-section");
        element(promptBox, "strong", tr("text"));
        const field = element(promptBox, "textarea");
        field.value = options.getPrompt();
        field.oninput = () => options.setPrompt(field.value);
        magicControl(side);
        referenceField(side, promptBox, "promptReferences");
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
                element(tile, "span", isCustom ? "Custom" : value.replace("x", ":"));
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
    function edit(stage, side, saved, oldCanvas) {
        const ref = source();
        const sourceBox = element(side, "section", null, "studio-section");
        element(sourceBox, "strong", tr("source"));
        const pick = button(sourceBox, ref ? "" : tr("source"), () => choose(setSource));
        pick.ariaLabel = tr("source");
        if (ref) {
            element(pick, "img", null, "studio-thumb").src = view(ref);
            element(pick, "span", ref.filename, "studio-filename");
        }
        const instruction = element(side, "label", null, "studio-section");
        element(instruction, "strong", tr("instruction"));
        const field = element(instruction, "textarea");
        field.value = prefs().instruction || "";
        field.oninput = () => change({ instruction: field.value });
        magicControl(side);
        referenceField(side, instruction, "references");
        const maskBox = element(side, "section", null, "studio-section");
        maskBox.hidden = result;
        const tools = element(maskBox, "div", null, "studio-row");
        let tool = prefs().maskTool || "paint";
        for (const id of ["paint", "erase"]) {
            const b = button(tools, tr(id), () => {
                tool = id;
                change({maskTool:id});
                for (const item of tools.children) item.classList.toggle("active", item === b);
            }, tool === id);
        }
        const label = element(maskBox, "label");
        const slider = element(maskBox, "input");
        slider.type = "range";
        slider.ariaLabel = tr("brush");
        slider.min = 1;
        slider.max = 512;
        slider.value = prefs().brush || 48;
        const size = () => label.textContent = tr("brush") + " · " + slider.value + " px";
        size();
        slider.oninput = () => { change({ brush: Number(slider.value) }); size(); };
        button(maskBox, tr("clear"), () => { change({ strokes: [] }); render(); });
        if (!ref && !(result && saved)) {
            button(stage, tr("choose"), () => choose(setSource));
            return;
        }
        const sampling = result && job?.generation && job.mode === "edit";
        const sourceUrl = ref ? view(ref) : "";
        const surface = oldCanvas?.dataset.editSource === sourceUrl ? oldCanvas : document.createElement("canvas");
        surface.dataset.editSource = sourceUrl;
        surface.dataset.paintable = String(!result);
        surface.onpointerenter = surface.onpointerleave = surface.onpointerdown = surface.onpointermove = surface.onpointerup = surface.onpointercancel = null;
        stage.append(surface);
        const picture = new Image();
        surface._studioPicture = picture;
        picture.src = sampling ? sourceUrl : view(result && saved ? saved : ref);
        const ctx = surface.getContext("2d");
        const mask = document.createElement("canvas");
        const ink = mask.getContext("2d");
        const cursor = element(stage, "div", null, "studio-brush-cursor");
        cursor.hidden = true;
        function positionCursor(e) {
            if (result || !picture.naturalWidth) return;
            const rect = surface.getBoundingClientRect();
            const parent = stage.getBoundingClientRect();
            const diameter = Number(slider.value) * rect.width / surface.width;
            const x = e?.clientX ?? rect.left + rect.width / 2;
            const y = e?.clientY ?? rect.top + rect.height / 2;
            Object.assign(cursor.style, {width:diameter+"px", height:diameter+"px",
                left:(x-parent.left)+"px", top:(y-parent.top)+"px"});
            cursor.hidden = false;
        }
        let sizing = false;
        function previewSize() {
            sizing = true;
            positionCursor();
        }
        function endSizePreview() {
            if (sizing) cursor.hidden = true;
            sizing = false;
        }
        slider.onpointerdown = event => {
            slider.setPointerCapture(event.pointerId);
            previewSize();
        };
        slider.addEventListener("input", previewSize);
        slider.onlostpointercapture = slider.onpointercancel = slider.onpointerup =
            slider.onkeyup = slider.onblur = endSizePreview;
        let active = null, comparison = null, split = 1;
        function paint() {
            if (surface._studioPicture !== picture || !picture.naturalWidth || !surface.width)
                return;
            ctx.drawImage(picture, 0, 0, surface.width, surface.height);
            if (result) {
                if (comparison?.naturalWidth) {
                    ctx.save();
                    ctx.beginPath();
                    ctx.rect(0, 0, surface.width * split, surface.height);
                    ctx.clip();
                    ctx.drawImage(comparison, 0, 0, surface.width, surface.height);
                    ctx.restore();
                }
                return;
            }
            ink.clearRect(0, 0, mask.width, mask.height);
            for (const stroke of [...(prefs().strokes || []), ...(active ? [active] : [])]) {
                ink.globalCompositeOperation = stroke.tool === "erase" ? "destination-out" : "source-over";
                ink.strokeStyle = root.style.getPropertyValue("--ts-accent");
                ink.fillStyle = ink.strokeStyle;
                ink.lineWidth = stroke.size;
                ink.lineCap = "round";
                ink.lineJoin = "round";
                ink.beginPath();
                for (const [i, [x, y]] of stroke.points.entries()) {
                    if (i)
                        ink.lineTo(x * surface.width, y * surface.height);
                    else
                        ink.moveTo(x * surface.width, y * surface.height);
                }
                if (stroke.points.length === 1) {
                    const [x, y] = stroke.points[0];
                    ink.arc(x * surface.width, y * surface.height, stroke.size / 2, 0, Math.PI * 2);
                    ink.fill();
                }
                else
                    ink.stroke();
            }
            ctx.globalAlpha = .55;
            ctx.drawImage(mask, 0, 0);
            ctx.globalAlpha = 1;
        }
        let drewPreview = false;
        picture.onload = () => {
            if (!surface.isConnected || surface._studioPicture !== picture || (sampling && drewPreview)) return;
            surface.width = mask.width = picture.naturalWidth;
            surface.height = mask.height = picture.naturalHeight;
            surface.style.setProperty("--paper-ratio", surface.width / surface.height);
            surface.closest(".studio-compare")?.style.setProperty("--paper-ratio", surface.width / surface.height);
            paint();
            if (sizing) positionCursor();
        };
        if (sampling) {
            const currentJob = job;
            paintEditFrame = url => {
                const next = new Image();
                next.onload = () => {
                    if (job !== currentJob || frame !== url || !surface.isConnected || surface._studioPicture !== picture) return;
                    if (!picture.naturalWidth && !oldCanvas) {
                        surface.width = next.naturalWidth;
                        surface.height = next.naturalHeight;
                    }
                    drewPreview = true;
                    ctx.drawImage(next, 0, 0, surface.width, surface.height);
                };
                next.src = url;
            };
            if (frame) paintEditFrame(frame);
            return;
        }
        if (result && ref) {
            comparison = new Image();
            comparison.src = view(ref);
            split = .5;
            comparison.onload = paint;
            const frameBox = element(stage, "div", null, "studio-compare");
            frameBox.style.setProperty("--paper-ratio", surface.width / surface.height);
            frameBox.append(surface);
            const handle = element(frameBox, "div", null, "studio-compare-line");
            const grip = element(handle, "span");
            grip.setAttribute("aria-hidden", "true");
            grip.innerHTML = '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><path d="m8 8-4 4 4 4m8-8 4 4-4 4"/></svg>';
            const range = element(frameBox, "input");
            range.type = "range";
            range.value = 50;
            range.ariaLabel = tr("compare");
            range.oninput = () => {
                split = Number(range.value) / 100;
                frameBox.style.setProperty("--split", range.value + "%");
                paint();
            };
            return;
        }
        const point = event => {
            const rect = surface.getBoundingClientRect();
            const x = (event.clientX - rect.left) / rect.width;
            const y = (event.clientY - rect.top) / rect.height;
            return [Math.max(0, Math.min(1, x)), Math.max(0, Math.min(1, y))];
        };
        function extendStroke(event) {
            const next = point(event), previous = active.points.at(-1);
            if (next[0] !== previous[0] || next[1] !== previous[1]) active.points.push(next);
        }
        surface.onpointerdown = event => {
            if (event.button !== 0 || !event.isPrimary) return;
            surface.setPointerCapture(event.pointerId);
            positionCursor(event);
            active = {tool, size: Number(slider.value), points: [point(event)]};
            paint();
        };
        surface.onpointermove = event => {
            positionCursor(event);
            if (!active || !event.isPrimary) return;
            extendStroke(event);
            paint();
        };
        surface.onpointerenter = positionCursor;
        surface.onpointerleave = () => { cursor.hidden = true; };
        surface.onpointerup = event => {
            if (!active || !event.isPrimary) return;
            extendStroke(event);
            change({strokes: [...(prefs().strokes || []), active]});
            active = null;
            paint();
        };
        surface.onpointercancel = () => {
            active = null;
            paint();
        };
    }
    workspace.ondragover = e => { e.preventDefault(); };
    workspace.addEventListener("drop", handle(async (e) => {
        e.preventDefault();
        e.stopPropagation();
        const dropRect = workspace.querySelector(".ts-ideoe-artboard")?.getBoundingClientRect(), dropX = e.clientX, dropY = e.clientY;
        const refsTarget = e.target.closest("[data-references]");
        const dropMode = mode;
        const files = await droppedFiles(e.dataTransfer);
        const imported = [];
        for (const f of files) {
            if (!f.type.startsWith("image/"))
                throw Error(tr("invalid"));
            imported.push(await upload(f));
        }
        if (!imported.length || !root.isConnected || mode !== dropMode)
            return;
        disposeEditor();
        if (mode === "prompt" || refsTarget) {
            const key = mode === "prompt" ? "promptReferences" : "references";
            change({[key]: [...(prefs()[key] || []), ...imported]});
        }
        else if (mode === "edit") {
            change({ source: imported[0], strokes: [], references: [...(prefs().references || []), ...imported.slice(1)] });
        }
        else if (mode === "designer") {
            const art = workspace.querySelector(".ts-ideoe-artboard")?.getBoundingClientRect() || dropRect;
            const x = art ? Math.max(0, Math.min(.55, (dropX - art.left) / art.width)) : .08;
            const y = art ? Math.max(0, Math.min(.55, (dropY - art.top) / art.height)) : .1;
            const blocks = imported.map((asset, i) => ({ id: makeBlockId(), type: "obj", asset, desc: asset.filename, rect: { x: Math.min(.55, x + .025 * (i % 8)), y: Math.min(.55, y + .025 * (i % 8)), w: .45, h: .45 } }));
            options.onSave({ ...design(), blocks: [...design().blocks, ...blocks], ref: design().ref, studio: { ...stored(), recognitionSource: imported[0] } });
        }
        result = false;
        render();
    }), true);
    assets.hidden = true;
    render();
    syncQueue();
}


