"""Keep the comments of the Open Artifacts page and the files in annotations/ the same.

The files are what lasts: OneDrive or Git carries them between PCs. `comments.json` belongs to one PC and can be
rebuilt from them at any time. `base` holds what both sides said at the last sync, so a change can be told from a
deletion, and a change on one side from a change on both.
"""
from __future__ import annotations

import contextlib
import getpass
import hashlib
import json
import os
import secrets
import time
from pathlib import Path

from frameshift_annotator.passages import PassageError
from frameshift_annotator.store import ID, StoreError, now

STALE_SECONDS = 10  # the same as Open Artifacts uses for its own lock
WAIT_SECONDS = 5
MANY = 3
ID_LENGTH = len("a-20260101T000000Z-000001")


def anchor(id_: str, path: str, source_hash: str = "", start: int = 0, end: int = 0) -> str:
    return f"{id_}|{source_hash}|{start}-{end}|{path}"


def read_anchor(value) -> dict | None:
    """What the page wrote into a thread: annotation ID, source hash, UTF-16 range and path."""
    parts = value.split("|", 3) if isinstance(value, str) else []
    if len(parts) != 4 or not ID.match(parts[0]):
        return None
    start, _, end = parts[2].partition("-")
    if not (start.isdecimal() and end.isdecimal()):
        return None
    return {"id": parts[0], "hash": parts[1], "start": int(start), "end": int(end), "path": parts[3]}


def _text(message: dict) -> str:
    return str(message.get("text", "")).replace("\r\n", "\n").strip() or "(image)"


def thread_content(thread: dict) -> dict:
    first, *rest = thread["messages"]
    return {"comment": _text(first), "status": "resolved" if thread.get("status") == "resolved" else "open",
            "replies": [{"id": m["id"], "by": "agent" if m["author"].get("kind") == "agent" else "user",
                         "at": m["at"], "text": _text(m)} for m in rest]}


def note_content(note: dict) -> dict | None:
    """None for a plain highlight, which has no thread."""
    if not note["comment"]:
        return None
    return {k: note[k] for k in ("comment", "status", "replies")}


@contextlib.contextmanager
def locked(file: Path):
    """The lock that Open Artifacts takes for each write of comments.json."""
    lock = file.with_name(file.name + ".lock")
    started = time.monotonic()
    while True:
        try:
            os.close(os.open(lock, os.O_CREAT | os.O_EXCL | os.O_WRONLY))
            break
        except (FileExistsError, PermissionError):
            with contextlib.suppress(OSError):
                if time.time() - lock.stat().st_mtime > STALE_SECONDS:
                    lock.unlink()
                    continue
            if time.monotonic() - started > WAIT_SECONDS:
                raise StoreError("The comments are locked by another program. Trying again.") from None
            time.sleep(0.025)
    try:
        yield
    finally:
        with contextlib.suppress(OSError):
            lock.unlink()


def replace(path: Path, text: str) -> None:
    temp = path.with_name(f".{path.name}.{secrets.token_hex(4)}.tmp")
    temp.write_text(text, encoding="utf-8", newline="\n")
    for attempt in range(6):  # another program can hold the file briefly on Windows
        try:
            return os.replace(temp, path)
        except PermissionError:
            if attempt == 5:
                temp.unlink(missing_ok=True)
                raise
            time.sleep(0.05 * 2 ** attempt)


class Bridge:
    def __init__(self, app, root: Path, state: Path):
        self.app, self.root, self.state = app, root, state
        self.file = root / "comments.json"
        self.problems: dict[str, str] = {}
        self._seen = None
        self._unread: set[str] = set()  # annotations with a file that could not be read at the last sync

    # ---- both sides

    def _threads(self) -> dict | None:
        """None when there is no comments file, which means a new or emptied page and not deleted comments."""
        try:
            doc = json.loads(self.file.read_text(encoding="utf-8"))
        except FileNotFoundError:
            return None
        except (OSError, ValueError):
            raise StoreError("The comments of the page cannot be read.") from None
        if not isinstance(doc, dict) or not isinstance(doc.get("threads"), list):
            raise StoreError("The comments of the page cannot be read.")
        return doc

    def _base(self) -> dict:
        try:
            return json.loads(self.state.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            return {}

    def signature(self) -> tuple:
        def stat(path):
            try:
                info = path.stat()
                return info.st_mtime_ns, info.st_size
            except OSError:
                return None
        return stat(self.file), tuple((p.name, stat(p)) for p in self.app.store._files())

    def poll(self) -> None:
        """Sync when something changed on disk."""
        seen = self.signature()
        if seen != self._seen and self.root.is_dir():
            self.sync()
            # The look from before the sync: a change made while it ran, its own included, is looked at once more.
            self._seen = None if self.problems or self._unread else seen

    # ---- sync

    def sync(self) -> None:
        with self.app.lock, locked(self.file):
            before = self._threads()
            doc = before or {"version": 1, "next": 1, "threads": []}
            original = json.dumps(doc, sort_keys=True)
            base = self._base() if before else {}
            notes = self._notes(base)
            threads, self.problems = {}, {}
            for thread in doc["threads"]:
                place = read_anchor(thread.get("anchor"))
                if place and thread.get("messages") and place["id"] not in threads:
                    threads[place["id"]] = (thread, place)
            gone = [i for i in base if i in notes and note_content(notes[i]) and i not in threads]
            if len(gone) > MANY:  # one click deletes one thread, so this is a damaged file
                base = {i: v for i, v in base.items() if i not in gone}
            result = {}
            for id_ in sorted({*notes, *threads, *self._unread}):
                if id_ in self._unread:  # perhaps still being written, so neither deleted nor new
                    if id_ in threads and thread_content(threads[id_][0]) != base.get(id_):
                        self.problems[id_] = "The annotation file cannot be read."
                    if id_ in base:
                        result[id_] = base[id_]
                    continue
                try:
                    agreed = self._one(id_, notes.get(id_), threads.get(id_), base.get(id_), doc)
                except (StoreError, PassageError, OSError) as error:
                    self.problems[id_] = str(error)
                    agreed = base.get(id_)
                if agreed:
                    result[id_] = agreed
            if json.dumps(doc, sort_keys=True) != original:
                replace(self.file, json.dumps(doc, ensure_ascii=False, indent=2) + "\n")
            if result != self._base():
                self.state.parent.mkdir(parents=True, exist_ok=True)
                replace(self.state, json.dumps(result, ensure_ascii=False))

    def _notes(self, base: dict) -> dict[str, dict]:
        out = {}
        loaded, broken = self.app.store.load()
        self._unread = {f["file"][:ID_LENGTH] for f in broken if ID.match(f["file"][:ID_LENGTH])}
        for id_, versions in loaded.items():
            if id_ in self._unread:
                continue
            out[id_] = versions[0] if len(versions) == 1 else self.app.store.merge(versions, base.get(id_))
        return out

    def _one(self, id_: str, note: dict | None, found: tuple | None, base: dict | None, doc: dict) -> dict | None:
        """Bring one annotation and its thread together. Returns what both now say."""
        store = self.app.store
        saved = note and note_content(note)
        if found is None:
            if saved is None:
                return None
            if base == saved:  # deleted on the page
                store.delete(id_, note["rev"])
                return None
            doc["threads"].append(self._thread(note, doc))
            return saved
        thread, place = found
        shown = thread_content(thread)
        if note is None:
            if base == shown:  # deleted on another PC
                doc["threads"].remove(thread)
                return None
            self._save_new(place, shown)
            return shown
        if saved is None:
            if base == shown:  # the comment was removed from the file
                doc["threads"].remove(thread)
                return None
            store.update(id_, note["rev"], **shown)
            return shown
        if saved == shown:
            return saved
        if base == saved:
            store.update(id_, note["rev"], **shown)
            return shown
        if base != shown:  # both changed
            theirs = note | shown | {"modified": thread.get("updatedAt") or now(), "file": note["file"]}
            theirs["rev"] = "page"
            saved = note_content(store.merge([note, theirs], base))
        self._show(thread, saved)
        return saved

    def _save_new(self, place: dict, shown: dict) -> None:
        source = self.app.source(place["path"])
        if not place["hash"] or not source.hash.startswith("sha256:" + place["hash"]):
            raise StoreError("The source changed before this comment was saved. Copy its text, delete it and comment again.")
        passages = source.cut(source.from_utf16(place["start"]), source.from_utf16(place["end"]))
        self.app.store.create(place["path"], source.hash, passages, id=place["id"], **shown)

    # ---- threads made from files

    @staticmethod
    def _author(by: str) -> dict:
        # Open Artifacts lets a person edit only comments under their own name on this PC.
        return {"kind": "agent", "name": "agent"} if by == "agent" else {
            "kind": "user", "name": getpass.getuser(), "principal": "local"}

    def _message(self, id_: str, by: str, at: str, text: str) -> dict:
        return {"id": id_, "author": self._author(by), "text": text, "at": at}

    def _thread(self, note: dict, doc: dict) -> dict:
        key = hashlib.sha256(note["id"].encode()).hexdigest()[:10]
        number = max([doc.get("next") or 1, *[(t.get("n") or 0) + 1 for t in doc["threads"]]])
        doc["next"] = number + 1
        mark = anchor(note["id"], note["source"])
        thread = {"id": "c_" + key, "n": number, "anchor": mark, "label": " ".join(note["passages"][0]["quote"].split())[:200],
                  "detail": note["source"], "location": {"custom": mark}, "status": "open",
                  "createdAt": note["created"], "updatedAt": note["modified"],
                  "messages": [self._message("m_" + key, "user", note["created"], note["comment"])]}
        self._show(thread, note_content(note))
        return thread

    def _show(self, thread: dict, content: dict) -> None:
        old = {m["id"]: m for m in thread["messages"][1:]}
        first = thread["messages"][0]
        if _text(first) != content["comment"]:
            first["text"] = content["comment"]
        messages = [first]
        for reply in content["replies"]:
            message = old.get(reply["id"]) or self._message(reply["id"], reply["by"], reply["at"], reply["text"])
            if _text(message) != reply["text"]:
                message["text"] = reply["text"]
            messages.append(message)
        thread["messages"] = messages
        thread["status"] = content["status"]
        if content["status"] == "resolved":
            thread.setdefault("resolvedAt", thread["updatedAt"])
        else:
            thread.pop("resolvedAt", None)
            thread.pop("resolvedBy", None)
