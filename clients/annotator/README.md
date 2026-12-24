# Annotator

A local browser page to highlight and comment on the Markdown files in your own library. It ties each passage to a [Glassgraph](https://github.com/tinix84/glassgraph) evidence id. [ADR-0041](../../docs/adr/0041-the-annotator-is-a-client-beside-the-package.md) says how it relates to FrameShift sessions.

A library is a folder that contains `raw/`. The annotator never changes `raw/`. Each annotation is one Markdown file in `annotations/`, next to `raw/`.

## Install

Needs Python 3.11 or later and Git. In Command Prompt on Windows:

    python -m venv %LOCALAPPDATA%\frameshift-annotator
    %LOCALAPPDATA%\frameshift-annotator\Scripts\pip install "git+https://github.com/tinix84/frameshift#subdirectory=clients/annotator"
    %LOCALAPPDATA%\frameshift-annotator\Scripts\frameshift-annotator --library C:\path\to\library

The library is remembered, so later starts need no `--library`. The browser opens by itself. Press Ctrl+C in the window to stop.

## Use

- Select text, then click **Annotate** or press `A`. Ctrl+Enter saves.
- A selection that crosses headings is one annotation with one passage for each heading.
- Ctrl+click opens a web link. Web images are not loaded.
- Delete moves the file to `annotations/.trash`.
- If two computers changed the same annotation before their files synced, the page shows both versions and you choose one.
- If the source text changed or the file was renamed, the page suggests the new place and waits for you to confirm.

## Develop

Run these in `clients/annotator`:

    pip install . pytest
    pytest tests
    npm ci
    npm run build
    npx playwright install chromium
    npm test

`npm run build` writes the page and the licence notices into `frameshift_annotator/static`. Commit both.

`tests/positions.mjs` drags selections over your own files and checks each one with a second Markdown parser. It creates annotations, so run it only on a copy of a library.
