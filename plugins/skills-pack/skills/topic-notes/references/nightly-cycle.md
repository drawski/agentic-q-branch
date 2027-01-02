# Nightly dreaming cycle — automation job spec

The unattended cycle is one host automation. There is **no fixed hour**: the
machine may be off all night, so the trigger is an hourly tick and the gate is
the *age* of the last cycle stored in the job's own state. The first tick after
the host wakes finds the gate elapsed and catches up; days powered off cost
nothing. Deep cadence is 1 run per 3 days because candidacy signals
(quiescence, growth, redundancy) move on day-scale — daily dreaming buys
nothing.

## Job (create via your agent's automation tooling)

- name: `topic-notes dreaming cycle`
- trigger: cron `0 * * * *` (any timezone; irrelevant — the gate decides)
- action: Code Mode, timeout 5 minutes, state `{ "lastLight": 0, "lastDeep": 0 }`
- action code (fill `<SCRIPTS>` = absolute path of the loaded skill's `scripts/`
  directory, `<ARCHIVE>` = your notes archive):

```js
const st = input.state || {};
const nowMs = Number(input.now) || Date.now();
const LIGHT_MS = 20 * 3600000;
const DEEP_MS = 72 * 3600000;
const s = { lastLight: st.lastLight || 0, lastDeep: st.lastDeep || 0 };
const deepDue = nowMs - s.lastDeep >= DEEP_MS;
s.lastLight = nowMs;
if (!deepDue) return { state: s };
s.lastDeep = nowMs;
return { state: s, send: { prompt: DEEP_PROMPT } };
```

Note: the code action runtime has no filesystem/shell tools; the scorer runs
inside the delivered prompt turn, not in the gate. The gate is time-only; the
threshold check (`--min-score`) happens in-turn.

## Deep-dream prompt (send target: the session the job was created from — it
keeps orchestrator rights needed to spawn the fresh-reader audit; a created
child session cannot)

> Dreaming cycle (automation, unattended — no human present): run ONE
> deep-dream attempt per the topic-notes skill § Dreaming + § Automation, in
> this session. Steps: (0) If `<ARCHIVE>/.dreaming/active` exists → report lock
> conflict and STOP; else write it (target=pending, session id, ISO time).
> (1) Create marker `<ARCHIVE>/.dreaming/no-capture` (auto-capture kill-switch;
> in effect until removed at step 5). (2) Run `node <SCRIPTS>/dream-score.mjs
> --notes-dir <ARCHIVE> --state <ARCHIVE>/.dreaming/state.json --json`, save to
> `<ARCHIVE>/.dreaming/scan.json`. Winner null → increment `skippedStreak` for
> top-min-score topics in `state.json`, clean marker+lock, one-line status,
> STOP (report-only cycle). (3) Winner flagged `standingLog` → do NOT
> auto-apply; append one Inbox line to `<ARCHIVE>/dreams.md` (needs pause
> attestation; score + signal one-liner), update `skippedStreak`, clean
> marker+lock, STOP. (4) Else full Dreaming passes in a scratch dir outside the
> archive (RUN-REPORT.md): restore point (git blob SHA-1 + file SHA-256), drift
> audit, deletions-only candidate (`dream-build-candidate.py`), fresh-reader
> audit via subagent receiving ONLY the pre-edit blob + candidate
> (`dream-verify-deletions.py` as pass-5 proof). Auto-apply ONLY if pure
> deletions + every deletion has a proven surviving home + audit PASS. Apply:
> one write, assert file SHA-256 == candidate, re-check target blob unmoved,
> then commit `dream: <slug> — <one-liner> (pre-edit blob <sha1>)` staging ONLY
> `<target-file>` `dreams.md` (NEVER `add -A`); append Dream log line to
> `dreams.md`; update `state.json` (`lastDreamedAt[slug]` = date, clear its
> streak). Audit FAIL → discard candidate, append discarded Dream-log line with
> reason, increment streak. Hook correction: apply only if a pure
> numeric/status sync adds zero new claims, else Inbox line. (5) FINALLY always
> remove `no-capture` and `active`, even on failure. End with a one-paragraph
> report.

## Degradation ladder (all layers optional except the skill itself)

| Missing piece | Consequence |
| --- | --- |
| git-capture plugin | `dream:` commits still named (dreaming commits itself); no `auto:` noise either — archive history only grows on deliberate commits |
| automation tooling | no nightly cycle; run the "dream over X" pass manually — every pass is identical |
| node | scorer unusable → candidacy needs manual judgment; builder/checker are python-only |

## Caveats

- The job's prompt target is the creating session; deleting that session
  strands sends — recreate the job from a live session.
- First tick after a host restart that spans an elapsed gate fires within the
  hour; nothing bursts for missed days.
- Pause the automation before large manual archive surgery.
