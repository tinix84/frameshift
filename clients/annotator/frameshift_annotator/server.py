"""The service behind the page. It listens on this computer only and never changes a source file."""
from __future__ import annotations

import argparse
import hashlib
import json
import os
import re
import secrets
import signal
import sys
import threading
import time
import webbrowser
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlparse

from frameshift_annotator import host, transcript
from frameshift_annotator.bridge import Bridge
from frameshift_annotator.passages import PassageError, Source
from frameshift_annotator.store import Changed, Store, StoreError, links

# Written out, because Python's own table can be changed by the Windows registry.
IMAGES = {".webp": "image/webp", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".png": "image/png",
          ".gif": "image/gif", ".avif": "image/avif", ".svg": "image/svg+xml"}
RESCAN_SECONDS = 10
POLL_SECONDS = 1


class App:
    def __init__(self, library: Path):
        self.library = library.resolve()
        self.raw = self.library / "raw"
        if not self.raw.is_dir():
            raise SystemExit(f"No raw folder in {self.library}")
        self.store = Store(self.library)
        self.lock = threading.RLock()
        self.bridge: Bridge | None = None
        self._assets: dict[str, Path] = {}
        self._assets_lock = threading.Lock()
        self._next_scan = 0.0

    def files(self) -> dict[str, float]:
        """Every source file and when it last changed. Names and dates only, so OneDrive need not download anything."""
        found, folders = {}, [self.raw]
        while folders:
            for entry in os.scandir(folders.pop()):
                if entry.is_dir(follow_symlinks=False):
                    if entry.name != "assets" and not entry.name.startswith("."):
                        folders.append(Path(entry.path))
                elif entry.name.lower().endswith(".md"):
                    found[Path(entry.path).relative_to(self.library).as_posix()] = entry.stat().st_mtime
        return found

    def source(self, path: str) -> Source:
        if path not in self.files():
            raise StoreError("This file is not in raw/.")
        try:
            return Source(self.library, path)
        except UnicodeDecodeError:
            raise StoreError("This file is not valid UTF-8, so it cannot be annotated.") from None

    def asset(self, name: str) -> Path | None:
        with self._assets_lock:  # a page asks for many images at once, and one scan serves them all
            if name not in self._assets and time.monotonic() >= self._next_scan:
                folder = self.raw / "assets"
                self._assets = {p.name: p for p in folder.rglob("*") if p.suffix.lower() in IMAGES} if folder.is_dir() else {}
                self._next_scan = time.monotonic() + RESCAN_SECONDS
            return self._assets.get(name)

    def index(self) -> dict:
        notes, broken = self.store.load()
        files = self.files()
        counts, missing = {}, []
        for id_, versions in notes.items():
            source = versions[0]["source"]
            if source in files:
                counts[source] = counts.get(source, 0) + 1
            else:
                missing.append(versions[0])
        if missing:  # the file was renamed or removed: offer files with identical content
            by_hash = {}
            for path in files:
                by_hash.setdefault("sha256:" + hashlib.sha256((self.library / path).read_bytes()).hexdigest(), []).append(path)
            missing = [{"id": n["id"], "rev": n["rev"], "source": n["source"], "comment": n["comment"],
                        "quote": n["passages"][0]["quote"], "candidates": by_hash.get(n["source_hash"], [])} for n in missing]
        listed = [{"path": p, "changed": files[p], "annotations": counts.get(p, 0)} for p in files]
        return {"files": sorted(listed, key=lambda f: (-f["changed"], f["path"])), "missing": missing, "broken": broken,
                "problems": self.problems()}

    def problems(self) -> list[str]:
        return sorted(set(self.bridge.problems.values())) if self.bridge else []

    def document(self, path: str) -> dict:
        source = self.source(path)
        out = []
        notes = self.store.load()[0]
        named = {id_: links(versions[0]) for id_, versions in notes.items()}

        def other(id_: str, back: bool) -> dict:
            found = notes.get(id_)
            return {"id": id_, "back": back, "path": found and found[0]["source"],
                    "quote": found and found[0]["passages"][0]["quote"]}

        for id_, versions in notes.items():
            note = versions[0]  # several versions are joined at the next sync
            if note["source"] != path:
                continue
            places = []
            for passage in note["passages"]:
                place = source.locate(passage)
                if "start" in place:
                    place["start"], place["end"] = source.to_utf16(place["start"]), source.to_utf16(place["end"])
                places.append({**place, "quote": passage["quote"], "evidence": passage["evidence"]})
            joined = [other(i, False) for i in named[id_]] + [other(i, True) for i in named if id_ in named[i]]
            out.append({k: note[k] for k in ("id", "rev", "comment", "status", "replies")} | {"places": places, "links": joined})
        return {"path": path, "text": source.text, "hash": source.hash, "annotations": out, "problems": self.problems()}

    def create(self, q: dict) -> dict:
        source = self.source(q["path"])
        if source.hash != q["hash"]:
            raise Changed("The source changed since you opened it. It has been reloaded.")
        passages = source.cut(source.from_utf16(q["start"]), source.from_utf16(q["end"]))
        return {"id": self.store.create(q["path"], source.hash, passages)}

    def sync(self, q: dict) -> dict:
        """The page asks for this right after a comment is posted, instead of waiting for the next look."""
        if self.bridge:
            self.bridge.poll()
        return {"problems": self.problems()}

    def confirm(self, q: dict) -> dict:
        """Accept the suggested new place of a moved or changed annotation."""
        source = self.source(q["path"])
        note = next((v for v in self.store.load()[0].get(q["id"], []) if v["rev"] == q["rev"]), None)
        if note is None or source.hash != q["hash"]:
            raise Changed("The file or annotation changed. The latest version is now shown.")
        passages = []
        for passage in note["passages"]:
            place = source.locate(passage)
            if place["state"] == "lost":
                raise PassageError("One passage has no suggested place. Highlight the text again instead.")
            passages += source.cut(place["start"], place["end"])
        self.store.update(q["id"], q["rev"], passages=passages, source=q["path"], source_hash=source.hash)
        return {}

    def delete(self, q: dict) -> dict:
        self.store.delete(q["id"], q["rev"])
        return {}


def watch(bridge: Bridge, stop: threading.Event) -> None:
    said = None
    while not stop.wait(POLL_SECONDS):
        try:
            bridge.poll()
            said = None
        except (StoreError, OSError) as error:
            if str(error) != said:
                said = str(error)
                print(said, file=sys.stderr, flush=True)


def make_server(app: App, port: int, token: str, artifact: str) -> ThreadingHTTPServer:
    """`artifact` is the ID of the one Open Artifacts page that may call this service."""
    page = re.compile(rf"http://{re.escape(artifact.lower())}\.frame\.localhost(:\d+)?")
    posts = {f"/api/{n}": getattr(app, n) for n in ("create", "sync", "confirm", "delete")}

    class Handler(BaseHTTPRequestHandler):
        def log_message(self, *_):
            pass

        def reply(self, status, body=b"", kind="application/json", **headers):
            if not isinstance(body, bytes):
                body = json.dumps(body, ensure_ascii=False).encode()
            self.send_response(status)
            origin = self.headers.get("Origin", "")
            if page.fullmatch(origin):
                headers |= {"Access_Control_Allow_Origin": origin, "Vary": "Origin"}
            for key, value in {"Content-Type": kind, "Content-Length": len(body), "X-Content-Type-Options": "nosniff",
                               "Content-Security-Policy": "default-src 'none'", "Cache-Control": "no-store",
                               **{k.replace("_", "-"): v for k, v in headers.items()}}.items():
                self.send_header(key, str(value))
            self.end_headers()
            self.wfile.write(body)

        def allowed(self) -> bool:
            # The Host check stops other websites from reaching the service under their own name.
            if (self.headers.get("Host") == f"127.0.0.1:{port_()}" and page.fullmatch(self.headers.get("Origin", ""))
                    and secrets.compare_digest(self.headers.get("Authorization", "").encode(), f"Bearer {token}".encode())):
                return True
            self.reply(403, {"error": "Refused."})
            return False

        def do_OPTIONS(self):
            self.reply(204, Access_Control_Allow_Headers="authorization, content-type", Access_Control_Allow_Methods="GET, POST",
                       Access_Control_Max_Age="600")

        def do_GET(self):
            if not self.allowed():
                return
            url = urlparse(self.path)
            query = {k: v[0] for k, v in parse_qs(url.query).items()}
            try:
                if url.path == "/api/index":
                    return self.reply(200, app.index())
                if url.path == "/api/document":
                    return self.reply(200, app.document(query.get("path", "")))
                path = app.asset(query.get("name", "")) if url.path == "/asset" else None
                if path:
                    return self.reply(200, path.read_bytes(), IMAGES[path.suffix.lower()])
                self.reply(404, {"error": "Not found."})
            except (StoreError, OSError) as error:
                self.reply(400, {"error": str(error)})

        def do_POST(self):
            if not self.allowed():
                return
            action = posts.get(self.path)
            if action is None or self.headers.get("Content-Type") != "application/json":
                return self.reply(403, {"error": "Refused."})
            try:
                length = int(self.headers["Content-Length"])
                if length > 2_000_000:
                    raise StoreError("The request is too large.")
                query = json.loads(self.rfile.read(length))
                with app.lock:
                    self.reply(200, action(query))
            except Changed as error:
                self.reply(409, {"error": str(error)})
            except (PassageError, StoreError, OSError) as error:
                self.reply(400, {"error": str(error)})
            except (KeyError, TypeError, ValueError):
                self.reply(400, {"error": "The request is incomplete."})

    class Server(ThreadingHTTPServer):
        def handle_error(self, request, client_address):
            # The browser drops requests when you leave a page. That is not an error.
            if not isinstance(sys.exc_info()[1], ConnectionError):
                super().handle_error(request, client_address)

    server = Server(("127.0.0.1", port), Handler)
    port_ = lambda: server.server_address[1]
    return server


def add(args: list[str]) -> None:
    parser = argparse.ArgumentParser(prog="frameshift-annotator add", description="Add a transcript to the library.")
    parser.add_argument("file", type=Path, help="a .vtt, .srt, .txt or .md file")
    parser.add_argument("--title", help="the name in the library; the file name if left out")
    parser.add_argument("--library", type=Path, help="folder that contains raw/; the remembered one if left out")
    args = parser.parse_args(args)
    library = args.library or host.Settings().library
    if not library:
        sys.exit("Say where your notes are: frameshift-annotator add FILE --library PATH")
    try:
        print(f"Added {transcript.add(library.resolve(), args.file, args.title)}")
    except (StoreError, OSError) as error:
        sys.exit(str(error))


def main() -> None:
    if sys.argv[1:2] == ["add"]:
        return add(sys.argv[2:])
    parser = argparse.ArgumentParser(description="Comment on the Markdown sources of a library, in Open Artifacts.",
                                     epilog="frameshift-annotator add FILE puts a transcript into the library.")
    parser.add_argument("--library", type=Path, help="folder that contains raw/; remembered on this PC")
    parser.add_argument("--port", type=int, default=8766)
    parser.add_argument("--no-browser", action="store_true")
    args = parser.parse_args()
    settings = host.Settings()
    if args.library:
        library = args.library.resolve()
    elif settings.library:
        library = settings.library
    else:
        sys.exit("Say where your notes are the first time: frameshift-annotator --library PATH")
    app = App(library)
    try:
        page = host.prepare(settings, app.library)
    except host.HostError as error:
        sys.exit(str(error))
    token = secrets.token_urlsafe(24)
    try:
        server = make_server(app, args.port, token, page.id)
    except OSError:
        sys.exit(f"Port {args.port} is in use. The annotator may already be running. If not, choose another with --port.")
    app.bridge = Bridge(app, page.root, settings.folder / f"{page.id}.json")
    stop = threading.Event()
    try:
        app.bridge.poll()
    except (StoreError, OSError) as error:
        print(error, file=sys.stderr)
    threading.Thread(target=watch, args=(app.bridge, stop), daemon=True).start()
    page.connect(f"http://127.0.0.1:{server.server_address[1]}", token)
    print(f"Library {app.library}\nOpen {page.url}\nPress Ctrl+C to stop.\n\n"
          f"To have Claude Code answer your highlights, paste this into it:\n  {host.ask(page.id)}", flush=True)
    if not args.no_browser:
        webbrowser.open(page.url)
    signal.signal(signal.SIGTERM, signal.default_int_handler)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        stop.set()
        app.lock.acquire(timeout=10)  # let a sync finish, or its lock file stays behind


if __name__ == "__main__":
    main()
