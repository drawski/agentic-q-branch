# Ambient recall protocol (model side)

Applies when the host does not inject the notes index automatically (e.g. no
companion OpenCode plugin). The index-injection plugin only attaches the root
`README.md`; this file is the behavioral contract for scanning it.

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
