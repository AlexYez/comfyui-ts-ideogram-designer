export function element(parent, tag, text, cls) {
    const item = document.createElement(tag);
    if (text)
        item.textContent = text;
    if (cls)
        item.className = cls;
    parent.append(item);
    return item;
}
export function button(parent, text, action, active = false) {
    const b = element(parent, "button", text, "ts-ui-btn");
    b.type = "button";
    b.classList.toggle("active", active);
    b.onclick = action;
    return b;
}

// Share track fill between the header, brush and sampling settings.
export function syncSlider(input) {
    const min = Number(input.min);
    const span = Number(input.max) - min;
    input.classList.add("studio-slider");
    input.style.setProperty("--fill", (span > 0 ? 100 * (input.valueAsNumber - min) / span : 0) + "%");
}
