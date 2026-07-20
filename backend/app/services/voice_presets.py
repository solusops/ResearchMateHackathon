from __future__ import annotations

import json
from pathlib import Path
from typing import Any


class VoicePresetError(ValueError):
    pass


class VoicePresetStore:
    """Looks up bundled provider voice presets shipped under assets/voice-presets/."""

    def __init__(self, bundled_root: Path | None = None) -> None:
        self.bundled_root = bundled_root or _default_bundled_voice_preset_root()

    def artifact_path(self, model_id: str, preset_id: str) -> Path:
        model_dir = _case_insensitive_child(self.bundled_root, model_id)
        preset_dir = _case_insensitive_child(model_dir, preset_id)
        metadata_path = preset_dir / "preset.json"
        if not metadata_path.exists():
            raise VoicePresetError(f"Voice preset '{preset_id}' was not found for {model_id}")
        metadata: dict[str, Any] = json.loads(metadata_path.read_text(encoding="utf-8"))
        artifact = preset_dir / str(metadata.get("artifact") or "voice_state.safetensors")
        if not artifact.exists():
            raise VoicePresetError(f"Voice preset artifact was not found for {preset_id}")
        return artifact


def _case_insensitive_child(parent: Path, name: str) -> Path:
    direct = parent / name
    if direct.exists() or not parent.exists():
        return direct
    folded = name.casefold()
    return next((child for child in parent.iterdir() if child.name.casefold() == folded), direct)


_store: VoicePresetStore | None = None


def get_voice_preset_store() -> VoicePresetStore:
    global _store
    if _store is None:
        _store = VoicePresetStore()
    return _store


def _default_bundled_voice_preset_root() -> Path:
    import os

    env = os.getenv("STUDYBUDDY_VOICE_PRESETS_DIR") or os.getenv("STUDYBUDDY_ASSETS_DIR")
    if env:
        path = Path(env)
        return path if path.name == "voice-presets" else path / "voice-presets"

    project_root = Path(__file__).resolve().parents[3]
    candidates = [
        project_root / "assets" / "voice-presets",
        Path.cwd() / "assets" / "voice-presets",
        Path.cwd().parent / "assets" / "voice-presets",
    ]
    for candidate in candidates:
        if candidate.exists():
            return candidate
    return candidates[0]
