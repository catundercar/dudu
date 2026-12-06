"""Sending messages to workers: waiting until a herdr-core terminal's input is ready, queued sends a detached drain
types so the PM never blocks, and `update --send` back into a worker. Every keystroke into a worker terminal goes
through its own mailbox and typist lease (`messaging.typist`). Layer 3."""
from __future__ import annotations

import contextlib
import hashlib
import json
from dataclasses import dataclass
from pathlib import Path, PurePosixPath
from typing import Any, Callable, Mapping, Sequence

from ..agents.base import READY_MARKS
from ..agents.sessions import pi_folder, pm_sessions
from ..agents.trust import safe_workspace_dir, same_workspace_dir, task_workspace_dir, workspace_trust_allowed
from ..caller import Caller
from ..context import Context
from ..errors import Refused
from ..events.deliver import Delivery, deliver_later, deliverer_env
from ..events.stalls import REPORTED_STATUSES, StallWatcher
from ..events.supervisor import supervisor_env
from ..home import project_slug
from ..ledger.ledger import Change, Ledger
from ..ledger.task import ATTACHED, Task, hc_terminal_of
from ..osutil import shell_quote
from ..messaging.authz import authorize_envelope
from ..messaging.address import Endpoint, LogicalAddress, parse_legacy_endpoint
from ..messaging.envelope import P3_DIRECT, Envelope, extract_env_id, format_deliver_text, new_env_id
from ..messaging.mailbox import MailboxItem, MailboxStore
from ..messaging.principal import Principal, resolve_local_principal
from ..messaging.transport import DeliverOutcome
from ..project.conversation import Conversation
from ..project.project import ProjectRegistry
from ..messaging.typist import (
    DRAIN_WAIT_S,
    TypistLease,
    drain_endpoint,
    endpoint_mailbox,
    enqueue_for_endpoint,
    now_ms_of,
    transport_for,
    turn_moved_on,
    type_item_locked,
    unblock_endpoint,
)
from ..terminals.hc import terminal_record_status
from ..terminals.screen import (
    agy_confirmation_menu, agy_workspace_dialog, agy_workspace_drawing, codex_empty_input, is_hook_review_dialog,
    known_prompt_action, trust_keys, update_keys,
)
from .self_hosted import is_self_hosted_task, send_to_self_hosted, self_hosted_endpoint
from .sessions import _worker_caller, dispatched_with, find_session_for, worker_task_for_hook_for


@dataclass(frozen=True)
class SendBackResult:
    """Structured outcome of `Workers.send_back` (`update --send`)."""

    queued: bool
    message: str


def send_failure_reason(sent: Mapping[str, Any] | None, info: Mapping[str, Any] | None, term: str) -> str:
    """Human-readable reason why `hc send` to `term` did not start a turn."""
    err = sent.get("error") if isinstance(sent, Mapping) else None
    if isinstance(err, Mapping):
        why = err.get("message") or err.get("kind")
        if why:
            return str(why)
    state = info.get("state") if isinstance(info, Mapping) else None
    if state != "live":
        return f"hc:{term} is {state or 'gone'}" if term else "no herdr-core terminal of this machine"
    if isinstance(sent, Mapping) and "started" in sent and not sent.get("started"):
        return "turn did not start (started=false)"
    return "hc send failed or timed out"


def deliver_failure_reason(ctx: Context, out: DeliverOutcome | None, term: str) -> str:
    """Human-readable reason why a send to `term` did not go in, from the transport's outcome."""
    if out is None:
        return "hc send failed or timed out"
    if out.detail == "started_false" or (out.status == "typed" and out.started_turn is False):
        return "turn did not start (started=false)"
    if out.detail == "expired":
        return ctx.config.tr("it waited too long to be typed (the send that queued it stopped)",
                             "排队太久仍未打入（排它的发送进程已停止）")
    if out.detail == "typist_busy":
        return ctx.config.tr(f"another sender kept typing into hc:{term}", f"另一个发送方一直占着 hc:{term} 在打字")
    if out.status == "endpoint_gone":
        return f"hc:{term} is {out.detail or 'gone'}" if term else "no herdr-core terminal of this machine"
    if out.status == "blocked_prompt":
        return out.detail or f"hc:{term} is blocked on a prompt"
    if out.status == "timeout_uncertain":
        return "hc send failed or timed out"
    return out.detail or out.status or "hc send failed or timed out"


def worker_endpoint(term: str, *, kind: str = "") -> Endpoint | None:
    """The endpoint of herdr-core terminal `term` (`t5`, `hc:t5`, `<machine>/t5`)."""
    t = str(term or "").strip()
    if not t:
        return None
    return parse_legacy_endpoint(t if t.startswith("hc:") else f"hc:{t}", agent_kind=kind, runtime_hint="hc")


def tui_worker_endpoint(ctx, task, reg):
    """Resolve a formal worker in the owner's TUI session before handing it a scoped command."""
    session = reg.get("session")
    pane, workspace, agent = (task.get(key) for key in ("pane", "workspace", "agent"))
    if (not session or not pane or pane == reg.get("pane") or not workspace or not agent
            or not any(a.get("pane_id") == pane and a.get("name") == agent
                       for a in ctx.tui.agents(session=session))
            or (ctx.tui.pane_get(pane, session=session) or {}).get("workspace_id") != workspace):
        raise Refused("worker_identity_unverified")
    return Endpoint(runtime="tui", terminal=agent, workspace=session)


def tui_operation_mailbox(ctx, task, reg):
    scope = [ctx.store.task_project_slug(task), reg["session"], task["workspace"], task["pane"], task["id"]]
    key = hashlib.sha256(json.dumps(scope).encode()).hexdigest()
    return MailboxStore(ctx.home.endpoint_mailbox("tui-" + key), clock=ctx.clock, typist_dir=ctx.home.typists)


def acknowledge_tui_prompt(ctx, prompt, cwd):
    """Match a native UserPromptSubmit to one in-flight send at the same worker endpoint."""
    header = prompt.partition("\n")[0]
    env_id = extract_env_id(header)
    if not ctx.pane or not env_id or header != "#" + env_id or not ctx.caller.in_tui():
        return
    task, _ = worker_task_for_hook_for(ctx, cwd)
    if not task or task.get("workspace") != ctx.workspace:
        return
    reg = ctx.store.registration(ctx.store.task_project_slug(task)) or {}
    if reg.get("runtime") != "tui" or ctx.tui.socket_session() != reg.get("session"):
        return
    ep = tui_worker_endpoint(ctx, task, reg)
    mailbox = tui_operation_mailbox(ctx, task, reg)
    item = mailbox.get(env_id)
    if (item and item.envelope.kind == "cmd.send" and item.envelope.cause.get("task_id") == task["id"]
            and item.target_endpoint_uid == ep.uid and (item.intent or item.state == "typed")
            and format_deliver_text(item.envelope) == prompt):
        mailbox.transition(env_id, "consumed", from_states=("accepted", "typed"), clear_intent=True)


def tui_send_receipt(ctx, task, reg, op):
    mailbox = tui_operation_mailbox(ctx, task, reg)
    item = mailbox.get_by_key(op)
    if (not item or item.envelope.kind != "cmd.send" or item.envelope.cause.get("task_id") != task["id"]
            or not (item.state == "typed" or item.state == "accepted" and item.intent)):
        return item
    # Workers without a prompt hook can prove consumption from their persisted user turn.
    kind = dispatched_with(task)[0]
    reader = ctx.agents.sessions_reader()
    if reader is None or pm_sessions is None:
        return item
    try:
        if kind == "pi":
            cwd = task.get("worktree") or task.get("in_place") or task.get("repo")
            if not cwd:
                return item
            folder = ctx.agents.pi_sessions / pi_folder(Path(cwd).resolve())
            paths = sorted(folder.glob("*.jsonl"), key=lambda p: p.stat().st_mtime_ns, reverse=True)
            sessions = []
            for path in paths[:4]:
                if path.is_symlink() or not path.resolve().is_relative_to(ctx.agents.pi_sessions.resolve()):
                    continue
                sid, where = pm_sessions.pi_read_meta_head(path)
                if sid and where and Path(where).resolve() == Path(cwd).resolve():
                    sessions.append({"kind": kind, "id": sid, "path": str(path)})
        else:
            session = find_session_for(ctx, task)
            sessions = [session] if session else []
        anchor = "#" + item.envelope.env_id
        rendered = format_deliver_text(item.envelope)
        for session in sessions:
            for entry in reader.turns(session, limit=40).items:
                text = entry.get("text", "")
                if (entry.get("type") == "user" and isinstance(text, str)
                        and (text.partition("\n")[0] == anchor or (anchor in rendered and text == rendered))):
                    return mailbox.transition(item.envelope.env_id, "consumed", from_states=("accepted", "typed"),
                                              clear_intent=True)
    except (pm_sessions.SessionError, OSError):
        pass
    return item


def send_tui_operation(ctx, task, reg, text, op, kind, *, before_type=None):
    ep = tui_worker_endpoint(ctx, task, reg)
    slug = ctx.store.task_project_slug(task)
    envelope = terminal_envelope(ctx, text, kind=kind, task_id=task["id"], target=ep.terminal,
                                 idempotency_key=op, sender=Principal.pm(slug, epoch=reg.get("epoch") or 1),
                                 cause={"tui_operation": True})
    mailbox = tui_operation_mailbox(ctx, task, reg)
    lease = TypistLease(ctx, ep, mailbox)
    if not lease.try_acquire():
        raise Refused("worker_busy")
    try:
        item, fresh = mailbox.enqueue(envelope, endpoint_epoch=ep.epoch, target_endpoint_uid=ep.uid)
        if not fresh:
            raise Refused("previous_effect_unverified")
        tui_worker_endpoint(ctx, task, reg)
        if before_type:
            before_type()
        _, outcome = type_item_locked(ctx, mailbox, ep, item, transport_for(ctx, ep), timeout_s=70, close=False)
        if outcome.status != "typed":
            raise Refused("worker_delivery_unverified")
    finally:
        lease.release()


def terminal_envelope(
    ctx: Context,
    text: str,
    *,
    kind: str = "cmd.send",
    task_id: str = "",
    repo: str = "",
    target: str = "",
    priority: int = P3_DIRECT,
    idempotency_key: str = "",
    cause: Mapping[str, Any] | None = None,
    sender: Principal | None = None,
) -> Envelope:
    """An envelope for a worker / reviewer / helper terminal: `text` as the body, who sends it, and the task and
    project it is about (`cause`, read by whoever types it to run that send's reactions)."""
    now = now_ms_of(ctx)
    project = sender.project if sender and sender.role == "pm" else project_slug(repo) if repo else ""
    who = sender if sender is not None else resolve_local_principal(ctx, project)
    why = {"kind": kind.split(".", 1)[-1], "task_id": task_id, "repo": repo, **dict(cause or {})}
    env = Envelope(
        env_id=new_env_id(now),
        idempotency_key=idempotency_key,
        schema_version=1,
        created_ms=now,
        kind=kind,
        sender=who,
        recipient=LogicalAddress.worker(task_id or target or "terminal", project),
        project=project,
        cause=why,
        priority=priority,
        body={"text": text},
    )
    if sender and not authorize_envelope(sender, env).allowed:
        raise Refused("scope_denied")
    return env


def took_in(ctx: Context, ep: Endpoint, item: MailboxItem, out: DeliverOutcome) -> bool:
    """Whether a typed send went in: its turn started, the program reports no status, or the terminal moved on
    since (a later turn, or working: the agent queued it mid-turn). An idle terminal whose turn did not start
    dropped it (agy can): that is not delivered, as the lockless send this replaces judged."""
    if out.started_turn is not False:
        return True
    info = ctx.hc.get_raw(ep.hc_target, errors=True) if ep.runtime == "hc" and ep.hc_target else None
    if not isinstance(info, Mapping) or info.get("error") or info.get("state") != "live":
        return False
    pre_turn = int(item.meta.get("typed_pre_turn") or 0)
    status = info.get("status") if isinstance(info.get("status"), Mapping) else {}
    return int(info.get("turn") or 0) > pre_turn or status.get("state") == "working"


def _deliver_later_for(ctx: Context, repo: str, *, slug: str = "") -> None:
    """Start the project's deliverer when its PM is a desktop-app one (as `Workers._deliver_later`)."""
    eff_slug = slug or (ctx.store.folder_project_slug(repo) if repo else "")
    pm_target = eff_slug or repo
    if not pm_target:
        return
    if getattr(ctx, "_legacy", False):
        deliver_later(str(repo or eff_slug), slug=eff_slug)
    elif ProjectRegistry(ctx).app_pm(pm_target):
        Delivery(ctx, repo, slug=eff_slug or None).ensure_running()


def send_failed_for(ctx: Context, term: str, why: str, *, task_id: str = "", repo: str = "",
                    slug: str = "", quiet: bool = False) -> None:
    """A queued send into `term` did not go in: tell whoever has to know, as the lockless background send did. A
    worker-executed merge approval falls back to an exec helper; else the task (or the project) records why and wakes
    a desktop-app PM. `quiet` (the user's own words from the app): only a note on the task, where they look."""
    resolved_repo = repo or ""
    task = ctx.store.task(task_id) if task_id else None
    if quiet:
        if isinstance(task, dict) and task:
            msg = ctx.config.tr(f"your message to hc:{term} was not delivered ({why})",
                                f"你发给 hc:{term} 的消息没送到（{why}）")
            Ledger(ctx).change(task_id, lambda cur, ch: (ch.note_on(cur.raw, msg, source="harness"), cur.raw)[1])
        return
    if isinstance(task, dict) and task:
        resolved_repo = resolved_repo or task.get("repo") or ""
        pslug = slug or ctx.store.task_project_slug(task)
        la = task.get("land_approved")
        if (isinstance(la, dict) and la.get("executor") == "worker"
                and not task.get("landed") and task.get("status") not in REPORTED_STATUSES):
            if StallWatcher(ctx).fallback_land_to_helper(task, reason=f"approve send to hc:{term} failed ({why})",
                                                         term=term):
                return
        pm_target = pslug or resolved_repo
        wake = bool(pm_target and ProjectRegistry(ctx).app_pm(pm_target))
        msg = ctx.config.tr(
            f"async send to hc:{term} failed ({why}); check or triage with `pm.py triage {task_id}`",
            f"异步发送到 hc:{term} 失败（{why}）；可用 `pm.py triage {task_id}` 交给 helper 排查",
        )
        Ledger(ctx).change(
            task_id,
            lambda cur, ch: (
                ch.note_on(cur.raw, msg, by="harness", source="harness", **({"wake": True} if wake else {})),
                cur.raw,
            )[1],
        )
        if wake:
            _deliver_later_for(ctx, resolved_repo, slug=pslug)
    elif resolved_repo or slug:
        pslug = slug or (ctx.store.folder_project_slug(resolved_repo) if resolved_repo else "")
        pm_target = pslug or resolved_repo
        wake = bool(pm_target and ProjectRegistry(ctx).app_pm(pm_target))
        msg = ctx.config.tr(f"async send to hc:{term} failed ({why})", f"异步发送到 hc:{term} 失败（{why}）")
        Conversation(ctx, resolved_repo, slug=pslug or None).record(
            "event", by=f"hc:{term}", source="harness", text=msg, **({"wake": True} if wake else {}),
        )
        if wake:
            _deliver_later_for(ctx, resolved_repo, slug=pslug)


def send_reactions_for(
    ctx: Context, term: str, *, skip: Sequence[str] = (),
) -> tuple[Callable[[MailboxItem, DeliverOutcome], None], Callable[[MailboxItem, DeliverOutcome], None]]:
    """`(on_typed, on_failed)` for a drain of `term`: each send's own reactions, read from its envelope's `cause`,
    whoever types it (the drain it queued, another one, or a synchronous sender ahead of it). `skip`: the caller's
    own envelopes (a synchronous sender reports those itself)."""
    own = set(skip)

    def _cause(item: MailboxItem) -> dict[str, Any]:
        return dict(item.envelope.cause) if isinstance(item.envelope.cause, Mapping) else {}

    def on_typed(item: MailboxItem, _out: DeliverOutcome) -> None:
        why = _cause(item)
        task_id = str(why.get("task_id") or "")
        if item.envelope.env_id in own or not (why.get("round") and task_id):
            return
        with contextlib.suppress(Exception, SystemExit):
            if (ctx.store.task(task_id) or {}).get("status") == "in_progress":
                StallWatcher(ctx).round_handed(task_id, term, int(item.meta.get("typed_pre_turn") or 0))

    def on_failed(item: MailboxItem, out: DeliverOutcome) -> None:
        why = _cause(item)
        if item.envelope.env_id in own or not why.get("react"):
            return
        send_failed_for(ctx, term, deliver_failure_reason(ctx, out, term),
                        task_id=str(why.get("task_id") or ""), repo=str(why.get("repo") or ""),
                        slug=str(why.get("project_slug") or ""),
                        quiet=bool(why.get("quiet")))

    return on_typed, on_failed


def deliver_now_for(
    ctx: Context,
    ep: Endpoint,
    env: Envelope,
    *,
    timeout_s: float = 70.0,
    wait_s: float = DRAIN_WAIT_S,
    accept: Any = None,
    transport: Any = None,
) -> DeliverOutcome:
    """Queue `env` for `ep` and type it now under the endpoint's lease (with whatever was queued before it),
    waiting for another typist at most `wait_s`. Returns the outcome of `env`'s own send."""
    enqueue_for_endpoint(ctx, ep, env)
    on_typed, on_failed = send_reactions_for(ctx, ep.hc_target or ep.terminal, skip=[env.env_id])
    res = drain_endpoint(ctx, ep, wait_for=[env.env_id], wait_s=wait_s, timeout_s=timeout_s, accept=accept,
                         transport=transport, on_typed=on_typed, on_failed=on_failed)
    out = res.outcome_for(env.env_id)
    if out is not None:
        return out
    cur = endpoint_mailbox(ctx, ep).get(env.env_id)
    if cur is not None and cur.state in ("typed", "consumed", "answered"):
        started = cur.meta.get("typed_started")
        return DeliverOutcome(status="typed", started_turn=started if isinstance(started, bool) else None,
                              detail=f"already_{cur.state}")
    return DeliverOutcome(status="rejected", detail=(cur.last_error if cur is not None else "") or "not_sent")


def _round_handed_for(ctx: Context, task_id: str, term: str, turn: int | None = None) -> None:
    if turn is None:
        info = ctx.hc.get_raw(term) or {}
        turn = info.get("turn") or 0

    def _set_round(cur: Task | None, _ch: Change) -> dict[str, Any]:
        assert cur is not None
        raw = cur.raw
        raw["round"] = {"terminal": term, "at": ctx.clock.now(), "turn": turn}
        return raw

    Ledger(ctx).change(task_id, _set_round)


def _remote_worktree_matches(ctx: Context, task_id: str, term: str, trust: str | Path | None) -> bool:
    """RemoteWorkspace.prepare chose this exact path on this machine, including custom worktree roots."""
    path = PurePosixPath(str(trust or ""))
    if not path.is_absolute() or ".." in path.parts or not task_id:
        return False
    task = ctx.store.task(task_id) or {}
    remote = task.get("remote")
    machine, _, terminal = term.partition("/")
    return (isinstance(remote, Mapping) and task.get("status") in ATTACHED and not task.get("retired")
            and hc_terminal_of(task) == term and task.get("pane") in (None, "", f"hc:{term}")
            and remote.get("machine") == machine and remote.get("terminal") == terminal
            and remote.get("worktree") == str(trust))


def _local_task_dir_matches(ctx: Context, task_id: str, term: str, trust: str | Path | None) -> str:
    """Return `'worktree'` or `'in_place'` when `trust` matches an active local task's own recorded workspace."""
    raw = safe_workspace_dir(trust)
    if not raw or not task_id:
        return ""
    task = ctx.store.task(task_id) or {}
    switching = bool(task.get("switching"))
    if (task.get("status") not in ATTACHED or task.get("retired")
            or (term and not switching and hc_terminal_of(task) != term)
            or (term and not switching and task.get("pane") not in (None, "", f"hc:{term}"))):
        return ""
    expected = safe_workspace_dir(task_workspace_dir(task, store=ctx.store))
    if not expected or not same_workspace_dir(expected, raw):
        return ""
    if task.get("worktree"):
        return "worktree"
    review_of = str(task.get("review_of") or "").strip()
    if review_of:
        parent = ctx.store.task(review_of) or {}
        if isinstance(parent, Mapping) and parent.get("worktree"):
            return "worktree"
    return "in_place"


def _worktree_trust_repo(ctx: Context, trust: str | Path | None, trust_kind: str, ep: Endpoint, task_id: str) -> str:
    """For git worktree workers only, return the owning main repo root so Codex's worktree-root banner can verify both
    the worktree and its exact repository root. Never returns a broader parent repo for `--here` (`in_place`) tasks."""
    if trust_kind != "worktree":
        return ""
    if task_id:
        task = ctx.store.task(task_id) or {}
        if ep.machine:
            remote = task.get("remote") if isinstance(task.get("remote"), Mapping) else {}
            return safe_workspace_dir(remote.get("repo"))
        if task.get("worktree"):
            return safe_workspace_dir(task.get("repo"))
        review_of = str(task.get("review_of") or "").strip()
        if review_of:
            parent = ctx.store.task(review_of) or {}
            if isinstance(parent, Mapping) and parent.get("worktree"):
                return safe_workspace_dir(parent.get("repo") or task.get("repo"))
    if not ep.machine and trust and ctx.git.is_owned_worktree(trust):
        return safe_workspace_dir(ctx.git.main_root(trust))
    return ""


def _trusted_dir_kind(ctx: Context, trust: str | Path | None, term: str, task_id: str) -> str:
    if not trust:
        return ""
    target = term.removeprefix("hc:")
    remote = "/" in target
    if remote and task_id:
        return "worktree" if _remote_worktree_matches(ctx, task_id, target, trust) else ""
    if not remote and ctx.git.is_owned_worktree(trust):
        return "worktree"
    if not remote and task_id:
        matched = _local_task_dir_matches(ctx, task_id, target, trust)
        if matched:
            return matched
    return "quick" if ctx.home.is_owned_quick_work(trust, remote=remote) else ""


def is_trusted_dir(ctx: Context, trust: str | Path | None, *, term: str = "", task_id: str = "") -> bool:
    """True for a managed worker worktree, an active local task's recorded workspace, or a QuickSession sandbox."""
    return bool(_trusted_dir_kind(ctx, trust, term, task_id))


def send_when_ready_for(
    ctx: Context,
    term: str,
    text: str,
    *,
    tries: int = 8,
    pause: float = 3,
    strict: bool = False,
    trust: str | Path | None = None,
    stop_on_exit: bool = False,
    kind: str = "",
    seen: dict[str, Any] | None = None,
    task_id: str = "",
    checkpoint: Callable[[], None] | None = None,
    sender: Principal | None = None,
) -> bool:
    """Type text into an agent once its input is ready; a send that comes too early is refused."""
    if not checkpoint and getattr(ctx, "_legacy", False) and send_when_ready is not _DEFAULT_SEND_WHEN_READY:
        return bool(send_when_ready(
            term, text, tries=tries, pause=pause, strict=strict, trust=trust,
            stop_on_exit=stop_on_exit, kind=kind, seen=seen, **({"task_id": task_id} if task_id else {}),
        ))
    return _send_when_ready_impl(
        ctx, term, text, tries=tries, pause=pause, strict=strict, trust=trust,
        stop_on_exit=stop_on_exit, kind=kind, seen=seen, task_id=task_id, checkpoint=checkpoint, sender=sender,
    )


def _has_startup_hooks_blocked(info: Mapping[str, Any] | None) -> bool:
    """True when herdr-core reports Codex's named `startup/hooks` 7501 record as blocked."""
    records = info.get("records") if isinstance(info, Mapping) else None
    if not isinstance(records, Mapping):
        return False
    rec = records.get("startup/hooks")
    return isinstance(rec, Mapping) and str(rec.get("state") or "").strip().lower() == "blocked"


def _send_when_ready_impl(
    ctx: Context,
    term: str,
    text: str,
    *,
    tries: int = 8,
    pause: float = 3,
    strict: bool = False,
    trust: str | Path | None = None,
    stop_on_exit: bool = False,
    kind: str = "",
    seen: dict[str, Any] | None = None,
    task_id: str = "",
    checkpoint: Callable[[], None] | None = None,
    sender: Principal | None = None,
) -> bool:
    """The brief goes in as a `cmd.brief` envelope of the terminal's own mailbox, and the prompt keys and the
    send happen only while this holds the terminal's typist lease (a look where another typist has it is skipped;
    once taken, it is kept until this returns, so what others queue meanwhile goes in after the brief). The brief
    is queued only when it is typed: no other drain of the terminal can type it before the terminal is ready.
    A send that typed without starting a turn is checked on the next look: taken once the terminal moved on, else
    typed again (the same envelope, as the seat's opening prompt does)."""
    ep = worker_endpoint(term, kind=kind)
    if ep is None:
        return False
    trust_kind = _trusted_dir_kind(ctx, trust, term, task_id)
    cfg_allow_trust = workspace_trust_allowed(ctx.config.read()) if ctx.config is not None else True
    allow_trust = bool(trust_kind) and (trust_kind == "quick" or cfg_allow_trust)
    # Codex's first input can open a trust dialog before it starts reporting turns.
    verify_start = strict and kind == "codex" and trust_kind in ("worktree", "in_place")
    check_hook_race = strict and kind == "codex" and not verify_start
    pending_hook_check = False
    handled_counts = {"trust": 0, "update": 0}
    last_unblock_attempt: int | None = None
    retry_after_dialog = None
    drawing_screen = None
    confirm_only = not str(text or "")
    env = None if confirm_only else terminal_envelope(ctx, text, kind="cmd.brief", target=term, sender=sender, cause={"retry_unstarted": True})
    mailbox = endpoint_mailbox(ctx, ep)
    env_id = env.env_id if env is not None else ""
    transport = transport_for(ctx, ep)
    lease = TypistLease(ctx, ep, mailbox, ttl_s=float(pause) * 2 + 80.0)

    def _done(info: Mapping[str, Any]) -> bool:
        cur = mailbox.get(env_id) if env_id else None
        if cur is not None and cur.state == "typed":
            mailbox.transition(env_id, "answered", now_ms=now_ms_of(ctx), meta={"closed": "taken"})
        if seen is not None:
            seen["turn"] = info.get("turn") or 0
        return True

    try:
        for attempt in range(tries):
            ctx.clock.sleep(pause)
            if checkpoint:
                checkpoint()
            if (ep.machine and task_id and
                    (not trust_kind or not _remote_worktree_matches(ctx, task_id, ep.hc_target, trust))):
                if seen is not None:
                    seen["remote_dispatch_changed"] = True
                break  # A queued delivery must not type into a worker the task has since replaced.
            info = ctx.hc.get_raw(term) or {}
            if stop_on_exit and info.get("state") not in (None, "live"):
                break
            cur = mailbox.get(env_id) if env_id else None  # None until the first look that types it
            if cur is not None and cur.is_terminal():
                return cur.state == "answered"
            if cur is not None and cur.state == "typed" and turn_moved_on(
                    info, int(cur.meta.get("typed_pre_turn") or 0), int(cur.meta.get("typed_pre_status_ms") or 0)):
                return _done(info)
            status_state = terminal_record_status(info)[0]
            screen = ""
            if not status_state or status_state in ("blocked", "error") or allow_trust or trust_kind or kind in ("agy", "codex"):
                screen = ctx.hc.read(term)
            if _has_startup_hooks_blocked(info) or (screen and kind in ("codex", "") and is_hook_review_dialog(screen)):
                if seen is not None:
                    seen["hook_review"] = True
                break
            if screen:
                require_dir = (trust_kind != "quick")
                trust_repo = _worktree_trust_repo(ctx, trust, trust_kind, ep, task_id) if require_dir else ""
                pkind, keys = known_prompt_action(
                    screen,
                    allow_trust=allow_trust,
                    trust_dir=trust,
                    trust_repo=trust_repo or None,
                    agent_kind=kind,
                    require_trust_dir=require_dir,
                )
                dialog = agy_workspace_dialog(screen) if kind == "agy" else None
                if kind == "agy" and not keys and not dialog and agy_confirmation_menu(screen, agent_kind=kind):
                    # Agy draws its trust menu over several frames: a partial workspace menu gets one more look.
                    # Any other menu, or one that stays the same, is held for a person.
                    if (agy_workspace_drawing(screen) and screen != drawing_screen and attempt < tries - 1):
                        drawing_screen = screen
                        continue
                    if seen is not None:
                        seen["agy_dialog"] = "approval"
                    break
                drawing_screen = None
                if dialog and keys and handled_counts["trust"] and attempt < tries - 1:
                    continue  # Let the menu disappear. A delayed redraw is not a second consent request.
                if dialog and (not keys or handled_counts["trust"]):
                    if seen is not None:
                        seen["agy_dialog"] = "trust"
                    break
                if keys and handled_counts.get(pkind, 0) < 2:
                    if not lease.try_acquire():
                        continue
                    if dialog and task_id and not ep.machine:
                        task = ctx.store.task(task_id) or {}
                        expected_dir = safe_workspace_dir(task_workspace_dir(task, store=ctx.store))
                        switching = bool(task.get("switching"))
                        if (task.get("status") != "in_progress" or task.get("retired")
                                or (not switching and hc_terminal_of(task) != term)
                                or not same_workspace_dir(expected_dir, dialog[0])):
                            if seen is not None:
                                seen["agy_dialog"] = "trust"
                            break
                    if unblock_endpoint(ctx, ep, keys, expected_screen=screen, transport=transport, lease=lease):
                        handled_counts[pkind] = handled_counts.get(pkind, 0) + 1
                        last_unblock_attempt = attempt
                        retry_after_dialog = pkind if cur is not None and cur.state == "typed" else None
                    continue
            # Only a verified active bottom interactive dialog (trust/update) blocks delivery; never use broad keyword
            # matching (`classify_stuck_screen`) to block an idle agent whose prior reply mentioned words like
            # "trust this folder", "429", or "rate limit".
            active_prompt = bool(
                screen and (
                    trust_keys(screen)
                    or update_keys(screen)
                    or is_hook_review_dialog(screen)
                    or (kind == "agy" and agy_confirmation_menu(screen, agent_kind=kind))
                    or bool(agy_workspace_dialog(screen))
                )
            )
            if pending_hook_check and not active_prompt and status_state not in ("blocked", "error"):
                return _done(info)
            # After dismissing a startup dialog on a stateless terminal, give the TUI 2 polls to finish booting.
            min_stateless = max(2, last_unblock_attempt + 2) if last_unblock_attempt is not None else 2
            ready_states = ("working", "idle", "done") if confirm_only else ("idle", "done")
            if status_state:
                ready = (not active_prompt) and (status_state in ready_states)
            elif confirm_only:
                # For `takes_prompt=True` startup confirmation, allow exit once non-empty interactive/output text
                # appears with no active startup dialog (avoiding a 60s wait when hooks/status have not fired).
                min_output = (last_unblock_attempt + 1) if last_unblock_attempt is not None else 1
                ready = (not strict) and (not active_prompt) and bool(screen.strip()) and (attempt >= min_output)
            else:
                # Without strict, a program that reports no status at all gets the text after a short wait.
                ready = (not strict) and (not active_prompt) and (attempt >= min_stateless)
            stateless_retry = (verify_start and retry_after_dialog == "trust" and not status_state
                               and codex_empty_input(screen))
            marked = False
            if not ready and not active_prompt and kind and not status_state:
                if not screen:
                    screen = ctx.hc.read(term)
                marked = stateless_retry or any(m in screen for m in READY_MARKS.get(kind, ()))
            if confirm_only:
                if ready or marked:
                    return _done(info)
                continue
            if not (ready or marked) or not lease.try_acquire():
                continue
            if kind == "agy" and ctx.hc.read(term) != screen:
                continue
            if cur is None:
                assert env is not None
                _mailbox, cur = enqueue_for_endpoint(ctx, ep, env)
            elif cur.state == "typed":  # typed earlier without its turn starting, and nothing moved since
                if verify_start and cur.meta.get("typed_started") is None:
                    # A startup dialog may consume the first submission. Retry only once Codex has
                    # returned to idle or to its empty startup composer, with no pending draft.
                    if not (retry_after_dialog and (status_state == "idle" or stateless_retry) and attempt >= min_stateless
                            and not (info.get("has_draft") or info.get("draft"))):
                        continue
                retry_after_dialog = None
                cur = mailbox.transition(env_id, "accepted", now_ms=now_ms_of(ctx), hold_reason="retry_unstarted",
                                         clear_intent=True)
            if cur.state != "accepted":
                continue
            cur, out = type_item_locked(ctx, mailbox, ep, cur, transport, timeout_s=70.0, close=False)
            if out.status != "typed":
                continue
            # A ready marker permits typing. It cannot acknowledge a managed Codex worker's first turn.
            if out.started_turn is True:
                return _done(info)
            if not verify_start and (out.started_turn is None or marked):
                if check_hook_race and out.started_turn is None and attempt < tries - 1:
                    pending_hook_check = True
                    continue
                return _done(info)
        # Given up: the brief fails while the lease is still held, so no other drain types it later.
        cur = mailbox.get(env_id) if env_id else None
        if cur is not None and cur.state in ("accepted", "typed"):
            mailbox.transition(cur.envelope.env_id, "failed", now_ms=now_ms_of(ctx), error="not_ready",
                               hold_reason="not_ready", clear_intent=True)
        return False
    finally:
        lease.release()


def send_async_later_for(
    ctx: Context,
    term: str,
    message: str,
    *,
    task_id: str = "",
    repo: str = "",
    pre_turn: int | None = None,
    timeout: int = 180,
    kind: str = "cmd.send",
    idempotency_key: str = "",
    sender: Principal | None = None,
) -> bool:
    """Queue `message` for herdr-core terminal `term` and leave typing it to a detached drain of that terminal's
    mailbox, so the PM never blocks."""
    if sender is None and getattr(ctx, "_legacy", False) and send_async_later is not _DEFAULT_SEND_ASYNC_LATER:
        return bool(send_async_later(
            term, message, task_id=task_id, repo=repo, pre_turn=pre_turn, timeout=timeout,
        ))
    return _send_async_later_impl(
        ctx, term, message, task_id=task_id, repo=repo, pre_turn=pre_turn, timeout=timeout, kind=kind,
        idempotency_key=idempotency_key, sender=sender,
    )


def queue_send_for(
    ctx: Context,
    term: str,
    env: Envelope,
    *,
    timeout: int = 180,
) -> Envelope:
    """Queue `env` for herdr-core terminal `term` and start a detached `pm.py _drain-endpoint` that types it under
    the terminal's lease (and runs that send's reactions: the round handed, or the PM told it failed)."""
    ep = worker_endpoint(term)
    if ep is None:
        raise Refused(ctx.config.tr(f"no herdr-core terminal {term!r}", f"没有 herdr-core 终端 {term!r}"))
    _mailbox, item = enqueue_for_endpoint(ctx, ep, env)
    args = ["_drain-endpoint", term, "--env", item.envelope.env_id, "--timeout", str(int(timeout))]
    env_vars = deliverer_env() if getattr(ctx, "_legacy", False) else supervisor_env(ctx.procs.clean_session_env())
    ctx.procs.spawn_pm(args, env=env_vars, cwd=ctx.home.root)
    return item.envelope


def _send_async_later_impl(
    ctx: Context,
    term: str,
    message: str,
    *,
    task_id: str = "",
    repo: str = "",
    pre_turn: int | None = None,
    timeout: int = 180,
    kind: str = "cmd.send",
    idempotency_key: str = "",
    sender: Principal | None = None,
) -> bool:
    del pre_turn  # the drain records the terminal's turn right before it types (the C3 intent)
    env = terminal_envelope(ctx, str(message), kind=kind, task_id=task_id, repo=repo, target=term,
                            idempotency_key=idempotency_key, sender=sender, cause={"round": bool(task_id), "react": True})
    queue_send_for(ctx, term, env, timeout=timeout)
    return True


def send_ready_later_for(
    ctx: Context,
    term: str,
    message_file: str | Path,
    *,
    kind: str = "",
    trust: str = "",
    strict: bool = False,
    stop_on_exit: bool = False,
    task_id: str = "",
    repo: str = "",
    unlink: bool = False,
    helper_owner_kind: str = "",
    helper_owner_id: str = "",
    helper_slug: str = "",
    helper_name: str = "",
) -> bool:
    """Run `send_when_ready` in a detached background process so PM startup commands return immediately."""
    if getattr(ctx, "_legacy", False) and send_ready_later is not _DEFAULT_SEND_READY_LATER:
        return bool(send_ready_later(
            term, message_file, kind=kind, trust=trust, strict=strict, stop_on_exit=stop_on_exit,
            task_id=task_id, repo=repo, unlink=unlink, helper_owner_kind=helper_owner_kind,
            helper_owner_id=helper_owner_id, helper_slug=helper_slug, helper_name=helper_name,
        ))
    return _send_ready_later_impl(
        ctx, term, message_file, kind=kind, trust=trust, strict=strict, stop_on_exit=stop_on_exit,
        task_id=task_id, repo=repo, unlink=unlink, helper_owner_kind=helper_owner_kind,
        helper_owner_id=helper_owner_id, helper_slug=helper_slug, helper_name=helper_name,
    )


def _send_ready_later_impl(
    ctx: Context,
    term: str,
    message_file: str | Path,
    *,
    kind: str = "",
    trust: str = "",
    strict: bool = False,
    stop_on_exit: bool = False,
    task_id: str = "",
    repo: str = "",
    unlink: bool = False,
    helper_owner_kind: str = "",
    helper_owner_id: str = "",
    helper_slug: str = "",
    helper_name: str = "",
) -> bool:
    args = ["_deliver-ready", term, "--file", str(message_file)]
    if kind:
        args += ["--kind", kind]
    if trust:
        args += ["--trust", str(trust)]
    if strict:
        args.append("--strict")
    if stop_on_exit:
        args.append("--stop-on-exit")
    if unlink:
        args.append("--unlink")
    if task_id:
        args += ["--task", task_id]
    if repo:
        args += ["--repo", repo]
    if helper_owner_kind:
        args += ["--helper-owner-kind", helper_owner_kind, "--helper-owner-id", helper_owner_id,
                 "--helper-slug", helper_slug, "--helper-name", helper_name]
    env = deliverer_env() if getattr(ctx, "_legacy", False) else supervisor_env(ctx.procs.clean_session_env())
    ctx.procs.spawn_pm(args, env=env, cwd=ctx.home.root)
    return True


def send_back_for(ctx: Context, task: Any, text: str, *, wait: bool = False) -> SendBackResult:
    """`update --send`: deliver the note into the task's worker, as `[from <this pane>] <note>`, once the entry is
    written. From a PM terminal this runs asynchronously by default; pass `wait=True` to wait synchronously.
    Raises `Refused(..., code=1, stream="stdout")` when the worker is gone or send fails."""
    raw = task.raw if isinstance(task, Task) else task
    message = f"[from {ctx.pane or 'pm.py'}] {text}"
    if is_self_hosted_task(raw):
        ep = self_hosted_endpoint(raw)
        out = send_to_self_hosted(ctx, raw, message, kind="cmd.send")
        if out.status == "rejected":
            raise Refused(
                ctx.config.tr(
                    f"{raw['id']}: the note was recorded but not sent ({out.detail})",
                    f"{raw['id']}：已记入台账，但没发出去（{out.detail}）",
                ),
                code=1,
                stream="stdout",
            )
        where = ep.legacy_pane if ep is not None else "self_hosted"
        return SendBackResult(
            queued=out.status != "typed",
            message=ctx.config.tr(f"{raw['id']}: queued for {where}", f"{raw['id']}：已入队给 {where}"),
        )
    term = hc_terminal_of(raw)
    info = (ctx.hc.get_raw(term) or {}) if term and "/" not in term else {}
    if info.get("state") == "live" and not wait and _worker_caller(ctx).is_pm_caller(raw):
        send_async_later_for(
            ctx, term, message, task_id=raw["id"], repo=raw.get("repo") or "",
            pre_turn=info.get("turn") or 0, timeout=180,
        )
        return SendBackResult(
            queued=True,
            message=ctx.config.tr(f"{raw['id']}: queued async send to hc:{term}", f"{raw['id']}：已异步发送给 hc:{term}"),
        )
    out: DeliverOutcome | None = None
    ep = worker_endpoint(term) if term else None
    if info.get("state") == "live" and ep is not None:
        env = terminal_envelope(ctx, message, task_id=raw["id"], repo=raw.get("repo") or "", target=term)
        out = deliver_now_for(ctx, ep, env, timeout_s=180, accept=lambda it, o: took_in(ctx, ep, it, o))
    if out is not None and out.status == "typed":
        if Ledger(ctx).load(raw["id"]).get("status") == "in_progress":
            _round_handed_for(ctx, raw["id"], term, info.get("turn") or 0)
        return SendBackResult(
            queued=False,
            message=ctx.config.tr(f"{raw['id']}: sent to hc:{term}", f"{raw['id']}：已发给 hc:{term}"),
        )
    why = deliver_failure_reason(ctx, out, term) if out is not None else send_failure_reason({}, info, term)
    target = term or raw.get("pane") or "<terminal>"
    raise Refused(
        ctx.config.tr(
            f"{raw['id']}: the note was recorded but not sent ({why}). Send it by hand: pm.py send {target} "
            f"{shell_quote(message)}",
            f"{raw['id']}：已记入台账，但没发出去（{why}）。手动发送：pm.py send {target} {shell_quote(message)}",
        ),
        code=1,
        stream="stdout",
    )


# --- Legacy module-level shims (Stages 1-5 compatibility) ---


def send_when_ready(
    term: str,
    text: str,
    tries: int = 8,
    pause: float = 3,
    strict: bool = False,
    trust: str | Path | None = None,
    stop_on_exit: bool = False,
    kind: str = "",
    seen: dict[str, Any] | None = None,
    task_id: str = "",
) -> bool:
    return _send_when_ready_impl(
        Context.from_env(), term, text, tries=tries, pause=pause, strict=strict,
        trust=trust, stop_on_exit=stop_on_exit, kind=kind, seen=seen, task_id=task_id,
    )


_DEFAULT_SEND_WHEN_READY = send_when_ready


def send_async_later(
    term: str,
    message: str,
    *,
    task_id: str = "",
    repo: str = "",
    pre_turn: int | None = None,
    timeout: int = 180,
) -> bool:
    return _send_async_later_impl(
        Context.from_env(), term, message, task_id=task_id, repo=repo, pre_turn=pre_turn, timeout=timeout,
    )


_DEFAULT_SEND_ASYNC_LATER = send_async_later


def send_ready_later(
    term: str,
    message_file: str | Path,
    *,
    kind: str = "",
    trust: str = "",
    strict: bool = False,
    stop_on_exit: bool = False,
    task_id: str = "",
    repo: str = "",
    unlink: bool = False,
    helper_owner_kind: str = "",
    helper_owner_id: str = "",
    helper_slug: str = "",
    helper_name: str = "",
) -> bool:
    return _send_ready_later_impl(
        Context.from_env(), term, message_file, kind=kind, trust=trust, strict=strict,
        stop_on_exit=stop_on_exit, task_id=task_id, repo=repo, unlink=unlink,
        helper_owner_kind=helper_owner_kind, helper_owner_id=helper_owner_id,
        helper_slug=helper_slug, helper_name=helper_name,
    )


_DEFAULT_SEND_READY_LATER = send_ready_later
