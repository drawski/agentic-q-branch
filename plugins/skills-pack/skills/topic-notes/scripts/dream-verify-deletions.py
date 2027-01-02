#!/usr/bin/env python3
"""Verify a dreaming candidate is deletions-only against its pre-edit blob.

Deterministic pass-5 review for topic-notes Dreaming mode. Proves the
candidate contains no additions, no reordering, no rewording:

  CHECK 1: line-level hunk listing between pre-edit blob and candidate;
  CHECK 2: every candidate line matches a pre-edit line IN ORDER, either
           byte-identical or shortened by exactly one contiguous span
           (=> no new lines, no section reordering, no wholesale rewording);
  CHECK 3: every modified line pair is a pure contiguous deletion
           (each hunk's replacement equals the original minus one span);
  CHECK 4: character accounting (net removal must be positive; a net
           addition fails).

Exit 0 iff all checks PASS; exit 1 on any FAIL. SHA-256 and byte/line counts
of both files are printed for the run report.

Usage:
    python3 dream-verify-deletions.py --pre-blob pre-edit-blob.md --candidate candidate.md
"""
import argparse
import difflib
import hashlib
import sys


def contiguous_deletion(old, new):
    """If new == old with one contiguous span removed, return that span; else None.

    Maximal-common-prefix split is sufficient: any valid deletion of span
    length d = len(old)-len(new) at position i implies new == old[:i] + old[i+d:],
    and if that holds at some i it also holds at the maximal common prefix.
    Greedy suffix matching (as in the original pilot script) mis-shifts the
    split when the shared suffix overlaps the shared prefix; do not reintroduce it.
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


def main():
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("--pre-blob", required=True)
    ap.add_argument("--candidate", required=True)
    args = ap.parse_args()

    pre_txt = open(args.pre_blob, encoding="utf-8").read()
    can_txt = open(args.candidate, encoding="utf-8").read()
    pre = pre_txt.split("\n")
    can = can_txt.split("\n")

    print("=" * 78)
    print("DELETIONS-ONLY DIFF REVIEW")
    print("=" * 78)
    print(f"pre-edit blob   : {args.pre_blob}")
    print(f"pre-edit sha256 : {hashlib.sha256(pre_txt.encode()).hexdigest()}")
    print(f"candidate       : {args.candidate}")
    print(f"candidate sha256: {hashlib.sha256(can_txt.encode()).hexdigest()}")
    print(f"bytes: pre={len(pre_txt.encode())} candidate={len(can_txt.encode())}")
    print(f"lines: pre={len(pre)} candidate={len(can)}")
    print()

    sm = difflib.SequenceMatcher(None, pre, can, autojunk=False)
    hunks = []
    for tag, i1, i2, j1, j2 in sm.get_opcodes():
        if tag == "equal":
            continue
        hunks.append((tag, i1 + 1, i2, j1 + 1, j2, pre[i1:i2], can[j1:j2]))

    print("CHECK 1 hunks:")
    for n, (tag, i1, i2, j1, j2, removed, added) in enumerate(hunks, 1):
        print(f"--- HUNK {n}: {tag}  pre L{i1}-{i2 - 1} -> cand L{j1}-{j2 - 1} ---")
        for ln in removed:
            print(f"  - {ln}")
        for ln in added:
            print(f"  + {ln}")
    print(f"hunks total = {len(hunks)}")
    print("-" * 78)

    ok = True

    problems = []
    pi = 0
    for idx, cl in enumerate(can, 1):
        matched = False
        j = pi
        while j < len(pre):
            if pre[j] == cl or contiguous_deletion(pre[j], cl) is not None:
                pi = j + 1
                matched = True
                break
            j += 1
        if not matched:
            problems.append((idx, cl))
    if problems:
        ok = False
        print("CHECK 2 (order-preserving; identical-or-shortened): FAIL")
        for idx, c in problems:
            print(f"  ! cand L{idx}: {c[:150]}")
    else:
        print("CHECK 2 (order-preserving; identical-or-shortened): PASS")
    print()

    print("CHECK 3 (modified lines = pure contiguous deletion):")
    for n, (tag, i1, i2, j1, j2, removed, added) in enumerate(hunks, 1):
        if tag == "delete":
            print(f"  hunk {n}: pure line deletion ({len(removed)} line(s)) -> OK")
            continue
        if len(removed) != len(added):
            ok = False
            print(f"  hunk {n}: unequal line counts -> FAIL (addition of lines?)")
            continue
        for r, a in zip(removed, added):
            span = contiguous_deletion(r, a)
            if span is None:
                ok = False
                print(f"  hunk {n}: NOT a contiguous deletion -> FAIL")
                print(f"    -{r}")
                print(f"    +{a}")
            else:
                print(f"  hunk {n}: contiguous deletion of {len(span)} chars -> OK")
    print()

    removed_chars = sum(len(r) for h in hunks for r in h[5]) - sum(
        len(a) for h in hunks for a in h[6])
    print(f"CHECK 4: net character removal = {removed_chars} "
          f"(file {len(pre_txt)} -> {len(can_txt)} chars)")
    if removed_chars <= 0:
        ok = False
        print("CHECK 4: FAIL — candidate is not smaller than the pre-edit blob")
    else:
        print("CHECK 4: PASS")

    print("=" * 78)
    print("RESULT: " + ("ALL CHECKS PASS" if ok else "FAILURES PRESENT"))
    sys.exit(0 if ok else 1)


if __name__ == "__main__":
    main()
