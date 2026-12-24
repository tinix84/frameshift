import http.client
import json
import threading

import pytest

from frameshift_annotator import bridge as bridge_module
from frameshift_annotator import host
from frameshift_annotator.bridge import Bridge, anchor
from frameshift_annotator.passages import PassageError, Source
from frameshift_annotator.server import App, make_server
from frameshift_annotator.store import Changed, Store, StoreError, parse
from frameshift_annotator.store import render as render_note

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
    return Store(library).create("raw/a.md", source.hash, passages, comment)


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


def test_stale_edit_is_refused(library):
    id_ = add(library, "Intro line.")
    store, rev = Store(library), only(library)["rev"]
    store.update(id_, rev, comment="first")
    with pytest.raises(Changed):
        store.update(id_, rev, comment="second")
    assert only(library)["comment"] == "first"


def test_replies_that_look_like_the_file_format_are_kept(library):
    texts = ["## Reply\nx", "\\## Reply", "a\n## Comment\n## Reply\n\n\\\\## Reply\n---\n> b"]
    source, passages = cut(library, "Intro line.")
    replies = [{"id": f"m_{i}", "by": "agent", "at": "2026-01-01T00:00:00.000Z", "text": t} for i, t in enumerate(texts)]
    Store(library).create("raw/a.md", source.hash, passages, texts[2], replies=replies, status="resolved")
    note = only(library)
    assert (note["comment"], note["replies"], note["status"]) == (texts[2], replies, "resolved")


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


def test_server_answers_only_its_own_page_and_only_serves_raw(library):
    (library / "secret.md").write_text("secret", "utf-8")
    server = make_server(App(library), 0, "right-token", "art_1")
    port = server.server_address[1]
    threading.Thread(target=server.serve_forever, daemon=True).start()

    def call(method, path, body=None, **headers):
        connection = http.client.HTTPConnection("127.0.0.1", port)
        base = {"Host": f"127.0.0.1:{port}", "Authorization": "Bearer right-token", "Origin": "http://art_1.frame.localhost:4800"}
        if body is not None:
            base["Content-Type"] = "application/json"
        connection.request(method, path, body, {k: v for k, v in (base | headers).items() if v})
        answer = connection.getresponse()
        call.shared = answer.headers["Access-Control-Allow-Origin"]
        return answer.status

    try:
        assert server.server_address[0] == "127.0.0.1"
        assert call("GET", "/api/index") == 200 and call.shared == "http://art_1.frame.localhost:4800"
        for wrong in ({"Authorization": ""}, {"Authorization": "Bearer wrong"}, {"Host": "evil.example"}):
            assert call("GET", "/api/index", **wrong) == 403
        for origin in ("", "http://evil.example", "http://art_2.frame.localhost:4800", "http://art_1.frame.localhost.evil.example"):
            assert call("GET", "/api/index", Origin=origin) == 403 and call.shared is None
            assert call("OPTIONS", "/api/index", Origin=origin) == 204 and call.shared is None
            assert call("POST", "/api/delete", "{}", Origin=origin) == 403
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


# ---- comments of the page and files in annotations/


class PC:
    """One computer: its own copy of the synced folder and its own Open Artifacts page."""

    def __init__(self, library, home):
        self.library = library
        self.root = home / "page"
        self.root.mkdir(parents=True)
        self.bridge = Bridge(App(library), self.root, home / "state.json")
        self.count = 0

    def sync(self):
        self.bridge.sync()
        assert not self.bridge.problems
        return self

    def doc(self):
        return json.loads((self.root / "comments.json").read_text("utf-8"))

    @property
    def threads(self):
        return self.doc()["threads"] if (self.root / "comments.json").exists() else []

    def write(self, threads):
        (self.root / "comments.json").write_text(json.dumps({"version": 1, "next": 90, "threads": threads}), "utf-8")

    def message(self, text, kind="user"):
        self.count += 1
        return {"id": f"m_{self.root.parent.name}{self.count}", "author": {"kind": kind, "name": "x"}, "text": text,
                "at": f"2026-01-01T00:00:{self.count:02}.000Z"}

    def comment(self, text, quote="Intro line.", number=1):
        source = Source(self.library, "raw/a.md")
        start = source.to_utf16(source.text.index(quote))
        mark = anchor(f"a-20260101T000000Z-{number:06x}", "raw/a.md", source.hash[7:19], start, start + len(quote))
        self.write(self.threads + [{"id": f"c_{number}", "n": number, "anchor": mark, "label": quote, "status": "open",
                                    "createdAt": "2026-01-01T00:00:00.000Z", "updatedAt": "2026-01-01T00:00:00.000Z",
                                    "messages": [self.message(text)]}])
        return self.sync()

    def change(self, fn):
        threads = self.threads
        fn(threads)
        self.write(threads)
        return self

    def said(self):
        return [[m["text"] for m in t["messages"]] + [t["status"]] for t in self.threads]


@pytest.fixture
def pcs(library, tmp_path_factory):
    """Two PCs on one folder, as after a finished sync."""
    home = tmp_path_factory.mktemp("home")
    return PC(library, home / "a"), PC(library, home / "b")


def test_a_comment_travels_to_the_other_pc_with_replies_edits_and_status(library, pcs):
    a, b = pcs
    a.comment("Why?")
    assert only(library)["comment"] == "Why?" and only(library)["passages"][0]["quote"] == "Intro line."
    assert b.sync().said() == [["Why?", "open"]]
    b.change(lambda t: t[0]["messages"].append(b.message("Because.", "agent"))).sync()
    a.sync().change(lambda t: (t[0]["messages"][0].update(text="Why this?"), t[0].update(status="resolved"))).sync()
    assert b.sync().said() == a.said() == [["Why this?", "Because.", "resolved"]]
    assert b.threads[0]["messages"][1]["author"]["kind"] == "agent"
    before = (a.doc(), b.doc(), only(library))
    assert (a.sync().doc(), b.sync().doc(), only(library)) == before  # nothing left to do


def test_a_comment_deleted_on_one_pc_goes_on_the_other_and_a_copy_stays(library, pcs):
    a, b = pcs
    a.comment("Why?")
    b.sync().change(lambda t: t.clear()).sync()
    assert a.sync().threads == [] and Store(library).load() == ({}, [])
    assert len(list((library / "annotations/.trash").iterdir())) == 1


def test_a_comment_deleted_here_but_changed_there_comes_back(library, pcs):
    a, b = pcs
    a.comment("Why?")
    b.sync().change(lambda t: t[0]["messages"][0].update(text="Changed")).sync()
    assert a.change(lambda t: t.clear()).sync().said() == [["Changed", "open"]]


def test_an_edited_file_changes_the_comment(library, pcs):
    a, _ = pcs
    a.comment("Why?")
    file = next((library / "annotations").glob("*.md"))
    file.write_text(file.read_text("utf-8").replace("Why?", "Written in an editor"), "utf-8")
    assert a.sync().said() == [["Written in an editor", "open"]]


def test_edits_on_both_sides_are_joined_without_losing_text(library, pcs):
    a, b = pcs
    a.comment("Why?")
    b.sync().change(lambda t: t[0]["messages"][0].update(text="From B")).sync()
    a.change(lambda t: (t[0]["messages"][0].update(text="From A"), t[0]["messages"].append(a.message("A reply")))).sync()
    [[*texts, status]] = a.said()
    joined = "\n".join(texts)
    assert "From A" in joined and "From B" in joined and "A reply" in joined and "Why?" not in joined
    assert b.sync().said() == a.said()


def test_conflict_copies_are_joined_the_same_on_both_pcs(library, pcs, tmp_path):
    a, _ = pcs
    a.comment("Why?")
    main = next((library / "annotations").glob("*.md"))
    note = parse(main.read_text("utf-8"))
    texts = [render_note(note | {"comment": c, "modified": m}) for c, m in
             (("From A", "2026-01-02T00:00:00.000Z"), ("From B", "2026-01-03T00:00:00.000Z"))]
    results = []
    for order in (texts, texts[::-1]):  # OneDrive may keep either one under the main name
        for path in (library / "annotations").glob("*.md"):
            path.unlink()
        main.write_text(order[0], "utf-8", newline="\n")
        main.with_name(main.stem + "-OTHER-PC.md").write_text(order[1], "utf-8", newline="\n")
        app = App(library)
        [versions] = app.store.load()[0].values()
        app.store.merge(versions, {"comment": "Why?", "status": "open", "replies": []})
        [file] = (library / "annotations").glob("*.md")
        results.append(file.read_bytes())
    assert results[0] == results[1] and b"From A" in results[0] and b"From B" in results[0]
    assert a.sync().said()[0][0] == "From B"


def test_a_highlight_has_no_thread_until_it_gets_a_comment(library, pcs):
    a, _ = pcs
    source, passages = cut(library, "Intro line.")
    id_ = Store(library).create("raw/a.md", source.hash, passages)
    assert a.sync().threads == [] and only(library)["purpose"] == "highlighting"
    a.write([{"id": "c_1", "n": 1, "anchor": anchor(id_, "raw/a.md", source.hash[7:19], 0, 1), "label": "", "status": "open",
              "createdAt": "x", "updatedAt": "x", "messages": [a.message("Now a comment")]}])
    a.sync()
    assert only(library)["comment"] == "Now a comment" and only(library)["purpose"] == "commenting"
    assert only(library)["passages"][0]["quote"] == "Intro line."


@pytest.mark.parametrize("content", [None, '{"threads": []}', "{broken", ""])
def test_a_lost_or_damaged_comments_file_deletes_nothing(library, pcs, content):
    a, _ = pcs
    for number in range(1, 6):
        a.comment(f"Comment {number}", number=number)
    file = a.root / "comments.json"
    file.unlink() if content is None else file.write_text(content, "utf-8")
    try:
        a.sync()
    except StoreError:  # unreadable: wait for a readable one
        file.unlink()
        a.sync()
    assert len(a.threads) == len(Store(library).load()[0]) == 5


def test_a_comment_on_a_changed_source_is_reported_and_kept(library, pcs):
    a, _ = pcs
    source = Source(library, "raw/a.md")
    write(library, DOC + "more\n")
    a.write([{"id": "c_1", "n": 1, "anchor": anchor("a-20260101T000000Z-000001", "raw/a.md", source.hash[7:19], 0, 5),
              "label": "", "status": "open", "messages": [a.message("x")]},
             {"id": "c_2", "n": 2, "anchor": '{"path":"","x":0.5,"y":0.5}', "label": "", "status": "open", "messages": [a.message("y")]}])
    a.bridge.sync()
    assert "The source changed" in a.bridge.problems["a-20260101T000000Z-000001"]
    assert len(a.threads) == 2 and Store(library).load() == ({}, [])


@pytest.mark.parametrize("side", ["file", "page"])
def test_a_change_during_a_sync_is_seen_at_the_next_look(library, pcs, monkeypatch, side):
    a, _ = pcs
    a.comment("Why?")
    file = library / "annotations" / (only(library)["id"] + ".md")
    sync = a.bridge.sync

    def sync_then_change():
        sync()
        monkeypatch.undo()
        if side == "file":
            file.write_text(file.read_text("utf-8").replace('status: "open"', 'status: "resolved"'), "utf-8")
        else:
            a.write([a.threads[0] | {"status": "resolved"}])

    monkeypatch.setattr(a.bridge, "sync", sync_then_change)
    a.bridge.poll()
    a.bridge.poll()
    assert a.threads[0]["status"] == "resolved" and only(library)["status"] == "resolved"


def test_a_file_that_cannot_be_read_is_not_taken_for_a_deleted_one(library, pcs):
    a, _ = pcs
    a.comment("Why?")
    id_ = only(library)["id"]
    file = library / "annotations" / f"{id_}.md"
    whole = file.read_bytes()
    file.write_bytes(whole[:40])  # another program is still writing it
    a.bridge.poll()
    assert len(a.threads) == 1 and not a.bridge.problems
    a.write([a.threads[0] | {"status": "resolved"}])
    a.bridge.poll()
    assert file.read_bytes() == whole[:40] and a.bridge.problems[id_]
    file.write_bytes(whole)
    a.bridge.poll()
    assert only(library)["status"] == "resolved" and not a.bridge.problems


def test_the_lock_of_open_artifacts_is_respected(library, pcs, monkeypatch):
    a, _ = pcs
    a.comment("Why?")
    lock = a.root / "comments.json.lock"
    lock.write_text("")
    monkeypatch.setattr(bridge_module, "WAIT_SECONDS", 0.1)
    with pytest.raises(StoreError):
        a.sync()
    monkeypatch.setattr(bridge_module, "STALE_SECONDS", -1)  # left behind by a crash
    a.sync()
    assert not lock.exists()


def test_a_type_folder_that_is_not_ours_is_left_alone(tmp_path, monkeypatch):
    monkeypatch.setenv("OPEN_ARTIFACTS_USER_TYPES", str(tmp_path))
    host._install_type()
    assert (tmp_path / host.SLUG / "artifact-type/page.js").is_file()
    (tmp_path / host.SLUG / "artifact-type.json").write_text('{"uid": "other"}', "utf-8")
    with pytest.raises(host.HostError):
        host._install_type()


def test_a_missing_open_artifacts_is_explained(monkeypatch):
    monkeypatch.setenv("FRAMESHIFT_OPEN_ARTIFACTS", "no-such-program")
    with pytest.raises(host.HostError, match="npm install"):
        host._run("daemon", "ensure")
