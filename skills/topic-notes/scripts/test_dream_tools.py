#!/usr/bin/env python3
"""Tests for dream-build-candidate.py and dream-verify-deletions.py.

Run: python3 -m unittest test_dream_tools.py
All fixtures are temp files; no archive is touched.
"""
import json
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

HERE = Path(__file__).parent
BUILD = HERE / "dream-build-candidate.py"
VERIFY = HERE / "dream-verify-deletions.py"

NOTE = """# Sample note

## TL;DR
- Current state: thing A done. Duplicate: thing A done (old wording).
- Next: thing B, thing C.

## Details
- Thing A done in the deep section with extra facts.
- Thing B DONE (2027-01-01).
- Maintenance line.

## Maintenance protocol (follow without being asked)
- Do not rewrite this block.
- Keep it byte-identical.
"""


def run(script, *args):
    return subprocess.run(
        [sys.executable, str(script), *args],
        capture_output=True, text=True,
    )


class ToolTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.dir = Path(self.tmp.name)
        self.pre = self.dir / "pre.md"
        self.pre.write_text(NOTE, encoding="utf-8")
        self.cand = self.dir / "candidate.md"

    def tearDown(self):
        self.tmp.cleanup()

    def build(self, edits, protect=None):
        spec = self.dir / "edits.json"
        spec.write_text(json.dumps({"edits": edits}), encoding="utf-8")
        args = ["--pre-blob", str(self.pre), "--out", str(self.cand), "--edits", str(spec)]
        if protect:
            args += ["--protect-heading", protect]
        return run(BUILD, *args)

    def verify(self, candidate=None):
        return run(VERIFY, "--pre-blob", str(self.pre),
                   "--candidate", str(candidate or self.cand))

    # ---- builder ----

    def test_valid_deletions_build(self):
        r = self.build([
            {"id": "E1", "old": " Duplicate: thing A done (old wording).", "new": "",
             "why": "duplicate of Details section"},
            {"id": "E2", "old": "Thing B DONE (2027-01-01).", "new": "Thing B (2027-01-01).",
             "why": "status word superseded"},
            {"id": "E3", "old": "- Maintenance line.\n", "new": "",
             "why": "redundant with protocol block"},
        ])
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertIn("sha256:", r.stdout)
        out = self.cand.read_text(encoding="utf-8")
        self.assertNotIn("Duplicate: thing A", out)
        self.assertNotIn("- Maintenance line.", out)

    def test_ambiguous_span_fails(self):
        r = self.build([{"id": "E1", "old": "thing A done", "new": "", "why": ""}])
        self.assertEqual(r.returncode, 1)
        self.assertIn("occurrence count", r.stderr)

    def test_rewording_fails(self):
        r = self.build([{"id": "E1", "old": "- Maintenance line.",
                         "new": "- Maintenance note.", "why": ""}])
        self.assertEqual(r.returncode, 1)
        self.assertIn("not a pure contiguous deletion", r.stderr)

    def test_protected_block_guard(self):
        r = self.build([
            {"id": "E1", "old": "- Do not rewrite this block.", "new": "", "why": ""},
        ], protect="## Maintenance protocol")
        self.assertEqual(r.returncode, 1)
        self.assertIn("protected block changed", r.stderr)

    def test_missing_span_fails(self):
        r = self.build([{"id": "E1", "old": "string not in the note", "new": "", "why": ""}])
        self.assertEqual(r.returncode, 1)

    # ---- verifier ----

    def test_verify_passes_on_built_candidate(self):
        self.build([
            {"id": "E1", "old": " Duplicate: thing A done (old wording).", "new": "", "why": ""},
            {"id": "E2", "old": "- Thing B DONE (2027-01-01).", "new": "- Thing B (2027-01-01).",
             "why": ""},
        ])
        r = self.verify()
        self.assertEqual(r.returncode, 0, r.stdout)
        self.assertIn("ALL CHECKS PASS", r.stdout)

    def test_verify_fails_on_added_line(self):
        bad = self.dir / "bad.md"
        bad.write_text(NOTE + "\n- Brand new invented line.\n", encoding="utf-8")
        r = self.verify(candidate=bad)
        self.assertEqual(r.returncode, 1)
        self.assertIn("FAILURES PRESENT", r.stdout)

    def test_verify_fails_on_reworded_line(self):
        bad = self.dir / "bad.md"
        bad.write_text(NOTE.replace("- Maintenance line.", "- Maintenance note."),
                       encoding="utf-8")
        r = self.verify(candidate=bad)
        self.assertEqual(r.returncode, 1)

    def test_end_to_end(self):
        self.build([{"id": "E1", "old": "\n## TL;DR\n- Current state: thing A done."
                     " Duplicate: thing A done (old wording).\n- Next: thing B, thing C.",
                     "new": "\n## TL;DR\n- Current state: thing A done."
                     "\n- Next: thing B, thing C.", "why": "dedupe"}])
        r = self.verify()
        self.assertEqual(r.returncode, 0, r.stdout)


if __name__ == "__main__":
    unittest.main()
