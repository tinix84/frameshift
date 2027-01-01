"""Set up the page inside Open Artifacts: the page type, one artifact for each library, and the link between them."""
from __future__ import annotations

import hashlib
import json
import os
import shutil
import subprocess
from dataclasses import dataclass
from pathlib import Path

from frameshift_annotator.bridge import replace

TYPE = Path(__file__).parent / "type"
SLUG = json.loads((TYPE / "artifact-type.json").read_text(encoding="utf-8"))["slug"]


class HostError(RuntimeError):
    """Open Artifacts is missing or refused a step."""


class Settings:
    """What this PC remembers. It stays out of the library, because it is different on each PC."""

    def __init__(self, folder: Path | None = None):
        self.folder = folder or Path(os.environ.get("FRAMESHIFT_ANNOTATOR_HOME", Path.home() / ".frameshift-annotator"))
        self.file = self.folder / "settings.json"
        try:
            self.data = json.loads(self.file.read_text(encoding="utf-8"))
        except FileNotFoundError:
            self.data = {}

    @property
    def library(self) -> Path | None:
        return Path(self.data["library"]) if "library" in self.data else None

    def save(self, **changes) -> None:
        self.data |= changes
        self.folder.mkdir(parents=True, exist_ok=True)
        replace(self.file, json.dumps(self.data, ensure_ascii=False, indent=2) + "\n")


@dataclass
class Page:
    id: str
    root: Path
    url: str

    def connect(self, api: str, token: str) -> None:
        """Tell the page where the service is. The token is new at each start."""
        replace(self.root / "connection.json", json.dumps({"api": api, "token": token}))


def ask(id_: str) -> str:
    """What the person pastes into their agent app, so that it owns the page and waits for highlights."""
    return (f"Adopt open-artifacts://artifact/{id_} and read open-artifacts://type/{SLUG} for how to answer. Read its "
            "comments and answer those that are pending. Then call ArtifactComments wait again and again, and answer "
            "each comment in its thread, until I tell you to stop.")


def _run(*args: str, stdin: dict | None = None):
    command = shutil.which(os.environ.get("FRAMESHIFT_OPEN_ARTIFACTS", "open-artifacts"))
    if command is None:
        raise HostError("Open Artifacts is not installed. Install Node.js 22.18 or later, then run:\n"
                        "  npm install -g @openartifactsai/cli")
    try:
        done = subprocess.run([command, *args], input=json.dumps(stdin) if stdin else None, capture_output=True,
                              encoding="utf-8", timeout=120)
        answer = json.loads(done.stdout)
    except subprocess.TimeoutExpired:
        raise HostError("Open Artifacts did not answer within two minutes.") from None
    except ValueError:
        raise HostError("Open Artifacts failed: " + (done.stderr or done.stdout).strip()[:500]) from None
    if isinstance(answer, dict) and "error" in answer:
        error = answer["error"]
        raise HostError("Open Artifacts refused: " + (error.get("message") if isinstance(error, dict) else str(error)))
    return answer


def _install_type() -> None:
    """Copy the page type to the person's own types, because an installed package may not reach a local service."""
    folder = Path(os.environ.get("OPEN_ARTIFACTS_USER_TYPES") or Path.home() / ".agents/artifact-types") / SLUG
    ours = json.loads((TYPE / "artifact-type.json").read_text(encoding="utf-8"))
    if folder.exists():
        try:
            theirs = json.loads((folder / "artifact-type.json").read_text(encoding="utf-8")).get("uid")
        except (OSError, ValueError):
            theirs = None
        if theirs != ours["uid"]:
            raise HostError(f"{folder} holds something else. Move it away and start again.")
    for source in TYPE.rglob("*"):
        if source.is_file():
            target, data = folder / source.relative_to(TYPE), source.read_bytes()
            if not target.is_file() or target.read_bytes() != data:
                target.parent.mkdir(parents=True, exist_ok=True)
                target.write_bytes(data)


def prepare(settings: Settings, library: Path) -> Page:
    """The page for this library. It is made the first time and found again later."""
    _install_type()
    address = _run("daemon", "ensure")["url"].rstrip("/")
    pages = settings.data.get("pages", {})
    known = pages.get(str(library))
    if not known or not (Path(known["root"]) / ".artifact.json").is_file():
        folder = settings.folder / f"library-{hashlib.sha256(str(library).encode()).hexdigest()[:8]}"
        made = _run("artifact", "-", stdin={"action": "publish", "type_url": f"open-artifacts://type/{SLUG}",
                                            "title": library.name, "folder": str(folder)})
        known = {"id": made["url"].rsplit("/", 1)[1], "root": made["root"]}
    settings.save(library=str(library), pages=pages | {str(library): known})
    return Page(known["id"], Path(known["root"]), f"{address}/a/{known['id']}")
