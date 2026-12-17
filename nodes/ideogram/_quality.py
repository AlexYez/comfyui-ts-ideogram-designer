"""Sampling profiles select an externally supplied diffusion model."""

# Default, minimum, maximum, model socket. Keep in sync with _studio.js.
PROFILES = {"fast": (3, 2, 8, "fast_model"), "standard": (12, 4, 16, "model")}


def studio_settings(design, mode):
    settings = design.get("studio", {})
    return {**settings, **settings.get("modeSettings", {}).get(mode, {})}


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
