import {roundPixel} from "./_geometry.js";
import {button, element} from "./_studio_dom.js";

export function renderEditCanvas(stage, {
    ref, saved, oldCanvas, slider, showResult, sampling, initialFrame,
    tr, view, prefs, accent, acceptsImageDrop, chooseSource, onStroke, setMasked,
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
    // Only inspect the painted bounds, in strips, after erasing. A click
    // with the smallest brush still selects one full source pixel.
    let bounds = null;
    surface.hasMaskInk = () => {
        if (showResult || !picture.naturalWidth) return undefined;
        if (!bounds) return false;
        const [left, top, right, bottom] = bounds;
        for (let y = top; y < bottom; y += 64) {
            const rgba = ink.getImageData(left, y, right-left, Math.min(64, bottom-y)).data;
            for (let a = 3; a < rgba.length; a += 4) if (rgba[a] >= 128) return true;
        }
        return false;
    };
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
        ctx.clearRect(0, 0, surface.width, surface.height);
        ctx.drawImage(picture, 0, 0, surface.width, surface.height);
        if (showResult) {
            if (comparison?.naturalWidth) {
                ctx.save();
                ctx.beginPath();
                ctx.rect(0, 0, Math.round(surface.width * split), surface.height);
                ctx.clip();
                ctx.clearRect(0, 0, surface.width, surface.height);
                ctx.drawImage(comparison, 0, 0, surface.width, surface.height);
                ctx.restore();
            }
            return;
        }
        ink.clearRect(0, 0, mask.width, mask.height);
        bounds = null;
        const strokes = prefs().strokes || [];
        for (const stroke of strokes) drawStroke(stroke);
        const hasInk = strokes.at(-1)?.tool === "erase" ? surface.hasMaskInk() : !!bounds;
        if (!hasInk && strokes.length) resetInk();
        setMasked(hasInk);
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
        split = .5;
        comparison.onload = paint;
        comparison.src = view(ref);
        const frameBox = element(stage, "div", null, "studio-compare");
        frameBox.style.setProperty("--paper-ratio", surface.width / surface.height);
        frameBox.append(surface);
        const handle = element(frameBox, "div", null, "studio-compare-line");
        const grip = element(handle, "span");
        grip.setAttribute("aria-hidden", "true");
        grip.innerHTML = '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><path d="m8 8-4 4 4 4m8-8 4 4-4 4"/></svg>';
        const range = element(frameBox, "input");
        range.type = "range";
        range.step = "any";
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
            range.valueAsNumber = drag.start + (event.clientX - drag.x) * 100 / frameBox.getBoundingClientRect().width;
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
    // The mask is the backing store. Rebuild only on load or cancellation.
    function resetInk() {
        bounds = null;
        ink.clearRect(0, 0, mask.width, mask.height);
        onStroke(null, false);
    }
    function drawStroke(stroke) {
        const points = stroke.points;
        if (!points.length) return;
        ink.globalCompositeOperation = stroke.tool === "erase" ? "destination-out" : "source-over";
        ink.strokeStyle = ink.fillStyle = accent();
        ink.lineWidth = stroke.size;
        ink.lineJoin = ink.lineCap = "round";
        if (stroke.tool !== "erase") {
            bounds ??= [mask.width,mask.height,0,0];
            const pad = Math.ceil(stroke.size / 2) + 2;
            for (const [x,y] of points) {
                const px = Math.round(x * mask.width), py = Math.round(y * mask.height);
                bounds[0] = Math.max(0, Math.min(bounds[0],px-pad));
                bounds[1] = Math.max(0, Math.min(bounds[1],py-pad));
                bounds[2] = Math.min(mask.width, Math.max(bounds[2],px+pad));
                bounds[3] = Math.min(mask.height, Math.max(bounds[3],py+pad));
            }
        }
        ink.beginPath();
        if (stroke.size === 1) {
            for (const [x,y] of points) {
                const px = roundPixel(x * (mask.width-1)), py = roundPixel(y * (mask.height-1));
                ink.fillRect(px,py,1,1);
                ink.lineTo(px+.5,py+.5);
            }
            if (points.length > 1) ink.stroke();
        } else if (points.length === 1) {
            const [x,y] = points[0];
            ink.arc(x * mask.width, y * mask.height, stroke.size / 2, 0, Math.PI * 2);
            ink.fill();
        } else {
            for (const [x,y] of points) ink.lineTo(x * mask.width, y * mask.height);
            ink.stroke();
        }
    }
    let dirty, frame;
    function flushInk() {
        frame = null;
        const rect = dirty;
        dirty = null;
        if (!rect || surface._studioPicture !== picture || !surface.isConnected) return;
        const [x,y,right,bottom] = rect;
        const box = [x,y,right-x,bottom-y];
        if (box[2] <= 0 || box[3] <= 0) return;
        ctx.clearRect(...box);
        ctx.drawImage(picture, ...box, ...box);
        ctx.globalAlpha = .55;
        ctx.drawImage(mask, ...box, ...box);
        ctx.globalAlpha = 1;
    }
    function appendInk() {
        const points = active.points.slice(-2);
        drawStroke({...active, points});
        const r = Math.ceil(active.size / 2) + 2;
        dirty ??= [mask.width,mask.height,0,0];
        for (const [x,y] of points) {
            const cx = Math.round(x * mask.width), cy = Math.round(y * mask.height);
            dirty[0] = Math.max(0, Math.min(dirty[0],cx-r));
            dirty[1] = Math.max(0, Math.min(dirty[1],cy-r));
            dirty[2] = Math.min(mask.width, Math.max(dirty[2],cx+r));
            dirty[3] = Math.min(mask.height, Math.max(dirty[3],cy+r));
        }
        frame ??= requestAnimationFrame(flushInk);
    }
    function extendStroke(event) {
        const next = point(event), previous = active.points.at(-1);
        if (next[0] !== previous[0] || next[1] !== previous[1]) {
            active.points.push(next);
            appendInk();
        }
    }
    surface.onpointerdown = event => {
        if (event.button !== 0 || !event.isPrimary || !picture.naturalWidth) return;
        surface.setPointerCapture(event.pointerId);
        positionCursor(event);
        active = {tool:prefs().maskTool || "paint", size:Number(slider.value), points:[point(event)]};
        appendInk();
        if (active.tool !== "erase") setMasked(true);
    };
    surface.onpointermove = event => {
        positionCursor(event);
        if (!active || !event.isPrimary) return;
        extendStroke(event);
    };
    surface.onpointerenter = positionCursor;
    surface.onpointerleave = () => { cursor.hidden = true; };
    surface.onpointerup = event => {
        if (!active || !event.isPrimary) return;
        extendStroke(event);
        const hasInk = active.tool !== "erase" || surface.hasMaskInk();
        if (hasInk) onStroke(active, true);
        else resetInk();
        setMasked(hasInk);
        active = null;
    };
    surface.onpointercancel = () => {
        active = null;
        paint();
    };
}
