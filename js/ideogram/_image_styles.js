import {localizedName} from "./_ideogram_shared.js";
import {openPresetLibrary} from "./_preset_library.js";
import {button, element} from "./_studio_dom.js";
import {studioText} from "./_studio_locale.js";

const featured = ["neo-noir", "art-nouveau", "knitted-toy", "watercolor", "pop-art",
    "torn-zine", "cyanotype-print", "roman-mosaic", "synthwave", "papercut"];

// One style keeps the original workflow format. A blend is an ordered list.
export function styleControl(parent, {root, items, legacyItems = [], state, lang, selected, update, promptHost, overrides, edit}) {
    if (!items?.length) return;
    const byId = new Map(items.map(item => [item.id, item]));
    const lookup = id => byId.get(id) ?? legacyItems.find(item => item.id === id);
    const selection = () => {
        const value = selected();
        return [...new Set((Array.isArray(value) ? value : [value]).filter(lookup))];
    };
    const artwork = id => {
        const url = new URL("./style-previews/" + encodeURIComponent(id) + ".webp", import.meta.url);
        const revision = lookup(id)?.previewRevision;
        if (revision) url.searchParams.set("v", revision);
        return url.href;
    };
    const tr = key => studioText(lang, key);
    const row = element(parent, "div", null, "studio-image-style");
    const fields = element(promptHost.parentElement, "div", null, "studio-style-prompts");
    promptHost.after(fields);
    function showPrompts(ids) {
        fields.replaceChildren();
        fields.hidden = !ids.length;
        for (const id of ids) {
            const item = lookup(id);
            const label = element(fields, "label", localizedName(item, lang), "ts-ideoe-row");
            const field = element(label, "textarea", null, "ts-ideoe-prompt");
            field.rows = 2;
            field.dataset.inspectorKey = "style-" + id;
            field.value = overrides()[id] ?? item.prompt;
            field.oninput = () => {
                const next = {...overrides()};
                if (field.value === item.prompt) delete next[id];
                else next[id] = field.value;
                edit(next);
            };
        }
    }
    const pick = button(row, "", () => {
        const groups = new Map([["all", ["all", tr("allStyles"), tr("allStyles")]]]);
        for (const item of items)
            groups.set(item.category, [item.category, item.category_ru, item.category]);
        const first = featured.map(id => byId.get(id)).filter(Boolean);
        openPresetLibrary(root, {
            state, lang, selected:selection(), groups:[...groups.values()], artwork,
            multiple:{limit:3, lookup},
            items:[...first, ...items.filter(item => !featured.includes(item.id))],
            kind:"style", titleKey:"imageStyles", searchKey:"findStyle", emptyKey:"noStyles",
            choose:ids => set(ids.length > 1 ? ids : ids[0] ?? null),
        });
    });
    pick.dataset.help = "imageStyles";
    const clear = button(row, "×", () => set(null));
    clear.ariaLabel = tr("clearStyle");
    clear.dataset.help = "clearStyle";
    function set(id) {
        const ids = Array.isArray(id) ? id : [id];
        const kept = Object.entries(overrides()).filter(([key]) => ids.includes(key));
        update(id, Object.fromEntries(kept));
        for (const el of root.querySelectorAll(".studio-image-style"))
            el.dispatchEvent(new Event("stylechange"));
        pick.focus({preventScroll:true});
    }
    function sync() {
        const ids = selection();
        showPrompts(ids);
        pick.replaceChildren();
        clear.hidden = !ids.length;
        if (ids.length) {
            for (const id of ids) {
                const img = element(pick, "img");
                img.alt = "";
                img.src = artwork(id);
            }
        } else {
            const icon = element(pick, "span", null, "studio-style-grid");
            icon.ariaHidden = "true";
            for (let i = 0; i < 4; i++) element(icon, "i");
        }
        const label = ids.map(id => localizedName(lookup(id), lang)).join(" + ") || tr("imageStyles");
        const compact = parent.closest(".studio-layout-actions");
        element(pick, "span", compact ? tr("imageStyles") : label, "studio-style-label");
        if (compact) pick.title = label;
        pick.ariaLabel = ids.length ? tr("imageStyles") + " · " + label : label;
    }
    row.addEventListener("stylechange", sync);
    sync();
}
