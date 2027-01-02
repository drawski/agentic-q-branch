#!/usr/bin/env python3
"""Build a dreaming candidate note from a pre-edit blob plus a JSON edit spec.

Deterministic candidate builder for topic-notes Dreaming mode (pass 4). The
candidate is always built OUTSIDE the notes archive; the live note is never
iterated on directly. Every edit must be a pure deletion: the replacement is
the original span with exactly one contiguous chunk removed and no rewording.

Guards (any failure -> exit 1, nothing written):
  * each edit's `old` matches the running text exactly once;
  * each edit is a pure contiguous deletion (`new` == `old` minus one span);
  * the list of heading lines is unchanged (no section added/removed/reordered);
  * if --protect-heading is given, that "## " section stays byte-identical.

Usage:
    python3 dream-build-candidate.py --pre-blob pre-edit-blob.md \
        --out candidate.md --edits edits.json [--protect-heading "## Maintenance protocol"]

edits.json shape:
    {"edits": [{"id": "E1", "old": "exact span", "new": "replacement",
                "why": "duplicate of the canonical line in section B"}]}

Prints the candidate path, SHA-256, byte counts, and a per-edit removal
summary suitable for the run report.
"""
import argparse
import hashlib
import json
import sys


def contiguous_deletion(old, new):
    """If new == old with one contiguous span removed, return that span; else None.

    Maximal-common-prefix split is sufficient: any valid deletion of span
    length d = len(old)-len(new) at position i implies new == old[:i] + old[i+d:],
    and if that holds at some i it also holds at the maximal common prefix.
    """
    if new == old:
        return ""
    if len(new) >= len(old):
        return None
    lo = 0
    while lo < len(new) and old[lo] == new[lo]:
        lo += 1
    j = len(old) - (len(new) - lo)
    if old[:lo] + old[j:] == new:
        return old[lo:j]
    return None


def heading_list(text):
    return [ln for ln in text.split("\n") if ln.startswith("#")]


def protected_block(text, heading):
    """Return the section starting at `heading` up to the next "## " heading."""
    lines = text.split("\n")
    idx = [k for k, ln in enumerate(lines) if ln.startswith(heading)]
    if not idx:
        return None
    i = idx[0]
    j = next((k for k in range(i + 1, len(lines)) if lines[k].startswith("## ")), len(lines))
    return "\n".join(lines[i:j])


def fail(msg):
    print(f"FAIL {msg}", file=sys.stderr)
    sys.exit(1)


def main():
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("--pre-blob", required=True, help="path to the pre-edit blob content")
    ap.add_argument("--out", required=True, help="candidate output path (outside the archive)")
    ap.add_argument("--edits", required=True, help="JSON edit spec path")
    ap.add_argument("--protect-heading", default=None,
                    help='heading whose section must stay byte-identical, e.g. "## Maintenance protocol"')
    args = ap.parse_args()

    with open(args.pre_blob, encoding="utf-8") as f:
        orig = f.read()
    spec = json.load(open(args.edits, encoding="utf-8"))
    edits = spec.get("edits")
    if not isinstance(edits, list) or not edits:
        fail("edits spec missing or empty")

    text = orig
    applied = []
    for e in edits:
        eid = e.get("id", "?")
        old, new = e.get("old"), e.get("new")
        if old is None or new is None:
            fail(f"{eid}: old/new missing")
        n = text.count(old)
        if n != 1:
            fail(f"{eid}: occurrence count = {n} (must be exactly 1)")
        span = contiguous_deletion(old, new)
        if span is None:
            fail(f"{eid}: replacement is not a pure contiguous deletion (rewording?)")
        text = text.replace(old, new, 1)
        applied.append((eid, len(span), e.get("why", "")))

    if heading_list(orig) != heading_list(text):
        fail("heading list changed (sections added, removed, or reordered)")

    if args.protect_heading:
        a = protected_block(orig, args.protect_heading)
        b = protected_block(text, args.protect_heading)
        if a is None:
            fail(f"protected heading not found: {args.protect_heading!r}")
        if a != b:
            fail(f"protected block changed: {args.protect_heading!r}")

    with open(args.out, "w", encoding="utf-8") as f:
        f.write(text)

    sha = hashlib.sha256(open(args.out, "rb").read()).hexdigest()
    print(f"candidate written: {args.out}")
    print(f"sha256: {sha}")
    print(f"bytes: {len(text.encode('utf-8'))} (pre-edit {len(orig.encode('utf-8'))})")
    for eid, removed, why in applied:
        print(f"  {eid}: -{removed} chars — {why}")


if __name__ == "__main__":
    main()
