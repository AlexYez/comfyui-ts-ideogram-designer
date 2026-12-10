import { LAYOUT_BRIEFS, localizedDesc, localizedName } from "./_ideogram_shared.js";

const sections = [
    ["logos", "Логотипы", "Logos", ["logo", "logo_emblem", "logo_mascot"]],
    ["commerce", "Маркетинг", "Marketing", ["ad_poster", "web_banner", "social_post", "product_card", "packaging_label", "food_typography_ad"]],
    ["posters", "Постеры", "Posters", ["cultural_poster", "ad_poster", "youtube_thumbnail", "material_typography", "food_typography_ad"]],
    ["media", "Медиа", "Media", ["youtube_thumbnail", "social_post", "web_banner", "music_cover", "book_cover"]],
    ["identity", "Айдентика", "Identity", ["logo", "logo_emblem", "logo_mascot", "merch_print"]],
    ["art", "Арт", "Art", ["art_hero", "art_composition", "surreal_scene", "material_typography", "neon_sign"]],
];
const sectionIds = new Map(sections.map(([group, , , ids]) => [group, new Set(ids)]));
const builtins = new Set(sections.flatMap(([, , , ids]) => ids));
function inGroup(id, group) {
    return group === "all" || (group === "custom" ? !builtins.has(id) : sectionIds.get(group)?.has(id));
}

export function catalogArtwork(id) {
    return new URL("./template-previews/" + encodeURIComponent(id) + ".webp", import.meta.url).href
        + (id.startsWith("youtube_thumbnail") ? "?art=video-covers-20261210" : "");
}

export function openTemplateLibrary(host, layouts, activeId, activeBrief, language, apply) {
    const ru = language === "ru";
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
    const title = ru ? "Каталог шаблонов" : "Template library";
    dialog.setAttribute("aria-label", title);
    const heading = add(header, "h2", "", title);
    const search = add(header, "input", "library-search");
    search.type = "search";
    search.placeholder = ru ? "Найти шаблон…" : "Find a template…";
    search.setAttribute("aria-label", search.placeholder);
    const close = add(header, "button", "library-close", "×");
    close.ariaLabel = ru ? "Закрыть" : "Close";
    close.onclick = () => dialog.close();
    const filters = add(dialog, "nav", "library-filters");
    filters.ariaLabel = ru ? "Категории" : "Categories";
    const grid = add(dialog, "div", "library-grid");
    const empty = add(dialog, "p", "library-empty", ru ? "По вашему запросу нет шаблонов" : "No matching templates");
    let group = "all";
    const breadcrumb = add(dialog, "nav", "library-breadcrumb");
    dialog.insertBefore(breadcrumb, grid);
    const back = add(breadcrumb, "button", "ts-ui-btn", ru ? "‹ Все разделы" : "‹ All sections");
    const format = add(breadcrumb, "small", "");
    let section = null, rootQuery = "", rootScroll = 0;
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
        search.placeholder = section ? (ru ? "Найти вариант…" : "Find a variant…") : (ru ? "Найти раздел…" : "Find a section…");
        search.ariaLabel = search.placeholder;
        dialog.ariaLabel = heading.textContent;
        if (section) format.textContent = (section.aspect_ratio || "").replace("x", ":");
        function card(id, name, subtitle, description, selected, hasPreview, action) {
            const b = add(fragment, "button", "library-card");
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
            const entries = LAYOUT_BRIEFS[section.id] || [null];
            const ordered = Array.from(entries.entries()).sort((a, b) => Number(!!b[1]?.sectionCover) - Number(!!a[1]?.sectionCover));
            ordered.forEach(([i, brief]) => {
                const name = brief?.[language] || brief?.en || localizedName(section, language);
                if (![name, brief?.en, brief?.ru].join(" ").toLocaleLowerCase().includes(query)) return;
                const id = brief?.sectionCover ? section.id + "-cover" : i === 0 ? section.id : section.id + "-" + String(i + 1).padStart(2, "0");
                const sample = brief?.texts?.map(t => t[language] || t.en).filter(Boolean).join(" · ");
                card(id, name, "", sample || name, section.id === activeId && activeBrief === brief?.v,
                    builtins.has(section.id), () => { dialog.close(); apply(section, brief, builtins.has(section.id) ? id : null); });
            });
        } else {
            for (const layout of layouts) {
                if (!inGroup(layout.id, group)) continue;
                const name = localizedName(layout, language);
                const index = [layout.name_ru, layout.name_en, layout.id, layout.desc_ru, layout.desc_en];
                if (!index.join(" ").toLocaleLowerCase().includes(query)) continue;
                const count = LAYOUT_BRIEFS[layout.id]?.length || 1;
                const label = ru ? (count === 1 ? "вариант" : "вариантов") : (count === 1 ? "variant" : "variants");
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
    search.focus();
}
