"""Always-on PM P4: an idle project PM sleeps, and the next inbox event wakes it in the same native session.

On by default: a project sleeps unless the user turned it off for it (`pm.py dormancy off`, kept as `"enabled": false`);
with it off nothing here changes what the PM does. A seat too old to wait for a wake is never put to sleep.

The seat terminal stays (its address, its `hc parent` tree, its place in Herdr); only the agent process in it ends.
`projects/<slug>/dormancy.json` holds the project's setting and the PM's state, guarded by `dormancy.lock`:

    awake ──(deliverer: idle >= idle_s, nothing owed)──> sleeping ──(an inbox event)──> waking ──(seat)──> awake

* Sleep. The project's deliverer, which already watches the PM, checks every condition on each quiet look and only
  after two quiet looks in a row and `idle_s` of quiet: the setting is on, the PM is a local hc seat (not the
  restricted foreground host, not a remote machine), no rotation is under way, the PM reports idle with its turn ended,
  no envelope waits in or is being typed into its mailbox and no batch is due, no task of the project is in progress
  or in review, its session can be resumed natively (`agent_session` of the kind that runs), and nothing runs in the
  background under the agent: neither work nor a service, and no service the project registered (`pm.py service`)
  shares its process group. Then, holding the PM endpoint's typist lease (so nobody types into it meanwhile), it
  checks the mailbox once more, stores the checkpoint (session, argv, conversation offset) and stops only the agent's
  own process group. The seat sees its child end on purpose and waits; services and workers live in terminals of
  their own and are never signalled.
* Wake. Whoever finds something owed to a sleeping PM asks for a wake: the deliverer (a user message, a worker report,
  an `event.timer`, an `event.approval`, anything that reaches its batch or the PM's mailbox) and every sender that
  would type into it (`deliver_under_typist_lock` keeps the envelope queued instead). Only the first request moves
  sleeping to waking; every later one, from any process, finds it waking and adds nothing: one wake per sleep. The
  seat alone starts processes, under its `seat.lock`, so there is never a second PM.
* Resume. The seat starts the engine's native resume of the stored session (`claude --resume <id>`, `codex resume
  <id>`, ...). When the engine cannot resume or the resumed process ends before it is up, the seat starts a new
  session from the handover with the checkpoint in its opening message and says so in the project conversation.
  Either way the events that woke it are then delivered as one batch, once the PM is idle.

The PM stays always-on to the user: `pm.py state` shows it `idle` with `dormancy.state`, never offline. Layer 3."""
from __future__ import annotations

import contextlib
import json
import os
from pathlib import Path
from typing import Any, Iterable, Mapping

from .. import osutil
from ..agents.base import READY_MARKS
from ..errors import Refused
from ..store import file_lock, lock_file, registration_slug, unlock_file, valid_slug, write_atomic
from .operations import _seat_lock_held, legacy_seat_files
from .services import Services

DEFAULT_IDLE_S = 55 * 60   # with Claude's idle pre-compaction (~55 min): a resumed session reloads the compacted one
MIN_IDLE_S = 60            # the shortest idle time the CLI accepts
MAX_IDLE_S = 7 * 24 * 3600
QUIET_LOOKS = 2            # quiet looks in a row before a sleep, as a rotation's retirement asks
RESUME_CONFIRM_S = 20.0    # how long the seat watches a resumed process before it counts as up
RESUME_GRACE_S = 2.0       # a resume that fails (an unknown session) ends within this; a ready mark before is not enough
WAKE_POLL_S = 0.5          # how often a sleeping seat looks for a wake request (a small file read)
ACTIVE_TASK_STATUSES = ("in_progress", "review")
STATES = ("awake", "sleeping", "waking")
LOG_KEEP = 400             # lines kept in dormancy.log
SEAT_CAPABILITY = 1        # seat.json `dormancy`: the seat that runs this code can wait for a wake and resume
STOP_GRACE_S = 15.0        # a sleep whose agent still runs after this was never completed (a crash before the stop)
WAKE_LOCK_TIMEOUT_S = 2.0  # how long a sender waits for dormancy.lock to ask for a wake (it holds its envelope anyway)
DEFAULT_ENABLED = True     # a project without a setting sleeps; only an explicit `"enabled": false` keeps it resident


def setting_on(cfg: Mapping[str, Any]) -> bool:
    """Whether a dormancy.json (or none: `{}`) lets the PM sleep: on unless the user turned it off."""
    raw = cfg.get("enabled")
    return DEFAULT_ENABLED if raw is None else raw is True


def _now_ms(ctx: Any) -> int:
    return int(float(ctx.clock.time()) * 1000)


class Dormancy:
    """The dormancy setting and state of one project's PM (`projects/<slug>/dormancy.json`)."""

    def __init__(self, ctx: Any, slug: str, *, seat_root: Path | None = None) -> None:
        """`slug`: the project's own slug, which keys the setting and state (two projects whose folders share a name
        never share them). `seat_root`: the folder holding the seat's seat.lock and seat.json (the repository's,
        `home.project_for(repo)`), when it is not the slug's own."""
        self.ctx = ctx
        self.slug = slug
        self.root = ctx.home.project(slug).root
        self.seat_root = Path(seat_root) if seat_root is not None else self.root
        self.path = self.root / "dormancy.json"
        self.lock = self.root / "dormancy.lock"
        self.log_path = self.root / "dormancy.log"

    # ── reading and writing ────────────────────────────────────────────────────────────────────────────────────────

    def read(self) -> dict[str, Any]:
        try:
            data = json.loads(self.path.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            return {}
        return data if isinstance(data, dict) else {}

    def _write(self, data: Mapping[str, Any]) -> None:
        write_atomic(self.path, (json.dumps(data, ensure_ascii=False, sort_keys=True) + "\n").encode("utf-8"))

    def _log(self, event: str, **fields: Any) -> None:
        row = {"t": _now_ms(self.ctx), "event": event, **{k: v for k, v in fields.items() if v not in (None, "")}}
        with contextlib.suppress(OSError):
            self.root.mkdir(parents=True, exist_ok=True)
            lines = self.log_path.read_text(encoding="utf-8").splitlines() if self.log_path.is_file() else []
            lines = [*lines[-(LOG_KEEP - 1):], json.dumps(row, ensure_ascii=False, sort_keys=True)]
            write_atomic(self.log_path, ("\n".join(lines) + "\n").encode("utf-8"))

    def history(self, limit: int = 20) -> list[dict[str, Any]]:
        try:
            lines = self.log_path.read_text(encoding="utf-8").splitlines()
        except OSError:
            return []
        out = []
        for line in lines[-limit:]:
            with contextlib.suppress(ValueError):
                out.append(json.loads(line))
        return out

    def _change(self, fn: Any, *, timeout: float | None = None) -> Any:
        """Run `fn(state) -> (new_state | None, result)` under the lock; a None state leaves the file as it is."""
        self.root.mkdir(parents=True, exist_ok=True)
        with file_lock(self.lock, **({"timeout": timeout} if timeout is not None else {})):
            cur = self.read()
            new, result = fn(dict(cur))
            if new is not None and new != cur:
                self._write(new)
            return result

    # ── the setting ────────────────────────────────────────────────────────────────────────────────────────────────

    def enabled(self) -> bool:
        return setting_on(self.read())

    def idle_s(self) -> int:
        raw = self.read().get("idle_s")
        return int(raw) if isinstance(raw, int) and not isinstance(raw, bool) and raw > 0 else DEFAULT_IDLE_S

    def configure(self, *, enabled: bool | None = None, idle_s: int | None = None,
                  keep_warm_until_ms: int | None = None) -> dict[str, Any]:
        """Change the setting. Turning it off while the PM sleeps asks for a wake: off means a resident PM again."""
        if idle_s is not None and not 0 < int(idle_s) <= MAX_IDLE_S:
            raise Refused(f"idle time must be between 1s and {MAX_IDLE_S // 86400}d")

        def change(cur: dict[str, Any]):
            if enabled is not None:
                cur["enabled"] = bool(enabled)
            if idle_s is not None:
                cur["idle_s"] = int(idle_s)
            if keep_warm_until_ms is not None:
                cur["keep_warm_until_ms"] = int(keep_warm_until_ms)
            cur.setdefault("state", "awake")
            return cur, dict(cur)

        out = self._change(change)
        self._log("configure", enabled=out.get("enabled"), idle_s=out.get("idle_s"),
                  keep_warm_until_ms=keep_warm_until_ms)
        if enabled is False and out.get("state") == "sleeping":
            self.request_wake("dormancy turned off", by="user")
            out = self.read()
        return out

    # ── the state ──────────────────────────────────────────────────────────────────────────────────────────────────

    def state(self) -> str:
        st = self.read().get("state")
        return st if st in STATES else "awake"

    def seat_running(self) -> bool:
        """Whether a `pm.py seat` holds this project's seat.lock (a dormant state without one is stale)."""
        path = self.seat_root / "seat.lock"
        if not path.exists():
            return False
        try:
            with open(path, "a+") as f:
                lock_file(f)
                unlock_file(f)
        except OSError:
            return True
        return False

    def dormant(self) -> bool:
        """Whether the PM sleeps or is being woken now: nothing may be typed into its terminal. A state left behind
        by a seat that is gone does not count (its terminal is offline and says so itself)."""
        return self.state() in ("sleeping", "waking") and self.seat_running()

    def begin_sleep(self, *, agent_pid: int, kind: str, argv: Iterable[str], session: Mapping[str, Any],
                    terminal: str, checkpoint: Mapping[str, Any] | None = None) -> bool:
        """awake -> sleeping, with what the seat needs to resume. False when off or not awake (nothing changes)."""
        now = _now_ms(self.ctx)

        def change(cur: dict[str, Any]):
            if not setting_on(cur) or cur.get("state", "awake") != "awake":
                return None, False
            cur.update(state="sleeping", since_ms=now, agent_pid=int(agent_pid), kind=kind, argv=list(argv),
                       session={"kind": session.get("kind"), "id": session.get("id")}, terminal=terminal,
                       checkpoint=dict(checkpoint or {}), sleeps=int(cur.get("sleeps") or 0) + 1)
            cur.pop("wake", None)
            return cur, True

        ok = self._change(change)
        if ok:
            self._log("sleep", agent_pid=agent_pid, kind=kind, session=session.get("id"), terminal=terminal)
        return bool(ok)

    def cancel_sleep(self, agent_pid: int, reason: str) -> None:
        """sleeping -> awake when the agent could not be stopped after all (it still runs)."""
        def change(cur: dict[str, Any]):
            if cur.get("state") != "sleeping" or cur.get("agent_pid") != agent_pid:
                return None, False
            cur["state"] = "awake"
            return cur, True

        if self._change(change):
            self._log("sleep_cancelled", agent_pid=agent_pid, reason=reason)

    def slept(self, agent_pid: int) -> bool:
        """Whether the seat's child `agent_pid` ended because it was put to sleep (not a crash or a quit)."""
        cur = self.read()
        return cur.get("state") in ("sleeping", "waking") and cur.get("agent_pid") == agent_pid

    def request_wake(self, reason: str, *, by: str = "", timeout: float | None = None) -> tuple[bool, str]:
        """sleeping -> waking, once: `(True, wake_id)` for the request that moved it; `(False, wake_id)` when a wake is
        already asked for (the same id), `(False, "")` when the PM does not sleep. Safe from any process."""
        now = _now_ms(self.ctx)
        wake_id = f"wake-{now}-{os.getpid()}-{os.urandom(3).hex()}"

        def change(cur: dict[str, Any]):
            st = cur.get("state")
            if st == "waking":
                return None, (False, str((cur.get("wake") or {}).get("id") or ""))
            if st != "sleeping":
                return None, (False, "")
            cur["state"] = "waking"
            cur["wake"] = {"id": wake_id, "reason": str(reason)[:200], "by": by, "requested_ms": now}
            return cur, (True, wake_id)

        moved, wid = self._change(change, timeout=timeout)
        if moved:
            self._log("wake_requested", wake=wid, reason=reason, by=by)
        return moved, wid

    def finish_wake(self, wake_id: str, *, mode: str, reason: str = "", agent_pid: int | None = None) -> None:
        """waking -> awake once the seat has started the PM again (`mode`: resumed or fallback)."""
        now = _now_ms(self.ctx)

        def change(cur: dict[str, Any]):
            if (cur.get("wake") or {}).get("id") != wake_id:
                return None, False
            wake = dict(cur.get("wake") or {})
            cur["state"] = "awake"
            cur["last_wake"] = {**wake, "mode": mode, "reason": reason, "done_ms": now,
                                "slept_ms": int(cur.get("since_ms") or 0),
                                **({"agent_pid": agent_pid} if agent_pid else {})}
            cur["wakes"] = int(cur.get("wakes") or 0) + 1
            if mode == "fallback":
                cur["fallbacks"] = int(cur.get("fallbacks") or 0) + 1
            for key in ("wake", "agent_pid"):
                cur.pop(key, None)
            return cur, True

        if self._change(change):
            self._log("wake_" + mode, wake=wake_id, reason=reason, agent_pid=agent_pid)

    def reset(self, reason: str) -> None:
        """Back to awake when the seat starts another session (a rotation) or starts or ends itself."""
        def change(cur: dict[str, Any]):
            if cur.get("state") not in ("sleeping", "waking"):
                return None, False
            cur["state"] = "awake"
            for key in ("wake", "agent_pid"):
                cur.pop(key, None)
            return cur, True

        if self._change(change):
            self._log("reset", reason=reason)

    def reconcile(self) -> bool:
        """Undo a sleep that never happened: the state says sleeping or waking, but the agent it put to sleep still runs
        in the seat (seat.json still names it) well after the stop should have ended it, as when the deliverer died
        between storing the sleep and signalling. Back to awake, so nothing waits for a wake the seat will never see.
        True when it reset the state."""
        cur = self.read()
        pid = cur.get("agent_pid")
        if cur.get("state") not in ("sleeping", "waking") or type(pid) is not int or pid <= 1:
            return False
        if (_now_ms(self.ctx) - int(cur.get("since_ms") or 0)) < STOP_GRACE_S * 1000 or not osutil.pid_alive(pid):
            return False
        try:
            seat = json.loads((self.seat_root / "seat.json").read_text(encoding="utf-8"))
        except (OSError, ValueError):
            return False
        if not isinstance(seat, dict) or seat.get("agent_pid") != pid:
            return False

        def change(st: dict[str, Any]):
            if st.get("state") not in ("sleeping", "waking") or st.get("agent_pid") != pid:
                return None, False
            st["state"] = "awake"
            for key in ("wake", "agent_pid"):
                st.pop(key, None)
            return st, True

        if self._change(change):
            self._log("sleep_undone", agent_pid=pid, reason="agent still running")
            return True
        return False

    def snapshot(self) -> dict[str, Any]:
        """What `pm.py state` and `dormancy status` show (no argv, no checkpoint)."""
        cur = self.read()
        out = {"enabled": setting_on(cur), "idle_s": self.idle_s(),
               "state": self.state() if self.seat_running() else "awake"}
        for key in ("since_ms", "keep_warm_until_ms", "sleeps", "wakes", "fallbacks"):
            if cur.get(key):
                out[key] = cur[key]
        if isinstance(cur.get("last_wake"), dict):
            out["last_wake"] = {k: v for k, v in cur["last_wake"].items()
                                if k in ("mode", "reason", "done_ms", "requested_ms", "by")}
        return out


# ── deciding to sleep ──────────────────────────────────────────────────────────────────────────────────────────────


def resumable_session(ctx: Any, rec: Mapping[str, Any], kind: str) -> dict[str, Any] | None:
    """The PM's native session when the running engine can resume it, else None (then it is never put to sleep)."""
    sess = rec.get("agent_session")
    if not isinstance(sess, Mapping) or not sess.get("id") or (sess.get("kind") or "claude") != kind:
        return None
    try:
        if not ctx.agents.resume_argv(kind, str(sess["id"])):
            return None
    except Exception:  # noqa: BLE001 - an unknown kind cannot resume
        return None
    return {"kind": kind, "id": str(sess["id"])}


def services_sharing_group(ctx: Any, repo: str, agent_pid: int) -> list[str]:
    """Names of the project's registered services whose process is in the agent's process group (stopping that group
    would take them down). Hosted (hc) services run in terminals of their own and are never in it."""
    out = []
    try:
        records = Services(ctx, repo)._read() if repo else []
    except Exception:  # noqa: BLE001 - an unreadable record: treat as nothing known, the jobs check still runs
        records = []
    for rec in records:
        pid = rec.get("pid")
        if type(pid) is not int or pid <= 1:
            continue
        if pid == agent_pid:
            out.append(str(rec.get("name")))
            continue
        with contextlib.suppress(OSError, AttributeError):
            if os.getpgid(pid) == agent_pid:
                out.append(str(rec.get("name")))
    return out


def sleep_blocker(ctx: Any, *, dorm: Dormancy, rec: Mapping[str, Any], ep: Any, info: Mapping[str, Any],
                  seat: Mapping[str, Any], term: str, rotation_hold: Any, rotation_files: Iterable[Path],
                  tasks: Iterable[Mapping[str, Any]], mailbox_busy: bool, turn_state: str,
                  now_ms: int) -> str:
    """Why the PM may not sleep now ("" when nothing stands in the way except the idle time). Cheap checks first; the
    process-table look comes last."""
    cfg = dorm.read()
    if not setting_on(cfg):
        return "disabled"
    if int(cfg.get("keep_warm_until_ms") or 0) > now_ms:
        return "keep_warm"
    if dorm.state() != "awake":
        return "not_awake"
    if rec.get("machine") or rec.get("runtime") != "hc" or getattr(ep, "runtime", "") != "hc":
        return "unsupported_runtime"
    if seat.get("foreground_host") or seat.get("terminal") != term or not isinstance(seat.get("agent_pid"), int):
        return "no_seat"
    if int(seat.get("dormancy") or 0) < SEAT_CAPABILITY:
        return "seat_unsupported"  # an older seat would end, not wait, when its agent is stopped
    if not dorm.seat_running():
        return "no_seat"
    if rotation_hold or any(Path(p).exists() for p in rotation_files):
        return "rotation"
    status = (info.get("status") or {}) if isinstance(info.get("status"), Mapping) else {}
    if status.get("state") not in ("idle", "done"):
        return "busy"
    if turn_state == "working":
        return "turn"
    if mailbox_busy:
        return "inbox"
    for t in tasks:
        if t.get("status") in ACTIVE_TASK_STATUSES:
            return "active_task"
    kind = str(seat.get("kind") or rec.get("agent") or "claude")
    if resumable_session(ctx, rec, kind) is None:
        return "no_resumable_session"
    agent_pid = int(seat["agent_pid"])
    try:
        jobs = ctx.procs.background_jobs({"pid": agent_pid})
    except Exception:  # noqa: BLE001 - a process table that cannot be read: do not stop anything
        return "background_unknown"
    if jobs:
        return "background_work"
    if services_sharing_group(ctx, str(rec.get("repo") or ""), agent_pid):
        return "service_in_group"
    return ""


def put_to_sleep(ctx: Any, dorm: Dormancy, *, mailbox: Any, ep: Any, rec: Mapping[str, Any],
                 seat: Mapping[str, Any], read_seat: Any, checkpoint: Mapping[str, Any],
                 still_idle: Any = None, stop: Any = None) -> tuple[bool, str]:
    """Stop the PM's agent process for a sleep: under the endpoint's typist lease, check the mailbox and the seat once
    more, store the state, then end the agent's own process group. Returns (slept, why_not)."""
    stop_fn = osutil.stop_pid_group if stop is None else stop
    idle_now = (lambda: True) if still_idle is None else still_idle
    agent_pid = int(seat["agent_pid"])
    kind = str(seat.get("kind") or rec.get("agent") or "claude")
    session = resumable_session(ctx, rec, kind)
    if session is None:
        return False, "no_resumable_session"
    now = _now_ms(ctx)
    owner_pid = os.getpid()
    owner = f"{owner_pid}:dormancy:{os.urandom(4).hex()}"
    if not mailbox.acquire_typist_lease(ep.uid, owner_pid, ttl_ms=60_000, now_ms=now, owner=owner):
        return False, "typist_busy"
    try:
        if mailbox.active_items(("accepted", "queued", "typed")):
            return False, "inbox"
        now_seat = read_seat() or {}
        if (now_seat.get("agent_pid") != agent_pid or now_seat.get("terminal") != seat.get("terminal")
                or int(now_seat.get("dormancy") or 0) < SEAT_CAPABILITY):
            return False, "seat_changed"
        if not idle_now():  # a turn began since the look (a hook, the user typing in the terminal): never stop it
            return False, "busy"
        if not dorm.begin_sleep(agent_pid=agent_pid, kind=kind, argv=seat.get("argv") or [], session=session,
                                terminal=str(seat.get("terminal") or ""), checkpoint=checkpoint):
            return False, "state"
        try:
            if not idle_now():
                dorm.cancel_sleep(agent_pid, "a turn began")
                return False, "busy"
            stop_fn(agent_pid)
        except BaseException as exc:  # still running (or this process is going down): stay awake
            dorm.cancel_sleep(agent_pid, f"stop failed: {type(exc).__name__}: {exc}")
            if not isinstance(exc, Exception):
                raise
            return False, "stop_failed"
        return True, ""
    finally:
        mailbox.release_typist_lease(ep.uid, owner_pid, owner=owner)


# ── waking: what the seat starts ──────────────────────────────────────────────────────────────────────────────────


def model_of(argv: Iterable[str]) -> str:
    args = list(argv)
    for i, a in enumerate(args):
        if a == "--":
            break
        if a == "--model" and i + 1 < len(args):
            return str(args[i + 1])
        if a.startswith("--model="):
            return a.split("=", 1)[1]
    return ""


def checkpoint_summary(ctx: Any, slug: str, cur: Mapping[str, Any], limit: int = 6, width: int = 400) -> str:
    """A few lines of where the conversation stood when the PM went to sleep, for a session that starts afresh."""
    conv = ctx.home.project(slug).conversation
    rows: list[str] = []
    with contextlib.suppress(OSError):
        size = conv.stat().st_size
        with open(conv, "rb") as f:
            f.seek(max(0, size - 64 * 1024))
            tail = f.read().decode("utf-8", errors="replace").splitlines()
        for line in reversed(tail):
            try:
                ev = json.loads(line)
            except ValueError:
                continue
            kind = ev.get("type") or ev.get("role") if isinstance(ev, dict) else None
            if kind not in ("user", "pm") or ev.get("notice"):
                continue
            text = " ".join(str(ev.get("text") or "").split())
            if text:
                rows.append(f"- {kind}: {text[:width]}")
            if len(rows) >= limit:
                break
    rows.reverse()
    sess = cur.get("session") if isinstance(cur.get("session"), Mapping) else {}
    head = f"session {sess.get('id') or '?'} ({sess.get('kind') or cur.get('kind') or '?'})"
    return head + ("\n" + "\n".join(rows) if rows else "")


def fallback_prompt(ctx: Any, name: str, reason: str, summary: str) -> str:
    handover = f"{ctx.procs.pm_script()} handover"
    return ctx.config.tr(
        f"[from pm.py seat] You were woken from dormancy, but your previous session could not be resumed natively "
        f"({reason}). This is a new session. Run `{handover}` for {name} and continue the project conversation; the "
        f"events that woke you follow once you are idle. Where it stood:\n{summary}",
        f"[from pm.py seat] 你从休眠中被唤醒，但上一会话无法原生续接（{reason}），这是一个新会话。运行 `{handover}` "
        f"读取 {name} 的交接并继续项目对话；唤醒你的事件会在你空闲后送达。休眠前的进展：\n{summary}",
    )


def confirm_resume(ctx: Any, proc: Any, term: str, kind: str, start_ms: int, *, wait: float | None = None,
                   poll: float = 0.2, grace: float | None = None) -> tuple[bool, str]:
    """Watch a resumed PM process until it shows it is really up: (True, "ready") once its terminal reports it idle
    after it started (a status newer than the start, or the engine's ready mark while the terminal's foreground is
    this process); (False, why) when it ends first, reports an error, or shows no ready sign within the wait (then
    the seat starts a new session from the handover). Without a terminal to read there is no sign to wait for: a
    process still running after the wait is taken as up."""
    limit = RESUME_CONFIRM_S if wait is None else wait
    grace_s = RESUME_GRACE_S if grace is None else grace
    start = ctx.clock.monotonic()
    while True:
        rc = proc.poll()
        if rc is not None:
            screen = ""
            if term:
                with contextlib.suppress(Exception):
                    screen = ctx.hc.screen_line(term) or ""
            return False, f"exited with code {rc}" + (f" ({screen})" if screen else "")
        elapsed = ctx.clock.monotonic() - start
        if term and elapsed >= grace_s:
            info = ctx.hc.get_raw(term) or {}
            status = info.get("status") if isinstance(info.get("status"), Mapping) else {}
            sms = int(info.get("status_ms") or 0)
            if status.get("state") == "error":
                return False, "the resumed session reported an error"
            if status.get("state") in ("idle", "done") and sms > 0 and sms >= start_ms - 500:
                return True, "ready"
            fg = info.get("foreground") if isinstance(info.get("foreground"), Mapping) else {}
            marks = READY_MARKS.get(kind, ())
            if marks and fg.get("pid") == proc.pid:
                with contextlib.suppress(Exception):
                    if any(m in (ctx.hc.read(term) or "") for m in marks):
                        return True, "ready"
        if elapsed >= limit:
            if not term:
                return True, "running"
            return False, f"not ready within {int(limit)}s"
        ctx.clock.sleep(poll)


def wake_kinds(items: Iterable[Mapping[str, Any]], envelopes: Iterable[Any]) -> str:
    """What is waiting for the PM, in a few words, for the log."""
    kinds: dict[str, int] = {}
    for it in items:
        ev = it.get("event") if isinstance(it.get("event"), Mapping) else it
        key = str(ev.get("source") or ev.get("type") or ev.get("role") or "event")
        kinds[key] = kinds.get(key, 0) + 1
    for env in envelopes:
        key = str(getattr(getattr(env, "envelope", env), "kind", "") or "message")
        kinds[key] = kinds.get(key, 0) + 1
    return ", ".join(f"{k}×{n}" if n > 1 else k for k, n in sorted(kinds.items())) or "event"


def for_registration(ctx: Any, slug: str, rec: Mapping[str, Any] | None) -> Dormancy:
    """The dormancy of the project a PM registration belongs to: keyed by the project's own slug (the registration's,
    else `slug`), with its seat files under `projects/<slug>/` (falling back to a verified live pre-upgrade legacy seat)."""
    own = registration_slug(rec) or slug
    if own and valid_slug(own):
        primary = ctx.home.project(own)
        seat_files = primary
        if not primary.seat_state.exists() and not _seat_lock_held(primary.seat_lock):
            legacy = legacy_seat_files(ctx, own, dict(rec) if isinstance(rec, Mapping) else None, require_lock=True)
            if legacy is not None:
                seat_files = legacy
        seat_root = seat_files.root
    else:
        seat_root = ctx.home.project_for(str((rec or {}).get("repo") or "")).root
    return Dormancy(ctx, own, seat_root=seat_root)
