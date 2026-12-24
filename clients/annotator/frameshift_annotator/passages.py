"""Cut passages from a source file and find them again later.

Browser offsets count UTF-16 units of the original file text. Glassgraph
reports UTF-8 bytes. All conversion between the two happens here.
"""
from __future__ import annotations

import hashlib
import unicodedata
from dataclasses import dataclass
from pathlib import Path

# Glassgraph has no public command for this yet, so these are internal imports.
from glassgraph.core.retrieval_benchmark import _heading_instances, derive_evidence_records

CONTEXT = 32


class PassageError(ValueError):
    """A highlight that cannot be tied to one exact passage."""


def normalize(text: str) -> str:
    return unicodedata.normalize("NFC", text.replace("\r\n", "\n").replace("\r", "\n"))


@dataclass
class Source:
    library: Path
    path: str

    def __post_init__(self):
        self.raw = (self.library / self.path).read_bytes()
        self.text = self.raw.decode("utf-8")
        self.hash = "sha256:" + hashlib.sha256(self.raw).hexdigest()

    def from_utf16(self, offset: int) -> int:
        data = self.text.encode("utf-16-le")
        if not 0 <= offset * 2 <= len(data):
            raise PassageError("The highlight is outside the file.")
        try:
            return len(data[: offset * 2].decode("utf-16-le"))
        except UnicodeDecodeError:
            raise PassageError("The highlight cuts a character in half.") from None

    def to_utf16(self, index: int) -> int:
        return len(self.text[:index].encode("utf-16-le")) // 2

    def records(self, quote: str) -> list[dict]:
        """Every occurrence of the quote, with start/end as text indexes."""
        found = derive_evidence_records(
            self.library, {"path": self.path, "text": quote},
            document_paths={unicodedata.normalize("NFC", self.path): self.library / self.path})
        for record in found:
            record["start"] = len(self.raw[: record["utf8_byte_start"]].decode("utf-8"))
            end = len(self.raw[: record["utf8_byte_end"]].decode("utf-8"))
            if not quote.endswith("\n"):  # Glassgraph adds the final line break
                while end > record["start"] and self.text[end - 1] in "\r\n":
                    end -= 1
            record["end"] = end
        return found

    def context(self, start: int, end: int) -> tuple[str, str]:
        return (normalize(self.text[max(0, start - CONTEXT): start]),
                normalize(self.text[end: end + CONTEXT]))

    def _heading_starts(self) -> list[int]:
        """Heading positions as indexes in the original text."""
        starts = [h["start"] for h in _heading_instances(normalize(self.text), "x") if h["start"] > 0]
        # Normalized line N starts where original line N starts.
        normalized, original = [0], [0]
        for i, char in enumerate(normalize(self.text)):
            if char == "\n":
                normalized.append(i + 1)
        i, text = 0, self.text
        while i < len(text):
            if text[i] == "\r" and text[i + 1: i + 2] == "\n":
                i += 1
            if text[i] in "\r\n":
                original.append(i + 1)
            i += 1
        lines = dict(zip(normalized, original))
        return [lines[s] for s in starts]

    def cut(self, start: int, end: int) -> list[dict]:
        """Cut [start, end) into one passage per heading, each with its evidence ID."""
        if not start < end:
            raise PassageError("The highlight is empty.")
        edges = [start, *[h for h in self._heading_starts() if start < h < end], end]
        passages = []
        for a, b in zip(edges, edges[1:]):
            while a < b and self.text[a].isspace():
                a += 1
            while b > a and self.text[b - 1].isspace():
                b -= 1
            if a == b:
                continue
            quote = normalize(self.text[a:b])
            match = [r for r in self.records(quote) if (r["start"], r["end"]) == (a, b)]
            if len(match) != 1:
                raise PassageError("The highlight does not match one exact passage.")
            before, after = self.context(a, b)
            passages.append({"quote": quote, "evidence": match[0]["evidence_id"], "before": before,
                             "after": after, "start": a, "end": b,
                             "lines": [match[0]["line_start"], match[0]["line_end"]]})
        if not passages:
            raise PassageError("The highlight is empty.")
        return passages

    def locate(self, passage: dict) -> dict:
        """Find a stored passage. Only an unchanged identity counts as attached."""
        def score(start, end):
            before, after = self.context(start, end)
            return (before == passage["before"]) + (after == passage["after"])

        def place(state, start, end, lines=None):
            return {"state": state, "start": start, "end": end, "lines": lines,
                    "text": normalize(self.text[start:end])}

        records = self.records(passage["quote"])
        best = max(records, key=lambda r: score(r["start"], r["end"]), default=None)
        same = next((r for r in records if r["evidence_id"] == passage["evidence"]), None)
        if same:
            # A repeated sentence added earlier can take over the old identity.
            taken = score(same["start"], same["end"]) == 0 and score(best["start"], best["end"]) == 2
            if not taken:
                return place("attached", same["start"], same["end"], [same["line_start"], same["line_end"]])
        if best:
            return place("moved", best["start"], best["end"], [best["line_start"], best["line_end"]])
        near = self._nearest(passage)
        return place("changed", *near) if near else {"state": "lost"}

    def _nearest(self, passage: dict) -> tuple[int, int] | None:
        """Suggest where an edited passage is now. The user must confirm it."""
        text = self.text
        size, before, after = len(passage["quote"]), passage["before"], passage["after"]
        if before and after and text.count(before) == 1:
            start = text.index(before) + len(before)
            end = text.find(after, start)
            if end > start and end - start <= 2 * size + 40:
                return start, end
        votes: dict[int, int] = {}
        step = 12
        for offset in range(0, max(1, size - step), step // 2):
            piece = passage["quote"][offset: offset + step]
            at = text.find(piece)
            if len(piece) == step and at >= 0 and text.find(piece, at + 1) < 0:
                bucket = (at - offset) // 40
                votes[bucket] = votes.get(bucket, 0) + 1
        if not votes:
            return None
        bucket = max(votes, key=votes.get)
        if votes[bucket] * 3 < max(1, (size - step) // (step // 2)):
            return None
        hits = [(text.find(passage["quote"][o: o + step]), o) for o in range(0, max(1, size - step), step // 2)]
        hits = [(at, o) for at, o in hits if at >= 0 and abs((at - o) // 40 - bucket) <= 1]
        start = max(0, min(at - o for at, o in hits))
        return start, min(len(text), max(at + step for at, _ in hits))
