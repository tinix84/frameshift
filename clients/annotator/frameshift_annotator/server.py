"""Local web server. It listens on this computer only and never writes outside annotations/."""
from __future__ import annotations

import argparse
import hashlib
import json
import os
import secrets
import sys
import threading
import time
import webbrowser
from http.cookies import SimpleCookie
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlparse

from frameshift_annotator.passages import PassageError, Source
from frameshift_annotator.store import Changed, Store, StoreError

STATIC = Path(__file__).parent / "static"
SETTINGS = Path(os.environ.get("FRAMESHIFT_ANNOTATOR_SETTINGS", Path.home() / ".frameshift-annotator.json"))
# Written out, because Python's own table can be changed by the Windows registry.
IMAGES = {".webp": "image/webp", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".png": "image/png",
          ".gif": "image/gif", ".avif": "image/avif", ".svg": "image/svg+xml"}
RESCAN_SECONDS = 10
CSP = ("default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self'; "
       "connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'")


class App:
    def __init__(self, library: Path):
        self.library = library.resolve()
        self.raw = self.library / "raw"
        if not self.raw.is_dir():
            raise SystemExit(f"No raw folder in {self.library}")
        self.store = Store(self.library)
        self.lock = threading.Lock()
        self._assets: dict[str, Path] = {}
        self._assets_lock = threading.Lock()
        self._next_scan = 0.0

    def files(self) -> list[str]:
        found = []
        for folder, dirs, names in os.walk(self.raw):
            dirs[:] = [d for d in dirs if d != "assets" and not d.startswith(".")]
            found += [(Path(folder) / n).relative_to(self.library).as_posix() for n in names if n.lower().endswith(".md")]
        return sorted(found, key=str.casefold)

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
        files = set(self.files())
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
        return {"files": sorted(files, key=str.casefold), "counts": counts, "missing": missing, "broken": broken}

    def document(self, path: str) -> dict:
        source = self.source(path)
        out = []
        for id_, versions in self.store.load()[0].items():
            versions = [v for v in versions if v["source"] == path]
            if not versions:
                continue
            distinct = list({v["rev"]: v for v in versions}.values())
            shown = []
            for note in distinct:
                places = []
                for passage in note["passages"]:
                    place = source.locate(passage)
                    if "start" in place:
                        place["start"], place["end"] = source.to_utf16(place["start"]), source.to_utf16(place["end"])
                    places.append({**place, "quote": passage["quote"], "evidence": passage["evidence"]})
                shown.append({k: note[k] for k in ("id", "rev", "file", "comment", "purpose", "created", "modified")} | {"places": places})
            out.append(shown[0] | {"versions": shown if len(shown) > 1 else []})
        return {"path": path, "text": source.text, "hash": source.hash, "annotations": out}

    def create(self, q: dict) -> dict:
        source = self.source(q["path"])
        if source.hash != q["hash"]:
            raise Changed("The source changed since you opened it. It has been reloaded.")
        passages = source.cut(source.from_utf16(q["start"]), source.from_utf16(q["end"]))
        return {"id": self.store.create(q["path"], source.hash, passages, q.get("comment", ""), q.get("purpose", "highlighting"))}

    def update(self, q: dict) -> dict:
        self.store.update(q["id"], q["rev"], comment=str(q["comment"]), purpose=q["purpose"])
        return {}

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

    def keep(self, q: dict) -> dict:
        self.store.keep(q["id"], q["rev"])
        return {}

    def delete(self, q: dict) -> dict:
        self.store.delete(q["id"], q["rev"])
        return {}


def make_server(app: App, port: int, token: str) -> ThreadingHTTPServer:
    class Handler(BaseHTTPRequestHandler):
        def log_message(self, *_):
            pass

        def reply(self, status, body=b"", kind="application/json", **headers):
            if not isinstance(body, bytes):
                body = json.dumps(body, ensure_ascii=False).encode()
            self.send_response(status)
            for key, value in {"Content-Type": kind, "Content-Length": len(body), "Content-Security-Policy": CSP,
                               "X-Content-Type-Options": "nosniff", "Referrer-Policy": "no-referrer",
                               "Cache-Control": "no-store", **{k.replace("_", "-"): v for k, v in headers.items()}}.items():
                self.send_header(key, str(value))
            self.end_headers()
            self.wfile.write(body)

        def allowed(self) -> bool:
            # The Host check stops other websites from reaching the app under their own name.
            if self.headers.get("Host") not in (f"127.0.0.1:{port_()}", f"localhost:{port_()}"):
                self.reply(403, {"error": "Wrong address."})
                return False
            cookie = SimpleCookie(self.headers.get("Cookie", "")).get(f"annotator{port_()}")
            if cookie is None or not secrets.compare_digest(cookie.value, token):
                self.reply(403, b"<!doctype html><meta charset=utf-8><p>Open the address that frameshift-annotator printed when it started.", "text/html; charset=utf-8")
                return False
            return True

        def do_GET(self):
            url = urlparse(self.path)
            query = {k: v[0] for k, v in parse_qs(url.query).items()}
            if url.path == "/" and "token" in query and secrets.compare_digest(query["token"].encode(), token.encode()):
                return self.reply(303, Location="/", Set_Cookie=f"annotator{port_()}={token}; HttpOnly; SameSite=Strict; Path=/")
            if not self.allowed():
                return
            try:
                if url.path == "/api/index":
                    return self.reply(200, app.index())
                if url.path == "/api/document":
                    return self.reply(200, app.document(query.get("path", "")))
                if url.path == "/asset":
                    path = app.asset(query.get("name", ""))
                    if path:
                        return self.reply(200, path.read_bytes(), IMAGES[path.suffix.lower()])
                name = {"/": "index.html", "/app.js": "app.js"}.get(url.path)
                if name:
                    return self.reply(200, (STATIC / name).read_bytes(), "text/html; charset=utf-8" if name.endswith("html") else "text/javascript; charset=utf-8")
                self.reply(404, {"error": "Not found."})
            except (StoreError, OSError) as error:
                self.reply(400, {"error": str(error)})

        def do_POST(self):
            if not self.allowed():
                return
            action = {f"/api/{n}": getattr(app, n) for n in ("create", "update", "confirm", "keep", "delete")}.get(self.path)
            if action is None or self.headers.get("Content-Type") != "application/json" or self.headers.get("Origin") not in (
                    f"http://127.0.0.1:{port_()}", f"http://localhost:{port_()}"):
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
            # The browser drops image requests when you leave a page. That is not an error.
            if not isinstance(sys.exc_info()[1], ConnectionError):
                super().handle_error(request, client_address)

    server = Server(("127.0.0.1", port), Handler)
    port_ = lambda: server.server_address[1]
    return server


def main() -> None:
    parser = argparse.ArgumentParser(description="Annotate the Markdown sources in a library folder.")
    parser.add_argument("--library", type=Path, help="folder that contains raw/; remembered on this PC")
    parser.add_argument("--port", type=int, default=8766)
    parser.add_argument("--no-browser", action="store_true")
    args = parser.parse_args()
    if args.library:
        library = args.library.resolve()
    elif SETTINGS.is_file():
        library = Path(json.loads(SETTINGS.read_text(encoding="utf-8"))["library"])
    else:
        sys.exit("Say where your notes are the first time: frameshift-annotator --library PATH")
    app = App(library)
    if args.library:
        SETTINGS.write_text(json.dumps({"library": str(library)}, ensure_ascii=False), encoding="utf-8")
    token = secrets.token_urlsafe(24)
    server = make_server(app, args.port, token)
    url = f"http://127.0.0.1:{server.server_address[1]}/?token={token}"
    print(f"Annotating {library}\nOpen {url}\nPress Ctrl+C to stop.", flush=True)
    if not args.no_browser:
        webbrowser.open(url)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass


if __name__ == "__main__":
    main()
