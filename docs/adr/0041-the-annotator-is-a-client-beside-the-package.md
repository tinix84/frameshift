# ADR-0041: The annotator is a client beside the package, with its page inside Open Artifacts; an annotation is not a session highlight

- Status: proposed; superseded in part by ADR-0042 (an annotation can carry an intent and ask an agent)
- Date: 2026-12-24
- Deciders: repository owner, on review of the pull request that adds the client
- Supersedes: none; extends ADR-0040, whose list of first clients it adds to, and leaves ADR-0015 and ADR-0037 unchanged

## Context

The owner reads Markdown clippings in a personal library, and wants to mark
passages and comment on them in a browser. Each marked passage must tie to
an evidence id from Glassgraph, a separate tool that compiles the library
into evidence.

A first version had a page of its own. The owner rejected it and asked to
start from an existing collaboration interface, as ADR-0040 already argued
for the canvas editor.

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

**The page runs inside Open Artifacts.** Open Artifacts is an open-source
program (Apache-2.0) that runs on the person's computer. It draws the frame,
the comment cards, the pins and the comment list. The annotator adds one
page type that lists the sources, shows them unchanged and marks the text.
The person installs Open Artifacts, and no code of it is copied here.

**The annotation files are what lasts.** Open Artifacts keeps comments in one
file for each page on each computer. The annotator keeps that file and
`annotations/` the same, and can build it again from `annotations/` at any
time. Only the files in `annotations/` travel between computers. When two
computers changed the same comment, both texts are kept.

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
they made. An annotation has none of the five intents, and nothing maps one
onto the other yet.

The client depends on two things that Open Artifacts documents but may
change: the comment calls of a page, and the format and lock of
`comments.json`. The tests run against one pinned version.

The person needs Node.js to run Open Artifacts.

Glassgraph, PyYAML and a JavaScript build enter the repository, but only for
this client. The built page is committed, so that a person can install the
client without building it.

The client calls a Glassgraph function that is not a public interface. It is
pinned to one commit, and an update needs the client's tests.

## Alternatives considered

- **Keep a page of its own.** It needs no second program. But the owner
  rejected it, and comments, replies and a comment list would all have to be
  built and kept up here.
- **The Docs editor of Open Artifacts.** It needs the least code. But it
  works on an imported copy. In a test, images became links and the file
  properties were dropped, so a comment no longer pointed into the source.
- **[Plannotator](https://github.com/backnotprop/plannotator).** It
  annotates Markdown files in place. But it is made to send one review to an
  agent, and it clears the comments once they are sent. This was read in its
  source and not tried.
- **[Roughdraft](https://github.com/Lex-Inc/roughdraft).** It writes comments
  into the Markdown file itself, and a source must not change.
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
one, and runs the unit tests. It then clicks through the features in a
browser, with two Open Artifacts installations on one library in place of
two computers. A unit test holds that a source file is unchanged after an
annotation is saved.
