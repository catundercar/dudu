#!/usr/bin/env python3
"""One-way byte-for-byte mirror tool: dudu/mods/pm-dash/skill/scripts/pmlib -> standalone pmlib/src/pmlib.

Supports `--check` gate mode (read-only verification) and sync mode (atomic copy + prune stale files),
while preserving standalone package adapter files in an explicit whitelist.

Standard library only; Python 3.9+.
"""
from __future__ import annotations

import argparse
import contextlib
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys
import tempfile
from typing import Any


REPO_ROOT = Path(__file__).resolve().parents[1]
DEFAULT_SOURCE = REPO_ROOT / "mods" / "pm-dash" / "skill" / "scripts" / "pmlib"

# Files/directories that exist ONLY in the standalone pmlib package (never overwritten or pruned).
STANDALONE_CLI_FILES = frozenset({"__main__.py", "installer.py", "rpc.py"})
STANDALONE_ONLY_PATHS = STANDALONE_CLI_FILES | {"skill_data"}
STANDALONE_COMMANDS = {"rpc", "setup"}

# Package entry/adapter files preserved when already customized in target (unless --include-adapters / --strict-adapters).
STANDALONE_ADAPTER_FILES = frozenset({"__init__.py"})

IGNORED_NAMES = frozenset({"__pycache__", ".DS_Store", ".git"})

_SECTION_RE = re.compile(r"^\s*\[([^\]]+)\]\s*(?:#.*)?$")
_PROJECT_NAME_RE = re.compile(r"""^\s*name\s*=\s*(['"])([^'"]+)\1\s*(?:#.*)?$""")


def _is_ignored_rel(rel: Path) -> bool:
    for part in rel.parts:
        if part in IGNORED_NAMES:
            return True
    name = rel.name
    if name.endswith(".pyc") or name.startswith("test_"):
        return True
    return False


def _is_standalone_only(rel_posix: str) -> bool:
    top = rel_posix.split("/", 1)[0]
    return top in STANDALONE_ONLY_PATHS


def _is_adapter(rel_posix: str) -> bool:
    return rel_posix in STANDALONE_ADAPTER_FILES


def _sha256_bytes(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def _pyproject_declares_pmlib(pyproject: Path) -> bool:
    """Return True iff `pyproject.toml` declares `[project]` `name = "pmlib"`."""
    if not pyproject.is_file():
        return False
    try:
        lines = pyproject.read_text(encoding="utf-8", errors="replace").splitlines()
    except OSError:
        return False
    in_project = False
    for line in lines:
        sec = _SECTION_RE.match(line)
        if sec:
            in_project = sec.group(1).strip() == "project"
            continue
        if in_project:
            match = _PROJECT_NAME_RE.match(line)
            if match:
                return match.group(2).strip() == "pmlib"
    return False


def resolve_target_root(target: Path, *, source_root: Path | None = None) -> Path:
    """Validate and resolve `--target` to `<pmlib_repo>/src/pmlib`.

    Refuses any directory that is not a standalone `pmlib` repository (requiring `pyproject.toml`
    declaring `[project] name = "pmlib"` alongside an existing `src/pmlib/` directory), refuses any
    package root containing `.git`, and refuses self-mirroring onto `source_root`.
    """
    resolved = target.resolve()
    pkg_root: Path | None = None
    repo_pyproject = resolved / "pyproject.toml"
    repo_src = resolved / "src" / "pmlib"
    if repo_pyproject.is_file() and _pyproject_declares_pmlib(repo_pyproject) and repo_src.is_dir():
        pkg_root = repo_src.resolve()
    elif (
        resolved.is_dir()
        and resolved.name == "pmlib"
        and resolved.parent.name == "src"
        and _pyproject_declares_pmlib(resolved.parent.parent / "pyproject.toml")
    ):
        pkg_root = resolved

    if pkg_root is None:
        raise ValueError(
            f"target is not a valid pmlib repository (requires pyproject.toml declaring name='pmlib' "
            f"and existing src/pmlib/): {resolved}"
        )
    if (pkg_root / ".git").exists():
        raise ValueError(f"refusing to operate on target containing .git: {pkg_root}")
    if source_root is not None and pkg_root == source_root.resolve():
        raise ValueError(f"refusing to mirror pmlib onto itself: {pkg_root}")
    return pkg_root


def collect_tree(root: Path) -> dict[str, Path]:
    """Return `{rel_posix: abs_path}` for all non-ignored files under `root`."""
    files: dict[str, Path] = {}
    if not root.is_dir():
        return files
    for dirpath, dirnames, filenames in os.walk(root):
        dirnames[:] = sorted(d for d in dirnames if d not in IGNORED_NAMES)
        dp = Path(dirpath)
        for fn in sorted(filenames):
            p = dp / fn
            rel = p.relative_to(root)
            if _is_ignored_rel(rel):
                continue
            files[rel.as_posix()] = p
    return files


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
    for dirpath, dirnames, _filenames in os.walk(root, topdown=False):
        dirnames[:] = [d for d in dirnames if d not in IGNORED_NAMES]
        dp = Path(dirpath)
        if dp == root or ".git" in dp.relative_to(root).parts:
            continue
        rel_posix = dp.relative_to(root).as_posix()
        if _is_standalone_only(rel_posix):
            continue
        with contextlib.suppress(OSError):
            if not any(dp.iterdir()):
                dp.rmdir()


def _print_cli_usage(package: Path) -> None:
    """Run only in a fresh interpreter for this package. Never dispatch a command."""
    # --source accepts a package directory under any name. Load exactly that copy.
    spec = importlib.util.spec_from_file_location("pmlib", package / "__init__.py")
    module = importlib.util.module_from_spec(spec)
    sys.modules["pmlib"] = module
    spec.loader.exec_module(module)
    from pmlib import cli

    usage = {}

    def visit(parser, prefix):
        for action in parser._actions:
            if isinstance(action, argparse._SubParsersAction):
                for name, child in action.choices.items():
                    if not prefix:
                        module, handler = cli.COMMANDS[name]
                        if not callable(getattr(module, handler)):
                            raise ValueError(f"missing handler for {name}")
                    path = (*prefix, name)
                    usage[" ".join(path)] = child.format_usage()
                    visit(child, path)

    visit(cli.build_parser(), ())
    print(json.dumps(usage))


def _probe_env(home: str) -> dict[str, str]:
    # Do not pass ledger, terminal, agent, Python or credential settings to package code.
    env = {k: os.environ[k] for k in ("SystemRoot", "WINDIR") if k in os.environ}
    env.update(HOME=home, USERPROFILE=home, PM_HOME=home, TMPDIR=home, TMP=home, TEMP=home,
               PATH=os.defpath, LC_ALL="C")
    return env


def _cli_usage(package: Path, home: str, env: dict[str, str]) -> dict[str, str]:
    proc = subprocess.run(
        [sys.executable, "-ISB", "-X", "utf8", __file__, "--_cli-usage", str(package.resolve())],
        cwd=home, env=env, stdin=subprocess.DEVNULL, capture_output=True, encoding="utf-8", timeout=30,
    )
    if proc.returncode:
        raise ValueError(proc.stderr.strip() or f"CLI probe exited {proc.returncode}")
    return json.loads(proc.stdout)


def _cli_errors(source: Path, target: Path) -> list[str]:
    try:
        with tempfile.TemporaryDirectory() as home:
            env = _probe_env(home)
            expected = _cli_usage(source, home, env).keys()
            usage = _cli_usage(target, home, env)
            actual = usage.keys()
            required = {"task archive", "advise config"}
            errors = [f"missing source command: {path}" for path in sorted(required - expected)]
            errors.extend(f"missing command: {path}" for path in sorted((expected | STANDALONE_COMMANDS) - actual))
            errors.extend(f"unexpected command: {path}" for path in sorted(actual - expected)
                          if path.split()[0] not in STANDALONE_COMMANDS)
            if errors:
                return errors

            # Exercise the public module entry, including argument forwarding. A zero exit
            # alone also accepts a no-op or an entry that always prints the root help.
            env["PYTHONPATH"] = str(target.parent)
            argv = [sys.executable, "-sS", "-X", "utf8", "-X", f"pycache_prefix={home}/pycache", "-m", "pmlib"]
            first = required | STANDALONE_COMMANDS
            for path in [*sorted(first), *sorted(actual - first)]:
                help_run = subprocess.run(
                    [*argv, *path.split(), "--help"], cwd=home, env=env, stdin=subprocess.DEVNULL,
                    capture_output=True, encoding="utf-8", timeout=30,
                )
                if help_run.returncode:
                    return [f"python -m pmlib {path} --help exited {help_run.returncode}: {help_run.stderr.strip()}"]
                if not help_run.stdout.startswith(usage[path]):
                    return [f"python -m pmlib {path} --help did not show help for {path}"]
    except (ValueError, OSError, subprocess.TimeoutExpired) as exc:
        return [f"cannot inspect CLI: {exc}"]
    return []


def check_mirror(
    source_root: Path,
    target_root: Path,
    *,
    strict_adapters: bool = False,
) -> dict[str, Any]:
    """Compare mirrored bytes and registered core command paths without writing to either tree."""
    target_root = resolve_target_root(target_root, source_root=source_root)
    src_files = collect_tree(source_root)
    dst_files = collect_tree(target_root)

    missing: list[str] = []
    drifted: list[dict[str, str]] = []
    extra: list[str] = []
    preserved: list[str] = []
    matched: list[str] = []

    for rel, src_path in sorted(src_files.items()):
        if _is_standalone_only(rel):
            continue
        dst_path = dst_files.get(rel)
        if dst_path is None:
            missing.append(rel)
            continue
        if _is_adapter(rel) and not strict_adapters:
            preserved.append(rel)
            continue
        src_bytes = src_path.read_bytes()
        dst_bytes = dst_path.read_bytes()
        if src_bytes != dst_bytes:
            drifted.append({
                "path": rel,
                "source_sha256": _sha256_bytes(src_bytes)[:12],
                "target_sha256": _sha256_bytes(dst_bytes)[:12],
            })
        else:
            matched.append(rel)

    for rel in sorted(dst_files):
        if _is_standalone_only(rel):
            preserved.append(rel)
        elif rel not in src_files:
            extra.append(rel)

    missing.extend(sorted(STANDALONE_CLI_FILES - dst_files.keys()))
    cli_checked = not (missing or drifted or extra)
    cli_errors = _cli_errors(source_root, target_root) if cli_checked else []
    ok = not (missing or drifted or extra or cli_errors)
    return {
        "ok": ok,
        "mode": "check",
        "source": str(source_root),
        "target": str(target_root),
        "strict_adapters": strict_adapters,
        "cli_checked": cli_checked,
        "cli_errors": cli_errors,
        "matched_count": len(matched),
        "missing": missing,
        "drifted": drifted,
        "extra": extra,
        "preserved": sorted(set(preserved)),
    }


def sync_mirror(
    source_root: Path,
    target_root: Path,
    *,
    dry_run: bool = False,
    include_adapters: bool = False,
) -> dict[str, Any]:
    """One-way atomic byte-for-byte sync from `source_root` to `target_root`, honoring the standalone whitelist."""
    target_root = resolve_target_root(target_root, source_root=source_root)
    src_files = collect_tree(source_root)
    dst_files = collect_tree(target_root)

    copied: list[str] = []
    unchanged: list[str] = []
    deleted: list[str] = []
    preserved: list[str] = []

    for rel, src_path in sorted(src_files.items()):
        if _is_standalone_only(rel):
            continue
        dst_path = target_root / rel
        exists = rel in dst_files
        if _is_adapter(rel) and exists and not include_adapters:
            preserved.append(rel)
            continue
        src_bytes = src_path.read_bytes()
        if exists and dst_files[rel].read_bytes() == src_bytes:
            unchanged.append(rel)
            continue
        copied.append(rel)
        if not dry_run:
            _atomic_write_bytes(dst_path, src_bytes)

    for rel, dst_path in sorted(dst_files.items()):
        if _is_standalone_only(rel) or ".git" in Path(rel).parts:
            preserved.append(rel)
            continue
        if rel not in src_files:
            deleted.append(rel)
            if not dry_run:
                with contextlib.suppress(FileNotFoundError):
                    dst_path.unlink()

    if not dry_run and target_root.is_dir():
        _prune_empty_dirs(target_root)

    return {
        "ok": True,
        "mode": "sync",
        "dry_run": dry_run,
        "include_adapters": include_adapters,
        "source": str(source_root),
        "target": str(target_root),
        "copied": copied,
        "unchanged_count": len(unchanged),
        "deleted": deleted,
        "preserved": sorted(set(preserved)),
    }


def _format_human(report: dict[str, Any]) -> str:
    lines: list[str] = []
    if report["mode"] == "check":
        status = "OK" if report["ok"] else "DRIFT"
        lines.append(
            f"export_pmlib --check [{status}]: {report['matched_count']} matched, "
            f"{len(report['missing'])} missing, {len(report['drifted'])} drifted, "
            f"{len(report['extra'])} extra, {len(report['preserved'])} preserved"
        )
        if not report["cli_checked"]:
            lines.append("  CLI: skipped because the file comparison failed")
        for error in report["cli_errors"]:
            lines.append(f"  CLI: {error}")
        for rel in report["missing"]:
            lines.append(f"  MISSING: {rel}")
        for item in report["drifted"]:
            lines.append(f"  DRIFTED: {item['path']} (src={item['source_sha256']} dst={item['target_sha256']})")
        for rel in report["extra"]:
            lines.append(f"  EXTRA:   {rel}")
    else:
        tag = " (dry-run)" if report["dry_run"] else ""
        lines.append(
            f"export_pmlib sync{tag}: {len(report['copied'])} copied, "
            f"{report['unchanged_count']} unchanged, {len(report['deleted'])} deleted, "
            f"{len(report['preserved'])} preserved"
        )
        for rel in report["copied"]:
            lines.append(f"  COPY:    {rel}")
        for rel in report["deleted"]:
            lines.append(f"  DELETE:  {rel}")
    return "\n".join(lines)


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="One-way mirror from dudu's pmlib to standalone pmlib.")
    parser.add_argument("--source", type=Path, default=DEFAULT_SOURCE, help="Source pmlib directory")
    parser.add_argument("--target", type=Path, required=True, help="Target standalone pmlib repo root or src/pmlib dir")
    parser.add_argument("--check", action="store_true", help="Read-only check; exit 1 on any drift/missing/extra")
    parser.add_argument("--dry-run", action="store_true", help="Show planned sync operations without writing")
    parser.add_argument("--include-adapters", action="store_true", help="Also overwrite standalone adapter file (__init__.py)")
    parser.add_argument("--strict-adapters", action="store_true", help="In --check mode, require __init__.py to match byte-for-byte")
    parser.add_argument("--json", action="store_true", help="Print JSON report")
    args = parser.parse_args(argv)

    source_root = args.source.resolve()
    if not source_root.is_dir():
        msg = f"source directory does not exist: {source_root}"
        print(json.dumps({"ok": False, "error": msg}) if args.json else f"error: {msg}", file=sys.stderr)
        return 2

    try:
        target_root = resolve_target_root(args.target, source_root=source_root)
    except ValueError as exc:
        msg = str(exc)
        print(json.dumps({"ok": False, "error": msg}) if args.json else f"error: {msg}", file=sys.stderr)
        return 2

    if args.check:
        report = check_mirror(source_root, target_root, strict_adapters=args.strict_adapters)
        print(json.dumps(report, indent=2, ensure_ascii=False) if args.json else _format_human(report))
        return 0 if report["ok"] else 1

    report = sync_mirror(
        source_root,
        target_root,
        dry_run=args.dry_run,
        include_adapters=args.include_adapters,
    )
    print(json.dumps(report, indent=2, ensure_ascii=False) if args.json else _format_human(report))
    return 0


if __name__ == "__main__":
    if len(sys.argv) == 3 and sys.argv[1] == "--_cli-usage":
        _print_cli_usage(Path(sys.argv[2]))
    else:
        sys.exit(main())
