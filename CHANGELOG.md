# Changelog · История изменений

[Руководство на русском](README.md) · [English guide](README.en.md)

## 1.1.1 — 2026-12-19

### Русский

- Генерация по тексту, работа со слоями и редактирование фото объединены на одном холсте. Настройки выбранного слоя открываются под списком слоёв.
- На карточке референса можно выбрать **Авто**, **Персонаж** или **Предмет**. Дополнительные ракурсы добавляются на ту же карточку. При перенумерации референсов буквальные надписи в JSON сохраняются.
- Добавлены 100 фонов и единая библиотека из 197 объектов с прозрачными превью. Описания пресетов можно редактировать. В поддерживаемых макетах **Точная типографика** сохраняет начертание и текст при выводе.
- Snapback работает автоматически. Индикатор показывает, применяется ли правка ко всему кадру или к выделенному фрагменту. Исправлено округление координат кисти размером 1 пиксель и размеров холста в пользовательских форматах.
- После временного сбоя связи студия повторяет загрузку каталогов при следующем открытии. Чтение файлов каталога вынесено из основного потока сервера.
- Исправлены очистка отменённых заданий и восстановление превью подключённых изображений после перезапуска. Для некорректных настроек workflow добавлены сообщения с названием проблемного поля.

### English

- Text generation, layer editing and photo edits now share one canvas. The selected layer’s controls appear below the layer list.
- Choose **Auto**, **Character** or **Object** on each reference card. Add more views to the same card. Renumbering references now preserves literal lettering in JSON prompts.
- Added 100 backgrounds and a unified library of 197 objects with transparent previews. Edit preset descriptions directly. **Exact typography** preserves wording and letterforms in supported layouts.
- Snapback runs automatically. The mask indicator shows whether the edit affects the full image or a selected area. Fixed rounding for one-pixel brush strokes and custom canvas sizes.
- Reopening Studio retries failed gallery requests. Catalogue files load off the server’s main event loop.
- Fixed cleanup of cancelled jobs and recovery of connected image previews after a restart. Invalid workflow settings now identify the affected field.

## 1.1.0 — 2026-12-17

### Русский

- В Дизайнере Prompt Enhance переводит описания и уточняет детали объектов за один запрос. Текст надписей и координаты берутся из макета.
- Фон редактируется отдельно. Исправлено размещение заголовков и подписей в макетах с персонажами.
- Добавлены каталоги объектов, начертаний и стилей. Можно сочетать до трёх стилей и группировать фотографии одного персонажа.
- В режиме редактирования улучшена растушёвка границ маски и добавлен переключатель Snapback.
- Для Fast подключите модель с LoRA к входу fast_model. В обновлённом примере Fast использует DMD2 и 3 шага, Standard использует базовую модель и 12 шагов.

### English

- Designer now translates descriptions and refines object details in one Prompt Enhance request. The layout supplies exact lettering and coordinates.
- Edit the background separately. Improved heading and caption placement in layouts with character references.
- Browse objects, lettering and image styles. Combine up to three styles and group photos of the same person.
- Improved mask feathering and added a Snapback toggle in Edit.
- For Fast, connect a LoRA-patched model to fast_model. The updated example uses DMD2 with 3 steps for Fast and the base model with 12 steps for Standard.

## 1.0.0 — 2026-12-10

### Русский

- Первый публичный выпуск самостоятельной ноды TS Ideogram Designer для локальной работы с Ideogram 4.6.
- Три режима в полноэкранном интерфейсе: генерация по тексту, дизайн по слоям и редактирование изображения. В каталоге 19 разделов и 209 доступных макетов, включая обложки разделов.
- Распознавание композиции по изображению, Magic Prompt, несколько референсов с кадрированием и интеграция с Artius Browser.
- Кисть и ластик для маски. Локальная генерация обрабатывает выделенный фрагмент с окружением и возвращает его в исходный кадр. Результат можно сравнить с оригиналом ползунком.
- Выбор рабочего разрешения и качества референсов, предварительная генерация за 4 шага или обычная за 12, прогресс и остановка по вкладкам. Русский и английский интерфейс.

### English

- First public version of the standalone TS Ideogram Designer node for running Ideogram 4.6 locally.
- Three fullscreen modes: text-to-image generation, layered design and image editing. The library includes 209 selectable layouts across 19 sections, including each section cover.
- Image-to-layout recognition, Magic Prompt, multiple crop-ready references and Artius Browser integration.
- Brush and eraser masking. Local edits process a crop with surrounding context, then composite it back at source resolution. Drag the divider to compare the result with the original.
- Separate controls for sampling resolution and reference quality, 4-step Preview or 12-step generation, progress and per-tab job cancellation. English and Russian interfaces.
