// UI-only state. Each studio node owns its own snapshots outside the workflow.
export function inspectorFields(panel) {
    const fields = new Map();
    for (const field of panel.querySelectorAll("textarea, [data-prompt-tags], input:not([type=file]), select, button, summary")) {
        const scope = field.closest("[data-inspector-scope]")?.dataset.inspectorScope || "";
        const key = scope + "/" + (field.dataset.inspectorKey || field.dataset.tip || field.ariaLabel ||
            field.closest("[data-key]")?.dataset.key || field.name || field.tagName + ":" + (field.type || ""));
        let unique = key;
        for (let i = 2; fields.has(unique); i++) unique = key + ":" + i;
        fields.set(unique, field);
    }
    return fields;
}

export function rememberFields(panel, state, focused = document.activeElement) {
    for (const [key, field] of inspectorFields(panel)) {
        if ((field.tagName === "TEXTAREA" || field.hasAttribute("data-prompt-tags")) && field.style.height) state.heights.set(key, field.style.height);
        if (field === focused) {
            state.focus = key;
            state.selection = field.selectionStart != null ? [field.selectionStart, field.selectionEnd, field.selectionDirection] : null;
        }
    }
}

export function restoreFields(panel, state, focus) {
    const fields = inspectorFields(panel);
    for (const [key, field] of fields) {
        if (state.heights.has(key)) field.style.height = state.heights.get(key);
    }
    const target = fields.get(state.focus);
    if (focus && target?.getClientRects().length && !target.disabled) {
        const selection = state.selection;
        target.focus({preventScroll:true});
        if (selection && target.setSelectionRange) target.setSelectionRange(...selection);
    }
}
