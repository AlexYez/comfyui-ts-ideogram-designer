import {aspectToRatio, clamp, LAYOUT_BRIEFS, localizeBriefHld} from "./_ideogram_shared.js";

export function templateAspect(layout) {
    if (!Object.hasOwn(LAYOUT_BRIEFS, layout.id)) return layout.aspect_ratio;
    return layout.id === "youtube_thumbnail" ? "16x9" : "1x1";
}

function box(cx, cy, width, height) {
    const round = n => Math.round(n * 1e6) / 1e6;
    const w = round(clamp(width, .001, 1)), h = round(clamp(height, .001, 1));
    return {x:round(clamp(cx - w / 2, 0, 1 - w)), y:round(clamp(cy - h / 2, 0, 1 - h)), w, h};
}

// Keep rigid objects, prices and bylines proportional. Let longer headlines
// use some of the extra space to wrap. Never enlarge past the original slot.
function fit(block, r, scale) {
    if (scale === 1 || block.role === "section_artwork") return {...r};
    const bleed = block.type === "obj" && !block.asset && r.w >= .86 && r.h >= .8;
    if (bleed) return {...r};
    const flexible = block.type === "text" && !["price", "author", "artist"].includes(block.role);
    const k = flexible ? .55 : 1;
    const w = r.w * Math.min(1, scale ** -k);
    const h = r.h * Math.min(1, scale ** k);
    // Keep an edge alignment for off-centre copy, and a centre alignment for logos.
    const anchor = (start, size) => size >= .9 ? .5 : clamp(start / (1 - size), 0, 1);
    const ax = anchor(r.x, r.w), ay = anchor(r.y, r.h);
    return box(r.x + (r.w - w) * ax + w / 2, r.y + (r.h - h) * ay + h / 2, w, h);
}

function arrange(work, frame, aspect) {
    const ratio = aspectToRatio(aspect);
    const scale = ratio / aspectToRatio(frame.aspect);
    const manual = !Object.hasOwn(LAYOUT_BRIEFS, frame.layout);
    const slots = work.blocks.map((block, i) => {
        const rect = frame.rects[i];
        if (!manual || scale === 1 || block.type !== "obj") return fit(block, rect, scale);
        // Keep a placed photo proportional to the short edge across rotations.
        const original = aspectToRatio(frame.aspect);
        const factor = Math.min(1, ratio) / Math.min(1, original);
        const zoom = Math.min(factor, scale / rect.w, 1 / rect.h);
        return box(rect.x + rect.w/2, rect.y + rect.h/2, rect.w * zoom / scale, rect.h * zoom);
    });
    if (scale === 1 || !frame.original) return slots;
    const roles = new Map(work.blocks.map((b, i) => [b.role, i]));
    const has = (...keys) => keys.every(key => roles.has(key));
    const set = (key, rect) => { slots[roles.get(key)] = rect; };
    const get = key => frame.rects[roles.get(key)];
    if (work.layout_id === "product_card" && has("product","name","price")) {
        const price = get("price");
        const side = ratio >= 1.35;
        const x = side ? .53 : .1;
        const span = side ? .42 : .8;
        const h = Math.min(.09, price.h * ratio);
        const w = price.w / price.h * h / ratio;
        const right = price.x > .3;
        set("price", box(right ? x + span - w/2 : x + w/2, side ? .61 : .85, w, h));
        if (side) {
            const product = get("product");
            const w = Math.min(.43, .76 * product.w / product.h / ratio);
            set("product", box(.265, .5, w, w * ratio * product.h / product.w));
            set("name", box(.74, .39, span, .19));
        }
    }
    if (work.layout_id === "web_banner" && ratio < .8 && has("product","headline","subtitle","cta")) {
        set("product", box(.5, .28, .8, .44));
        set("headline", box(.5, .61, .86, .14));
        set("subtitle", box(.5, .76, .78, .09));
        set("cta", box(.5, .89, .44, .07));
    }
    return slots;
}

function matches(work, frame) {
    if (!frame || frame.layout !== work.layout_id || frame.ids?.length !== work.blocks.length ||
        !work.blocks.every((b,i) => frame.ids[i] === b.id && frame.rects?.[i])) return false;
    const expected = arrange(work, frame, work.aspect_ratio);
    return work.blocks.every((b,i) => ["x","y","w","h"].every(k => Math.abs(b.rect[k] - expected[i][k]) < 1e-6));
}

function originalSlots(work) {
    const brief = LAYOUT_BRIEFS[work.layout_id].find(b => b.v === work.hld_brief_v);
    if (!brief || work.aspect_ratio !== templateAspect({id:work.layout_id})) return false;
    const parts = [...(brief.objects || []), ...(brief.texts || [])];
    return parts.length === work.blocks.length && work.blocks.every(block => {
        const slot = parts.find(p => p.role === block.role)?.rect;
        return slot && ["x", "y", "w", "h"].every(k => slot[k] === block.rect[k]);
    });
}

function videoDescription(work, aspect) {
    if (work.layout_id !== "youtube_thumbnail") return;
    const brief = LAYOUT_BRIEFS.youtube_thumbnail.find(b => b.v === work.hld_brief_v);
    if (!brief) return;
    const orient = (text, value) => {
        const ratio = aspectToRatio(value);
        return ratio > 1 ? text : text.replace(/widescreen/gi, ratio < 1 ? "vertical" : "square");
    };
    const prompt = work.separate_scene && brief.scene || localizeBriefHld(brief, work.language, brief.background);
    if (work.high_level_description === orient(prompt, work.aspect_ratio)) {
        work.high_level_description = work.hld_template_prompt = orient(prompt, aspect);
    }
    const background = work.separate_scene ? brief.sceneBackground : brief.background;
    if (background && work.hld_template_background === orient(background, work.aspect_ratio)) {
        if (!work.background_explicit && work.background === work.hld_template_background)
            work.background = orient(background, aspect);
        work.hld_template_background = orient(background, aspect);
    }
}

export function changeLayoutAspect(work, aspect) {
    if (aspect === work.aspect_ratio) return;
    if (work.blocks.length) {
        // A manual move or layer change establishes a new baseline. Repeated
        // format switches, including after reloading the workflow, never compound.
        if (!matches(work, work.formatFrame)) {
            work.formatFrame = {
                aspect:work.aspect_ratio, layout:work.layout_id,
                ids:work.blocks.map(b => b.id), rects:work.blocks.map(b => ({...b.rect})),
                original:!work.formatFrame && Object.hasOwn(LAYOUT_BRIEFS, work.layout_id) && (!!work.catalogArtwork || originalSlots(work)),
            };
        }
        const rects = arrange(work, work.formatFrame, aspect);
        work.blocks.forEach((b,i) => { b.rect = rects[i]; });
        videoDescription(work, aspect);
    }
    if (work.formatFrame?.aspect === aspect) delete work.formatFrame;
    work.aspect_ratio = aspect;
}
