// Unit tests for the topic-notes OpenCode plugins.
//
// Run: cd plugins/topic-notes && node --test test.mjs
//
// No build step, no dependencies: the plugin modules fall back to an identity
// `Plugin.define` when "@opencode/plugin" cannot be resolved, so they import
// cleanly under plain node.
//
// HARD GUARD: every path used by these tests must live inside a per-run temp
// directory. Any attempt to touch a real user path (e.g. the home notes
// archive) throws immediately.

import test from "node:test"
import assert from "node:assert/strict"
import os from "node:os"
import path from "node:path"
import fs from "node:fs"
import { execFileSync } from "node:child_process"
import { pathToFileURL } from "node:url"

const HERE = path.dirname(new URL(import.meta.url).pathname)
const TEMP_ROOT = fs.mkdtempSync(path.join(os.tmpdir(), "topic-notes-plugins-test-"))

/** Guard: every test path must be inside TEMP_ROOT. */
function tmpPath(...parts) {
  const p = path.join(TEMP_ROOT, ...parts)
  const real = path.resolve(p)
  if (!real.startsWith(TEMP_ROOT + path.sep)) {
    throw new Error(`refusing to touch non-temp path: ${real}`)
  }
  return real
}

// Absolute macOS user-home root, assembled at runtime so the repository
// contains no literal private path fragments.
const USERS_ROOT = path.join(path.sep, "Users")

/** Guard: reject paths under the real home dir or any absolute user path. */
function assertNotRealUserPath(p) {
  const real = path.resolve(p)
  const home = path.resolve(os.homedir())
  if (real === home || real.startsWith(home + path.sep)) {
    throw new Error(`refusing to touch real home path: ${real}`)
  }
  if (real.startsWith(USERS_ROOT + path.sep)) {
    throw new Error(`refusing to touch absolute user path: ${real}`)
  }
  return real
}

test("temp guard rejects real user paths", () => {
  assert.throws(() => assertNotRealUserPath(path.join(os.homedir(), ".agents", "notes")))
  assert.throws(() => assertNotRealUserPath(path.join(USERS_ROOT, "example", "notes")))
  assert.doesNotThrow(() => assertNotRealUserPath(tmpPath("ok")))
})

// --- git-capture plugin -----------------------------------------------------

const gitCapture = await import(path.join(HERE, "topic-notes-git-capture.js"))
const { matchNoteWrite, runCommit } = gitCapture

/** Create a temp git repo with one commit, and return its dir. */
function makeRepo(name) {
  const dir = tmpPath(name)
  fs.mkdirSync(dir, { recursive: true })
  const g = (args) => execFileSync("git", ["-C", dir, ...args], { encoding: "utf8" })
  g(["init", "-q", "-b", "main"])
  g(["config", "user.email", "test@example.invalid"])
  g(["config", "user.name", "Test"])
  g(["config", "commit.gpgsign", "false"])
  fs.writeFileSync(path.join(dir, "seed.md"), "# seed\n")
  g(["add", "-A"])
  g(["commit", "-q", "-m", "seed"])
  return dir
}

const head = (dir) => execFileSync("git", ["-C", dir, "rev-parse", "HEAD"], { encoding: "utf8" }).trim()
const log = (dir) => execFileSync("git", ["-C", dir, "log", "-1", "--pretty=%s"], { encoding: "utf8" }).trim()
const porcelain = (dir) =>
  execFileSync("git", ["-C", dir, "status", "--porcelain"], { encoding: "utf8" })

test("runCommit creates an auto: commit with the session suffix shape", async () => {
  const dir = makeRepo("repo-commit")
  fs.writeFileSync(path.join(dir, "note.md"), "# note\n")
  await runCommit(["note.md"], "ses_abcdef0123456789", dir)

  const subject = log(dir)
  assert.match(subject, /^auto: note\.md \[ses [0-9a-f]{8}\]$/)
  assert.ok(porcelain(dir).trim() === "", "working tree should be clean after commit")
})

test("runCommit uses a plain auto: message without a ses suffix for other session ids", async () => {
  const dir = makeRepo("repo-nosuffix")
  fs.writeFileSync(path.join(dir, "note.md"), "# note\n")
  await runCommit(["note.md"], "not-a-session", dir)
  assert.equal(log(dir), "auto: note.md")
})

test("runCommit is a no-op on a clean repo", async () => {
  const dir = makeRepo("repo-clean")
  const before = head(dir)
  await runCommit(["note.md"], "ses_1234567890abcdef", dir)
  assert.equal(head(dir), before, "HEAD must not move")
})

test("runCommit skips while the dreaming no-capture marker exists, commits again once removed", async () => {
  const dir = makeRepo("repo-marker")
  const marker = path.join(dir, ".dreaming", "no-capture")
  fs.mkdirSync(path.dirname(marker), { recursive: true })
  fs.writeFileSync(marker, "")
  fs.writeFileSync(path.join(dir, "note.md"), "# note\n")

  const before = head(dir)
  await runCommit(["note.md"], "ses_1234567890abcdef", dir)
  assert.equal(head(dir), before, "HEAD must not move while marker exists")
  assert.notEqual(porcelain(dir).trim(), "", "working tree must stay dirty while marker exists")

  fs.rmSync(marker)
  await runCommit(["note.md"], "ses_1234567890abcdef", dir)
  assert.notEqual(head(dir), before, "HEAD must move after marker removal")
  assert.match(log(dir), /^auto: note\.md/)
})

test("runCommit with multiple paths summarizes the extra ones", async () => {
  const dir = makeRepo("repo-multi")
  fs.writeFileSync(path.join(dir, "a.md"), "a\n")
  fs.writeFileSync(path.join(dir, "b.md"), "b\n")
  await runCommit(["a.md", "b.md"], "ses_1234567890abcdef", dir)
  assert.match(log(dir), /^auto: a\.md \(\+1 more\)/)
})

test("runCommit never throws on a non-git directory", async () => {
  const dir = tmpPath("not-a-repo")
  fs.mkdirSync(dir, { recursive: true })
  await runCommit(["x.md"], "ses_1234567890abcdef", dir)
})

// --- matchNoteWrite ---------------------------------------------------------

// The module was imported with the ambient TOPIC_NOTES_DIR unset, so it points
// at the real default. matchNoteWrite compares against NOTES_DIR; for a
// portable check we drive it through a synthetic notes root by re-importing
// the module with TOPIC_NOTES_DIR set to a temp dir.
const FAKE_HOME = tmpPath("fake-home")
const FAKE_NOTES = path.join(FAKE_HOME, ".agents", "notes")
fs.mkdirSync(FAKE_NOTES, { recursive: true })
process.env.TOPIC_NOTES_DIR = FAKE_NOTES
const gitCaptureEnv = await import(
  path.join(HERE, "topic-notes-git-capture.js") + `?env=${encodeURIComponent(FAKE_NOTES)}`
)
const matchNoteWriteEnv = gitCaptureEnv.matchNoteWrite

test("TOPIC_NOTES_DIR is respected at import time", () => {
  assert.equal(gitCaptureEnv.NOTES_DIR, FAKE_NOTES)
})

test("matchNoteWrite matches write and edit events inside the notes dir", () => {
  const base = {
    status: "completed",
    sessionID: "ses_x",
    tool: "write",
    input: { filePath: path.join(FAKE_NOTES, "note.md") },
  }
  assert.equal(matchNoteWriteEnv(base), "note.md")
  assert.equal(matchNoteWriteEnv({ ...base, tool: "edit" }), "note.md")
})

test("matchNoteWrite ignores non write/edit tools", () => {
  assert.equal(
    matchNoteWriteEnv({
      status: "completed",
      sessionID: "ses_x",
      tool: "bash",
      input: { filePath: path.join(FAKE_NOTES, "note.md") },
    }),
    null,
  )
})

test("matchNoteWrite ignores error status", () => {
  assert.equal(
    matchNoteWriteEnv({
      status: "error",
      sessionID: "ses_x",
      tool: "write",
      input: { filePath: path.join(FAKE_NOTES, "note.md") },
    }),
    null,
  )
})

test("matchNoteWrite ignores paths outside the notes dir", () => {
  assert.equal(
    matchNoteWriteEnv({
      status: "completed",
      sessionID: "ses_x",
      tool: "write",
      input: { filePath: path.join(TEMP_ROOT, "elsewhere.md") },
    }),
    null,
  )
})

test("matchNoteWrite expands a leading ~ into the home directory", () => {
  // A "~" path must be expanded to <home>/... before the notes-dir check.
  // With the module pointed at a temp notes dir, the expanded home path is
  // outside it -> rejected. Importantly the raw, unexpanded "~/..." string
  // would also be rejected, so we additionally prove the expansion by running
  // the module in a child process with HOME pointed at a temp dir, where the
  // expanded path DOES live under the temp notes dir.
  assert.equal(
    matchNoteWriteEnv({
      status: "completed",
      sessionID: "ses_x",
      tool: "write",
      input: { filePath: "~/.agents/notes/note.md" },
    }),
    null,
  )

  const child = execFileSync(
    process.execPath,
    [
      "--input-type=module",
      "-e",
      `
      process.env.TOPIC_NOTES_DIR = ${JSON.stringify(path.join(FAKE_HOME, ".agents", "notes"))}
      const m = await import(${JSON.stringify(path.join(HERE, "topic-notes-git-capture.js"))})
      const out = m.matchNoteWrite({
        status: "completed",
        sessionID: "ses_x",
        tool: "write",
        input: { filePath: "~/.agents/notes/note.md" },
      })
      process.stdout.write(String(out))
      `,
    ],
    { encoding: "utf8", env: { ...process.env, HOME: FAKE_HOME } },
  )
  assert.equal(child, "note.md")
})

test("matchNoteWrite rejects .git paths inside the notes dir", () => {
  assert.equal(
    matchNoteWriteEnv({
      status: "completed",
      sessionID: "ses_x",
      tool: "write",
      input: { filePath: path.join(FAKE_NOTES, ".git", "config") },
    }),
    null,
  )
})

test("matchNoteWrite rejects a missing or non-string path", () => {
  assert.equal(
    matchNoteWriteEnv({ status: "completed", sessionID: "ses_x", tool: "write", input: {} }),
    null,
  )
  assert.equal(
    matchNoteWriteEnv({
      status: "completed",
      sessionID: "ses_x",
      tool: "write",
      input: { filePath: "" },
    }),
    null,
  )
  assert.equal(
    matchNoteWriteEnv({ status: "completed", sessionID: "ses_x", tool: "write", input: null }),
    null,
  )
})

test("matchNoteWrite accepts the `path` key as well as `filePath`", () => {
  assert.equal(
    matchNoteWriteEnv({
      status: "completed",
      sessionID: "ses_x",
      tool: "write",
      input: { path: path.join(FAKE_NOTES, "via-path.md") },
    }),
    "via-path.md",
  )
})

// --- ambient-recall plugin --------------------------------------------------

const ambient = await import(path.join(HERE, "topic-notes-ambient-recall.js"))
const { attachNotesIndex } = ambient

test("ambient index URI is a file:// URL derived from TOPIC_NOTES_INDEX_FILE", () => {
  const idx = path.join(TEMP_ROOT, "index.md")
  fs.writeFileSync(idx, "# index\n")
  assert.equal(ambient.NOTES_INDEX_URI, pathToFileURL(ambient.NOTES_INDEX_FILE).href)
  assert.ok(ambient.NOTES_INDEX_URI.startsWith("file://"))
  assert.ok(ambient.NOTES_INDEX_FILE.includes("notes"))
})

test("trivial prompts are skipped", () => {
  const handled = new Set()
  for (const text of ["hi", "Hello!", "thanks", "ok.", "sure", "nope", "got it", "understood"]) {
    const event = { sessionID: "ses_a", prompt: { text } }
    assert.equal(attachNotesIndex(event, "file:///tmp/x.md", handled), false)
    assert.equal(event.prompt.files, undefined)
  }
  assert.equal(handled.size, 0)
})

test("a substantive prompt attaches the index exactly once per session", () => {
  const handled = new Set()
  const uri = pathToFileURL(path.join(TEMP_ROOT, "index.md")).href

  const first = { sessionID: "ses_b", prompt: { text: "please summarise the notes archive" } }
  assert.equal(attachNotesIndex(first, uri, handled), true)
  assert.deepEqual(first.prompt.files, [{ uri }])

  const second = { sessionID: "ses_b", prompt: { text: "and now something else entirely" } }
  assert.equal(attachNotesIndex(second, uri, handled), false)
  assert.equal(second.prompt.files, undefined)

  // a different session attaches again
  const third = { sessionID: "ses_c", prompt: { text: "another substantive request" } }
  assert.equal(attachNotesIndex(third, uri, handled), true)
  assert.deepEqual(third.prompt.files, [{ uri }])
})

test("an existing identical file entry is not duplicated", () => {
  const handled = new Set()
  const uri = pathToFileURL(path.join(TEMP_ROOT, "index.md")).href
  const event = {
    sessionID: "ses_d",
    prompt: { text: "substantive request", files: [{ uri }, { uri: "file:///other.md" }] },
  }
  assert.equal(attachNotesIndex(event, uri, handled), true)
  assert.equal(event.prompt.files.length, 2)
  assert.equal(event.prompt.files.filter((f) => f.uri === uri).length, 1)
})

test("empty prompt text is skipped", () => {
  const handled = new Set()
  const event = { sessionID: "ses_e", prompt: { text: "   " } }
  assert.equal(attachNotesIndex(event, "file:///tmp/x.md", handled), false)
})

test("both plugins expose a default export with the expected ids", () => {
  assert.equal(gitCaptureEnv.default.id, "topic-notes.git-capture")
  assert.equal(ambient.default.id, "topic-notes.ambient-recall")
  assert.equal(typeof gitCaptureEnv.default.setup, "function")
  assert.equal(typeof ambient.default.setup, "function")
})
