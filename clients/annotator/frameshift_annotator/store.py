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
STATUSES = ("open", "resolved")
COMMENT, REPLY = "## Comment", "## Reply"
# The page starts a comment with one of these words when the person picks an intent (ADR-0037 names them).
INTENTS = {"Go deeper:": "deep_more", "Ask for source:": "ask_for_source", "Explain term:": "unclear_term",
           "I disagree": "disagree", "Link:": "crosslink"}
LINK = re.compile(r"\[\[(a-\d{8}T\d{6}Z-[0-9a-f]{6})(?:\|[^\]\n]*)?\]\]")  # Obsidian reads it as a link to that file
FIELDS = ("evidence", "before", "after")
REPLY_FIELDS = ("id", "by", "at")


class StoreError(ValueError):
    """A refused read or write of an annotation file."""


class Changed(StoreError):
    """The file changed since the browser read it."""


def now() -> str:
    return datetime.datetime.now(datetime.timezone.utc).isoformat(timespec="milliseconds").replace("+00:00", "Z")


def new_id() -> str:
    stamp = datetime.datetime.now(datetime.timezone.utc).strftime("%Y%m%dT%H%M%SZ")
    return f"a-{stamp}-{secrets.token_hex(3)}"


def purpose(comment: str) -> str:
    """What the annotation is for, as a property that a vault can filter on."""
    comment = comment.strip()
    intent = next((name for words, name in INTENTS.items() if comment.startswith(words)), "commenting")
    return intent if comment else "highlighting"


def links(note: dict) -> list[str]:
    """The annotations that this one names, in its comment or a reply."""
    return list(dict.fromkeys(LINK.findall("\n".join([note["comment"], *(r["text"] for r in note["replies"])]))))


def _escape(text: str) -> str:
    """Keep a line that looks like the start of a reply inside its own text."""
    return re.sub(r"(?m)^(\\*)(?=## Reply$)", r"\1\\", text.strip())


def _unescape(text: str) -> str:
    return re.sub(r"(?m)^\\(\\*## Reply)$", r"\1", text.strip())


def render(note: dict) -> str:
    dump = lambda value: json.dumps(value, ensure_ascii=False)
    lines = ["---"]
    for key in ("id", "source", "source_hash", "purpose", "status", "created", "modified"):
        lines.append(f"{key}: {dump(note[key])}")
    lines += ["format: 1", "passages:"]
    lines += ["  - " + dump({k: p[k] for k in FIELDS}) for p in note["passages"]]
    if note["replies"]:
        lines.append("replies:")
        lines += ["  - " + dump({k: r[k] for k in REPLY_FIELDS}) for r in note["replies"]]
    lines.append("---")
    for passage in note["passages"]:
        lines += ["", *["> " + line for line in passage["quote"].split("\n")]]
    lines += ["", COMMENT, "", _escape(note["comment"]), ""]
    for reply in note["replies"]:
        lines += [REPLY, "", _escape(reply["text"]), ""]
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
    quotes, texts, current, found = [], [], None, False
    for line in match[2].split("\n"):
        if found and line == REPLY:
            texts.append([])
        elif found:
            texts[-1].append(line)
        elif line.startswith(">"):
            if current is None:
                current = []
                quotes.append(current)
            current.append(line[2:] if line.startswith("> ") else line[1:])
        else:
            current = None
            found = line.strip() == COMMENT
            if found:
                texts.append([])
    passages = note.get("passages")
    if (not isinstance(passages, list) or len(passages) != len(quotes) or not quotes
            or any(not isinstance(p, dict) or any(not isinstance(p.get(k), str) for k in FIELDS) for p in passages)
            or any(not isinstance(note.get(k), str) for k in ("source", "source_hash", "purpose", "created", "modified"))):
        raise StoreError("Quotes and passages do not match")
    replies = note.setdefault("replies", [])
    if (note.setdefault("status", "open") not in STATUSES or not isinstance(replies, list) or len(texts) != len(replies) + 1
            or any(not isinstance(r, dict) or any(not isinstance(r.get(k), str) for k in REPLY_FIELDS) for r in replies)):
        raise StoreError("Comment and replies do not match")
    for passage, quote in zip(passages, quotes):
        passage["quote"] = "\n".join(quote)
    for reply, text in zip(replies, texts[1:]):
        reply["text"] = _unescape("\n".join(text))
    note["comment"] = _unescape("\n".join(texts[0]))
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

    def create(self, source: str, source_hash: str, passages: list[dict], comment: str = "", id: str | None = None,
               status: str = "open", replies: list[dict] = ()) -> str:
        if id is not None and (not ID.match(id) or id in self.load()[0]):
            raise StoreError("This annotation ID cannot be used.")
        note = dict(id=id or new_id(), source=source, source_hash=source_hash,
                    purpose=purpose(comment), status=status,
                    created=now(), modified=now(), passages=passages, comment=comment, replies=list(replies))
        self._write(note["id"] + ".md", self._checked(note))
        return note["id"]

    @staticmethod
    def _checked(note: dict) -> str:
        """Refuse to write anything that would not read back the same."""
        text = render(note)
        back = parse(text)
        if ([p["quote"] for p in back["passages"]] != [p["quote"] for p in note["passages"]]
                or [r["text"] for r in back["replies"]] != [r["text"].strip() for r in note["replies"]]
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
            raise Changed("Two versions of this annotation exist. They are joined in a moment.")
        note.update(changes, modified=now())
        note["purpose"] = purpose(note["comment"])
        self._write(id_ + ".md", self._checked(note))
        self._discard(others, id_)

    def merge(self, versions: list[dict], base: dict | None = None) -> dict:
        """Join versions of one annotation that were changed on several PCs. No text is dropped.

        The result depends only on the versions, so every PC writes the same bytes.
        """
        versions = sorted(versions, key=lambda v: (v["modified"], v["rev"]))
        note = dict(versions[-1])
        texts = list(dict.fromkeys(v["comment"] for v in reversed(versions)))
        if base and base["comment"] in texts and len(texts) > 1:
            texts.remove(base["comment"])  # only one PC changed it, or the old text is no longer wanted
        note["comment"] = texts[0]
        replies = {r["id"]: r for v in versions for r in v["replies"]}
        for text in texts[1:]:
            if text:
                id_ = "m_" + hashlib.sha256(f"{note['id']} {text}".encode()).hexdigest()[:10]
                replies[id_] = {"id": id_, "by": "user", "at": note["modified"],
                                "text": "The other version of this comment, from another PC:\n\n" + text}
        note["replies"] = sorted(replies.values(), key=lambda r: (r["at"], r["id"]))
        changed = [v["status"] for v in versions if not base or v["status"] != base["status"]]
        note["status"] = changed[-1] if changed else versions[-1]["status"]
        note["purpose"] = purpose(note["comment"])
        text = self._checked(note)
        target = self.folder / (note["id"] + ".md")
        rev = hashlib.sha256(text.encode()).hexdigest()
        if target.is_file() and hashlib.sha256(target.read_bytes()).hexdigest() != rev:
            self._copy_to_trash(target)
        self._write(target.name, text)
        for path in {self.folder / v["file"] for v in versions} - {target}:
            self._trash(path)
        return parse(text) | {"file": target.name, "rev": rev}

    def _copy_to_trash(self, path: Path) -> None:
        bin_ = self.folder / ".trash"
        bin_.mkdir(exist_ok=True)
        (bin_ / f"{path.stem}.{secrets.token_hex(3)}.md").write_bytes(path.read_bytes())

    def delete(self, id_: str, rev: str) -> None:
        note, others = self._current(id_, rev)
        if any(v["rev"] != rev for v in others):
            raise Changed("Two versions of this annotation exist. They are joined in a moment.")
        for version in (note, *others):
            self._trash(self.folder / version["file"])

    def _discard(self, others: list[dict], id_: str) -> None:
        for other in others:
            if other["file"] != id_ + ".md":
                self._trash(self.folder / other["file"])
