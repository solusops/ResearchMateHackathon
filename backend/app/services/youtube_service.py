"""YouTube search and transcript fetching.

Isolated here so InfinityWikiAgent doesn't directly import httpx/youtube_transcript_api.
"""
from typing import Any, Dict, List

import httpx


async def search_videos(query: str, api_key: str, max_results: int = 3) -> List[Dict[str, Any]]:
    if not api_key:
        return []
    async with httpx.AsyncClient(timeout=10) as client:
        resp = await client.get(
            "https://www.googleapis.com/youtube/v3/search",
            params={
                "part": "snippet",
                "q": query,
                "type": "video",
                "maxResults": max_results,
                "key": api_key,
            },
        )
        if resp.status_code != 200:
            return []  # bad key, quota exceeded, etc. -> degrade silently
    return resp.json().get("items", [])


def fetch_transcript(video_id: str, max_chunks: int = 100) -> str:
    from youtube_transcript_api import YouTubeTranscriptApi

    def chunk_text(chunk: Any) -> str:
        if isinstance(chunk, dict):
            return str(chunk.get("text", ""))
        return str(getattr(chunk, "text", ""))

    try:
        chunks = YouTubeTranscriptApi.get_transcript(video_id, languages=["en", "en-US", "en-GB"])
    except Exception:
        try:
            transcripts = YouTubeTranscriptApi.list_transcripts(video_id)
        except Exception:
            return ""
        transcript = None
        for candidate in transcripts:
            if getattr(candidate, "language_code", "").lower().startswith("en"):
                transcript = candidate
                break
        if transcript is None:
            try:
                transcript = transcripts.find_generated_transcript(["en", "en-US", "en-GB"])
            except Exception:
                transcript = None
        if transcript is None:
            try:
                transcript = transcripts.find_transcript(["en", "en-US", "en-GB"])
            except Exception:
                transcript = None
        if transcript is None:
            for candidate in transcripts:
                transcript = candidate
                break
        if transcript is None:
            return ""
        try:
            chunks = transcript.fetch()
        except Exception:
            return ""
    return " ".join(text for text in (chunk_text(c) for c in chunks[:max_chunks]) if text)
