# agentic-q-branch

Portable agent skills, Claude Code plugins, and harness templates, published for
install into OpenCode, Claude Code, Codex, Gemini CLI, skills.sh-compatible
agents, and anything else that understands the Agent Skills format.

Skills are written once in `skills/` and repackaged per harness. See
[docs/structure.md](docs/structure.md) for the ownership and naming rules.

## Repository layout

```text
skills/                          Source of truth for every skill
├── <skill-id>/                   One portable skill (SKILL.md + support files)
plugins/
├── skills-pack/                 Claude Code plugin
│   ├── .claude-plugin/
│   │   └── plugin.json          Plugin manifest (hand-maintained)
│   └── skills/                  Generated copies of skills/
└── topic-notes/                 OpenCode companion plugins (hand-maintained)
catalogs/
├── index.json                   OpenCode HTTP catalog (generated)
└── README.md                    How the catalog is produced
harness/
├── opencode/                    OpenCode presets and examples
├── agents/                      Portable agent definitions
├── commands/                    Portable slash commands
├── templates/                   Starter templates (AGENTS/CLAUDE/GEMINI .md)
└── mcp/                         Portable MCP server configs
docs/structure.md                Ownership and naming rules
scripts/
├── bump-version.py                manifests + generated artifacts
├── validate-skills.py             skill names and frontmatter checks
├── sync-skills-pack.py           skills/ -> plugins/skills-pack/skills/
└── generate-opencode-catalog.py  skills/ -> catalogs/index.json
.claude-plugin/marketplace.json  Claude Code marketplace manifest
```

`skills/` is the source of truth. Everything under
`plugins/skills-pack/skills/` and `catalogs/index.json` is generated from it
and is committed so the repository works without a build step.

## Use, contribute, maintain

- **Use:** install from the marketplace, OpenCode catalog, skills.sh, or a
  cloned `skills/` directory.
- **Contribute:** fork or clone the repository, edit source files, run the
  checks, and open a pull request.
- **Maintain:** merge reviewed changes, run the version bump command, push
  `main`, and let GitHub Actions publish the catalog.

See [CONTRIBUTING.md](CONTRIBUTING.md) for the complete contributor and release
workflow.

## Install

### Claude Code (marketplace)

Add the marketplace, then install the plugin:

```bash
claude plugin marketplace add drawski/agentic-q-branch
claude plugin install skills-pack@drawski-agentic-q
```

To update after a new release:

```bash
claude plugin marketplace update drawski-agentic-q
claude plugin update skills-pack@drawski-agentic-q
```

Working from a local clone instead of the hosted marketplace:

```bash
claude plugin marketplace add ./path/to/agentic-q
claude plugin install skills-pack@drawski-agentic-q
```

### OpenCode (skills)

Point OpenCode at a local clone:

```jsonc
{
  "$schema": "https://opencode.ai/config.json",
  "skills": ["../agentic-q/skills"]
}
```

Or at the published HTTP catalog (enable GitHub Pages for this repository first):

```jsonc
{
  "$schema": "https://opencode.ai/config.json",
  "skills": ["https://drawski.github.io/agentic-q-branch/catalogs/"]
}
```

OpenCode loads a skill when the model finds it relevant; you can also request
one directly with `@skill-id`, for example `@repo-maintenance`.

### OpenCode (companion plugins)

Optional, OpenCode-only. `plugins/topic-notes/` ships two plain-ESM plugins:
ambient index injection and git history capture with the dreaming kill-switch.
Copy the `.js` files into `~/.config/opencode/plugins/` and restart the host.
Configuration is via `TOPIC_NOTES_DIR` / `TOPIC_NOTES_INDEX_FILE`; see
`plugins/topic-notes/README.md`.

### OpenCode (npm plugins)

Not published yet. The intent is to ship the same skills as npm packages so
`opencode` can install them without a clone:

```bash
npm install -g @drawski/skills-pack
```

This is planned, not available. Until then use the skills catalog above.

### skills.sh

skills.sh installs from a git repository. Skills in this repository follow the
Agent Skills layout, so a skill can be installed directly:

```bash
npx skills add drawski/agentic-q-branch
```

To install a single skill, name it explicitly:

```bash
npx skills add drawski/agentic-q-branch --skill repo-maintenance
```

### Codex CLI and Gemini CLI

Both read a project-level instruction file. Copy the matching starter template
into the project you want the agent to work in:

```bash
cp harness/templates/AGENTS.md  ./AGENTS.md    # Codex CLI
cp harness/templates/GEMINI.md ./GEMINI.md    # Gemini CLI
cp harness/templates/CLAUDE.md ./CLAUDE.md    # Claude Code
```

Then edit the copy for that project. The templates are deliberately generic.

### Plain git

Clone or vendor the directory:

```bash
git clone https://github.com/drawski/agentic-q-branch.git
```

Point any harness at `skills/`, or copy a skill directory into your own
`.claude/skills/`, `.opencode/skills/`, or `.agents/skills/` directory.

Symlinking a local skill into `~/.agents/skills/` is an optional developer-only
live-edit technique. It is not needed to install or use published skills.

## Maintain

After changing anything under `skills/`, bump the release version. This updates
the manifests and regenerates both derived artifacts:

```bash
python3 scripts/bump-version.py 0.3.0  # replace with the next version
```

Verify they are current without writing:

```bash
python3 scripts/sync-skills-pack.py --check
python3 scripts/generate-opencode-catalog.py --check
```

Both scripts use only the Python standard library.

Generated artifacts are committed by the maintainer. CI regenerates them and
fails when the working tree becomes dirty; it never commits on your behalf.

Pushing `main` runs validation and publishes the GitHub Pages catalog. Tags
matching `v*` also run the release workflow, but are optional. Pages must be
enabled with **Source: GitHub Actions**.

## License

MIT. See [LICENSE](LICENSE).

Skills are published publicly. Every file under `skills/<skill-id>/` is copied
into the Claude plugin and GitHub Pages catalog. Never put a token, API key,
password, private path, personal identifier, employer-specific example, or a
URL containing a credential into a skill or manifest. Use invented examples.
