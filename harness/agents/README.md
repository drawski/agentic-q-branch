# Agent definitions

Portable agent definitions (subagent-style personas) for harnesses that support
them.

## Scope

This directory is a place for agent definitions that are genuinely portable —
a persona expressed in terms of a role and a task, with no machine-specific
paths, credentials, or project assumptions.

## Status

Empty by design. Only add an agent file here once it works across harnesses
without edits. Until then, keep agent definitions in the project that needs
them.

Agent files use Markdown with YAML frontmatter. The frontmatter keys differ per
harness; keep a definition to the subset that every target harness understands,
or split it into per-harness variants under `harness/<harness>/`.

See `docs/structure.md` for the ownership rules.
