from __future__ import annotations

import re

from num2words import num2words


_SENTENCE_BOUNDARY = re.compile(r"(?<=[.!?])(?:[\"')\]]*)\s+")
_FENCED_CODE = re.compile(r"```[\s\S]*?```", re.MULTILINE)
_TABLE_LINE = re.compile(r"^\s*\|.*\|\s*$")
_SOURCE_CITATION = re.compile(r"\[Source:\s*[^\]]*\]", re.IGNORECASE)
_NUMERIC_CITATION = re.compile(r"\[(?:\d+(?:\s*[-,]\s*\d+)*)\]")
_MARKDOWN_LINK = re.compile(r"\[([^\]]+)\]\(https?://[^)]+\)")
_URL = re.compile(r"https?://\S+")
_MARKDOWN_MARKER = re.compile(r"(?:^|\s)(?:#{1,6}|[-+*]|>)(?=\s)", re.MULTILINE)
_PERCENTAGE = re.compile(r"(?<![\w.])(-?\d+(?:\.\d+)?)\s*%")
_STANDALONE_NUMBER = re.compile(r"(?<![\w.])(-?\d+(?:\.\d+)?)(?![\w.])")
_SUBSCRIPT_DIGITS = str.maketrans("₀₁₂₃₄₅₆₇₈₉", "0123456789")
_DIGIT_WORDS = ("zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine")


class StableSentenceStream:
    """Incrementally emits prose sentences while ignoring code and table lines."""

    def __init__(self) -> None:
        self._line = ""
        self._sentence = ""
        self._in_fence = False

    def feed(self, token: str) -> list[str]:
        self._line += token
        emitted: list[str] = []
        while "\n" in self._line:
            line, self._line = self._line.split("\n", 1)
            emitted.extend(self._consume_line(line))
        if not self._is_special_prefix(self._line):
            emitted.extend(self._drain_inline_line())
        return emitted

    def finish(self) -> list[str]:
        emitted = self._consume_line(self._line, final=True)
        self._line = ""
        tail = normalize_for_speech(self._sentence)
        self._sentence = ""
        if tail:
            emitted.append(tail)
        return emitted

    def _consume_line(self, line: str, final: bool = False) -> list[str]:
        stripped = line.strip()
        if stripped.startswith("```"):
            self._in_fence = not self._in_fence
            return []
        if self._in_fence or _TABLE_LINE.match(line):
            return []
        if not stripped:
            self._sentence += " "
            return self._drain_sentences()
        self._sentence += (" " if self._sentence else "") + line
        return self._drain_sentences(final=final)

    def _drain_inline_line(self) -> list[str]:
        combined = self._sentence + ((" " if self._sentence else "") + self._line)
        matches = list(_SENTENCE_BOUNDARY.finditer(combined))
        if not matches:
            return []
        cut = matches[-1].end()
        stable, remainder = combined[:cut], combined[cut:]
        self._sentence = ""
        self._line = remainder
        return _split_stable(stable)

    def _drain_sentences(self, final: bool = False) -> list[str]:
        matches = list(_SENTENCE_BOUNDARY.finditer(self._sentence))
        if matches:
            cut = matches[-1].end()
            stable, self._sentence = self._sentence[:cut], self._sentence[cut:]
            return _split_stable(stable)
        if final:
            value = normalize_for_speech(self._sentence)
            self._sentence = ""
            return [value] if value else []
        return []

    @staticmethod
    def _is_special_prefix(line: str) -> bool:
        stripped = line.lstrip()
        return stripped.startswith("`") or stripped.startswith("|")


def normalize_for_speech(markdown: str) -> str:
    text = _FENCED_CODE.sub(" ", markdown)
    text = "\n".join(line for line in text.splitlines() if not _TABLE_LINE.match(line))
    text = _MARKDOWN_LINK.sub(r"\1", text)
    text = _URL.sub("", text)
    text = _SOURCE_CITATION.sub("", text)
    text = _NUMERIC_CITATION.sub("", text)
    text = _MARKDOWN_MARKER.sub(" ", text)
    text = re.sub(r"[*_~`]", "", text)
    text = re.sub(r"\s+", " ", text).strip()
    text = re.sub(r"\s+([.,!?;:])", r"\1", text)
    return text


def normalize_synthesis_notation(text: str) -> str:
    """Expand common English notation for runtimes without usable native TN."""
    value = str(text or "")
    value = value.replace("²", " squared").replace("³", " cubed")
    value = re.sub(
        r"[₀₁₂₃₄₅₆₇₈₉]+",
        lambda match: " " + " ".join(_DIGIT_WORDS[int(digit)] for digit in match.group().translate(_SUBSCRIPT_DIGITS)) + " ",
        value,
    )
    value = value.replace("+", " plus ").replace("=", " equals ")
    value = _PERCENTAGE.sub(lambda match: f"{_number_to_words(match.group(1))} percent", value)
    value = _STANDALONE_NUMBER.sub(lambda match: _number_to_words(match.group(1)), value)
    value = re.sub(r"\s+", " ", value).strip()
    return re.sub(r"\s+([.,!?;:])", r"\1", value)


def _number_to_words(value: str) -> str:
    negative = value.startswith("-")
    unsigned = value[1:] if negative else value
    if "." not in unsigned:
        words = str(num2words(int(unsigned), lang="en"))
    else:
        whole, fraction = unsigned.split(".", 1)
        fraction_words = " ".join(_DIGIT_WORDS[int(digit)] for digit in fraction)
        words = f"{num2words(int(whole or '0'), lang='en')} point {fraction_words}"
    return f"minus {words}" if negative else words


def _split_stable(text: str) -> list[str]:
    values: list[str] = []
    start = 0
    for match in _SENTENCE_BOUNDARY.finditer(text):
        value = normalize_for_speech(text[start : match.start() + 1])
        if value:
            values.append(value)
        start = match.end()
    tail = normalize_for_speech(text[start:])
    if tail:
        values.append(tail)
    return values
