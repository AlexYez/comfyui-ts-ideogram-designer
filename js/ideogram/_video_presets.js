// Layouts with independent image slots. Never embed a user's uploaded assets here.
const evolution = {
    version: 2,
    aspect_ratio: "16x9",
    megapixels: 2.359296,
    high_level_description: "Full bleed cinematic YouTube thumbnail. One large close-up of the presenter on the right, roaring dinosaur and meteor above the title on the left. Keep any supplied logo intact in the upper left corner. Two giant stacked Russian title lines. Below them preserve the three separate white labels \"ComfyUI\", \"DaVinci Resolve\", \"opencode\" exactly, all on the same baseline above the bottom storyboard strip. No other writing.",
    background: "Prehistoric jungle and distant dinosaurs under an apocalyptic sky with teal storm clouds and an orange explosion on the horizon. Near black beneath the title. Cinematic teal-orange contrast.",
    background_palette: [],
    style: {
        preset_id: "cinematic",
        aesthetics: "dramatic cinematic, moody, filmic, atmospheric, premium film-still",
        lighting: "dramatic directional lighting with deep shadows, a strong rim light and volumetric haze",
        lighting_palette: [],
        medium: "photograph",
        photo: "shot on a full-frame camera, 50mm lens, shallow depth of field, sharp focus, teal and orange color grade",
        art_style: "",
        color_palette: ["#07141A", "#FF8A00", "#FFFFFF", "#167881"],
        font_preset_id: "display_poster_sans",
    },
    blocks: [
        {"id": "rex", "type": "obj", "rect": {"x": 0.107, "y": 0.025, "w": 0.312, "h": 0.334}, "desc": "A detailed fearsome roaring Tyrannosaurus rex in three-quarter view facing right, sharp yellow teeth and amber eyes, dark scales outlined in flame light."},
        {"id": "meteor", "type": "obj", "rect": {"x": 0.43, "y": 0, "w": 0.24, "h": 0.335}, "desc": "An enormous glowing fireball hurtling diagonally down to the right, trailing incandescent orange sparks and smoke."},
        {"id": "presenter", "type": "obj", "rect": {"x": 0.6, "y": 0.005, "w": 0.4, "h": 0.99}, "desc": "Large close-up portrait of the presenter on the right. Head fits from top edge to 72% of frame height. Looking at camera with a confident smile. Black T-shirt, golden rim light and subtle cyan edge light.", "role": "presenter"},
        {"id": "brand", "type": "obj", "rect": {"x": 0.008, "y": 0.002, "w": 0.22, "h": 0.132}, "desc": "", "role": "logo"},
        {"id": "process", "type": "obj", "rect": {"x": 0.012, "y": 0.814, "w": 0.62, "h": 0.155}, "desc": "Four small bordered landscape thumbnails connected with glowing orange chevrons: pencil sketch of dinosaur, sketch of meteor, final photoreal dinosaur scene, editing timeline with blue and green tracks."},
        {"id": "evolution", "type": "text", "rect": {"x": 0.029, "y": 0.365, "w": 0.557, "h": 0.145}, "text": "ЭВОЛЮЦИЯ", "font_preset_id": "grotesque_black", "weight": "Bold", "case": "UPPERCASE", "color": "#FFFFFF", "outline_color": "#000000", "plate_color": "#1A1A1A", "legibility": {"outline": false, "solid_block": false}, "visual_only": false, "desc_override": "Very heavy compact block letters, white textured stone, bold black extruded shadow.", "role": "headline"},
        {"id": "editing", "type": "text", "rect": {"x": 0.016, "y": 0.518, "w": 0.595, "h": 0.145}, "text": "МОНТАЖА", "font_preset_id": "grotesque_black", "weight": "Bold", "case": "UPPERCASE", "color": "#FFB500", "outline_color": "#000000", "plate_color": "#1A1A1A", "legibility": {"outline": false, "solid_block": false}, "visual_only": false, "desc_override": "Dense oversized heavy block sans, yellow at the top fading into deep orange, black shadow.", "role": "headline"},
        {"id": "caption_ComfyUI", "type": "text", "rect": {"x": 0.025, "y": 0.713, "w": 0.135, "h": 0.056}, "text": "ComfyUI", "font_preset_id": "geometric_sans", "weight": "Bold", "case": "As-typed", "color": "#FFFFFF", "outline_color": "#000000", "plate_color": "#1A1A1A", "legibility": {"outline": false, "solid_block": false}, "visual_only": false, "desc_override": "Crisp white bold sans serif, single line, precise mixed-case spelling on black.", "role": "caption"},
        {"id": "caption_DaVinciResolve", "type": "text", "rect": {"x": 0.208, "y": 0.713, "w": 0.225, "h": 0.056}, "text": "DaVinci Resolve", "font_preset_id": "geometric_sans", "weight": "Bold", "case": "As-typed", "color": "#FFFFFF", "outline_color": "#000000", "plate_color": "#1A1A1A", "legibility": {"outline": false, "solid_block": false}, "visual_only": false, "desc_override": "Crisp white bold sans serif, single line, precise mixed-case spelling on black.", "role": "caption"},
        {"id": "caption_opencode", "type": "text", "rect": {"x": 0.466, "y": 0.713, "w": 0.14, "h": 0.056}, "text": "opencode", "font_preset_id": "geometric_sans", "weight": "Bold", "case": "As-typed", "color": "#FFFFFF", "outline_color": "#000000", "plate_color": "#1A1A1A", "legibility": {"outline": false, "solid_block": false}, "visual_only": false, "desc_override": "Crisp white bold sans serif, single line, precise mixed-case spelling on black.", "role": "caption"},
    ],
    ref_cleared: true,
    studio: {"modeSettings": {"designer": {"quality": "standard", "enhance": false, "referenceMP": 4, "workingMP": 2.359296, "aspect": "16x9", "customFormat": null, "lastCustomFormat": null}}, "exactType": false, "characterReferences": [], "characterNumberCounter": 0},
    separate_scene: true,
    background_explicit: true,
};

export const videoPresets = [
    {id:"video-editing-evolution", ru:"Эволюция монтажа", en:"Evolution of Editing", design:evolution},
];

// Keep the supplied wording only while the matching text layers still exist.
export function syncPresetCopy(work) {
    const source = videoPresets.find(item => item.id === work.scenePreset)?.design;
    if (!source || work.high_level_description !== source.high_level_description) return false;
    const captions = source.blocks.filter(block => block.role === "caption");
    if (captions.every(original => work.blocks.some(b => b.id === original.id && b.text === original.text))) return false;
    work.high_level_description = source.high_level_description.replace(
        /the three separate white labels .*? exactly,/, "the remaining white captions exactly as written,"
    );
    return true;
}
