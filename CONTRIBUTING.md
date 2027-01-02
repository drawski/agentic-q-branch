# Contributing

This repository serves three audiences:

- **Consumers** install published skills or copy them into another harness.
- **Contributors** fork or clone the repository, improve skills or harness
  support, and submit pull requests.
- **Maintainers** merge changes, bump versions, and publish the catalog.

Consumers do not need a local clone or a symlink. See the installation matrix in
[README.md](README.md).

## Set up a contribution

```bash
git clone https://github.com/drawski/agentic-q-branch.git
cd agentic-q-branch
python3 scripts/validate-skills.py
python3 scripts/sync-skills-pack.py --check
python3 scripts/generate-opencode-catalog.py --check
python3 scripts/generate-readme-skills.py --check
```

Create a branch, make the smallest focused change, run the checks below, and
open a pull request. Do not edit generated files by hand.

## Add or update a skill

1. Add or edit `skills/<skill-id>/SKILL.md`.
2. Keep the directory name and frontmatter `name` identical, lowercase
   kebab-case, and 1–64 characters.
3. Keep `description` non-empty and at most 1024 characters.
4. Put supporting files beside `SKILL.md` under `scripts/`, `references/`, or
   `assets/`. Every file under `skills/<skill-id>/` is published in the Claude
   plugin and OpenCode catalog.
5. Do not use symlinks inside a skill directory.
6. Personal workflow conventions are allowed when they are the skill's purpose,
   but never publish real names, employer identifiers, ticket IDs, private
   paths, personal data, credentials, or private URLs. Use invented examples.
7. Bump and regenerate everything:

```bash
python3 scripts/bump-version.py 0.3.0  # replace with the next version
```

Use a patch increment for content fixes, a minor increment when adding a skill,
and a major increment for incompatible packaging or installation changes.

## Developer-only live editing

A maintainer or active contributor may symlink one local skill to the clone to
avoid reinstalling it after every edit. This is not a consumer installation
method and is not required for CI or publishing:

```bash
# Replace every `skill-id` below with the real ID.
mv "$HOME/.agents/skills/skill-id" "$HOME/.agents/skills/skill-id.backup"
ln -s "$PWD/skills/skill-id" "$HOME/.agents/skills/skill-id"
```

Reload OpenCode after editing. To stop live editing, remove the symlink and
restore the backup. Keep the backup outside the skills directory so it is not
discovered as a second skill.

## Add or update a plugin

For the existing skills pack, edit
`plugins/skills-pack/.claude-plugin/plugin.json` and the source skill only.
Keep the marketplace entry in `.claude-plugin/marketplace.json` aligned with
the plugin name and source path. A separate code plugin needs its own directory,
manifest, marketplace entry, focused tests, and packaging documentation.

## Required checks

Run these before opening a pull request:

```bash
python3 -m compileall -q scripts/
python3 scripts/validate-skills.py
python3 scripts/sync-skills-pack.py --check
python3 scripts/generate-opencode-catalog.py --check
python3 scripts/generate-readme-skills.py --check
python3 -c "import json,pathlib; [json.loads(p.read_text()) for p in pathlib.Path('.').rglob('*.json')]"
git diff --check
```

If the Claude Code CLI is installed, also run:

```bash
claude plugin validate .
```

The GitHub workflow skips that last command when the CLI is unavailable.

## Release flow

After a maintainer merges to `main`:

1. The validation workflow checks scripts, frontmatter, manifests, and generated
   artifacts.
2. The release workflow regenerates the artifacts and fails if the commit is
   stale.
3. The release workflow publishes `catalogs/` and every skill's files to
   GitHub Pages.

Pushing `main` is the normal release path. A `v*` tag also triggers the release
workflow when a tagged release is useful. Pages must be enabled with **Source:
GitHub Actions**.
