"""`pm.py secret check|scrub|doctor`: secret scanning, dry-run scrub report, and permission doctor. Layer 4."""
from __future__ import annotations

import json
from pathlib import Path
import sys
from typing import Any

from ..context import Context
from ..errors import NotFound, PmError, Refused
from ..secrets.perms import audit_permissions
from ..secrets.scan import _iter_regular_files, sanitize_path, scan_file, scan_text, scrub_dry_run
from .emit import exit_with


def _cmd_secret_check(a: Any, ctx: Context) -> None:
    paths = list(getattr(a, "paths", ()) or ())
    use_stdin = bool(getattr(a, "stdin", False))
    as_json = bool(getattr(a, "json", False))
    if use_stdin and paths:
        raise Refused("pass either paths or --stdin, not both")
    if not use_stdin and not paths:
        raise Refused("give one or more paths or pass --stdin")

    if use_stdin:
        text = sys.stdin.read()
        findings = scan_text(text, scope="global")
        if as_json:
            ctx.out.line(json.dumps({"ok": not findings, "count": len(findings), "findings": findings}, ensure_ascii=False))
        elif findings:
            for item in findings:
                ctx.out.line(f"stdin:{item['line']}:{item['col']} {item['kind']} -> {item['suggested_ref']}")
        else:
            ctx.out.line("ok: no secrets detected")
        if findings:
            sys.exit(1)
        return

    file_reports: list[dict[str, Any]] = []
    scanned = 0
    total = 0
    for raw_path in paths:
        target = Path(raw_path)
        if not target.exists():
            raise NotFound(f"no such path: {sanitize_path(raw_path)}")
        if target.is_dir():
            candidates = list(_iter_regular_files(target))
        else:
            candidates = [target]
        for cand in candidates:
            scanned += 1
            findings = scan_file(cand, scope="global")
            if findings:
                total += len(findings)
                file_reports.append({"path": sanitize_path(cand), "findings": findings})

    if as_json:
        ctx.out.line(json.dumps({
            "ok": total == 0,
            "count": total,
            "scanned_files": scanned,
            "files": file_reports,
        }, ensure_ascii=False))
    elif total:
        for entry in file_reports:
            for item in entry["findings"]:
                ctx.out.line(f"{entry['path']}:{item['line']}:{item['col']} {item['kind']} -> {item['suggested_ref']}")
    else:
        ctx.out.line(f"ok: no secrets detected ({scanned} file(s) scanned)")
    if total:
        sys.exit(1)


def _cmd_secret_scrub(a: Any, ctx: Context) -> None:
    if not getattr(a, "dry_run", False):
        raise Refused(
            "P0 only supports read-only `--dry-run`; pass `--dry-run` to inspect suspected secrets without modifying files"
        )
    report = scrub_dry_run(ctx, since=getattr(a, "since", None))
    if getattr(a, "json", False):
        ctx.out.line(json.dumps(report, ensure_ascii=False, indent=2))
        return

    ledger = report["ledger"]
    transcripts = report["transcripts"]
    summary = report["summary"]
    since_part = f" (since {report['since']})" if report.get("since") else ""
    ctx.out.line(f"secret scrub --dry-run{since_part} (read-only, no files modified):")
    ctx.out.line(
        f"  ledger (sent/helpers/conversation): {ledger['matched_files']}/{ledger['scanned_files']} file(s) matched, "
        f"{ledger['total_findings']} finding(s)"
    )
    for entry in ledger["files"]:
        kinds = ", ".join(dict.fromkeys(str(f["kind"]) for f in entry["findings"]))
        ctx.out.line(f"    - [{entry['category']}] {entry['path']}: {len(entry['findings'])} finding(s) ({kinds})")
    ctx.out.line(
        f"  transcripts (report-only, never rewritten): {transcripts['matched_files']}/{transcripts['scanned_files']} "
        f"file(s) matched, {transcripts['total_findings']} finding(s)"
    )
    for entry in transcripts["files"]:
        kinds = ", ".join(dict.fromkeys(str(f["kind"]) for f in entry["findings"]))
        ctx.out.line(f"    - [report-only] {entry['path']}: {len(entry['findings'])} finding(s) ({kinds})")
    if summary["total_findings"] == 0:
        ctx.out.line("ok: no suspected secrets found")
    else:
        ctx.out.line(f"total findings: {summary['total_findings']}")
        if summary["recommended_rotations"]:
            ctx.out.line("recommended rotations / handles: " + ", ".join(summary["recommended_rotations"]))


def _cmd_secret_doctor(a: Any, ctx: Context) -> None:
    fix = bool(getattr(a, "fix", False))
    report = audit_permissions(ctx.home, fix=fix)
    if getattr(a, "json", False):
        ctx.out.line(json.dumps(report, ensure_ascii=False, indent=2))
    else:
        for item in report["fixed"]:
            ctx.out.line(f"fixed {item['kind']} {item['path']} ({item['mode']} -> {item['expected']})")
        for item in report["issues"]:
            extra = f" ({item['error']})" if item.get("error") else ""
            ctx.out.line(
                f"loose {item['kind']} {item['path']}: mode {item['mode']} (expected {item['expected']}){extra}"
            )
        if report["ok"]:
            if report["fixed"]:
                ctx.out.line(f"ok: tightened {len(report['fixed'])} path(s) ({report['checked']} checked)")
            else:
                ctx.out.line(f"ok: permissions are tight ({report['checked']} checked)")
        else:
            ctx.out.line(
                f"found {len(report['issues'])} permission issue(s); run `pm.py secret doctor --fix` to tighten"
            )
    if not report["ok"]:
        sys.exit(1)


def cmd_secret(a: Any, ctx: Context | None = None) -> None:
    """Scan text/files for secrets, run read-only scrub dry-run reports, or audit/fix sensitive ledger permissions."""
    ctx = Context.from_env() if ctx is None else ctx
    try:
        sub = a.secret_cmd
        if sub == "check":
            _cmd_secret_check(a, ctx)
        elif sub == "scrub":
            _cmd_secret_scrub(a, ctx)
        elif sub == "doctor":
            _cmd_secret_doctor(a, ctx)
        else:
            raise Refused(f"unknown secret subcommand: {sub}")
    except PmError as err:
        exit_with(ctx, err)


def register_secret_command(sub: Any) -> None:
    sec = sub.add_parser("secret", help="scan for suspected plaintext secrets, dry-run scrub, and audit permissions")
    ss = sec.add_subparsers(dest="secret_cmd", required=True)

    ck = ss.add_parser("check", help="scan files or stdin for suspected plaintext secrets (never outputs values)")
    ck.add_argument("paths", nargs="*", help="file or directory paths to scan")
    ck.add_argument("--stdin", action="store_true", help="read text to scan from stdin")
    ck.add_argument("--json", action="store_true", help="output structured JSON findings")

    sc = ss.add_parser("scrub", help="scan ledger and transcript directories for suspected secrets (P0: --dry-run only)")
    sc.add_argument("--dry-run", action="store_true", help="read-only report without modifying any files")
    sc.add_argument("--since", help="only scan files modified within this window (e.g. 30d, 24h)")
    sc.add_argument("--json", action="store_true", help="output structured JSON report")

    dr = ss.add_parser("doctor", help="audit or tighten permissions on sent/, projects/*/helpers, and conversation.jsonl")
    dr.add_argument("--fix", action="store_true", help="tighten non-compliant directories to 0700 and files to 0600")
    dr.add_argument("--json", action="store_true", help="output structured JSON report")
