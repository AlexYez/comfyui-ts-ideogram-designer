"""ComfyUI registration for the standalone Ideogram Designer."""

from comfy_api.latest import ComfyExtension

from .nodes.ideogram.ts_ideogram_designer import TS_IdeogramDesignerStandalone

WEB_DIRECTORY = "./js"


class IdeogramDesignerExtension(ComfyExtension):
    async def get_node_list(self):
        return [TS_IdeogramDesignerStandalone]


async def comfy_entrypoint():
    return IdeogramDesignerExtension()
