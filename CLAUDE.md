# Claude Code bootstrap

Read and follow `AGENTS.md` first. Then read `adapters/claude-code/bootstrap.md` and the issues referenced by the task.

Canonical state lives in versioned JSON artifacts, not the transcript. Never expose or persist private chain-of-thought. Record only concise, user-auditable rationale objects defined by the schemas.

## Agent skills

### Issue tracker

Issues, specs, and product requirements live as GitHub issues in `tinix84/frameshift`, worked through the `gh` CLI. See `docs/agents/issue-tracker.md`.

### Triage labels

The five canonical roles keep their default names — `needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, `wontfix` — and all five exist on the repository. See `docs/agents/triage-labels.md`.

### Domain docs

Single-context: `CONTEXT.md` and `docs/adr/` at the repository root. See `docs/agents/domain.md`.

## Decision log

Every ADR is paired with the issue that makes it verifiable; ADR-0008 is a wayfinder map because its decision is not yet takeable.

| ADR | Date | Decision | Made verifiable by |
|---|---|---|---|
| [0001](docs/adr/0001-provider-neutral-domain-model.md) | 2026-08-18 | Canonical provider-neutral domain model | [#26](https://github.com/tinix84/frameshift/issues/26) |
| [0002](docs/adr/0002-state-machine-human-gates.md) | 2026-08-18 | Explicit state machine and human gates | [#27](https://github.com/tinix84/frameshift/issues/27) |
| [0003](docs/adr/0003-typed-graph-mermaid-view.md) | 2026-08-18 | Typed property graph with Mermaid views | [#28](https://github.com/tinix84/frameshift/issues/28) |
| [0004](docs/adr/0004-events-and-checkpoints.md) | 2026-08-18 | Event history plus deterministic checkpoints | [#29](https://github.com/tinix84/frameshift/issues/29) |
| [0005](docs/adr/0005-capability-broker.md) | 2026-08-18 | Capability broker for tools | [#30](https://github.com/tinix84/frameshift/issues/30) |
| [0006](docs/adr/0006-schema-constrained-results.md) | 2026-08-18 | Schema-constrained engine results | [#31](https://github.com/tinix84/frameshift/issues/31) |
| [0007](docs/adr/0007-no-chain-of-thought-persistence.md) | 2026-08-18 | Never persist private chain-of-thought | [#32](https://github.com/tinix84/frameshift/issues/32) |
| [0008](docs/adr/0008-modular-monolith-first.md) | 2026-08-18 | Start as a modular monolith | map [#33](https://github.com/tinix84/frameshift/issues/33) |
| [0009](docs/adr/0009-mcp-server-runtime-boundary.md) | 2026-08-19 | MCP server as the runtime boundary; supersedes ADR-0001, ADR-0005, ADR-0006 in part | [#67](https://github.com/tinix84/frameshift/issues/67) |
| [0010](docs/adr/0010-four-reasoning-engines.md) | 2026-08-19 | Four reasoning engines, framing first | [#68](https://github.com/tinix84/frameshift/issues/68) |
| [0011](docs/adr/0011-solution-neutral-problem-framing.md) | 2026-08-19 | Problem framing is solution-neutral | [#69](https://github.com/tinix84/frameshift/issues/69) |
| [0012](docs/adr/0012-typed-provenance-namespaces.md) | 2026-08-31 | Provenance cites a typed, open namespace | [#115](https://github.com/tinix84/frameshift/issues/115) |
| [0013](docs/adr/0013-append-only-event-log.md) | 2026-08-31 | The first slice's event log is append-only JSON lines | [#37](https://github.com/tinix84/frameshift/issues/37) |
| [0014](docs/adr/0014-trusted-client-human-confirmation.md) | 2026-09-06 | Native client confirmation under an operator-attested configuration | [Bind approvals to a trusted human confirmation](https://github.com/tinix84/frameshift/issues/169) |
| [0015](docs/adr/0015-module-dependency-boundaries.md) | 2026-09-06 | Enforced module boundaries, orchestration-owned persistence port, and atomic revision-bound commits | [Expose revision-bound domain commands through the MCP boundary](https://github.com/tinix84/frameshift/issues/172) |
| [0016](docs/adr/0016-independent-frame-axes.md) | 2026-09-09 | Separate ranked abstraction from unranked boundary; preserve legacy checkpoints through explicit conversion | [#86](https://github.com/tinix84/frameshift/issues/86) |
| [0017](docs/adr/0017-published-prompt-identities.md) | 2026-09-09 | Published prompt identities and aggregate reasoning-input bounds | [#168](https://github.com/tinix84/frameshift/issues/168) |
| [0018](docs/adr/0018-frame-migration-decision-scope.md) | 2026-09-09 | Correct migration-disposition attribution; history choice remains pending | [#86](https://github.com/tinix84/frameshift/issues/86) |
| [0019](docs/adr/0019-linked-session-frame-migration.md) | 2026-09-09 | Convert frame axes into a new linked session while preserving the source checkpoint | [#86](https://github.com/tinix84/frameshift/issues/86) |
| [0020](docs/adr/0020-reset-frame-authority-on-migration.md) | 2026-09-09 | Reset converted frames to proposals and carry no approval authority into the linked session | [#86](https://github.com/tinix84/frameshift/issues/86) |
| [0021](docs/adr/0021-intake-corrections-reclassify.md) | 2026-09-20 | Intake corrections reclassify and never rewrite a statement; detection derives from state; one framing engine, two slices of admission | [#6](https://github.com/tinix84/frameshift/issues/6) |
| [0022](docs/adr/0022-manual-gui-boundary.md) | 2026-10-06 | A local manual GUI as a second inbound boundary; approvals under an operator attestation that no agent runs as them; every approval names its profile; supersedes ADR-0014 in part | [#89](https://github.com/tinix84/frameshift/issues/89) |
| [0023](docs/adr/0023-hosted-manual-gui.md) | 2026-10-06 | Serve the manual GUI to one operator over TLS behind a deployment password; a distinct approval profile | [#89](https://github.com/tinix84/frameshift/issues/89) |
| [0024](docs/adr/0024-ladder-as-session-object.md) | 2026-10-06 | The abstraction ladder is a session object grown by `ladder.rung.recorded`; held engine proposals are adopted by a human, never committed stale; frame selection needs two to five distinct candidates | [#7](https://github.com/tinix84/frameshift/issues/7) |
| [0025](docs/adr/0025-migration-resets-every-decided-status.md) | 2026-10-10 | Migration resets every decided status (statements, graph items, options, the session) to proposed or active, as ADR-0020 does for frames; extends ADR-0020 | [#262](https://github.com/tinix84/frameshift/issues/262) |
| [0026](docs/adr/0026-provenance-kind-is-declared-and-earned.md) | 2026-10-10 | A reasoner declares a provenance kind and its sources must earn it (observed cites the person, sourced an artifact, inferred any source); kind never promotes status | [#257](https://github.com/tinix84/frameshift/issues/257) |
| [0027](docs/adr/0027-symptom-specification-as-session-object.md) | 2026-10-10 | The IS / IS NOT symptom specification is a session object (`spec_`), recorded and re-recorded by `symptom.specification.recorded`; views and corpus stay extensions | [#260](https://github.com/tinix84/frameshift/issues/260) |
| [0028](docs/adr/0028-person-words-enter-through-an-intake-record.md) | 2026-10-10 | A person's words enter through an intake record minted at their boundary; only that path records `observed` statements; a reasoner's statements are never observed | [#256](https://github.com/tinix84/frameshift/issues/256) |
| [0029](docs/adr/0029-sealing-intake-and-superseding-a-statement.md) | 2026-10-14 | Sealing intake proposes every live, classified draft statement; the person supersedes a statement by naming its replacement (`superseded_by`), a command no reasoner-facing boundary exposes; extends ADR-0021 and ADR-0025 | [#255](https://github.com/tinix84/frameshift/issues/255) |
| [0030](docs/adr/0030-the-person-withdraws-a-candidate-frame.md) | 2026-10-14 | The person withdraws a candidate frame (`frame.status.changed` to `rejected`, digest re-recorded); never the working frame; final, so a withdrawn frame cannot be activated again; no reasoner-facing boundary exposes it; extends ADR-0024 and ADR-0029 | [#246](https://github.com/tinix84/frameshift/issues/246) |
| [0031](docs/adr/0031-grounding-is-derived-and-challenges-are-objects.md) | 2026-11-04 | A node's grounding (ground set, profile, band, solid ground) is derived from what it rests on along support edges; it orders and informs, never gates; a challenge on a node or edge is a session object any boundary may raise and only the person answers or concedes | [#90](https://github.com/tinix84/frameshift/issues/90) |
| [0032](docs/adr/0032-a-dead-end-is-a-parked-line.md) | 2026-11-04 | A dead end is a parked line (`line.parked`, `line.reopened`) with a reason; parking keeps every status; the person restarts from a node in the same session; time forks not decided; ADR-0030 unchanged | [#92](https://github.com/tinix84/frameshift/issues/92) |
| [0033](docs/adr/0033-migration-reopens-challenges-and-keeps-parked-lines.md) | 2026-11-04 | Migration reopens every answered or conceded challenge and drops its answer or concession; parked and reopened lines cross unchanged; extends ADR-0025 | [#284](https://github.com/tinix84/frameshift/issues/284) |
| [0034](docs/adr/0034-tandem-run-approval-profile.md) | 2026-11-05 | A tandem run (GUI plus a reasoner on one store) approves under its own `--tandem` profile and attestation; tandem approvals advance gates but are never trusted-confirmation evidence; a running reasoner server marks its store, and a local-profile GUI refuses approval while the marker is present; extends ADR-0022 | [#291](https://github.com/tinix84/frameshift/issues/291) |
| [0035](docs/adr/0035-the-person-authors-the-deciding-words.md) | 2026-11-07 | `frame_selection` and `decision_approval` approvals (`approved`, `edited`) require the person's own rationale, never pre-filled from a reasoner's text; only the person stops or resumes exploration; extends ADR-0002 and ADR-0028 | [#293](https://github.com/tinix84/frameshift/issues/293) |
| [0036](docs/adr/0036-the-person-attempts-before-the-reasoner-proposes.md) | 2026-11-07 | In four slow columns the person's own attempt comes first; the order is derived from the log, with no new event; the own-attempt rate never gates; the GUI collapses early proposals and opens a session on the person's re-entry trail; four companion modes | [#294](https://github.com/tinix84/frameshift/issues/294) |
| [0037](docs/adr/0037-source-documents-and-highlights-are-session-objects.md) | 2026-11-11 | Source documents (`src_`) and highlights (`hl_`) are session objects; a source statement is `sourced`, never `observed`; a highlight carries one of five intents and is the request to a reasoner; one deep dive goes one level | [#296](https://github.com/tinix84/frameshift/issues/296) |
| [0038](docs/adr/0038-a-session-may-end-in-understanding.md) | 2026-11-11 | A session may end in understanding: the person disposes each leaf and signs a closing statement that lists the open ones; closing is a gate with the person's own words; open leaves never block it | [#297](https://github.com/tinix84/frameshift/issues/297) |
| [0039](docs/adr/0039-deep-dives-come-before-a-working-frame.md) | 2026-11-11 | A session opens on the person's question; highlights and deep dives come before a working frame, which only the decision path requires; supersedes ADR-0010 in part | [#298](https://github.com/tinix84/frameshift/issues/298) |
| [0040](docs/adr/0040-back-end-with-replaceable-front-ends-and-a-vault.md) | 2026-11-11 | FrameShift is a back end with replaceable front ends; a front end reads the vault and writes through commands; the vault is Markdown and JSON Canvas under git, a projection of the log; outside edits come back through the person; first clients are a command line and a minimal highlight plugin; the current page stays as the approval console | [#299](https://github.com/tinix84/frameshift/issues/299) |
| [0041](docs/adr/0041-the-annotator-is-a-client-beside-the-package.md) | 2026-12-24 | Proposed: the annotator is a client in `clients/annotator`, outside the `frameshift` package, with its page inside Open Artifacts; an annotation is a Markdown file in the person's library, not a session highlight, and enters a session only through a command | [#296](https://github.com/tinix84/frameshift/issues/296) for the session side |
| [0042](docs/adr/0042-the-annotator-is-the-first-place-to-highlight.md) | 2027-01-01 | The annotator replaces the Obsidian plugin as the first place to highlight; an annotation can carry an intent and ask an agent; Obsidian files with properties stay the vault; supersedes ADR-0040 and ADR-0041 in part | [#299](https://github.com/tinix84/frameshift/issues/299) |
