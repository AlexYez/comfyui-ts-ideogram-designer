import { videoPresets } from "./_video_presets.js";
import {artworkId} from "./_template_scenes.js";
import { LAYOUT_BRIEFS, localizedDesc, localizedName } from "./_ideogram_shared.js";
import {studioLocale, studioText} from "./_studio_locale.js";
import {templateAspect} from "./_layout_format.js";

const sections = [
    ["logos", "Логотипы", "Logos", ["logo", "logo_emblem", "logo_mascot"]],
    ["commerce", "Маркетинг", "Marketing", ["ad_poster", "ad_mockup", "web_banner", "social_post", "product_card", "packaging_label", "food_typography_ad"]],
    ["posters", "Постеры", "Posters", ["cultural_poster", "ad_poster", "youtube_thumbnail", "material_typography", "food_typography_ad"]],
    ["media", "Медиа", "Media", ["youtube_thumbnail", "social_post", "web_banner", "music_cover", "book_cover"]],
    ["identity", "Айдентика", "Identity", ["logo", "logo_emblem", "logo_mascot", "merch_print"]],
    ["art", "Арт", "Art", ["art_hero", "art_composition", "surreal_scene", "material_typography", "neon_sign"]],
];
const sectionIds = new Map(sections.map(([group, , , ids]) => [group, new Set(ids)]));
const builtins = new Set(sections.flatMap(([, , , ids]) => ids));
// Keep artwork IDs stable for previously saved designs. Only offer reviewed
// images with legible copy in the picker.
const excludedPreviews = new Set([
    "food_typography_ad-06", "food_typography_ad-07", "food_typography_ad-10",
    "logo_mascot", "logo_mascot-02", "logo_mascot-03", "logo_mascot-04",
    "logo_mascot-05", "logo_mascot-06", "logo_mascot-07", "logo_mascot-08",
    "logo_mascot-09", "logo_mascot-10",
    "packaging_label", "packaging_label-03", "packaging_label-04", "packaging_label-05",
    "packaging_label-06", "packaging_label-08", "packaging_label-09", "packaging_label-10",
    "product_card-02", "product_card-08", "web_banner-05", "web_banner-07",
    "web_banner-10", "youtube_thumbnail",
]);
function catalogVariants(layoutId) {
    const built = (LAYOUT_BRIEFS[layoutId] || [null]).map((brief, index) => {
        const id = artworkId(layoutId, brief, index);
        return {brief, id};
    }).filter(({id}) => !excludedPreviews.has(id));
    const extra = layoutId === "youtube_thumbnail" ? videoPresets.map(brief => ({id:brief.id, brief})) : [];
    return [...built.filter(entry => entry.brief?.sectionCover), ...extra, ...built.filter(entry => !entry.brief?.sectionCover)];
}
function inGroup(id, group) {
    return group === "all" || (group === "custom" ? !builtins.has(id) : sectionIds.get(group)?.has(id));
}

export function catalogArtwork(id) {
    const url = new URL("./template-previews/" + encodeURIComponent(id) + ".webp", import.meta.url);
    if (id.startsWith("youtube_thumbnail")) url.searchParams.set("art", "video-covers-20261210");
    else if (id === "web_banner-04" || /^(product_card|music_cover|book_cover|material_typography)(-\d+)?$/.test(id))
        url.searchParams.set("art", "typesetting-2");
    return url.href;
}

export function openTemplateLibrary(host, state, layouts, activeId, activeBrief, language, apply) {
    language = studioLocale(language);
    const ru = language === "ru";
    const tr = key => studioText(language, key);
    const pluralRules = new Intl.PluralRules(language);
    const dialog = document.createElement("dialog");
    dialog.className = "studio-library";
    function add(parent, tag, cls, text) {
        const node = document.createElement(tag);
        node.className = cls;
        if (text) node.textContent = text;
        parent.append(node);
        return node;
    }
    const header = add(dialog, "header", "library-header");
    const title = tr("templateLibrary");
    dialog.setAttribute("aria-label", title);
    const heading = add(header, "h2", "", title);
    const search = add(header, "input", "library-search");
    search.type = "search";
    const close = add(header, "button", "library-close", "×");
    close.ariaLabel = tr("close");
    close.onclick = () => { remember(); dialog.close(); };
    dialog.oncancel = remember;
    const filters = add(dialog, "nav", "library-filters");
    filters.ariaLabel = tr("categories");
    const grid = add(dialog, "div", "library-grid");
    const empty = add(dialog, "p", "library-empty", tr("noTemplates"));
    let group = state.group || "all";
    const breadcrumb = add(dialog, "nav", "library-breadcrumb");
    dialog.insertBefore(breadcrumb, grid);
    const back = add(breadcrumb, "button", "ts-ui-btn", "‹ " + tr("allSections"));
    const format = add(breadcrumb, "small", "");
    let section = layouts.find(layout => layout.id === state.section) || null;
    let rootQuery = state.rootQuery || "", rootScroll = state.rootScroll || 0;
    search.value = section || !state.section ? state.query || "" : rootQuery;
    const cards = new Map();
    function remember() {
        Object.assign(state, {group, section:section?.id, rootQuery, rootScroll, query:search.value, scroll:grid.scrollTop});
    }
    function openSection(layout) {
        rootQuery = search.value;
        rootScroll = grid.scrollTop;
        section = layout;
        search.value = "";
        render();
        back.focus();
    }
    back.onclick = () => {
        const previous = section;
        section = null;
        search.value = rootQuery;
        render();
        grid.scrollTop = rootScroll;
        const opener = [...grid.children].find(card => card.dataset.id === previous.id);
        opener?.focus({preventScroll:true});
    };
    function render() {
        const query = search.value.trim().toLocaleLowerCase();
        const fragment = document.createDocumentFragment();
        grid.classList.toggle("library-video-grid", section?.id === "youtube_thumbnail");
        heading.textContent = section ? localizedName(section, language) : title;
        filters.hidden = !!section;
        breadcrumb.hidden = !section;
        search.placeholder = tr(section ? "findVariant" : "findSection");
        search.ariaLabel = search.placeholder;
        dialog.ariaLabel = heading.textContent;
        if (section) format.textContent = (templateAspect(section) || "").replace("x", ":");
        function card(id, name, subtitle, description, selected, hasPreview, action) {
            const key = (section ? "variant:" : "section:") + id;
            if (cards.has(key)) {
                fragment.append(cards.get(key));
                return;
            }
            const b = add(fragment, "button", "library-card");
            cards.set(key, b);
            b.type = "button";
            b.dataset.id = id;
            b.title = description || name;
            b.setAttribute("aria-pressed", String(selected));
            const artwork = add(b, "span", "library-artwork");
            if (section?.id === "youtube_thumbnail") artwork.classList.add("library-video-artwork");
            if (hasPreview) {
                const img = add(artwork, "img", "");
                img.alt = "";
                img.decoding = "async";
                img.loading = "lazy";
                const asset = section ? id : id + "-cover";
                img.src = catalogArtwork(asset);
            } else artwork.textContent = name;
            if (selected) add(artwork, "span", "library-selected", "✓");
            const info = add(b, "span", "library-info");
            add(info, "strong", "", name);
            if (subtitle) add(info, "small", "", subtitle);
            b.onclick = action;
        }
        if (section) {
            const ordered = catalogVariants(section.id);
            ordered.forEach(({id, brief}) => {
                const name = brief?.[language] || brief?.en || localizedName(section, language);
                if (![name, brief?.en, brief?.ru].join(" ").toLocaleLowerCase().includes(query)) return;
                const sample = brief?.texts?.map(t => t[language] || t.en).filter(Boolean).join(" · ");
                card(id, name, "", sample || name, section.id === activeId && activeBrief === (brief?.design ? id : brief?.v),
                    builtins.has(section.id), () => { remember(); dialog.close(); apply(section, brief, builtins.has(section.id) ? id : null); });
            });
        } else {
            for (const layout of layouts) {
                if (!inGroup(layout.id, group)) continue;
                const name = localizedName(layout, language);
                const index = [layout.name_ru, layout.name_en, layout.id, layout.desc_ru, layout.desc_en];
                if (!index.join(" ").toLocaleLowerCase().includes(query)) continue;
                const count = catalogVariants(layout.id).length;
                const plural = pluralRules.select(count);
                const label = ru ? ({one:"вариант", few:"варианта"}[plural] || "вариантов") : (plural === "one" ? "variant" : "variants");
                card(layout.id, name, count + " " + label, localizedDesc(layout, language), layout.id === activeId,
                    builtins.has(layout.id), () => openSection(layout));
            }
        }
        grid.replaceChildren(fragment);
        empty.hidden = grid.childElementCount > 0;
        for (const b of filters.children) b.setAttribute("aria-pressed", String(b.dataset.group === group));
        grid.scrollTop = 0;
    }
    for (const [id, nameRu, nameEn] of [["all", "Все", "All"], ...sections, ["custom", "Свои", "Custom"]]) {
        if (id !== "all" && !layouts.some(layout => inGroup(layout.id, id))) continue;
        const b = add(filters, "button", "", ru ? nameRu : nameEn);
        b.dataset.group = id;
        b.onclick = () => { group = id; render(); };
    }
    search.oninput = render;
    dialog.addEventListener("close", () => dialog.remove(), {once:true});
    host.append(dialog);
    render();
    dialog.showModal();
    search.focus({preventScroll:true});
    grid.scrollTop = state.scroll || 0;
    const currentCard = grid.querySelector('.library-card[aria-pressed="true"]');
    if (currentCard && state.scroll == null) currentCard.scrollIntoView({block:"nearest"});
}
