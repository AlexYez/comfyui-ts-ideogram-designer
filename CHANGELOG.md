# Changelog · История изменений

[Руководство на русском](README.md) · [English guide](README.en.md)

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
