# Catalogs

This directory holds the machine-readable catalogs that let agents discover the
skills in this repository.

## `index.json` is generated

`index.json` is an OpenCode HTTP catalog index. It is **generated** from `skills/`
by `scripts/generate-opencode-catalog.py` and is committed to the repository so it
can be served statically over HTTP.

Never edit it by hand. A hand edit is silently overwritten on the next generator
run and will fail CI:

```bash
python3 scripts/bump-version.py 0.2.0                    # update manifests and regenerate
python3 scripts/generate-opencode-catalog.py --check      # verify
```

Run `scripts/bump-version.py` with a new release version whenever a skill's files
change. OpenCode caches catalog entries by version and will not re-download a
skill whose version is unchanged.

## Shape

```json
{
  "skills": [
    {
      "name": "repo-maintenance",
      "version": "0.2.0",
      "files": ["SKILL.md"]
    }
  ]
}
```

For an entry named `repo-maintenance`, OpenCode downloads each listed file from
`<base-url>/repo-maintenance/<file>`. The paths must therefore match the layout
of `skills/repo-maintenance/` exactly, and the entry must include `SKILL.md`.

## Serving over HTTP

The release workflow publishes this directory to GitHub Pages. Once Pages is
enabled for the repository, the catalog base URL is:

```
https://drawski.github.io/agentic-q-branch/catalogs/
```

Point OpenCode at it by adding the URL to the `skills` array in `opencode.json`:

```jsonc
{
  "$schema": "https://opencode.ai/config.json",
  "skills": ["https://drawski.github.io/agentic-q-branch/catalogs/"]
}
```

## Adding other catalog formats

Other harnesses consume the same source skills through different formats. Add
new generators under `scripts/`, and keep their outputs in this directory with
a `README.md` note saying the file is generated. See `docs/structure.md` for the
ownership rules.
