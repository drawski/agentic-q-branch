#!/usr/bin/env python3
"""Scaffold a topic-notes archive so a fresh install works out of the box.

Idempotent initializer for the notes archive used by the `topic-notes` skill
and its Dreaming mode. It creates only what is missing and never overwrites
existing content: every path is reported as `created:` or `exists:`.

Scaffolded artifacts:
  * `.git/`          — the archive is a git repo (dream commits are the restore
                      points, so the archive must be versioned);
  * `.gitignore`    — keeps `.dreaming/` (machine state) out of history;
  * `dreams.md`      — the human surface of the dreaming automation;
  * `README.md`      — the archive index (with a `dreams.md` index line);
  * `.dreaming/state.json` — machine state consumed by `dream-score.mjs`.

Usage:
    python3 dream-init.py [--notes-dir DIR]

`--notes-dir` defaults to `~/.agents/notes` (the skill's own convention) and
running it there is the intended first-run behaviour: the scaffold is
idempotent and non-destructive, so it only ever adds what is missing. The
directory is created if absent. Exit 0 on success; exit 1 with a stderr
message if the notes dir cannot be used as a directory.
"""
import argparse
import json
import os
import subprocess
import sys
from pathlib import Path

DEFAULT_NOTES_DIR = os.path.expanduser("~/.agents/notes")

DREAMS_MD = """# Dreams — dreaming journal

Human surface of the topic-notes dreaming automation. The queue is re-derived by `dream-score.mjs` per scan; machine state lives in gitignored `.dreaming/`; run reports live outside the archive.

## Inbox (awaiting human)

Nothing pending.

## Dream log

No dreams recorded.
"""

README_MD = """# Notes

## Index

Notes grouped by topic area; one line per note or topic, in lowercase-kebab
slug order within each section.

"""

DREAMS_INDEX_LINE = (
    "- [dreams](dreams.md) — dreaming journal: Inbox = escalations, "
    "Dream log = one line per dream with restore blob SHA"
)

GITIGNORE_ENTRY = ".dreaming/"

STATE_JSON = {"schema": 1, "lastDreamedAt": {}, "skippedStreak": {}}


class Report:
    """Collects `created:` / `exists:` lines in scaffold order."""

    def __init__(self):
        self.lines = []

    def add(self, status, path, note=None):
        line = f"{status}: {path}"
        if note:
            line += f" ({note})"
        self.lines.append(line)

    def created(self, path, note=None):
        self.add("created", path, note)

    def exists(self, path, note=None):
        self.add("exists", path, note)

    def flush(self):
        for line in self.lines:
            print(line)


def ensure_git(notes_dir, report):
    """Create the git repo if missing; never touch an existing one."""
    git_dir = notes_dir / ".git"
    if git_dir.exists():
        report.exists(git_dir)
        return
    try:
        subprocess.run(
            ["git", "init", "-q"],
            cwd=str(notes_dir),
            check=True,
            capture_output=True,
            text=True,
        )
    except FileNotFoundError:
        raise SystemExit("dream-init: error: git executable not found")
    except subprocess.CalledProcessError as exc:
        detail = (exc.stderr or "").strip() or f"exit code {exc.returncode}"
        raise SystemExit(f"dream-init: error: git init failed: {detail}")
    report.created(git_dir)


def ensure_gitignore(notes_dir, report):
    """Ensure a `.dreaming/` line exists; keep every existing line verbatim."""
    path = notes_dir / ".gitignore"
    if not path.exists():
        path.write_text(GITIGNORE_ENTRY + "\n", encoding="utf-8")
        report.created(path)
        return
    text = path.read_text(encoding="utf-8")
    for line in text.splitlines():
        if line.strip() == GITIGNORE_ENTRY:
            report.exists(path)
            return
    prefix = "" if text.endswith("\n") or text == "" else "\n"
    with path.open("a", encoding="utf-8") as fh:
        fh.write(f"{prefix}{GITIGNORE_ENTRY}\n")
    report.exists(path, "appended .dreaming/ entry")


def ensure_dreams_md(notes_dir, report):
    """Create the dreaming journal if absent; never rewrite an existing one."""
    path = notes_dir / "dreams.md"
    if path.exists():
        report.exists(path)
        return
    path.write_text(DREAMS_MD, encoding="utf-8")
    report.created(path)


def readme_references_dreams(text):
    """True if any line already references `dreams.md`."""
    return any("dreams.md" in line for line in text.splitlines())


def insert_index_line(text):
    """Insert the dreams index line under the `## Index` section.

    The line goes at the end of the Index section — just before the next
    heading of any level, or at end of file when the Index section runs to the
    end. A README without an `## Index` header gets the line at end of file.
    """
    lines = text.split("\n")
    start = None
    for i, line in enumerate(lines):
        if line.strip().lower().startswith("## index"):
            start = i
            break
    if start is None:
        end = len(lines)
    else:
        end = len(lines)
        for j in range(start + 1, len(lines)):
            if lines[j].startswith("#"):
                end = j
                break
    block = lines[start + 1:end] if start is not None else []
    while block and block[0].strip() == "":
        block.pop(0)
    while block and block[-1].strip() == "":
        block.pop()
    new_block = block + [DREAMS_INDEX_LINE]
    if start is None:
        tail = lines
        while tail and tail[-1].strip() == "":
            tail.pop()
        return "\n".join(tail + ["", DREAMS_INDEX_LINE]) + "\n"
    head = lines[:start + 1]
    rebuilt = head + ([""] if head[-1].strip() != "" else []) + new_block
    rest = lines[end:]
    while rest and rest[0].strip() == "":
        rest.pop(0)
    if rest:
        rebuilt += [""] + rest
    text_out = "\n".join(rebuilt)
    if not text_out.endswith("\n"):
        text_out += "\n"
    return text_out


def ensure_readme(notes_dir, report):
    """Create a minimal index, or append the dreams index line if missing."""
    path = notes_dir / "README.md"
    if not path.exists():
        # The new index already carries the dreams line, so a later run is a
        # no-op instead of appending the line a second time.
        path.write_text(README_MD + DREAMS_INDEX_LINE + "\n", encoding="utf-8")
        report.created(path)
        return
    text = path.read_text(encoding="utf-8")
    if readme_references_dreams(text):
        report.exists(path)
        return
    path.write_text(insert_index_line(text), encoding="utf-8")
    report.exists(path, "appended dreams index line")


def ensure_state_json(notes_dir, report):
    """Create the scorer state file if absent; never overwrite existing state."""
    dreaming = notes_dir / ".dreaming"
    path = dreaming / "state.json"
    if path.exists():
        report.exists(path)
        return
    dreaming.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(STATE_JSON, indent=2) + "\n", encoding="utf-8")
    report.created(path)


def print_next_steps(notes_dir):
    print()
    print("=" * 78)
    print("Next steps")
    print("=" * 78)
    print(f"  1. Score the archive (per-topic candidacy, 0..1):")
    print(f"     node dream-score.mjs --notes-dir {notes_dir} "
          f"--state {notes_dir}/.dreaming/state.json --json")
    print("  2. To enable the nightly cycle, ask your agent to create the "
          "dreaming automation per the skill's references/nightly-cycle.md")


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("--notes-dir", default=DEFAULT_NOTES_DIR,
                    help=f"notes archive directory (default: {DEFAULT_NOTES_DIR})")
    args = ap.parse_args(argv)

    notes_dir = Path(os.path.expanduser(args.notes_dir)).absolute()
    try:
        notes_dir.mkdir(parents=True, exist_ok=True)
    except OSError as exc:
        sys.stderr.write(f"dream-init: error: cannot create notes dir "
                         f"{notes_dir}: {exc.strerror or exc}\n")
        return 1
    if not notes_dir.is_dir():
        sys.stderr.write(f"dream-init: error: notes-dir is not a directory: "
                         f"{notes_dir}\n")
        return 1
    report = Report()
    print(f"notes-dir: {notes_dir}")
    print()

    ensure_git(notes_dir, report)
    ensure_gitignore(notes_dir, report)
    ensure_dreams_md(notes_dir, report)
    ensure_readme(notes_dir, report)
    ensure_state_json(notes_dir, report)

    report.flush()
    print_next_steps(notes_dir)
    return 0


if __name__ == "__main__":
    sys.exit(main())
