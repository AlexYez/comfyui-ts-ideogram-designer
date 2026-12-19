export const promptTagMime = "application/x-timesaver-prompt-tag";
export const promptReferenceMime = "application/x-timesaver-prompt-reference";
const lineEnd = "\u200B";

export function attachPromptTags(field, label, referenceCount, firstReference = 1, characters = []) {
    field.contentEditable = "plaintext-only";
    field.dataset.promptTags = "";
    field.setAttribute("role", "textbox");
    field.setAttribute("aria-multiline", "true");
    field.ariaLabel = label;
    const hasReference = slot => Number.isInteger(slot) && slot >= firstReference && slot < firstReference + referenceCount;
    const characterNumbers = new Set(characters);
    field.updateReferences = (count, numbers, value) => {
        const focused = document.activeElement === field;
        if (focused) rememberSelection();
        referenceCount = count;
        characterNumbers.clear();
        for (const number of numbers) characterNumbers.add(number);
        render(value);
        if (focused && position) field.setSelectionRange(...position);
    };
    const referenceMatches = value => [...value.matchAll(/\bimage ([1-5])\b|@(?:Reference|Референс|Character|Персонаж|Product|Предмет) (\d+)\b/giu)]
        .filter(match => match[1] ? hasReference(Number(match[1])) : characterNumbers.has(Number(match[2])));

    function render(value) {
        const nodes = [];
        let start = 0;
        for (const match of referenceMatches(value)) {
            nodes.push(document.createTextNode(value.slice(start, match.index)));
            const tag = document.createElement("span");
            tag.className = "studio-prompt-tag";
            tag.contentEditable = "false";
            tag.draggable = true;
            tag.textContent = match[0];
            nodes.push(tag);
            start = match.index + match[0].length;
        }
        nodes.push(document.createTextNode(value.slice(start) + (value.endsWith("\n") ? lineEnd : "")));
        field.replaceChildren(...nodes);
    }

    function offset(node, index) {
        const range = document.createRange();
        range.selectNodeContents(field);
        range.setEnd(node, index);
        return range.toString().replaceAll(lineEnd, "").length;
    }
    let position = null;
    function rememberSelection() {
        const selection = document.getSelection();
        if (!selection.rangeCount || !field.contains(selection.anchorNode) || !field.contains(selection.focusNode)) return;
        const range = selection.getRangeAt(0);
        position = [offset(range.startContainer, range.startOffset), offset(range.endContainer, range.endOffset)];
    }
    function pointAt(index) {
        for (const node of field.childNodes) {
            const length = node.textContent.length;
            if (node.nodeType === Node.TEXT_NODE && index <= length) return [node, index];
            if (index < length) return [field, [...field.childNodes].indexOf(node)];
            index -= length;
        }
        return [field, field.childNodes.length];
    }
    field.setSelectionRange = (start, end) => {
        const range = document.createRange();
        range.setStart(...pointAt(start));
        range.setEnd(...pointAt(end));
        document.getSelection().removeAllRanges();
        document.getSelection().addRange(range);
        position = [start, end];
    };
    function focusAt(index) {
        field.focus({preventScroll:true});
        field.setSelectionRange(index, index);
    }
    Object.defineProperties(field, {
        value: {
            get: () => field.childNodes.length === 1 && field.firstChild.nodeName === "BR"
                ? "" : field.innerText.replaceAll(lineEnd, ""),
            set: value => { render(value); position = null; }
        },
        selectionStart: {get: () => { rememberSelection(); return position?.[0]; }},
        selectionEnd: {get: () => { rememberSelection(); return position?.[1]; }}
    });
    field.addEventListener("input", rememberSelection);
    field.addEventListener("keyup", rememberSelection);
    field.addEventListener("pointerup", rememberSelection);
    field.addEventListener("blur", () => {
        rememberSelection();
        const value = field.value;
        const expected = referenceMatches(value);
        const actual = field.querySelectorAll(".studio-prompt-tag");
        if (actual.length !== expected.length || expected.some((match, index) => actual[index].textContent !== match[0]))
            render(value);
    });
    const word = /[\p{L}\p{N}_]/u;
    function insert(value, token, start, end) {
        const before = /[\p{L}\p{N}_.,;:!?»)]/u.test(value[start - 1] || "") ? " " : "";
        const after = word.test(value[end] || "") ? " " : "";
        render(value.slice(0, start) + before + token + after + value.slice(end));
        focusAt(start + before.length + token.length + after.length);
        field.dispatchEvent(new Event("input", {bubbles:true}));
    }
    field.insertReference = token => {
        const value = field.value;
        const [start, end] = position || [value.length, value.length];
        insert(value, token, start, end);
    };
    field.addEventListener("beforeinput", event => {
        if (!["insertParagraph", "insertLineBreak", "insertFromPaste"].includes(event.inputType)) return;
        const text = event.inputType === "insertFromPaste" ? event.dataTransfer?.getData("text/plain") : "\n";
        if (text == null) return;
        event.preventDefault();
        rememberSelection();
        const value = field.value;
        const [start, end] = position || [value.length, value.length];
        render(value.slice(0, start) + text + value.slice(end));
        focusAt(start + text.length);
        field.dispatchEvent(new Event("input", {bubbles:true}));
    });
    let dragged;
    field.addEventListener("dragstart", event => {
        const tag = event.target.closest(".studio-prompt-tag");
        if (!tag) return;
        const index = [...field.childNodes].indexOf(tag);
        dragged = {start:offset(field, index), token:tag.textContent};
        event.dataTransfer.setData(promptTagMime, tag.textContent);
        event.dataTransfer.effectAllowed = "move";
    });
    field.addEventListener("dragover", event => {
        const fromThumbnail = event.dataTransfer.types.includes(promptReferenceMime);
        const fromText = dragged && event.dataTransfer.types.includes(promptTagMime);
        if (!fromThumbnail && !fromText) return;
        event.preventDefault();
        event.dataTransfer.dropEffect = fromThumbnail ? "copy" : "move";
    });
    field.addEventListener("drop", event => {
        const fromThumbnail = event.dataTransfer.types.includes(promptReferenceMime);
        if (!fromThumbnail && (!dragged || !event.dataTransfer.types.includes(promptTagMime))) return;
        event.preventDefault();
        const point = document.caretRangeFromPoint(event.clientX, event.clientY);
        const value = field.value;
        const hoveredTag = document.elementFromPoint(event.clientX, event.clientY)?.closest(".studio-prompt-tag");
        let destination = point && field.contains(point.startContainer) ? offset(point.startContainer, point.startOffset) : value.length;
        if (hoveredTag?.parentElement === field) {
            const rect = hoveredTag.getBoundingClientRect();
            const index = [...field.childNodes].indexOf(hoveredTag);
            destination = offset(field, index) + (event.clientX > rect.left + rect.width / 2 ? hoveredTag.textContent.length : 0);
        }
        if (fromThumbnail) {
            const payload = event.dataTransfer.getData(promptReferenceMime);
            const token = /^\d+$/.test(payload) ? "image " + payload : payload;
            if (referenceMatches(token).some(match => match[0] === token))
                insert(value, token, destination, destination);
            return;
        }
        const {start, token} = dragged;
        const end = start + token.length;
        dragged = null;
        if (destination >= start && destination <= end) return;
        const removeEnd = end + Number(value[end] === " " && (start === 0 || value[start - 1] === " "));
        const newPosition = destination < start ? destination : Math.max(start, destination - (removeEnd - start));
        const remaining = value.slice(0, start) + value.slice(removeEnd);
        insert(remaining, token, newPosition, newPosition);
    });
    field.addEventListener("dragend", () => { dragged = null; });
    return field;
}
