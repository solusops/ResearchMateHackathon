from __future__ import annotations

from typing import Any
from urllib.parse import quote

import httpx
from pydantic import BaseModel, Field


WIKIPEDIA_API = "https://en.wikipedia.org/w/api.php"
WIKIPEDIA_REST = "https://en.wikipedia.org/api/rest_v1"
USER_AGENT = "ResearchMate/0.1 (local desktop research assistant)"


class WikipediaSearchResult(BaseModel):
    title: str
    description: str = ""
    url: str = ""


class WikipediaPage(BaseModel):
    title: str
    extract: str
    url: str
    image_url: str = ""
    thumbnail_url: str = ""
    sections: list[str] = Field(default_factory=list)
    attribution: str


class WikipediaService:
    async def search(self, query: str, limit: int = 5) -> list[WikipediaSearchResult]:
        query = query.strip()
        if not query:
            return []
        async with httpx.AsyncClient(timeout=8.0, headers={"User-Agent": USER_AGENT}) as client:
            resp = await client.get(
                WIKIPEDIA_API,
                params={
                    "action": "opensearch",
                    "search": query,
                    "limit": limit,
                    "namespace": 0,
                    "format": "json",
                },
            )
            resp.raise_for_status()
            data = resp.json()
        titles = data[1] if len(data) > 1 else []
        descriptions = data[2] if len(data) > 2 else []
        urls = data[3] if len(data) > 3 else []
        return [
            WikipediaSearchResult(
                title=str(title),
                description=str(descriptions[i] if i < len(descriptions) else ""),
                url=str(urls[i] if i < len(urls) else ""),
            )
            for i, title in enumerate(titles)
        ]

    async def page(self, title: str) -> WikipediaPage:
        title = title.strip()
        if not title:
            raise ValueError("Wikipedia page title is required")
        async with httpx.AsyncClient(timeout=8.0, headers={"User-Agent": USER_AGENT}) as client:
            summary_resp = await client.get(f"{WIKIPEDIA_REST}/page/summary/{quote(title, safe='')}")
            summary_resp.raise_for_status()
            summary = summary_resp.json()
            sections = await self._sections(client, summary.get("title") or title)

        page_title = str(summary.get("title") or title)
        url = (
            summary.get("content_urls", {})
            .get("desktop", {})
            .get("page", f"https://en.wikipedia.org/wiki/{quote(page_title.replace(' ', '_'))}")
        )
        thumbnail = _image_source(summary.get("thumbnail"))
        original = _image_source(summary.get("originalimage"))
        return WikipediaPage(
            title=page_title,
            extract=str(summary.get("extract") or ""),
            url=str(url),
            image_url=original or thumbnail,
            thumbnail_url=thumbnail,
            sections=sections,
            attribution=f"Wikipedia contributors, {page_title}, Wikipedia, The Free Encyclopedia.",
        )

    async def resolve(self, query: str) -> WikipediaPage | None:
        query = query.strip()
        results = await self.search(query, limit=5)
        if not results:
            return None
        exact = next((result for result in results if result.title == query), None)
        return await self.page((exact or results[0]).title)

    async def _sections(self, client: httpx.AsyncClient, title: str) -> list[str]:
        try:
            resp = await client.get(
                WIKIPEDIA_API,
                params={
                    "action": "parse",
                    "page": title,
                    "prop": "sections",
                    "format": "json",
                },
            )
            if resp.status_code != 200:
                return []
            data = resp.json()
            return [
                str(section.get("line"))
                for section in data.get("parse", {}).get("sections", [])
                if section.get("line")
            ][:8]
        except Exception:
            return []


def _image_source(value: Any) -> str:
    if isinstance(value, dict):
        return str(value.get("source") or value.get("url") or "")
    return ""
