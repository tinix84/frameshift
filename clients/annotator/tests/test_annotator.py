import http.client
import json
import threading

import pytest

from frameshift_annotator.passages import PassageError, Source
from frameshift_annotator.server import App, make_server
from frameshift_annotator.store import Changed, Store, StoreError, parse

DOC = """---
title: Test
---
Intro line.

## 效率 Results

The [[GaN]] stage reaches **98.5%** efficiency at 11 kW. 😀 采用平面变压器，效率达到98.5%。

Repeated claim.

Repeated claim.

## Next

Other text here, long enough to be found again after a small edit.
"""


@pytest.fixture
def library(tmp_path):
    (tmp_path / "raw/assets").mkdir(parents=True)
    write(tmp_path, DOC)
    return tmp_path


def write(library, text, name="a.md", newline="\n"):
    (library / "raw" / name).write_bytes(text.replace("\n", newline).encode())


def cut(library, a, b=None, nth=0):
    """Highlight from the nth start of a to the end of b."""
    source = Source(library, "raw/a.md")
    start = -1
    for _ in range(nth + 1):
        start = source.text.index(a, start + 1)
    end = source.text.index(b, start) + len(b) if b else start + len(a)
    return source, source.cut(start, end)


def add(library, *args, comment="note", **kw):
    source, passages = cut(library, *args, **kw)
    return Store(library).create("raw/a.md", source.hash, passages, comment, "commenting")


def only(library):
    notes, broken = Store(library).load()
    assert not broken
    [[note]] = notes.values()
    return note


def state(library):
    return [Source(library, "raw/a.md").locate(p) for p in only(library)["passages"]]


@pytest.mark.parametrize("newline", ["\n", "\r\n"])
def test_highlight_survives_saving_and_reopening(library, newline):
    write(library, DOC, newline=newline)
    add(library, "[[GaN]]", "达到98.5%", comment="Peak?\n\n> quoted line\n## Comment\nend")
    note = only(library)
    assert note["comment"] == "Peak?\n\n> quoted line\n## Comment\nend"
    [place] = state(library)
    assert place["state"] == "attached" and place["text"].startswith("[[GaN]] stage") and place["text"].endswith("98.5%")


@pytest.mark.parametrize("newline", ["\n", "\r\n"])
def test_highlight_over_headings_becomes_one_passage_per_heading(library, newline):
    write(library, DOC, newline=newline)
    add(library, "Intro", "Other text")
    assert [p["quote"].split("\n")[0] for p in only(library)["passages"]] == ["Intro line.", "## 效率 Results", "## Next"]
    assert [p["state"] for p in state(library)] == ["attached"] * 3


def test_repeated_text_keeps_its_own_place(library):
    add(library, "Repeated claim.", nth=1)
    source = Source(library, "raw/a.md")
    assert state(library)[0]["start"] == source.text.rindex("Repeated claim.")


def test_edit_elsewhere_keeps_the_highlight(library):
    add(library, "[[GaN]]", "11 kW.")
    write(library, DOC.replace("Intro line.", "Intro line.\n\nMore."))
    assert state(library)[0]["state"] == "attached"


def test_renamed_heading_asks_for_confirmation(library):
    add(library, "[[GaN]]", "11 kW.")
    write(library, DOC.replace("## 效率 Results", "## Results"))
    assert state(library)[0]["state"] == "moved"


def test_repeat_added_before_the_original_is_not_taken_silently(library):
    add(library, "Repeated claim.")
    write(library, DOC.replace("The [[GaN]]", "New start.\n\nRepeated claim.\n\nNew text that pushes things down here.\n\nThe [[GaN]]"))
    [place] = state(library)
    text = Source(library, "raw/a.md").text
    assert place["state"] == "moved" and text[:place["start"]].count("Repeated claim.") == 1


def test_edited_text_gets_a_suggestion_and_removed_text_does_not(library):
    add(library, "Other text", "small edit.")
    write(library, DOC.replace("long enough", "quite long enough"))
    [place] = state(library)
    assert place["state"] == "changed" and "quite long enough" in place["text"]
    write(library, DOC.replace("Other text here, long enough to be found again after a small edit.", "Gone."))
    assert state(library)[0]["state"] != "attached"
    write(library, "# Empty\n")
    assert state(library)[0]["state"] == "lost"


def test_offsets_count_utf16_and_reject_half_a_character(library):
    source = Source(library, "raw/a.md")
    emoji = source.to_utf16(source.text.index("😀"))
    assert source.from_utf16(emoji + 2) == source.text.index("😀") + 1
    with pytest.raises(PassageError):
        source.from_utf16(emoji + 1)


def test_two_pcs_editing_one_comment_is_a_choice(library):
    id_ = add(library, "Intro line.")
    store = Store(library)
    main = store.folder / f"{id_}.md"
    copy = store.folder / f"{id_}-OTHER-PC.md"
    copy.write_text(main.read_text("utf-8").replace("\nnote\n", "\nfrom the other PC\n"), "utf-8")
    versions = store.load()[0][id_]
    assert [v["comment"] for v in versions] == ["note", "from the other PC"]
    with pytest.raises(Changed):
        store.update(id_, versions[0]["rev"], comment="x", purpose="commenting")
    with pytest.raises(Changed):
        store.delete(id_, versions[0]["rev"])
    store.keep(id_, versions[1]["rev"])
    assert only(library)["comment"] == "from the other PC" and main.exists() and not copy.exists()
    assert len(list((store.folder / ".trash").iterdir())) == 2  # nothing is really deleted


def test_stale_edit_is_refused(library):
    id_ = add(library, "Intro line.")
    store, rev = Store(library), only(library)["rev"]
    store.update(id_, rev, comment="first", purpose="commenting")
    with pytest.raises(Changed):
        store.update(id_, rev, comment="second", purpose="commenting")
    assert only(library)["comment"] == "first"


def test_unreadable_files_are_reported_not_hidden(library):
    add(library, "Intro line.")
    (library / "annotations/other.md").write_text("hello", "utf-8")
    notes, broken = Store(library).load()
    assert len(notes) == 1 and broken == [{"file": "other.md", "reason": "Missing front matter"}]


def test_renamed_source_offers_the_file_with_the_same_content(library):
    add(library, "Intro line.")
    (library / "raw/a.md").rename(library / "raw/b.md")
    app = App(library)
    [missing] = app.index()["missing"]
    assert missing["candidates"] == ["raw/b.md"]
    doc = app.document("raw/b.md")
    app.confirm({"id": missing["id"], "rev": missing["rev"], "path": "raw/b.md", "hash": doc["hash"]})
    assert app.document("raw/b.md")["annotations"][0]["places"][0]["state"] == "attached"


def test_annotations_folder_that_is_a_link_is_refused(library, tmp_path_factory):
    (library / "annotations").symlink_to(tmp_path_factory.mktemp("elsewhere"), target_is_directory=True)
    with pytest.raises(StoreError):
        add(library, "Intro line.")


def test_server_refuses_strangers_and_only_serves_raw(library):
    (library / "secret.md").write_text("secret", "utf-8")
    server = make_server(App(library), 0, "right-token")
    port = server.server_address[1]
    threading.Thread(target=server.serve_forever, daemon=True).start()

    def call(method, path, body=None, **headers):
        connection = http.client.HTTPConnection("127.0.0.1", port)
        base = {"Host": f"127.0.0.1:{port}", "Cookie": f"annotator{port}=right-token"}
        if body is not None:
            base |= {"Content-Type": "application/json", "Origin": f"http://127.0.0.1:{port}"}
        connection.request(method, path, body, {k: v for k, v in (base | headers).items() if v})
        return connection.getresponse().status

    try:
        assert server.server_address[0] == "127.0.0.1"
        assert call("GET", "/api/index") == 200
        assert call("GET", "/api/index", Cookie="") == 403
        assert call("GET", "/api/index", Cookie=f"annotator{port}=wrong") == 403
        assert call("GET", "/api/index", Host="evil.example") == 403
        assert call("GET", "/?token=wrong", Cookie="") == 403
        assert call("POST", "/api/delete", "{}", Origin="http://evil.example") == 403
        assert call("POST", "/api/delete", "{}") == 400
        for path in ("secret.md", "raw/../secret.md", "../x.md"):
            assert call("GET", f"/api/document?path={path}") == 400
        assert call("GET", "/asset?name=../a.md") == 404
        text = Source(library, "raw/a.md")
        body = json.dumps({"path": "raw/a.md", "hash": text.hash, "start": text.text.index("Intro"), "end": text.text.index("Intro") + 5})
        before = (library / "raw/a.md").read_bytes()
        assert call("POST", "/api/create", body) == 200
        assert (library / "raw/a.md").read_bytes() == before
        assert parse(next((library / "annotations").glob("*.md")).read_text("utf-8"))["passages"][0]["quote"] == "Intro"
    finally:
        server.shutdown()
        server.server_close()


def test_images_are_found_with_one_scan_for_many_missing_names(library, monkeypatch):
    (library / "raw/assets/sub").mkdir()
    (library / "raw/assets/sub/a.png").write_bytes(b"x")
    app, scans, real = App(library), [], type(library).rglob
    monkeypatch.setattr(type(library), "rglob", lambda self, pattern: scans.append(1) or real(self, pattern))
    assert app.asset("a.png") == app.raw / "assets/sub/a.png"
    assert [app.asset(f"missing-{n}.png") for n in range(5)] == [None] * 5 and len(scans) == 1
    (library / "raw/assets/new.png").write_bytes(b"x")
    monkeypatch.setattr("frameshift_annotator.server.time.monotonic", lambda: float("inf"))
    assert app.asset("new.png")
