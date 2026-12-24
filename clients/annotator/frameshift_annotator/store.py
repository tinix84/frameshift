"""Annotation files: one Markdown file per annotation, in annotations/ only."""
from __future__ import annotations

import datetime
import hashlib
import json
import os
import re
import secrets
import time
from pathlib import Path

import yaml

ID = re.compile(r"^a-\d{8}T\d{6}Z-[0-9a-f]{6}$")
PURPOSES = ("highlighting", "commenting", "questioning")
COMMENT = "## Comment"
FIELDS = ("evidence", "before", "after")


class StoreError(ValueError):
    """A refused read or write of an annotation file."""


class Changed(StoreError):
    """The file changed since the browser read it."""


def now() -> str:
    return datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def new_id() -> str:
    stamp = datetime.datetime.now(datetime.timezone.utc).strftime("%Y%m%dT%H%M%SZ")
    return f"a-{stamp}-{secrets.token_hex(3)}"


def render(note: dict) -> str:
    dump = lambda value: json.dumps(value, ensure_ascii=False)
    lines = ["---"]
    for key in ("id", "source", "source_hash", "purpose", "created", "modified"):
        lines.append(f"{key}: {dump(note[key])}")
    lines += ["format: 1", "passages:"]
    lines += ["  - " + dump({k: p[k] for k in FIELDS}) for p in note["passages"]]
    lines.append("---")
    for passage in note["passages"]:
        lines += ["", *["> " + line for line in passage["quote"].split("\n")]]
    lines += ["", COMMENT, "", note["comment"].strip(), ""]
    return "\n".join(lines)


def parse(text: str) -> dict:
    match = re.match(r"\ufeff?---\n(.*?)\n---\n(.*)\Z", text.replace("\r\n", "\n"), re.S)
    if not match:
        raise StoreError("Missing front matter")
    try:
        note = yaml.safe_load(match[1])
    except yaml.YAMLError:
        raise StoreError("Unreadable front matter") from None
    if not isinstance(note, dict) or note.get("format") != 1 or not ID.match(str(note.get("id"))):
        raise StoreError("Not an annotation in format 1")
    quotes, comment, current, found = [], [], None, False
    for line in match[2].split("\n"):
        if found:
            comment.append(line)
        elif line.startswith(">"):
            if current is None:
                current = []
                quotes.append(current)
            current.append(line[2:] if line.startswith("> ") else line[1:])
        else:
            current = None
            found = line.strip() == COMMENT
    passages = note.get("passages")
    if (not isinstance(passages, list) or len(passages) != len(quotes) or not quotes
            or any(not isinstance(p, dict) or any(not isinstance(p.get(k), str) for k in FIELDS) for p in passages)
            or any(not isinstance(note.get(k), str) for k in ("source", "source_hash", "purpose", "created", "modified"))):
        raise StoreError("Quotes and passages do not match")
    for passage, quote in zip(passages, quotes):
        passage["quote"] = "\n".join(quote)
    note["comment"] = "\n".join(comment).strip()
    return note


class Store:
    def __init__(self, library: Path):
        self.folder = library / "annotations"

    def _files(self) -> list[Path]:
        return sorted(p for p in self.folder.glob("*.md") if p.is_file()) if self.folder.is_dir() else []

    def _write(self, name: str, text: str) -> None:
        self.folder.mkdir(exist_ok=True)
        if self.folder.is_symlink() or self.folder.resolve().parent != self.folder.parent.resolve():
            raise StoreError("The annotations folder must not be a link.")
        temp = self.folder / f".{name}.{secrets.token_hex(3)}.tmp"
        with open(temp, "w", encoding="utf-8", newline="\n") as stream:
            stream.write(text)
            stream.flush()
            os.fsync(stream.fileno())
        self._retry(lambda: os.replace(temp, self.folder / name))

    @staticmethod
    def _retry(action) -> None:
        for attempt in range(6):  # OneDrive can hold a file briefly on Windows
            try:
                return action()
            except PermissionError:
                if attempt == 5:
                    raise StoreError("Another program is holding the annotation file. Try again.") from None
                time.sleep(0.1 * 2 ** attempt)

    def _trash(self, path: Path) -> None:
        bin_ = self.folder / ".trash"
        bin_.mkdir(exist_ok=True)
        target = bin_ / f"{path.stem}.{secrets.token_hex(3)}.md"
        self._retry(lambda: os.replace(path, target))

    def load(self) -> tuple[dict[str, list[dict]], list[dict]]:
        """All annotations by ID. Several different versions of one ID are a conflict."""
        notes, broken = {}, []
        for path in self._files():
            try:
                data = path.read_bytes()
                note = parse(data.decode("utf-8"))
            except (OSError, UnicodeError, StoreError) as error:
                broken.append({"file": path.name, "reason": str(error)})
                continue
            note.update(file=path.name, rev=hashlib.sha256(data).hexdigest())
            notes.setdefault(note["id"], []).append(note)
        for versions in notes.values():
            versions.sort(key=lambda n: n["file"] != n["id"] + ".md")
        return notes, broken

    def create(self, source: str, source_hash: str, passages: list[dict], comment: str, purpose: str) -> str:
        if purpose not in PURPOSES:
            raise StoreError("Unknown purpose.")
        note = dict(id=new_id(), source=source, source_hash=source_hash, purpose=purpose,
                    created=now(), modified=now(), passages=passages, comment=comment)
        self._write(note["id"] + ".md", self._checked(note))
        return note["id"]

    @staticmethod
    def _checked(note: dict) -> str:
        """Refuse to write anything that would not read back the same."""
        text = render(note)
        back = parse(text)
        if ([p["quote"] for p in back["passages"]] != [p["quote"] for p in note["passages"]]
                or back["comment"] != note["comment"].strip()):
            raise StoreError("This text cannot be stored without changing it.")
        return text

    def _current(self, id_: str, rev: str) -> tuple[dict, list[dict]]:
        versions = self.load()[0].get(id_)
        if not versions:
            raise Changed("This annotation no longer exists. It may have been deleted on another PC.")
        note = next((v for v in versions if v["rev"] == rev), None)
        if note is None:
            raise Changed("This annotation was changed elsewhere. The latest version is now shown.")
        return note, [v for v in versions if v is not note]

    def update(self, id_: str, rev: str, **changes) -> None:
        note, others = self._current(id_, rev)
        if any(v["rev"] != rev for v in others):
            raise Changed("Two versions of this annotation exist. Choose one first.")
        if changes.get("purpose", note["purpose"]) not in PURPOSES:
            raise StoreError("Unknown purpose.")
        note.update(changes, modified=now())
        self._write(id_ + ".md", self._checked(note))
        self._discard(others, id_)

    def keep(self, id_: str, rev: str) -> None:
        """Resolve a conflict. The version not chosen goes to annotations/.trash."""
        note, others = self._current(id_, rev)
        text = (self.folder / note["file"]).read_text(encoding="utf-8")
        for other in others:
            self._trash(self.folder / other["file"])
        if note["file"] != id_ + ".md":
            self._write(id_ + ".md", text)
            self._trash(self.folder / note["file"])

    def delete(self, id_: str, rev: str) -> None:
        note, others = self._current(id_, rev)
        if any(v["rev"] != rev for v in others):
            raise Changed("Two versions of this annotation exist. Choose one first.")
        for version in (note, *others):
            self._trash(self.folder / version["file"])

    def _discard(self, others: list[dict], id_: str) -> None:
        for other in others:
            if other["file"] != id_ + ".md":
                self._trash(self.folder / other["file"])
