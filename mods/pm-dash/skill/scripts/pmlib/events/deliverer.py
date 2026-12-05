"""The deliverer itself (`pm.py deliver`, one per project): `Deliverer(ctx, repo)` runs the loop that looks at the PM,
its workers, and injected watchers/holds, and sends the batch once the PM is idle. Layer 3.
"""
from __future__ import annotations

from pathlib import Path
import subprocess
import sys
import re
from typing import Any, Callable, Iterable

from ..agents.foreground import entrypoint
from ..context import Context
from ..home import project_slug
from ..ledger.archive import sweep_archive
from ..ledger.task import hc_terminal_of
from ..project.rotation import Rotation
from ..messaging.address import LogicalAddress
from ..messaging.envelope import P4_BATCH, Envelope, extract_env_id, new_env_id
from ..messaging.principal import Principal
from ..messaging.router import DELIVER_UNKNOWN_WAIT, EndpointSnapshot, evaluate_batch_readiness
from ..osutil import own_group, unfailing
from ..procs import code_mark, supervisor_env
from ..project.conversation import Conversation
from ..project.operations import Operations, seat_snapshot
from ..project import dormancy as dormancy_mod
from ..project import stale
from ..project.approvals import Approvals
from ..project.outbox import Outbox
from ..project.timers import SystemTimers, Timers, enqueue_timer_event
from ..project.turn_reducer import incident_holds_batch, record_endpoint
from ..project.turn_state import TurnTracker
from ..terminals.screen import classify_stuck_screen
from .agy_watch import agy_compact_sync_pending, clear_agy_compact_sync, format_agy_compact_sync
from .deliver import Delivery
from .stalls import StallWatcher
from .supervisor import HEARTBEAT_INTERVAL_S, EndpointDriver, ProjectSupervisor, _status_parts, touch_heartbeat

DELIVER_PAUSE = 5      # seconds between looks at a PM that is neither working nor ready
DELIVER_GONE = 30      # seconds the PM may be gone (a claim being written, hc restarting) before the deliverer leaves
DELIVER_GAP = 1        # seconds at least between two looks: an agent busy with tools reports its status often
DELIVER_WARN_SECONDS = 900  # seconds an undelivered batch may wait before a one-shot deliver-stall event is logged

_TURN_LOG_LINE = re.compile(r"^\d{4}-\d\d-\d\d \d\d:\d\d \[([^\]]+)\] (UserPromptSubmit|Stop):")
_BLOCKING_DIALOG_KINDS = frozenset({"trust", "update", "hook_review", "mcp", "permission", "quota", "auth"})


def script_mark() -> list[tuple[str, int, int, int]] | None:
    """What tells this code from the code an install puts in its place (`procs.code_mark`); the name tests patch."""
    return code_mark()


_DEFAULT_SCRIPT_MARK = script_mark


class Deliverer(Delivery):
    """Per-project desktop-app event deliverer over an explicit `Context`, with injected `watchers` and `holds`."""

    def __init__(
        self,
        ctx: Context,
        repo: str | Path = "",
        *,
        slug: str | None = None,
        watchers: Iterable[Any] | None = None,
        holds: Iterable[Any] | None = None,
        settle: float | None = None,
        pause: float | None = None,
        gone: float | None = None,
        gap: float | None = None,
        warn_seconds: float | None = None,
        unknown_wait: float | None = None,
        script_mark_fn: Callable[[], Any] | None = None,
    ) -> None:
        super().__init__(ctx, repo, slug=slug, watchers=watchers, holds=holds, settle=settle)
        self._pause = DELIVER_PAUSE if pause is None else pause
        self._gone = DELIVER_GONE if gone is None else gone
        self._gap = DELIVER_GAP if gap is None else gap
        self._warn_seconds_override = warn_seconds
        self._unknown_wait_override = unknown_wait
        self._script_mark_fn = script_mark_fn
        self._pump = None
        self._next_pump_check = 0.0
        self._next_archive_sweep = 0.0
        self._stalls = StallWatcher(ctx)
        sup_target = self.slug or self.repo
        self._supervisor = ProjectSupervisor(ctx, sup_target)
        self._driver = EndpointDriver(ctx, sup_target)
        self._waiting_since: float | None = None
        self._stall_warned: bool = False
        self._bg_sent_stop_offset: int | None = None
        self._bg_sent_stop_seq: int | None = None
        self._quiet_looks = 0                      # P4: quiet looks in a row towards a dormancy sleep
        self._quiet_since_ms: int | None = None    # P4: since when the PM has been seen quiet (wall clock)
        self._quiet_mark: tuple[Any, ...] | None = None

    def _warn_seconds(self) -> float:
        if self._warn_seconds_override is not None:
            return float(self._warn_seconds_override)
        raw = self.ctx.config.get("deliver_warn_seconds")
        if isinstance(raw, (int, float)) and not isinstance(raw, bool) and raw >= 0:
            return float(raw)
        return float(DELIVER_WARN_SECONDS)

    def _unknown_wait(self) -> float:
        if self._unknown_wait_override is not None:
            return max(0.0, float(self._unknown_wait_override))
        raw = self.ctx.config.get("deliver_unknown_wait")
        if isinstance(raw, (int, float)) and not isinstance(raw, bool) and raw >= 0:
            return float(raw)
        return float(DELIVER_UNKNOWN_WAIT)

    def _turn_log_state(self, term: str) -> tuple[str, int]:
        """Return `("stopped"|"working"|"", offset)` for `hc:{term}` from `turns.log`."""
        path = self.ctx.home.turn_log
        try:
            size = path.stat().st_size
        except OSError:
            return "", 0
        if size <= 0:
            return "", 0
        if self._bg_sent_stop_offset is not None and size < self._bg_sent_stop_offset:
            self._bg_sent_stop_offset = None  # turns.log was truncated/replaced
        read_from = max(0, size - 65536)
        try:
            with open(path, "rb") as f:
                f.seek(read_from)
                raw = f.read()
        except OSError:
            return "", 0
        pane = f"hc:{term}"
        pos = read_from
        if read_from > 0:
            nl = raw.find(b"\n")
            if nl < 0:
                return "", 0
            pos += nl + 1
            raw = raw[nl + 1:]
        last_event = ""
        last_offset = 0
        for chunk in raw.splitlines(keepends=True):
            pos += len(chunk)
            line = chunk.decode("utf-8", errors="replace").strip()
            m = _TURN_LOG_LINE.match(line)
            if m and m.group(1) == pane:
                last_event = m.group(2)
                last_offset = pos
        if last_event == "Stop":
            return "stopped", last_offset
        if last_event == "UserPromptSubmit":
            return "working", last_offset
        return "", 0

    def _last_turn_stopped(self, term: str) -> tuple[bool, int]:
        """Return `(stopped, stop_offset)` for `hc:{term}` from `turns.log`.
        `stopped` is True iff the most recent hook turn event for this pane is `Stop`."""
        state, offset = self._turn_log_state(term)
        return state == "stopped", offset

    def _note_undelivered(self, term: str, info: dict[str, Any], count: int, due: float, *, held: bool) -> float:
        """Track how long a non-empty batch has waited undelivered and log a one-shot `deliver-stall` event
        once `deliver_warn_seconds` elapses."""
        now_mono = self.ctx.clock.monotonic()
        if self._waiting_since is None:
            self._waiting_since = now_mono
        warn_after = self._warn_seconds()
        if warn_after > 0 and not self._stall_warned:
            elapsed = now_mono - self._waiting_since
            if elapsed >= warn_after:
                self._record_deliver_stall(term, info, count, elapsed, held=held)
                self._stall_warned = True
            else:
                due = min(due, warn_after - elapsed)
        return due

    def _record_deliver_stall(
        self,
        term: str,
        info: dict[str, Any],
        count: int,
        elapsed: float,
        *,
        held: bool,
    ) -> None:
        status = info.get("status") if isinstance(info.get("status"), dict) else {}
        state = str(status.get("state") or "unknown")
        msg = str(status.get("msg") or status.get("message") or "").strip()
        if held:
            detail_en = f"held back (state={state}" + (f", {msg}" if msg else "") + ")"
            detail_zh = f"被扣住（状态={state}" + (f"，{msg}" if msg else "") + "）"
        elif msg:
            detail_en = f"state={state} ({msg})"
            detail_zh = f"状态={state}（{msg}）"
        else:
            detail_en = f"state={state}"
            detail_zh = f"状态={state}"
        mins = max(1, int(elapsed // 60))
        text = self.ctx.config.tr(
            f"{count} pending event(s) undelivered to hc:{term} for {mins} min ({detail_en}).",
            f"有 {count} 条待投递事件已等待 {mins} 分钟未能送达 hc:{term}（{detail_zh}）。",
        )
        Conversation(self.ctx, self.repo, slug=self.slug or None).record(
            "event",
            by=f"hc:{term}",
            source="deliver-stall",
            wake=False,
            text=text,
        )

    def _undelivered_alert(self, item: Any, alert_env: Any, decision: Any) -> None:
        """`alert.undelivered` to the human channels its route names besides the project view and `pm.py status`
        / `state` (which read the mailbox, the hub's board through `state` too): each `ctx.alert_sinks` entry
        (Discord, when configured), none of which may fail the loop."""
        alert = {**dict(alert_env.body or {}), "targets": list(getattr(decision, "targets", ()) or ()),
                 "kind": item.envelope.kind}
        slug = project_slug(self.repo)
        for sink in tuple(getattr(self.ctx, "alert_sinks", ()) or ()):
            unfailing(sink, slug, self.repo, alert)

    def current_script_mark(self) -> Any:
        if self._script_mark_fn is not None:
            return self._script_mark_fn()
        if getattr(self.ctx, "_legacy", False) and script_mark is not _DEFAULT_SCRIPT_MARK:
            return script_mark()
        return self.ctx.procs.code_mark()

    def _heartbeat_interval(self) -> float:
        cfg = self._supervisor.tracker.turn_config()
        return max(0.5, min(HEARTBEAT_INTERVAL_S, (cfg.heartbeat_stale_ms / 1000.0) / 3.0))

    def _wait_with_heartbeat(self, changes: Any, timeout: float) -> bool:
        """Sleep inside `changes.wait` in short chunks so `pm-turn.beat` stays fresh while idle without polling `hc get`."""
        remaining = max(0.0, float(timeout))
        if remaining <= 0:
            return bool(changes.wait(0))
        deadline = self.ctx.clock.monotonic() + remaining
        while remaining > 0:
            chunk = min(remaining, self._heartbeat_interval())
            if changes.wait(chunk):
                return True
            touch_heartbeat(self._supervisor.tracker.files.pm_turn_beat, float(self.ctx.clock.time()))
            remaining = deadline - self.ctx.clock.monotonic()
        return False

    def timers_look(self) -> float | None:
        """Fire the project's due timers and dispatch its user outbox; return how long the loop may wait before the
        next timer or held notice is due (at most `timers.RECHECK_S`), or None when nothing waits. A PM timer becomes
        one `event.timer` in the PM's mailbox (see `project.timers`); a `system` timer runs its job here, with no
        model (the hourly stale scan, `project.stale`), and the outbox sends what its policy lets go now. Deferred
        approvals (`project.approvals`) expire on time here, and an answer or request card still owed is finished. The
        stale scan is armed once per deliverer. Never raises: a table it cannot read costs one pause."""
        try:
            # The project folder the PM's mailbox lives in is the one that keeps its timers and outbox.
            tracker = TurnTracker(self.ctx, self.slug or self.repo, slug=self.slug or None)
            timers = Timers(self.ctx, tracker.slug)
            if not getattr(self, "_system_armed", False):
                try:
                    stale.ensure_scan_timer(self.ctx, tracker.slug)
                    self._system_armed = True  # once per deliverer
                except Exception:  # noqa: BLE001 - a busy table (another deliverer arming it): try again next round
                    pass
            now_ms = int(float(self.ctx.clock.time()) * 1000)
            migrated: list[bool] = []

            def run_job(row: dict[str, Any], occurrence_ms: int, missed: int) -> None:
                stale.run_system_job(self.ctx, tracker.slug, row, now_ms)  # an unknown job is skipped

            def emit(row: dict[str, Any], occurrence_ms: int, missed: int) -> None:
                if row.get("kind") == "system":
                    return  # never the PM's: system timers belong in their own file
                if not migrated:
                    tracker.ensure_mailbox_migrated()
                    migrated.append(True)
                enqueue_timer_event(self.ctx, tracker.pm_mailbox, tracker.slug, row, occurrence_ms, missed,
                                    now_ms=now_ms)

            timers.fire_due(emit, now_ms=now_ms)
            system = SystemTimers(self.ctx, tracker.slug)
            system.fire_due(run_job, now_ms=now_ms)
            outbox = Outbox(self.ctx, tracker.slug)
            approvals = Approvals(self.ctx, tracker.slug, outbox=outbox)
            if approvals.exists():
                # Expire what ran out; finish request cards and answers a crash or a failed delivery left owed.
                if not migrated:
                    tracker.ensure_mailbox_migrated()
                    migrated.append(True)
                approvals.sweep(pm_mailbox=tracker.pm_mailbox)
            outbox.dispatch(now_ms=now_ms)
            waits = [w for w in (timers.wait_seconds(), system.wait_seconds(), outbox.wait_seconds(),
                                 approvals.wait_seconds()) if w is not None]
            return min(waits) if waits else None
        except Exception:  # noqa: BLE001 - a locked or half-written table: look again after a pause
            return float(self._pause)

    def run(self) -> bool:
        """Deliver and watch until the PM is gone (returns False) or an install replaced this script (True).

        It also fires the project's due timers and dispatches its user outbox each round, and never waits past the
        next one due (`timers_look`).
        It wakes on what can change the answer: a line appended to the log, the registration rewritten (a rotation,
        a claim, an archive), and hc facts about the PM's terminal and the open tasks' workers; a reconciliation
        every RECONCILE s covers missed notifications. While the PM works it waits for its turn to end; hc holds a
        send back while the user has an unsent draft in that terminal."""
        script, seen, d = self.current_script_mark(), None, self._project_dir()
        rec_path = self.ctx.home.registration(self.slug or project_slug(self.repo))
        self.start_mark(self._projects.app_pm(self.slug or self.repo) or self.managed_tui())
        stops: dict[Any, Any] = {}
        bases: dict[Any, Any] = {}
        gone: float | None = None
        failed = 0
        looked = 0.0
        # tasks/: a task file saved after its log line (a commit, a new worker to watch) wakes it too.
        with self.ctx.hc.change_waiter(
            [d, self.ctx.home.registrations, self.ctx.home.root],
            [],
            files=[d / "conversation.jsonl", d / "pm-turn.json", d / "pm-turn-journal.jsonl", rec_path],
            terminals=set(),
            folders=[self.ctx.home.tasks],
        ) as changes:
            wake = self.ctx.home.deliver_wake(self.slug or project_slug(self.repo))
            follow_urgent = getattr(changes, "set_urgent_files", None)
            if follow_urgent:
                wake.parent.mkdir(parents=True, exist_ok=True)
                follow_urgent([wake])
            while True:
                pause = max(0.0, self._gap - (self.ctx.clock.monotonic() - looked))
                if follow_urgent:
                    changes.wait_urgent(pause)
                elif pause:
                    self.ctx.clock.sleep(pause)
                looked = self.ctx.clock.monotonic()
                now_mark = self.current_script_mark()
                if script and now_mark and now_mark != script:
                    if now_mark == seen:
                        return True
                    seen = now_mark
                    changes.wait(min(self._gap, 1.0) if self._gap > 0 else 1.0)
                    continue
                else:
                    seen = None
                if not self.ctx.home.root.is_dir():
                    return False  # the ledger home is gone
                # Due timers go into the mailbox before the look, which then delivers them like any event.
                timer_wait = self.timers_look()
                try:
                    timeout = self.look(changes, stops, bases)
                    if follow_urgent:
                        follow_urgent([wake, *self.watched_files()])
                    failed = 0
                except Exception:  # noqa: BLE001 - a half-written file, a removed task (PmError/NotFound), or
                    # an hc that does not answer costs one look
                    failed += 1
                    if failed >= 12:
                        return False
                    timeout = self._pause
                if timeout is None:  # no PM to deliver to now
                    gone = gone or self.ctx.clock.monotonic()
                    if self.ctx.clock.monotonic() - gone >= self._gone:
                        return False
                    timeout = self._pause
                else:
                    gone = None
                if timer_wait is not None:
                    timeout = min(timeout, timer_wait)  # sleep until the next timer is due, not past it
                if timeout > 0:
                    self._wait_with_heartbeat(changes, timeout)
                else:
                    changes.wait(timeout)

    def dormant_look(self, dorm: Any, tasks: list[dict[str, Any]], stops: dict[Any, Any],
                     bases: dict[Any, Any] | None) -> float:
        """A look at a sleeping PM (Always-on PM P4): type nothing into its terminal; when anything is owed to it (a
        batch of events, an envelope in its mailbox: a user message, a worker report, an `event.timer`, an
        `event.approval`) ask its seat for one wake, which `Dormancy.request_wake` makes single-flight. Workers are
        still watched and timers still fire (`run` stays up while the seat lives), so they too can wake it."""
        self._quiet_looks, self._quiet_since_ms = 0, None
        due = self._stalls.watch_workers(tasks, stops, {} if bases is None else bases)
        due = self.watchers_look(stops, bases, due)
        tracker = TurnTracker(self.ctx, self.slug or self.repo, slug=self.slug or None)
        _start, _end, items = self.pending_batch(settle=False)
        waiting = tracker.pm_mailbox.pending_for_endpoint() if tracker.files.pm_mailbox.is_dir() else []
        if items or waiting or dorm.state() == "waking":
            if dorm.state() == "sleeping":
                try:
                    dorm.request_wake(dormancy_mod.wake_kinds(items, waiting), by="deliverer",
                                      timeout=dormancy_mod.WAKE_LOCK_TIMEOUT_S)
                except Exception:  # noqa: BLE001 - dormancy.lock busy: asked again on the next look
                    pass
            return min(due, 1.0)  # look again soon: deliver the merged batch as soon as the seat has resumed it
        return min(due, float(self._pause) * 12)

    def sleep_look(self, due: float, *, dorm: Any, rec: dict[str, Any], ep: Any, info: dict[str, Any], term: str,
                   tracker: Any, seat_state: dict[str, Any], rotation_hold: Any, rotation: Any,
                   tasks: list[dict[str, Any]], end: int) -> float:
        """With nothing to deliver, decide whether the PM may sleep now (Always-on PM P4, see `project.dormancy`).
        On by default: a project without a setting is checked too; one the user turned off stops at the first check."""
        now_ms = int(float(self.ctx.clock.time()) * 1000)
        tr_state, tr_seq = tracker.turn_state(term)
        mailbox_busy = bool(tracker.files.pm_mailbox.is_dir()
                            and tracker.pm_mailbox.active_items(("accepted", "queued", "typed")))
        why = dormancy_mod.sleep_blocker(
            self.ctx, dorm=dorm, rec=rec, ep=ep, info=info, seat=seat_state, term=term, rotation_hold=rotation_hold,
            rotation_files=(rotation.pending, rotation.marker, rotation.candidate), tasks=tasks,
            mailbox_busy=mailbox_busy or self._driver.has_inflight(), turn_state=tr_state, now_ms=now_ms)
        if why:
            self._quiet_looks, self._quiet_since_ms = 0, None
            if why == "keep_warm":
                left = (int(dorm.read().get("keep_warm_until_ms") or 0) - now_ms) / 1000.0
                return min(due, max(1.0, left))
            return due
        status_ms = int(info.get("status_ms") or 0)
        mark = (end, tr_seq, seat_state.get("agent_pid"))
        if self._quiet_since_ms is None or mark != self._quiet_mark:
            self._quiet_since_ms, self._quiet_looks, self._quiet_mark = now_ms, 0, mark
        if status_ms > self._quiet_since_ms:
            self._quiet_since_ms = min(now_ms, status_ms)  # the PM's own last change of state
        self._quiet_looks += 1
        left = dorm.idle_s() - (now_ms - self._quiet_since_ms) / 1000.0
        if left > 0 or self._quiet_looks < dormancy_mod.QUIET_LOOKS:
            return min(due, max(left, float(self._gap), 1.0))
        files = tracker.files
        slept, _why = dormancy_mod.put_to_sleep(
            self.ctx, dorm, mailbox=tracker.pm_mailbox, ep=ep, rec=rec, seat=seat_state,
            read_seat=lambda: seat_snapshot(self.ctx, tracker.slug, rec),
            still_idle=lambda: self._pm_still_idle(tracker, term),
            checkpoint={"conversation_offset": end, "turn_seq": tr_seq, "slept_at": self.ctx.clock.now(),
                        "pm_mailbox": str(files.pm_mailbox)})
        self._quiet_looks, self._quiet_since_ms = 0, None
        return min(due, float(self._pause)) if slept else due

    def _pm_still_idle(self, tracker: Any, term: str) -> bool:
        """Asked again under the typist lease right before a sleep: the PM's turn has ended and its terminal reports
        it idle now (not the look's sample from before)."""
        if tracker.turn_state(term)[0] == "working":
            return False
        info = self.ctx.hc.get_raw(term) or {}
        status = info.get("status") if isinstance(info.get("status"), dict) else {}
        return info.get("state") == "live" and status.get("state") in ("idle", "done")

    def deliver_managed_batch(self, tracker, ep, due):
        tracker.ensure_mailbox_migrated()
        now_ms = int(self.ctx.clock.time() * 1000)
        tracker.sync_mailbox_projection(now_ms)
        start, end, items = self.pending_batch(settle=True)
        if items:
            env_id = new_env_id(now_ms)
            slug = tracker.slug
            batch = Envelope(env_id=env_id, idempotency_key=f"batch:{slug}:{start}-{end}", schema_version=1,
                             created_ms=now_ms, kind="event.batch", sender=Principal.supervisor(slug),
                             recipient=LogicalAddress.pm(slug), project=slug, cause={"kind": "deliver_batch"},
                             priority=P4_BATCH, body={"text": self.batch_text(start, end, items, env_id=env_id),
                                                      "start": start, "end": end}, require_reply=True)
            tracker.pm_mailbox.enqueue(batch, now_ms=now_ms, target_endpoint_uid=ep.uid, endpoint_epoch=ep.epoch)
        self.advance_delivered(end)
        return min(due, 2)

    def look(self, changes: Any, stops: dict[Any, Any], bases: dict[Any, Any] | None = None) -> float | None:
        """One look: the PM, the workers, then the batch. Returns how long to wait for a change before the next
        look, or None when there is no PM to deliver to (no registration, archived, not a desktop-app terminal,
        not live)."""
        rec = self._projects.app_pm(self.slug or self.repo)
        tui = self.managed_tui() if not rec else None
        if not rec and not tui:
            self._driver.cancel_stale_sends(None)
            return None
        folder = self._project_dir()
        if (folder / "operations.sqlite3").is_file():
            now = self.ctx.clock.monotonic()
            if now >= self._next_pump_check and (self._pump is None or self._pump.poll() is not None):
                self._next_pump_check = now + 2
                if Operations(self.ctx, folder.name).has_work():
                    self._pump = subprocess.Popen(
                        [sys.executable, "-I", str(entrypoint()), "drain", str(self.ctx.home.root), folder.name],
                        stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
                        env=supervisor_env(self.ctx.procs.clean_session_env()), **own_group(background=True))
        registration = rec or tui
        rotation = Rotation(self.ctx, folder.name, registration.get("repo") or folder.name)
        rotation_hold = rotation.reconcile()
        if rotation_hold == "changed":
            return 0  # Read back the registration and endpoint together before typing.
        if tui:
            if rotation_hold:
                return self._pause
            ep = record_endpoint(tui)
            live = seat_snapshot(self.ctx, folder.name, tui)
            if (ep and ep.runtime == "tui" and not ep.machine and ep.terminal == tui.get("pane")
                    and live.get("foreground_host") and live.get("agent_pid") and live.get("terminal") == ep.terminal):
                tracker = TurnTracker(self.ctx, self.slug or self.repo, slug=self.slug or None)
                return self.deliver_managed_batch(tracker, ep, self._pause)
            return self._pause
        records = self._ledger.project_tasks(self.slug or self.repo)
        now = self.ctx.clock.monotonic()
        if now >= self._next_archive_sweep:
            self._next_archive_sweep = now + 3600
            unfailing(sweep_archive, self.ctx, project=self.slug or project_slug(self.repo),
                      candidates=(t.raw for t in records))
        ep = record_endpoint(rec)
        if ep is None or not ep.hc_target:
            self._driver.cancel_stale_sends(None)
            return None
        if not self._driver.cancel_stale_sends(ep):
            return 0.5
        term = ep.hc_target
        tasks = [
            t.raw
            for t in records
            if self._stalls.watched_worker(t.raw)
        ]
        # Follow the terminals before looking at them: a change between the look and the follow would wake nobody.
        changes.terminals = {term, *(hc_terminal_of(t) for t in tasks), *self.watched_terminals()}
        info = self.ctx.hc.get_raw(term, errors=True)
        if not info:
            return self._pause if rotation_hold else None
        error = info.get("error")
        if error:
            if not isinstance(error, dict) or error.get("kind") not in ("not_found", "finished"):
                return None
            info = {"state": "offline"}
        if info.get("address") and info["address"] not in (term, ep.terminal):
            self._driver.cancel_stale_sends(None)
            return None  # A sample from another terminal must never authorize a mailbox intent.
        if info.get("state") == "live" and not self._projects.owns_pm_label(rec, info.get("labels")):
            self._driver.cancel_stale_sends(None)
            return self._pause  # Wait for the claim/label change without adopting the terminal or touching its queue.
        seat_dead = info.get("state") == "live" and not self._projects.seat_says_alive(self.repo or self.slug, rec, info)
        if info.get("state") != "live" or seat_dead:
            eff_info = {**info, "state": "exited"} if seat_dead else info
            st_off, sup_due = self._supervisor.observe_and_reduce(rec, eff_info)
            if (st_off.get("incident") or {}).get("status") in ("open", "recovering"):
                return sup_due or self._pause
            return None
        dorm = dormancy_mod.for_registration(self.ctx, folder.name, rec)
        if dorm.path.exists():
            dorm.reconcile()  # a sleep stored but never carried out (the stop never came): awake again
        if dorm.dormant():
            return self.dormant_look(dorm, tasks, stops, bases)
        tracker = TurnTracker(self.ctx, self.slug or self.repo, slug=self.slug or None)
        due = self._stalls.watch_workers(tasks, stops, {} if bases is None else bases)
        due = self.watchers_look(stops, bases, due)
        seat_state = seat_snapshot(self.ctx, tracker.slug, rec)
        managed = seat_state.get("foreground_host") and seat_state.get("terminal") == term
        if not managed:
            st_sup, sup_due = self._supervisor.observe_and_reduce(rec, info)
            if sup_due is not None:
                due = min(due, sup_due)
            outbox_due = tracker.drain_outbox_and_check_stall(term, info)
            if outbox_due is not None:
                due = min(due, outbox_due)
        if managed:
            if rotation_hold:
                return self._pause
            return self.deliver_managed_batch(tracker, ep, due)
        start, end, items = self.pending_batch(settle=True)
        log = self._project_dir() / "conversation.jsonl"
        if log.exists() and log.stat().st_size > end:
            due = min(due, self._settle or self._pause)  # lines written just now: judged once they settle
        # An in-flight send must still be polled (and its typist lease renewed) even when the hook already
        # consumed its envelope and nothing else is pending.
        if not items and not self._driver.has_inflight() and not (
            tracker.files.pm_mailbox.is_dir() and tracker.pm_mailbox.pending_for_endpoint()
        ):
            self._waiting_since = None
            self._stall_warned = False
            self.advance_delivered(end)
            return self.sleep_look(due, dorm=dorm, rec=rec, ep=ep, info=info, term=term, tracker=tracker,
                                   seat_state=seat_state, rotation_hold=rotation_hold, rotation=rotation,
                                   tasks=[t.raw for t in records], end=end)
        self._quiet_looks, self._quiet_since_ms = 0, None

        state = str((info.get("status") or {}).get("state") or "")
        if state in ("idle", "done"):
            self._bg_sent_stop_offset = None
            self._bg_sent_stop_seq = None
        tr_state, tr_seq = tracker.turn_state(term)
        if self._bg_sent_stop_seq is not None and tr_seq < self._bg_sent_stop_seq:
            self._bg_sent_stop_seq = None  # pm-turn.json was reset/replaced
        # 1-version read-only fallback to turns.log only when pm-turn.json has no hook-confirmed turn state (§4.8).
        st_cur = tracker.read() if tr_state == "working" else {}
        use_turn_log_fallback = (not tr_state) or (tr_state == "working" and not st_cur.get("hook_confirmed"))
        log_state, log_offset = self._turn_log_state(term) if use_turn_log_fallback else ("", 0)
        fresh_log_after_send = (
            log_state == "stopped"
            and self._bg_sent_stop_offset is not None
            and log_offset > self._bg_sent_stop_offset
        )
        provisional_deliver = False
        if tr_state == "working" and fresh_log_after_send:
            provisional_deliver = (not st_cur.get("hook_confirmed")) and st_cur.get("cause") == "deliver"
        if log_state == "working" or (tr_state == "working" and not provisional_deliver):
            turn_stopped: bool | None = False
        elif log_state == "stopped" or tr_state == "stopped":
            if self._bg_sent_stop_offset is not None or self._bg_sent_stop_seq is not None:
                fresh_log = log_state == "stopped" and (
                    self._bg_sent_stop_offset is None or log_offset > self._bg_sent_stop_offset
                )
                fresh_tr = tr_state == "stopped" and (
                    self._bg_sent_stop_seq is None or tr_seq > self._bg_sent_stop_seq
                )
                turn_stopped = True if (fresh_log or fresh_tr) else False
            else:
                turn_stopped = True
        else:
            turn_stopped = None
        has_bg_work = False
        if state == "working" and turn_stopped is True:
            has_bg_work = bool(self.ctx.procs.background_work(info))
        unknown_wait = self._unknown_wait()
        waited = 0.0
        blocking_dialog = False
        if state == "" and turn_stopped is None:
            now_mono = self.ctx.clock.monotonic()
            waited = 0.0 if self._waiting_since is None else max(0.0, now_mono - self._waiting_since)
            if waited >= unknown_wait:
                screen = self.ctx.hc.read(term)
                blocking_dialog = bool(
                    screen and classify_stuck_screen(screen)["kind"] in _BLOCKING_DIALOG_KINDS
                )

        t_state, a_state, s_msg, _, _, reported = _status_parts(info)
        v2_phase = str(((st_sup or {}).get("turn") or {}).get("phase") or "")
        ep_snap = EndpointSnapshot(
            endpoint=ep,
            live_state=t_state or "live",
            agent_state=a_state,
            status_msg=s_msg,
            can_report_status=bool(reported),
            can_interrupt=True,
            link_state="connected",
            turn_phase=(
                "recovering"
                if v2_phase == "recovering"
                else ("idle" if turn_stopped is True else ("generating" if turn_stopped is False else ""))
            ),
            last_turn_stopped=turn_stopped,
            bg_work=has_bg_work,
            blocking_dialog=bool(blocking_dialog or a_state == "blocked"),
            seat_starting=rotation_hold == "starting",
            rotation_hold=rotation_hold,
            recovery_hold=incident_holds_batch(st_sup),
            waited_ms=int(waited * 1000),
        )
        ready, _if_idle, _reason = evaluate_batch_readiness(ep_snap, unknown_wait_ms=int(unknown_wait * 1000))
        held = self.is_held_back()
        if not ready and not held and items and state == "" and turn_stopped is None:
            if waited < unknown_wait:
                due = min(due, max(0.0, unknown_wait - waited))
            elif blocking_dialog:
                due = min(due, self._pause)

        now_ms = int(float(self.ctx.clock.time()) * 1000)
        slug = self._driver.slug
        batch_env_id = ""
        if items:
            queued_batches = [
                it for it in tracker.pm_mailbox.active_items(("accepted",)) if it.envelope.kind == "event.batch"
            ]
            # A batch whose send is in flight or came back uncertain (`intent` set) may already be on the terminal:
            # neither supersede it nor stack a wider batch over it until it settles, or its events are typed twice.
            unsettled = next((it for it in queued_batches if it.intent), None)
            idem_key = f"batch:{slug}:{start}-{end}"
            existing_batch = unsettled if unsettled is not None else tracker.pm_mailbox.get_by_key(idem_key)
            if existing_batch is not None:
                batch_env_id = existing_batch.envelope.env_id
            else:
                # Supersede any older queued batch at the same start offset before enqueueing the wider stretch.
                for old_it in queued_batches:
                    ob = old_it.envelope.body if isinstance(old_it.envelope.body, dict) else {}
                    if int(ob.get("start") or 0) == start and int(ob.get("end") or 0) < end:
                        tracker.pm_mailbox.transition(
                            old_it.envelope.env_id, "superseded", now_ms=now_ms, hold_reason="widened_batch"
                        )
                batch_env_id = new_env_id(now_ms)
                payload_text = self.batch_text(start, end, items, env_id=batch_env_id)
                compact_sync_attached = False
                if agy_compact_sync_pending(self.ctx, self.repo):
                    sync_block = format_agy_compact_sync(self.ctx, self.repo)
                    if sync_block:
                        payload_text = f"{payload_text}\n\n{sync_block}"
                        compact_sync_attached = True
                batch_body: dict[str, Any] = {"text": payload_text, "start": start, "end": end}
                if compact_sync_attached:
                    batch_body["compact_sync"] = True
                batch_env = Envelope(
                    env_id=batch_env_id,
                    idempotency_key=idem_key,
                    schema_version=1,
                    created_ms=now_ms,
                    kind="event.batch",
                    sender=Principal.supervisor(slug),
                    recipient=LogicalAddress.pm(slug),
                    project=slug,
                    cause={"kind": "deliver_batch", "start": start, "end": end},
                    priority=P4_BATCH,
                    body=batch_body,
                    require_reply=True,
                )
                tracker.pm_mailbox.enqueue(
                    batch_env,
                    initial_state="accepted",
                    now_ms=now_ms,
                    target_endpoint_uid=ep.uid,
                    endpoint_epoch=ep.epoch,
                )

        typed_events: list[tuple[Any, Any]] = []
        outcome, drv_due = self._driver.drive_pm_endpoint(
            rec,
            info,
            held=held,
            ep_snap_override=ep_snap,
            on_typed=lambda it, out: typed_events.append((it, out)),
            on_undelivered_alert=self._undelivered_alert,
        )
        if items and typed_events and (self._projects.app_pm(self.slug or self.repo) or {}).get("terminal") == term:
            typed_item, _ = typed_events[0]
            if typed_item.envelope.kind == "event.batch" or (
                batch_env_id and typed_item.envelope.env_id == batch_env_id
            ):
                self._waiting_since = None
                self._stall_warned = False
                # An async send settles on a later look, when `end` may have grown: the cursor moves to the end of
                # the batch that was typed, never past events it did not carry.
                tb = typed_item.envelope.body if isinstance(typed_item.envelope.body, dict) else {}
                t_start = int(tb["start"]) if "start" in tb else start
                t_end = int(tb["end"]) if "end" in tb else end
                if not _if_idle:
                    _, post_tr_seq = tracker.turn_state(term)
                    post_log_offset = self._turn_log_state(term)[1] if use_turn_log_fallback else 0
                    best_log = max(log_offset, post_log_offset)
                    best_seq = max(tr_seq, post_tr_seq)
                    if best_log > 0 or best_seq > 0:
                        self._bg_sent_stop_offset = best_log if best_log > 0 else None
                        self._bg_sent_stop_seq = best_seq if best_seq > 0 else None
                # `EndpointDriver._settle_deliver_outcome` already recorded `send_submitted` with the real
                # `started_turn` flag when transitioning `accepted -> typed`; do not emit a duplicate `started=True`
                # observation here.
                if tb.get("compact_sync"):
                    unfailing(clear_agy_compact_sync, self.ctx, self.repo)
                self.advance_delivered(t_end)
                return 0
            return 0 if drv_due == 0 else min(due, drv_due or due)

        if not items:
            self._waiting_since = None
            self._stall_warned = False
            self.advance_delivered(end)
            return min(due, drv_due) if drv_due is not None else due

        pause_due = drv_due if drv_due is not None else (due if (not ready or held) else self._pause)
        return self._note_undelivered(term, info, len(items), pause_due, held=held)


# ── Legacy module-level wrappers (Stages 1-5 compatibility bridge) ─────────────────────────────────────────────

def deliver_batches(repo: str | Path) -> bool:
    return Deliverer(Context.from_env(), repo).run()


def deliver_look(repo: str | Path, changes: Any, stops: dict[Any, Any], bases: dict[Any, Any] | None = None) -> float | None:
    return Deliverer(Context.from_env(), repo).look(changes, stops, bases)
