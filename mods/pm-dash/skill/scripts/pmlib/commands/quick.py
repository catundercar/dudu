"""No Workspace / Quick Agents CLI commands (`pm.py quick ...`). Layer 4."""
from __future__ import annotations

import json
from pathlib import Path
import sys

from ..agents.sessions import pm_sessions
from ..context import Context
from ..errors import IdentityError, PmError, StoreError
from ..quick.service import QuickSessions
from ..store import VersionConflict
from .emit import exit_with


def _read_text_input(a, *, words_attr: str = "words", allow_empty: bool = False) -> str:
    if getattr(a, "from_file", None) is not None:
        raw = sys.stdin.read() if a.from_file == "-" else Path(a.from_file).read_text(encoding="utf-8")
    elif getattr(a, "text", None) is not None:
        raw = a.text
    elif getattr(a, words_attr, None):
        raw = " ".join(a.words)
    else:
        raw = ""
    text = raw.strip()
    if not text and not allow_empty:
        raise ValueError("give the message text positionally or with --text / --from")
    return text


def cmd_quick(a, ctx=None):
    ctx = Context.from_env() if ctx is None else ctx
    svc = QuickSessions(ctx)
    cmd = a.quick_cmd
    session_err = pm_sessions.SessionError if pm_sessions is not None else ()
    try:
        if cmd in ("new", "start"):
            text = _read_text_input(a, allow_empty=(cmd == "new"))
            out = svc.create(
                text=text,
                title=a.title or "",
                profile=a.profile or "",
                kind=a.kind or "",
                model=a.model or "",
                effort=a.effort or "",
                advisor=a.advisor or "",
                machine=a.machine or "",
                project=a.project or "",
                attachments=a.attachment or (),
                msg_id=a.msg_id or "",
                async_send=bool(a.async_send),
            )
            if a.json:
                ctx.out.line(json.dumps(out, ensure_ascii=False))
            else:
                tag = " (deduped)" if out.get("deduped") else ""
                proj_part = f"  project={out['project_slug']}" if out.get("project_slug") else ""
                ctx.out.line(f"{out['id']}{tag}{proj_part}  pane={out.get('pane') or '-'}  cwd={out.get('cwd') or ''}")
            return

        if cmd == "send":
            text = _read_text_input(a, allow_empty=False)
            out = svc.send(
                a.id,
                text,
                msg_id=a.msg_id or "",
                question=a.question or "",
                attachments=a.attachment or (),
                async_send=bool(a.async_send),
            )
            if a.json:
                ctx.out.line(json.dumps(out, ensure_ascii=False))
            else:
                tag = " (deduped)" if out.get("deduped") else (" (resumed)" if out.get("resumed") else "")
                ctx.out.line(f"{out['id']}{tag}  pane={out.get('pane') or '-'}  status={out.get('status') or 'sent'}")
            return

        if cmd == "ls":
            rows = svc.ls(
                include_archived=bool(a.all),
                archived_only=bool(a.archived),
                project=a.project or "",
                unlinked=bool(a.unlinked),
                with_summary=bool(a.summary),
            )
            if a.json:
                ctx.out.line(json.dumps({"quick_sessions": rows}, ensure_ascii=False))
            else:
                for row in rows:
                    where = f"@{row['machine']}" if row.get("machine") else "local"
                    proj = f"  project={row['project_slug']}" if row.get("project_slug") else ""
                    summ = f"  — {row['recent_summary']}" if row.get("recent_summary") else ""
                    ctx.out.line(f"{row['id']}  [{row['status']}]  {where}{proj}  {row.get('kind') or '-'}  {row['title']}{summ}")
                if not rows:
                    ctx.out.line("no quick sessions")
            return

        if cmd == "show":
            out = svc.show(a.id)
            if a.json:
                ctx.out.line(json.dumps(out, ensure_ascii=False))
            else:
                proj = f"  project={out['project_slug']}" if out.get("project_slug") else ""
                ctx.out.line(f"{out['id']}  [{out['status']}]{proj}  {out['title']}")
                ctx.out.line(f"  cwd={out['cwd']}  pane={out.get('pane') or '-'}  files={out.get('scratch_files_count', 0)}")
                if out.get("recent_summary"):
                    ctx.out.line(f"  summary={out['recent_summary']}")
            return

        if cmd == "summary":
            out = svc.summary(a.id, limit=a.limit)
            if a.json:
                ctx.out.line(json.dumps(out, ensure_ascii=False))
            else:
                proj = f"  project={out['project_slug']}" if out.get("project_slug") else ""
                ctx.out.line(f"{out['id']}  [{out['status']}]{proj}  {out['title']}")
                if out.get("recent_summary"):
                    ctx.out.line(f"  {out['recent_summary']}")
                for t in out.get("recent_turns") or ():
                    ctx.out.line(f"  [{t['role']}] {t['text']}")
            return

        if cmd == "link":
            out = svc.link(a.id, a.project)
            if a.json:
                ctx.out.line(json.dumps(out, ensure_ascii=False))
            else:
                ctx.out.line(f"{out['id']} linked -> {out['project_slug']} ({out['project_name']})")
            return

        if cmd == "unlink":
            out = svc.unlink(a.id)
            if a.json:
                ctx.out.line(json.dumps(out, ensure_ascii=False))
            else:
                ctx.out.line(f"{out['id']} unlinked")
            return

        if cmd in ("handoff", "send-to-pm"):
            text = _read_text_input(a, allow_empty=True)
            to_target = "pm" if cmd == "send-to-pm" else (a.to or "pm")
            out = svc.handoff(
                a.id,
                to=to_target,
                project=a.project or "",
                text=text,
                doc_path=getattr(a, "doc_path", None) or "",
                if_version=getattr(a, "if_version", None),
                msg_id=a.msg_id or "",
            )
            if a.json:
                ctx.out.line(json.dumps(out, ensure_ascii=False))
            elif out.get("target") == "library":
                doc = out.get("doc") or {}
                ctx.out.line(f"{out['id']} -> {out['project_slug']} docs/{doc.get('path', '')} (v={doc.get('version', '')})")
            else:
                deliv = out.get("delivery") or {}
                ctx.out.line(f"{out['id']} -> pm:{out['project_slug']} ({deliv.get('status') or 'sent'}, msg_id={out.get('msg_id') or ''})")
            return

        if cmd == "session":
            out = svc.session_turns(a.id, before=a.before, after=a.after, limit=a.limit)
            ctx.out.line(json.dumps(out, ensure_ascii=False))
            return

        if cmd == "files":
            target_path = a.read_path or a.path
            out = svc.files(a.id, read_path=target_path, limit=a.limit)
            if a.json:
                ctx.out.line(json.dumps(out, ensure_ascii=False))
            elif target_path:
                if out.get("binary"):
                    ctx.out.line(f"[binary file: {out['path']} ({out.get('size', 0)} bytes)]")
                else:
                    ctx.out.line(out.get("text") or "")
            else:
                for item in out.get("files") or ():
                    ctx.out.line(f"{item['path']}  ({item['size']} bytes)")
                if not out.get("files"):
                    ctx.out.line("no scratch files")
            return

        if cmd == "rename":
            out = svc.rename(a.id, a.title)
            if a.json:
                ctx.out.line(json.dumps(out, ensure_ascii=False))
            else:
                ctx.out.line(f"{out['id']} -> {out['title']}")
            return

        if cmd == "stop":
            out = svc.stop(a.id, close=bool(a.close))
            if a.json:
                ctx.out.line(json.dumps(out, ensure_ascii=False))
            else:
                ctx.out.line(f"{out['id']} stopped" + (" (terminal closed)" if out.get("closed") else ""))
            return

        if cmd == "archive":
            out = svc.archive(a.id)
            if a.json:
                ctx.out.line(json.dumps(out, ensure_ascii=False))
            else:
                ctx.out.line(f"{out['id']} archived")
            return

        if cmd in ("restore", "unarchive"):
            out = svc.restore(a.id)
            if a.json:
                ctx.out.line(json.dumps(out, ensure_ascii=False))
            else:
                ctx.out.line(f"{out['id']} restored")
            return

        if cmd == "delete":
            out = svc.delete(a.id)
            if a.json:
                ctx.out.line(json.dumps(out, ensure_ascii=False))
            else:
                ctx.out.line(f"{out['id']} deleted")
            return

        if cmd == "promote":
            out = svc.promote(
                a.id,
                name=a.name,
                folders=a.folders,
                kind=a.kind,
                model=a.model,
                git_init=bool(a.git_init),
                keep_quick=bool(a.keep_quick),
                no_app_space=bool(a.no_app_space),
            )
            if a.json:
                ctx.out.line(json.dumps(out, ensure_ascii=False))
            else:
                ctx.out.line(f"{out['id']} promoted -> {out['slug']} ({out['cwd']})")
            return

        raise ValueError(f"unknown quick command: {cmd}")
    except VersionConflict as exc:
        ctx.out.line(json.dumps({"error": "conflict", "message": str(exc), "current": exc.current}, ensure_ascii=False))
        sys.exit(4)
    except (StoreError, IdentityError):
        raise
    except PmError as exc:
        exit_with(ctx, exc)
    except session_err as exc:
        sys.exit(str(exc))
    except (ValueError, FileNotFoundError) as exc:
        sys.exit(str(exc).strip("'\""))


def register_quick_command(sub):
    qk = sub.add_parser("quick", help="manage independent No Workspace / Quick Agent sessions")
    within = qk.add_subparsers(dest="quick_cmd", required=True)

    for verb, about in (
        ("new", "create a quick session sandbox (and optionally send the opening prompt)"),
        ("start", "create a quick session sandbox, launch the agent, and send the opening prompt"),
    ):
        p = within.add_parser(verb, help=about)
        p.add_argument("--text", help="opening prompt text")
        p.add_argument("--from", dest="from_file", help="file containing opening prompt (- for stdin)")
        p.add_argument("--title", help="explicit session title")
        p.add_argument("--profile", help="worker profile (e.g. light, standard, hard, neon-medium, carbon)")
        p.add_argument("--kind", help="agent kind (claude, agy, codex, pi)")
        p.add_argument("--model", help="explicit model override")
        p.add_argument("--effort", help="reasoning effort override")
        p.add_argument("--advisor", help="advisor override")
        p.add_argument("--on", dest="machine", help="run on a connected remote hc machine")
        p.add_argument("--project", help="optional registered project slug to link (brings project folder context without creating tasks/branches/worktrees)")
        p.add_argument("--attachment", action="append", help="attachment file path (repeatable)")
        p.add_argument("--msg-id", help="client-generated unique message id for idempotency")
        p.add_argument("--async", dest="async_send", action="store_true", help="deliver opening prompt asynchronously")
        p.add_argument("--json", action="store_true", help="output JSON")
        p.add_argument("words", nargs="*", help="opening prompt text")

    ps = within.add_parser("send", help="send a follow-up message or question answer to a quick session")
    ps.add_argument("id", help="quick session id")
    ps.add_argument("--text", help="message text")
    ps.add_argument("--from", dest="from_file", help="file containing message text (- for stdin)")
    ps.add_argument("--question", default="", help="question key this message answers, if any")
    ps.add_argument("--attachment", action="append", help="attachment file path (repeatable)")
    ps.add_argument("--msg-id", help="client-generated unique message id for idempotency")
    ps.add_argument("--async", dest="async_send", action="store_true", help="deliver asynchronously via endpoint drain")
    ps.add_argument("--json", action="store_true", help="output JSON")
    ps.add_argument("words", nargs="*", help="message text")

    pls = within.add_parser("ls", help="list quick sessions")
    pls.add_argument("--all", action="store_true", help="include archived sessions")
    pls.add_argument("--archived", action="store_true", help="show only archived sessions")
    pls.add_argument("--project", help="filter to temporary sessions linked to this project slug")
    pls.add_argument("--unlinked", action="store_true", help="show only unlinked temporary sessions")
    pls.add_argument("--summary", action="store_true", help="include recent read-only summary for each session")
    pls.add_argument("--json", action="store_true", help="output JSON")

    psh = within.add_parser("show", help="show one quick session's metadata and scratch files")
    psh.add_argument("id", help="quick session id")
    psh.add_argument("--json", action="store_true", help="output JSON")

    psm = within.add_parser("summary", help="read-only metadata and recent conversation summary of a quick session (PM-safe, zero LLM tokens)")
    psm.add_argument("id", help="quick session id")
    psm.add_argument("--limit", type=int, default=8, help="max recent turns to include (default 8)")
    psm.add_argument("--json", action="store_true", help="output JSON")

    plk = within.add_parser("link", help="link or switch a quick session to an existing registered project")
    plk.add_argument("id", help="quick session id")
    plk.add_argument("--project", required=True, help="target registered project slug, name, or folder")
    plk.add_argument("--json", action="store_true", help="output JSON")

    pul = within.add_parser("unlink", help="unlink a quick session from its project")
    pul.add_argument("id", help="quick session id")
    pul.add_argument("--json", action="store_true", help="output JSON")

    pho = within.add_parser("handoff", help="send a quick session summary/note to the linked project PM or save it to project Library docs")
    pho.add_argument("id", help="quick session id")
    pho.add_argument("--to", choices=("pm", "library"), default="pm", help="destination: pm (default) or library")
    pho.add_argument("--project", help="override target registered project slug (default: session's linked project)")
    pho.add_argument("--text", help="explicit summary/note text (default: auto-generated from recent turns)")
    pho.add_argument("--from", dest="from_file", help="file containing summary/note text (- for stdin)")
    pho.add_argument("--path", dest="doc_path", help="relative docs/ path when --to library (default: quick/<id>.md)")
    pho.add_argument("--if-version", dest="if_version", help="expected version (or 'new') when --to library")
    pho.add_argument("--msg-id", help="client-generated message id for idempotent PM delivery")
    pho.add_argument("--json", action="store_true", help="output JSON")
    pho.add_argument("words", nargs="*", help="explicit summary/note text")

    psp = within.add_parser("send-to-pm", help="send a quick session summary or note to the linked project PM")
    psp.add_argument("id", help="quick session id")
    psp.add_argument("--project", help="override target registered project slug (default: session's linked project)")
    psp.add_argument("--text", help="explicit summary/note text (default: auto-generated from recent turns)")
    psp.add_argument("--from", dest="from_file", help="file containing summary/note text (- for stdin)")
    psp.add_argument("--msg-id", help="client-generated message id for idempotent PM delivery")
    psp.add_argument("--json", action="store_true", help="output JSON")
    psp.add_argument("words", nargs="*", help="explicit summary/note text")

    pse = within.add_parser("session", help="read paginated conversation transcript for a quick session as JSON")
    pse.add_argument("id", help="quick session id")
    pse.add_argument("--before", type=int, help="byte offset to read before")
    pse.add_argument("--after", type=int, help="byte offset to read after")
    pse.add_argument("--limit", type=int, default=120, help="max items in one window (default 120)")

    pf = within.add_parser("files", help="list or safely read files in a quick session's work/ sandbox")
    pf.add_argument("id", help="quick session id")
    pf.add_argument("path", nargs="?", help="relative path inside work/ to read")
    pf.add_argument("--read", dest="read_path", help="relative path inside work/ to read")
    pf.add_argument("--limit", type=int, default=500, help="max files to list (default 500)")
    pf.add_argument("--json", action="store_true", help="output JSON")

    prn = within.add_parser("rename", help="rename a quick session")
    prn.add_argument("id", help="quick session id")
    prn.add_argument("title", help="new session title")
    prn.add_argument("--json", action="store_true", help="output JSON")

    pst = within.add_parser("stop", help="interrupt the active turn or close the backing PTY")
    pst.add_argument("id", help="quick session id")
    pst.add_argument("--close", action="store_true", help="kill the backing PTY (preserving session for --resume)")
    pst.add_argument("--json", action="store_true", help="output JSON")

    par = within.add_parser("archive", help="archive a quick session (stops live PTY, preserves files)")
    par.add_argument("id", help="quick session id")
    par.add_argument("--json", action="store_true", help="output JSON")

    for verb, about in (
        ("restore", "restore an archived quick session"),
        ("unarchive", "restore an archived quick session"),
    ):
        pre = within.add_parser(verb, help=about)
        pre.add_argument("id", help="quick session id")
        pre.add_argument("--json", action="store_true", help="output JSON")

    pdl = within.add_parser("delete", help="permanently delete a quick session and its sandbox files")
    pdl.add_argument("id", help="quick session id")
    pdl.add_argument("--json", action="store_true", help="output JSON")

    ppr = within.add_parser("promote", help="promote a quick session to a formal Project")
    ppr.add_argument("id", help="quick session id")
    ppr.add_argument("--name", help="new project display name (default: session title)")
    ppr.add_argument("--folder", dest="folders", action="append", help="workspace folder path (repeatable)")
    ppr.add_argument("--kind", help="PM agent kind override")
    ppr.add_argument("--model", help="PM model override")
    ppr.add_argument("--git-init", action="store_true", help="run git init when initializing a new folder")
    ppr.add_argument("--keep-quick", action="store_true", help="do not archive the quick session after promotion")
    ppr.add_argument("--no-app-space", action="store_true", help="skip creating a Herdr desktop space")
    ppr.add_argument("--json", action="store_true", help="output JSON")
