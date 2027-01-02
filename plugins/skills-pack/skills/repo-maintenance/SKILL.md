---
name: repo-maintenance
description: Maintain this agentic-q-branch repository - add or update portable skills, Claude Code plugin manifests, the OpenCode HTTP catalog, and harness templates. Use when working in this repo on skills/, plugins/skills-pack/, catalogs/, harness/, or scripts/.
license: MIT
metadata:
  author: drawski
---

# Repository maintenance

`skills/` is the single source of truth for every skill in this repository. Everything under `plugins/skills-pack/skills/`, `catalogs/index.json`, and the Skills block between the generated markers in `README.md` is generated from it and must never be edited by hand.

## Layout at a glance

| Path | Role | Edit by hand? |
| --- | --- | --- |
| `skills/<skill-id>/SKILL.md` | Source of truth for a skill | Yes |
| `plugins/skills-pack/` | Claude Code plugin: manifest plus generated skill copies | Manifest only |
| `catalogs/index.json` | OpenCode HTTP catalog index | No, generated |
| `README.md` Skills block | Human-facing skills catalog between markers | No, generated; the rest of the file is hand-maintained |
| `harness/` | Per-harness presets and starter templates | Yes |
| `scripts/` | Python generator/sync tools | Yes |
| `docs/structure.md` | Ownership and naming rules | Yes |

## Adding a skill

1. Create `skills/<skill-id>/SKILL.md`.
2. Frontmatter must have these required scalar keys:
   - `name`: lowercase kebab-case, 1-64 chars, no consecutive hyphens, and equal to the directory name.
   - `description`: one sentence, non-empty, saying what the skill does and when to use it. This is the only text a model sees before loading the skill, so include the trigger words.
   - `license` and `metadata` are optional. Keep `metadata.author` to `drawski`.
3. `license` and `metadata` are optional. A skill may encode a personal workflow
   when that is its purpose, but examples must not contain personal facts,
   employer identifiers, credentials, private paths, or private URLs.
4. Keep supporting files beside `SKILL.md` in `scripts/`, `references/`, or
   `assets/` subdirectories, and reference them with paths relative to the
   skill directory. Do not use symlinks inside a skill.
5. Bump the release version and regenerate the derived artifacts:

```bash
python3 scripts/bump-version.py 0.3.0  # replace with the next version
```

6. Verify nothing drifted:

```bash
python3 -m compileall -q scripts/
python3 scripts/validate-skills.py
python3 scripts/sync-skills-pack.py --check
python3 scripts/generate-opencode-catalog.py --check
python3 scripts/generate-readme-skills.py --check
```

## Updating a skill

Edit only `skills/<skill-id>/SKILL.md`, then run
`python3 scripts/bump-version.py <next-version>`. The sync script replaces the
generated copy under `plugins/skills-pack/skills/` wholesale, so hand edits
there are lost on the next run. That is deliberate: the plugin copy is a build
artifact.

## Adding or updating a plugin

- The plugin manifest lives at `plugins/skills-pack/.claude-plugin/plugin.json`.
- Keep `name` kebab-case and matching the marketplace entry in `.claude-plugin/marketplace.json`.
- `version` is the plugin version string. Run `scripts/bump-version.py <v>`
  whenever skill content changes so installers pick up the update.
- `metadata.version` in a skill is not authoritative; omit it.
- The `skills` component path must start with `./` and resolve inside the plugin root.
- To add a second plugin, add a directory under `plugins/` with its own manifest and a matching entry in `marketplace.json`. Do not hand-copy skills between plugins; extend the sync script instead.

## Updating catalogs

- `catalogs/index.json` is generated from `skills/`. Regenerate it with
  `scripts/bump-version.py <v>`; the catalog generator reads the plugin version
  when run without `--version`.
- Increment the `version` string in the catalog whenever the files of a skill change. OpenCode caches by version and will not refresh otherwise.
- The generator parses simple YAML frontmatter only. If you need nested structures, keep them out of the `name`/`description` fields the generator reads.

## Updating harness templates

- `harness/opencode/` holds OpenCode presets. `harness/opencode/example.opencode.jsonc` is an example only; users copy it into their own project.
- `harness/templates/` holds generic starter templates (`AGENTS.md`, `CLAUDE.md`, `GEMINI.md`). Keep them generic and free of personal specifics.
- `harness/agents/`, `harness/commands/`, and `harness/mcp/` are scoped placeholders. Only add content when a harness artifact is genuinely portable.

## Local development boundary

Symlinking `~/.agents/skills/<skill-id>` to the repository is an optional
developer-only live-edit shortcut. Consumers should install a published
artifact; contributors may use a clone without a symlink.

## Release discipline

- Generated artifacts are committed by the maintainer. CI regenerates them and fails when the working tree becomes dirty, but it never commits on your behalf.
- The release workflow publishes `catalogs/` to GitHub Pages, so the catalog served over HTTP matches the committed source.
- Pushing `main` is the normal release path; optional `v*` tags also trigger
  the release workflow. Pages must use the GitHub Actions source.

## Checks before you finish

```bash
python3 -m compileall -q scripts/
python3 scripts/validate-skills.py
python3 scripts/sync-skills-pack.py --check
python3 scripts/generate-opencode-catalog.py --check
python3 scripts/generate-readme-skills.py --check
python3 -c "import json,pathlib; [json.loads(p.read_text()) for p in pathlib.Path('.').rglob('*.json')]"
git status --short
```

The last command should list only the files you meant to change. Report the exact paths and the command output you obtained; do not claim success without running them.
