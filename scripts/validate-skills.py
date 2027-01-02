#!/usr/bin/env python3
"""Validate the portable skills under ``skills/``.

Every direct subdirectory of ``skills/`` that contains a ``SKILL.md`` is a
skill. This script checks the rules that every published skill must satisfy:

* the directory name is lowercase kebab-case, 1-64 characters;
* the skill directory contains no symlinks (files, directories, or broken
  links) anywhere under it;
* ``SKILL.md`` starts and ends its frontmatter with ``---`` fences;
* the frontmatter has a scalar ``name`` and a scalar ``description``;
* ``name`` equals the directory name;
* ``description`` is non-empty and at most 1024 characters.

The frontmatter parser is deliberately minimal: it reads flat ``key: value``
scalars only and never tries to be a general YAML parser. Nested maps, lists,
and block scalars are ignored rather than mis-parsed.

Standard library only. Deterministic: the same tree always produces the same
report, sorted by path. Writes nothing.

Usage::

    python3 scripts/validate-skills.py
    python3 scripts/validate-skills.py --check
"""

from __future__ import annotations

import argparse
import re
import sys
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parent.parent
SOURCE_DIR = REPO_ROOT / "skills"

SKILL_FILENAME = "SKILL.md"
FRONTMATTER_FENCE = "---"

SKILL_ID_PATTERN = re.compile(r"^[a-z0-9]+(?:-[a-z0-9]+)*$")
MAX_ID_LENGTH = 64
MAX_DESCRIPTION_LENGTH = 1024


def parse_args(argv: list[str] | None = None) -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        description="Validate the skills under skills/.",
    )
    parser.add_argument(
        "--check",
        action="store_true",
        help=(
            "Exit non-zero when a skill violates the rules. "
            "This is the default behaviour and writes nothing."
        ),
    )
    parser.add_argument(
        "--source",
        type=Path,
        default=SOURCE_DIR,
        help=f"Source skills directory (default: {SOURCE_DIR}).",
    )
    return parser.parse_args(argv)


def parse_frontmatter(text: str) -> tuple[dict[str, str], list[str]]:
    """Parse the leading frontmatter block of a skill file.

    Returns a tuple of (fields, problems). ``fields`` holds flat scalar
    ``key: value`` pairs only. ``problems`` holds human-readable descriptions
    of structural problems found while parsing.
    """
    problems: list[str] = []
    lines = text.splitlines()

    if not lines or lines[0].strip() != FRONTMATTER_FENCE:
        problems.append("frontmatter must start with a '---' fence on the first line")
        return {}, problems

    closing = None
    for index in range(1, len(lines)):
        if lines[index].strip() == FRONTMATTER_FENCE:
            closing = index
            break

    if closing is None:
        problems.append("frontmatter is missing its closing '---' fence")
        return {}, problems

    fields: dict[str, str] = {}
    for line in lines[1:closing]:
        stripped = line.strip()
        if not stripped or stripped.startswith("#"):
            continue
        # Nested maps and lists are not read: only flat scalars are needed.
        if line.startswith((" ", "\t", "-")):
            continue
        if ":" not in stripped:
            continue
        key, _, value = stripped.partition(":")
        key = key.strip()
        value = value.strip()
        if len(value) >= 2 and value[0] == value[-1] and value[0] in ("'", '"'):
            value = value[1:-1]
        if key:
            fields.setdefault(key, value)

    return fields, problems


def iter_symlinks(root: Path) -> list[Path]:
    """Return every symlink under ``root``, sorted, without following links."""
    found: list[Path] = []
    for path in sorted(root.rglob("*")):
        if path.is_symlink():
            found.append(path)
    return found


def validate_skill(skill_dir: Path) -> list[str]:
    """Return a list of problems for one skill directory (empty when valid)."""
    problems: list[str] = []
    skill_id = skill_dir.name

    if skill_dir.is_symlink():
        return [
            f"'{skill_id}' is a symlink; skill directories must contain portable real files"
        ]

    if not SKILL_ID_PATTERN.fullmatch(skill_id):
        problems.append(
            f"directory name '{skill_id}' is not lowercase kebab-case "
            "(allowed: a-z, 0-9, and single hyphens between groups)"
        )
    if not 1 <= len(skill_id) <= MAX_ID_LENGTH:
        problems.append(
            f"directory name '{skill_id}' is {len(skill_id)} characters; "
            f"it must be 1-{MAX_ID_LENGTH} characters"
        )

    for link in iter_symlinks(skill_dir):
        problems.append(
            f"'{link.relative_to(skill_dir).as_posix()}' is a symlink; "
            "skill files must be real files so the published package is portable"
        )

    skill_file = skill_dir / SKILL_FILENAME
    if skill_file.is_symlink():
        problems.append(f"'{SKILL_FILENAME}' is a symlink; it must be a real file")
        return problems

    if not skill_file.is_file():
        problems.append(f"'{SKILL_FILENAME}' is missing")
        return problems

    text = skill_file.read_text(encoding="utf-8")
    fields, parse_problems = parse_frontmatter(text)
    for problem in parse_problems:
        problems.append(problem)

    name = fields.get("name", "")
    if not name:
        problems.append("frontmatter is missing a 'name' field")
    elif name != skill_id:
        problems.append(
            f"frontmatter 'name' is '{name}' but the directory is '{skill_id}'; "
            "they must be identical"
        )
    elif not SKILL_ID_PATTERN.fullmatch(name):
        problems.append(
            f"frontmatter 'name' '{name}' is not lowercase kebab-case"
        )

    description = fields.get("description", "")
    if not description:
        problems.append("frontmatter is missing a 'description' field")
    elif description.startswith(("|", ">")):
        problems.append(
            "frontmatter 'description' is a YAML block scalar ('|' or '>'); "
            "the generators read flat scalars only, so keep it on one line"
        )
    elif len(description) > MAX_DESCRIPTION_LENGTH:
        problems.append(
            f"frontmatter 'description' is {len(description)} characters; "
            f"it must be at most {MAX_DESCRIPTION_LENGTH}"
        )

    return problems


def collect_skill_dirs(source_dir: Path) -> list[Path]:
    """Return the skill directories under ``source_dir``, sorted by name."""
    return sorted(
        (
            child
            for child in source_dir.iterdir()
            if (child.is_dir() or child.is_symlink())
            and (child / SKILL_FILENAME).exists()
        ),
        key=lambda path: path.name,
    )


def main(argv: list[str] | None = None) -> int:
    args = parse_args(argv)
    source_dir = args.source.resolve()

    if not source_dir.is_dir():
        print(f"error: source directory not found: {source_dir}", file=sys.stderr)
        return 2

    skill_dirs = collect_skill_dirs(source_dir)
    if not skill_dirs:
        print(f"error: no skills found under {source_dir}", file=sys.stderr)
        return 2

    failures = 0
    for skill_dir in skill_dirs:
        problems = validate_skill(skill_dir)
        if not problems:
            continue
        failures += 1
        try:
            relative = skill_dir.relative_to(REPO_ROOT).as_posix()
        except ValueError:
            relative = skill_dir.as_posix()
        print(f"invalid skill: {relative}", file=sys.stderr)
        for problem in problems:
            print(f"    {problem}", file=sys.stderr)

    if failures:
        print(
            f"error: {failures} of {len(skill_dirs)} skill(s) failed validation.",
            file=sys.stderr,
        )
        return 1

    print(f"ok: {len(skill_dirs)} skill(s) valid.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
