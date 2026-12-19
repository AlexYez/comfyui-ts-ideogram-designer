export const maxReferences = 5;

export function groupPhotos(characterReferences, separateCharacters, blocks) {
    const groups = new Map();
    for (const [index, ref] of characterReferences.entries()) {
        const id = ref.characterId || ("legacy-" + (separateCharacters ? index : 0));
        if (!groups.has(id)) groups.set(id, {id, photos:[], number:ref.characterNumber || groups.size + 1});
        const group = groups.get(id);
        if (!group.layoutBlock && blocks.some(block => block.type === "obj" && !block.asset && block.id === ref.layoutBlock)) {
            group.layoutBlock = ref.layoutBlock;
        }
        group.photos.push({ref, index});
    }
    // Removing the first angle must not reorder the remaining reference cards.
    // Keep original photo indices for crop, removal and prompt image numbers.
    return [...groups.values()].sort((a,b) => a.number - b.number);
}
export function characterPhotos(groups) {
    const photos = [];
    for (const group of groups) {
        for (const {ref, index} of group.photos) photos[index] = {...ref, characterId:group.id, characterNumber:group.number, layoutBlock:group.layoutBlock};
    }
    return photos.filter(Boolean);
}

export function selectedReference(groups, id, role) {
    return groups.find(group => group.layoutBlock === id) || (role === "mockup_art" ? groups[0] : undefined);
}

export function hasImageLayers(work) {
    return !!work.background_image || work.blocks?.some(b => b.type === "obj" && b.asset) || false;
}
export function photoLimit(key, work) {
    const guide = key === "characterReferences" && work.layout_id !== "ad_mockup" && hasImageLayers(work);
    return maxReferences - Number(key === "references" || guide);
}

export function rewritePhotoTags(prompt, replace) {
    const rewrite = value => value.replace(/\bimage ([1-5])\b|@(?:Reference|Референс|Character|Персонаж|Product|Предмет) (\d+)\b/giu, replace);
    if (!prompt.trimStart().startsWith("{")) return rewrite(prompt);
    let caption;
    try { caption = JSON.parse(prompt); } catch { return rewrite(prompt); }
    // Like the server, never renumber text intended to be printed verbatim.
    const fields = new Set(["high_level_description", "high_level_instruction", "background", "desc", "description"]);
    let changed = false;
    const updated = JSON.stringify(caption, (key, value) => {
        if (!fields.has(key) || typeof value !== "string") return value;
        const next = rewrite(value);
        if (next !== value) changed = true;
        return next;
    });
    return changed ? updated : prompt;
}
