import os
from pathlib import Path
from typing import Optional

from fastapi import APIRouter
from fastapi.responses import HTMLResponse, JSONResponse
from pydantic import BaseModel

from app.agents.cerebras_client import CerebrasClient
from app.services.student_memory import StudentMemoryService

router = APIRouter(prefix="/api", tags=["health"])

_client: CerebrasClient | None = None

# All keys the frontend can configure
_KEY_NAMES = ["CEREBRAS_API_KEY", "TAVILY_API_KEY", "YOUTUBE_API_KEY"]
_ENV_PATH = Path(__file__).resolve().parents[2] / ".env"


def _get_client() -> CerebrasClient:
    global _client
    if _client is None:
        _client = CerebrasClient()
    return _client


@router.get("/health")
def health():
    health_data = _get_client().get_health()
    health_data["deployment_env"] = os.getenv("DEPLOYMENT_ENV", "desktop")
    return health_data


@router.get("/memory/graph", response_class=HTMLResponse)
async def memory_graph(scope: str = "profile", project_id: str = ""):
    """Render the student's accumulated Cognee memory graph to self-contained HTML.

    Read-only and additive: it exercises Cognee's NATIVE graph renderer so a student can
    actually *see* what the app remembers about them -> the most direct proof the memory
    is real and persistent. It never touches the study flow, and it degrades gracefully:
    an empty graph (fresh install) or any renderer difference returns a friendly page,
    never a 500, so it can't destabilise anything.
    """
    empty_page = (
        "<html><body style='font-family:system-ui;padding:2rem;color:#1A3557;background:#FAF7F2'>"
        "<h2 style=\"font-family:'Libre Caslon Text',Georgia,serif\">No memory to show yet</h2>"
        "<p>Study a session and commit it &mdash; your memory graph will grow here.</p>"
        "</body></html>"
    )
    try:
        html: Optional[str] = await StudentMemoryService().visualize_memory_graph(scope=scope, project_id=project_id)
        return HTMLResponse(html or empty_page)
    except Exception as exc:  # noqa: BLE001 - endpoint must never 500
        return HTMLResponse(
            "<html><body style='font-family:system-ui;padding:2rem;color:#1A3557;background:#FAF7F2'>"
            "<h2>Memory graph unavailable</h2>"
            f"<p>The memory store isn't ready yet.</p><pre style='color:#64748B'>{exc}</pre>"
            "</body></html>"
        )


@router.get("/memory/provenance")
async def memory_provenance(project_id: str = ""):
    return JSONResponse(await StudentMemoryService().get_provenance(project_id or None))


@router.get("/memory/inventory")
async def memory_inventory(project_id: str = ""):
    return JSONResponse(await StudentMemoryService().get_schema_inventory(project_id or None))


@router.get("/memory/export")
async def memory_export(project_id: str = "", include_profile: bool = True):
    return JSONResponse(await StudentMemoryService().export_memory(project_id or None, include_profile=include_profile))


@router.get("/memory/review")
async def memory_review(project_id: str):
    return JSONResponse(await StudentMemoryService().review_project_memory(project_id))


@router.get("/keys")
def get_keys():
    """Return which API keys are currently set (never exposes actual values)."""
    return {k: bool(os.getenv(k, "")) for k in _KEY_NAMES}


class SaveKeysRequest(BaseModel):
    CEREBRAS_API_KEY: Optional[str] = None
    TAVILY_API_KEY: Optional[str] = None
    YOUTUBE_API_KEY: Optional[str] = None


@router.post("/keys")
def save_keys(req: SaveKeysRequest):
    """Persist non-empty keys to backend/.env and hot-reload into os.environ."""
    incoming = {k: v for k, v in req.model_dump().items() if v}
    if not incoming:
        return {"saved": 0}

    # Read existing .env lines (preserve keys the user didn't touch)
    existing: dict[str, str] = {}
    if _ENV_PATH.exists():
        for line in _ENV_PATH.read_text(encoding="utf-8").splitlines():
            line = line.strip()
            if "=" in line and not line.startswith("#"):
                k, _, v = line.partition("=")
                existing[k.strip()] = v.strip()

    # Merge: new values overwrite existing; keep anything else
    existing.update(incoming)

    # Write back
    _ENV_PATH.write_text(
        "\n".join(f"{k}={v}" for k, v in existing.items()) + "\n",
        encoding="utf-8",
    )

    # Hot-reload into the running process so the next LLM call uses the new key
    for k, v in incoming.items():
        os.environ[k] = v

    # Reset the cached Cerebras client so it picks up a new API key
    global _client
    _client = None

    return {"saved": len(incoming)}
