# Starter templates

Generic starter files you can copy into a project.

## Contents

- `AGENTS.md` — the cross-harness convention, read by Codex CLI and others.
- `CLAUDE.md` — the Claude Code convention.
- `GEMINI.md` — the Gemini CLI convention.

## Rules

These are deliberately generic. They describe the shape of a project and how an
agent should work in it, and nothing else.

- No personal details, project names, or machine-specific paths.
- No credentials, tokens, or private URLs of any kind.
- Prefer short, checkable statements over prose.
- Keep the three files consistent: `CLAUDE.md` and `GEMINI.md` are thin
  variants of `AGENTS.md`, not separate documents.

Copy a template into a project rather than editing it in place — these files
are meant to be a starting point for someone else's repository.

See `docs/structure.md` for the ownership rules.
