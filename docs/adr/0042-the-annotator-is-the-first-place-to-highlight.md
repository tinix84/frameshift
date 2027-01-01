# ADR-0042: The annotator is the first place to highlight, and its highlights can ask an agent; Obsidian files with properties stay the vault

- Status: accepted
- Date: 2027-01-01
- Deciders: repository owner
- Supersedes: ADR-0040 in part, its choice of an Obsidian plugin as the first highlight client; ADR-0041 in part, its rules that an annotation has no intent and asks nothing of a reasoner

## Context

ADR-0040 names two first clients: a command line, and a small Obsidian
plugin that sends one highlight. ADR-0041 then added the annotator, which
already marks text in the person's library. Building the plugin too would
give two highlighters, and neither could ask anything yet.

The owner wants one short loop: mark a line of a text, have a model expand
it, and keep the answer beside the line. Open Artifacts already carries a
comment from a page to an agent over MCP, and the answer back.

## Decision

**The annotator is the first place to highlight.** The Obsidian plugin of
ADR-0040 is not built. The command-line client stays.

**Obsidian stays the vault.** Sources and annotations are Markdown files with
properties, and any tool can open them. The vault rules of ADR-0040 do not
change.

**An annotation can carry an intent.** The annotator offers the five intents
of ADR-0037. The intent is the `purpose` property of the annotation file.

**A crosslink joins two annotations.** It is an Obsidian link to the other
annotation's file, written in the comment of the first one. Links to claims
wait until sessions hold them.

**A point of an answer can be expanded in turn.** The request is a reply that
quotes the point, and the answer repeats the quote. So one annotation file
holds the whole tree, and the page draws it under the line.

**An asking intent goes to an agent.** The first three are sent through Open
Artifacts to the agent that owns the page. `crosslink` and `disagree` are not sent. The answer
is a reply in the annotation file, marked as the agent's. ADR-0037's limits
hold: one level, at most seven points, each with what it stands on.

**An answer is not session content.** An annotation is still not a session
highlight. It grounds no node, and nothing from it enters a session without a
command of the person
([#296](https://github.com/tinix84/frameshift/issues/296)).

**A transcript enters through a command.** `frameshift-annotator add` writes
a new file to `raw/`, with one line for each sentence. It replaces no file.

## Consequences

The person can expand a text line by line before sessions support it, and
there is one highlighter to maintain.

The marked text goes to the model behind the person's agent. That is the
person's own act, one highlight at a time, but an agent that reads the file
for context sees all of it.

The limits on an answer are instructions to the agent. FrameShift checks them
only when #296 makes the answer a proposal.

An agent that leaves out the quote can have its answer shown under another
point. The page then uses the oldest question without an answer.

A person in Obsidian can read an annotation but cannot make one there.

Delivery depends on the agent. It gets a highlight while it waits for one, or
when it next reads the page.

## Alternatives considered

- **Build the Obsidian plugin first.** The person would mark text where the
  vault is. But it is a second highlighter, and it still needs a way to
  reach an agent.
- **Build #296 first.** Answers would be checked proposals from the start.
  But the owner could not try the loop on a real text until then.
- **The page asks a model itself.** It needs no agent session. But the model
  could not look up a source, and FrameShift would have to choose one.

## Validation

`clients/annotator/tests/ui.mjs` marks a line with one click, sends it to a
client of Open Artifacts' MCP server, and checks that the answer shows under
the line and is saved as the agent's. It also expands two points, answered in
the other order, and links passages in two files. `tests/test_transcript.py` covers the
transcript command. No test runs a live model. The owner's run on a real
podcast transcript decides if the loop is useful.
