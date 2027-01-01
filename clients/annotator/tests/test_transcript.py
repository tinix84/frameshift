import pytest

from frameshift_annotator.passages import Source
from frameshift_annotator.store import StoreError, links, purpose
from frameshift_annotator.transcript import add, to_markdown

VTT = """WEBVTT

NOTE made by hand

1
00:00:01.000 --> 00:00:04.000
<v Ann>Welcome to the show. Today we talk about

2
00:00:04.000 --> 00:00:08.000 align:start
<v Ann>heat pumps &amp; <00:00:05.000><c>why they fail</c> in the cold.

3
00:05:02.000 --> 00:05:06.000
<v Bob>The compressor loses capacity below *minus* ten degrees.
"""


def body(text):
    return text.split("---\n", 2)[2]


def test_a_sentence_runs_over_cues_and_keeps_its_time_and_speaker():
    assert body(to_markdown(VTT, ".vtt", "Show")) == """# Show

## 00:00:00

**00:00:01** Ann: Welcome to the show. Today we talk about heat pumps & why they fail in the cold.

## 00:05:00

**00:05:02** Bob: The compressor loses capacity below \\*minus\\* ten degrees.
"""


def test_scrolling_captions_are_not_repeated():
    text = ("1\n00:00:01,000 --> 00:00:02,000\nso the first thing\n\n2\n00:00:02,000 --> 00:00:03,000\n"
            "so the first thing\nis the money\n\n3\n00:00:03,000 --> 00:00:04,000\nis the money\nand then the time\n")
    assert body(to_markdown(text, ".srt", "S")).endswith("**00:00:01** so the first thing is the money and then the time\n")


def test_text_without_full_stops_is_cut():
    text = "".join(f"{i}\n00:00:{i:02},000 --> 00:00:{i + 1:02},000\n{'word ' * 20}{i}\n\n" for i in range(12))
    assert body(to_markdown(text, ".srt", "S")).count("**00:00:") == 3


def test_plain_text_keeps_one_speaker_turn_apart_from_the_next():
    text = body(to_markdown("Ann: How are you today, my good old friend?\nBob: Fine.\n\n# 1 reason\n", ".txt", "S"))
    assert text == "# S\n\nAnn: How are you today, my good old friend?\n\nBob: Fine.\n\n\\# 1 reason\n"


def test_plain_text_with_times_on_their_own_lines():
    text = body(to_markdown("0:01\nso the first thing that matters\n0:04\nis the money.\n1:02:03\nNow the time.\n", ".txt", "S"))
    assert "**00:00:01** so the first thing that matters is the money.\n" in text
    assert "## 01:00:00\n\n**01:02:03** Now the time.\n" in text


def test_add_writes_a_new_source_and_never_replaces_one(tmp_path):
    (tmp_path / "raw").mkdir()
    file = tmp_path / "ep1.vtt"
    file.write_text(VTT, encoding="utf-8")
    target = add(tmp_path, file, 'Ep. 1: "Heat"?')
    assert target.name == "Ep. 1- -Heat--.md"
    source = Source(tmp_path, "raw/" + target.name)
    at = source.text.index("The compressor")
    assert source.cut(at, at + 14)[0]["quote"] == "The compressor"
    with pytest.raises(StoreError, match="already exists"):
        add(tmp_path, file, 'Ep. 1: "Heat"?')
    (tmp_path / "x.pdf").write_bytes(b"")
    with pytest.raises(StoreError, match="not a"):
        add(tmp_path, tmp_path / "x.pdf")
    file.write_text("WEBVTT\n", encoding="utf-8")
    with pytest.raises(StoreError, match="No words"):
        add(tmp_path, file, "Empty")


def test_the_intent_is_the_purpose():
    assert [purpose(c) for c in ("", "Note", "Go deeper: what?", "Ask for source: x", "Explain term: y", "I disagree with this.", "Link: [[x]]")] == [
        "highlighting", "commenting", "deep_more", "ask_for_source", "unclear_term", "disagree", "crosslink"]


def test_links_are_read_from_the_comment_and_the_replies():
    one, two = "a-20270101T000000Z-000001", "a-20270101T000000Z-000002"
    note = {"comment": f"Link: [[{one}|some text]] and [[Another note]]", "replies": [{"text": f"See [[{two}]] and [[{one}]]"}]}
    assert links(note) == [one, two]
