"""Convert Linoy Tsaban's Ideogram 4.6 DMD2 adapter to ComfyUI's fused QKV layout."""

import argparse
from pathlib import Path

import torch
from safetensors.torch import load_file, save_file


def convert(source):
    weights = load_file(source)
    result = {}
    for i in range(34):
        prefix = f"transformer.layers.{i}.attention."
        target = f"diffusion_model.layers.{i}.attention."

        def take(projection, side):
            return weights.pop(f"{prefix}to_{projection}.lora_{side}.weight")

        # Stack independent low-rank updates in Q, K, V order without mixing heads.
        down = torch.cat([take(k, "A") for k in "qkv"])
        up = torch.block_diag(*(take(k, "B") for k in "qkv"))
        for name, a, b in (("qkv", down, up), ("o", take("out.0", "A"), take("out.0", "B"))):
            result[target + name + ".lora_down.weight"] = a
            result[target + name + ".lora_up.weight"] = b
            result[target + name + ".alpha"] = torch.tensor(float(a.shape[0]))
    if weights:
        raise ValueError("Unexpected tensors in DMD2 adapter")
    return result


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source", type=Path)
    args = parser.parse_args()
    dest = args.source.with_name("ideogram_4.6_linoyts_DMD2_2steps_ComfyUI.safetensors")
    if dest.exists():
        parser.error(f"Already exists: {dest}")
    save_file(convert(args.source), dest, metadata={
        "source": "linoyts/Ideogram-4.6-dev-DMD2-2steps", "format": "pt",
    })
    print(dest)
