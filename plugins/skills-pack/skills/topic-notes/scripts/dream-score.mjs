#!/usr/bin/env node
/**
 * dream-score.mjs — deterministic candidate scorer for the topic-notes
 * "dreaming" automation.
 *
 * Picks which note in the archive is the best candidate for a content
 * consolidation (dreaming) run. No LLM, no network: every signal is computed
 * from the working tree, the git history and an optional state file.
 *
 * Usage:
 *   node dream-score.mjs --notes-dir <dir> [--state <file.json>] [--now <ISO8601>]
 *                         [--min-score <f>] [--json]
 *
 * Exit codes: 0 always (except usage/git errors -> 2, message on stderr).
 */

import { execFileSync } from "node:child_process";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, sep } from "node:path";
import process from "node:process";

const DAY_SECONDS = 86400;
const DAY_MS = DAY_SECONDS * 1000;

/* ------------------------------------------------------------------ *
 * CLI parsing
 * ------------------------------------------------------------------ */

function usage(message) {
  process.stderr.write(`dream-score: ${message}\n`);
  process.stderr.write(
    "usage: dream-score.mjs --notes-dir <dir> [--state <file.json>] " +
      "[--now <ISO8601>] [--min-score <f>] [--json]\n",
  );
  process.exitCode = 2;
  return null;
}

function parseArgs(argv) {
  const opts = {
    notesDir: null,
    state: null,
    now: null,
    minScore: 0.35,
    json: false,
  };

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    const next = () => {
      const v = argv[++i];
      if (v === undefined) throw new Error(`missing value for ${arg}`);
      return v;
    };

    switch (arg) {
      case "--notes-dir":
        opts.notesDir = next();
        break;
      case "--state":
        opts.state = next();
        break;
      case "--now": {
        const raw = next();
        const parsed = Date.parse(raw);
        if (Number.isNaN(parsed)) throw new Error(`invalid --now timestamp: ${raw}`);
        opts.now = new Date(parsed);
        break;
      }
      case "--min-score": {
        const raw = next();
        const parsed = Number.parseFloat(raw);
        if (Number.isNaN(parsed)) throw new Error(`invalid --min-score value: ${raw}`);
        opts.minScore = parsed;
        break;
      }
      case "--json":
        opts.json = true;
        break;
      case "-h":
      case "--help":
        process.stdout.write(
          "usage: dream-score.mjs --notes-dir <dir> [--state <file.json>] " +
            "[--now <ISO8601>] [--min-score <f>] [--json]\n",
        );
        process.exit(0);
        break;
      default:
        throw new Error(`unknown argument: ${arg}`);
    }
  }

  if (!opts.notesDir) throw new Error("--notes-dir is required");
  if (!opts.now) opts.now = new Date();
  return opts;
}

/* ------------------------------------------------------------------ *
 * Git helpers
 * ------------------------------------------------------------------ */

function makeGit(repoDir) {
  const run = (args) => {
    try {
      return execFileSync("git", args, {
        cwd: repoDir,
        encoding: "utf8",
        stdio: ["ignore", "pipe", "pipe"],
        maxBuffer: 64 * 1024 * 1024,
      });
    } catch {
      return null;
    }
  };

  return {
    /** Epoch seconds of the last commit touching `relPath`, or null. */
    lastCommitTs(relPath) {
      const out = run(["log", "-1", "--format=%ct", "--", relPath]);
      if (out === null) return null;
      const trimmed = out.trim();
      if (!trimmed) return null;
      const ts = Number.parseInt(trimmed, 10);
      return Number.isFinite(ts) ? ts : null;
    },

    /**
     * All commits touching `relPath`, newest first:
     * [{ ts, subject, sha }].
     */
    commits(relPath) {
      const out = run(["log", "--format=%ct%x00%H%x00%s", "--", relPath]);
      if (out === null) return [];
      return out
        .split("\n")
        .map((line) => line.trim())
        .filter((line) => line.length > 0)
        .map((line) => {
          const parts = line.split("\u0000");
          const ts = Number.parseInt(parts[0], 10);
          return { ts, sha: parts[1], subject: parts[2] ?? "" };
        })
        .filter((c) => Number.isFinite(c.ts));
    },

    /**
     * Line count of `relPath` at a given commit, or null when the file did
     * not exist there.
     */
    lineCountAt(relPath, rev) {
      const out = run(["show", `${rev}:${relPath}`]);
      if (out === null) return null;
      const normalized = out.replace(/\n$/, "");
      if (normalized === "") return 0;
      return normalized.split("\n").length;
    },

    isRepo() {
      const out = run(["rev-parse", "--is-inside-work-tree"]);
      return out !== null && out.trim() === "true";
    },
  };
}

/* ------------------------------------------------------------------ *
 * Discovery
 * ------------------------------------------------------------------ */

const EXCLUDED_ROOT_FILES = new Set(["README.md", "dreams.md"]);
const IGNORED_DIRS = new Set([".git", "node_modules"]);

/** True when any path segment starts with a dot. */
function isHiddenPath(relPath) {
  return relPath
    .split(sep)
    .some((part) => part.startsWith(".") && part.length > 1);
}

/**
 * Topics:
 *  - every root-level *.md except README.md and dreams.md  -> file topic
 *  - each root-level subdirectory                          -> directory topic
 *      (members = its *.md files, recursively? no: direct *.md members)
 */
function discoverTopics(notesDir) {
  const entries = readdirSync(notesDir, { withFileTypes: true });
  const topics = [];

  for (const entry of entries) {
    const name = entry.name;
    if (name.startsWith(".")) continue;

    if (entry.isDirectory()) {
      if (IGNORED_DIRS.has(name)) continue;
      const dirAbs = join(notesDir, name);
      const members = readdirSync(dirAbs, { withFileTypes: true })
        .filter(
          (m) =>
            m.isFile() &&
            m.name.endsWith(".md") &&
            !m.name.startsWith("."),
        )
        .map((m) => ({
          slug: `${name}/${m.name}`,
          path: join(dirAbs, m.name),
          relPath: `${name}/${m.name}`,
        }))
        .sort((a, b) => (a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0));

      if (members.length === 0) continue;
      topics.push({ kind: "dir", slug: name, path: dirAbs, relPath: name, members });
      continue;
    }

    if (!entry.isFile()) continue;
    if (!name.endsWith(".md")) continue;
    if (EXCLUDED_ROOT_FILES.has(name)) continue;
    if (isHiddenPath(name)) continue;

    topics.push({
      kind: "file",
      slug: name.replace(/\.md$/, ""),
      path: join(notesDir, name),
      relPath: name,
      members: [],
    });
  }

  topics.sort((a, b) => (a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0));
  return topics;
}

/* ------------------------------------------------------------------ *
 * Text helpers
 * ------------------------------------------------------------------ */

const STOPWORDS = new Set([
  "the", "and", "for", "that", "this", "with", "from", "have", "has", "was", "were",
  "are", "but", "not", "you", "your", "all", "can", "will", "would", "there",
  "their", "they", "them", "then", "than", "into", "out", "off", "over", "under",
  "when", "what", "which", "who", "how", "why", "was", "were", "been", "being",
  "also", "just", "like", "some", "such", "very", "only", "more", "most", "much",
  "any", "each", "both", "few", "nor", "own", "same", "too", "very", "via",
]);

/** Lowercased word tokens. */
function words(text) {
  return text.toLowerCase().match(/[a-z0-9\u00c0-\u024f]+/g) ?? [];
}

/** Significant words (>3 chars, stopwords removed). */
function significantWords(text) {
  return words(text).filter((w) => w.length > 3 && !STOPWORDS.has(w));
}

function tokenSet(text) {
  return new Set(words(text));
}

/** Dice similarity of two token sets. */
function diceSimilarity(a, b) {
  if (a.size === 0 || b.size === 0) return 0;
  let shared = 0;
  for (const t of a) if (b.has(t)) shared++;
  return (2 * shared) / (a.size + b.size);
}

/**
 * Split a body into `##`-sections: [{ heading, lines }].
 * `lines` holds { text, index } pairs so callers can locate a line's
 * position in the original body without relying on text identity.
 */
function splitSections(lines) {
  const sections = [];
  let current = { heading: null, lines: [] };
  lines.forEach((text, index) => {
    if (/^##\s+/.test(text)) {
      sections.push(current);
      current = { heading: text, lines: [] };
    } else {
      current.lines.push({ text, index });
    }
  });
  sections.push(current);
  return sections;
}

const OPEN_SECTION_RE = /open questions|remaining|next steps|parked/i;
/* Closed markers: English defaults; archives in other languages add their
 * own markers via DREAM_DONE_MARKERS (comma-separated, e.g. a localized
 * "CLOSED"/"DONE"). Case-sensitive, matched as written; regex metacharacters
 * in configured markers are escaped. */
const EXTRA_DONE_MARKERS = (process.env.DREAM_DONE_MARKERS || "")
  .split(",")
  .map((marker) => marker.trim())
  .filter(Boolean)
  .map((marker) => marker.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
const DONE_RE = new RegExp(
  ["DONE", "RESOLVED", "SOLVED", "COMPLETE", ...EXTRA_DONE_MARKERS].join("|")
);
const STALE_RE = /Remaining:|next =|IN PROGRESS|PENDING/;
const STALE_TARGET_RE = new RegExp(
  ["DONE", "COMPLETE", "DEFEATED", "SOLVED", ...EXTRA_DONE_MARKERS].join("|")
);

/* ------------------------------------------------------------------ *
 * Signals
 * ------------------------------------------------------------------ */

/** Signal 1 — quiescence. */
function computeQuiescence(git, relPath, nowMs) {
  const ts = git.lastCommitTs(relPath);
  if (ts === null) {
    return { q: 0, daysSinceCommit: null, untracked: true };
  }
  const days = Math.max(0, (nowMs / 1000 - ts) / DAY_SECONDS);
  return {
    q: Math.min(days / 14, 1),
    daysSinceCommit: Math.round(days * 100) / 100,
    untracked: false,
  };
}

/**
 * Signal 2 — growth since the last dream.
 *
 * Baseline resolution order:
 *  1. last commit touching the file whose message matches `^dream: <slug>`
 *  2. else, state file `lastDreamedAt[slug]` -> nearest commit at/before date
 *  3. else the file's first commit
 */
function resolveBaseline(git, relPath, slug, state) {
  const commits = git.commits(relPath);
  if (commits.length === 0) return { source: "none", commit: null };

  // commits are newest first; the oldest is the file's first commit.
  const first = commits[commits.length - 1];

  // 1. dream commit (most recent commit touching the file whose subject
  //    matches `^dream: <slug>`)
  for (const c of commits) {
    if (isDreamSubject(c.subject, slug)) {
      return { source: "dream", commit: c };
    }
  }

  // 2. state file lastDreamedAt -> nearest commit touching the file at/before
  const lastDreamedAt = state?.lastDreamedAt?.[slug];
  if (lastDreamedAt) {
    const parsed = Date.parse(lastDreamedAt);
    if (!Number.isNaN(parsed)) {
      const cut = Math.floor(parsed / 1000);
      for (const c of commits) {
        if (c.ts <= cut) return { source: "state", commit: c };
      }
      // No commit at/before the date: fall through to the first commit.
      return { source: "first", commit: first };
    }
  }

  // 3. first commit
  return { source: "first", commit: first };
}

/**
 * Does a commit subject announce a dream of this note?
 *
 * The canonical form is `dream: <slug>`. Real archives also use short
 * aliases (e.g. `dream: expedition` for `mars-colony-expedition-log.md`),
 * so a subject matches when the token after `dream:` equals the topic slug,
 * the file's basename, or a distinctive segment of the slug.
 *
 * An alias segment only counts when it is not a generic word that could
 * plausibly belong to another note in the same archive; segments shorter than
 * 4 characters are ignored entirely.
 */
const GENERIC_ALIAS_SEGMENTS = new Set([
  "note", "notes", "log", "logs", "readme", "index", "plan", "plans", "todo",
  "case", "task", "report", "draft", "issue", "bugs", "misc", "test",
]);

function isDreamSubject(subject, slug) {
  const m = /^dream:\s*(\S+)/.exec(subject);
  if (!m) return false;
  const token = m[1].replace(/[.,;:]+$/, "");

  const candidates = new Set([slug]);
  // basename of the slug ("dir/member.md" -> "member.md" -> "member")
  const base = slug.split("/").pop() ?? slug;
  candidates.add(base);
  candidates.add(base.replace(/\.md$/, ""));

  if (candidates.has(token)) return true;

  // Distinctive slug segment: the slug is hyphenated, so a single segment
  // that is not a generic word counts as an alias for this note.
  const segments = slug
    .split("-")
    .filter((s) => s.length >= 4 && !GENERIC_ALIAS_SEGMENTS.has(s));
  return segments.includes(token);
}

/**
 * Signal 2 — growth. Returns { g, linesAdded }.
 *
 * The baseline is the content of the file at the last dream (or the state
 * date's nearest commit, or the first commit). "Lines added" is the current
 * line count minus the baseline line count.
 */
function computeGrowth(git, relPath, slug, state, currentLines) {
  const baseline = resolveBaseline(git, relPath, slug, state);

  // The baseline content is the file as of the baseline commit. For a dream
  // commit that commit IS the compaction edit, so growth counts only lines
  // added after it.
  let baselineLines = 0;
  if (baseline.commit) {
    const count = git.lineCountAt(relPath, baseline.commit.sha);
    baselineLines = count === null ? 0 : count;
  }

  const linesAdded = currentLines - baselineLines;
  const g = Math.min(Math.max(0, linesAdded) / 40, 1);
  return { g, linesAdded };
}

/* --- redundancy --- */

/**
 * Signal 3 — redundancy, count-based then min(count/5, 1).
 *   a. cross-section near-duplicate line pairs (Dice >= 0.80)
 *   b. repeated 8-grams (contribution capped at 3)
 *   c. stale-forward markers (1 per occurrence)
 */
function computeRedundancy(lines) {
  const sections = splitSections(lines);
  let count = 0;

  // (a) cross-section line pairs
  const candidates = [];
  sections.forEach((section, sectionIndex) => {
    for (const { text, index } of section.lines) {
      const stripped = text.trim();
      if (stripped.length < 30) continue;
      candidates.push({
        sectionIndex,
        lineIndex: index,
        text: stripped,
        tokens: tokenSet(stripped),
      });
    }
  });

  for (let i = 0; i < candidates.length; i++) {
    for (let j = i + 1; j < candidates.length; j++) {
      if (candidates[i].sectionIndex === candidates[j].sectionIndex) continue;
      const sim = diceSimilarity(candidates[i].tokens, candidates[j].tokens);
      if (sim >= 0.8) {
        count++;
      }
    }
  }

  // (b) repeated 8-grams
  const gramCounts = new Map();
  for (const line of lines) {
    const toks = words(line);
    if (toks.length < 8) continue;
    for (let i = 0; i + 8 <= toks.length; i++) {
      const gram = toks.slice(i, i + 8).join(" ");
      gramCounts.set(gram, (gramCounts.get(gram) ?? 0) + 1);
    }
  }
  let gramContribution = 0;
  for (const [, n] of gramCounts) {
    if (n >= 2) gramContribution += n - 1;
  }
  gramContribution = Math.min(gramContribution, 3);
  count += gramContribution;

  // (c) stale-forward markers
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (!STALE_RE.test(line)) continue;
    const lineSig = new Set(significantWords(line));
    if (lineSig.size === 0) continue;
    for (let j = i + 1; j < lines.length; j++) {
      const later = lines[j];
      if (!STALE_TARGET_RE.test(later)) continue;
      const laterSig = new Set(significantWords(later));
      let shared = 0;
      for (const w of lineSig) if (laterSig.has(w)) shared++;
      if (shared >= 2) {
        count++;
        break;
      }
    }
  }

  return { r: Math.min(count / 5, 1) };
}

/* --- hook drift --- */

const NUM_CLAIM_PATTERNS = [/\d+\/\d+/g, /\bL\d+\b/g, /\d+ ?BP/g];

function extractNumericClaims(text) {
  const claims = new Set();
  for (const re of NUM_CLAIM_PATTERNS) {
    re.lastIndex = 0;
    let m;
    while ((m = re.exec(text)) !== null) {
      claims.add(m[0].replace(/\s+/g, " ").trim());
    }
  }
  return claims;
}

const MONTHS = "Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec";
const DATED_MARKER_RE = new RegExp(`\\b(${MONTHS})\\.? \\d{1,2}\\b`);
const SESSION_MARKER_RE = /\(.*session\)/;

/**
 * Signal 4 — hook drift (binary).
 *
 * d = 1 when the hook states a numeric claim the body does not contain AND
 * the body carries a dated/session marker that the hook does not contain.
 */
function computeHookDrift(hookLine, body) {
  if (hookLine === null) return { d: 0, hookFound: false };

  const hookClaims = extractNumericClaims(hookLine);
  const bodyClaims = extractNumericClaims(body);

  const missing = [...hookClaims].filter((c) => !bodyClaims.has(c));

  // A dated marker present in the body but absent from the hook.
  const bodyDates = [...body.matchAll(new RegExp(DATED_MARKER_RE, "g"))].map((m) => m[0]);
  const hookDates = new Set(
    [...hookLine.matchAll(new RegExp(DATED_MARKER_RE, "g"))].map((m) => m[0]),
  );
  const datedInBodyNotHook = bodyDates.some((d) => !hookDates.has(d));

  const bodySessions = [...body.matchAll(new RegExp(SESSION_MARKER_RE, "g"))].map((m) => m[0]);
  const hookSessions = new Set(
    [...hookLine.matchAll(new RegExp(SESSION_MARKER_RE, "g"))].map((m) => m[0]),
  );
  const sessionInBodyNotHook = bodySessions.some((s) => !hookSessions.has(s));

  const d = missing.length > 0 && (datedInBodyNotHook || sessionInBodyNotHook) ? 1 : 0;
  return { d, hookFound: true };
}

/**
 * Signal 5 — answered-open.
 * Lines under an open/remaining/next-steps/parked heading whose >=3-gram
 * reappears in a later line marked DONE/RESOLVED/SOLVED/COMPLETE (plus any
 * configured DREAM_DONE_MARKERS).
 */
function computeAnsweredOpen(lines) {
  const sections = splitSections(lines);
  let count = 0;

  for (const section of sections) {
    if (!section.heading || !OPEN_SECTION_RE.test(section.heading)) continue;
    for (const { text, index } of section.lines) {
      const toks = words(text);
      if (toks.length < 3) continue;
      const grams = new Set();
      for (let i = 0; i + 3 <= toks.length; i++) {
        grams.add(toks.slice(i, i + 3).join(" "));
      }
      if (grams.size === 0) continue;

      let answered = false;
      for (let j = index + 1; j < lines.length && !answered; j++) {
        const later = lines[j];
        if (!DONE_RE.test(later)) continue;
        const laterSet = new Set(words(later));
        for (const gram of grams) {
          const gramTokens = gram.split(" ");
          if (gramTokens.every((t) => laterSet.has(t))) {
            answered = true;
            break;
          }
        }
      }
      if (answered) count++;
    }
  }

  return { a: Math.min(count / 3, 1) };
}

/* ------------------------------------------------------------------ *
 * Hook extraction from the root README
 * ------------------------------------------------------------------ */

/**
 * Find the index hook line for a topic in the root README.md.
 * File topics: `- [slug](slug.md) — hook`  (or `- [slug](path.md) — hook`)
 * Dir topics:  `- [dir](dir/) — hook`
 */
function buildHookIndex(readmeBody) {
  const index = new Map();
  if (!readmeBody) return index;
  for (const line of readmeBody.split("\n")) {
    const m = /^\s*[-*]\s+\[([^\]]+)\]\(([^)]+)\)\s*(?:[—–-]\s*(.*))?$/.exec(line);
    if (!m) continue;
    const label = m[1].trim();
    const target = m[2].trim();
    const hook = (m[3] ?? "").trim();
    // Normalize the link target to a topic slug: "dir/" -> "dir",
    // "slug.md" -> "slug". The label wins when it is already a slug.
    const fromTarget = target.replace(/\.md$/, "").replace(/\/+$/, "");
    const key = label.replace(/\.md$/, "").replace(/\/+$/, "") || fromTarget;
    index.set(key, { label, target, hook, line });
    if (fromTarget && !index.has(fromTarget)) {
      index.set(fromTarget, { label, target, hook, line });
    }
  }
  return index;
}

/* ------------------------------------------------------------------ *
 * Scoring
 * ------------------------------------------------------------------ */

function readStateFile(statePath) {
  if (!statePath) return {};
  let raw;
  try {
    raw = readFileSync(statePath, "utf8");
  } catch {
    return {};
  }
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

function scoreFile(git, relPath, slug, state, nowMs, hookLine) {
  let body = "";
  let currentLines = 0;
  try {
    body = readFileSync(join(git.repoDir, relPath), "utf8");
  } catch {
    body = "";
  }
  const rawLines = body.replace(/\n$/, "").split("\n");
  currentLines = rawLines.length === 1 && rawLines[0] === "" ? 0 : rawLines.length;

  const flags = [];

  // 1. quiescence
  const quiescence = computeQuiescence(git, relPath, nowMs);
  if (quiescence.untracked) flags.push("untracked");

  // 2. growth
  const growth = computeGrowth(git, relPath, slug, state, currentLines);

  // 3. redundancy
  const redundancy = computeRedundancy(rawLines);

  // 4. hook drift
  const drift = computeHookDrift(hookLine, body);
  if (!drift.hookFound) flags.push("no-hook");

  // 5. answered-open
  const answered = computeAnsweredOpen(rawLines);

  // standing log flag
  if (/^#+\s*maintenance protocol/im.test(body)) flags.push("standingLog");

  const raw =
    0.25 * quiescence.q +
    0.2 * growth.g +
    0.25 * redundancy.r +
    0.2 * drift.d +
    0.1 * answered.a;

  return {
    slug,
    path: relPath,
    score: Math.round(raw * 1000) / 1000,
    signals: {
      q: round3(quiescence.q),
      g: round3(growth.g),
      r: round3(redundancy.r),
      d: drift.d,
      a: round3(answered.a),
    },
    flags,
    daysSinceCommit: quiescence.daysSinceCommit,
    linesAdded: growth.linesAdded,
    hookFound: drift.hookFound,
    // unrounded composite, used to pick the best member of a directory topic
    _raw: raw,
  };
}

function round3(n) {
  return Math.round(n * 1000) / 1000;
}

/* ------------------------------------------------------------------ *
 * Topics
 * ------------------------------------------------------------------ */

function scoreTopics(git, topics, state, nowMs, hookIndex) {
  const scored = [];
  for (const topic of topics) {
    // The hook lives in the root README, keyed by the topic slug. Directory
    // topics use the "dir/" form; their members are scored against the
    // directory hook.
    const hookEntry = hookIndex.get(topic.slug) ?? null;
    const hookLine = hookEntry ? hookEntry.hook || hookEntry.line : null;

    if (topic.kind === "file") {
      const fileScore = scoreFile(
        git,
        topic.relPath,
        topic.slug,
        state,
        nowMs,
        hookLine,
      );
      scored.push({ topic, files: [fileScore], base: fileScore });
    } else {
      const files = topic.members.map((m) =>
        scoreFile(git, m.relPath, m.slug, state, nowMs, hookLine),
      );
      let best = files[0];
      for (const f of files) {
        if (f._raw > best._raw || (f._raw === best._raw && f.slug < best.slug)) best = f;
      }
      scored.push({ topic, files, base: best });
    }
  }
  return scored;
}

/**
 * Apply state adjustments:
 *  - cooldown:  lastDreamedAt[slug] within 21 days of --now -> score *= 0.5
 *  - starvation: skippedStreak[slug] >= 2 -> score += 0.15 (clamped 0..1)
 */
function applyStateAdjustments(scored, state, nowMs) {
  for (const entry of scored) {
    const slug = entry.topic.slug;
    const flags = new Set(entry.base.flags);

    let adjusted = entry.base.score;

    const lastDreamedAt = state?.lastDreamedAt?.[slug];
    if (lastDreamedAt) {
      const parsed = Date.parse(lastDreamedAt);
      if (!Number.isNaN(parsed)) {
        const days = (nowMs - parsed) / DAY_MS;
        if (days >= 0 && days <= 21) {
          adjusted *= 0.5;
          flags.add("cooldown");
        }
      }
    }

    const streak = state?.skippedStreak?.[slug];
    if (typeof streak === "number" && streak >= 2) {
      adjusted += 0.15;
      flags.add("starvation-boost");
    }

    adjusted = Math.min(Math.max(adjusted, 0), 1);

    entry.score = Math.round(adjusted * 1000) / 1000;
    entry.flags = [...flags].sort();
  }
}

/* ------------------------------------------------------------------ *
 * Output
 * ------------------------------------------------------------------ */

function topSignals(signals) {
  const entries = [
    ["q", signals.q],
    ["g", signals.g],
    ["r", signals.r],
    ["d", signals.d],
    ["a", signals.a],
  ];
  return entries
    .filter(([, v]) => v > 0)
    .sort((x, y) => (y[1] - x[1]) || (x[0] < y[0] ? -1 : 1))
    .map(([k, v]) => `${k}=${round3(v)}`)
    .join(" ");
}

function renderHuman(scored, winner, opts) {
  const lines = [];
  const ranked = [...scored].sort(
    (a, b) => b.score - a.score || (a.topic.slug < b.topic.slug ? -1 : 1),
  );

  lines.push(`notes-dir: ${opts.notesDir}`);
  lines.push(`now: ${opts.now.toISOString()}`);
  lines.push(`min-score: ${opts.minScore}`);
  lines.push("");
  lines.push(
    `${"RANK".padEnd(5)}${"SLUG".padEnd(42)}${"SCORE".padEnd(8)}${"SIGNALS".padEnd(30)}FLAGS`,
  );
  lines.push("-".repeat(110));

  ranked.forEach((entry, i) => {
    const slug = entry.topic.slug;
    const signalStr = topSignals(entry.base.signals);
    const flagStr = entry.flags.join(",");
    lines.push(
      `${String(i + 1).padEnd(5)}${slug.padEnd(42)}${entry.score.toFixed(3).padEnd(8)}` +
        `${(signalStr || "-").padEnd(30)}${flagStr}`,
    );
  });

  lines.push("");
  if (winner) {
    lines.push(
      `winner: ${winner.topic.slug} -> ${winner.base.slug} (score ${winner.score.toFixed(3)})`,
    );
  } else {
    lines.push("winner: no candidate");
  }
  return lines.join("\n") + "\n";
}

function renderJson(scored, winner, opts) {
  const notes = [...scored]
    .sort((a, b) => b.score - a.score || (a.topic.slug < b.topic.slug ? -1 : 1))
    .map((entry) => ({
      slug: entry.topic.slug,
      path: entry.topic.kind === "file" ? entry.base.path : entry.topic.relPath,
      score: entry.score,
      signals: entry.base.signals,
      flags: entry.flags,
      daysSinceCommit: entry.base.daysSinceCommit,
      linesAdded: entry.base.linesAdded,
      hookFound: entry.base.hookFound,
    }));

  return (
    JSON.stringify(
      {
        generatedAt: opts.now.toISOString(),
        winner: winner
          ? {
              slug: winner.topic.slug,
              path: winner.topic.kind === "file" ? winner.base.path : winner.topic.relPath,
              file: winner.base.slug,
              score: winner.score,
              signals: winner.base.signals,
              flags: winner.flags,
            }
          : null,
        notes,
      },
      null,
      2,
    ) + "\n"
  );
}

/* ------------------------------------------------------------------ *
 * Main
 * ------------------------------------------------------------------ */

function main() {
  let opts;
  try {
    opts = parseArgs(process.argv.slice(2));
  } catch (err) {
    usage(err.message);
    return;
  }

  let notesDir;
  try {
    notesDir = statSync(opts.notesDir).isDirectory() ? opts.notesDir : null;
  } catch {
    notesDir = null;
  }
  if (!notesDir) {
    usage(`notes-dir is not a directory: ${opts.notesDir}`);
    return;
  }

  const git = makeGit(notesDir);
  git.repoDir = notesDir;
  if (!git.isRepo()) {
    process.stderr.write(`dream-score: notes-dir is not a git repository: ${notesDir}\n`);
    process.exitCode = 2;
    return;
  }

  const state = readStateFile(opts.state);
  const nowMs = opts.now.getTime();

  let topics;
  try {
    topics = discoverTopics(notesDir);
  } catch (err) {
    process.stderr.write(`dream-score: failed to read notes dir: ${err.message}\n`);
    process.exitCode = 2;
    return;
  }

  let readmeBody = "";
  try {
    readmeBody = readFileSync(join(notesDir, "README.md"), "utf8");
  } catch {
    readmeBody = "";
  }
  const hookIndex = buildHookIndex(readmeBody);

  const scored = scoreTopics(git, topics, state, nowMs, hookIndex);
  applyStateAdjustments(scored, state, nowMs);

  const eligible = scored.filter(
    (entry) => entry.score >= opts.minScore && !entry.flags.includes("untracked"),
  );
  eligible.sort((a, b) => b.score - a.score || (a.topic.slug < b.topic.slug ? -1 : 1));
  const winner = eligible.length > 0 ? eligible[0] : null;

  if (opts.json) {
    process.stdout.write(renderJson(scored, winner, opts));
  } else {
    process.stdout.write(renderHuman(scored, winner, opts));
  }
}

main();
