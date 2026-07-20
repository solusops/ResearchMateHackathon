from app.routers.voice import router, voice_catalog


def test_voice_catalog_exposes_only_researchmate_tts_options():
    payload = voice_catalog()

    assert payload["default_selection"] == {
        "model_id": "pocket-tts",
        "voice_id": "anshuman-normal-custom",
    }
    assert {model["model_id"] for model in payload["models"]} == {"pocket-tts", "piper"}


def test_voice_router_keeps_only_catalog_selection_and_status_routes():
    assert {route.path for route in router.routes} == {
        "/api/voice/catalog",
        "/api/voice/default-selection",
        "/api/voice/status",
    }
