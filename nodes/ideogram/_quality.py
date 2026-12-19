"""Sampling profiles select an externally supplied diffusion model."""

# Default, minimum, maximum, model socket. Keep in sync with _studio_job.js.
PROFILES = {"fast": (3, 2, 8, "fast_model"), "standard": (12, 4, 16, "model")}


def studio_settings(design, mode):
    def mapping(value, field):
        if not isinstance(value, dict):
            raise ValueError(f"{field} must be a JSON object.")
        return value

    mapping(design, "design_json")
    settings = mapping(design.get("studio", {}), "studio")
    modes = mapping(settings.get("modeSettings", {}), "studio.modeSettings")
    selected = mapping(modes.get(mode, {}), f"studio.modeSettings.{mode}")
    return {**settings, **selected}


def sampling_profile(settings):
    quality = settings.get("quality", "fast" if settings.get("preview") else "standard")
    if quality == "preview":
        quality = "fast"
    if quality not in PROFILES:
        raise ValueError(f"Unknown Ideogram quality: {quality!r}")
    default, minimum, maximum, port = PROFILES[quality]
    value = settings.get(f"{quality}Steps")
    steps = max(minimum, min(maximum, value)) if type(value) is int else default
    return quality, steps, port
