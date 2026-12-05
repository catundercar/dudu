#!/usr/bin/env python3
"""Zero-build pure ESM sync & drift gate for `shared/` and `mods/_shared/` -> `mods/pm-*`.

Copies declared source modules verbatim into each mod directory with a deterministic header:
    // GENERATED from <src_rel>@<sha12> — DO NOT EDIT DIRECTLY

Usage:
    python3 scripts/sync_shared.py --apply [--dry-run] [--json]
    python3 scripts/sync_shared.py --check [--json]

Standard library only; Python 3.9+.
"""
from __future__ import annotations

import argparse
import contextlib
import hashlib
import json
import os
from pathlib import Path
import sys
import tempfile
from typing import Any


REPO_ROOT = Path(__file__).resolve().parents[1]
GENERATED_PREFIX = "// GENERATED from "
IGNORED_NAMES = frozenset({"__pycache__", ".DS_Store", ".git"})

SHARED_ALL: tuple[str, ...] = (
    "tokens/surfaces.js",
    "tokens/status.js",
    "tokens/scales.js",
    "normalize/hc.js",
    "normalize/state.js",
    "domain/paths.js",
    "domain/terminals.js",
    "domain/threads.js",
    "domain/steps.js",
    "domain/merge.js",
    "domain/ui.js",
)

# Cross-client domain additions are also published under mods/_shared/domain.
PROJECT_DOMAIN = (
    "domain/advisor.js",
    "domain/slash.js",
    "domain/quotes.js",
    "domain/mentions.js",
    "domain/taskBuckets.js",
)

# Explicit sync targets per mod:
# - "shared": relative paths under `shared/` copied to `mods/<mod>/shared/<rel>`
# - "mod_shared": mapping of `mods/_shared/<src_rel>` -> `mods/<mod>/<dst_rel>`
MOD_TARGETS: dict[str, dict[str, Any]] = {
    "pm-dash": {
        "shared": SHARED_ALL,
        "mod_shared": {
            "runtime/python.js": "python.js",
            "runtime/error_log.js": "error_log.js",
            "runtime/remote.js": "shared/runtime/remote.js",
            "gpui/steps.js": "steps.js",
            "gpui/status_pill.js": "shared/gpui/status_pill.js",
        },
    },
    "pm-project": {
        "shared": SHARED_ALL + PROJECT_DOMAIN + ("normalize/taskDiff.js",),
        "mod_shared": {
            "runtime/python.js": "python.js",
            "runtime/error_log.js": "error_log.js",
            "runtime/remote.js": "shared/runtime/remote.js",
            "gpui/steps.js": "steps.js",
            "gpui/status_pill.js": "shared/gpui/status_pill.js",
        },
    },
    "pm-list": {
        "shared": (
            "tokens/scales.js",
            "normalize/hc.js",
            "normalize/state.js",
            "domain/paths.js",
            "domain/terminals.js",
            "domain/threads.js",
            "domain/merge.js",
            "domain/ui.js",
        ),
        "mod_shared": {
            "runtime/python.js": "python.js",
            "runtime/remote.js": "shared/runtime/remote.js",
        },
    },
    "pm-nav": {
        "shared": (
            "tokens/scales.js",
            "normalize/hc.js",
            "normalize/state.js",
            "domain/paths.js",
            "domain/terminals.js",
            "domain/threads.js",
            "domain/ui.js",
        ),
        "mod_shared": {
            "runtime/python.js": "python.js",
            "runtime/error_log.js": "error_log.js",
            "runtime/remote.js": "shared/runtime/remote.js",
        },
    },
    "pm-toast": {
        "shared": (
            "normalize/hc.js",
            "domain/paths.js",
            "domain/terminals.js",
        ),
        "mod_shared": {},
    },
}


def normalize_eol(data: bytes) -> bytes:
    """Normalize CRLF line endings to LF so Windows `core.autocrlf` checkouts stay drift-free."""
    return data.replace(b"\r\n", b"\n")


def read_normalized_bytes(path: Path) -> bytes:
    return normalize_eol(path.read_bytes())


def sha256_short(data: bytes) -> str:
    return hashlib.sha256(normalize_eol(data)).hexdigest()[:12]


def render_generated(src_rel_posix: str, src_bytes: bytes) -> bytes:
    normalized = normalize_eol(src_bytes)
    header = f"{GENERATED_PREFIX}{src_rel_posix}@{sha256_short(normalized)} — DO NOT EDIT DIRECTLY\n"
    return header.encode("utf-8") + normalized


def is_generated_content(data: bytes) -> bool:
    return data.startswith(GENERATED_PREFIX.encode("utf-8"))


def build_plan(root: Path = REPO_ROOT) -> list[tuple[Path, str, Path]]:
    """Return list of `(src_path, src_rel_posix, dst_path)` for all managed generated files."""
    root = root.resolve()
    plan: list[tuple[Path, str, Path]] = []
    for rel in (*PROJECT_DOMAIN, "normalize/state.js", "normalize/taskDiff.js"):
        plan.append((root / "shared" / rel, f"shared/{rel}", root / "mods/_shared" / rel))
    for mod_name, cfg in sorted(MOD_TARGETS.items()):
        mod_dir = root / "mods" / mod_name
        for rel in cfg.get("shared", ()):
            src_rel = f"shared/{rel}"
            src_path = root / "shared" / rel
            dst_path = mod_dir / "shared" / rel
            plan.append((src_path, src_rel, dst_path))
        for src_sub, dst_sub in sorted(cfg.get("mod_shared", {}).items()):
            src_rel = f"mods/_shared/{src_sub}"
            src_path = root / "mods" / "_shared" / src_sub
            dst_path = mod_dir / dst_sub
            plan.append((src_path, src_rel, dst_path))
    # Validate all destination parents before applying any part of the plan. The leaf
    # may be a symlink: atomic replace repairs that entry without writing through it.
    for parent in {dest.parent for _, _, dest in plan}:
        if parent.resolve() != parent:
            raise ValueError(f"linked sync destination directory: {parent.relative_to(root)}")
    return plan


def _collect_existing_shared_files(root: Path) -> set[Path]:
    found: set[Path] = set()
    mods_dir = root / "mods"
    if not mods_dir.is_dir():
        return found
    shared_dirs = [mod_dir / "shared" for mod_dir in sorted(mods_dir.glob("pm-*"))]
    for shared_dir in [*shared_dirs, mods_dir / "_shared/domain", mods_dir / "_shared/normalize"]:
        if shared_dir.resolve() != shared_dir or not shared_dir.is_dir():
            continue
        for dirpath, dirnames, filenames in os.walk(shared_dir):
            dp = Path(dirpath)
            dirs = []
            for name in sorted(dirnames):
                if name in IGNORED_NAMES:
                    continue
                entry = dp / name
                if entry.is_symlink():
                    found.add(entry)
                else:
                    dirs.append(name)
            dirnames[:] = dirs
            found.update(dp / name for name in filenames if name not in IGNORED_NAMES)
    return found


def _atomic_write_bytes(dest: Path, data: bytes) -> None:
    dest.parent.mkdir(parents=True, exist_ok=True)
    fd, tmp_name = tempfile.mkstemp(prefix=f".{dest.name}.", suffix=".tmp", dir=str(dest.parent))
    tmp_path = Path(tmp_name)
    try:
        with os.fdopen(fd, "wb") as fh:
            fh.write(data)
            fh.flush()
            os.fsync(fh.fileno())
        os.replace(tmp_path, dest)
    finally:
        if tmp_path.exists():
            with contextlib.suppress(OSError):
                tmp_path.unlink()


def _prune_empty_dirs(root: Path) -> None:
    mods_dir = root / "mods"
    if not mods_dir.is_dir():
        return
    for mod_dir in sorted(mods_dir.glob("pm-*")):
        shared_dir = mod_dir / "shared"
        if shared_dir.resolve() != shared_dir or not shared_dir.is_dir():
            continue
        for dirpath, dirnames, _filenames in os.walk(shared_dir, topdown=False):
            dirnames[:] = [d for d in dirnames if d not in IGNORED_NAMES]
            dp = Path(dirpath)
            with contextlib.suppress(OSError):
                if not any(dp.iterdir()):
                    dp.rmdir()


def check_sync(root: Path = REPO_ROOT) -> dict[str, Any]:
    """Read-only byte-for-byte verification of all generated mod files."""
    root = root.resolve()
    plan = build_plan(root)
    missing_sources: list[str] = []
    missing_targets: list[str] = []
    drifted: list[dict[str, str]] = []
    matched: list[str] = []
    expected_paths: set[Path] = set()

    for src_path, src_rel, dst_path in plan:
        dst_rel = dst_path.relative_to(root).as_posix()
        expected_paths.add(dst_path)
        if not src_path.is_file():
            missing_sources.append(src_rel)
            continue
        expected_bytes = render_generated(src_rel, read_normalized_bytes(src_path))
        if dst_path.is_symlink() or not dst_path.is_file():
            missing_targets.append(dst_rel)
            continue
        actual_bytes = read_normalized_bytes(dst_path)
        if actual_bytes != expected_bytes:
            drifted.append({
                "path": dst_rel,
                "source": src_rel,
                "expected_sha256": sha256_short(expected_bytes),
                "actual_sha256": sha256_short(actual_bytes),
            })
        else:
            matched.append(dst_rel)

    existing_shared = _collect_existing_shared_files(root)
    extra = sorted(
        p.relative_to(root).as_posix()
        for p in existing_shared
        if p not in expected_paths
    )

    ok = not missing_sources and not missing_targets and not drifted and not extra
    return {
        "ok": ok,
        "mode": "check",
        "root": str(root),
        "matched_count": len(matched),
        "missing_sources": missing_sources,
        "missing_targets": missing_targets,
        "drifted": drifted,
        "extra": extra,
    }


def apply_sync(root: Path = REPO_ROOT, *, dry_run: bool = False) -> dict[str, Any]:
    """Copy all declared shared modules into target mods with SHA headers and prune stale files."""
    root = root.resolve()
    plan = build_plan(root)
    missing_sources: list[str] = []
    written: list[str] = []
    unchanged: list[str] = []
    expected_paths: set[Path] = set()

    for src_path, src_rel, dst_path in plan:
        dst_rel = dst_path.relative_to(root).as_posix()
        expected_paths.add(dst_path)
        if not src_path.is_file():
            missing_sources.append(src_rel)
            continue
        expected_bytes = render_generated(src_rel, read_normalized_bytes(src_path))
        if not dst_path.is_symlink() and dst_path.is_file() and dst_path.read_bytes() == expected_bytes:
            unchanged.append(dst_rel)
            continue
        written.append(dst_rel)
        if not dry_run:
            _atomic_write_bytes(dst_path, expected_bytes)

    existing_shared = _collect_existing_shared_files(root)
    deleted: list[str] = []
    for p in sorted(existing_shared):
        if p not in expected_paths:
            deleted.append(p.relative_to(root).as_posix())
            if not dry_run:
                if p.parent.resolve() != p.parent:
                    raise ValueError(f"linked sync cleanup directory: {p.parent.relative_to(root)}")
                with contextlib.suppress(FileNotFoundError):
                    p.unlink()

    if not dry_run:
        _prune_empty_dirs(root)

    return {
        "ok": not missing_sources,
        "mode": "apply",
        "dry_run": dry_run,
        "root": str(root),
        "written": written,
        "unchanged_count": len(unchanged),
        "deleted": deleted,
        "missing_sources": missing_sources,
    }


def _format_human(report: dict[str, Any]) -> str:
    lines: list[str] = []
    if report["mode"] == "check":
        status = "OK" if report["ok"] else "DRIFT"
        lines.append(
            f"sync_shared --check [{status}]: {report['matched_count']} matched, "
            f"{len(report['missing_sources'])} missing sources, "
            f"{len(report['missing_targets'])} missing targets, "
            f"{len(report['drifted'])} drifted, {len(report['extra'])} extra"
        )
        for rel in report["missing_sources"]:
            lines.append(f"  MISSING SOURCE: {rel}")
        for rel in report["missing_targets"]:
            lines.append(f"  MISSING TARGET: {rel}")
        for item in report["drifted"]:
            lines.append(
                f"  DRIFTED:        {item['path']} <- {item['source']} "
                f"(expected={item['expected_sha256']} actual={item['actual_sha256']})"
            )
        for rel in report["extra"]:
            lines.append(f"  EXTRA:          {rel}")
    else:
        tag = " (dry-run)" if report["dry_run"] else ""
        lines.append(
            f"sync_shared --apply{tag}: {len(report['written'])} written, "
            f"{report['unchanged_count']} unchanged, {len(report['deleted'])} deleted"
        )
        for rel in report["missing_sources"]:
            lines.append(f"  MISSING SOURCE: {rel}")
        for rel in report["written"]:
            lines.append(f"  WRITE:          {rel}")
        for rel in report["deleted"]:
            lines.append(f"  DELETE:         {rel}")
    return "\n".join(lines)


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        description="Zero-build pure ESM sync & drift gate for dudu/shared/ and mods/_shared/."
    )
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument("--apply", action="store_true", help="Sync shared modules into mods/pm-* with SHA headers")
    mode.add_argument("--check", action="store_true", help="Verify all generated mod files match byte-for-byte")
    parser.add_argument("--root", type=Path, default=REPO_ROOT, help="Repository root (default: repo root)")
    parser.add_argument("--dry-run", action="store_true", help="With --apply, report changes without writing files")
    parser.add_argument("--json", action="store_true", help="Print JSON report")
    args = parser.parse_args(argv)

    try:
        report = check_sync(args.root) if args.check else apply_sync(args.root, dry_run=args.dry_run)
    except ValueError as err:
        parser.exit(1, f"sync_shared: {err}\n")
    print(json.dumps(report, indent=2, ensure_ascii=False) if args.json else _format_human(report))
    return 0 if report["ok"] else 1


if __name__ == "__main__":
    sys.exit(main())
