// topic-notes ambient recall — OpenCode plugin (portable ESM, node stdlib only).
//
// Attaches the topic-notes index file to the first substantive prompt of a
// session, so the model starts with the archive index in context without an
// explicit note lookup.
//
// Portable twin of the machine-local TypeScript plugin. Behaviour is
// identical; the only intentional deviations are:
//   1. path parameterisation (TOPIC_NOTES_INDEX_FILE / NOTES_DIR, no hardcoded
//      user paths)
//   2. the `Plugin.define` import fallback below, so this module can be
//      imported under plain `node --test` where "@opencode/plugin" does not
//      resolve.
//
// Plugin.define fallback: the OpenCode host resolves "@opencode/plugin" and
// provides the real `Plugin.define`. Plain node (tests, scripts) cannot resolve
// that specifier, so we fall back to an identity function that returns the
// plugin object unchanged. The plugin object is plain data either way, so the
// exported shape is identical in both environments.

import os from "node:os"
import path from "node:path"
import { pathToFileURL } from "node:url"

// Notes archive root (override with TOPIC_NOTES_DIR).
export const NOTES_DIR = process.env.TOPIC_NOTES_DIR || path.join(os.homedir(), ".agents", "notes")

// Index file inside the archive (override with TOPIC_NOTES_INDEX_FILE).
export const NOTES_INDEX_FILE =
  process.env.TOPIC_NOTES_INDEX_FILE || path.join(NOTES_DIR, "README.md")

// File URI handed to the host as an attached file.
export const NOTES_INDEX_URI = pathToFileURL(NOTES_INDEX_FILE).href

// Only skip prompts that are plainly social or a short confirmation.
const TRIVIAL_PROMPT = /^(?:hi|hello|hey|greetings|thanks|thank you|thx|ok|okay|sure|yes|yep|no|nope|got it|understood|sounds good)[.!?]*$/iu

/**
 * Attach the notes index to a prompt, once per session.
 *
 * Pure enough to unit test: given an event-like object it mutates
 * `event.prompt.files` in place and returns whether the index was attached.
 */
export function attachNotesIndex(event, indexUri = NOTES_INDEX_URI, handledSessions = new Set()) {
  const text = (event?.prompt?.text ?? "").trim()
  if (!text || TRIVIAL_PROMPT.test(text)) return false
  if (handledSessions.has(event.sessionID)) return false

  handledSessions.add(event.sessionID)
  const prompt = event.prompt
  const files = prompt.files ?? (prompt.files = [])
  if (!files.some((file) => file.uri === indexUri)) {
    files.push({ uri: indexUri })
  }
  return true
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
  id: "topic-notes.ambient-recall",
  description: "Attach the topic-notes index to the first substantive prompt.",
  async setup(ctx) {
    const handledSessions = new Set()
    const registration = await ctx.session.hook("prompt", (event) => {
      attachNotesIndex(event, NOTES_INDEX_URI, handledSessions)
    })

    return async () => {
      handledSessions.clear()
      await registration.dispose()
    }
  },
})
