# TS Ideogram Designer

[Русский](README.md) · **English**

**1.1.1** · [Installation](#installation) · [Models](#models-and-connections) · [Templates](#designer-and-templates) · [Mask](#edit-with-a-mask)

A fullscreen Ideogram 4.6 studio inside ComfyUI. Generate an image from a prompt, build a poster from editable layers, or replace a detail in a photograph with a painted mask. The result appears on the same canvas.

[Download ZIP](https://github.com/AlexYez/comfyui-ts-ideogram-designer/archive/refs/heads/main.zip) · [Example workflow](example_workflows/Ideogram%204.6%20Studio.json) · [Changelog](CHANGELOG.md) · By [AlexYez](https://github.com/AlexYez)

![Designer in ComfyUI showing a typographic composition made from an orange slice and peel](docs/images/en/designer.webp)

*Some screenshots show the previous version. In 1.1.1, all tools share one canvas.*

**[PolyForm Noncommercial 1.0.0](LICENSE.txt)** · You may use, modify and redistribute the original TS Ideogram Designer code and assets owned by AlexYez for noncommercial purposes under the license terms. Commercial use, including integration into paid products and services, requires separate permission from AlexYez. Third-party components and models are subject to their own licenses.

## Installation

1. Run the following command inside `ComfyUI/custom_nodes`, or extract the downloaded ZIP there. The package folder should contain `__init__.py` directly.
   ```sh
   git clone https://github.com/AlexYez/comfyui-ts-ideogram-designer.git
   ```
2. Use ComfyUI **0.48.0 or later** with built-in Ideogram 4.6 support and Python **3.10 or later**. The node uses NumPy, Pillow, SciPy and PyTorch. If a library is missing at startup, run `python -m pip install -r requirements.txt` from the package folder with the Python interpreter used by your ComfyUI installation.
3. Restart ComfyUI, refresh the page and open the [example workflow](example_workflows/Ideogram%204.6%20Studio.json). Select your installed model files in the loaders using the table below.
4. Click **Open Interface**. With the canvas empty, enter a **Prompt**, select **Standard** and click **Run**.

**Updating from 1.1.0.** Save your workflow, run `git pull --ff-only` in the package folder, restart ComfyUI and refresh the page. When you open an older workflow, Studio brings the active tab’s settings onto the shared canvas. Save a copy under a new name to keep the original.

## Models and connections

The example workflow has the connections in place. Filenames and subfolders may differ on your system. For model details, see the [Ideogram 4.6 repository](https://github.com/ideogram-oss/ideogram4.6).

| Node input | Loader selection | Folder under `ComfyUI/models` |
|---|---|---|
| `model` | Ideogram 4.6 diffusion model | `diffusion_models` |
| `fast_model` | Output of Load LoRA (Model Only), Fast only | `loras` |
| `canvas_clip` | Qwen3-VL 8B, loader type `ideogram4`. Used for generation and layout recognition | `text_encoders` |
| `magic_clip` | Branch the same encoder through the Magic Prompt LoRA. Set CLIP strength to 1 and model strength to 0 | `loras` for the LoRA |
| `vae` | FLUX.2 VAE from the Ideogram workflow | `vae` |
| `image` | Optional source from the graph. Use the editor's graph import control to load it | — |

Install [Artius Browser](https://github.com/AlexYez/comfyui-artius-browser) separately to browse assets in the left panel. Use the arrow on the left edge of the screen to toggle the left panel. Drag the panel’s right edge to resize it. You can also load reference images directly from disk.

## One canvas for every task

Enter a prompt and choose an aspect ratio using the format icons. Choose square, 16:9, 9:16, 2:3, 3:2 or **Custom**. Drop one or more references from disk or Artius into the prompt area. Click any thumbnail to crop that reference.

Leave the canvas empty for text generation. Add layers or choose a template to control composition.

| Goal | Where to put the photo |
| --- | --- |
| Keep a person’s identity, change their pose or outfit | **Object → Upload photo → Character** |
| Keep an item’s shape and colour | **Object → Upload photo → Object** |
| Place the entire photo | Drop it on the canvas and choose **Entire image** |
| Edit a whole photo or a masked region | **Photo** |

Drop a photo on the canvas to create an object, on an object to add a view, or on **Background** to set the scene. **Auto** detects what to preserve. To add an unplaced reference, use **+** below Prompt. Drag cards into Prompt to insert tags such as “@Reference 1 holds @Reference 2 by the handle.”

**Prompt Enhance** uses `canvas_clip` for layouts with layers. It refines object descriptions in one request and takes lettering and coordinates from the layout. Connect `magic_clip` for text generation and photo editing.

### Image styles

Click **Styles** beside the aspect ratio at the top of the inspector. Browse 157 styles across 14 categories or search by style or category name in English or Russian. Each card shows the same subject for comparison. Only the style description goes to the model. The sample portrait never takes a reference slot.

Choose up to three cards and click **Apply**. The first style is primary and the others add details. Click a selected card again to remove it, or remove it from the bottom of the gallery after switching categories. **×** in the inspector clears the entire selection. The workflow saves your selection. Your original prompt stays editable.

- **Generate** applies the style to the scene and includes it in Prompt Enhance when enabled.
- **Designer** overrides the template look while retaining its palette, text and layer positions. Clear the style to restore the template look.
- **Edit** applies the style to the image or masked region. Leave the prompt empty for a style change alone.

### Generation quality

The quality selected next to Run is saved in the workflow.

| Profile | Steps | Acceleration |
|---|---:|---|
| Fast | 3 (2–8) | [DMD2](https://huggingface.co/linoyts/Ideogram-4.6-dev-DMD2-2steps) |
| Standard | 12 (4–16) | Original model |

Connect the Ideogram MODEL output directly to `model` for Standard and also to **Load LoRA (Model Only)**. Connect the latter’s MODEL output to `fast_model`. The example uses LoRA strength 1. Adjust both step counts in Studio settings. The workflow saves both values.

For Fast, download `pytorch_lora_weights.safetensors` from the DMD2 repository into `ComfyUI/models/loras/ideogram`. Run the following command from this pack’s directory with ComfyUI’s Python. Select the resulting `_ComfyUI.safetensors` file in the loader. The 2 in the name refers to training. Studio defaults to 3 steps.

```sh
python tools/convert_dmd2.py ../../models/loras/ideogram/pytorch_lora_weights.safetensors
```

With the lock open, Studio picks a random seed before each run. Close the lock after a run to keep the last seed. Opening a workflow from a PNG restores that seed with the lock closed.

Prompt Enhance uses the sampling seed. Switching between Fast and Standard alone does not invalidate the cache. In Designer, moving a layer updates its position without rewriting its description. The cache holds up to 32 results and clears when ComfyUI restarts.

![Generate tab with the prompt, aspect ratio controls and a generated orange mug](docs/images/en/generate.webp)

## Designer and templates

Open **Templates** on the right. The library has 208 layouts in 20 sections. Every section except advertising mockups starts with its selectable cover. Search in English or Russian. Video covers open at 16:9 and other built-in templates at 1:1.

In **Video covers**, choose **Evolution of Editing**. Open the template first, then drop a portrait on **Presenter** and a transparent PNG on **Logo** at the top left. The template clears current references and includes no personal files. At 2048 × 1152, the model renders lettering and the logo in a single pass. Check small details before publishing.

In **Advertising mockups**, choose a billboard, bus shelter, subway car, shop window or smartphone. Add a poster or product photo below Prompt. The first reference replaces the sample. To use a different reference, select it in the artwork block. The model redraws the image, so check fine print, logos and packaging details before publishing.

Click the aspect ratio in the right inspector and choose a format or **Custom**. Designer adjusts layer positions and sizes to the new canvas. For example, a wide product card places the product on the left and its name and price on the right. If you move a layer manually, the next format change uses the updated composition as its starting point.

![Template library with search, filters and section cover cards](docs/images/en/library.webp)

- Open **Background → Backgrounds**. Choose from 100 backgrounds in 10 categories and edit the description if needed. The preview fills the canvas. Ideogram redraws the scene, so details may vary.
- Click **Text** or **Object**. Select a layer on the canvas or in the list. Its settings appear below the list and the rows stay in place. Click the overlapping squares to duplicate the layer.
- Select a card to load its composition, text and style. In **Layout**, add, move or remove text and object layers. Changing the aspect ratio keeps the composition on the canvas.
- Select an **Object** layer and open **Object library** in the inspector. Browse 197 objects with transparent previews in 22 categories or select **For this template** to narrow the results. Search in English or Russian. Choosing a card replaces the layer description and preserves its position and size. Edit the description to fit your scene. For a specific person, assign their reference photos to the layer.
- Open **Lettering library** on a text layer to browse 122 Cyrillic samples in ten categories. **With backplates** offers eight combinations of lettering and backplate colours. Edit the lettering description below the library button. Use the text field for the actual wording. Pick a colour or enter a hex value.
- Add a separate card below Prompt for each person or item. Use **+** on that card for other views of the same subject. Click a thumbnail to crop that photo. You can use up to five photos, such as three views of one person and two of another.
- Click a card number or drag any of its photos into the prompt to insert one tag, such as **@Reference 2**, for all photos on that card. Drag the tag within the prompt to move it.
- **Image.** Drop a file from your computer or Artius Browser directly onto the canvas. Choose **Entire image** and optionally enable **Remove background** in that layer’s inspector. The source file stays intact. The description can be left blank. Ideogram uses the layer as visual guidance and may redraw details.
- **Character.** Add a portrait below Prompt and drag the character card onto the canvas. Dragging it again moves the same object. The portrait supplies identity while the object description sets clothing, pose and action.
- All placed images share one of the model’s five slots, leaving four for reference photos. Without image layers, all five slots are available.
- To place someone in a specific area, select an **Object** layer and use the thumbnail picker to assign a character. Their first photo appears inside the object. Unassigned characters are arranged from left to right. Describe outfit and pose in the object, and the scene, background and lighting in the shared prompt. With five portraits, all slots are used and the sampler omits the optional image guide built from canvas layers.
- To work from an image, drop the image onto **Recognize layout** (**Scan** in a narrow panel). Recognition replaces the current layout with editable layers and sets the canvas to the source aspect ratio. Toggle the underlay off to inspect the layers on their own.
- Click **Run** to render. Switch back to **Layout** to keep editing. Selecting another template replaces the current composition.

![Lettering library with generated Cyrillic type specimens](docs/images/en/lettering.webp)

[Compare four lettering styles on the same generated cover](docs/images/ru/lettering-covers.jpg). The cards illustrate the letterforms. Check the rendered headline for spelling before publishing.

### From layout to image

**Exact typography** is enabled in Designer settings by default. When all lettering sits above the other layers and uses supported plain type styles, the studio reserves space and composites the same rendered glyphs you see on the canvas after generation. Ideogram handles integrated lettering, effects, mockups, custom font descriptions and interleaved layers. The canvas approximates these styles. Turn this setting off to let the model draw all lettering.

The background is a colour field estimated from the template. Editing the background removes it. Where possible, object samples come from template regions clear of text blocks. Assigned photos and explicitly selected samples can become a composition guide. Inferred examples are generally preview only. A microphone sample can also guide generation when its finish and mount match the description. If all five slots are in use, the original references take priority. Subject positions, lighting and shapes may vary.

For automatic background removal, install **onnxruntime** in the ComfyUI Python environment (an existing installation with CPUExecutionProvider also works). Place [u2netp.onnx from rembg](https://github.com/danielgatis/rembg/releases/download/v0.0.0/u2netp.onnx) in `ComfyUI/models/background_removal/` and restart ComfyUI. Without the model or runtime the original background remains visible. Source files are never modified.

For covers with assigned portraits and either no text or exact typography, you can optionally align faces to the layout. Place [YuNet from OpenCV Zoo](https://media.githubusercontent.com/media/opencv/opencv_zoo/main/models/face_detection_yunet/face_detection_yunet_2023mar.onnx) in `ComfyUI/models/face_detection/`. This requires OpenCV with `FaceDetectorYN`. After sampling and before typesetting, the node adjusts portrait position and scale locally using eye landmarks. Nearby details can shift slightly. Alignment is skipped without a composition guide, when matches are ambiguous or when a correction would be excessive. Move the detector out of this directory to disable alignment.

The 11 bundled Cyrillic font families come from Google Fonts. Each family includes its own [SIL OFL license](nodes/ideogram/fonts).

## Edit with a mask

Click **Photo** or drop a file on that button. For a generated image, click **Edit result**. Describe the change in Prompt. Paint over the entire object including its edges and protruding parts. An empty mask edits the whole image. **Remove source** returns to the previous layout. **Source to layout** starts a new layout with the photo as a layer.

![Edit tab showing a mask over the mug](docs/images/en/edit.webp)

**Snapback** automatically restores areas that changed very little. Full-frame edits can still redraw details. Use a mask when the remaining pixels must stay identical.

For masked edits, the model receives a crop with extra context. The generation resolution slider sets the working size of that crop. The node composites the edit back into the full-resolution original and feathers the edge inward. Pixels outside the mask stay unchanged. In **Result**, drag the white divider to compare the original on the left with the edit on the right.

## Resolution, queue and output

- There are five image slots. The source and composition guide each use one slot when present.
- Drag the left edge of the controls panel to adjust its width. In a narrow window the panel sits below the canvas. Drag its top edge to adjust its height. Studio remembers both sizes. You can also focus the divider with Tab and move it with the arrow keys.
- The header slider sets generation resolution. Four levels range from 1024 × 1024 to 2048 × 2048 for square images. Open settings ⚙ to set the reference resolution. **Automatic** considers image purpose and the number of views per person. Manual limits are 0.5 / 1 / 2 / 4 / 16 MP per image within the shared budget.
- A dot beside **Result** means settings have changed since that run. Restore the earlier settings or run again.
- In Designer, choose text alignment below the color picker. Text bounds guide the model.
- The first stroke activates **Mask active**. Erasing the last stroke switches back to **Full image**. Check the status before running an edit.
- **Run** changes to **Cancel** while your job is queued and **Stop** while it is running. Both actions target just that job.
- PNGs are saved to `ComfyUI/output/images/ideogram`. Each filename starts with `ideogram_` and includes the date, time and a unique suffix. Connect `image` to a separate saver for another copy. The remaining outputs are `json_prompt`, `width` and `height`.
- Save the workflow to keep layers, prompts, settings and mask strokes. When moving a workflow to another machine, copy the linked images too. The studio follows the ComfyUI theme. Open the gear menu to choose the language and accent color.

With metadata enabled, read `ideogram_input_prompt` for the original description and `positive_prompt` for the final prompt. The `seed` and `generation_parameters` fields record the settings used. Drop the PNG into ComfyUI to reopen its `workflow`. The execution graph is stored separately in `comfy_prompt`.

## Troubleshooting

**Empty galleries after a restart.** Wait for ComfyUI to finish starting, then close and reopen Studio. It will retry the failed request.

**The node is missing after installation.** Check the package folder depth, your ComfyUI version and the startup log for import errors. After installing missing dependencies, restart ComfyUI and refresh the page.

**A loader in the example is marked red.** Select the matching file from your own model list. If the CLIP loader does not offer `ideogram4`, update to a ComfyUI build with model support.

**Generation runs out of GPU memory.** Lower the generation resolution and reference quality. For a local edit, paint a mask around the object.

Version **1.1.1** · For a bug report, include the ComfyUI and node versions, the active mode and steps to reproduce in [GitHub Issues](https://github.com/AlexYez/comfyui-ts-ideogram-designer/issues).
