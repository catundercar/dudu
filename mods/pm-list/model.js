// Pure parts of the sidebar PM list: live status, order, "3m ago" text, block height.

import { stateClockOffsetMs, parseRemoteStatesEnvelope } from './shared/normalize/state.js';
import {
  terminalFor,
  terminalTargetFor,
  focusPlan,
  DEFAULT_COMPACT_TOKENS,
  DEFAULT_ROTATE_TOKENS,
  resolveCompactTokens,
  resolveRotateTokens,
  contextTokens,
  contextShort,
  contextLabel,
  pmContextLevel,
  pmContextTip,
} from './shared/domain/terminals.js';
import { waitingCount, foldReviews } from './shared/domain/threads.js';
import { age, archivedDay, lastEventAt } from './shared/domain/merge.js';
import { formatShortcut } from './shared/domain/ui.js';
import { LEDGER_HOME_SH } from './shared/runtime/remote.js';

export {
  terminalFor,
  terminalTargetFor,
  focusPlan,
  DEFAULT_COMPACT_TOKENS,
  DEFAULT_ROTATE_TOKENS,
  resolveCompactTokens,
  resolveRotateTokens,
  contextTokens,
  contextShort,
  contextLabel,
  pmContextLevel,
  pmContextTip,
} from './shared/domain/terminals.js';
export { waitingCount, foldReviews } from './shared/domain/threads.js';
export { age, archivedDay, lastEventAt } from './shared/domain/merge.js';
export { formatShortcut } from './shared/domain/ui.js';
export { LEDGER_HOME_SH } from './shared/runtime/remote.js';

// Most urgent first, the same order as Herdr's agents list; a terminal that reports no status last.
export const RANK = { blocked: 4, done: 3, working: 2, idle: 1, unknown: 0 };

// A live terminal's status as Herdr has it (the agents list, else the terminal's own word). A terminal
// whose program reports none (not an agent Herdr knows, or no reports on that platform) is 'unknown':
// nothing says it is idle.
export function liveStatus(terminal, live) {
  const raw = live.find(a => a.address === terminal.address)?.status || terminal.status;
  if (raw === 'working' && /\bshells?\s+still\s+running\b/i.test(String(terminal?.report?.msg || ''))) return 'idle';
  return raw === 'error' ? 'blocked' : RANK[raw] ? raw : 'unknown';
}

// A matched terminal reports Herdr's live status (liveStatus); a PM outside the desktop
// keeps the ledger's word, idle when it has none.
export function pmStatus(pm, terminal, exact, live) {
  if (exact && terminal) {
    const s = liveStatus(terminal, live);
    if (s === 'working' && pm?.turn?.phase === 'idle' && Number(pm?.turn?.bg_shells) > 0) return 'idle';
    return s;
  }
  const raw = pm.status;
  return raw === 'error' ? 'blocked' : RANK[raw] ? raw : 'idle';
}

// The project's own name: the sidebar sits under the Projects entry, so no "PM-" before it.
export function pmName(pm) {
  return String(pm?.display_name || pm?.space_name || pm?.project || '').trim() || String(pm?.name || '').replace(/^pm-/, '');
}

// local: this computer's `pm.py state`; remote: {machine: state} as pm-nav caches it.
// A remote PM keeps its own name for terminal lookup and is keyed "<machine>/<name>".
export function pmRows(local, remote, terms, live) {
  const sources = [['', local], ...Object.entries(remote || {}).filter(([machine]) => machine)];
  return sources.flatMap(([machine, state]) => {
    const pms = Array.isArray(state?.pms) ? state.pms : [];
    const tasks = pms.some(pm => !Number.isFinite(pm?.counts?.waiting)) ? foldReviews(state?.tasks) : [];
    const stateCompact = state?.compact_tokens ?? state?.rotate_tokens;
    const offsetMs = stateClockOffsetMs(state);
    return pms.map(pm => {
      const row = { ...pm, type: 'pm', machine, sourceName: pm.name };
      const { terminal, exact } = terminalTargetFor(row, terms);
      const ctx = contextTokens(pm.context_tokens);
      const rawCompact = pm.compact_tokens ?? stateCompact;
      const hasCompact = typeof rawCompact === 'number' && Number.isFinite(rawCompact);
      return { key: machine ? `${machine}/${pm.name}` : pm.name, label: pmName(pm), machine,
        terminal: terminal || null, exact, status: pmStatus(pm, terminal, exact, live),
        program: exact ? terminal.program : null, seed: lastEventAt(state.events, pm.name, offsetMs),
        project: pm.project || '', archived: pm.archived || null, waiting: waitingCount(pm, tasks),
        ...(ctx ? { contextTokens: ctx, ...(hasCompact ? { compactTokens: resolveCompactTokens(rawCompact) } : {}) } : {}) };
    });
  }).sort(byUrgency);
}
const byUrgency = (a, b) => RANK[b.status] - RANK[a.status] || a.label.localeCompare(b.label) ||
  a.machine.localeCompare(b.machine);

// A live terminal labelled pm=<project> that no ledger row names, on this computer or another
// machine: a PM this ledger has no registration for. It gets a row of its own, so no PM goes missing; the
// row shows its terminal (there is no project here to open). rows: pmRows' rows, archived ones included.
export function labelledPmRows(rows, terms, live) {
  const named = new Set(rows.map(r => `${r.machine}\n${r.project || r.label}`));
  const shown = new Set(rows.filter(r => r.exact).map(r => r.terminal.address));
  const extra = [];
  for (const t of terms) {
    const project = t.labels?.pm;
    if (t.state !== 'live' || !project || !t.address || shown.has(t.address)) continue;
    const slash = t.address.lastIndexOf('/'), machine = slash < 0 ? '' : t.address.slice(0, slash);
    if (named.has(`${machine}\n${project}`)) continue;
    named.add(`${machine}\n${project}`);
    shown.add(t.address);
    extra.push({ key: `terminal:${t.address}`, label: project, machine, terminal: t, exact: true, unregistered: true,
      status: liveStatus(t, live), program: t.program || null, seed: 0, project, archived: null, waiting: 0 });
  }
  return extra;
}

// All rows of the list: the ledger's PMs, then PM terminals it has no registration for, most urgent first.
export function allPmRows(local, remote, terms, live) {
  const rows = pmRows(local, remote, terms, live);
  return [...rows, ...labelledPmRows(rows, terms, live)].sort(byUrgency);
}

// A row opens the project view (pm-project) when the stage has one: a local PM's and a remote PM's
// alike, since pm-project reads a remote project from its machine. Without that page (an older
// layout) the row focuses the PM's terminal instead.
export function opensProject(row, stage) {
  return Boolean(row) && !row.unregistered && Boolean(stage?.children?.some(c => c.id === 'pm-project'));
}
// What shared('pm-project') is set to for a row: its key, and the machine of a remote PM.
export function projectShared(row) {
  return row.machine ? { pm: row.key, machine: row.machine } : { pm: row.key };
}
// True when the stage shows pm-project in No Workspace / Quick Agents mode (so no PM row looks active).
export function isQuickViewing(stage, projectState) {
  return Boolean(stage?.active === 'pm-project' && projectState?.mode === 'quick');
}

// The sidebar's two parts: projects in work, and the archived ones folded at the bottom
// (newest archive first). `pm.py state` gives an archived PM its date, else null.
export function splitArchived(rows) {
  return { active: rows.filter(r => !r.archived),
    archived: rows.filter(r => r.archived).sort((a, b) => String(b.archived).localeCompare(String(a.archived))) };
}

// pm-nav is the canonical single writer of <ledger home>/cache/remote-states.json:
// `{contract_version: 1, at, states: {machine: state}}`. Its `at` stays put while nothing changes,
// so the age is not checked; pm-nav rewrites the file when a machine drops out.
// Readers also tolerate legacy `{at, states}` envelopes or bare `{machine: state}` maps during
// transitions, and return null on unreadable/invalid payloads so callers retain the last good
// snapshot instead of flickering remote projects into unregistered rows.
export function parseRemoteStates(text) {
  return parseRemoteStatesEnvelope(text, { allowBareMap: true, requirePmsArray: true });
}
export function remotePmStates(text) {
  return parseRemoteStates(text) || {};
}

// changed: {row key: {s: status, at: ms}}. A status change stamps `now`; done
// and idle count as one, as in the agents list (looking turns done into idle).
// A PM seen for the first time starts from its last ledger event (`seed`), if any.
export function track(changed, rows, now) {
  const next = { ...changed };
  let dirty = false;
  for (const row of rows) {
    const s = row.status === 'done' ? 'idle' : row.status;
    if (next[row.key]?.s === s) continue;
    next[row.key] = { s, at: next[row.key] ? now : row.seed || 0 };
    dirty = true;
  }
  return dirty ? next : changed;
}

export const HEADER = 30, ROW = 30, COMPACT_ROW = 28, PAD = 6, MAX_ROWS = 8;
export const HERDR_LISTS_ID = 'herdr-lists', DRAWER_ROW = 38, COMPACT_DRAWER_ROW = 30;
export const HERDR_LISTS_ACTION = `layout.toggle:${HERDR_LISTS_ID}`;

function isHerdrListsAction(action) {
  if (action === HERDR_LISTS_ACTION) return true;
  if (action && typeof action === 'object') {
    return action.command === 'layout.toggle' && action.args?.id === HERDR_LISTS_ID;
  }
  if (typeof action === 'string' && action.startsWith('{')) {
    try {
      const parsed = JSON.parse(action);
      return parsed?.command === 'layout.toggle' && parsed?.args?.id === HERDR_LISTS_ID;
    } catch (_) { return false; }
  }
  return false;
}

// Active shortcut bound to `layout.toggle:herdr-lists` in keys.json (layout:<name> beats global).
export function herdrListsShortcut(bindings = [], layoutName = 'dudu', platform = 'macos') {
  const list = Array.isArray(bindings) ? bindings : [];
  const layoutSection = layoutName ? `layout:${layoutName}` : '';
  const hit = (layoutSection && list.find(b => b?.section === layoutSection && isHerdrListsAction(b?.action) && b?.keys))
    || list.find(b => b?.section === 'global' && isHerdrListsAction(b?.action) && b?.keys);
  return hit ? formatShortcut(hit.keys, platform) : '';
}

// Concise, bilingual micro-surface tooltip content for the Spaces & Agents drawer toggle.
export function drawerTipParts({ hidden = true, badge = null, lang = 'en', compact = false, shortcut = '' } = {}) {
  const zh = lang === 'zh';
  const s = badge?.spacesCount || 0, a = badge?.agentsCount || 0, act = badge?.active || 0;
  let text = '';
  let activeText = '';
  if (!hidden) {
    text = zh ? '收起 Spaces & Agents' : 'Hide Spaces & Agents';
  } else if (compact) {
    text = s || a ? `Spaces & Agents · ${s + a}` : 'Spaces & Agents';
    if (act > 0) activeText = zh ? `${act} 活跃` : `${act} active`;
  } else if (s || a) {
    text = zh
      ? `${s} 空间 · ${a} 终端`
      : `${s} ${s === 1 ? 'space' : 'spaces'} · ${a} ${a === 1 ? 'agent' : 'agents'}`;
    if (act > 0) activeText = zh ? `${act} 活跃` : `${act} active`;
  } else {
    text = zh ? '展开 Spaces & Agents' : 'Show Spaces & Agents';
  }
  const a11y = [text, activeText, shortcut].filter(Boolean).join(' · ');
  return { text, activeText, shortcut: shortcut || '', a11y };
}
// The block's height in px: the header alone with no PM, at most MAX_ROWS rows' height
// (the rest scroll). The rail keeps a sliver so the block still gets its width, and so
// does a list without its header (see underNav) while it has no PM.
export function listHeight(count, compact, header = true) {
  const rows = Math.min(count, MAX_ROWS);
  if (compact) return rows * COMPACT_ROW + PAD * 2;
  return (header ? HEADER : 0) + (rows ? rows * ROW + PAD : header ? 0 : PAD);
}

export function findHerdrLists(tree) {
  if (!tree || typeof tree !== 'object') return null;
  if (tree.id === HERDR_LISTS_ID) return tree;
  for (const child of Array.isArray(tree.children) ? tree.children : []) {
    const found = findHerdrLists(child);
    if (found) return found;
  }
  return null;
}

// Plan A progressive drawer state: when `herdr-lists` is present in the layout and hidden,
// pm-list expands with weight:1 so its bottom drawer row sits flush above Settings; when shown,
// pm-list shrinks to its content + drawer row so Spaces & Agents get the remaining height.
export function herdrListsState(tree) {
  const node = findHerdrLists(tree);
  return { present: Boolean(node), hidden: Boolean(node?.hidden) };
}

export function listSizeSpec(count, compact, header = true, herdrState = null) {
  if (herdrState?.present) {
    if (herdrState.hidden) return { weight: 1 };
    return { px: listHeight(count, compact, header) + (compact ? COMPACT_DRAWER_ROW : DRAWER_ROW) };
  }
  return { px: listHeight(count, compact, header) };
}

export function herdrListsBadge(spacesList = [], agentsList = []) {
  const spacesCount = Array.isArray(spacesList) ? spacesList.length : 0;
  const liveAgents = Array.isArray(agentsList) ? agentsList : [];
  const agentsCount = liveAgents.length;
  const blocked = liveAgents.filter(a => a?.status === 'blocked').length;
  const working = liveAgents.filter(a => a?.status === 'working').length;
  const active = blocked + working;
  const total = spacesCount + agentsCount;
  const tone = blocked > 0 ? 'blocked' : working > 0 ? 'working' : '';
  return { spacesCount, agentsCount, total, active, blocked, working, tone };
}

// True when the list's block comes right after pm-nav's in the same column: the PM title and the
// board entry are then its heading, and the list draws no "PM n" header of its own.
export function underNav(tree) {
  const mod = node => node?.content?.mod;
  const kids = Array.isArray(tree?.children) ? tree.children : [];
  const at = kids.findIndex(kid => mod(kid) === 'pm-list');
  if (at >= 0) return at > 0 && mod(kids[at - 1]) === 'pm-nav';
  return kids.some(kid => underNav(kid));
}
