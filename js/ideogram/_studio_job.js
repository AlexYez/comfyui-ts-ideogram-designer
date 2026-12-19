export const profilesConfig = {
    fast: {label:"Fast", min:2, max:8, initial:3},
    standard: {label:"Standard", min:4, max:16, initial:12},
};
export function stepsFor(settings, quality) {
    const {min, max, initial} = profilesConfig[quality];
    const value = settings[quality + "Steps"];
    return Number.isInteger(value) ? Math.max(min, Math.min(max, value)) : initial;
}
export function qualityOf(settings) {
    if (settings.quality === "preview") return "fast";
    return settings.quality ?? (settings.preview ? "fast" : "standard");
}

export function hasLayout(work) {
    return !!(work.blocks?.length || work.layout_id || work.background_image || work.background || work.background_palette?.length || work.style?.preset_id);
}

// Only the executable graph is pruned. The PNG workflow keeps both model branches.
export function prepareSubmission(output, workflow, {
    nodeId, work, runMode, quality, prompt, hasSource, recognition,
    readSource, recognitionAsset, enhance, tr,
}) {
    const id = String(nodeId), target = output[id];
    if (!target)
        throw Error(tr("connect"));
    if (recognition && (!target.inputs.canvas_clip || (!recognitionAsset && !hasSource && !work.studio.recognitionSource && !target.inputs.image)))
        throw Error(tr("need"));
    if (recognition || readSource || quality !== "fast") delete target.inputs.fast_model;
    if (runMode === "designer" && (hasLayout(work) || !enhance)) delete target.inputs.magic_clip;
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
    return { output: graph, workflow };
}
