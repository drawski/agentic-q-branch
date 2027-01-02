#!/usr/bin/env node
/**
 * dream-score.test.mjs — test suite for the deterministic dream candidate
 * scorer.
 *
 * Every fixture is a throwaway git repository created under the system temp
 * dir; the real notes archive is never touched.
 */

import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, execFileSync as exec } from "node:child_process";
import { mkdtempSync, rmSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const SCRIPT = join(dirname(fileURLToPath(import.meta.url)), "dream-score.mjs");
const TEMP_ROOT = join(tmpdir(), "opencode");

/** Fixed reference "now" for all tests. */
const NOW = "2027-01-02T12:00:00Z";
const NOW_MS = Date.parse(NOW);
const DAY = 86400;

/* ------------------------------------------------------------------ *
 * Fixture helpers
 * ------------------------------------------------------------------ */

let workRoot = null;

before(() => {
  mkdirSync(TEMP_ROOT, { recursive: true });
  workRoot = mkdtempSync(join(TEMP_ROOT, "score-test-"));
});

after(() => {
  if (workRoot) rmSync(workRoot, { recursive: true, force: true });
});

let repoCounter = 0;

/**
 * Create a git repo fixture.
 *
 * @param {Array<{message: string, date: string, files: Record<string,string>}>} commits
 *        commits are applied in order; `files` maps repo-relative paths to
 *        contents written before that commit.
 * @param {Record<string,string>} [extraFiles] files written but never committed
 */
function makeRepo(commits, extraFiles = {}) {
  const dir = join(workRoot, `repo-${repoCounter++}`);
  mkdirSync(dir, { recursive: true });

  const git = (args, env = {}) =>
    execFileSync("git", args, {
      cwd: dir,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
      env: {
        ...process.env,
        GIT_AUTHOR_NAME: "Test",
        GIT_AUTHOR_EMAIL: "test@example.invalid",
        GIT_COMMITTER_NAME: "Test",
        GIT_COMMITTER_EMAIL: "test@example.invalid",
        ...env,
      },
    });

  git(["init", "-q", "-b", "main"]);

  for (const c of commits) {
    for (const [rel, content] of Object.entries(c.files ?? {})) {
      const abs = join(dir, rel);
      mkdirSync(dirname(abs), { recursive: true });
      writeFileSync(abs, content);
    }
    git(["add", "-A"], { GIT_AUTHOR_DATE: c.date, GIT_COMMITTER_DATE: c.date });
    git(["commit", "-q", "--allow-empty", "-m", c.message], {
      GIT_AUTHOR_DATE: c.date,
      GIT_COMMITTER_DATE: c.date,
    });
  }

  for (const [rel, content] of Object.entries(extraFiles)) {
    const abs = join(dir, rel);
    mkdirSync(dirname(abs), { recursive: true });
    writeFileSync(abs, content);
  }

  return dir;
}

/** ISO date `days` before NOW. */
function daysAgo(days) {
  return new Date(NOW_MS - days * DAY * 1000).toISOString();
}

/** Run the scorer and return { stdout, stderr, status }. */
function runScore(args) {
  try {
    const stdout = execFileSync("node", [SCRIPT, ...args], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    });
    return { stdout, stderr: "", status: 0 };
  } catch (err) {
    return {
      stdout: err.stdout ?? "",
      stderr: err.stderr ?? "",
      status: err.status ?? 1,
    };
  }
}

/** Run the scorer with --json and parse the result. */
function scoreJson(args) {
  const res = runScore([...args, "--json"]);
  assert.equal(res.status, 0, `scorer failed: ${res.stderr}`);
  return JSON.parse(res.stdout);
}

/** Look up one note entry by slug. */
function noteBySlug(json, slug) {
  const found = json.notes.find((n) => n.slug === slug);
  assert.ok(found, `no note entry for slug "${slug}" (have: ${json.notes.map((n) => n.slug).join(", ")})`);
  return found;
}

/* ------------------------------------------------------------------ *
 * Quiescence
 * ------------------------------------------------------------------ */

test("quiescence: file committed 30d before now scores q = 1", () => {
  const repo = makeRepo([
    { message: "add stale note", date: daysAgo(30), files: { "stale.md": "# Stale\n\nbody\n" } },
  ]);

  const json = scoreJson(["--notes-dir", repo, "--now", NOW]);
  const note = noteBySlug(json, "stale");
  assert.equal(note.signals.q, 1, "30 days of silence must saturate q at 14 days");
  assert.equal(note.daysSinceCommit, 30);
  assert.deepEqual(note.flags, ["no-hook"], "no index entry -> no-hook flag");
});

test("quiescence: freshly committed file scores q = 0", () => {
  const repo = makeRepo([
    { message: "add fresh note", date: daysAgo(0), files: { "fresh.md": "# Fresh\n\nbody\n" } },
  ]);

  const json = scoreJson(["--notes-dir", repo, "--now", NOW]);
  const note = noteBySlug(json, "fresh");
  assert.equal(note.signals.q, 0);
  assert.equal(note.daysSinceCommit, 0);
});

test("quiescence: untracked file gets q = 0 and the untracked flag", () => {
  const repo = makeRepo(
    [{ message: "add tracked", date: daysAgo(5), files: { "tracked.md": "# Tracked\n\nbody\n" } }],
    { "loose.md": "# Loose\n\nnever committed\n" },
  );

  const json = scoreJson(["--notes-dir", repo, "--now", NOW]);
  const note = noteBySlug(json, "loose");
  assert.equal(note.signals.q, 0);
  assert.ok(note.flags.includes("untracked"));
  assert.equal(json.winner, null, "an untracked note must never win");
});

/* ------------------------------------------------------------------ *
 * Growth
 * ------------------------------------------------------------------ */

test("growth: 40 lines added since the baseline commit score g = 1", () => {
  const base = "# Growth note\n\n" + "line\n".repeat(10);
  const grown = base + "added\n".repeat(40);
  const repo = makeRepo([
    { message: "add note", date: daysAgo(20), files: { "growth.md": base } },
    { message: "grow note", date: daysAgo(10), files: { "growth.md": grown } },
  ]);

  const json = scoreJson(["--notes-dir", repo, "--now", NOW]);
  const note = noteBySlug(json, "growth");
  assert.equal(note.linesAdded, 40);
  assert.equal(note.signals.g, 1);
});

test("growth: a dream commit resets the baseline so post-dream edits do not count", () => {
  const base = "# Dream note\n\n" + "line\n".repeat(10);
  const afterDream = base + "post dream line\n".repeat(40);
  const repo = makeRepo([
    { message: "add note", date: daysAgo(20), files: { "dreamy.md": base } },
    { message: "dream: dreamy — compaction", date: daysAgo(10), files: { "dreamy.md": base } },
    { message: "edit after dream", date: daysAgo(5), files: { "dreamy.md": afterDream } },
  ]);

  const json = scoreJson(["--notes-dir", repo, "--now", NOW]);
  const note = noteBySlug(json, "dreamy");
  assert.equal(note.linesAdded, 40, "growth is measured from the dream commit, not from before it");
  assert.equal(note.signals.g, 1);
});

test("growth: a file with no edits since its dream commit has g = 0", () => {
  const body = "# Dream note\n\n" + "line\n".repeat(10);
  const repo = makeRepo([
    { message: "add note", date: daysAgo(20), files: { "dreamy.md": body } },
    { message: "dream: dreamy — compaction", date: daysAgo(10), files: { "dreamy.md": body } },
  ]);

  const json = scoreJson(["--notes-dir", repo, "--now", NOW]);
  const note = noteBySlug(json, "dreamy");
  assert.equal(note.linesAdded, 0);
  assert.equal(note.signals.g, 0);
});

test("growth: a dream commit with a short alias resets the baseline", () => {
  const base = "# Mars Colony Expedition\n\n" + "line\n".repeat(10);
  const repo = makeRepo([
    { message: "add note", date: daysAgo(20), files: { "mars-colony-expedition-log.md": base } },
    {
      message: "dream: expedition — dedupe summary",
      date: daysAgo(1),
      files: { "mars-colony-expedition-log.md": base },
    },
  ]);

  const json = scoreJson(["--notes-dir", repo, "--now", NOW]);
  const note = noteBySlug(json, "mars-colony-expedition-log");
  assert.equal(note.linesAdded, 0, "the aliased dream commit must be recognised");
  assert.equal(note.signals.g, 0);
});

test("growth: a never-dreamed note uses its first commit as baseline", () => {  const base = "# Long lived\n\n" + "line\n".repeat(10);
  const grown = base + "more\n".repeat(40);
  const repo = makeRepo([
    { message: "add note", date: daysAgo(90), files: { "longlived.md": base } },
    { message: "grow note", date: daysAgo(30), files: { "longlived.md": grown } },
  ]);

  const json = scoreJson(["--notes-dir", repo, "--now", NOW]);
  const note = noteBySlug(json, "longlived");
  assert.equal(note.linesAdded, 40);
  assert.equal(note.signals.g, 1);
});

/* ------------------------------------------------------------------ *
 * Redundancy
 * ------------------------------------------------------------------ */

test("redundancy: cross-section duplicate, repeated 8-gram and stale-forward score r > 0.5", () => {
  const dupA =
    "The kingdom economy depends on building value points and steady income from towns.";
  const dupB =
    "The kingdom economy depends on building value points and steady income from towns!";
  const body = [
    "# Redundant",
    "",
    "## Facts",
    "",
    dupA,
    "",
    "## Notes",
    "",
    dupB,
    "",
    "## More",
    "",
    "alpha bravo charlie delta echo foxtrot golf hotel india kilo lima mike november",
    "alpha bravo charlie delta echo foxtrot golf hotel india kilo lima mike november",
    "",
    "Remaining: unlock the eastern settlement gate before advancing further",
    "Unlock the eastern settlement gate and advance it later on DONE marker",
  ].join("\n");

  const repo = makeRepo([
    { message: "add redundant note", date: daysAgo(3), files: { "redundant.md": body } },
  ]);

  const json = scoreJson(["--notes-dir", repo, "--now", NOW]);
  const note = noteBySlug(json, "redundant");
  assert.ok(note.signals.r > 0.5, `expected r > 0.5, got ${note.signals.r}`);
});

test("redundancy: a clean note scores r = 0", () => {
  const body = [
    "# Clean",
    "",
    "## Facts",
    "",
    "The engine reports a distinct failure mode when the cache is cold.",
    "",
    "## Notes",
    "",
    "A completely unrelated sentence about hardware inventory and shelf space.",
  ].join("\n");

  const repo = makeRepo([
    { message: "add clean note", date: daysAgo(3), files: { "clean.md": body } },
  ]);

  const json = scoreJson(["--notes-dir", repo, "--now", NOW]);
  const note = noteBySlug(json, "clean");
  assert.equal(note.signals.r, 0);
});

test("redundancy: near-duplicate lines inside one section do not count as cross-section pairs", () => {
  // Short enough (< 8 words) that the repeated-8-gram rule cannot fire.
  const line = "The kingdom economy depends on steady income.";
  const body = ["# Same section", "", "## Facts", "", line, line].join("\n");
  const repo = makeRepo([
    { message: "add note", date: daysAgo(3), files: { "same.md": body } },
  ]);

  const json = scoreJson(["--notes-dir", repo, "--now", NOW]);
  const note = noteBySlug(json, "same");
  assert.equal(note.signals.r, 0, "cross-section duplication only");
});

test("redundancy: the same near-duplicate across two sections does count", () => {
  const line = "The kingdom economy depends on steady income.";
  const body = [
    "# Two sections",
    "",
    "## Facts",
    "",
    line,
    "",
    "## Notes",
    "",
    line,
  ].join("\n");
  const repo = makeRepo([
    { message: "add note", date: daysAgo(3), files: { "two.md": body } },
  ]);

  const json = scoreJson(["--notes-dir", repo, "--now", NOW]);
  const note = noteBySlug(json, "two");
  assert.ok(note.signals.r > 0, "cross-section duplicate must be counted");
});

/* ------------------------------------------------------------------ *
 * Hook drift
 * ------------------------------------------------------------------ */

test("hook drift: a stale hook claim plus a body-only dated marker score d = 1", () => {
  const body = [
    "# Necklace",
    "",
    "The necklace fragment 7/7 was collected during the Dec 11 session of the campaign.",
  ].join("\n");
  const readme = ["# Notes", "", "- [necklace](necklace.md) — Necklace 6/7 still tracked", ""].join(
    "\n",
  );

  const repo = makeRepo([
    { message: "add note and index", date: daysAgo(3), files: { "necklace.md": body, "README.md": readme } },
  ]);

  const json = scoreJson(["--notes-dir", repo, "--now", NOW]);
  const note = noteBySlug(json, "necklace");
  assert.equal(note.hookFound, true);
  assert.equal(note.signals.d, 1);
});

test("hook drift: a matching hook scores d = 0", () => {
  const body = [
    "# Necklace",
    "",
    "The necklace fragment 7/7 was collected during the Dec 11 session of the campaign.",
  ].join("\n");
  const readme = [
    "# Notes",
    "",
    "- [necklace](necklace.md) — Necklace 7/7 collected Dec 11 session",
    "",
  ].join("\n");

  const repo = makeRepo([
    { message: "add note and index", date: daysAgo(3), files: { "necklace.md": body, "README.md": readme } },
  ]);

  const json = scoreJson(["--notes-dir", repo, "--now", NOW]);
  const note = noteBySlug(json, "necklace");
  assert.equal(note.signals.d, 0);
});

test("hook drift: a missing hook claim alone (no body-only dated marker) scores d = 0", () => {
  const body = ["# Necklace", "", "The necklace fragment 7/7 was collected earlier."].join("\n");
  const readme = ["# Notes", "", "- [necklace](necklace.md) — Necklace 6/7 still tracked", ""].join("\n");

  const repo = makeRepo([
    { message: "add note and index", date: daysAgo(3), files: { "necklace.md": body, "README.md": readme } },
  ]);

  const json = scoreJson(["--notes-dir", repo, "--now", NOW]);
  const note = noteBySlug(json, "necklace");
  assert.equal(note.signals.d, 0);
});

test("hook drift: a note with no index entry gets the no-hook flag and d = 0", () => {
  const body = ["# Orphan", "", "Some body text here."].join("\n");
  const readme = ["# Notes", "", "- [other](other.md) — unrelated", ""].join("\n");

  const repo = makeRepo([
    { message: "add notes", date: daysAgo(3), files: { "orphan.md": body, "README.md": readme, "other.md": "# Other\n" } },
  ]);

  const json = scoreJson(["--notes-dir", repo, "--now", NOW]);
  const note = noteBySlug(json, "orphan");
  assert.equal(note.hookFound, false);
  assert.equal(note.signals.d, 0);
  assert.ok(note.flags.includes("no-hook"));
});

/* ------------------------------------------------------------------ *
 * Answered-open
 * ------------------------------------------------------------------ */

test("answered-open: an open question later marked SOLVED scores a > 0", () => {
  const body = [
    "# Open note",
    "",
    "## Open questions",
    "",
    "- Which settlement gate blocks the eastern expansion route",
    "",
    "## Later",
    "",
    "Which settlement gate blocks the eastern expansion route — SOLVED",
  ].join("\n");

  const repo = makeRepo([
    { message: "add open note", date: daysAgo(3), files: { "open.md": body } },
  ]);

  const json = scoreJson(["--notes-dir", repo, "--now", NOW]);
  const note = noteBySlug(json, "open");
  assert.ok(note.signals.a > 0, `expected a > 0, got ${note.signals.a}`);
});

test("answered-open: an unanswered open question scores a = 0", () => {
  const body = [
    "# Open note",
    "",
    "## Open questions",
    "",
    "- Which settlement gate blocks the eastern expansion route",
  ].join("\n");

  const repo = makeRepo([
    { message: "add open note", date: daysAgo(3), files: { "open.md": body } },
  ]);

  const json = scoreJson(["--notes-dir", repo, "--now", NOW]);
  const note = noteBySlug(json, "open");
  assert.equal(note.signals.a, 0);
});

/* ------------------------------------------------------------------ *
 * Flags, discovery, aggregation
 * ------------------------------------------------------------------ */

test("flags: a maintenance protocol heading is flagged as standingLog", () => {
  const body = [
    "# Standing log",
    "",
    "## Maintenance protocol",
    "",
    "Follow this without being asked.",
  ].join("\n");

  const repo = makeRepo([
    { message: "add standing log", date: daysAgo(3), files: { "standing.md": body } },
  ]);

  const json = scoreJson(["--notes-dir", repo, "--now", NOW]);
  const note = noteBySlug(json, "standing");
  assert.ok(note.flags.includes("standingLog"));
});

test("discovery: README.md and dreams.md are excluded from topics", () => {
  const repo = makeRepo([
    {
      message: "add files",
      date: daysAgo(3),
      files: {
        "README.md": "# Notes\n\n- [real](real.md) — a real note\n",
        "dreams.md": "# Dreams\n\njournal\n",
        "real.md": "# Real\n\nbody\n",
      },
    },
  ]);

  const json = scoreJson(["--notes-dir", repo, "--now", NOW]);
  const slugs = json.notes.map((n) => n.slug);
  assert.ok(!slugs.includes("README"), "README.md must not be a topic");
  assert.ok(!slugs.includes("dreams"), "dreams.md must not be a topic");
  assert.ok(slugs.includes("real"));
});

test("discovery: a directory topic aggregates to its max member score", () => {
  const quiet = ["# Quiet member", "", "A short body line."].join("\n");
  const noisy = [
    "# Noisy member",
    "",
    "## Facts",
    "",
    "The kingdom economy depends on building value points and steady income from towns.",
    "",
    "## Notes",
    "",
    "The kingdom economy depends on building value points and steady income from towns!",
    "",
    "## More",
    "",
    "Remaining: unlock the eastern settlement gate before advancing further",
    "Unlock the eastern settlement gate and advance it later on DONE marker",
  ].join("\n");

  const repo = makeRepo([
    {
      message: "add topic dir",
      date: daysAgo(3),
      files: {
        "cluster/README.md": "# Cluster\n",
        "cluster/quiet.md": quiet,
        "cluster/noisy.md": noisy,
      },
    },
  ]);

  const json = scoreJson(["--notes-dir", repo, "--now", NOW]);
  const topic = noteBySlug(json, "cluster");
  assert.equal(topic.path, "cluster");
  assert.ok(topic.score > 0);

  // The winner must name the winning member file.
  const res = runScore(["--notes-dir", repo, "--now", NOW, "--min-score", "0"]);
  assert.match(res.stdout, /cluster\/noisy\.md/);
});

test("discovery: hidden paths and .git / node_modules are ignored", () => {
  const repo = makeRepo([
    {
      message: "add files",
      date: daysAgo(3),
      files: {
        "visible.md": "# Visible\n\nbody\n",
        ".hidden.md": "# Hidden\n\nbody\n",
        "node_modules/pkg/readme.md": "# Pkg\n\nbody\n",
      },
    },
  ]);

  const json = scoreJson(["--notes-dir", repo, "--now", NOW]);
  const slugs = json.notes.map((n) => n.slug);
  assert.ok(slugs.includes("visible"));
  assert.ok(!slugs.some((s) => s.startsWith(".")), `hidden paths leaked: ${slugs.join(", ")}`);
  assert.ok(!slugs.includes("node_modules"));
});

/* ------------------------------------------------------------------ *
 * State adjustments
 * ------------------------------------------------------------------ */

test("state: a note dreamed within 21 days is cooled down by 0.5", () => {
  const body = ["# Cool", "", "A body line."].join("\n");
  const repo = makeRepo([
    { message: "add note", date: daysAgo(30), files: { "cool.md": body } },
  ]);

  const before = scoreJson(["--notes-dir", repo, "--now", NOW]);
  const baseScore = noteBySlug(before, "cool").score;

  const statePath = join(repo, "state.json");
  writeFileSync(
    statePath,
    JSON.stringify({ lastDreamedAt: { cool: daysAgo(3) }, skippedStreak: {} }),
  );

  const after = scoreJson(["--notes-dir", repo, "--now", NOW, "--state", statePath]);
  const note = noteBySlug(after, "cool");
  assert.ok(note.flags.includes("cooldown"));
  assert.equal(note.score, Math.round(baseScore * 0.5 * 1000) / 1000);
});

test("state: a note dreamed more than 21 days ago is not cooled down", () => {
  const body = ["# Cool", "", "A body line."].join("\n");
  const repo = makeRepo([
    { message: "add note", date: daysAgo(30), files: { "cool.md": body } },
  ]);

  const statePath = join(repo, "state.json");
  writeFileSync(
    statePath,
    JSON.stringify({ lastDreamedAt: { cool: daysAgo(40) }, skippedStreak: {} }),
  );

  const json = scoreJson(["--notes-dir", repo, "--now", NOW, "--state", statePath]);
  const note = noteBySlug(json, "cool");
  assert.ok(!note.flags.includes("cooldown"));
});

test("state: a skipped streak of 2 or more adds the 0.15 starvation boost", () => {
  const body = ["# Hungry", "", "A body line."].join("\n");
  const repo = makeRepo([
    { message: "add note", date: daysAgo(30), files: { "hungry.md": body } },
  ]);

  const before = scoreJson(["--notes-dir", repo, "--now", NOW]);
  const baseScore = noteBySlug(before, "hungry").score;

  const statePath = join(repo, "state.json");
  writeFileSync(
    statePath,
    JSON.stringify({ lastDreamedAt: {}, skippedStreak: { hungry: 2 } }),
  );

  const json = scoreJson(["--notes-dir", repo, "--now", NOW, "--state", statePath]);
  const note = noteBySlug(json, "hungry");
  assert.ok(note.flags.includes("starvation-boost"));
  assert.equal(note.score, Math.round(Math.min(baseScore + 0.15, 1) * 1000) / 1000);
});

test("state: a missing state file means no adjustments", () => {
  const body = ["# Plain", "", "A body line."].join("\n");
  const repo = makeRepo([
    { message: "add note", date: daysAgo(30), files: { "plain.md": body } },
  ]);

  const plain = scoreJson(["--notes-dir", repo, "--now", NOW]);
  const missing = scoreJson([
    "--notes-dir",
    repo,
    "--now",
    NOW,
    "--state",
    join(repo, "does-not-exist.json"),
  ]);

  assert.equal(noteBySlug(plain, "plain").score, noteBySlug(missing, "plain").score);
});

/* ------------------------------------------------------------------ *
 * Determinism, min-score gate, CLI
 * ------------------------------------------------------------------ */

test("determinism: two runs with a fixed --now produce identical stdout", () => {
  const repo = makeRepo([
    {
      message: "add notes",
      date: daysAgo(10),
      files: {
        "alpha.md": "# Alpha\n\nbody\n",
        "beta.md": "# Beta\n\nbody\n",
        "gamma/README.md": "# Gamma\n",
        "gamma/one.md": "# One\n\nbody\n",
      },
    },
  ]);

  const first = runScore(["--notes-dir", repo, "--now", NOW]);
  const second = runScore(["--notes-dir", repo, "--now", NOW]);
  assert.equal(first.stdout, second.stdout);

  const firstJson = runScore(["--notes-dir", repo, "--now", NOW, "--json"]);
  const secondJson = runScore(["--notes-dir", repo, "--now", NOW, "--json"]);
  assert.equal(firstJson.stdout, secondJson.stdout);
});

test("min-score: an all-low repo yields no candidate", () => {
  const repo = makeRepo([
    {
      message: "add notes",
      date: daysAgo(0),
      files: {
        "low1.md": "# Low1\n\nbody\n",
        "low2.md": "# Low2\n\nbody\n",
      },
    },
  ]);

  const json = scoreJson(["--notes-dir", repo, "--now", NOW]);
  assert.equal(json.winner, null);

  const res = runScore(["--notes-dir", repo, "--now", NOW]);
  assert.match(res.stdout, /no candidate/);
  assert.equal(res.status, 0);
});

test("min-score: the winner honours an explicit --min-score threshold", () => {
  const body = ["# Candidate", "", "A body line."].join("\n");
  const repo = makeRepo([
    { message: "add note", date: daysAgo(30), files: { "candidate.md": body } },
  ]);

  const strict = scoreJson(["--notes-dir", repo, "--now", NOW, "--min-score", "0.9"]);
  assert.equal(strict.winner, null, "a low score must not pass a 0.9 threshold");

  const loose = scoreJson(["--notes-dir", repo, "--now", NOW, "--min-score", "0.001"]);
  assert.ok(loose.winner, "the same note must win at a low threshold");
  assert.equal(loose.winner.slug, "candidate");
});

test("cli: a non-git notes dir exits 2 with a message on stderr", () => {
  const dir = join(workRoot, "not-a-repo");
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "note.md"), "# Note\n");

  const res = runScore(["--notes-dir", dir, "--now", NOW]);
  assert.equal(res.status, 2);
  assert.match(res.stderr, /not a git repository/);
});

test("cli: a missing --notes-dir exits 2 with a usage message on stderr", () => {
  const res = runScore(["--now", NOW]);
  assert.equal(res.status, 2);
  assert.match(res.stderr, /--notes-dir is required/);
});

test("cli: json output has the documented shape", () => {
  const body = ["# Candidate", "", "A body line."].join("\n");
  const repo = makeRepo([
    { message: "add note", date: daysAgo(30), files: { "candidate.md": body } },
  ]);

  const json = scoreJson(["--notes-dir", repo, "--now", NOW]);
  assert.deepEqual(Object.keys(json).sort(), ["generatedAt", "notes", "winner"]);
  assert.equal(json.generatedAt, new Date(NOW).toISOString());

  const note = json.notes[0];
  assert.deepEqual(Object.keys(note).sort(), [
    "daysSinceCommit",
    "flags",
    "hookFound",
    "linesAdded",
    "path",
    "score",
    "signals",
    "slug",
  ]);
  assert.deepEqual(Object.keys(note.signals).sort(), ["a", "d", "g", "q", "r"]);
});

test("cli: the scorer never writes to the notes dir", () => {
  const body = ["# Candidate", "", "A body line."].join("\n");
  const repo = makeRepo([
    { message: "add note", date: daysAgo(30), files: { "candidate.md": body } },
  ]);

  const before = exec("git", ["status", "--porcelain"], { cwd: repo, encoding: "utf8" });
  runScore(["--notes-dir", repo, "--now", NOW]);
  runScore(["--notes-dir", repo, "--now", NOW, "--json"]);
  const after = exec("git", ["status", "--porcelain"], { cwd: repo, encoding: "utf8" });

  assert.equal(before, after);
});
