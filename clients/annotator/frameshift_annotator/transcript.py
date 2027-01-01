"""Turn a transcript into a source file with one line to read, mark and expand for each sentence."""
from __future__ import annotations

import html
import re
from pathlib import Path

from frameshift_annotator.store import StoreError

KINDS = (".vtt", ".srt", ".txt", ".md")
CLOCK = r"(?:\d{1,3}:)?\d{1,2}:\d{2}(?:[.,]\d+)?"
TIMING = re.compile(rf"^\s*({CLOCK})\s*-->\s*{CLOCK}")
STAMPED = re.compile(rf"^[\[(]?({CLOCK})[\])]?(?=\s|$)\s*(?:[-–—]\s+)?(.*)$")
VOICE = re.compile(r"<v(?:\.[^ \t>]*)?[ \t]+([^>]+)>")
TAG = re.compile(r"</?[a-zA-Z][^>]*>|<[\d:.]+>")
SENTENCE = re.compile(r"(?<=[.?!…])[\"'”’)]*\s+(?=[\"'“‘¿¡(]*[^\W\d_a-zß-ÿ]|\d)")
SHORT, LONG = 40, 320  # a shorter sentence joins the next one; text without full stops is cut at the longer length
SECTION_SECONDS = 300


def _seconds(clock: str) -> int:
    total = 0
    for part in re.split(r"[.,]", clock)[0].split(":"):
        total = total * 60 + int(part)
    return total


def _clock(seconds: int) -> str:
    return f"{seconds // 3600:02}:{seconds // 60 % 60:02}:{seconds % 60:02}"


def _escape(text: str) -> str:
    """Show the words as they are: nothing in a transcript is meant as Markdown."""
    text = re.sub(r"([\\`*_\[\]<>~|$])", r"\\\1", text)
    return re.sub(r"^(\s*)([#+=-]|\d+(?=[.)]))", lambda m: m[1] + (m[2] + "\\" if m[2].isdigit() else "\\" + m[2]), text)


def _cues(text: str) -> list[tuple[int | None, str, str]]:
    """(second, speaker, words) for each cue of a .vtt or .srt file."""
    out, last = [], ""
    for block in re.split(r"\n[ \t]*\n", text):
        lines = block.split("\n")
        at = next((i for i, line in enumerate(lines) if TIMING.match(line)), None)
        if at is None:
            continue  # the header, a note or a style
        second, speaker, words = _seconds(TIMING.match(lines[at])[1]), "", []
        for line in lines[at + 1:]:
            voice = VOICE.search(line)
            speaker = voice[1].strip() if voice else speaker
            line = " ".join(html.unescape(TAG.sub("", line)).split())
            if line and line != last:  # YouTube repeats each line in the next cue while it scrolls
                words.append(line)
                last = line
        if words:
            out.append((second, speaker, " ".join(words)))
    return out


def _plain(text: str) -> list[tuple[int | None, str, str]]:
    """The same for plain text, where a time may stand before the words or on a line of its own."""
    out, second = [], None
    for line in text.split("\n"):
        line = " ".join(line.split())
        stamp = STAMPED.match(line)
        if stamp:
            second, line = _seconds(stamp[1]), stamp[2]
        if line:
            out.append((second, "", line))
            second = None
    return out


def _lines(cues: list[tuple[int | None, str, str]], joined: bool) -> list[tuple[int | None, str, str]]:
    """One entry for each sentence. `joined` says that a sentence can run on from one cue to the next."""
    out: list[tuple[int | None, str, str]] = []
    start, who, held = None, "", ""

    def flush():
        nonlocal held
        if held:
            out.append((start, who, held))
        held = ""

    for second, speaker, words in cues:
        if not joined or (speaker and speaker != who):
            flush()
        who = speaker or (who if joined else "")
        for part in SENTENCE.split(words):
            if not held:
                start = second
            held = f"{held} {part}".strip()
            if len(held) >= LONG or (len(held) >= SHORT and re.search(r"[.?!…][\"'”’)]*$", held)):
                flush()
    flush()
    return out


def to_markdown(text: str, kind: str, title: str) -> str:
    text = text.replace("\r\n", "\n").replace("\r", "\n")
    timed = kind in (".vtt", ".srt")
    cues = _cues(text) if timed else _plain(text)
    stamps = sum(second is not None for second, _, _ in cues)
    lines = _lines(cues, joined=timed or stamps > len(cues) / 2)
    if not lines:
        raise StoreError("No words were found in this transcript.")
    quoted = title.replace("\\", "\\\\").replace('"', '\\"')
    out = ["---", f'title: "{quoted}"', "type: transcript", "---", f"# {_escape(title)}"]
    section, before = -1, ""
    for second, speaker, words in lines:
        if second is not None and second // SECTION_SECONDS > section:
            section = second // SECTION_SECONDS
            out += ["", f"## {_clock(section * SECTION_SECONDS)}"]
        name = f"{_escape(speaker)}: " if speaker and speaker != before else ""
        before = speaker or before
        out += ["", (f"**{_clock(second)}** " if second is not None else "") + name + _escape(words)]
    return "\n".join(out) + "\n"


def add(library: Path, file: Path, title: str | None = None) -> Path:
    """Write the transcript to raw/ as a new file. A file that is already there is never replaced."""
    kind = file.suffix.lower()
    if kind not in KINDS:
        raise StoreError(f"{file.name} is not a {', '.join(KINDS)} file.")
    if not (library / "raw").is_dir():
        raise StoreError(f"No raw folder in {library}")
    data = file.read_bytes()
    try:
        text = data.decode("utf-16" if data[:2] in (b"\xff\xfe", b"\xfe\xff") else "utf-8-sig")
    except UnicodeDecodeError:
        raise StoreError(f"{file.name} is not UTF-8 text. Save it as UTF-8 and try again.") from None
    title = " ".join((title or file.stem).split())
    name = re.sub(r'[<>:"/\\|?*\x00-\x1f]', "-", title).strip(" .")[:120].rstrip(" .")
    if not name:
        raise StoreError("Give the transcript a title with --title.")
    target = library / "raw" / f"{name}.md"
    body = text if kind == ".md" else to_markdown(text, kind, title)
    try:
        with open(target, "x", encoding="utf-8", newline="\n") as stream:
            stream.write(body)
    except FileExistsError:
        raise StoreError(f"{target} already exists. Choose another --title.") from None
    return target
