export function openReferenceCrop({ref, view, upload, tr, parent, save}) {
    const source = ref.cropSource || ref;
    const dialog = document.createElement("dialog");
    dialog.className = "studio-crop-dialog";
    dialog.ariaLabel = tr("crop");
    const add = (host, tag, text) => {
        const node = document.createElement(tag);
        if (text) node.textContent = text;
        host.append(node);
        return node;
    };
    add(dialog, "strong", tr("crop"));
    add(dialog, "small", tr("cropHint"));
    const area = add(dialog, "div");
    area.className = "studio-crop-area";
    const image = add(area, "img");
    image.draggable = false;
    const outline = add(area, "div");
    const numbers = add(dialog, "div");
    numbers.className = "studio-crop-values";
    const fields = ["X", "Y", "↔ px", "↕ px"].map(name => {
        const label = add(numbers, "label", name);
        const input = add(label, "input");
        input.type = "number";
        return input;
    });
    const error = add(dialog, "small");
    error.setAttribute("role", "alert");
    const actions = add(dialog, "footer");
    const cancel = add(actions, "button", tr("cancelCrop"));
    const apply = add(actions, "button", tr("saveCrop"));
    apply.disabled = true;
    cancel.onclick = () => dialog.close();
    dialog.onclose = () => dialog.remove();
    parent.append(dialog);
    dialog.showModal();
    let w, h, rect, anchor;
    const clamp = (n, low, high) => Math.max(low, Math.min(high, Math.round(n)));
    function select(x, y, width, height) {
        x = clamp(x, 0, w - 1);
        y = clamp(y, 0, h - 1);
        rect = [x, y, clamp(width, 1, w - x), clamp(height, 1, h - y)];
        fields.forEach((f, i) => { f.value = rect[i]; });
        Object.assign(outline.style, {left:x/w*100+"%", top:y/h*100+"%", width:rect[2]/w*100+"%", height:rect[3]/h*100+"%"});
    }
    function coords(e) {
        const box = image.getBoundingClientRect();
        return [clamp((e.clientX-box.left)*w/box.width,0,w),clamp((e.clientY-box.top)*h/box.height,0,h)];
    }
    image.onload = () => {
        w = image.naturalWidth;
        h = image.naturalHeight;
        select(...(ref.cropRect || [0,0,w,h]));
        apply.disabled = false;
    };
    image.onerror = () => { error.textContent = tr("invalid"); };
    image.src = view(source);
    area.onpointerdown = e => {
        if (!w || e.button !== 0) return;
        e.preventDefault();
        anchor = coords(e);
        area.setPointerCapture(e.pointerId);
    };
    area.onpointermove = e => {
        if (!anchor) return;
        const [x,y] = coords(e);
        select(Math.min(anchor[0],x),Math.min(anchor[1],y),Math.abs(anchor[0]-x),Math.abs(anchor[1]-y));
    };
    area.onlostpointercapture = () => { anchor = null; };
    for (const field of fields) field.onchange = () => select(...fields.map(f => Number(f.value)));
    apply.onclick = async () => {
        apply.disabled = true;
        try {
            const selection = [...rect];
            const canvas = document.createElement("canvas");
            canvas.width = selection[2];
            canvas.height = selection[3];
            canvas.getContext("2d").drawImage(image, ...selection, 0, 0, canvas.width, canvas.height);
            const blob = await new Promise(resolve => canvas.toBlob(resolve, "image/png"));
            if (!blob) throw Error(tr("invalid"));
            const result = await upload(new File([blob], "crop-" + crypto.randomUUID() + ".png", {type:"image/png"}));
            if (dialog.open) { save({...result, cropSource:source, cropRect:selection}); dialog.close(); }
        } catch (e) { error.textContent = e.message; apply.disabled = false; }
    };
}
