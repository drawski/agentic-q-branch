#!/usr/bin/env python3
"""Generate the OpenCode HTTP catalog from ``skills/``.

An OpenCode HTTP catalog is a base URL plus an ``index.json`` file shaped like::

    {
      "skills": [
        {"name": "<skill-id>", "version": "<release-version>", "files": ["SKILL.md"]}
      ]
    }

For each entry OpenCode downloads every listed file from ``<base-url>/<name>/<file>``,
so the catalog must list the same relative paths that exist inside the skill directory.

The generator parses simple YAML frontmatter only: it reads the ``name`` and
``description`` keys from the leading ``---`` block of each ``SKILL.md``. It needs no
third-party YAML parser and no network access.

Standard library only. Deterministic: the same inputs and version always
produce the same output. When ``--version`` is omitted, the plugin manifest
provides the version.

Usage::

    python3 scripts/generate-opencode-catalog.py
    python3 scripts/generate-opencode-catalog.py --check
    python3 scripts/generate-opencode-catalog.py --output catalogs/index.json
"""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parent.parent
SOURCE_DIR = REPO_ROOT / "skills"
DEFAULT_OUTPUT = REPO_ROOT / "catalogs" / "index.json"
PLUGIN_MANIFEST = (
    REPO_ROOT / "plugins" / "skills-pack" / ".claude-plugin" / "plugin.json"
)

SKILL_FILENAME = "SKILL.md"
FRONTMATTER_FENCE = "---"
SKIP_DIR_NAMES = {"__pycache__"}
SKIP_FILE_NAMES = {".DS_Store"}
SKIP_FILE_SUFFIXES = {".pyc"}


def is_publishable(path: Path) -> bool:
    """False for interpreter caches and OS junk that must not be listed.

    A published ``files`` entry must exist for every consumer; local
    ``__pycache__`` directories are gitignored and would 404 on download.
    """
    return not (
        any(part in SKIP_DIR_NAMES for part in path.parts)
        or path.name in SKIP_FILE_NAMES
        or path.suffix in SKIP_FILE_SUFFIXES
    )


def parse_args(argv: list[str] | None = None) -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        description="Generate the OpenCode HTTP catalog index from skills/.",
    )
    parser.add_argument(
        "--version",
        help=(
            "Version string recorded for every catalog entry. "
            "Defaults to the version in the Claude plugin manifest."
        ),
    )
    parser.add_argument(
        "--output",
        type=Path,
        default=DEFAULT_OUTPUT,
        help=f"Output file (default: {DEFAULT_OUTPUT}).",
    )
    parser.add_argument(
        "--source",
        type=Path,
        default=SOURCE_DIR,
        help=f"Source skills directory (default: {SOURCE_DIR}).",
    )
    parser.add_argument(
        "--check",
        action="store_true",
        help="Exit non-zero when the output differs from the generated result. Writes nothing.",
    )
    return parser.parse_args(argv)


def parse_frontmatter(text: str) -> dict[str, str]:
    """Extract simple ``key: value`` pairs from the leading YAML frontmatter block.

    Only flat scalar keys are read. Nested maps, lists, and block scalars are
    ignored: the catalog needs just ``name`` and ``description``.
    """
    lines = text.splitlines()
    if not lines or lines[0].strip() != FRONTMATTER_FENCE:
        return {}

    fields: dict[str, str] = {}
    in_block = False
    for line in lines[1:]:
        stripped = line.strip()
        if stripped == FRONTMATTER_FENCE:
            break
        if not stripped or stripped.startswith("#"):
            continue
        # Skip nested and list content: the generator only reads flat scalars.
        if line.startswith((" ", "\t", "-")):
            in_block = True
            continue
        in_block = False
        if ":" not in stripped:
            continue
        key, _, value = stripped.partition(":")
        key = key.strip()
        value = value.strip()
        if value.startswith(("'", '"')) and value.endswith(("'", '"')) and len(value) > 1:
            value = value[1:-1]
        if key and value:
            fields.setdefault(key, value)
    return fields


def skill_id(skill_dir: Path) -> str:
    """Return the catalog entry name for a skill directory."""
    return skill_dir.name


def collect_entries(source_dir: Path, version: str) -> list[dict[str, object]]:
    """Build the catalog entries, one per skill directory, in sorted order."""
    entries: list[dict[str, object]] = []
    for skill_dir in sorted(
        child
        for child in source_dir.iterdir()
        if child.is_dir() and (child / SKILL_FILENAME).is_file()
    ):
        skill_text = (skill_dir / SKILL_FILENAME).read_text(encoding="utf-8")
        frontmatter = parse_frontmatter(skill_text)

        name = skill_id(skill_dir)
        declared = frontmatter.get("name", name)
        if declared != name:
            print(
                f"warning: {skill_dir.relative_to(REPO_ROOT).as_posix()}/SKILL.md "
                f"declares name '{declared}' but the directory is '{name}'; "
                "using the directory name.",
                file=sys.stderr,
            )

        files = sorted(
            (
                path.relative_to(skill_dir).as_posix()
                for path in skill_dir.rglob("*")
                if path.is_file() and is_publishable(path)
            )
        )
        if not files:
            continue

        entries.append({"name": name, "version": version, "files": files})
    return entries


def render(entries: list[dict[str, object]]) -> str:
    """Render the catalog as deterministic, human-diffable JSON text."""
    payload = {"skills": entries}
    return json.dumps(payload, indent=2, ensure_ascii=False) + "\n"


def main(argv: list[str] | None = None) -> int:
    args = parse_args(argv)
    source_dir = args.source.resolve()
    output_path = args.output.resolve()
    version = args.version

    if version is None:
        if not PLUGIN_MANIFEST.is_file():
            print(
                f"error: --version is required when {PLUGIN_MANIFEST} is missing",
                file=sys.stderr,
            )
            return 2
        try:
            manifest = json.loads(PLUGIN_MANIFEST.read_text(encoding="utf-8"))
            version = manifest["version"]
        except (KeyError, TypeError, json.JSONDecodeError) as exc:
            print(
                f"error: could not read a version from {PLUGIN_MANIFEST}: {exc}",
                file=sys.stderr,
            )
            return 2
        if not isinstance(version, str) or not version:
            print(
                f"error: {PLUGIN_MANIFEST} has no non-empty string version",
                file=sys.stderr,
            )
            return 2

    if not source_dir.is_dir():
        print(f"error: source directory not found: {source_dir}", file=sys.stderr)
        return 2

    entries = collect_entries(source_dir, version)
    if not entries:
        print(f"error: no skills found under {source_dir}", file=sys.stderr)
        return 2

    rendered = render(entries)

    if args.check:
        if not output_path.is_file():
            print(
                f"error: catalog missing: {output_path.relative_to(REPO_ROOT).as_posix()}",
                file=sys.stderr,
            )
            return 1
        current = output_path.read_text(encoding="utf-8")
        if current != rendered:
            print(
                f"error: catalog out of date: {output_path.relative_to(REPO_ROOT).as_posix()}. "
                "Re-run scripts/generate-opencode-catalog.py and commit the result.",
                file=sys.stderr,
            )
            return 1
        print(f"ok: catalog up to date ({len(entries)} skill(s)).")
        return 0

    output_path.parent.mkdir(parents=True, exist_ok=True)
    output_path.write_text(rendered, encoding="utf-8")
    print(
        f"wrote: {output_path.relative_to(REPO_ROOT).as_posix()} "
        f"({len(entries)} skill(s), version {version})."
    )
    return 0


if __name__ == "__main__":
    sys.exit(main())
