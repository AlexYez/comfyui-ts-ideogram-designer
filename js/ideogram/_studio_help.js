import {t} from "./_ideogram_shared.js";
import {labels, studioLocale} from "./_studio_locale.js";

// Keys can be assigned to any control or its label with data-help.
const hints = {
    imageStyles: ["Выберите до трёх стилей и нажмите «Применить». Первый задаёт основу, остальные добавляют детали. При редактировании с маской изменится только выделенная область.", "Choose up to three styles and click Apply. The first is primary and the others add details. A masked edit applies the blend only inside the mask."],
    useResult: ["Открыть готовую картинку как новый исходник для редактирования.", "Use the finished image as the new edit source."],
    clearStyle: ["Убрать выбранные стили, сохранив промпт и макет.", "Clear the selected styles and keep your prompt and layout."],
    fixedSeed: ["Закрытый замок фиксирует seed. Открытый замок выбирает случайный seed при запуске.", "A closed lock holds the seed fixed. An open lock picks a random seed on each run."],
    seedValue: ["Введите целое число от 0 до 9007199254740991.", "Enter a whole number from 0 to 9007199254740991."],
    tips: ["Показывать пояснения при наведении мыши или переходе к элементу с клавиатуры.", "Show explanations when you hover or move keyboard focus to a control."],
    fast: ["Модель на входе fast_model. Выберите LoRA во внешнем загрузчике.", "Uses fast_model. Choose the LoRA in the external loader."],
    standard: ["Исходная модель без ускоряющей LoRA.", "Uses the base model without an acceleration LoRA."],
    fastSteps: ["От 2 до 8 шагов. Для DMD2 по умолчанию 3.", "2–8 steps. Defaults to 3 for DMD2."],
    standardSteps: ["От 4 до 16 шагов. По умолчанию 12.", "4–16 steps. Defaults to 12."],
    magic: ["Перед генерацией модель дополнит описание сцены деталями.", "Let the model expand your scene description before generating the image."],
    workingSize: ["Установите разрешение генерации в мегапикселях. При редактировании по маске оно применяется к выделенному фрагменту.", "Set the generation resolution in megapixels. For masked edits it applies to the selected crop."],
    exactType: ["Обычные надписи верхнего слоя наносятся поверх готового кадра тем же шрифтом, что на холсте. Сложные эффекты и встроенные надписи рисует Ideogram. Выключите, чтобы все надписи рисовала модель.", "Simple foreground text is composited using the same font as on the canvas. Ideogram renders integrated lettering and artistic effects. Turn this off to let the model draw all text."],
    refs: ["Авто учитывает число ракурсов персонажа и сохраняет больше деталей на мокапах. Вручную можно ограничить разрешение каждой фотографии.", "Automatic accounts for alternate views of a person and retains more detail in mockups. Choose a manual limit per reference."],
    prompt: ["Создать изображение по описанию и референсам.", "Create an image from a prompt and optional references."],
    designer: ["Собрать композицию из слоёв и задать начертание текста.", "Compose a layout with layers and style its lettering."],
    edit: ["Изменить исходную фотографию по промпту и маске.", "Edit a source photo using a prompt and an optional mask."],
    result: ["Посмотреть последнюю генерацию этого режима.", "View the latest image generated in this mode."],
    layout: ["Вернуться к редактированию композиции на холсте.", "Return to editing the composition on the canvas."],
    run: ["Отправить текущие настройки этого режима в очередь генерации.", "Queue a generation using this mode’s current settings."],
    stop: ["Остановить текущее задание этого режима.", "Stop the active job for this mode."],
    cancelQueued: ["Убрать это задание из очереди.", "Remove this job from the queue."],
    settings: ["Настроить шаги генерации, цвет интерфейса, язык и подсказки.", "Adjust sampling steps, accent color, language and tooltips."],
    resetMode: ["Сбросить настройки и содержимое текущего режима. Потребуется подтверждение.", "Reset this mode’s settings and contents after confirmation."],
    paint: ["Закрасьте область исходника, которую нужно изменить.", "Paint over the part of the source image to change."],
    erase: ["Сотрите часть нарисованной маски.", "Erase part of the painted mask."],
    brush: ["Измените диаметр кисти или ластика в пикселях.", "Adjust the brush or eraser diameter in pixels."],
    compare: ["Потяните разделитель, чтобы сравнить исходник с результатом.", "Drag to compare the original photo with the result."],
    editPrompt: ["Опишите, что нужно изменить в исходном изображении.", "Describe what should change in the source image."],
    text: ["Опишите сюжет, освещение и детали будущего изображения.", "Describe the scene, lighting and details of the image."],
    clear: ["Удалить все мазки маски с исходного изображения.", "Remove all mask strokes from the source image."],
    underlay: ["Показать или скрыть исходную картинку под слоями макета.", "Show or hide the source image behind the layout layers."],
    aspect: ["Выбрать пропорции холста или ввести свои.", "Choose canvas proportions or enter your own."],
    filter: ["Показать карточки этой категории.", "Show the cards in this category."],
    style: ["Применить это начертание к выбранному тексту.", "Apply this lettering style to the selected text."],
    objectCard: ["Заменить описание выбранного объекта.", "Replace the selected object's description."],
    template: ["Открыть раздел или применить выбранный вариант макета.", "Open a category or apply the selected layout variant."],
    collapseBrowser: ["Свернуть Artius Browser.", "Collapse Artius Browser."],
    browser: ["Открыть библиотеку Artius слева и перетаскивать изображения в студию.", "Open the Artius library on the left to drag images into the studio."],
    resize: ["Потяните границу панели. С клавиатуры используйте стрелки.", "Drag the panel edge, or focus it and use the arrow keys."],
    color: ["Выбрать акцентный цвет интерфейса студии.", "Choose the studio’s interface accent color."],
    language: ["Выбрать язык студии или использовать язык ComfyUI.", "Choose the studio language or follow ComfyUI."],
    idea: ["Опишите весь кадр. Положение и оформление отдельных элементов задаются в слоях.", "Describe the whole image. Use individual layers to position and style its elements."],
    search: ["Введите часть названия, чтобы отфильтровать карточки.", "Type part of a name to filter the cards."],
    source: ["Выбрать исходное изображение для редактирования.", "Choose the source image to edit."],
    originalView: ["Вернуться к исходному изображению и редактированию маски.", "Return to the source image and its mask tools."],
    choose: ["Загрузить исходное изображение с компьютера.", "Load the source image from your computer."],
    close: ["Закрыть это окно и вернуться к предыдущему экрану.", "Close this window and return to the previous screen."],
    templates: ["Открыть каталог и выбрать готовую композицию.", "Browse the catalog and choose a layout."],
    layers: ["Выбрать слой и изменить его содержимое или оформление.", "Select a layer to change its content or appearance."],
    ink: ["Задать цвет букв выбранного текстового слоя.", "Set the lettering color of the selected text layer."],
    removeBackground: ["Убрать фон этого слоя на холсте и в образце для генерации. Исходный файл не изменится.", "Remove the background from this layer on the canvas and in the generation guide. The original file stays intact."],
    imageDirection: ["Опишите нужные изменения. Оставьте поле пустым, чтобы сохранить вид изображения.", "Describe changes or leave blank to preserve the appearance of the image."],
    autoRole: [
        "Авто. Модель определяет по фото, что сохранить — черты лица персонажа или форму, цвет и детали предмета. Если в кадре есть и человек, и предмет, выберите нужную роль вручную.",
        "Auto. The model decides whether to preserve facial features or an object’s shape, colors and details. If the photo shows both a person and an object, choose a role manually."
    ],
    characterDrop: ["Добавьте снимки одного человека или предмета. Выберите роль на карточке. Перетащите фото на холст, чтобы задать положение объекта.", "Add views of one person or item. Choose the role on the card. Drop on the canvas to position an object."],
    openSource: ["Выберите файл или перетащите его сюда для редактирования. Маска ограничивает область правки.", "Choose or drop the original here to edit it. Paint a mask to limit the edit."],
    addImage: ["Разместить картинку на холсте. Фон можно убрать в настройках слоя.", "Place a picture on the canvas. Remove its background in the layer inspector."],
    sourceLayers: ["Создать макет из исходника. Для переноса готовых правок сначала выберите «Редактировать результат».", "Start a layout from the source. To include edits, choose Edit result first."],
    productRole: [
        "Предмет. Модель старается сохранить форму, пропорции, цвет, материал и отличительные детали предмета. В промпте можно изменить ракурс, освещение и окружение. Мелкие надписи и логотипы могут отличаться.",
        "Object. The model aims to preserve the object’s shape, proportions, colors, materials and distinctive details. Use the prompt to change the angle, lighting or setting. Small lettering and logos may vary."
    ],
    characterRole: [
        "Персонаж. Фото задаёт черты лица и узнаваемую внешность. Несколько снимков в одной карточке показывают одного человека с разных ракурсов. Одежду, позу, действие и освещение задайте в промпте или описании слоя.",
        "Character. The photos guide facial features and identity. Multiple photos on one card show different views of the same person. Describe the outfit, pose, action and lighting in the prompt or layer description."
    ],
    wholeRole: [
        "Всё изображение. Фото становится слоем макета вместе с фоном и композицией. Фон можно убрать в настройках слоя. Этот режим доступен для одной фотографии.",
        "Entire image. The photo becomes a layout layer with its background and composition. You can remove the background in the layer settings. This option requires a single photo."
    ],
    objectReference: ["Свяжите слой с карточкой персонажа или предмета.", "Link this layer to a character or product card."],
    copyPrompt: ["Скопировать в буфер обмена промпт последней генерации.", "Copy the prompt for the last generated image to the clipboard."],
    fromGraph: ["Взять изображение со входа ноды в текущем workflow.", "Read the image connected to this node in the workflow."],
    saveCrop: ["Использовать выделенный фрагмент как референс.", "Use the selected crop as the reference."],
    cancelCrop: ["Закрыть кадрирование и сохранить прежнюю область.", "Close the crop editor and keep the previous framing."],
};

const controls = "[data-help],[data-tip],[data-studio-title],button,summary,input,textarea,select,[role=separator],[role=textbox],.studio-switch,.studio-crop-area";
let nextId = 0;

export function attachStudioHelp(root, language, enabled) {
    const bubble = document.createElement("div");
    bubble.className = "ts-ui-tip";
    bubble.id = "ts-ideogram-help-" + ++nextId;
    bubble.setAttribute("role", "tooltip");
    let active, timer;
    function hide() {
        clearTimeout(timer);
        if (active) {
            const ids = (active.getAttribute("aria-describedby") || "").split(" ").filter(id => id && id !== bubble.id);
            if (ids.length) active.setAttribute("aria-describedby", ids.join(" "));
            else active.removeAttribute("aria-describedby");
        }
        active = null;
        bubble.remove();
    }
    // Keep native titles as help content so disabling hints also suppresses
    // browser tooltips. Dynamic inspectors and modal dialogs use the same path.
    function takeTitle(el) {
        if (el.hasAttribute("title") && !el.closest(".studio-mount")) {
            el.dataset.studioTitle = el.title;
            el.removeAttribute("title");
        }
    }
    function scan(el) {
        if (!(el instanceof Element)) return;
        takeTitle(el);
        el.querySelectorAll("[title]").forEach(takeTitle);
    }
    const observer = new MutationObserver(list => {
        for (const change of list) {
            if (change.type === "attributes") takeTitle(change.target);
            else change.addedNodes.forEach(scan);
        }
        if (active && !active.isConnected) hide();
    });
    scan(root);
    observer.observe(root, {subtree:true, childList:true, attributes:true, attributeFilter:["title"]});
    function description(el) {
        const lang = studioLocale(language()), words = labels[lang];
        if (el.matches(".studio-stale")) return words.oldResult;
        const field = el.closest("[data-help],[data-tip]");
        const key = field?.dataset.help;
        const hint = id => hints[id]?.[lang === "ru" ? 0 : 1];
        if (key && hint(key)) return hint(key);
        if (field?.dataset.tip) {
            return t(field.dataset.tip, lang, {n:field.dataset.tipN});
        }
        const label = el.ariaLabel || el.labels?.[0]?.firstChild?.textContent?.trim() || el.placeholder || el.textContent.trim();
        if (el.matches(".library-search")) return hint("search");
        if (el.matches(".library-close,.studio-close")) return hint("close");
        if (el.matches(".studio-layer-idea textarea")) return hint("idea");
        if (el.matches(".studio-ink-controls input,.studio-ink-swatches button")) return hint("ink") + (el.dataset.studioTitle ? " " + el.dataset.studioTitle : "");
        if (el.matches(".studio-settings button")) return hint("color") + " " + label;
        if (el.matches(".studio-crop-area")) return words.cropHint;
        if (el.matches(".studio-tools button") && label === words.source) return hint("originalView");
        if (el.matches("[role=separator]")) return hint("resize");
        if (el.dataset.mode) return hint(el.dataset.mode);
        if (el.dataset.ratio) return hint("aspect");
        if (el.matches(".library-filters button")) return hint("filter") + " " + label;
        if (el.matches(".studio-object-library .library-card")) return hint("objectCard") + " " + label;
        if (el.matches(".library-card")) return hint(el.closest(".studio-font-library") ? "style" : "template") + " " + label;
        if (el.matches(".studio-run") && label.includes(words.run)) return hint("run");
        const named = Object.keys(hints).find(id => words[id] && words[id] === label);
        return hint(named) || el.dataset.studioTitle || el.closest("[data-studio-title]")?.dataset.studioTitle || label;
    }
    function enter(event) {
        if (!enabled() || event.buttons || event.target.closest(".studio-mount")) return;
        const target = event.target.closest(controls);
        if (!target || target === active || !root.contains(target)) return;
        hide();
        const text = description(target);
        if (!text) return;
        active = target;
        timer = setTimeout(() => {
            if (!enabled() || !target.isConnected) return hide();
            (target.closest("dialog[open]") || root).append(bubble);
            bubble.textContent = text;
            bubble.classList.add("is-visible");
            const rect = target.getBoundingClientRect();
            const left = Math.max(6, Math.min(innerWidth - bubble.offsetWidth - 6, rect.left + (rect.width - bubble.offsetWidth) / 2));
            const top = rect.bottom + bubble.offsetHeight + 12 < innerHeight ? rect.bottom + 6 : Math.max(6, rect.top - bubble.offsetHeight - 6);
            Object.assign(bubble.style, {left:left+"px", top:top+"px"});
            target.setAttribute("aria-describedby", [target.getAttribute("aria-describedby"),bubble.id].filter(Boolean).join(" "));
        }, 400);
    }
    const listeners = new AbortController();
    function listen(name, fn) { root.addEventListener(name, fn, {capture:true, signal:listeners.signal}); }
    for (const name of ["pointerover","focusin"]) listen(name, enter);
    for (const name of ["pointerout","focusout"]) listen(name, e => {
        if (!active?.contains(e.relatedTarget)) hide();
    });
    for (const name of ["pointerdown","wheel","keydown","scroll"]) listen(name, hide);
    return () => { hide(); observer.disconnect(); listeners.abort(); };
}
