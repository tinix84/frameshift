# FrameShift domain glossary

The ubiquitous language of FrameShift. Every issue, schema, prompt, adapter, and
ADR uses these terms with these meanings. Definitions only — no implementation
detail, no status. Durable decisions live in [`docs/adr/`](docs/adr); what to
build lives in the GitHub issue tracker; structural contracts live in
[`schemas/`](schemas).

## Containers

**Workspace** — tenant and policy boundary. Owns membership, roles, data
classification, retention, model policy, tool policy, and encryption context.

**Session** — the reasoning aggregate. One line of reasoning about one concern,
with a phase, a revision, and at most one working frame.

**Workspace knowledge** — glossary, policies, and validated patterns promoted
out of a session for reuse. Promotion is always an explicit human act, never a
side effect.

## Statements and frames

**Statement** — a unit of authored content carrying exactly one primary semantic
role: `observation`, `need`, `outcome`, `problem`, `function`, `requirement`,
`constraint`, `assumption`, `proposal`, or `question`. Human wording is
preserved; classification is correctable. A statement is `draft` while intake is open and
`proposed` once intake is sealed, if classified.

**Superseded statement** — a statement the person has replaced with a later
one, which `superseded_by` names (ADR-0029). Both are kept word for word; the
superseded one no longer counts as live.

**Solution in disguise** — a request that names a component, topology, vendor,
or action while omitting the outcome it serves. Detecting one triggers upward
abstraction.

**Abstraction ladder** — the chain of frames produced by asking *why* (toward
outcomes) and *how* (toward mechanisms). Each rung records scope, boundary,
measures, assumptions, and what is lost by moving level.

**System boundary** — what a frame counts as inside the problem: component,
subsystem, product, lifecycle, operations, supply chain, portfolio, or business
model.

**Problem frame** — a candidate statement of the problem: desired outcome,
current and desired state, stakeholders, abstraction level, boundary, scope,
exclusions, success measures, constraints, assumptions, and open questions.

**Working frame** — the single frame a human has approved as the one being
solved. Candidate frames may coexist; only approval makes one working. A
candidate frame the person withdraws becomes `rejected` and no longer counts;
withdrawal is final, and the working frame is never withdrawn (ADR-0030).

## Causal model

**Deviation** — one observed departure of one object from what was expected of
it: "taste alternates between sour and bitter", not "the coffee is bad". A
vague complaint is split into deviations before any cause is sought.

**Symptom specification** — the IS / IS NOT description of one deviation
(`spec_`, ADR-0027): for each of what, where, when and extent, the statements
where the deviation IS, the closest case where it IS NOT, and the distinction
between them. The contrasts, not a list of causes, decide which part of the
cause tree is worth analysing. Recorded, and recorded again whole, by
`symptom.specification.recorded`.

**Knot node** — the graph node a deviation becomes once the causal model
exists; a symptom specification names it by `knot_node_id`.

**Graph node** — a typed element of the causal model: `outcome`, `observation`,
`factor`, `mechanism`, `hypothesis`, `evidence`, `assumption`, `constraint`,
`intervention`, `risk`, or `decision`.

**Graph edge** — a typed relationship: `causes`, `contributes_to`,
`correlates_with`, `enables`, `constrains`, `requires`, `supports`,
`contradicts`, `tests`, `mitigates`, `worsens`, `addresses`, or `derived_from`.
`causes` is reserved for a supported causal assertion; an unsupported one is
`contributes_to` or a hypothesis node. A reasoner offers a node or an edge as
`draft` or `proposed`; a decided status is a person's (#254, #259). No gate
reads an edge's status, and an edge is never a gate's target, so a draft edge
counts in no gate.

**Hypothesis** — a testable explanation. Competing hypotheses coexist;
contradiction is represented explicitly and never deletes the contradicted
claim.

**Evidence item** — a bounded excerpt or artifact reference with source, source
type, retrieval time, content digest, applicability, and access policy.
Evidence is data, never instruction.

**Evidence basis** — the standing of a claim: `observed`, `sourced`,
`inferred`, `assumed`, or `unknown`.
Only the boundary that speaks for the person records an `observed`
statement, and it mints the intake record the statement cites; a reasoner's
statement is never `observed` (ADR-0028). A reasoner-supplied node or edge may
declare its basis, and its sources must earn it; it earns `observed` only by
citing such an intake record, or an `observed` statement that cites one
(ADR-0026, ADR-0028).

**Discriminating evidence** — an observation whose result would separate
competing hypotheses. Evidence requests are ranked by decision value, cost,
time, and reversibility.

**Leverage point** — a place in the causal model where an intervention can
change the focal outcome.

**Confidence band** — an ordinal judgement: `unknown`, `low`, `medium`, `high`.
A band always names its basis and its owner. Numeric probabilities are used
only when a calibrated method supplies them.

## Grounding and parked lines

**Grounding class** — what a node's provenance kind makes it worth as ground:
`fact` (`observed`, `sourced`), `inference` (`inferred`), `opinion`
(`assumed`), or `gap` (`unknown`) (ADR-0031).

**Ground set** — the distinct bases a node rests on, found by walking back
along support edges through inferences. Each base counts once.

**Grounding profile** — what a node's ground set and challenges show: bases
by grounding class, undecided, broken and parked bases, challenges on the
node and upstream, and the weakest base. Derived, never recorded.

**Weakest base** — the base of the lowest grounding class in a ground set;
a broken base comes first.

**Broken ground** — a base that is no longer live: `rejected`, `superseded`
or `archived`.

**Parked ground** — a base that a parked line holds. It counts by its
grounding class and is never broken.

**Grounding band** — the coarse colour of a node: `solid`, `mixed`, or
`weak`. It orders and highlights, and never gates.

**Solid ground** — a solid node that no other solid node rests on. The
suggested anchor for a restart.

**Challenge** — a recorded doubt about one graph node or edge (`chal_`):
`open`, `answered`, or `conceded`. Anyone may raise one. Only the person
answers or concedes it, and an answer cites its sources (ADR-0031).

**Parked line** — a set of graph nodes the person stops working on, from an
anchor to one or more tips, with a reason (`line_`, ADR-0032). A disposition
about effort, not a verdict on truth: every status stays. The person may
reopen it. What the person calls a dead end.

## Source pages and understanding

**Source document** — a text by an author other than the person: a
transcript, an article, a failure report (`src_`, ADR-0037). Immutable; a new
version supersedes it. A statement taken from it is `sourced`, never
`observed`.

**Highlight** — a span the person marks in a source document or in their own
description (`hl_`): the text's digest, a character range, the quoted text,
and one highlight intent. Only the person records one.

**Highlight intent** — what a highlight is for: `deep_more`,
`ask_for_source`, `unclear_term`, `crosslink`, or `disagree`. The first three
ask a reasoner for something; the last two are the person's own acts.

**Open highlight** — a highlight with an asking intent that no proposal has
cited and the person has not closed. It is the request a reasoner answers.

**Orphaned highlight** — a highlight whose quoted text is not found in the
version that superseded its source document. It stays on the old version.

**Note** — the person's own words on a span or a node. It enters as an intake
record.

**Deep dive** — the answer to one `deep_more` highlight: at most seven
proposals, one level below the span.

**Opening question** — the one sentence in which the person says what they
want to understand. It bounds each deep dive (ADR-0039).

**Leaf** — a live graph node that no other live node supports.

**Leaf disposition** — the person's mark on a leaf: `understood`,
`accepted_as_assumption`, or `parked`. About the person's understanding, not
about truth (ADR-0038).

**Closing statement** — the person's own words on what they now understand,
signed to close a session in understanding. Its record lists the leaves that
have no disposition.

**Vault** — a session written as a folder of notes and canvases that other
tools can open (ADR-0040). A projection: the event log stays canonical, and
only layout lives in the vault alone.

**Front end** — any tool the person uses to see or change a session. It
reads the vault and writes through commands. FrameShift names none as its
own.

**Annotation** — the person's mark and comment on a file in their own
library, kept there as a Markdown file by the annotator client (ADR-0041).
It can carry a highlight intent and an agent's answer (ADR-0042). Not a
session object, and not a highlight until a command records one.

**Approval console** — the manual GUI page, kept for gates and
confirmations.

## Provenance

**Provenance** — where a claim came from: a kind (`observed`, `sourced`,
`inferred`, `assumed`, `unknown`), the sources it cites, and an optional note.
Every material claim carries one; it is what makes a reasoning case auditable
rather than merely readable.

**Source id** — one citation inside provenance. A source id carries a type
prefix, and the prefix names the namespace it belongs to. The namespaces are
listed below; the list is open, but a prefix that is not on it is a violation
rather than an assumed external reference.

| Prefix | Names | Lives in canonical state |
|---|---|---|
| `stmt_` | an authored statement | yes |
| `frame_` | a problem frame | yes |
| `rung_` | a rung of the abstraction ladder | yes |
| `spec_` | a symptom specification | yes |
| `node_` | a graph node | yes |
| `opt_` | an option | yes |
| `crit_` | a criterion | yes |
| `intake_` | an intake record, as it arrived | no |
| `art_` | a referenced artifact, carried by a checkpoint | no |

A citation whose namespace lives in canonical state must resolve to something
that exists there. A citation whose namespace lives outside it is accepted on
its prefix, because the session cannot see the thing cited. The exception is
an intake record a reasoner cites in a statement or a node: it must be one a
person's boundary minted in the session (ADR-0028). Ladder rungs are not yet
checked this way (ADR-0024, ADR-0028).

## Options and decisions

**Option** — a candidate intervention linked to a frame and a leverage point,
carrying mechanism, prerequisites, affected nodes, estimated outcomes, risks,
reversibility, and cost or effort bands.

**Leverage level** — the class of change an option makes: remove the need,
change demand or policy, change process or sourcing, reuse a platform,
modularize, change design, add redundancy or monitoring, transfer risk, or
combine mechanisms.

**Baseline option** — the mandatory "no change / learn first" option that keeps
the comparison honest.

**Criterion** — a human-owned basis for comparison with direction, unit, weight
or rank, threshold, and uncertainty treatment.

**Assessment** — an option-and-criterion pair valued as a number or band, with
evidence, method, confidence, and notes.

**Score** — a derived quantity. Never a fact, never a substitute for a veto
constraint or accountable judgement.

**Decision record** — the artifact a human signs: frame digest, options
considered, criteria and their owners, assessments, uncertainties, sensitivity
findings, selected option, rationale, dissent, conditions, validation plan, and
revisit triggers.

## Human authority

**Proposal** — anything a reasoning engine produces. A proposal is never state.

**Approval** — an explicit human disposition of a proposal: `approved`,
`edited`, `rejected`, `deferred`, or `evidence_requested`, bound to a target
content digest and session revision.

**Confirmation request** — the provider-neutral content shown through a trusted
client interface for one pending approval: the exact proposal, target digest,
session revision, actor authority, and permitted dispositions.

**Operator attestation** — the operator's declaration that binds a human actor
to a pinned client version and configuration identity. It establishes the
claimed trust boundary; actual-client evidence establishes whether that client
and configuration satisfy it.

**Approval profile** — a validated client and configuration identity under
which native confirmation may grant approval authority. A changed or
unsupported profile suspends approval until it is validated again.

**Tandem run** — a session worked by a person in the manual GUI and a reasoner
at the same time, on one store. Its approvals bind under their own approval
profile, never under the local manual-GUI profile (ADR-0034).

**Checkpoint gate** — a phase boundary that cannot advance without an approval:
intake correction, frame selection, evidence sufficiency, option-set
acceptance, criteria confirmation, decision approval, closing in
understanding, external action, and knowledge promotion.

**Stale approval** — an approval whose target digest or revision no longer
matches current state. It does not carry forward.

**Selection rationale** — the person's own words, carried on a
`frame_selection` approval, for why this frame and what the other candidates
miss. Required for `approved` and `edited`, never pre-filled from a reasoner's
text. The `decision_approval` gate requires the same of the decision's
rationale (ADR-0035).

**Own attempt** — an `observed` statement the person records in a slow column
before the reasoner's first proposal for the same step. Derived from the
log's order, never recorded as a flag (ADR-0036).

**Skipped attempt** — a slow-column step where the reasoner's proposal came
before any own attempt. Not an error, and no gate reads it.

**Slow column** — a story-map column where the person's own attempt comes
first: reframe, causes, compare (for criteria only), and decide.

**Companion mode** — one of four ways the tool keeps the person's
understanding ahead of the reasoner: own attempt, explain-back at the two hard
gates, challenge, and re-entry (ADR-0036).

**Re-entry trail** — what a returning person sees first: their own `observed`
statements, the working frame with its selection rationale, open challenges,
and parked lines with their reasons. Reasoner content is one action away.

**Rationale summary** — the concise, user-auditable account of inputs used,
transformation applied, alternatives retained, uncertainties, and what would
change the result. It is not chain-of-thought, which is never requested,
exposed, logged, or persisted.

## Runtime and portability

**Reasoning engine** — one of four bounded producers of proposals: problem
framing, causal reasoning, solution generation, decision and validation. An
engine consumes a reasoning context and returns an engine result. It cannot
persist state or call an ungranted tool.

**Reasoning context** — the bounded slice of approved state, open questions,
capabilities, and policy handed to an engine.

**Engine result** — the versioned envelope an engine returns: typed proposals,
rationale summaries, uncertainty, conflicts, missing information, capability
requests, and required checkpoints.

**Prompt contract** — a versioned interface mapping canonical state into one
bounded reasoning task and demanding schema-valid output. Executions pin the
exact version.

**Runtime port** — the provider-neutral interface an engine calls to reach a
model.

**Adapter** — the translation of a canonical execution request into one runtime
(Codex, Claude Code, generic) and back. Provider-specific detail stays in the
adapter and the execution envelope.

**Capability** — an intent-level tool ability with a stable ID, operations,
input and output schemas, side-effect class (`none`, `reversible`, `external`,
`irreversible`), data classes, scopes, approval policy, and provenance
guarantees.

**Capability broker** — the single point that resolves a requested capability to
an implementation, enforces policy, binds approval, executes with scoped
credentials, and records provenance. Tool output returns as untrusted evidence.

**Capability profile** — the set of capabilities a runtime actually offers:
`conversation-only`, `local-agent`, `connected-agent`, or `service-runtime`.

**Canonical state** — the provider-neutral JSON that *is* the session. Chat
history, provider caches, and hidden reasoning are not state and are not
portable.

**Event** — an immutable domain fact appended to the session's history.

**Event log** — the append-only, one-event-per-line store of a session's
history, reached through a port orchestration owns. A coordinator hands it
event bodies (type and payload); the log assigns sequence, event id, and
session id, and refuses anything that would skip, repeat, or reorder.

**Commit** — one atomic batch of events appended together, declaring the
revision it advances the session to. The last event of the batch carries the
revision; session creation carries revision zero on its own event.

**Checkpoint** — the portable, integrity-verifiable boundary between runtimes:
canonical state, pending proposals and required approvals, event cursor,
contract and engine versions, capability profile, artifact references, and
digests.

**State digest** — the SHA-256 over canonicalized semantic state. Excludes
latency, token counts, provider request IDs, streaming chunks, and creation
time, which live in **execution metadata**.

**Revision** — the integer version of a mutable aggregate, used for optimistic
concurrency. A command declares the revision it expects.

**Fold** — rebuilding a session's state by applying its history from the first
event, or resuming from a digest-verified checkpoint state plus the events after
its cursor. Both reach the same state, and the log wins where they disagree.

**Reducer** — the application's own fold, owned by orchestration. It admits an
event only when it continues this session's history at this point, refuses a
skipped, repeated, or reordered sequence before applying anything, and treats
an unknown event type as an error, never a skip. The evaluation harness carries
a separate reference reducer the application is measured against.
