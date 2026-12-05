"""`pm.py service start|ls|stop`: resident services hosted outside every agent's process tree. Layer 4."""
from __future__ import annotations

import argparse
import json
from pathlib import Path
from typing import Any

from ..context import Context
from ..errors import PmError, Refused
from ..project.project import ProjectRegistry
from ..project.services import Services
from .emit import exit_with


def _line(rec: dict[str, Any]) -> str:
    where = rec.get("terminal") or rec.get("log") or ""
    state = rec.get("state") or ("running" if rec.get("alive") else "gone")
    return f"{rec['name']}\t{state}\tpid {rec.get('pid')}\t{rec.get('host')} {where}\t{' '.join(rec.get('argv') or [])}"


_START_OPTS = {"--repo": "repo", "--cwd": "cwd", "--json": "json"}


def split_start_argv(words: list[str]) -> tuple[dict[str, Any], list[str]]:
    """Options written between the name and the command, and the command with every argument it was given.

    `argparse.REMAINDER` keeps whatever follows the name, and Python versions differ on whether it drops the
    separating `--`. Only a leading run of this command's own options is read as options; the first `--` after
    them is the separator, and the command keeps any later `--` (`-- npm run dev -- --port 3999`)."""
    opts: dict[str, Any] = {}
    i = 0
    while i < len(words):
        word = words[i]
        key, eq, value = word.partition("=")
        if key not in _START_OPTS:
            break
        if key == "--json":
            if eq:
                break
            opts["json"] = True
            i += 1
        elif eq:
            opts[_START_OPTS[key]] = value
            i += 1
        elif i + 1 < len(words):
            opts[_START_OPTS[key]] = words[i + 1]
            i += 2
        else:
            raise Refused(f"{key} needs a value")
    rest = words[i:]
    if rest[:1] == ["--"]:
        rest = rest[1:]
    return opts, rest


def cmd_service(a: Any, ctx: Context | None = None) -> None:
    """Start, list and stop the project's resident services (dev servers, HTTP servers, watchers)."""
    ctx = Context.from_env() if ctx is None else ctx
    try:
        reg = ProjectRegistry(ctx)
        services = Services(ctx, reg.project_root_for(a.repo) or a.repo)
        if a.service_cmd == "start":
            opts, argv = split_start_argv(list(a.argv))
            a.repo = opts.get("repo") or a.repo
            a.cwd = opts.get("cwd") or a.cwd
            a.json = bool(opts.get("json")) or a.json
            services = Services(ctx, reg.project_root_for(a.repo) or a.repo)
            rec = services.start(a.name, argv, cwd=a.cwd or Path(a.repo).resolve())
            out = dict(rec, alive=True)
        elif a.service_cmd == "stop":
            out = services.stop(a.name)
        else:
            items = services.list()
            if a.json:
                ctx.out.line(json.dumps({"services": items}, ensure_ascii=False))
            else:
                for rec in items:
                    ctx.out.line(_line(rec))
            return
    except PmError as err:
        exit_with(ctx, err)
        return
    if a.json:
        ctx.out.line(json.dumps(out, ensure_ascii=False))
    else:
        verb = "started" if a.service_cmd == "start" else ("stopped" if out.get("stopped") else "removed")
        ctx.out.line(f"{verb}: {_line(out)}")


def register_service_command(sub):
    sv = sub.add_parser(
        "service",
        help="host a resident service (dev server, HTTP server, watcher) outside the agent's process tree, so it "
             "neither holds up the agent's retirement nor goes down with its terminal",
    )
    ss = sv.add_subparsers(dest="service_cmd", required=True)
    st = ss.add_parser("start", help="start a service in a terminal of its own (hc) or a detached session with a log")
    st.add_argument("name", help="1-24 of a-z 0-9 _ -, unique in the project")
    st.add_argument("argv", nargs=argparse.REMAINDER, help="-- <command> [args...]")
    st.add_argument("--repo", default=".")
    st.add_argument("--cwd", help="working directory (default: --repo, the current directory)")
    st.add_argument("--json", action="store_true")
    ls = ss.add_parser("ls", help="list the project's services and whether each still runs")
    ls.add_argument("--repo", default=".")
    ls.add_argument("--json", action="store_true")
    sp = ss.add_parser("stop", help="stop a service and forget it")
    sp.add_argument("name")
    sp.add_argument("--repo", default=".")
    sp.add_argument("--json", action="store_true")
