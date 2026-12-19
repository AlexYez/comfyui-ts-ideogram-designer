import {objectGroups, objectPresets} from "./_object_presets.js";
import {openPresetLibrary} from "./_preset_library.js";

export function objectArtwork(id) {
    return new URL("./object-previews/" + encodeURIComponent(id) + ".webp?matte=2", import.meta.url).href;
}

// Same stable variant order as template artwork: 01–10 followed by the section cover.
const featuredByLayout = {
    youtube_thumbnail: ["point_left", "coffee", "brutal_man", "arrow", "doubt", "football", "point_right", "trophy", "shocked_face", "football", "camera"],
    ad_poster: ["sneaker", "glamour_woman", "artist", "hero_product", "headphones", "gourmet_dish", "athlete", "sneaker", "watch", "water", "handbag"],
    cultural_poster: ["clapper", "turntable", "jar", "exotic_plant", "tower", "arch", "musician", "butterfly", "silk", "camera", "statue"],
    social_post: ["paint", "silver_model", "glamour_woman", "statue", "artist", "burst", "camera", "paint", "peony", "cat", "happy_smile"],
    web_banner: ["laptop", "business_pro", "handbag", "sneaker", "hourglass", "watch", "headphones", "chip", "eucalyptus", "tag", "laptop"],
    book_cover: ["business_pro", "silver_model", "tower", "dragon", "statue", "key", "couple", "moon", "mascot", "arch", "key"],
    logo: ["microphone", "arch", "wolf", "monogram", "bear", "headphones", "coffee_mark", "athlete", "lotus", "monogram", "monogram"],
    music_cover: ["butterfly", "musician", "brutal_man", "vintage_car", "headphones", "chrome", "peony", "neon_bolt", "turntable", "mountain_vista", "turntable"],
    product_card: ["hero_product", "serum", "headphones", "tasty_food", "handbag", "jar", "hero_product", "tag", "fruit_splash", "jar", "serum"],
    packaging_label: ["pouch", "eucalyptus", "serum", "can", "coffee_mark", "pouch", "hero_product", "jar", "serum", "can", "pouch"],
    merch_print: ["paint", "bear", "clapper", "skater", "wolf", "dragon", "owl", "coffee", "neon_bolt", "monogram", "wolf"],
    material_typography: ["crystal_gem", "fruit_splash", "chrome", "neon_bolt", "water", "peony", "fire_ring", "chrome", "water", "cat", "silk"],
    neon_sign: ["arrow", "neon_bolt", "coffee", "turntable", "cooler", "moon", "portal", "microphone", "coffee", "vintage_car", "arrow"],
    food_typography_ad: ["cooler", "fruit_splash", "icecream", "exotic_plant", "water", "fruit_splash", "fruit_splash", "croissant", "cooler", "icecream", "fruit_splash"],
    logo_emblem: ["mountain_vista", "can", "brutal_man", "ocean_wave", "wolf", "croissant", "motorbike", "eucalyptus", "lighthouse", "fire_ring", "bee"],
    logo_mascot: ["mascot", "friendly_robot", "owl", "whale", "bear", "lotus", "dragon", "ocean_wave", "majestic_lion", "cat", "mascot"],
    art_hero: ["statue", "whale", "water", "mascot", "cyborg", "peony", "crystal_gem", "astronaut", "majestic_lion", "butterfly", "statue"],
    art_composition: ["lighthouse", "coffee", "mountain_vista", "ocean_wave", "silk", "whale", "peony", "astronaut", "mascot", "musician", "exotic_plant"],
    surreal_scene: ["whale", "portal", "coffee", "ocean_wave", "tower", "moon", "whale", "bold_girl", "whale", "water", "castle"],
};

export function openObjectLibrary(host, state, layout, variant, selected, lang, choose, actions) {
    const categories = new Set(objectGroups.filter(group => group.layouts.includes(layout)).map(group => group.id));
    const recommended = new Set(objectPresets.filter(item => categories.has(item.category)).map(item => item.id));
    const featured = featuredByLayout[layout]?.[variant];
    if (featured) recommended.add(featured);
    const groups = [["all", "Все", "All"]];
    if (recommended.size) groups.push(["recommended", "Для шаблона", "For this template"]);
    for (const {id, ru, en} of objectGroups) groups.push([id, ru, en]);

    // Alternate matching categories so the first row offers several types of object.
    const rank = new Map();
    const positions = new Map();
    for (const item of objectPresets) {
        const index = positions.get(item.category) || 0;
        positions.set(item.category, index + 1);
        const priority = recommended.has(item.id) ? 0 : objectPresets.length;
        rank.set(item.id, item.id === featured ? -1 : priority + index);
    }
    const items = [...objectPresets].sort((a, b) => rank.get(a.id) - rank.get(b.id));
    openPresetLibrary(host, {
        state, lang, selected, choose, items, groups, recommended, artwork:objectArtwork, kind:"object",
        actions, titleKey:"objectLibrary", searchKey:"findObject", emptyKey:"noObjects",
    });
}
