// topic-notes git capture — OpenCode plugin (portable ESM, node stdlib only).
//
// Auto-commits notes-archive writes to git shortly after each successful
// write/edit tool call, so the archive keeps a fine-grained history.
//
// Portable twin of the machine-local TypeScript plugin. Behaviour is
// identical; the only intentional deviations are:
//   1. path parameterisation (NOTES_DIR / TOPIC_NOTES_DIR, no hardcoded user paths)
//   2. the `Plugin.define` import fallback below, so this module can be
//      imported under plain `node --test` where "@opencode/plugin" does not
//      resolve.
//
// Plugin.define fallback: the OpenCode host resolves "@opencode/plugin" and
// provides the real `Plugin.define`. Plain node (tests, scripts) cannot resolve
// that specifier, so we fall back to an identity function that returns the
// plugin object unchanged. The plugin object is plain data either way, so the
// exported shape is identical in both environments.

import { execFile } from "node:child_process"
import { existsSync } from "node:fs"
import os from "node:os"
import path from "node:path"

// Notes archive root. Override with TOPIC_NOTES_DIR for other machines /
// test fixtures; default is ~/.agents/notes.
export const NOTES_DIR = process.env.TOPIC_NOTES_DIR || path.join(os.homedir(), ".agents", "notes")

const DEBOUNCE_MS = 2000

// Dreaming kill-switch marker: while it exists, captures are skipped entirely.
export const NO_CAPTURE_MARKER = path.resolve(NOTES_DIR, ".dreaming", "no-capture")

// Local shape of the host's `execute.after` payload (V2ToolAfterEvent).
// (Plain JS: shape documented, not type-checked.)
//   { tool: string, sessionID: string, status: "completed" | "error", input: unknown }

// Best-effort git call: never throws, never logs on success.
function git(args, notesDir = NOTES_DIR) {
  return new Promise((res) => {
    try {
      const child = execFile("git", ["-C", notesDir, ...args], { encoding: "utf8" }, (err, stdout) => {
        if (err) res("")
        else res(stdout ?? "")
      })
      child.on("error", () => res(""))
    } catch {
      res("")
    }
  })
}

/** Returns the notes-relative path for a completed write/edit, else null. */
export function matchNoteWrite(event) {
  if (!event || event.status !== "completed") return null
  if (event.tool !== "write" && event.tool !== "edit") return null
  const input = event.input
  if (!input || typeof input !== "object") return null
  const rec = input
  const raw = rec.filePath ?? rec.path
  if (typeof raw !== "string" || raw.length === 0) return null
  // Defensive normalization: expand a leading "~", then resolve relative forms.
  const expanded = raw === "~" || raw.startsWith("~/") ? path.join(os.homedir(), raw.slice(2)) : raw
  const abs = path.resolve(expanded)
  const prefix = NOTES_DIR + path.sep
  if (!abs.startsWith(prefix)) return null
  if (abs.includes(`${path.sep}.git${path.sep}`)) return null
  return abs.slice(prefix.length)
}

/** Commit the given notes-relative paths. Never throws. */
export async function runCommit(relpaths, sessionID, notesDir = NOTES_DIR) {
  try {
    // Dreaming kill-switch: while the marker exists, changes stay uncommitted.
    if (existsSync(path.resolve(notesDir, ".dreaming", "no-capture"))) return
    if (!Array.isArray(relpaths) || relpaths.length === 0) return
    const status = await git(["status", "--porcelain"], notesDir)
    if (!status.trim()) return // nothing to commit
    const suffix = sessionID.includes("ses_") ? ` [ses ${sessionID.split("ses_")[1].slice(0, 8)}]` : ""
    const msg =
      relpaths.length === 1
        ? `auto: ${relpaths[0]}${suffix}`
        : `auto: ${relpaths[0]} (+${relpaths.length - 1} more)${suffix}`
    await git(["add", "-A"], notesDir)
    await git(["commit", "--no-verify", "-m", msg], notesDir)
  } catch {
    // best-effort only
  }
}

// `Plugin` is imported dynamically so the module stays importable without the
// host's dependency graph. See the fallback note at the top of this file.
let Plugin = undefined
let define = (o) => o
try {
  ;({ Plugin } = await import("@opencode/plugin"))
  define = Plugin.define
} catch {
  // test/plain-node fallback: identity define
}

export default define({
  id: "topic-notes.git-capture",
  description: "Auto-commit notes-archive writes to git after each successful write/edit.",
  async setup(ctx) {
    // Per-session pending relative paths + debounce timer.
    const pending = new Map()
    const timers = new Map()

    const flush = async (sessionID) => {
      const timer = timers.get(sessionID)
      if (timer) {
        clearTimeout(timer)
        timers.delete(sessionID)
      }
      const paths = pending.get(sessionID)
      pending.delete(sessionID)
      if (!paths || paths.size === 0) return
      await runCommit([...paths], sessionID)
    }

    const registration = await ctx.tool.hook("execute.after", async (event) => {
      try {
        const rel = matchNoteWrite(event)
        if (!rel) return
        const sessionID = event.sessionID
        let set = pending.get(sessionID)
        if (!set) {
          set = new Set()
          pending.set(sessionID, set)
        }
        set.add(rel)
        const existing = timers.get(sessionID)
        if (existing) clearTimeout(existing)
        timers.set(sessionID, setTimeout(() => void flush(sessionID), DEBOUNCE_MS))
      } catch {
        // never throw into the host
      }
    })

    return async () => {
      for (const [sessionID] of timers) await flush(sessionID)
      timers.clear()
      pending.clear()
      await registration.dispose()
    }
  },
})
