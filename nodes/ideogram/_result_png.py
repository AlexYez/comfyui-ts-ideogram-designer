"""Persist the generated image and workflow for ComfyUI and metadata readers."""

import json
from datetime import datetime
from pathlib import Path
from uuid import uuid4

import folder_paths
from comfy.cli_args import args
from PIL import Image
from PIL.PngImagePlugin import PngInfo


def save_result(image, effective_prompt, input_prompt, parameters, graph, extra_pnginfo):
    folder = Path(folder_paths.get_output_directory()) / "images" / "ideogram"
    folder.mkdir(parents=True, exist_ok=True)
    name = (
        datetime.now().strftime("ideogram_%Y-%m-%d_%H-%M-%S_%f") + "_" + uuid4().hex[:8] + ".png"
    )
    pixels = image[0].detach().cpu().mul(255).round().clamp(0, 255).byte().numpy()
    metadata = None
    if not args.disable_metadata:
        metadata = PngInfo()
        if graph is not None:
            # Keep the executable graph separate from the generation metadata.
            # Readers treat an API graph in "prompt" as the sole seed source.
            metadata.add_text("comfy_prompt", json.dumps(graph))
        if extra_pnginfo and "workflow" in extra_pnginfo:
            metadata.add_text("workflow", json.dumps(extra_pnginfo["workflow"]))
        metadata.add_itxt("positive_prompt", effective_prompt)
        metadata.add_itxt("ideogram_input_prompt", input_prompt)
        metadata.add_text("seed", str(parameters["seed"]))
        metadata.add_text("generation_parameters", json.dumps(parameters))
    Image.fromarray(pixels).save(folder / name, pnginfo=metadata)
    return {"filename": name, "subfolder": "images/ideogram", "type": "output"}
