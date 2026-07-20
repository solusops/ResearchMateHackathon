from __future__ import annotations

import json
from pathlib import Path
from typing import Any


DEFAULT_VOICE_SELECTION = {"model_id": "pocket-tts", "voice_id": "anshuman-normal-custom"}


class VoiceSelectionError(ValueError):
    pass


class VoiceSelectionStore:
    def __init__(self, path: Path | None = None) -> None:
        self.path = path or Path.home() / ".studybuddy" / "voice" / "default-selection.json"

    def get(self, registry: Any | None = None) -> dict[str, str]:
        selection = dict(DEFAULT_VOICE_SELECTION)
        if self.path.exists():
            try:
                value = json.loads(self.path.read_text(encoding="utf-8"))
                selection = self._coerce(value)
            except Exception:
                return dict(DEFAULT_VOICE_SELECTION)
        if registry is not None and not self._is_valid(selection, registry):
            return dict(DEFAULT_VOICE_SELECTION)
        return selection

    def set(self, payload: dict[str, Any], registry: Any) -> dict[str, str]:
        selection = self._coerce(payload)
        if not self._is_valid(selection, registry):
            raise VoiceSelectionError("Selected voice is not available")
        self.path.parent.mkdir(parents=True, exist_ok=True)
        self.path.write_text(json.dumps(selection, indent=2), encoding="utf-8")
        return selection

    @staticmethod
    def _coerce(payload: dict[str, Any]) -> dict[str, str]:
        model_id = str(payload.get("model_id") or "").strip()
        voice_id = str(payload.get("voice_id") or "").strip()
        if not model_id or not voice_id:
            raise VoiceSelectionError("Default voice selection is incomplete")
        return {"model_id": model_id, "voice_id": voice_id}

    def _is_valid(self, selection: dict[str, str], registry: Any) -> bool:
        valid_ids = {
            voice["voice_id"]
            for model in registry.catalog()
            if model.get("model_id") == selection["model_id"]
            for voice in model.get("voices", [])
        }
        return selection["voice_id"] in valid_ids


_store: VoiceSelectionStore | None = None


def get_voice_selection_store() -> VoiceSelectionStore:
    global _store
    if _store is None:
        _store = VoiceSelectionStore()
    return _store
