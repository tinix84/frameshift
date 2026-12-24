# Annotator

Read, highlight and comment on the Markdown files of your own library, inside [Open Artifacts](https://github.com/openartifactsai/open-artifacts). The annotator ties each marked passage to a [Glassgraph](https://github.com/tinix84/glassgraph) evidence id. [ADR-0041](../../docs/adr/0041-the-annotator-is-a-client-beside-the-package.md) says how it relates to FrameShift sessions.

A library is a folder that contains `raw/`. The annotator never changes `raw/`. Each annotation is one Markdown file in `annotations/`, next to `raw/`.

## Install

Needs Python 3.11 or later, Node.js 22.18 or later, and Git. In Command Prompt on Windows:

    npm install -g @openartifactsai/cli
    python -m venv %LOCALAPPDATA%\frameshift-annotator
    %LOCALAPPDATA%\frameshift-annotator\Scripts\pip install "git+https://github.com/tinix84/frameshift#subdirectory=clients/annotator"
    %LOCALAPPDATA%\frameshift-annotator\Scripts\frameshift-annotator --library C:\path\to\library

The library is remembered, so later starts need no `--library`. The browser opens by itself. Press Ctrl+C in the window to stop.

The first start adds a page type to `~/.agents/artifact-types/source-library` and one page for the library. What this computer remembers is in `~/.frameshift-annotator`.

Open Artifacts sends anonymous daily counts from the second day on. `open-artifacts statistics off` stops that. [Its own page](https://github.com/openartifactsai/open-artifacts/blob/main/docs/statistics.md) lists what is sent.

## Use

- Select text, then click **Comment** or **Highlight**. Ctrl+Enter posts a comment.
- Click marked text to open its comment. Replies, edits and **Resolve** are saved too.
- A selection that crosses headings is one annotation with one passage for each heading.
- Ctrl+click opens a web link. Web images are not loaded.
- A deleted annotation moves to `annotations/.trash`.
- If the source text changed or the file was renamed, the page suggests the new place and waits for you to confirm.
- Pictures pasted into a comment stay in Open Artifacts on that computer. The annotation file keeps only the text.
- **Send to Claude** in a comment box is a feature of Open Artifacts. Nothing goes to an agent unless you use it.
- Do not share the page or export its folder. It holds the address and the key of the local service.

## Several computers

Sync the library folder between your computers, for example with OneDrive. Each computer has its own Open Artifacts page and builds its comments from the files in `annotations/`.

If two computers changed the same comment before their files synced, both texts are kept: the newer one is the comment, and the other becomes a reply.

## Develop

Run these in `clients/annotator`:

    pip install . pytest
    pytest tests
    npm ci
    npm run build
    npx playwright install chromium
    npm test

`npm run build` writes the page's script and the licence notices into `frameshift_annotator/type`. Commit both.

`npm test` starts two computers' worth of Open Artifacts in a temporary folder. It does not touch your own.

`tests/positions.mjs` drags selections over your own files and checks each one with a second Markdown parser. It creates annotations, so give it only a copy of a library.
