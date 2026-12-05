// Pure helpers and CLI argv builders for No Workspace / QuickSession mode in pm-project.

import { parseRemoteStatesEnvelope } from './shared/normalize/state.js';
export { isQuickRef } from './shared/domain/terminals.js';

export const QUICK_PREFS_KEY = 'dudu-quick-prefs';
export const QUICK_SESSION_LIMIT = 120;
export const QUICK_FILES_LIMIT = 200;

const QUICK_KIND_LABELS = {
  claude: 'Claude',
  agy: 'agy',
  codex: 'Codex',
  pi: 'pi',
};

const QUICK_FALLBACK_KINDS = ['claude', 'agy', 'codex', 'pi'];

/** Parse `<ledgerHome>/cache/remote-states.json` (pm-nav envelope or bare machine map), returning null on invalid input. */
export function parseQuickRemoteStates(text) {
  return parseRemoteStatesEnvelope(text, { allowBareMap: true, requirePmsArray: false });
}

/** Canonical composite key (`<machine>/<id>` for remote entries, `<id>` for local). */
export function quickSessionKey(entry, sourceMachine = '') {
  const id = typeof entry === 'string' ? entry : String(entry?.id || '');
  if (!id) return '';
  const m = String(sourceMachine || '').trim();
  return m ? `${m}/${id}` : id;
}

/** Split a composite QuickSession key into `{ sourceMachine, id }`. */
export function parseQuickKey(key) {
  const raw = String(key || '').trim();
  if (!raw) return { sourceMachine: '', id: '' };
  const slash = raw.indexOf('/');
  if (slash <= 0) return { sourceMachine: '', id: raw };
  return { sourceMachine: raw.slice(0, slash), id: raw.slice(slash + 1) };
}

function normalizeLiveTerminalStatus(raw, fallback = 'idle') {
  if (raw === 'working') return 'working';
  if (raw === 'blocked' || raw === 'error') return 'blocked';
  if (raw === 'idle' || raw === 'done') return 'idle';
  return fallback;
}

function matchingQuickTerminal(entry, displayMachine, terms) {
  const list = Array.isArray(terms) ? terms : [];
  const qid = String(entry?.id || '');
  const pane = typeof entry?.pane === 'string' && entry.pane.startsWith('hc:') ? entry.pane.slice(3) : '';
  const term = String(entry?.terminal || pane || '');
  const wantedPaneAddr = term ? (displayMachine ? `${displayMachine}/${term}` : term) : '';
  return list.find(t => {
    if (!t || t.state !== 'live' || !t.address) return false;
    const onMachine = displayMachine
      ? t.address.startsWith(`${displayMachine}/`)
      : !t.address.includes('/');
    if (!onMachine) return false;
    if (qid && t.labels?.quick === qid) return true;
    return Boolean(wantedPaneAddr && t.address === wantedPaneAddr);
  }) || null;
}

/** Fuse ledger QuickSession status with live Herdr terminal / agent state. */
export function quickLiveStatus(entry, sourceMachine = '', terms = [], live = []) {
  if (!entry || entry.status === 'archived' || entry.archived_at) return 'archived';
  const displayMachine = String(sourceMachine || entry.machine || '');
  const term = matchingQuickTerminal(entry, displayMachine, terms);
  if (term) {
    const liveRow = (Array.isArray(live) ? live : []).find(a => a?.address === term.address);
    const liveState = normalizeLiveTerminalStatus(liveRow?.status || term.status, '');
    if (liveState === 'working') return 'working';
    if (liveState === 'blocked') return 'blocked';
    if (liveState === 'idle') return entry.question ? 'blocked' : 'idle';
  }
  if (entry.question && entry.status !== 'working') return 'blocked';
  const raw = String(entry.status || 'idle');
  return raw === 'working' || raw === 'blocked' || raw === 'idle' ? raw : 'idle';
}

/** Collect and normalize local + remote QuickSessions into `{ all, active, archived }`. */
export function allQuickSessions(localState, remoteStates = {}, terms = [], live = []) {
  const sources = [['', localState], ...Object.entries(remoteStates || {}).filter(([m]) => Boolean(m))];
  const all = [];
  const seen = new Set();
  for (const [sourceMachine, state] of sources) {
    const rows = Array.isArray(state?.quick_sessions) ? state.quick_sessions : [];
    for (const entry of rows) {
      if (!entry || typeof entry !== 'object' || !entry.id) continue;
      const key = quickSessionKey(entry, sourceMachine);
      if (seen.has(key)) continue;
      seen.add(key);
      const displayMachine = String(sourceMachine || entry.machine || '');
      const status = quickLiveStatus(entry, sourceMachine, terms, live);
      const archived = status === 'archived';
      const termObj = matchingQuickTerminal(entry, displayMachine, terms);
      const rawTerm = termObj?.address
        ? (displayMachine && termObj.address.startsWith(`${displayMachine}/`)
          ? termObj.address.slice(displayMachine.length + 1)
          : termObj.address)
        : String(entry.terminal || '');
      const terminalAddress = termObj?.address || (rawTerm ? (displayMachine ? `${displayMachine}/${rawTerm}` : rawTerm) : '');
      const canPromote = !entry.promoted_to && !(sourceMachine === '' && Boolean(entry.machine));
      all.push({
        key,
        id: String(entry.id),
        sourceMachine,
        displayMachine,
        title: String(entry.title || entry.id),
        titleSource: String(entry.title_source || 'auto'),
        status,
        archived,
        profile: String(entry.profile || ''),
        kind: String(entry.kind || ''),
        model: String(entry.model || ''),
        effort: String(entry.effort || ''),
        terminal: rawTerm,
        pane: rawTerm ? `hc:${rawTerm}` : String(entry.pane || ''),
        terminalAddress,
        terminalLive: Boolean(termObj),
        cwd: String(entry.cwd || ''),
        turnCount: Number(entry.turn_count) || 0,
        scratchFilesCount: Number(entry.scratch_files_count) || 0,
        contextTokens: Number(entry.context_tokens) || 0,
        question: entry.question && typeof entry.question === 'object' ? entry.question : null,
        agentSession: entry.agent_session && typeof entry.agent_session === 'object' ? entry.agent_session : null,
        hibernatedAt: String(entry.hibernated_at || ''),
        createdAt: String(entry.created_at || ''),
        updatedAt: String(entry.updated_at || ''),
        lastActiveMs: Number(entry.last_active_ms) || 0,
        archivedAt: entry.archived_at || null,
        promotedTo: entry.promoted_to || null,
        canPromote,
      });
    }
  }
  all.sort((a, b) => (b.lastActiveMs - a.lastActiveMs) || a.id.localeCompare(b.id));
  return {
    all,
    active: all.filter(s => !s.archived),
    archived: all.filter(s => s.archived),
  };
}

function titleCaseWord(text) {
  const s = String(text || '').trim();
  if (!s) return '';
  return s[0].toUpperCase() + s.slice(1);
}

/** Concise engine/model label for tabs, chips, and header subtitle (e.g. `Claude · Opus`, `agy · Carbon`). */
export function quickEngineBadge(entry, lang = 'en') {
  const kind = String(entry?.kind || '').trim().toLowerCase();
  const model = String(entry?.model || '').trim();
  const profile = String(entry?.profile || '').trim();
  const kindText = QUICK_KIND_LABELS[kind] || titleCaseWord(kind);
  const rawModel = model || profile;
  if (kindText && rawModel && rawModel.toLowerCase() !== kind) {
    const cleanModel = rawModel.includes('-') ? rawModel : titleCaseWord(rawModel);
    return `${kindText} · ${cleanModel}`;
  }
  if (kindText) return kindText;
  if (rawModel) return titleCaseWord(rawModel);
  return lang === 'zh' ? '自动' : 'Auto';
}

/** Human-readable host name for local or remote machine selector. */
export function quickMachineLabel(machine, localHost = '', lang = 'en') {
  const m = String(machine || '').trim();
  if (m) return m;
  const host = String(localHost || '').trim();
  if (host) return host;
  return lang === 'zh' ? '本机' : 'Local';
}

/** Machine selector options: Local first, followed by unique connected/known remote hosts. */
export function quickMachineOptions(connectedMachines = [], remoteStates = {}, localHost = '', lang = 'en') {
  const names = new Set();
  for (const m of Array.isArray(connectedMachines) ? connectedMachines : []) {
    const name = typeof m === 'string' ? m.trim() : (m?.state === 'connected' ? String(m?.name || '').trim() : '');
    if (name) names.add(name);
  }
  for (const name of Object.keys(remoteStates || {})) {
    if (name && name.trim()) names.add(name.trim());
  }
  return [
    { id: '', label: quickMachineLabel('', localHost, lang), isLocal: true },
    ...[...names].sort((a, b) => a.localeCompare(b)).map(name => ({
      id: name,
      label: name,
      isLocal: false,
    })),
  ];
}

/** Model/profile selector options from `<ledgerHome>/config.json` + Auto + built-in engine fallbacks. */
export function quickModelOptions(configObj = {}, lang = 'en') {
  const options = [
    {
      key: 'auto',
      label: lang === 'zh' ? '自动' : 'Auto',
      detail: lang === 'zh' ? '默认档位' : 'Default profile',
      profile: '',
      kind: '',
      model: '',
      effort: '',
    },
  ];
  const seenKinds = new Set();
  const profiles = configObj?.profiles && typeof configObj.profiles === 'object' ? configObj.profiles : {};
  for (const [name, spec] of Object.entries(profiles)) {
    if (!name || !spec || typeof spec !== 'object') continue;
    const kind = String(spec.kind || '').trim().toLowerCase();
    const model = String(spec.model || '').trim();
    const effort = String(spec.effort || '').trim();
    if (kind) seenKinds.add(kind);
    const kindLabel = QUICK_KIND_LABELS[kind] || titleCaseWord(kind);
    const label = kindLabel && model && model.toLowerCase() !== name.toLowerCase()
      ? `${name} (${kindLabel})`
      : name;
    const detail = [kindLabel, model, effort].filter(Boolean).join(' · ');
    options.push({
      key: `profile:${name}`,
      label,
      detail,
      profile: name,
      kind: '',
      model: '',
      effort: '',
    });
  }
  for (const kind of QUICK_FALLBACK_KINDS) {
    const kindLabel = QUICK_KIND_LABELS[kind] || titleCaseWord(kind);
    options.push({
      key: `kind:${kind}`,
      label: kindLabel,
      detail: lang === 'zh' ? '引擎默认' : 'Engine default',
      profile: '',
      kind,
      model: '',
      effort: '',
    });
  }
  return options;
}

/** Read persisted No Workspace composer preferences (`{ machine, modelKey }`). */
export function readQuickPrefs(storage = typeof localStorage !== 'undefined' ? localStorage : null) {
  try {
    const raw = storage?.getItem?.(QUICK_PREFS_KEY);
    if (!raw) return { machine: '', modelKey: 'auto' };
    const parsed = JSON.parse(raw);
    return {
      machine: typeof parsed?.machine === 'string' ? parsed.machine : '',
      modelKey: typeof parsed?.modelKey === 'string' && parsed.modelKey ? parsed.modelKey : 'auto',
    };
  } catch (_) {
    return { machine: '', modelKey: 'auto' };
  }
}

/** Persist No Workspace composer preferences (`{ machine, modelKey }`). */
export function saveQuickPrefs(prefs, storage = typeof localStorage !== 'undefined' ? localStorage : null) {
  const next = {
    machine: typeof prefs?.machine === 'string' ? prefs.machine : '',
    modelKey: typeof prefs?.modelKey === 'string' && prefs.modelKey ? prefs.modelKey : 'auto',
  };
  try {
    storage?.setItem?.(QUICK_PREFS_KEY, JSON.stringify(next));
  } catch (_) { /* Best-effort preference persistence. */ }
  return next;
}

/** Normalize transcript items from `pm.py quick session` (supports native turns + fallback prompt rows + prompts_pending). */
export function normalizeQuickTranscriptItems(payload) {
  const rawItems = Array.isArray(payload?.items) ? payload.items : [];
  const items = [];
  const seenUserTexts = new Set();

  for (const it of rawItems) {
    if (!it || typeof it !== 'object') continue;
    if (it.type) {
      if (it.type === 'user') seenUserTexts.add(String(it.text || '').trim());
      items.push(it);
      continue;
    }
    if (it.role === 'user') {
      const text = String(it.text || '').trim();
      if (!text) continue;
      seenUserTexts.add(text);
      items.push({
        type: 'user',
        text,
        at: String(it.at || it.ts || ''),
      });
    }
  }

  for (const p of Array.isArray(payload?.prompts_pending) ? payload.prompts_pending : []) {
    const text = String(p?.text || '').trim();
    if (!text || seenUserTexts.has(text)) continue;
    seenUserTexts.add(text);
    items.push({
      type: 'user',
      text,
      at: String(p?.ts || p?.at || ''),
      _pending: true,
    });
  }

  return items;
}

function normalizeQuickQuestions(qPayload) {
  const rawQs = Array.isArray(qPayload?.questions) && qPayload.questions.length
    ? qPayload.questions
    : (qPayload?.raw_input?.questions && Array.isArray(qPayload.raw_input.questions) ? qPayload.raw_input.questions : []);
  if (!rawQs.length && (qPayload?.input || qPayload?.raw_input)) {
    const inp = qPayload.raw_input || qPayload.input;
    if (inp && typeof inp === 'object' && (inp.question || inp.header || Array.isArray(inp.options))) {
      rawQs.push(inp);
    }
  }
  return rawQs.map(q => {
    if (!q || typeof q !== 'object') return null;
    const header = String(q.header ?? q.title ?? '').trim();
    const question = String(q.question ?? q.prompt ?? '').trim();
    const options = [];
    for (const opt of Array.isArray(q.options) ? q.options : []) {
      if (typeof opt === 'string') {
        if (opt.trim()) options.push({ label: opt.trim(), description: '', recommended: false });
      } else if (opt && typeof opt === 'object') {
        const label = String(opt.label ?? opt.title ?? opt.text ?? '').trim();
        const description = String(opt.description ?? opt.why ?? '').trim();
        if (label) options.push({ label, description, recommended: Boolean(opt.recommended) });
      }
    }
    if (!header && !question && !options.length) return null;
    return { header, question: question || header, options };
  }).filter(Boolean);
}

/** Build display turns for a QuickSession transcript, merging optimistic sends and live Question Cards. */
export function quickSessionTurns(
  payload,
  { lang = 'en', sent = [], pending = [], sessionQuestion = null, sessionTurnsFn = null } = {},
) {
  const items = normalizeQuickTranscriptItems(payload);
  const turns = typeof sessionTurnsFn === 'function' ? sessionTurnsFn(items, { lang, sent }) : [];

  const existingUserTexts = new Set(
    turns.filter(t => t.role === 'user').map(t => String(t.text || '').trim()).filter(Boolean),
  );
  for (const p of Array.isArray(pending) ? pending : []) {
    const text = String(p?.text || '').trim();
    if (!text && !(p?.files?.length)) continue;
    if (text && existingUserTexts.has(text)) continue;
    existingUserTexts.add(text);
    turns.push({
      key: `u:pending:${p.msgId || p.seq || turns.length}`,
      role: 'user',
      at: String(p.at || ''),
      from: lang === 'zh' ? '你' : 'You',
      text,
      preview: text,
      long: false,
      pending: true,
      ...(p.files?.length ? { files: p.files } : {}),
    });
  }

  const liveQ = payload?.pending_question || sessionQuestion;
  if (liveQ && typeof liveQ === 'object') {
    const lastTurn = turns[turns.length - 1];
    const hasOpenQuestion = lastTurn?.role === 'assistant'
      && Array.isArray(lastTurn.parts)
      && lastTurn.parts.some(part => part.kind === 'question' && !part.output);
    if (!hasOpenQuestion) {
      const questions = normalizeQuickQuestions(liveQ);
      if (questions.length) {
        const qPart = {
          kind: 'question',
          key: 'q:live',
          id: String(liveQ.id || liveQ.asked_at || 'live'),
          name: String(liveQ.tool || 'AskUserQuestion'),
          questions,
          output: '',
          error: false,
        };
        if (lastTurn?.role === 'assistant') {
          lastTurn.parts.push(qPart);
        } else {
          turns.push({
            key: 'a:q-live',
            role: 'assistant',
            at: '',
            parts: [qPart],
          });
        }
      }
    }
  }

  return turns;
}

/** Format a clickable option reply for an inline QuickSession Question Card. */
export function formatQuickQuestionReply(q, opt) {
  const label = String(opt?.label || '').trim();
  const title = String(q?.header || q?.question || '').trim();
  if (!label) return '';
  return title ? `【${title}】${label}` : label;
}

// ---- CLI argv builders matching pmlib/commands/quick.py ----

export function quickStartArgv({
  text = '',
  title = '',
  profile = '',
  kind = '',
  model = '',
  effort = '',
  attachments = [],
  msgId = '',
  asyncSend = true,
} = {}) {
  const args = ['quick', 'start', '--text', String(text || '')];
  if (title) args.push('--title', String(title));
  if (profile) args.push('--profile', String(profile));
  if (kind) args.push('--kind', String(kind));
  if (model) args.push('--model', String(model));
  if (effort) args.push('--effort', String(effort));
  for (const att of Array.isArray(attachments) ? attachments : []) {
    if (att) args.push('--attachment', String(att));
  }
  if (msgId) args.push('--msg-id', String(msgId));
  if (asyncSend) args.push('--async');
  args.push('--json');
  return args;
}

export function quickSendArgv(id, {
  text = '',
  question = '',
  attachments = [],
  msgId = '',
  asyncSend = true,
} = {}) {
  const args = ['quick', 'send', String(id), '--text', String(text || '')];
  if (question) args.push('--question', String(question));
  for (const att of Array.isArray(attachments) ? attachments : []) {
    if (att) args.push('--attachment', String(att));
  }
  if (msgId) args.push('--msg-id', String(msgId));
  if (asyncSend) args.push('--async');
  args.push('--json');
  return args;
}

export function quickSessionArgv(id, { before, after, limit = QUICK_SESSION_LIMIT } = {}) {
  const args = ['quick', 'session', String(id)];
  if (Number.isFinite(before)) args.push('--before', String(before));
  if (Number.isFinite(after)) args.push('--after', String(after));
  if (Number.isFinite(limit) && limit > 0) args.push('--limit', String(limit));
  return args;
}

export function quickFilesArgv(id, { path = '', limit = QUICK_FILES_LIMIT } = {}) {
  const args = ['quick', 'files', String(id)];
  if (path) args.push('--read', String(path));
  else if (Number.isFinite(limit) && limit > 0) args.push('--limit', String(limit));
  args.push('--json');
  return args;
}

export function quickRenameArgv(id, title) {
  return ['quick', 'rename', String(id), String(title || ''), '--json'];
}

export function quickStopArgv(id, { close = false } = {}) {
  const args = ['quick', 'stop', String(id)];
  if (close) args.push('--close');
  args.push('--json');
  return args;
}

export function quickArchiveArgv(id) {
  return ['quick', 'archive', String(id), '--json'];
}

export function quickRestoreArgv(id) {
  return ['quick', 'restore', String(id), '--json'];
}

export function quickDeleteArgv(id) {
  return ['quick', 'delete', String(id), '--json'];
}

export function quickPromoteArgv(id, {
  name = '',
  folders = [],
  gitInit = false,
  keepQuick = false,
} = {}) {
  const args = ['quick', 'promote', String(id)];
  if (name) args.push('--name', String(name));
  for (const folder of Array.isArray(folders) ? folders : []) {
    if (folder) args.push('--folder', String(folder));
  }
  if (gitInit) args.push('--git-init');
  if (keepQuick) args.push('--keep-quick');
  args.push('--json');
  return args;
}

export function quickOpenDirArgv(cwd, platform = 'macos') {
  const p = String(cwd || '').trim();
  if (!p) return null;
  const os = String(platform || 'macos').toLowerCase();
  if (os === 'windows' || os === 'win32') return ['explorer', [p]];
  if (os === 'linux') return ['xdg-open', [p]];
  return ['open', [p]];
}
