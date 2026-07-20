# Bundled Pocket TTS presets

Put shipped Pocket voice presets here:

```text
assets/
  voice-presets/
    pocket-tts/
      anshuman/
        preset.json
        voice_state.safetensors
```

`preset.json` shape:

```json
{
  "preset_id": "anshuman",
  "display_name": "Anshuman",
  "model_id": "pocket-tts",
  "voice_mode": "preset",
  "format": "pocket-voice-state",
  "revision": "pinned",
  "sample_rate": 24000,
  "channels": 1,
  "sha256": "<sha256 of voice_state.safetensors>"
}
```

The exported `voice_state.safetensors` is a Pocket voice-conditioning artifact, not the full Pocket model. Users still need the Pocket TTS runtime and base model assets.
