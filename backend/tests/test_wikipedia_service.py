import pytest
from urllib.parse import unquote

from app.services.wikipedia_service import WikipediaService


class FakeResponse:
    def __init__(self, payload, status_code=200):
        self._payload = payload
        self.status_code = status_code

    def json(self):
        return self._payload

    def raise_for_status(self):
        if self.status_code >= 400:
            raise RuntimeError(f"HTTP {self.status_code}")


class FakeClient:
    def __init__(self, search_titles=None):
        self.calls = []
        self.search_titles = search_titles or ["Attention"]

    async def __aenter__(self):
        return self

    async def __aexit__(self, exc_type, exc, tb):
        return False

    async def get(self, url, params=None, headers=None):
        self.calls.append((url, params or {}))
        if "opensearch" in str(params):
            return FakeResponse([
                "attention",
                self.search_titles,
                [f"{title} is a cognitive process." for title in self.search_titles],
                [f"https://en.wikipedia.org/wiki/{title.replace(' ', '_')}" for title in self.search_titles],
            ])
        if "page/summary" in url:
            requested_title = unquote(url.rsplit("/", 1)[-1]).replace("_", " ")
            return FakeResponse({
                "title": requested_title,
                "extract": f"{requested_title} is the concentration of awareness on some phenomenon.",
                "content_urls": {"desktop": {"page": f"https://en.wikipedia.org/wiki/{requested_title.replace(' ', '_')}"}},
                "thumbnail": {"source": "https://upload.wikimedia.org/thumb.jpg"},
                "originalimage": {"source": "https://upload.wikimedia.org/original.jpg"},
            })
        return FakeResponse({
            "parse": {
                "sections": [
                    {"line": "History"},
                    {"line": "Research"},
                ]
            }
        })


@pytest.mark.asyncio
async def test_wikipedia_service_returns_literal_extract_and_image(monkeypatch):
    fake = FakeClient()
    monkeypatch.setattr("app.services.wikipedia_service.httpx.AsyncClient", lambda **_: fake)
    service = WikipediaService()

    results = await service.search("attention")
    page = await service.page("Attention")

    assert results[0].title == "Attention"
    assert page.title == "Attention"
    assert page.extract.startswith("Attention is the concentration")
    assert page.image_url == "https://upload.wikimedia.org/original.jpg"
    assert page.url == "https://en.wikipedia.org/wiki/Attention"
    assert page.attribution.startswith("Wikipedia contributors")


@pytest.mark.asyncio
async def test_wikipedia_service_prefers_exact_title_match(monkeypatch):
    fake = FakeClient(search_titles=["Generative pre-training", "Generative Pre-Training"])
    monkeypatch.setattr("app.services.wikipedia_service.httpx.AsyncClient", lambda **_: fake)
    service = WikipediaService()

    page = await service.resolve("Generative Pre-Training")

    assert page is not None
    assert page.title == "Generative Pre-Training"


@pytest.mark.asyncio
async def test_wikipedia_service_falls_back_to_nearest_result_when_no_exact_match(monkeypatch):
    fake = FakeClient(search_titles=["Generative AI", "Training"])
    monkeypatch.setattr("app.services.wikipedia_service.httpx.AsyncClient", lambda **_: fake)
    service = WikipediaService()

    page = await service.resolve("Generative Pre-Training")

    assert page is not None
    assert page.title == "Generative AI"
