import {localizedName} from "./_ideogram_shared.js";
import {studioLocale, studioText} from "./_studio_locale.js";

export function openPresetLibrary(host, {
    state, lang, selected, choose, items, groups, artwork, kind, titleKey, searchKey, emptyKey, recommended, multiple, actions = [],
}) {
    lang = studioLocale(lang);
    const ru = lang === "ru";
    const tr = key => studioText(lang, key);
    const dialog = document.createElement("dialog");
    dialog.className = "studio-library studio-preset-library studio-" + kind + "-library";
    const add = (parent, tag, cls, text = "") => {
        const el = document.createElement(tag);
        el.className = cls;
        el.textContent = text;
        parent.append(el);
        return el;
    };
    const header = add(dialog, "header", "library-header");
    const title = tr(titleKey);
    dialog.ariaLabel = title;
    add(header, "h2", "", title);
    const search = add(header, "input", "library-search");
    search.type = "search";
    search.ariaLabel = search.placeholder = tr(searchKey);
    const close = add(header, "button", "library-close", "×");
    close.ariaLabel = tr("close");
    for (const [label, action] of actions) {
        const control = add(header, "button", "ts-ui-btn", label);
        control.onclick = () => { remember(); dialog.close(); action(); };
    }
    const filters = add(dialog, "nav", "library-filters");
    filters.ariaLabel = tr("categories");
    const compact = kind === "style" ? add(dialog, "select", "library-categories") : null;
    if (compact) {
        compact.ariaLabel = tr("categories");
        compact.onchange = () => { category = compact.value; draw(); };
    }
    const grid = add(dialog, "div", "library-grid");
    const empty = add(dialog, "p", "library-empty", tr(emptyKey));
    let category = groups.some(([id]) => id === state.category) ? state.category : "all";
    search.value = state.query || "";
    const cards = new Map();
    const draft = multiple ? [...selected] : [];
    const footer = multiple && add(dialog, "div", "library-selection");
    const count = footer && add(footer, "span", "library-count");
    const chips = footer && add(footer, "div", "library-chips");
    if (multiple) {
        count.setAttribute("aria-live", "polite");
        const apply = add(footer, "button", "library-apply", tr("applyStyles"));
        apply.onclick = () => { remember(); dialog.close(); choose(draft); };
    }
    function toggle(id) {
        const index = draft.indexOf(id);
        if (index >= 0) draft.splice(index, 1);
        else if (draft.length < multiple.limit) draft.push(id);
        refreshSelection();
    }
    function refreshSelection() {
        count.textContent = draft.length + " / " + multiple.limit;
        chips.replaceChildren();
        if (!draft.length) add(chips, "span", "", tr("styleOrder"));
        draft.forEach((id, i) => {
            const name = localizedName(multiple.lookup(id), lang);
            const chip = add(chips, "button", "", (i+1) + " · " + name + " ×");
            chip.ariaLabel = tr("clearStyle") + " · " + name;
            chip.onclick = () => toggle(id);
        });
        for (const [id, card] of cards) {
            const index = draft.indexOf(id);
            card.disabled = index < 0 && draft.length >= multiple.limit;
            card.setAttribute("aria-pressed", String(index >= 0));
            const marker = card.querySelector(".library-selected");
            if (index < 0) marker?.remove();
            else (marker || add(card.firstElementChild, "span", "library-selected")).textContent = index + 1;
        }
    }
    function remember() {
        Object.assign(state, {category, query:search.value, scroll:grid.scrollTop, filterScroll:filters.scrollTop});
    }
    function draw() {
        const fragment = document.createDocumentFragment();
        const query = search.value.trim().toLocaleLowerCase().replaceAll("ё", "е");
        for (const f of items) {
            if (!f.category) continue;
            if (category === "recommended") {
                if (!recommended?.has(f.id)) continue;
            } else if (category !== "all" && f.category !== category) continue;
            const group = groups.find(([id]) => id === f.category);
            const terms = [f.name_ru, f.name_en, f.desc_snippet, group?.[1], group?.[2]];
            if (!terms.join(" ").toLocaleLowerCase().replaceAll("ё", "е").includes(query)) continue;
            if (cards.has(f.id)) {
                fragment.append(cards.get(f.id));
                continue;
            }
            const name = localizedName(f, lang);
            const card = add(fragment, "button", "library-card");
            card.dataset.id = f.id;
            card.setAttribute("aria-pressed", String(f.id === selected));
            const art = add(card, "span", "library-artwork");
            const img = add(art, "img", "");
            img.alt = "";
            img.loading = "lazy";
            img.decoding = "async";
            img.src = artwork(f.id);
            if (f.id === selected) add(art, "span", "library-selected", "✓");
            add(add(card, "span", "library-info"), "strong", "", name);
            cards.set(f.id, card);
            card.onclick = multiple ? () => toggle(f.id) : () => { remember(); dialog.close(); choose(f); };
        }
        grid.replaceChildren(fragment);
        if (multiple) refreshSelection();
        grid.scrollTop = 0;
        empty.hidden = !!grid.childElementCount;
        if (compact) compact.value = category;
        for (const b of filters.children) b.setAttribute("aria-pressed", String(b.dataset.group === category));
    }
    for (const [id, nameRu, nameEn] of groups) {
        compact?.add(new Option(ru ? nameRu : nameEn, id));
        const b = add(filters, "button", "", ru ? nameRu : nameEn);
        b.dataset.group = id;
        b.onclick = () => { category = id; draw(); };
    }
    search.oninput = draw;
    close.onclick = () => { remember(); dialog.close(); };
    dialog.oncancel = remember;
    dialog.onclose = () => dialog.remove();
    host.append(dialog);
    draw();
    dialog.showModal();
    search.focus({preventScroll:true});
    grid.scrollTop = state.scroll || 0;
    const currentCard = grid.querySelector('.library-card[aria-pressed="true"]');
    if (currentCard && state.scroll == null) currentCard.scrollIntoView({block:"nearest"});
    filters.scrollTop = state.filterScroll || 0;
}
