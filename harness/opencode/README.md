# Harness presets

OpenCode-specific configuration that helps an agent use this repository's skills.

## Contents

- `example.opencode.jsonc` — a commented example preset. Copy it into your own
  project as `opencode.jsonc` and adjust the paths.

## What belongs here

- Presets that point OpenCode at this repository's skill sources: a local
  `skills/` path, the HTTP catalog URL, or a cloned plugin directory.
- Short notes on which OpenCode features the preset relies on.

## What does not belong here

- Personal settings, project-specific paths, or anything tied to one machine.
- Skill content. Skills live in `skills/` and are shared by every harness.

See `harness/templates/` for the cross-harness starter files and
`docs/structure.md` for the ownership rules.
