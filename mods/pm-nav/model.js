import { isQuickRef } from './shared/domain/terminals.js';
import { waitingCount, foldReviews } from './shared/domain/threads.js';
import { formatShortcut } from './shared/domain/ui.js';
import { LEDGER_HOME_SH, PM_SCRIPTS, remoteStateCommand } from './shared/runtime/remote.js';

export { isQuickRef } from './shared/domain/terminals.js';
export { waitingCount, foldReviews } from './shared/domain/threads.js';
export { formatShortcut } from './shared/domain/ui.js';
export { LEDGER_HOME_SH, PM_SCRIPTS, remoteStateCommand } from './shared/runtime/remote.js';

export const NAV_HEIGHT = 74;
export const NAV_COMPACT_HEIGHT = 76;
export const NAV_COMPACT_UNFOLD_HEIGHT = 108;
export const QUICK_NEW_ACTION = 'pm-nav.quick-new';

// True when the layout has no visible `agents` block (e.g. wrapped inside hidden `herdr-lists`).
// On macOS collapsed 76px rail, workspace-chrome hides its top sidebar-toggle because traffic lights
// fill row 1 and relies on `agents` rendering `»`. When `agents` is hidden, pm-nav renders `»` instead.
export function isAgentsHidden(tree, ancestorHidden = false) {
  if (!tree || typeof tree !== 'object') return true;
  const hidden = ancestorHidden || Boolean(tree.hidden);
  if (tree.content?.mod === 'agents') return hidden;
  const kids = Array.isArray(tree.children) ? tree.children : [];
  for (const child of kids) {
    if (!isAgentsHidden(child, hidden)) return false;
  }
  return true;
}

// Whether pm-nav writes <ledger home>/cache/remote-states.json (pm-list's only source of other machines'
// projects). Another machine's ledger is read over hc and needs no Set up here, so remote projects are
// cached even when this computer has no skill installed (or cannot read it). With nothing remote and no
// Set up here, it writes only to empty a cache that exists, so a disconnected machine does not linger.
export function shouldWriteRemoteCache(setupAvailable, states, cacheExists = false) {
  return Boolean(setupAvailable) || Object.keys(states || {}).length > 0 || Boolean(cacheExists);
}

// The Projects entry shows the summary whenever there is a project to count (on this computer or
// another machine); "Set up" only when Set up is missing here and there is nothing to show at all.
export function showsSummary(setupAvailable, counts) {
  return Boolean(setupAvailable) || Number(counts?.projects) > 0;
}

export function needsRailUnfold(tree, win) {
  return Boolean(tree && win?.platform === 'macos' && isAgentsHidden(tree));
}

export function navHeight(compact, showUnfold) {
  return compact ? (showUnfold ? NAV_COMPACT_UNFOLD_HEIGHT : NAV_COMPACT_HEIGHT) : NAV_HEIGHT;
}

// Compare navigation identities, not cwd: a shell changing directory is not
// sidebar navigation. Keep remote machine prefixes intact.
export function focusKey(focus) {
  return JSON.stringify(['space', 'tab', 'pane', 'terminal', 'shown', 'agent'].map(key => focus?.[key] ?? null));
}

// A terminal shown inside a pm-project floating window (openOverlay({ kind: 'window', layout }))
// takes keyboard focus with `pane == null` and `terminal` set to its address. Clicking it must
// not pull the stage back to `work`; clicking that same terminal's workspace pane sets `pane`.
export function isOverlayTerminalFocus(focus, overlayTerminals) {
  if (!focus || !focus.terminal || focus.pane != null) return false;
  if (!Array.isArray(overlayTerminals) || !overlayTerminals.length) return false;
  return overlayTerminals.includes(focus.terminal);
}

export function shouldReturnToWork(shown, wasShown, focus, previousFocus, { overlayFocus = false } = {}) {
  if (overlayFocus) return false;
  return shown && wasShown && focus !== previousFocus;
}

// Decide which pm-stage child should be active when a dudu layout mounts (e.g. after switching
// layouts or reloading mods). Returns the child id to select via layout.select, or null if
// stage.active already matches the desired child.
// Priority:
//   1. Persisted shared('pm-stage').child when present in stage.children (for 'pm-project',
//      requires a non-empty shared('pm-project').pm, else falls back to 'pm-board').
//   2. When no saved stage exists yet (e.g. switching from an older layout), restore 'pm-project'
//      if shared('pm-project').pm is set, otherwise default to 'pm-board' (Projects page).
export function initialStageChild(stage, savedStage, projectPage) {
  const children = (stage?.children ?? []).map(c => c?.id).filter(Boolean);
  if (!stage || !children.length) return null;
  const hasProject = isQuickRef(projectPage) || (typeof projectPage?.pm === 'string' && Boolean(projectPage.pm.trim()));
  const saved = typeof savedStage?.child === 'string' ? savedStage.child : '';
  let target = '';
  if (saved && children.includes(saved)) {
    if (saved === 'pm-project' && !hasProject) {
      target = children.includes('pm-board') ? 'pm-board' : stage.active;
    } else {
      target = saved;
    }
  } else if (hasProject && children.includes('pm-project')) {
    target = 'pm-project';
  } else if (children.includes('pm-board')) {
    target = 'pm-board';
  } else {
    target = stage.active;
  }
  return target && target !== stage.active ? target : null;
}

// The stage page the Projects page covers, for the next Projects click to come back to: the stage's
// child, and for a project's conversation (pm-project) or its board (pm-board), which project (a
// remote one's key is "<machine>/<name>", and its conversation keeps the machine).
export function pageBefore(active, projectPage, dashPage) {
  if (!active) return null;
  if (active === 'pm-project') {
    if (isQuickRef(projectPage)) {
      return {
        child: active,
        mode: 'quick',
        ...(projectPage.quickId ? { quickId: projectPage.quickId } : {}),
      };
    }
    return projectPage?.pm ? { child: active, pm: projectPage.pm,
      ...(projectPage.machine ? { machine: projectPage.machine } : {}) } : null;
  }
  if (active === 'pm-board') return dashPage?.project ? { child: active, pm: dashPage.project } : null;
  return { child: active };
}

// Where Projects goes from the Projects page: the page it covered, or the workspace when none was
// recorded, the stage no longer has that child, or its project is gone (archived or removed).
// pms: every listed PM by its key (projectKeys).
export function pageBack(page, children = [], pms = []) {
  const work = { child: 'work' };
  if (!page || !children.includes(page.child)) return work;
  if (page.mode === 'quick') return page;
  if ('pm' in page && !pms.some(pm => pm?.name === page.pm && !pm.archived)) return work;
  return page;
}

// The PMs of this computer and of other machines, named by their keys as pm-list and the board name
// them: a remote one "<machine>/<name>".
export function projectKeys(local, remote = {}) {
  const pms = state => (Array.isArray(state?.pms) ? state.pms : []);
  return [...pms(local), ...Object.entries(remote || {}).filter(([machine]) => machine)
    .flatMap(([machine, state]) => pms(state).map(pm => ({ ...pm, name: `${machine}/${pm?.name}` })))];
}

// How many of a project's threads are actively working (in progress and terminal not offline):
// pm.py's `counts.working`, else the same rule locally for an older remote pm.py.
export function workingCount(pm, tasks) {
  if (Number.isFinite(pm?.counts?.working)) return pm.counts.working;
  return (Array.isArray(tasks) ? tasks : []).filter(t => t?.pm === pm?.name && t.status === 'in_progress' && !t.offline).length;
}

// Unified overview counts across local and remote machines: prefers pm.py's top-level `state.counts`
// (and falls back to per-PM `counts` / folded tasks for an older remote pm.py). Only non-archived
// projects count here; unclaimed blocked tasks are shown separately in the overview, not in `blocked`.
export function summary(local, remote = {}) {
  let projects = 0, active = 0, blocked = 0;
  for (const state of [local, ...Object.values(remote || {})]) {
    if (!state || !Array.isArray(state.pms) || !Array.isArray(state.tasks)) continue;
    const c = state.counts;
    if (c && Number.isFinite(c.working) && Number.isFinite(c.waiting)) {
      projects += Number.isFinite(c.projects) ? c.projects : state.pms.filter(pm => !pm?.archived).length;
      active += c.working;
      blocked += c.waiting;
      continue;
    }
    const listed = state.pms.filter(pm => !pm?.archived);
    const needsTasks = listed.some(pm => !Number.isFinite(pm?.counts?.waiting) || !Number.isFinite(pm?.counts?.working));
    const tasks = needsTasks ? foldReviews(state.tasks) : [];
    projects += listed.length;
    for (const pm of listed) {
      active += workingCount(pm, tasks);
      blocked += waitingCount(pm, tasks);
    }
  }
  return { projects, active, blocked };
}

// Aggregate active/working/blocked/archived No Workspace QuickSession counts across local and remote states.
export function quickSummary(local, remote = {}) {
  let total = 0, working = 0, blocked = 0, archived = 0;
  for (const state of [local, ...Object.values(remote || {})]) {
    const list = Array.isArray(state?.quick_sessions) ? state.quick_sessions : [];
    for (const q of list) {
      if (!q || typeof q !== 'object') continue;
      if (q.status === 'archived' || q.archived_at) {
        archived++;
        continue;
      }
      total++;
      if (q.status === 'working') working++;
      else if (q.status === 'blocked') blocked++;
    }
  }
  const tone = blocked > 0 ? 'blocked' : working > 0 ? 'working' : '';
  return { total, working, blocked, archived, tone };
}

function isQuickNewAction(action) {
  if (action === QUICK_NEW_ACTION) return true;
  if (action && typeof action === 'object') return action.command === QUICK_NEW_ACTION;
  if (typeof action === 'string' && action.startsWith('{')) {
    try { return JSON.parse(action)?.command === QUICK_NEW_ACTION; } catch (_) { return false; }
  }
  return false;
}

export function quickShortcutLabel(bindings = [], layoutName = 'dudu', platform = 'macos') {
  const list = Array.isArray(bindings) ? bindings : [];
  const layoutSection = layoutName ? `layout:${layoutName}` : '';
  const hit = (layoutSection && list.find(b => b?.section === layoutSection && isQuickNewAction(b?.action) && b?.keys))
    || list.find(b => b?.section === 'global' && isQuickNewAction(b?.action) && b?.keys);
  if (hit) return formatShortcut(hit.keys, platform);
  return platform === 'macos' ? '⇧⌘N' : 'Ctrl+Shift+N';
}

// Half an em per Latin character, one em per wide CJK character. The kit
// exposes layout sizes, but no text measurement or whole-child overflow hiding.
export function estimateTextWidth(text, fontSize = 11.5) {
  return Array.from(text).reduce((width, char) => width +
    (/[\u1100-\u115f\u2e80-\ua4cf\uac00-\ud7a3\uf900-\ufaff\ufe10-\ufe6f\uff01-\uff60\uffe0-\uffe6\u{20000}-\u{3ffff}]/u.test(char) ? 2 : 1), 0) * fontSize / 2;
}

// The entry's quiet count, "4 · 2 等你": the projects in work and what waits for the user. When
// the row is too narrow for it, only what waits; then nothing (the tooltip keeps it all).
export function navText(counts, lang, width) {
  const waiting = counts.blocked ? (lang === 'zh' ? `${counts.blocked} 等你` : `${counts.blocked} need you`) : '';
  const full = [String(counts.projects), waiting].filter(Boolean).join(' · ');
  return [full, waiting].find(text => text && estimateTextWidth(text) + 4 <= width) || '';
}

export const ENSURE_DIR_PY = "import sys; from pathlib import Path; Path(sys.argv[1]).mkdir(parents=True, exist_ok=True)";

// Stable signature of remote machines and their PMs, used to wake pm-list via
// shared('pm-remote-cache') only when the remote project set actually changes.
export function remoteCacheSig(states) {
  return Object.entries(states || {})
    .filter(([machine, state]) => machine && Array.isArray(state?.pms))
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([machine, state]) => {
      const pmsSig = state.pms.map(pm => `${pm?.name || ''}:${pm?.archived ? 1 : 0}`).sort().join(',');
      const quickSig = (Array.isArray(state.quick_sessions) ? state.quick_sessions : [])
        .map(q => `${q?.id || ''}:${q?.status || ''}:${q?.last_active_ms || 0}`).sort().join(',');
      return quickSig ? `${machine}:${pmsSig};q:${quickSig}` : `${machine}:${pmsSig}`;
    })
    .join('|');
}

// writeTextFile documents atomic replacement of existing files, but not parent
// creation or atomic first creation. Stage large JSON to a sibling file with
// writeTextFile (avoiding OS argv limits such as Windows' 32 KiB CreateProcess
// limit and Linux's 128 KiB MAX_ARG_STRLEN) and pass `--from-file <tmp>` so
// Python validates, deduplicates unchanged states, cleans up the staging file,
// and atomically replaces the target. Inline JSON in argv[2] remains supported
// for direct callers.
export const WRITE_REMOTE_CACHE = `
import json, os, sys, tempfile, time
from pathlib import Path
try:
    import fcntl
except ImportError:
    fcntl = None
    import msvcrt

path = Path(sys.argv[1])
if sys.argv[2] == '--from-file':
    source = Path(sys.argv[3])
    at = int(sys.argv[4])
    try:
        states = json.loads(source.read_text(encoding='utf-8'))
    finally:
        try:
            source.unlink()
        except OSError:
            pass
else:
    states = json.loads(sys.argv[2])
    at = int(sys.argv[3])
if at < 0 or not isinstance(states, dict):
    sys.exit(2)
path.parent.mkdir(parents=True, exist_ok=True)
lock_path = path.parent / '.remote-states.lock'
lock_f = open(lock_path, 'a+', encoding='utf-8')
locked = False
try:
    deadline = time.monotonic() + 5.0
    delay = 0.005
    while True:
        try:
            if fcntl is not None:
                fcntl.flock(lock_f, fcntl.LOCK_EX | fcntl.LOCK_NB)
            else:
                lock_f.seek(1 << 20)
                msvcrt.locking(lock_f.fileno(), msvcrt.LK_NBLCK, 1)
            locked = True
            break
        except OSError:
            now_m = time.monotonic()
            if now_m >= deadline:
                raise
            time.sleep(min(delay, max(0.0, deadline - now_m)))
            delay = min(delay * 1.5, 0.05)
    try:
        old = json.loads(path.read_text(encoding='utf-8'))
    except (OSError, ValueError):
        old = None
    now_ms = int(time.time() * 1000)
    future_skew_ms = 60_000
    if isinstance(old, dict) and type(old.get('at')) in (int, float) and old['at'] <= now_ms + future_skew_ms:
        if old['at'] > at:
            sys.exit(0)
        if 0 <= old['at'] <= at and old.get('contract_version') == 1 and old.get('states') == states:
            sys.exit(0)
    fd, temporary = tempfile.mkstemp(prefix='.remote-states-', dir=path.parent)
    try:
        with os.fdopen(fd, 'w', encoding='utf-8') as output:
            json.dump({'contract_version': 1, 'at': at, 'states': states}, output, ensure_ascii=False)
            output.flush()
            os.fsync(output.fileno())
        for attempt in range(6):
            try:
                os.replace(temporary, path)
                break
            except PermissionError:
                if os.name != 'nt' or attempt == 5:
                    raise
                time.sleep(0.02 * (attempt + 1))
    finally:
        if os.path.exists(temporary):
            os.unlink(temporary)
finally:
    if locked:
        try:
            if fcntl is not None:
                fcntl.flock(lock_f, fcntl.LOCK_UN)
            else:
                lock_f.seek(1 << 20)
                msvcrt.locking(lock_f.fileno(), msvcrt.LK_UNLCK, 1)
        except OSError:
            pass
    try:
        lock_f.close()
    except OSError:
        pass
`;
