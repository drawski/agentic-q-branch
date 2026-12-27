# Slash commands

Portable command definitions for harnesses that expose slash commands.

## Scope

A command here is a reusable, self-contained task: something an agent can run
without project context, such as "prepare a release" or "audit this repo's
skill set". Commands that need to know about a specific repository belong in
that repository's own commands directory.

## Status

Empty by design. Add a command only when it is portable across harnesses and
does not embed personal or project-specific details.

Command files use Markdown with YAML frontmatter. The frontmatter keys differ per
harness, so prefer the common subset, or split per harness under
`harness/<harness>/`.

See `docs/structure.md` for the ownership rules.
