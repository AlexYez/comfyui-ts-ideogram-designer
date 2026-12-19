// Queue state belongs to one open studio. A user can switch modes during a fetch.
export function studioQueue({api, jobs, node, root, currentMode, finish, refreshCurrentView, updateQueueControls}) {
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
                    if (currentMode() === item.mode) refreshCurrentView();
                }
            }
            if (root.isConnected) updateQueueControls();
        } catch { /* Reconcile after the next successful server response. */ }
        finally { syncing = false; }
    }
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
    return {syncQueue, stop};
}
