#!/usr/bin/env python3
"""Sync portable skills from ``skills/`` into the Claude Code plugin.

The source of truth for every skill in this repository is ``skills/<id>/SKILL.md``.
This script mirrors those skills into ``plugins/skills-pack/skills/`` so the Claude
Code plugin ships the same content.

Behaviour:

* Generated copies are **replaced** wholesale; hand edits in the plugin copy are lost.
* Files under ``plugins/skills-pack/skills/`` that have no source counterpart are
  removed, so a renamed or deleted skill does not linger.
* Everything else in the plugin (manifest, other components) is left untouched.

Standard library only. Deterministic: the same inputs always produce the same
output, byte for byte.

Usage::

    python3 scripts/sync-skills-pack.py            # write generated copies
    python3 scripts/sync-skills-pack.py --check    # fail if out of date
    python3 scripts/sync-skills-pack.py --dry-run  # report what would change
"""

from __future__ import annotations

import argparse
import filecmp
import shutil
import sys
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parent.parent
SOURCE_DIR = REPO_ROOT / "skills"
PACK_SKILLS_DIR = REPO_ROOT / "plugins" / "skills-pack" / "skills"

SKILL_FILENAME = "SKILL.md"
SKIP_DIR_NAMES = {"__pycache__"}
SKIP_FILE_NAMES = {".DS_Store"}
SKIP_FILE_SUFFIXES = {".pyc"}


def is_publishable(path: Path) -> bool:
    """False for interpreter caches and OS junk that must not be published."""
    return not (
        any(part in SKIP_DIR_NAMES for part in path.parts)
        or path.name in SKIP_FILE_NAMES
        or path.suffix in SKIP_FILE_SUFFIXES
    )


def parse_args(argv: list[str] | None = None) -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        description="Sync skills/ into plugins/skills-pack/skills/.",
    )
    group = parser.add_mutually_exclusive_group()
    group.add_argument(
        "--check",
        action="store_true",
        help="Exit non-zero when the generated copies are out of date. Writes nothing.",
    )
    group.add_argument(
        "--dry-run",
        action="store_true",
        help="Print the planned changes without writing them.",
    )
    parser.add_argument(
        "--source",
        type=Path,
        default=SOURCE_DIR,
        help=f"Source skills directory (default: {SOURCE_DIR}).",
    )
    parser.add_argument(
        "--target",
        type=Path,
        default=PACK_SKILLS_DIR,
        help=f"Generated plugin skills directory (default: {PACK_SKILLS_DIR}).",
    )
    return parser.parse_args(argv)


def collect_skills(source_dir: Path) -> list[Path]:
    """Return the source skill directories, sorted for deterministic output."""
    if not source_dir.is_dir():
        return []
    return sorted(
        child
        for child in source_dir.iterdir()
        if child.is_dir() and (child / SKILL_FILENAME).is_file()
    )


def relative_paths(skill_dir: Path) -> list[Path]:
    """Return every publishable file under a skill directory, relative, sorted.

    Interpreter caches and OS junk (``__pycache__/``, ``*.pyc``,
    ``.DS_Store``) are excluded so a local test run can never leak into the
    published pack copy.
    """
    return sorted(
        (
            path.relative_to(skill_dir)
            for path in skill_dir.rglob("*")
            if path.is_file() and is_publishable(path)
        ),
        key=lambda p: p.as_posix(),
    )


def diff_skill(source_dir: Path, target_dir: Path) -> list[str]:
    """Return a list of human-readable differences between a source and target skill."""
    differences: list[str] = []
    source_files = relative_paths(source_dir)
    target_files = (
        relative_paths(target_dir) if target_dir.is_dir() else []
    )

    for rel in source_files:
        source_file = source_dir / rel
        target_file = target_dir / rel
        if not target_file.is_file():
            differences.append(f"missing: {rel.as_posix()}")
            continue
        if not filecmp.cmp(source_file, target_file, shallow=False):
            differences.append(f"differs: {rel.as_posix()}")

    for rel in target_files:
        if rel not in source_files:
            differences.append(f"extra: {rel.as_posix()}")

    return differences


def copy_skill(source_dir: Path, target_dir: Path) -> None:
    """Replace the target copy of a skill with the source content."""
    if target_dir.exists():
        shutil.rmtree(target_dir)
    target_dir.parent.mkdir(parents=True, exist_ok=True)
    shutil.copytree(
        source_dir,
        target_dir,
        ignore=shutil.ignore_patterns("__pycache__", "*.pyc", ".DS_Store"),
    )


def main(argv: list[str] | None = None) -> int:
    args = parse_args(argv)
    source_dir = args.source.resolve()
    target_dir = args.target.resolve()

    if not source_dir.is_dir():
        print(f"error: source directory not found: {source_dir}", file=sys.stderr)
        return 2

    source_skills = collect_skills(source_dir)
    if not source_skills:
        print(f"error: no skills found under {source_dir}", file=sys.stderr)
        return 2

    plan: list[tuple[Path, Path, list[str]]] = []
    for source_skill in source_skills:
        target_skill = target_dir / source_skill.name
        plan.append((source_skill, target_skill, diff_skill(source_skill, target_skill)))

    known_targets = {target for _, target, _ in plan}
    stale: list[Path] = []
    if target_dir.is_dir():
        for child in sorted(target_dir.iterdir()):
            if child.is_dir() and child not in known_targets:
                stale.append(child)

    changed = [(src, dst, diffs) for src, dst, diffs in plan if diffs]

    if args.check:
        problems = 0
        for _, target, diffs in changed:
            print(f"out of date: {target.relative_to(REPO_ROOT).as_posix()}")
            for diff in diffs:
                print(f"    {diff}")
            problems += 1
        for child in stale:
            print(
                "stale: "
                f"{child.relative_to(REPO_ROOT).as_posix()} (no source skill)"
            )
            problems += 1
        if problems:
            print(
                f"error: {problems} generated skill(s) out of date. "
                "Run scripts/sync-skills-pack.py and commit the result.",
                file=sys.stderr,
            )
            return 1
        print(f"ok: {len(source_skills)} skill(s) in sync.")
        return 0

    if args.dry_run:
        for source_skill, target_skill, diffs in changed:
            print(f"would update: {target_skill.relative_to(REPO_ROOT).as_posix()}")
            for diff in diffs:
                print(f"    {diff}")
        for child in stale:
            print(f"would remove: {child.relative_to(REPO_ROOT).as_posix()}")
        print(f"dry run: {len(changed)} update(s), {len(stale)} removal(s).")
        return 0

    for source_skill, target_skill, _ in changed:
        copy_skill(source_skill, target_skill)
        print(f"updated: {target_skill.relative_to(REPO_ROOT).as_posix()}")

    for child in stale:
        shutil.rmtree(child)
        print(f"removed: {child.relative_to(REPO_ROOT).as_posix()}")

    print(
        f"done: {len(source_skills)} skill(s) synced "
        f"({len(changed)} updated, {len(stale)} removed)."
    )
    return 0


if __name__ == "__main__":
    sys.exit(main())
