import {api} from "/scripts/api.js";
import {dimsFromAspectMp, LAYOUT_BRIEFS} from "./_ideogram_shared.js";
import {artworkId} from "./_template_scenes.js";
import {backgroundPresets} from "./_background_presets.js";
import {objectPresets} from "./_object_presets.js";

const byDescription = new Map(objectPresets.map(item => [item.desc_snippet, item.id]));
const subjects = [
    ["camera", /фотоаппарат|photo camera|dslr/i],
    ["headphones", /наушник|headphones/i], ["laptop", /ноутбук|laptop/i],
    ["sneaker", /кроссов|sneaker/i], ["croissant", /круассан|croissant/i],
    ["watch", /наручн.{0,6}час|wristwatch/i], ["handbag", /сумочк|handbag/i],
    ["tasty_food", /бургер|burger/i], ["dragon", /дракон|dragon\b/i],
    ["hourglass", /песочн.{0,5}час|hourglass/i], ["clapper", /кинохлопуш|clapperboard/i],
    ["astronaut", /космонавт|астронавт|astronaut/i], ["bike", /велосипед|bicycle/i],
    ["coffee", /чашк.{0,10}кофе|coffee cup/i], ["sushi", /суши|sushi/i],
    ["turntable", /проигрыватель винила|turntable/i], ["icecream", /морожено|ice cream/i],
];

// Do not substitute a boom-mounted broadcast mic for an upright condenser.
function specificSample(desc) {
    if (!/микрофон|microphone/i.test(desc) || /без |without|holding|держит|девушк|женщин|мужчин|portrait|\bman\b|woman/i.test(desc)) return "";
    const silver = /серебр|хром|silver|chrome/i.test(desc);
    const upright = /винтаж|стойк|конденсатор|vintage|stand\b|condenser/i.test(desc);
    const dark = /ч[её]рн|black|dark/i.test(desc);
    const boom = /подвес|пантограф|boom arm|shock mount/i.test(desc);
    if (silver && upright && !dark && !boom) return "studio_condenser";
    if (dark && boom && !silver) return "microphone";
    return "";
}

export function objectSample(block) {
    if (block.type !== "obj" || block.asset || !block.desc || block.role === "mockup_art") return "";
    const exact = byDescription.get(block.desc);
    if (exact) return exact;
    // Do not turn a portrait holding a prop into a standalone prop.
    if (/мужчин|женщин|девушк|человек|портрет|держит|без |person|woman|portrait|holding|\bman\b|without/i.test(block.desc)) return "";
    if (/микрофон|microphone/i.test(block.desc)) return specificSample(block.desc);
    const matches = subjects.filter(([, pattern]) => pattern.test(block.desc));
    return matches.length === 1 ? matches[0][0] : "";
}

// Keep compressed blobs, never workflow data or live DOM nodes. In-flight
// requests are shared between the canvas, layer list and repeated selections.
const cache = new Map();
const targets = new WeakMap();
let bytes = 0;
async function request(key) {
    if (cache.has(key)) {
        const job = cache.get(key);
        cache.delete(key);
        cache.set(key,job);
        return job;
    }
    const job = api.fetchApi("/ts_ideogram_studio/layer", {
        method:"POST", headers:{"Content-Type":"application/json"}, body:key
    }).then(async response => {
        if (!response.ok) throw Error("Layer preview unavailable");
        const blob = await response.blob();
        bytes += blob.size;
        job.size = blob.size;
        for (const [id,entry] of cache) {
            if (bytes <= 16 * 1024**2 && cache.size <= 96) break;
            if (entry.size) { bytes -= entry.size; cache.delete(id); }
        }
        return blob;
    }).catch(error => { cache.delete(key); throw error; });
    cache.set(key, job);
    return job;
}

function schedule(target, data, paint, delay=0) {
    const key = JSON.stringify(data);
    const previous = targets.get(target);
    if (previous?.key === key) return;
    clearTimeout(previous?.timer);
    const record = {key};
    targets.set(target,record);
    record.timer = setTimeout(async () => {
        if (!target.isConnected) return;
        let url;
        try {
            const blob = await request(key);
            if (targets.get(target) !== record || !target.isConnected) return;
            url = URL.createObjectURL(blob);
            const image = new Image();
            image.src = url;
            await image.decode();
            if (targets.get(target) === record && target.isConnected) paint(image);
        } catch {
            if (targets.get(target) === record) targets.delete(target);
        } finally {
            if (url) URL.revokeObjectURL(url);
        }
    }, delay);
}

export function previewType(target, block, work) {
    const {w,h} = dimsFromAspectMp(work.aspect_ratio || "1x1", work.megapixels || 1.048576);
    const width = Math.max(1,Math.round(block.rect.w*w)), height = Math.max(1,Math.round(block.rect.h*h));
    const {text,case:letterCase,font_preset_id,color,align,weight,legibility,outline_color,plate_color} = block;
    const data = {kind:"text",width,height,block:{text,case:letterCase,font_preset_id,color,align,weight,legibility,outline_color,plate_color}};
    if (targets.get(target)?.key === JSON.stringify(data)) return;
    target.parentElement.querySelector(".studio-typeset")?.remove();
    target.style.visibility = "";
    schedule(target,data,image => {
        image.className = "studio-typeset";
        image.alt = "";
        image.draggable = false;
        target.after(image);
        target.style.visibility = "hidden";
    }, 100);
}

export function templateSample(work, block) {
    if (!block.template_desc || block.desc !== block.template_desc || block.role === "mockup_art") return "";
    const list = LAYOUT_BRIEFS[work.layout_id] || [];
    const index = list.findIndex(b => b.v === work.hld_brief_v);
    const brief = list[index];
    const rect = brief?.objects?.find(b => b.role === block.role)?.rect;
    if (!rect || rect.w <= 0 || rect.h <= 0) return "";
    // A card can provide a safe cutout only if its original object region
    // contains no text. Always sample its original coordinates after a resize.
    if (brief.texts?.some(({rect:t}) => !t ||
        (t.x < rect.x+rect.w && rect.x < t.x+t.w && t.y < rect.y+rect.h && rect.y < t.y+t.h))) return "";
    return JSON.stringify({kind:"sample", name:artworkId(work.layout_id, brief, index), rect});
}

function cutoutData(asset) {
    return {kind:"cutout",asset};
}

export async function checkCutout(asset) {
    await request(JSON.stringify(cutoutData(asset)));
}

export function previewSubject(image, asset, preset, placed=false) {
    // Catalog WebPs already carry their matte. Keep the same pixels as the card.
    if (preset && !preset.startsWith("{")) return;
    if (!preset && (!asset || asset.type && asset.type !== "input")) return;
    const data = placed ? cutoutData(asset) : preset ? JSON.parse(preset) : {kind:"person",asset};
    schedule(image, data, decoded => {
        // Keep the decoded element alive after its temporary URL is revoked.
        decoded.alt = image.alt;
        decoded.className = image.className;
        decoded.style.cssText = image.style.cssText;
        decoded.draggable = false;
        image.replaceWith(decoded);
    });
}

export function previewBackground(board, name) {
    if (board.dataset.field === (name || "")) return;
    clearTimeout(targets.get(board)?.timer);
    board.dataset.field = name || "";
    board.querySelector(".studio-field")?.remove();
    if (!name) {
        clearTimeout(targets.get(board)?.timer);
        targets.delete(board);
        return;
    }
    targets.delete(board);
    schedule(board, {kind:"background", name}, image => {
        image.className = "studio-field";
        image.alt = "";
        image.draggable = false;
        board.prepend(image);
    });
}

export function proofBackground(work) {
    if (work.background_explicit || !work.hld_brief_v || work.ref && !work.ref_hidden) return "";
    const variants = LAYOUT_BRIEFS[work.layout_id] || [];
    const index = variants.findIndex(b => b.v === work.hld_brief_v);
    if (index < 0) return "";
    const brief = variants[index];
    return artworkId(work.layout_id, brief, index);
}

// Send an inferred prop only when both its finish and construction match.
export function proofSettings(work, state) {
    const proofObjects = {};
    for (const block of work.blocks || []) {
        if (block.type !== "obj" || block.asset || !block.desc || block.role === "mockup_art") continue;
        const sample = templateSample(work,block);
        const id = !sample && (byDescription.get(block.desc) || specificSample(block.desc));
        if (id || sample) proofObjects[block.id] = {
            ...(id ? {kind:"object",name:id} : JSON.parse(sample)), description:block.desc
        };
    }
    const preset = backgroundPresets.find(item => item.v === work.background);
    return {visualGuide:true, exactType:state.exactType !== false, proofBackground:proofBackground(work),
        proofBackdrop:preset ? {name:preset.id, description:preset.v} : null, proofObjects};
}
