# topic-notes plugins (OpenCode)

Two small OpenCode plugins that make a personal topic-notes archive easier to
work with. They are plain ESM JavaScript, use only the Node.js standard library,
and carry no dependencies.

| Plugin | File | What it does |
| --- | --- | --- |
| `topic-notes.git-capture` | `topic-notes-git-capture.js` | Auto-commits writes/edits inside the notes archive to git, so the archive keeps a fine-grained history. |
| `topic-notes.ambient-recall` | `topic-notes-ambient-recall.js` | Attaches the notes index file to the first substantive prompt of a session, so the model starts with the archive overview in context. |

These are **OpenCode-only** plugins. They are not Claude Code plugins — the
Claude Code artifact of this repository remains the skills pack under
`plugins/skills-pack/`. The two ecosystems have different plugin APIs and are
packaged separately.

## Install

1. Copy the two `.js` files into your OpenCode plugin directory:

   ```
   cp topic-notes-git-capture.js   ~/.config/opencode/plugins/
   cp topic-notes-ambient-recall.js ~/.config/opencode/plugins/
   ```

2. Restart the OpenCode host. OpenCode loads `.js` plugins from that directory;
   TypeScript twins (`.ts`) work there as well, but the files shipped here are
   plain JavaScript so they can also be imported and unit-tested with plain
   `node`.

Both plugins use a graceful import fallback: they try to resolve
`@opencode/plugin` (available inside the OpenCode host) and fall back to an
identity `define` when it cannot be resolved (plain `node`, CI, scripts). The
exported plugin object is plain data, so its shape is identical in both
environments.

## Configuration

| Variable | Default | Meaning |
| --- | --- | --- |
| `TOPIC_NOTES_DIR` | `~/.agents/notes` | Root of the notes archive. Read once at plugin load. |
| `TOPIC_NOTES_INDEX_FILE` | `$TOPIC_NOTES_DIR/README.md` | Index file attached by `topic-notes.ambient-recall`. Converted to a `file://` URI. |

Set them in the environment of the OpenCode process, for example in the shell
profile that launches it:

```sh
export TOPIC_NOTES_DIR="$HOME/.agents/notes"
export TOPIC_NOTES_INDEX_FILE="$TOPIC_NOTES_DIR/README.md"
```

No path is hardcoded in the plugin sources; the defaults are derived from
`os.homedir()` at load time.

## The dreaming kill switch

While the marker file

```
<notes-dir>/.dreaming/no-capture
```

exists, `topic-notes.git-capture` performs **no** commits at all: writes stay in
the working tree, uncommitted. Removing the marker restores capture.

This is how the dreaming workflow takes a quiet snapshot of the archive while
it rewrites, merges, or prunes notes: the marker is raised for the duration of
the dream, then lowered so ordinary capture resumes.

## Interaction with the topic-notes skill

- The skill owns *when* and *how* notes are written; the git-capture plugin
  only records *that* they were written. It never changes note content.
- Commit subjects are `auto: <path> (+N more) [ses <8 chars>]` — the session
  suffix makes it easy to trace a commit back to the session that produced it.
  Named commits (from dreaming, maintenance, or manual work) stay distinct from
  these automated ones because the plugin uses the `auto:` prefix.
- The plugin commits with `--no-verify`, so repository hooks do not slow down or
  block capture. It is best-effort: any git failure is swallowed silently.
- Writes are debounced per session (roughly two seconds) and grouped into a
  single commit.
- The ambient-recall plugin attaches the index only to the *first substantive*
  prompt of a session. Trivial prompts (greetings, "ok", "thanks", …) are
  skipped, and an index entry that is already attached is not duplicated.

## Tests

The plugins ship with a dependency-free `node:test` suite that imports the
plugin modules directly:

```sh
cd plugins/topic-notes
node --test test.mjs
```

No build step, no `npm install`. The suite creates throwaway git repositories
inside a temporary directory and never touches a real notes archive.

## Layout

```
plugins/topic-notes/
  README.md
  topic-notes-git-capture.js
  topic-notes-ambient-recall.js
  test.mjs
```
