# ADR-0041: The annotator lives in this repository as a client beside the package; an annotation is not a session highlight

- Status: proposed
- Date: 2026-12-24
- Deciders: repository owner, on review of the pull request that adds the client
- Supersedes: none; extends ADR-0040, whose list of first clients it adds to, and leaves ADR-0015 and ADR-0037 unchanged

## Context

The owner reads Markdown clippings in a personal library, and wants to mark
passages and comment on them in a browser. A local browser app now does
this. It ties each marked passage to an evidence id from Glassgraph, a
separate tool that compiles the library into evidence.

The app is a front end, so it belongs with FrameShift and not with
Glassgraph, which rules out a user interface of its own. FrameShift already
has decisions that touch it:

- ADR-0037 makes a highlight a session object with one of five intents.
- ADR-0040 says that a front end changes session content only through
  commands, and that FrameShift names no front end as its own.
- ADR-0015 limits what each `frameshift` module may import, and the
  application runs on the standard library.

The commands that record a highlight do not exist yet
([#296](https://github.com/tinix84/frameshift/issues/296)). The app also
works on a library, where no session is open.

## Decision

**The annotator is a client in `clients/annotator`.** It is its own Python
package, `frameshift_annotator`, with its own dependencies. Nothing under
`frameshift` imports it, and it imports nothing under `frameshift`.

**An annotation is not a highlight.** An annotation is the person's mark and
comment on a file in their library. It is one Markdown file in the library's
`annotations/` folder. It is not in the event log, it asks nothing of a
reasoner, and it grounds no node. The annotator never changes a source file.

**An annotation enters a session only through a command.** When #296 gives
the commands, the annotator can send a highlight for a span, with an intent
that the person picks. It then follows ADR-0040 as every front end does.
Until then it reads and writes no session.

**It is one candidate, not the chosen front end.** The comparison of front
ends in ADR-0040 stays open, and the Obsidian plugin of
[#299](https://github.com/tinix84/frameshift/issues/299) stays planned.

## Consequences

Marking and commenting work now, before the session objects exist.

Two kinds of mark exist until #296 lands, and the person must know which one
they made. The annotator's three types (highlight, comment, question) are
not the five intents, and nothing maps one onto the other yet.

Glassgraph, PyYAML and a JavaScript build enter the repository, but only for
this client. The built page is committed, so that a person can install the
client without Node.js.

The client calls a Glassgraph function that is not a public interface. It is
pinned to one commit, and an update needs the client's tests.

## Alternatives considered

- **A module `frameshift.annotator`.** It is one package to install. But it
  brings third-party dependencies into the application and adds a boundary
  to ADR-0015 that touches no session.
- **Build #296 first and write only session highlights.** It gives one kind
  of mark. But the owner could not mark a library file without a session,
  and would wait for the milestone.
- **A repository of its own.** It keeps this one smaller. But the client is
  meant to send FrameShift's commands, and the two would then change in two
  places.
- **Extend the current GUI page.** ADR-0040 gives that page no new feature.

## Validation

The `annotator` job in `.github/workflows/validate.yml` runs on Windows. It
installs the client, rebuilds the page and compares it with the committed
one, runs the unit tests, and clicks through every feature in a browser. A
unit test holds that a source file is unchanged after an annotation is
saved.
