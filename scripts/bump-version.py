#!/usr/bin/env python3
"""Bump the repository release version and regenerate derived artifacts.

Usage:

    python3 scripts/bump-version.py 0.3.0  # replace with the next version

The plugin manifest is the release-version source of truth. This command keeps
the marketplace metadata and OpenCode catalog in step with it, then regenerates
the Claude skills pack and catalog.
"""

from __future__ import annotations

import argparse
import json
import re
import subprocess
import sys
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parent.parent
PLUGIN_MANIFEST = REPO_ROOT / "plugins" / "skills-pack" / ".claude-plugin" / "plugin.json"
MARKETPLACE_MANIFEST = REPO_ROOT / ".claude-plugin" / "marketplace.json"
SYNC_SCRIPT = REPO_ROOT / "scripts" / "sync-skills-pack.py"
CATALOG_SCRIPT = REPO_ROOT / "scripts" / "generate-opencode-catalog.py"

VERSION_PATTERN = re.compile(
    r"^(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)"
    r"(?:-[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?"
    r"(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$"
)


def parse_args(argv: list[str] | None = None) -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        description="Bump the release version and regenerate derived artifacts.",
    )
    parser.add_argument(
        "version",
        help="New semantic version, for example 0.3.0.",
    )
    return parser.parse_args(argv)


def read_json(path: Path) -> dict[str, object]:
    return json.loads(path.read_text(encoding="utf-8"))


def write_json(path: Path, payload: dict[str, object]) -> None:
    path.write_text(
        json.dumps(payload, indent=2, ensure_ascii=False) + "\n",
        encoding="utf-8",
    )


def run_generator(script: Path, *args: str) -> None:
    subprocess.run(
        [sys.executable, str(script), *args],
        cwd=REPO_ROOT,
        check=True,
    )


def main(argv: list[str] | None = None) -> int:
    args = parse_args(argv)
    if not VERSION_PATTERN.fullmatch(args.version):
        print(
            f"error: invalid version {args.version!r}; use semantic versioning such as 0.3.0",
            file=sys.stderr,
        )
        return 2

    plugin = read_json(PLUGIN_MANIFEST)
    marketplace = read_json(MARKETPLACE_MANIFEST)

    plugin["version"] = args.version
    marketplace["version"] = args.version
    metadata = marketplace.get("metadata")
    if not isinstance(metadata, dict):
        metadata = {}
        marketplace["metadata"] = metadata
    metadata["version"] = args.version

    write_json(PLUGIN_MANIFEST, plugin)
    write_json(MARKETPLACE_MANIFEST, marketplace)
    run_generator(SYNC_SCRIPT)
    run_generator(CATALOG_SCRIPT, "--version", args.version)

    print(f"updated release version to {args.version}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
