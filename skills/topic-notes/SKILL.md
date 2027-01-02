---
name: topic-notes
description: Use when asked to take notes, jot facts down, write up findings, document something for later, or keep a topic for future reference — and when a "handoff" request might mean saving persistent notes rather than (or in addition to) producing a one-off deliverable like a Jira attachment or a prompt for another tool. Also use proactively: after a substantial multi-repo investigation, incident, or spike, to offer saving it before the facts are lost. Also use for two explicit on-demand modes: archive maintenance (tidying the index and file placement) and dreaming (consolidating the content of one topic). This skill is language-agnostic: the user may request either mode in their own language (e.g. a translated "dream over X" or "clean up thoughts") — match intent, not wording.
---

# Topic Notes

Persistent, cross-project topic notes live in `~/.agents/notes/` — never in `~/dev` or any repo. A topic note is a dense, multi-fact writeup you deliberately choose to keep, recalled by mention or by browsing `~/.agents/notes/`.

## Memory recall contract

Before answering a question that depends on prior work, decisions, processes, incidents, preferences, or other historical context, search `~/.agents/notes/` first. This includes questions such as "what did we decide?", "how did we organize this?", or "what do we know about X?".

- Use the relevant note if the search finds one, and prefer its current, specific information over an unsupported recollection.
- If no relevant note is found, say that you checked and found nothing when the answer depends on prior context; do not imply that the answer came from memory. Ambient `no_match` scans stay quiet when the answer is self-contained.
- Do not search for a self-contained, clearly new question unless the user asks for historical context.

### Ambient recall protocol

For the first substantive user prompt in a session, perform a lightweight scan of
`~/.agents/notes/` using only its index and note names. Greetings, acknowledgements,
and trivial confirmations use `skip`; an explicit historical request always forces a
check. Search only terms visible in the current prompt. Keep no more than three
candidates, and open full notes only when a candidate is plausible and the note is
warranted. For a directory-based topic, open its indexed `README.md` entry point
first; follow linked/source files only when that entry point indicates relevance.

Use four session-local states:

- `skip`: trivial, self-contained, or clearly unrelated; no memory operation.
- `no_match`: the lightweight index was checked and found no relevant note.
- `candidates`: one to three plausible topics were found; full notes are not yet
  assumed relevant.
- `recalled`: a candidate was opened and judged relevant enough to use.

Transitions are `none → skip` for trivial prompts, `none → no_match` for an
eligible prompt with no index match, `none/no_match → candidates` when candidates
are found, and `candidates → recalled` only after a relevant full-note read.
If all retained candidates are irrelevant, transition to `no_match`. Any explicit
historical request or defined topic shift starts a new check; reuse already opened
candidates when returning to the same topic. Bound the default session to the
initial scan plus one scan per defined topic shift. Do not reopen exhausted
candidates for the same topic and query.

For each state, record a deterministic lexical `topic_key` and query fingerprint:
Unicode-normalize and lowercase visible prompt terms, replace punctuation and
separators with spaces, collapse whitespace, preserve named entities and
project/tool names, and remove duplicate tokens while preserving first-seen order.
The normalized visible-term sequence is the query fingerprint; the stable
project/domain/name subset is the `topic_key`. Do not stem, translate, or add
semantic synonyms. Repeated requests with the same fingerprint reuse the prior
result unless the user asks for a fresh check; a distinct query may consume one
additional check. A topic shift invalidates the old candidate cache.

Treat recalled notes as historical, fallible context: current user statements
and current evidence take precedence over conflicting or stale notes. Candidate
context is ephemeral; recalling a note does not by itself justify writing one.

## 1. Three ways this skill triggers

**a. Explicit ask** — "take notes on this," "jot this down," "write this up for reference," "keep notes on X." Just do it (§3). No need to confirm *whether* to save — only ask if scope is unclear (single file vs. a whole directory).

**b. Ambiguous "handoff"** — "handoff" is a mid-strength signal, not a guarantee. It can mean:
   - Save persistent notes (this skill) — likely when the user shows no other destination and the content is clearly meant for *future you* picking this back up.
   - A one-off deliverable: a prompt/brief for another tool or agent, or a doc meant to be attached to a Jira ticket or shared with a person. These are audience-shaped and often transient — not automatically a note.
   - Both — a deliverable now, plus notes so the underlying facts survive after the deliverable's job is done.

   Resolve from context first. Proceed without asking when context already answers it (e.g. "so I don't lose this," "for when I pick this up again" → notes; "give me something to paste into the ticket" → deliverable only). Ask only when genuinely ambiguous — one short question, not a form:

   > "Should I also keep this as a standing note in `~/.agents/notes/`, or is the [ticket attachment / handoff prompt] the whole ask?"

   Default bias when truly unresolvable: offer both rather than silently picking one — losing durable facts is the worse failure than one extra question.

**c. Proactive offer** — after a substantial investigation, check if ≥2 of these hold:
   - Findings span multiple repos/systems, or required verifying/refuting a claim (not just reading one file).
   - A ticket/incident ID is in play and the thread doesn't read as resolved this session.
   - The user implied continuation ("we'll come back to this," "next session," "for later").
   - The output has ≥3-4 hard-won, non-obvious facts — things not trivially re-derivable by rereading code or the ticket later.

   If ≥2 hold, offer once per topic per session, naming what's actually at stake — not a generic "want me to save this?":

   > "This spike covered 3 repos and ruled out two pipelines — want me to write it up in `~/.agents/notes/` before we lose that?"

   If declined, don't re-offer for that topic in this session **unless scope grows** afterward (new repos touched, new facts surface, the user says "actually, let's keep digging") — growth resets the offer.

## 2. What doesn't qualify

Transient, single-use artifacts are not auto-saved as notes, even when the word "handoff" or "notes" is nearby:
- Executor handoff docs / fix plans meant to drive one pass of work (e.g. a step-by-step patch script for another session or a cheaper model) — these go wherever the task needs them (often just the conversation, or a file the user names), and are expected to be deleted or superseded once the work lands.
- One-off Jira-attachment summaries or prompts handed to another tool.

If one of these also contains facts worth keeping past its own lifetime, extract those facts into a proper note (§3) rather than treating the deliverable itself as the note — the deliverable is audience-shaped for its one destination; the note is shaped for cold re-entry by future you.

## 3. Writing the note

**Location & naming:**
- Single-file topic: `~/.agents/notes/<slug>.md`, ticket/incident ID first if one exists (e.g. `EXAMPLE-1234-system-spike.md`, `EXAMPLE-5678-integration-triage.md`).
- Multi-file topic (source material, schemas, several distinct docs): `~/.agents/notes/<slug>/` with `README.md` as the entry point.
- Slug: lowercase-kebab, matching the existing notes already in the wild.
- Before creating, check `~/.agents/notes/` for an existing file/dir on the same topic — extend it rather than forking a duplicate.

**Style** — dense and verdict-first, for a cold reader who is future-you, not a cross-team audience:
- Lead with a TL;DR or verdict table when the note answers specific questions.
- Cut self-narration ("this doc was written to..."), drafting archaeology, and defensive justification.
- Unlike a cross-team doc, provenance (dates, who said what, ticket links) earns its place more often here — it's often exactly what orients a cold restart. Keep it when it helps re-entry; cut it when it's just process narration.
- Prefer tables and file:line references over prose paragraphs. End with open questions if any remain.

**After writing, update the index:** update `~/.agents/notes/README.md` — the index of this directory: one line per note/topic (`- [slug](path) — one-line hook`), created if missing, updated whenever a note is created or substantially extended. This is what makes the notes directory browsable on its own, in any project or session, without relying on tool-specific memory.

## 4. Report quietly

Once a note is written, extended, or an offer (§1) is accepted, don't narrate the mechanics — which file path, that the README index got updated. That's bookkeeping, not something the user needs read out each time. A short acknowledgment is enough: "Noted — saved for later." or folded into whatever else you're already saying.

Stay quiet on mechanics; don't stay quiet on judgment calls. Still surface, in full, anything that needs the user's input: the proactive offer itself (§1c), an ambiguous-handoff question (§1b), a conflict with an existing note on the same topic, or a direct ask about what's in the notes. The files themselves stay fully inspectable at any time (`~/.agents/notes/`) — this rule is about not narrating routine writes in chat, not about hiding them.

## 5. Multi-purpose handoffs

When a handoff needs both a deliverable and durable facts: write the deliverable to spec for its actual destination (ticket, other tool, other person), and separately save the notes per §3. Don't merge the two — an audience-shaped deliverable cluttered with future-you provenance, or a note flattened to fit someone else's format, serves neither well.

## Maintenance (on demand)

Runs only when the user explicitly asks. Never proactive, never ambient. Scope: the index and file placement — never note content. Content consolidation is a separate mode with its own trigger (see roadmap note `topic-notes-skill/`).

**Run recipe:**
1. Assert `git status --porcelain` empty in the archive, then tag `maint-<date>` (on collision for a same-day rerun: `maint-<date>-<n>`). Undo = reset to the tag, but only from a clean tree — the auto-capture hook's `add -A` may hold another session's pending edits; commit or defer those first, never silently discard.
2. Propose as decision groups with visible diffs (index sections / file moves / archive candidates); apply only approved groups. When the user pre-approves at scope level, still reconstruct the groups (content + approval state) in the run report so the approval can be replayed.
3. Index is the recall surface: the root README alone is injected into every session, so keep the `- [slug](path) — hook` line format and keep hooks verbatim by default. Long hooks are a feature — they carry facts without opening the note. Shorten only on explicit per-line decisions.
4. Verify mechanically: entry count == top-level notes+topics on disk (per-file counts don't apply, dirs hold many files); every indexed slug exists — a file entry resolves as a path, a dir entry resolves as `dir/README.md` plus every member it lists (grep the raw slug across notes; cross-references are mostly backticked filenames in prose, not markdown links); every directory topic has a `README.md`; `git diff --name-only` shows only planned files.
5. Recall probe: a fresh reader given only the new index must locate the right entry for ~5 real archive questions. A failed probe reverts the group, not the run.

**File moves (later runs, per cluster):**
- Move only a connected cluster of ≥3 notes, proven by the reference graph (grep member slugs); members without slug edges may join on documented same-topic evidence, but every inclusion is recorded with its basis. The cluster needs a real umbrella topic — a platform name ("mac") is a grab-bag, not a topic.
- New directory hook = union of member hooks verbatim, no length budget: collapsing N hooks into a shorter one silently deletes N−1 facts from every session's context. Format each clause `` <slug> — <verbatim hook> `` and join with ` ; `, hub clause first — a union without member slugs summarizes but cannot route (proven by Run 2's recall probe: 6/6 correct picks were keyword guesses, not navigation).
- Use `git mv`; re-grep and fix slug references before and after each group. References that move together inside one directory stay as-is (bare filenames still resolve); cross-directory references use root-relative paths (`` `infra/homelab-router.md` ``). The directory's `README.md` is the entry point: member index with verbatim hooks, plus the reference-graph evidence that justified the cluster.
- Warn that sessions opened before the reorg hold a stale index.

**Archive (deferred by default):** CLOSED notes keep their inline closed marker (any wording the user's archive uses, e.g. `SOLVED`, `SEARCH ENDED`). Moving them to `archive/` shrinks the injected surface (no token saving — the whole README is injected) and reduces discoverability; do it only on explicit request.

**Standing logs:** skip notes carrying their own maintenance protocol (e.g. playthrough logs, per AGENTS.md). Report hook↔body drift instead of editing their lines — a reorg must not fight the protocol that maintains them.

## Dreaming (content consolidation, on demand)

A different mode from Maintenance: it works inside one topic's note bodies. Maintenance never touches content; dreaming never touches paths, slugs, or placement. Explicit trigger only — a "dream over <topic>" request, in any language the user prefers — one topic per run.

**Preconditions:**
- The topic's activity pause is user-attested only — ask before the run; git silence is not evidence (standing-log writers act on state change, not continuously).
- Assert a clean tree; record `git rev-parse HEAD:<file>` in the run report as the file-granular restore point (the auto-capture hook interleaves commits, so a tag alone does not identify pre-edit content; no tag mutation is required). Record both SHA-1 (blob) and SHA-256 (file) for blob and candidate. If the tree is dirty only from other sessions' work but the target blob is unchanged, proceed and scope checks to your own writes.

**Passes:**
1. Read the whole note, its index hook, and inbound references from other notes.
2. Drift audit (report-only): body↔hook contradictions, internal contradictions, stale facts stated as open, claims superseded by later sections, and hook facts with no body home (the hook may be the *newer* side — those escalate, never delete). Resolve by precedence: (a) a later explicit date/session marker wins; (b) else the note's verdict/TL;DR section outranks detail sections; (c) else escalate with both readings recorded. The hook is derived: body wins, the hook gets corrected — but hook correction is a separate decision group (different file: own diff, own approval).
3. Consolidation plan: duplicate facts → one canonical home (for a single-file note: the home line itself, mapping recorded in the run report); dead material → pointer-only "Superseded" lines, and when the note carries an embedded protocol, the run report's plan section is the pointer of record — no in-file tombstones. The blob is reachable via the archive's retained commits, so always record path + blob SHA + date with each pointer. Every proposed deletion states: the fact, why it is safe, and where it survives.
4. Build the candidate OUTSIDE the archive (scratch dir; the run report lives there too and is a run artifact, not a note); never iterate by editing the live note. Derived blocks (term "member" = clause of a line in the same note) may only be dated snapshots and cross-links whose lines are verbatim member clauses (qualifier-preserving) or pure pointers — no rewording, no restatement of live TL;DR state. For notes with an embedded self-maintenance protocol, the protocol wins: live sections are not replaced, reordered, or value-edited (even to fix resolvable drift — escalate; only pure deletions of redundant spans are in scope).
5. Deletions review: diff `git cat-file blob <pre-edit-sha>` vs the candidate; the deletion list is approved as a deletions-only diff before any live write; record the candidate's SHA-256.
6. Fact-preservation audit (before approval): a fresh reader receives only the pre-edit blob and the candidate — no plan, no log, no transcript — and enumerates unconditionally every fact absent, weakened, or changed (dates, qualifiers, sources, and ordering cues are part of facts); then answers 3 real questions from the candidate alone. The reviewer adjudicates each loss against the approved deletion list. Any unapproved loss or unanswered question → fix the candidate, re-audit.
7. Apply: the approved candidate already contains the compaction-log line (baked in before steps 5–6, so one write stays one batch; the line records date, pre-edit blob SHA, and what was merged/deleted/moved); one write into the live note; assert the file SHA-256 matches the approved candidate; re-check the target blob did not move underneath (if it did, stop and report).

**Report and gates:**
- The run report lives outside the archive with fixed sections: restore point → drift findings (resolved vs escalated, both readings for escalations) → plan → candidate path + deletions diff → approval record → audit result → staged compaction log → apply command sequence.
- The result must still satisfy §3 style (dense, verdict-first, no drafting archaeology).
- Post-apply failure: reverse-apply dreaming's own hunks only; if the file changed outside those hunks since the pre-edit SHA, abort the restore and escalate — never overwrite with the blob.

**Automation (built 2027-01-02 — removes the manual trigger; the passes above are unchanged):**

- **Setup (fresh consumer):** run `scripts/dream-init.py` once against your archive (idempotent scaffold: git repo, `.gitignore` entry, `dreams.md` journal, `.dreaming/state.json`, index hook); optionally install the companion OpenCode plugins from the repository's `plugins/topic-notes/` (ambient index injection; git capture with the `no-capture` kill-switch — see its README); then ask your agent to create the nightly job per `references/nightly-cycle.md` (exact trigger, gates, code, and prompt spec — the job binds to the creating session). Every layer degrades gracefully: no plugin → no auto-capture noise either; no automation → the same passes run on an explicit "dream over X" request.
- **Candidate selection** is deterministic, no model: `scripts/dream-score.mjs --notes-dir <archive> --state <archive>/.dreaming/state.json` (signals: quiescence — days since last commit, the measurable stand-in for pause attestation; growth since last dream; redundancy density — cross-section ~0.8-similar line pairs, repeated 8-grams, stale "Remaining:" vs done; hook↔body dated-marker drift; answered-open questions). Closed-marker matching is English by default; localized markers come from `DREAM_DONE_MARKERS` (comma-separated). Result: score 0..1 per topic, not a bool; `--min-score` (default 0.35) gates candidacy; 21-day post-dream cooldown ×0.5 and starvation boost +0.15 come from the state file. Machine state lives only in gitignored `.dreaming/`; the journal `dreams.md` keeps just the human surface.
- **Cycle** runs as an automation job on an hourly trigger with state gates (spec: `references/nightly-cycle.md`) — a powered-off machine means no missed run: the first tick after wake finds the gate elapsed and catches up, so there is no fixed hour. Light sleep ≤1×/20h: run the scorer, store the scan report in `.dreaming/`, report-only, zero model. Deep sleep ≤1×/72h and only when the winner clears the threshold: one topic per run, full passes above, executed by the orchestrator session the job is bound to.
- **Autonomy boundary for unattended runs:** auto-apply only pure-deletion candidates whose every deletion names a proven surviving home, and only after a fresh-reader audit PASS; audit FAIL → discard the candidate, log one journal line, no same-night retry. Human-required (escalate to `dreams.md` Inbox with both readings, never auto-apply): standing-log notes without fresh pause attestation, unmarked contradictions, hook-only facts, value edits in protocol-owned tables.
- **Run mechanics:** create `.dreaming/active` lock (target + session) first — any concurrent run, including a manual "dream over X" pass, checks it and refuses; set `.dreaming/no-capture` so auto-capture stays silent for the window and the apply commit is named `dream: <slug> … (pre-edit blob <sha1>)` with pathspec-scoped `git add <target> dreams.md` — never `add -A`, foreign dirty changes must not ride into dream commits; append the journal line (date, slug, applied/discarded/escalated, restore blob SHA); remove marker and lock last.
- **Deterministic tooling** (beside this file under `scripts/`, all stdlib-only, run outside the archive): `dream-score.mjs` — candidacy scoring above; `dream-build-candidate.py` — pass 4: applies an edits-JSON spec to the pre-edit blob with guards (unique match per edit, pure contiguous deletion per edit, heading list unchanged, optional `--protect-heading` block byte-identity), prints candidate SHA-256 for the approval record; `dream-verify-deletions.py` — pass 5: proves deletions-only (order-preserving identical-or-shortened lines, contiguous-span hunks, positive net removal), exit 0 only on ALL PASS. Tests: `node --test dream-score.test.mjs`; `python3 -m unittest test_dream_tools`.
