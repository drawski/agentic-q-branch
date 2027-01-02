#!/usr/bin/env python3
"""Tests for dream-init.py — the consumer-facing archive initializer.

Run: python3 -m unittest test_dream_init
All fixtures live in temp dirs; the real notes archive is never touched. The
guard against that lives here (not in the script): every test path is checked
against the current user's real home `.agents/notes` before it is used.
"""
import hashlib
import json
import os
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

HERE = Path(__file__).parent
INIT = HERE / "dream-init.py"

# The real archive must never be written by the test suite.
REAL_ARCHIVE = Path(os.path.expanduser("~/.agents/notes")).resolve()


def assert_not_real_archive(path):
    """Hard guard: no test may ever target the real home archive."""
    resolved = Path(path).resolve()
    try:
        resolved.relative_to(REAL_ARCHIVE)
    except ValueError:
        return resolved
    raise AssertionError(
        f"test tried to write into the real archive: {resolved}")


class TempNotesDir:
    """A temp directory that is guaranteed not to be the real archive."""

    def __init__(self):
        self._tmp = tempfile.TemporaryDirectory()
        self.path = assert_not_real_archive(self._tmp.name)

    def cleanup(self):
        self._tmp.cleanup()


def run_init(*args):
    return subprocess.run(
        [sys.executable, str(INIT), *args],
        capture_output=True, text=True,
    )


def tree_digest(root):
    """Stable digest of a directory tree: relative path -> file digest.

    Uses os.walk on the resolved root so symlinked temp paths (e.g. /var ->
    /private/var on macOS) cannot change the relative keys between runs.
    """
    root = Path(root).resolve()
    entries = {}
    for dirpath, dirnames, filenames in os.walk(root):
        rel_dir = Path(dirpath).resolve().relative_to(root).as_posix()
        rel_dir = "" if rel_dir == "." else rel_dir
        for name in sorted(dirnames):
            key = f"{rel_dir}/{name}/" if rel_dir else f"{name}/"
            entries[key] = "dir"
        for name in sorted(filenames):
            path = Path(dirpath).resolve() / name
            key = f"{rel_dir}/{name}" if rel_dir else name
            entries[key] = hashlib.sha256(path.read_bytes()).hexdigest()
    return entries


class DreamInitTest(unittest.TestCase):
    def setUp(self):
        self.tmp = TempNotesDir()
        self.assertNotEqual(self.tmp.path, REAL_ARCHIVE,
                            "test temp dir must not be the real archive")
        self.dir = assert_not_real_archive(self.tmp.path / "notes")

    def tearDown(self):
        self.tmp.cleanup()

    def init(self, *extra):
        assert_not_real_archive(self.dir)
        args = ["--notes-dir", str(self.dir), *extra]
        result = run_init(*args)
        self.assertEqual(result.returncode, 0, result.stderr)
        return result

    # ---- fresh install ----

    def test_fresh_dir_creates_all_artifacts(self):
        result = self.init()
        self.assertTrue((self.dir / ".git").is_dir(), "no .git created")
        self.assertTrue((self.dir / ".gitignore").is_file())
        self.assertTrue((self.dir / "dreams.md").is_file())
        self.assertTrue((self.dir / "README.md").is_file())
        self.assertTrue((self.dir / ".dreaming" / "state.json").is_file())
        for name in (".git", ".gitignore", "dreams.md", "README.md"):
            self.assertIn(f"created:", result.stdout, name)
            self.assertIn(name, result.stdout, name)

    def test_dreams_md_content(self):
        self.init()
        text = (self.dir / "dreams.md").read_text(encoding="utf-8")
        self.assertIn("# Dreams — dreaming journal", text)
        self.assertIn("## Inbox (awaiting human)", text)
        self.assertIn("Nothing pending.", text)
        self.assertIn("## Dream log", text)
        self.assertIn("No dreams recorded.", text)

    def test_readme_created_with_index_header(self):
        self.init()
        text = (self.dir / "README.md").read_text(encoding="utf-8")
        self.assertIn("# Notes", text)
        self.assertIn("## Index", text)

    def test_gitignore_has_dreaming_entry(self):
        self.init()
        text = (self.dir / ".gitignore").read_text(encoding="utf-8")
        self.assertIn(".dreaming/", text)

    def test_next_steps_mention_score_command(self):
        result = self.init()
        self.assertIn("dream-score.mjs", result.stdout)
        self.assertIn("--notes-dir", result.stdout)
        self.assertIn("--state", result.stdout)
        self.assertIn(str(self.dir), result.stdout)
        self.assertIn("references/nightly-cycle.md", result.stdout)

    # ---- idempotency ----

    def test_second_run_is_all_exists_and_mutates_nothing(self):
        self.init()
        before = tree_digest(self.dir)
        result = self.init()
        after = tree_digest(self.dir)
        self.assertEqual(before, after, "second run mutated the tree")
        self.assertNotIn("created:", result.stdout)
        self.assertIn("exists:", result.stdout)
        for name in (".git", ".gitignore", "dreams.md", "README.md"):
            self.assertIn(f"exists: {self.dir / name}", result.stdout, name)

    # ---- preservation of existing content ----

    def test_existing_dreams_md_preserved_verbatim(self):
        self.dir.mkdir(parents=True)
        original = "# Dreams — dreaming journal\n\n## Dream log\n\n- 2027-01-01 · sample · applied\n"
        (self.dir / "dreams.md").write_text(original, encoding="utf-8")
        self.init()
        self.assertEqual(
            (self.dir / "dreams.md").read_text(encoding="utf-8"), original,
            "existing dreams.md was modified")

    def test_existing_gitignore_lines_preserved(self):
        self.dir.mkdir(parents=True)
        original = ".DS_Store\n*.tmp\n"
        (self.dir / ".gitignore").write_text(original, encoding="utf-8")
        self.init()
        text = (self.dir / ".gitignore").read_text(encoding="utf-8")
        self.assertIn(".DS_Store", text)
        self.assertIn("*.tmp", text)
        self.assertIn(".dreaming/", text)
        self.assertTrue(text.startswith(".DS_Store\n*.tmp\n"),
                        "existing .gitignore lines were not preserved verbatim")

    def test_gitignore_without_trailing_newline_gets_entry(self):
        self.dir.mkdir(parents=True)
        (self.dir / ".gitignore").write_text(".DS_Store", encoding="utf-8")
        self.init()
        text = (self.dir / ".gitignore").read_text(encoding="utf-8")
        self.assertIn(".DS_Store", text)
        self.assertIn(".dreaming/", text)

    # ---- README index line ----

    def test_readme_without_dreams_line_gets_line_under_index(self):
        self.dir.mkdir(parents=True)
        original = "# Notes\n\n## Index\n\n- [other](other.md) — hook\n"
        (self.dir / "README.md").write_text(original, encoding="utf-8")
        self.init()
        text = (self.dir / "README.md").read_text(encoding="utf-8")
        self.assertIn("[other](other.md) — hook", text)
        self.assertIn("- [dreams](dreams.md)", text)
        self.assertIn("restore blob SHA", text)
        lines = text.splitlines()
        idx = lines.index("## Index")
        dreams_at = next(i for i, l in enumerate(lines) if "[dreams](dreams.md)" in l)
        self.assertGreater(dreams_at, idx, "dreams line not under the Index section")

    def test_readme_with_dreams_line_untouched(self):
        self.dir.mkdir(parents=True)
        original = (
            "# Notes\n\n## Index\n\n"
            "- [dreams](dreams.md) — dreaming journal: Inbox = escalations, "
            "Dream log = one line per dream with restore blob SHA\n"
        )
        (self.dir / "README.md").write_text(original, encoding="utf-8")
        self.init()
        self.assertEqual(
            (self.dir / "README.md").read_text(encoding="utf-8"), original,
            "README with an existing dreams line was modified")

    def test_readme_without_index_header_appends_at_end(self):
        self.dir.mkdir(parents=True)
        original = "# Notes\n\nSome prose.\n"
        (self.dir / "README.md").write_text(original, encoding="utf-8")
        self.init()
        text = (self.dir / "README.md").read_text(encoding="utf-8")
        self.assertIn("Some prose.", text)
        self.assertIn("- [dreams](dreams.md)", text)

    # ---- existing git repo ----

    def test_existing_repo_not_reinited(self):
        self.dir.mkdir(parents=True)
        subprocess.run(["git", "init", "-q"], cwd=str(self.dir), check=True)
        subprocess.run(["git", "config", "user.email", "t@example.invalid"],
                       cwd=str(self.dir), check=True)
        subprocess.run(["git", "config", "user.name", "T"],
                       cwd=str(self.dir), check=True)
        (self.dir / "seed.txt").write_text("seed\n", encoding="utf-8")
        subprocess.run(["git", "add", "seed.txt"], cwd=str(self.dir), check=True)
        subprocess.run(["git", "commit", "-q", "-m", "seed"],
                       cwd=str(self.dir), check=True)

        def head():
            return subprocess.run(["git", "rev-parse", "HEAD"], cwd=str(self.dir),
                                  capture_output=True, text=True).stdout.strip()

        def branch():
            return subprocess.run(["git", "rev-parse", "--abbrev-ref", "HEAD"],
                                  cwd=str(self.dir), capture_output=True,
                                  text=True).stdout.strip()

        head_before, branch_before = head(), branch()
        self.init()
        self.assertEqual(head(), head_before, "HEAD changed")
        self.assertEqual(branch(), branch_before, "branch changed")
        # the rest of the scaffold still happened
        self.assertTrue((self.dir / "dreams.md").is_file())
        self.assertTrue((self.dir / "README.md").is_file())
        self.assertTrue((self.dir / ".dreaming" / "state.json").is_file())
        self.assertIn(".dreaming/", (self.dir / ".gitignore").read_text(encoding="utf-8"))

    # ---- state.json ----

    def test_state_json_schema(self):
        self.init()
        data = json.loads((self.dir / ".dreaming" / "state.json").read_text(encoding="utf-8"))
        self.assertEqual(data, {"schema": 1, "lastDreamedAt": {}, "skippedStreak": {}})
        self.assertEqual(data["schema"], 1)
        self.assertEqual(set(data.keys()), {"schema", "lastDreamedAt", "skippedStreak"})
        self.assertEqual(data["lastDreamedAt"], {})
        self.assertEqual(data["skippedStreak"], {})

    def test_existing_state_json_preserved(self):
        self.dir.mkdir(parents=True)
        (self.dir / ".dreaming").mkdir()
        original = '{"schema": 1, "lastDreamedAt": {"x": "2027-01-01"}, "skippedStreak": {}}'
        (self.dir / ".dreaming" / "state.json").write_text(original, encoding="utf-8")
        self.init()
        self.assertEqual(
            (self.dir / ".dreaming" / "state.json").read_text(encoding="utf-8"),
            original, "existing state.json was overwritten")

    # ---- default-style invocation ----

    def test_plain_invocation_scaffolds_everything(self):
        """A plain run against a user archive dir exits 0 and scaffolds all."""
        result = self.init()
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertTrue((self.dir / ".git").is_dir())
        self.assertTrue((self.dir / ".gitignore").is_file())
        self.assertTrue((self.dir / "dreams.md").is_file())
        self.assertTrue((self.dir / "README.md").is_file())
        self.assertTrue((self.dir / ".dreaming" / "state.json").is_file())
        self.assertIn("created:", result.stdout)

    def test_no_allow_real_archive_flag(self):
        """The refusal mechanism was removed; the flag must not exist."""
        result = run_init("--notes-dir", str(self.dir),
                           "--allow-real-archive")
        self.assertNotEqual(result.returncode, 0,
                            "removed flag must not be accepted")
        self.assertIn("unrecognized", result.stderr.lower())


if __name__ == "__main__":
    unittest.main()
