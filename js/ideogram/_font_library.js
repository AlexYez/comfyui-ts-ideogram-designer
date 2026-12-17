import {openPresetLibrary} from "./_preset_library.js";

const groups = [
    ["all", "Все", "All"], ["backed", "С подложкой", "With backplates"], ["sans", "Гротески", "Sans serif"],
    ["serif", "Антиквы и брусковые", "Serif and slab"], ["display", "Акцидентные", "Display"],
    ["script", "Рукописные", "Hand lettering"], ["technical", "Технические", "Technical"],
    ["light", "Свет и огонь", "Light and fire"], ["liquid", "Жидкости", "Liquids"],
    ["material", "Материалы и объём", "Dimensional"], ["organic", "Природные фактуры", "Organic"]
];

export function fontArtwork(id) {
    return new URL("./font-previews/" + encodeURIComponent(id) + ".webp", import.meta.url).href;
}

export function openFontLibrary(host, state, fonts, selected, lang, choose) {
    const highlights = ["geometric_sans", "didone_luxury", "linocut", "brush_marker", "dot_matrix", "double_neon", "honey", "liquid_chrome", "lush_floral"];
    const featured = highlights.map(id => fonts.find(f => f.id === id)).filter(Boolean);
    const overview = [...featured, ...fonts.filter(f => !highlights.includes(f.id))];
    openPresetLibrary(host, {
        state, lang, selected, choose, items:overview, groups, artwork:fontArtwork, kind:"font",
        titleKey:"fontLibrary", searchKey:"findFont", emptyKey:"noFonts",
    });
}
