import {button, element} from "./_studio_dom.js";

export function renderEditCanvas(stage, {
    ref, saved, oldCanvas, slider, showResult, sampling, initialFrame,
    tr, view, prefs, accent, acceptsImageDrop, chooseSource, onStroke,
}) {
    stage.dataset.dropAction = "edit-source";
    stage.ondragover = e => {
        if (acceptsImageDrop(e.dataTransfer))
            stage.classList.add("studio-drop-active");
    };
    stage.ondragleave = e => {
        if (!stage.contains(e.relatedTarget)) stage.classList.remove("studio-drop-active");
    };
    slider.oninput = slider.onpointerdown = slider.onlostpointercapture = slider.onpointercancel =
        slider.onpointerup = slider.onkeyup = slider.onblur = null;
    if (!ref && !(showResult && (saved || sampling))) {
        const blank = element(stage, "div", null, "studio-edit-drop");
        element(blank, "span", tr("dropSource"));
        button(blank, tr("choose"), chooseSource);
        return;
    }
    const sourceUrl = ref ? view(ref) : "";
    const surface = oldCanvas?.dataset.editSource === sourceUrl ? oldCanvas : document.createElement("canvas");
    surface.dataset.editSource = sourceUrl;
    surface.dataset.paintable = String(!showResult);
    surface.onpointerenter = surface.onpointerleave = surface.onpointerdown = surface.onpointermove = surface.onpointerup = surface.onpointercancel = null;
    stage.append(surface);
    const picture = new Image();
    surface._studioPicture = picture;
    const pictureUrl = showResult && !sampling && saved ? view(saved) : sourceUrl;
    const ctx = surface.getContext("2d");
    const mask = document.createElement("canvas");
    const ink = mask.getContext("2d");
    const cursor = element(stage, "div", null, "studio-brush-cursor");
    cursor.hidden = true;
    function positionCursor(e) {
        if (showResult || !picture.naturalWidth) return;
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
    slider.oninput = previewSize;
    slider.onlostpointercapture = slider.onpointercancel = slider.onpointerup =
        slider.onkeyup = slider.onblur = endSizePreview;
    let active = null, comparison = null, split = 1;
    function paint() {
        if (surface._studioPicture !== picture || !picture.naturalWidth || !surface.width)
            return;
        ctx.drawImage(picture, 0, 0, surface.width, surface.height);
        if (showResult) {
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
            ink.strokeStyle = accent();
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
    if (pictureUrl) picture.src = pictureUrl;
    if (sampling) {
        let latestUrl;
        const paintFrame = url => {
            latestUrl = url;
            const next = new Image();
            next.onload = () => {
                if (latestUrl !== url || !surface.isConnected || surface._studioPicture !== picture) return;
                if (!picture.naturalWidth && !oldCanvas) {
                    surface.width = next.naturalWidth;
                    surface.height = next.naturalHeight;
                    surface.style.setProperty("--paper-ratio", surface.width / surface.height);
                }
                drewPreview = true;
                ctx.drawImage(next, 0, 0, surface.width, surface.height);
            };
            next.src = url;
        };
        if (initialFrame) paintFrame(initialFrame);
        return paintFrame;
    }
    if (showResult && ref) {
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
        function updateSplit() {
            split = Number(range.value) / 100;
            frameBox.style.setProperty("--split", range.value + "%");
            paint();
        }
        range.oninput = updateSplit;
        let drag;
        handle.onpointerdown = event => {
            if (!event.isPrimary || event.button !== 0) return;
            event.preventDefault();
            range.focus({preventScroll:true});
            drag = {x:event.clientX, start:range.valueAsNumber};
            handle.setPointerCapture(event.pointerId);
            frameBox.classList.add("is-dragging");
        };
        handle.onpointermove = event => {
            if (!drag || !handle.hasPointerCapture(event.pointerId)) return;
            range.valueAsNumber = drag.start + (event.clientX - drag.x) * 100 / frameBox.clientWidth;
            updateSplit();
        };
        handle.onlostpointercapture = () => {
            drag = null;
            frameBox.classList.remove("is-dragging");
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
        if (event.button !== 0 || !event.isPrimary || !picture.naturalWidth) return;
        surface.setPointerCapture(event.pointerId);
        positionCursor(event);
        active = {tool:prefs().maskTool || "paint", size:Number(slider.value), points:[point(event)]};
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
        onStroke(active);
        active = null;
        paint();
    };
    surface.onpointercancel = () => {
        active = null;
        paint();
    };
}
