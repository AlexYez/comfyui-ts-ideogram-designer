# TS Ideogram Designer

[Русский](README.md) · **English**

A fullscreen Ideogram 4.6 studio inside ComfyUI. Generate an image from a prompt, build a poster from editable layers, or replace a detail in a photograph with a painted mask. The result appears on the same canvas.

[Download ZIP](https://github.com/AlexYez/comfyui-ts-ideogram-designer/archive/refs/heads/main.zip) · [Example workflow](example_workflows/Ideogram%204.6%20Studio.json) · [Changelog](CHANGELOG.md) · By [AlexYez](https://github.com/AlexYez)

![Designer in ComfyUI showing a typographic composition made from an orange slice and peel](docs/images/en/designer.webp)

**[PolyForm Noncommercial 1.0.0](LICENSE.txt)** · You may use, modify and redistribute the original TS Ideogram Designer code and assets owned by AlexYez for noncommercial purposes under the license terms. Commercial use, including integration into paid products and services, requires separate permission from AlexYez. Third-party components and models are subject to their own licenses.

## Installation

1. Run the following command inside `ComfyUI/custom_nodes`, or extract the downloaded ZIP there. The package folder should contain `__init__.py` directly.
   ```sh
   git clone https://github.com/AlexYez/comfyui-ts-ideogram-designer.git
   ```
2. Use ComfyUI **0.48.0 or later** with built-in Ideogram 4.6 support and Python **3.10 or later**. The node uses NumPy, Pillow, SciPy and PyTorch. If a library is missing at startup, run `python -m pip install -r requirements.txt` from the package folder with the Python interpreter used by your ComfyUI installation.
3. Restart ComfyUI, refresh the page and open the [example workflow](example_workflows/Ideogram%204.6%20Studio.json). Select your installed model files in the loaders using the table below.
4. Click **Open Interface** on the **TS Ideogram Designer** node. For your first image, switch to **Generate**, enter a prompt, turn on **Preview** and click **Run** at the top right.

To update a Git installation, run `git pull --ff-only` in the package folder and restart ComfyUI.

## Models and connections

The example workflow has the connections in place. Filenames and subfolders may differ on your system. For model details, see the [Ideogram 4.6 repository](https://github.com/ideogram-oss/ideogram4.6).

| Node input | Loader selection | Folder under `ComfyUI/models` |
|---|---|---|
| `model` | Ideogram 4.6 diffusion model | `diffusion_models` |
| `canvas_clip` | Qwen3-VL 8B, loader type `ideogram4`. Used for generation and layout recognition | `text_encoders` |
| `magic_clip` | Branch the same encoder through the Magic Prompt LoRA. Set CLIP strength to 1 and model strength to 0 | `loras` for the LoRA |
| `vae` | FLUX.2 VAE from the Ideogram workflow | `vae` |
| `image` | Optional source from the graph. Use the editor's graph import control to load it | — |

Install [Artius Browser](https://github.com/AlexYez/comfyui-artius-browser) separately to browse assets in the left panel. Drag its right edge to resize it. You can also load reference images directly from disk.

## Generate from text

Enter a prompt and choose an aspect ratio using the format icons. Choose square, 16:9, 9:16, 2:3, 3:2 or **Custom**. Drop one or more references from disk or Artius into the prompt area. Click any thumbnail to crop that reference.

**Magic Prompt** below the prompt field enhances the description using its own encoder branch. The top progress bar tracks enhancement and then sampling. **Preview** uses 4 steps, while a regular run uses 12. Intermediate images appear on the canvas starting at step three.

![Generate tab with the prompt, aspect ratio controls and a generated orange mug](docs/images/en/generate.webp)

## Designer and templates

Open **Templates** on the right. The library has 209 layouts in 19 sections. Each section starts with its selectable cover, followed by ten more designs. Search in English or Russian. Video covers use a widescreen 16:9 layout.

![Template library with search, filters and section cover cards](docs/images/en/library.webp)

- Select a card to load its composition, text and style. In **Layout**, add, move or remove text and object layers. Changing the aspect ratio keeps the composition on the canvas.
- To work from an image, load an underlay and click **Recognize Layout**. Recognition replaces the current layout with editable layers and sets the canvas to the source aspect ratio. Toggle the underlay off to inspect the layers on their own.
- Click **Run** to render. Switch back to **Layout** to keep editing. Selecting another template replaces the current composition.

## Edit with a mask

Load the original image and describe the change. To edit one area, paint over the object with the brush. Use the eraser to trim the mask. A circle previews the brush diameter as you adjust it. Leave the mask empty to edit the whole image.

![Edit tab showing a brush mask on the mug, the edit instruction and brush size control](docs/images/en/edit.webp)

The model processes a crop around the mask with extra context. The generation resolution slider sets the working size of that crop. The node composites it back into the full-resolution original and feathers the edge inward, preserving pixels outside the mask. In **Result**, drag the white divider to compare the original on the left with the edit on the right.

## Resolution, queue and output

- The header has separate sliders for generation resolution and reference quality. Four generation levels range from 1024 × 1024 to 2048 × 2048 for square images. Reference levels are 0.5 / 1 / 2 / 4 / 16 MP per image. Multiple references share a total budget.
- Each tab supports one outstanding job. Queue a design while an edit is running. Stop or cancel acts on the selected tab’s job. **Clear** resets the selected tab after confirmation.
- Completed PNGs are saved to `ComfyUI/output/images/ideogram` with the local date, time and a unique suffix. Connect the `image` output to a separate saver if needed. The other outputs are `json_prompt`, `width` and `height`.
- Save the workflow to keep layers, prompts, settings and mask strokes. When moving a workflow to another machine, copy the linked images too. The studio follows the ComfyUI theme. Open the gear menu to choose the language and accent color.

## Troubleshooting

**The node is missing after installation.** Check the package folder depth, your ComfyUI version and the startup log for import errors. After installing missing dependencies, restart ComfyUI and refresh the page.

**A loader in the example is marked red.** Select the matching file from your own model list. If the CLIP loader does not offer `ideogram4`, update to a ComfyUI build with model support.

**Generation runs out of GPU memory.** Lower the generation resolution and reference quality. For a local edit, paint a mask around the object.

Version **1.0.0** · For a bug report, include the ComfyUI and node versions, the active mode and steps to reproduce in [GitHub Issues](https://github.com/AlexYez/comfyui-ts-ideogram-designer/issues).
