import test from "node:test";
import assert from "node:assert/strict";
import {webcrypto} from "node:crypto";
import {prepareSubmission, profilesConfig, qualityOf, stepsFor} from "../js/ideogram/_studio_job.js";
import {studioQueue} from "../js/ideogram/_studio_queue.js";
import {maxReferences, groupPhotos, characterPhotos, selectedReference, photoLimit, rewritePhotoTags} from "../js/ideogram/_studio_references.js";
import {LAYOUT_BRIEFS} from "../js/ideogram/_layout_briefs.js";
import {readFileSync} from "node:fs";
import {dimsFromAspectMp, fracToBbox, roundPixel} from "../js/ideogram/_geometry.js";
import {studioText} from "../js/ideogram/_studio_locale.js";

if (!globalThis.crypto) globalThis.crypto = webcrypto;

function submit(options = {}, omit = []) {
    const ports = ["model", "fast_model", "canvas_clip", "magic_clip", "vae", "image"];
    const inputs = {}, output = {90:{inputs}, unrelated:{inputs:{}}};
    for (const name of ports) {
        if (omit.includes(name)) continue;
        inputs[name] = [name, 0];
        output[name] = {inputs:{base:["loader", 0]}};
    }
    output.loader = {inputs:{}};
    const workflow = {nodes:[{id:90, properties:{}, inputs:structuredClone(inputs)}]};
    const work = {blocks:[], studio:{seed:0, fixedSeed:true}};
    return prepareSubmission(output, workflow, {
        nodeId:90, work, runMode:"designer", quality:"fast", enhance:true,
        prompt:"Пример", tr:key => key, ...options,
    });
}

test("Run keeps both loaders in workflow and only reachable inputs in execution order", () => {
    const {output, workflow} = submit();
    assert.deepEqual(Object.keys(output), ["90","fast_model","loader","canvas_clip","magic_clip","vae","image"]);
    const node = workflow.nodes[0];
    assert.ok(node.inputs.model && node.inputs.fast_model);
    assert.deepEqual(node.properties, {
        design_json:'{"blocks":[],"studio":{"seed":0,"fixedSeed":true}}',
        mode:"designer", auto_prompt:"Пример",
    });
    for (const [k,v] of Object.entries(node.properties)) assert.equal(output[90].inputs[k],v);
    const layout = submit({quality:"standard", work:{blocks:[{type:"obj"}], studio:{}}});
    assert.ok(layout.output.model && !layout.output.fast_model && !layout.output.magic_clip);
    assert.ok(submit({runMode:"edit",enhance:false}).output.magic_clip);
});

test("source, recognition and validation errors retain their own paths", () => {
    const src = submit({readSource:true}).output;
    assert.deepEqual(Object.keys(src), ["90","image","loader"]);
    assert.equal(JSON.parse(src[90].inputs.design_json).studio.action,"source");
    const scan = submit({recognition:true,recognitionAsset:{filename:"a.png"}}).output;
    assert.deepEqual(Object.keys(scan), ["90","canvas_clip","loader","image"]);
    const d = JSON.parse(scan[90].inputs.design_json);
    assert.equal(d.ref.filename,"a.png");
    assert.equal(d.studio.action,"recognize");
    assert.ok(d.studio.ticket);
    assert.throws(() => submit({},["fast_model"]), /connectFast/);
    assert.throws(() => submit({readSource:true},["image"]), /need/);
    assert.throws(() => submit({recognition:true},["canvas_clip"]), /need/);
});

test("legacy preview and profile boundaries", () => {
    assert.equal(qualityOf({preview:true}),"fast");
    assert.equal(qualityOf({quality:"preview"}),"fast");
    assert.equal(stepsFor({fastSteps:1},"fast"),2);
    assert.equal(stepsFor({standardSteps:20},"standard"),16);
});

test("queue reconciles three misses and stops only the requested job in order", async () => {
    const item = {id:"a",mode:"edit"};
    const jobs = new Map([[item.id,item]]);
    const calls = [];
    let fail = true;
    const api = {async fetchApi(path, options) {
        if (options) calls.push([path, JSON.parse(options.body)]);
        return {ok:!fail, text:async () => "offline", json:async () => ({queue_pending:[],queue_running:[]})};
    }};
    const {syncQueue, stop} = studioQueue({
        jobs, api, node:{id:90}, root:{isConnected:true}, currentMode:() => "designer",
        finish:job => jobs.delete(job.id), refreshCurrentView:() => assert.fail(), updateQueueControls() {},
    });
    await assert.rejects(stop(item), /offline/);
    assert.equal(item.stopping,false);
    fail = false;
    await stop(item);
    assert.deepEqual(calls.slice(1),[["/queue",{delete:["a"]}],["/interrupt",{prompt_id:"a"}]]);
    await syncQueue();
    assert.equal(jobs.size,1);
    await syncQueue();
    assert.equal(jobs.size,0);
});

test("group order is independent of photo slots and stale layer bindings", () => {
    const photos = [
        {characterId:"b", characterNumber:2, referenceRole:"product", layoutBlock:"lost"},
        {characterId:"a", characterNumber:1, referenceRole:"character", cropRect:[0,1,2,3]},
        {characterId:"a", characterNumber:1, layoutBlock:"hero"},
    ];
    const groups = groupPhotos(photos,true,[{type:"obj", id:"hero"}]);
    assert.deepEqual(groups.map(g => g.number),[1,2]);
    assert.equal(selectedReference(groups,"hero"),groups[0]);
    assert.equal(selectedReference(groups,"lost"),undefined);
    assert.equal(selectedReference(groups,"lost","mockup_art"),groups[0]);
    const restored = characterPhotos(groups);
    assert.deepEqual(restored.map(p => p.characterId),["b","a","a"]);
    assert.deepEqual(restored[1].cropRect,[0,1,2,3]);
    assert.equal(restored[1].layoutBlock,"hero");
    assert.equal(groupPhotos([{},{}],false,[]).length,1);
    assert.equal(groupPhotos([{},{}],true,[]).length,2);
});

test("photo limits reserve the edit source or layout guide and keep legacy tags", () => {
    assert.equal(photoLimit("references",{}),4);
    assert.equal(photoLimit("characterReferences",{}),5);
    assert.equal(photoLimit("characterReferences",{background_image:{}}),4);
    assert.equal(photoLimit("characterReferences",{layout_id:"ad_mockup",background_image:{}}),5);
    const rewritten = rewritePhotoTags("@Персонаж 2 @Object 1 image 4 @Product 7", (_, image, id) => id || image);
    assert.equal(rewritten,"2 @Object 1 4 7");
});

test("section covers follow the numbered presets without shifting saved artwork IDs", () => {
    for (const [id, variants] of Object.entries(LAYOUT_BRIEFS)) {
        const covers = variants.filter(item => item.sectionCover);
        if (id === "ad_mockup") {
            assert.equal(covers.length, 0, id);
            continue;
        }
        assert.equal(covers.length, 1, id);
        assert.equal(variants.at(-1), covers[0], id);
        assert.equal(covers[0].coverAspect, id === "youtube_thumbnail" ? "16x9" : "1x1", id);
    }
    assert.ok(LAYOUT_BRIEFS.youtube_thumbnail.at(-1).sectionCover);
});

const cases = JSON.parse(readFileSync(new URL("./studio_cases.json", import.meta.url), "utf8"));

test("quality profiles, roles and reference limit match the server", () => {
    for (const [name, [initial, min, max]] of Object.entries(cases.profiles)) {
        const profile = profilesConfig[name];
        assert.deepEqual([profile.initial, profile.min, profile.max], [initial, min, max]);
    }
    assert.equal(maxReferences, cases.referenceLimit);
    for (const [lang, names] of Object.entries(cases.roles))
        assert.deepEqual(["keep_character", "keep_product"].map(k => studioText(lang, k)), names);
});

test("canvas geometry matches Python at half pixels and tile boundaries", () => {
    for (const [ratio, mp, [w,h]] of cases.sizes)
        assert.deepEqual(dimsFromAspectMp(ratio, mp), {w,h});
    for (const [rect, box] of cases.boxes) assert.deepEqual(fracToBbox(...rect), box);
    for (const [w,h,x,y,px,py] of cases.pixels)
        assert.deepEqual([roundPixel(x*(w-1)), roundPixel(y*(h-1))], [px,py]);
});

test("renumbering tags leaves printed text in JSON intact", () => {
    const text = "image 2 @Reference 2";
    const prompt = JSON.stringify({high_level_description:text, elements:[{type:"text",text}]});
    const result = JSON.parse(rewritePhotoTags(prompt, () => "image 3"));
    assert.equal(result.high_level_description, "image 3 image 3");
    assert.equal(result.elements[0].text, text);
});
