import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { pmRows, pmStatus, splitArchived, archivedDay, age, lastEventAt, track, listHeight, underNav, remotePmStates, HEADER, ROW, MAX_ROWS, PAD } from './model.js';
import * as list from './model.js';
import * as dash from '../pm-dash/model.js';
import * as nav from '../pm-nav/model.js';

const term = (address, extra = {}) => ({ address, state: 'live', labels: {}, ...extra });

test('rows show the project name, live status by terminal, most urgent first then by name', () => {
  const state = { pms: [
    { name: 'pm-zeta', project: 'zeta', pane: 'hc:t1', status: 'idle' },
    { name: 'pm-alpha', project: 'alpha', pane: 'hc:t2', status: 'idle' },
    { name: 'pm-beta', project: 'beta', pane: 'wX:p1', status: 'working' }, // not in the desktop
    { name: 'pm-gamma', project: 'gamma', pane: 'hc:t4', status: 'idle' },
    { name: 'pm-delta', project: '', pane: 'hc:t5', status: 'idle' },
  ] };
  const terms = [term('t1', { program: { icon: 'icons/claude.svg', tint: true } }), term('t2'),
    term('t4', { labels: { pm: 'gamma' } }), term('t5'), term('box/t1')];
  const live = [{ address: 't1', status: 'done' }, { address: 't2', status: 'blocked' },
    { address: 't4', status: 'working' }];
  const rows = pmRows(state, {}, terms, live);
  assert.deepEqual(rows.map(r => [r.label, r.status]), [
    ['alpha', 'blocked'], ['zeta', 'done'], ['beta', 'working'], ['gamma', 'working'], ['delta', 'unknown']]);
  assert.equal(rows[1].program.icon, 'icons/claude.svg');
  const beta = rows.find(r => r.key === 'pm-beta');
  assert.equal(beta.terminal, null);
  assert.equal(beta.exact, false);
  assert.deepEqual(pmRows({}, {}, [], []), []);
});

test('a PM outside the desktop opens a terminal in its repo, without borrowing its status', () => {
  const pm = { name: 'pm-a', project: 'a', repo: '/r/a/', pane: 'wA:p1', status: 'idle' };
  const terms = [term('t9', { cwd: '/r/a' }), term('t8', { cwd: '/r/a', program: { agent: true } })];
  const [row] = pmRows({ pms: [pm] }, {}, terms, [{ address: 't8', status: 'blocked' }]);
  assert.equal(row.terminal.address, 't8');
  assert.equal(row.exact, false);
  assert.equal(row.status, 'idle');
  assert.equal(row.program, null);
});

test('status words map to the four agent states', () => {
  const t = term('t1', { status: 'working' });
  assert.equal(pmStatus({ status: 'idle' }, t, true, []), 'working'); // terminal status when agents() lacks it
  assert.equal(pmStatus({}, t, true, [{ address: 't1', status: 'error' }]), 'blocked');
  assert.equal(pmStatus({ status: 'mystery' }, null, false, []), 'idle');
  assert.equal(pmStatus({ status: 'working' }, null, false, []), 'working');
});

test('ages read like the agents list', () => {
  assert.deepEqual([0, 59999, 60000, 3599999, 3600000, 86400000 * 2].map(age), ['<1m', '<1m', '1m', '59m', '1h', '2d']);
});

test('a status change stamps now; first sight starts from the last ledger event', () => {
  const events = [{ pm: 'pm-a', at: '2026-11-13 09:21' }, { pm: 'pm-a', at: '2026-11-13 09:25' }, { pm: 'pm-b', at: 'x' }];
  assert.equal(lastEventAt(events, 'pm-a'), new Date('2026-11-13T09:25').getTime());
  assert.equal(lastEventAt(events, 'pm-b'), 0);
  const [a, b] = pmRows({ pms: [{ name: 'pm-a', project: 'a', status: 'working' }, { name: 'pm-b', project: 'b' }], events }, {}, [], []);
  const first = track({}, [a, b], 5);
  assert.deepEqual(first, { 'pm-a': { s: 'working', at: lastEventAt(events, 'pm-a') }, 'pm-b': { s: 'idle', at: 0 } });
  assert.equal(track(first, [a], 9), first); // unchanged: same object
  assert.deepEqual(track(first, [{ ...b, status: 'done' }], 9), first); // done counts as idle
  assert.deepEqual(track(first, [{ ...a, status: 'blocked' }], 9)['pm-a'], { s: 'blocked', at: 9 });
});

test('the block holds the header alone, then grows per row up to a cap', () => {
  assert.equal(listHeight(0, false), HEADER);
  assert.ok(listHeight(1, false) > HEADER);
  assert.equal(listHeight(3, false) - listHeight(2, false), ROW);
  assert.equal(listHeight(MAX_ROWS + 4, false), listHeight(MAX_ROWS, false));
  assert.equal(listHeight(0, true), PAD * 2);
  assert.ok(listHeight(2, true) < listHeight(2, false));
});

test('right under pm-nav the list has no header of its own', () => {
  const block = mod => ({ id: mod, type: 'block', content: { mod } });
  const sidebar = (...mods) => ({ id: 'root', children: [{ id: 'sidebar', children: [{ id: 'brand' }, { id: 'lists', children: mods.map(block) }] }, { id: 'stage' }] });
  assert.equal(underNav(sidebar('pm-nav', 'pm-list', 'spaces', 'agents')), true);
  assert.equal(underNav(sidebar('pm-nav', 'spaces', 'pm-list', 'agents')), false);   // the earlier place: it keeps "PM n"
  assert.equal(underNav(sidebar('pm-list', 'pm-nav')), false);
  assert.equal(underNav(sidebar('spaces')), false);
  assert.equal(underNav(null), false);
  // Without the header: the rows alone, and a sliver while there is no PM.
  assert.equal(listHeight(3, false, false), listHeight(3, false) - HEADER);
  assert.equal(listHeight(0, false, false), PAD);
  assert.equal(listHeight(2, true, false), listHeight(2, true));
});

test('copied ledger and terminal rules stay identical to pm-dash', () => {
  assert.equal(list.LEDGER_HOME_SH, dash.LEDGER_HOME_SH);
  for (const name of ['terminalFor', 'terminalTargetFor', 'focusPlan']) assert.equal(list[name].toString(), dash[name].toString());
});

test('pm-nav counts what waits with the same rule as the rows\' badges', () => {
  assert.equal(nav.waitingCount.toString(), list.waitingCount.toString());
});

test('PMs on other machines come from pm-nav\'s cache and match their own machine\'s terminals', () => {
  const remote = remotePmStates(JSON.stringify({ at: 1, states: {
    dev: { pms: [{ name: 'pm-a', project: 'a', pane: 'hc:t1', repo: '/r/a', status: 'idle' }], tasks: [],
      events: [{ pm: 'pm-a', at: '2026-11-13 08:00' }] },
    broken: { tasks: [] } } }));
  assert.deepEqual(Object.keys(remote), ['dev']);
  const local = { pms: [{ name: 'pm-a', project: 'a', pane: 'hc:t1', status: 'idle' }], events: [] };
  const terms = [term('t1'), term('dev/t1'), term('dev/t2', { cwd: '/r/a' })];
  const rows = pmRows(local, remote, terms, [{ address: 'dev/t1', status: 'blocked' }, { address: 't1', status: 'working' }]);
  assert.deepEqual(rows.map(r => [r.key, r.machine, r.terminal.address, r.status]),
    [['dev/pm-a', 'dev', 'dev/t1', 'blocked'], ['pm-a', '', 't1', 'working']]);
  assert.equal(rows[0].seed, new Date('2026-11-13T08:00').getTime());
  // Without its exact terminal, a remote PM opens a folder terminal on that machine only.
  const [away] = pmRows({}, { dev: { ...remote.dev, pms: [{ ...remote.dev.pms[0], pane: '' }] } }, terms, []);
  assert.equal(away.terminal.address, 'dev/t2');
  assert.equal(away.exact, false);
  for (const text of ['', '{', 'null', '{"states":[]}']) assert.deepEqual(remotePmStates(text), {});
});

test('an age reads in the largest whole unit, in the view\'s language', () => {
  assert.equal(list.age.toString(), dash.age.toString());   // the Projects cards use the same words
  const spans = [0, 59_000, 60_000, 16 * 3_600_000, 2 * 86_400_000 + 5];
  assert.deepEqual(spans.map(ms => age(ms)), ['<1m', '<1m', '1m', '16h', '2d']);
  assert.deepEqual(spans.map(ms => age(ms, 'en')), ['<1m', '<1m', '1m', '16h', '2d']);
  assert.deepEqual(spans.map(ms => age(ms, 'zh')), ['刚刚', '刚刚', '1 分钟', '16 小时', '2 天']);
});

test('an exited PM terminal is not matched as live; a live PM terminal takes over', () => {
  const pm = { name: 'pm-dudu', project: 'dudu', repo: '/r/dudu', pane: 'hc:t3b', status: 'idle' };
  const exited = { address: 't3b', state: 'exited', cwd: '/r/dudu', labels: {}, status: 'working' };
  const [row] = pmRows({ pms: [pm] }, {}, [exited], [{ address: 't3b', status: 'working' }]);
  assert.deepEqual([row.terminal, row.exact, row.status], [null, false, 'idle']);
  const next = { address: 't3k', state: 'live', cwd: '/r/dudu', labels: { pm: 'dudu' }, status: 'working' };
  assert.equal(pmRows({ pms: [pm] }, {}, [exited, next], []).at(0).terminal.address, 't3k');
});

test('archived projects leave the list for the fold, newest first; waiting comes from counts', () => {
  const state = { pms: [
    { name: 'pm-dudu', project: 'dudu', status: 'working', archived: null, counts: { waiting: 0 } },
    { name: 'pm-proj-b', project: 'proj-b', archived: '2026-10-31' },
    { name: 'pm-dsh-dudu', project: 'dsh-dudu', archived: '2026-11-04 10:12' },
    { name: 'pm-liquid', project: 'appkit', counts: { waiting: 2 } },
    { name: 'pm-hub', project: 'hub' },
  ], tasks: [{ id: 'x', pm: 'pm-hub', status: 'blocked' }, { id: 'y', pm: 'pm-proj-b', status: 'paused' }] };
  const { active, archived } = splitArchived(pmRows(state, {}, [], []));
  assert.deepEqual(active.map(r => r.label).sort(), ['appkit', 'dudu', 'hub']);
  assert.ok(active.every(r => !r.label.startsWith('PM-')));
  assert.deepEqual(archived.map(r => [r.label, archivedDay(r.archived)]), [['dsh-dudu', '11-04'], ['proj-b', '10-31']]);
  assert.deepEqual(active.map(r => [r.label, r.waiting]).sort(), [['appkit', 2], ['dudu', 0], ['hub', 1]]);
  // Without counts (older pm.py), review threads fold before counting waiting so a task and its review count once.
  const old = {
    pms: [{ name: 'pm-hub', project: 'hub' }],
    tasks: [
      { id: 'a', pm: 'pm-hub', status: 'blocked' },
      { id: 'a-review', pm: 'pm-hub', status: 'blocked', review_of: 'a' },
      { id: 'b', pm: 'pm-hub', status: 'review' },
      { id: 'b-review', pm: 'pm-hub', status: 'blocked', review_of: 'b' },
    ],
  };
  assert.equal(pmRows(old, {}, [], [])[0].waiting, 2);
});

// The bug: on a computer connected to another machine's herdr-core, a click on that machine's project
// focused its PM's terminal (`!row.machine` kept remote rows out of the project view).
test("a remote project's row opens the project view, named by its key and machine, not its terminal", async () => {
  const { readFileSync } = await import('node:fs');
  const source = readFileSync(new URL('./main.js', import.meta.url), 'utf8')
    .replace(/^import [\s\S]*?;$/gm, '').replace('export default class PmList extends View', 'return class');
  const stage = { id: 'pm-stage', active: 'work', children: [{ id: 'work' }, { id: 'pm-board' }, { id: 'pm-project' }] };
  const calls = [];
  const stubs = { View: class {}, opensProject: list.opensProject, projectShared: list.projectShared, focusPlan: list.focusPlan,
    layout: () => ({ id: 'root', children: [stage] }), terminals: () => [], panes: () => [{ terminal: 'box/t73' }], agents: () => [],
    run: (name, args) => calls.push([name, args]), setShared: (key, value) => calls.push(['shared', key, value]) };
  const Mod = new Function('scope', `with (scope) { ${source} }`)(new Proxy(stubs, {
    has: (target, name) => name in target || !(name in globalThis), get: (target, name) => target[name],
  }));
  const [row] = pmRows({ pms: [] }, { box: { pms: [{ name: 'pm-dudu', project: 'dudu', pane: 'hc:t73' }], tasks: [] } },
    [term('box/t73', { labels: { pm: 'dudu' } })], []);
  assert.equal(row.terminal.address, 'box/t73');
  Object.create(Mod.prototype).open(row);
  assert.deepEqual(calls, [['shared', 'pm-project', { pm: 'box/pm-dudu', machine: 'box' }],
    ['layout.select', { stack: 'pm-stage', child: 'pm-project' }]]);
  // A local row is named as before; an older layout without the project page still focuses the terminal.
  assert.deepEqual(list.projectShared({ key: 'pm-dudu', machine: '' }), { pm: 'pm-dudu' });
  assert.equal(list.opensProject(row, { id: 'pm-stage', children: [{ id: 'work' }] }), false);
});

// ---- PMs that report no status (workers are Herdr's Agents list's) ----

test('a PM whose live terminal reports no status is unknown, never idle; one outside the desktop keeps the ledger word', () => {
  const pms = [{ name: 'pm-a', project: 'a', pane: 'hc:t1', status: 'idle' },
    { name: 'pm-b', project: 'b', pane: 'wX:p1', status: 'offline' }];
  const rows = pmRows({ pms }, {}, [term('t1')], []);
  assert.deepEqual(rows.map(r => [r.label, r.status]), [['b', 'idle'], ['a', 'unknown']]);
  assert.equal(pmStatus(pms[0], term('t1', { status: 'working' }), true, []), 'working');
  assert.equal(list.liveStatus(term('t1', { status: 'error' }), []), 'blocked');
  assert.equal(list.RANK.unknown, 0);
});

test('a terminal labelled as a PM that the ledger does not name gets one row, here or on another machine', () => {
  const pm = term('dev/t3', { labels: { pm: 'project' }, program: { icon: 'icons/claude.svg' } });
  const rows = list.allPmRows({ pms: [] }, {}, [pm, pm], []);
  assert.equal(rows.length, 1);
  assert.deepEqual([rows[0].label, rows[0].machine, rows[0].status, rows[0].unregistered, rows[0].exact],
    ['project', 'dev', 'unknown', true, true]);
  assert.equal(rows[0].terminal.address, 'dev/t3');
  assert.equal(list.opensProject(rows[0], { children: [{ id: 'pm-project' }] }), false);
  // Reporting a status, it shows that status.
  assert.equal(list.allPmRows({}, {}, [term('t4', { labels: { pm: 'p' } })], [{ address: 't4', status: 'working' }])[0].status, 'working');
});

test('a PM the ledger names, an exited or unlabelled terminal gets no extra row', () => {
  const pms = [{ name: 'pm-project', project: 'project', pane: 'hc:t9', status: 'idle' }];
  // The ledger's PM, matched or by name on the same machine: no second row.
  assert.equal(list.allPmRows({ pms }, {}, [term('t3', { labels: { pm: 'project' } })], []).length, 1);
  assert.equal(list.allPmRows({}, { dev: { pms } }, [term('dev/t3', { labels: { pm: 'project' } })], []).length, 1);
  // The same project on another machine is another PM.
  assert.equal(list.allPmRows({ pms }, {}, [term('dev/t3', { labels: { pm: 'project' } })], []).length, 2);
  for (const t of [term('t5', { state: 'exited', labels: { pm: 'x' } }), term('t5')]) {
    assert.deepEqual(list.labelledPmRows([], [t], []), []);
  }
});

test('the view lists PMs only: their workers are left to the Agents list', () => {
  const source = readFileSync(new URL('./main.js', import.meta.url), 'utf8')
    .replace(/^import .*;$/gm, '').replace('export default class PmList', 'class PmList');
  const texts = [], clicks = new Map(), calls = [];
  const element = () => {
    let id;
    const node = new Proxy({}, { get: (_, key) => (...args) => {
      if (key === 'id') { id = args[0]; clicks.set(id, null); }
      if (key === 'on_click' && id) clicks.set(id, args[0]);
      if (key === 'child' && typeof args[0] === 'string') texts.push(args[0]);
      if (key === 'when' && args[0]) args[1](node);
      return node;
    } });
    return node;
  };
  const terms = [term('t3', { labels: { pm: 'proj' } }), term('t62', { parent: 't3', labels: { task: 'x' }, name: 'worker' }),
    term('t63', { parent: 't62' }), term('t70', { parent: 't3', labels: { pm: 'nested' } }), term('t71', { parent: 't70' })];
  const bindings = {
    ...list, View: class {}, div: element, svg: element, image: element, v_flex: element, h_flex: element,
    theme: () => ({}), home: () => '/h', appHome: () => '/a', exec: async () => ({}), readTextFile: async () => '',
    watchFolder: async () => {}, layout: () => null, run: (...args) => calls.push(args), terminals: () => terms,
    agents: () => [{ address: 't62', status: 'working' }], panes: () => [{ terminal: 't62' }, { terminal: 't3' }],
    shared: () => null, setShared: () => {}, openOverlay: () => {}, execPython: async () => ({}),
    localStorage: { setItem() {}, getItem() { return null; } },
  };
  const PmList = new Function(...Object.keys(bindings), `${source}; return PmList;`)(...Object.values(bindings));
  const view = new PmList();
  Object.assign(view, { state: { pms: [{ name: 'pm-proj', project: 'proj', pane: 'hc:t3', status: 'idle' }], lang: 'en' },
    remote: {}, changed: {}, folded: true, compact: false, hover: null, error: '' });
  view.render({ notify() {}, stop_propagation() {} });
  // The ledger's PM and the unregistered nested one, each once; no worker, no fold.
  assert.deepEqual(texts.filter(x => ['proj', 'nested'].includes(x)).sort(), ['nested', 'proj']);
  for (const text of ['t62', 't63', 't64', 't71', 'worker']) assert.ok(!texts.some(x => x.includes(text)), text);
  assert.ok(![...clicks.keys()].some(id => /^pm-(worker|fold)-/.test(id)));
  // A click on the PM row still shows its terminal (no project view in this layout).
  clicks.get('pm-pm-proj')();
  assert.deepEqual(calls.pop(), ['pane.focus', { terminal: 't3' }]);
});

test('PM context usage formats cleanly, flags compact threshold, and omits 0 or missing tokens', () => {
  const { contextTokens, contextShort, contextLabel, pmContextLevel, pmContextTip } = list;
  for (const empty of [undefined, null, 0, -50, NaN, false, true, '12000']) {
    assert.equal(contextTokens(empty), 0);
    assert.equal(contextShort(empty), '');
    assert.equal(contextLabel(empty, 'zh'), '');
    assert.equal(pmContextLevel(empty), 'none');
    assert.equal(pmContextTip(empty, 'zh'), '');
  }
  assert.equal(contextLabel(800, 'zh'), '上下文 800');
  assert.equal(contextLabel(123_012, 'zh'), '上下文 123k');
  assert.equal(contextLabel(123_012, 'en'), 'Context 123k');
  // Strict `>` against `compact_tokens` (200_000 is 'near', 200_001 is 'over'; 160_000 is 'normal', 160_001 is 'near').
  assert.equal(pmContextLevel(160_000), 'normal');
  assert.equal(pmContextLevel(160_001), 'near');
  assert.equal(pmContextLevel(200_000), 'near');
  assert.equal(pmContextLevel(200_001), 'over');
  // Custom `compact_tokens` from `pm.py state` (`PM_COMPACT_TOKENS`) overrides the 200k fallback per machine.
  assert.equal(pmContextLevel(210_000, 400_000), 'normal');
  assert.equal(pmContextLevel(320_001, 400_000), 'near');
  assert.equal(pmContextLevel(400_001, 400_000), 'over');
  assert.match(pmContextTip(175_000, 'zh'), /接近 200k 压缩阈值/);
  assert.match(pmContextTip(210_000, 'zh'), /已超 200k 压缩阈值/);
  assert.match(pmContextTip(410_000, 'zh', 400_000), /已超 400k 压缩阈值/);
  assert.match(pmContextTip(410_000, 'en', 400_000), /over 400k compact threshold/);

  const state = {
    compact_tokens: 300_000,
    pms: [
      { name: 'pm-claude', project: 'claude-proj', pane: 'hc:t1', status: 'working', context_tokens: 250_000 },
      { name: 'pm-codex', project: 'codex-proj', pane: 'hc:t4', status: 'working', context_tokens: 210_000, compact_tokens: 220_000 },
      { name: 'pm-nocompact', project: 'nocompact-proj', pane: 'hc:t5', status: 'idle', context_tokens: 210_000, compact_tokens: 0 },
      { name: 'pm-agy', project: 'agy-proj', pane: 'hc:t2', status: 'working' },
      { name: 'pm-zero', project: 'zero-proj', pane: 'hc:t3', status: 'idle', context_tokens: 0 },
    ],
    lang: 'zh',
  };
  const rows = pmRows(state, {
    dev: { pms: [{ name: 'pm-rem', project: 'rem', pane: 'hc:r1', status: 'idle', context_tokens: 185_000 }] },
    old: { rotate_tokens: 250_000, pms: [{ name: 'pm-old', project: 'old', pane: 'hc:o1', status: 'idle', context_tokens: 260_000 }] },
  }, [], []);
  const byName = Object.fromEntries(rows.map(r => [r.label, r]));
  assert.equal(byName['claude-proj'].contextTokens, 250_000);
  assert.equal(byName['claude-proj'].compactTokens, 300_000);
  assert.equal(byName['codex-proj'].compactTokens, 220_000, 'per-PM compact_tokens overrides state-level default');
  assert.equal(pmContextLevel(byName['codex-proj'].contextTokens, byName['codex-proj'].compactTokens), 'near');
  assert.equal(byName['nocompact-proj'].compactTokens, 0, 'per-PM compact_tokens=0 disables threshold warning');
  assert.equal(pmContextLevel(byName['nocompact-proj'].contextTokens, byName['nocompact-proj'].compactTokens), 'normal');
  assert.equal(byName['rem'].compactTokens, undefined, 'older remote state without compact_tokens falls back cleanly');
  assert.equal(byName['old'].compactTokens, 250_000, 'older remote state with rotate_tokens maps cleanly');
  assert.equal(byName['agy-proj'].contextTokens, undefined);
  assert.equal(byName['zero-proj'].contextTokens, undefined);

  // Render PmList: shows "上下文 182k" in warning color, never renders "0", and yields to archive button on hover.
  const source = readFileSync(new URL('./main.js', import.meta.url), 'utf8')
    .replace(/^import .*;$/gm, '').replace('export default class PmList', 'class PmList');
  const rendered = [];
  const element = () => {
    const rec = { id: '', texts: [], colors: [], tips: [] };
    const node = new Proxy({}, {
      get: (_, key) => (...args) => {
        if (key === 'id') { rec.id = args[0]; rendered.push(rec); }
        if (key === 'child' && typeof args[0] === 'string') rec.texts.push(args[0]);
        if (key === 'text_color') rec.colors.push(args[0]);
        if (key === 'tooltip') rec.tips.push(args[0]);
        if (key === 'when' && args[0]) args[1](node);
        return node;
      },
    });
    return node;
  };
  const themeObj = { dim: '#666', muted: '#999', foreground: '#eee', ansi3: '#f5a623', blocked: '#ff5555' };
  const bindings = {
    ...list, View: class {}, div: element, svg: element, image: element, v_flex: element, h_flex: element,
    theme: () => themeObj, home: () => '/h', appHome: () => '/a', exec: async () => ({}), readTextFile: async () => '',
    watchFolder: async () => {}, layout: () => null, run: () => {}, terminals: () => [], agents: () => [], panes: () => [],
    shared: () => null, setShared: () => {}, openOverlay: () => {}, execPython: async () => ({}),
    localStorage: { setItem() {}, getItem() { return null; } },
  };
  const PmList = new Function(...Object.keys(bindings), `${source}; return PmList;`)(...Object.values(bindings));
  const view = new PmList();
  Object.assign(view, { state, remote: {}, changed: {}, folded: true, compact: false, narrow: false, hover: null, error: '' });
  view.render({ notify() {}, stop_propagation() {} });

  const ctxNode = rendered.find(r => r.id === 'pm-context-pm-claude');
  assert.ok(ctxNode, 'claude PM renders context node');
  assert.deepEqual(ctxNode.texts, ['上下文 250k']);
  assert.ok(ctxNode.colors.includes('#f5a623'), '250k > 240k (80% of 300k compact_tokens) uses warning color');
  assert.equal(rendered.some(r => r.id === 'pm-context-pm-agy' || r.id === 'pm-context-pm-zero'), false);
  assert.equal(rendered.some(r => r.texts.some(t => /\b0k?\b/.test(t) && t.includes('上下文'))), false);

  // Hovering the local row offers archive in place of context/age so nothing crowds.
  rendered.length = 0;
  view.hover = 'pm-claude';
  view.render({ notify() {}, stop_propagation() {} });
  assert.equal(rendered.some(r => r.id === 'pm-context-pm-claude'), false);
  assert.equal(rendered.some(r => r.id === 'archive-pm-claude'), true);
});

test('pm-list excludes background-shell-only working status and calibrates remote cross-timezone lastEventAt', () => {
  const bgTerm = term('t1', { status: 'working', report: { state: 'working', msg: '1 shell still running' } });
  assert.equal(list.liveStatus(bgTerm, [{ address: 't1', status: 'working' }]), 'idle');

  const unhookedBgTerm = term('t2', { status: 'working', report: { state: 'working', msg: '' } });
  assert.equal(
    list.pmStatus({ name: 'pm-a', status: 'working', turn: { phase: 'idle', bg_shells: 1 } }, unhookedBgTerm, true, [{ address: 't2', status: 'working' }]),
    'idle',
  );

  // Remote state with `at_ms` or `(now, server_now_ms)` produces exact UTC seed regardless of viewer timezone.
  const trueUtcMs = 1795491000000;
  assert.equal(list.lastEventAt([{ pm: 'pm-a', at: '2026-11-23 10:00', at_ms: trueUtcMs }], 'pm-a'), trueUtcMs);
  const remoteState = {
    now: '2026-11-23 10:00:00',
    server_now_ms: trueUtcMs,
    pms: [{ name: 'pm-a', project: 'a', pane: 'hc:t1', status: 'idle' }],
    tasks: [],
    events: [{ pm: 'pm-a', at: '2026-11-23 09:55:00' }],
  };
  const [row] = pmRows({}, { 'remote-a': remoteState }, [term('remote-a/t1')], []);
  assert.equal(row.seed, trueUtcMs - 5 * 60_000);
});

test('PmList loads remote-states.json even while local pm.py state is pending or failing', async () => {
  const source = readFileSync(new URL('./main.js', import.meta.url), 'utf8')
    .replace(/^import .*;$/gm, '').replace('export default class PmList', 'class PmList');
  const remoteCache = JSON.stringify({
    at: Date.now(),
    states: {
      dev: { pms: [{ name: 'pm-dudu', project: 'dudu', pane: 'hc:t73', status: 'working' }], tasks: [], events: [] },
    },
  });
  const stage = { id: 'pm-stage', active: 'work', children: [{ id: 'work' }, { id: 'pm-project' }] };
  const makeHarness = (execPythonImpl) => {
    const tasks = [];
    let notifies = 0;
    const cx = {
      spawn: fn => { const p = Promise.resolve().then(() => fn(cx)); tasks.push(p); return p; },
      timer: { every: () => ({ cancel() {} }) },
      notify: () => { notifies++; },
    };
    const bindings = {
      ...list, View: class {}, div: () => {}, svg: () => {}, image: () => {}, v_flex: () => {}, h_flex: () => {},
      theme: () => ({}), home: () => '/h', appHome: () => '/a',
      exec: async () => ({ code: 0, stdout: '/h/.dudu', stderr: '' }),
      readTextFile: async path => (path === '/h/.dudu/cache/remote-states.json' ? remoteCache : ''),
      watchFolder: () => new Promise(() => {}),
      layout: () => ({ id: 'root', children: [stage] }), run: () => {},
      terminals: () => [term('dev/t73', { labels: { pm: 'dudu' } })], agents: () => [], panes: () => [],
      shared: () => null, setShared: () => {}, openOverlay: () => {},
      execPython: execPythonImpl,
      localStorage: { setItem() {}, getItem() { return null; } },
    };
    const PmList = new Function(...Object.keys(bindings), `${source}; return PmList;`)(...Object.values(bindings));
    const view = new PmList();
    return { view, cx, flush: async () => { for (let i = 0; i < 6; i++) await new Promise(r => setImmediate(r)); }, getNotifies: () => notifies };
  };

  // Case 1: local pm.py state has not returned yet (never settles).
  const pending = makeHarness(() => new Promise(() => {}));
  pending.view.init({}, pending.cx);
  await pending.flush();
  const pendingRows = list.allPmRows(pending.view.state, pending.view.remote, [term('dev/t73', { labels: { pm: 'dudu' } })], []);
  assert.equal(pendingRows.length, 1);
  assert.equal(pendingRows[0].key, 'dev/pm-dudu');
  assert.equal(Boolean(pendingRows[0].unregistered), false);
  assert.equal(pending.view.viewable(pendingRows[0]), true);

  // Case 2: local pm.py state fails.
  const failing = makeHarness(async () => { throw new Error('boom'); });
  failing.view.init({}, failing.cx);
  await failing.flush();
  assert.match(failing.view.error, /boom/);
  assert.equal(failing.view.loading, false);
  const failingRows = list.allPmRows(failing.view.state, failing.view.remote, [term('dev/t73', { labels: { pm: 'dudu' } })], []);
  assert.equal(failingRows.length, 1);
  assert.equal(failingRows[0].key, 'dev/pm-dudu');
  assert.equal(Boolean(failingRows[0].unregistered), false);
  assert.equal(failing.view.viewable(failingRows[0]), true);
});

test('Plan A herdr-lists drawer: weight:1 when hidden, px when expanded, live spaces/agents badge, and layout.toggle click', () => {
  const hiddenTree = {
    id: 'root',
    children: [{
      id: 'sidebar',
      children: [{
        id: 'sidebar-lists',
        children: [
          { id: 'pm-nav', type: 'block', size: { px: 40 }, content: { mod: 'pm-nav' } },
          { id: 'pm-list', type: 'block', size: { px: 30 }, content: { mod: 'pm-list' } },
          { id: 'herdr-lists', type: 'column', hidden: true, size: { weight: 1 }, children: [
            { id: 'spaces', type: 'block', content: { mod: 'spaces' } },
            { id: 'agents', type: 'block', content: { mod: 'agents' } },
          ] },
        ],
      }],
    }],
  };
  assert.deepEqual(list.herdrListsState(hiddenTree), { present: true, hidden: true });
  assert.deepEqual(list.listSizeSpec(3, false, false, { present: true, hidden: true }), { weight: 1 });
  assert.deepEqual(list.listSizeSpec(3, false, false, { present: true, hidden: false }), { px: list.listHeight(3, false, false) + list.DRAWER_ROW });
  assert.deepEqual(list.listSizeSpec(3, false, false, { present: false, hidden: false }), { px: list.listHeight(3, false, false) });

  const badge = list.herdrListsBadge([{ id: 's1' }, { id: 's2' }], [{ address: 'a1', status: 'working' }, { address: 'a2', status: 'idle' }]);
  assert.deepEqual(badge, { spacesCount: 2, agentsCount: 2, total: 4, active: 1, blocked: 0, working: 1, tone: 'working' });
  const blockedBadge = list.herdrListsBadge([{ id: 's1' }], [{ address: 'a1', status: 'blocked' }, { address: 'a2', status: 'working' }]);
  assert.equal(blockedBadge.tone, 'blocked');
  assert.equal(blockedBadge.active, 2);

  // Full PmList render: collapsed (hidden: true) vs expanded (hidden: false)
  const source = readFileSync(new URL('./main.js', import.meta.url), 'utf8')
    .replace(/^import .*;$/gm, '').replace('export default class PmList', 'class PmList');
  let curTree = structuredClone(hiddenTree);
  let curPlatform = 'macos';
  let curKeys = [
    { section: 'global', keys: 'cmd-b', action: 'layout.toggle:sidebar' },
    { section: 'layout:dudu', keys: 'cmd-shift-e', action: 'layout.toggle:herdr-lists' },
  ];
  const runs = [];
  const rendered = new Map();
  const popups = new Map();
  const element = () => {
    const rec = { id: '', texts: [], click: null, hover: null, bordered: false, nativeTooltip: null, popupContent: null };
    const node = new Proxy(rec, {
      get(target, prop) {
        if (prop === 'id') return v => { target.id = v; rendered.set(v, target); return node; };
        if (prop === 'child') return c => { if (typeof c === 'string') target.texts.push(c); return node; };
        if (prop === 'children') return arr => { for (const c of arr || []) if (typeof c === 'string') target.texts.push(c); return node; };
        if (prop === 'when') return (cond, fn) => (cond ? fn(node) : node);
        if (prop === 'on_click') return fn => { target.click = fn; return node; };
        if (prop === 'on_hover') return fn => { target.hover = fn; return node; };
        if (prop === 'border_1' || prop === 'border') return () => { target.bordered = true; return node; };
        if (prop === 'tooltip') return v => { target.nativeTooltip = v; return node; };
        if (prop === 'content') return c => { target.popupContent = c; return node; };
        return () => node;
      },
    });
    return node;
  };
  const Popup = {
    new(id, _trigger) {
      const p = element();
      p.id(id);
      popups.set(id, p);
      return p;
    },
  };
  const bindings = {
    ...list, View: class {}, div: element, svg: element, image: element, v_flex: element, h_flex: element, Popup,
    theme: () => ({ chrome: '#111', surface: '#1a1a1a', raised: '#222', popover: '#252525', border: '#333', hover: '#2a2a2a', selected: '#333', foreground: '#eee', muted: '#999', dim: '#666', working: '#3fb950', blocked: '#f85149', accent: '#58a6ff' }),
    home: () => '/h', appHome: () => '/a', exec: async () => ({}), readTextFile: async () => '',
    watchFolder: async () => {}, layout: () => curTree, run: (cmd, args) => runs.push([cmd, args]),
    terminals: () => [], agents: () => [{ address: 'a1', status: 'working' }], panes: () => [],
    spaces: () => [{ id: 's1' }, { id: 's2' }], shared: k => (k === 'layout' ? 'dudu' : null), setShared: () => {}, openOverlay: () => {},
    keys: () => curKeys, window: () => ({ platform: curPlatform }),
    execPython: async () => ({}), localStorage: { setItem() {}, getItem() { return null; } },
  };
  const PmList = new Function(...Object.keys(bindings), `${source}; return PmList;`)(...Object.values(bindings));
  const view = new PmList();
  Object.assign(view, { state: { lang: 'zh', pms: [{ name: 'pm-dudu', project: 'dudu', status: 'idle' }], events: [] }, remote: {}, changed: {}, folded: true, compact: false, narrow: false, hover: null, drawerHover: false, error: '' });
  const cx = { notify() {}, stop_propagation() {} };
  view.render(cx);
  assert.deepEqual(runs.at(-1), ['layout.resize', { id: 'pm-list', weight: 1 }], 'hidden herdr-lists resizes pm-list to weight:1');
  const toggle = rendered.get('pm-herdr-lists-toggle');
  assert.ok(toggle, 'drawer bar renders at bottom of pm-list');
  assert.equal(toggle.bordered, false, 'drawer bar uses frameless Plan B style with no border');
  assert.equal(toggle.nativeTooltip, null, 'drawer bar does not emit native bordered .tooltip()');
  assert.equal(popups.has('pm-herdr-lists-tip'), false, 'tooltip popup stays closed until hovered');
  assert.deepEqual(rendered.get('pm-herdr-lists-count')?.texts, ['3']);
  assert.deepEqual(rendered.get('pm-herdr-lists-active')?.texts, ['1']);

  // Hovering opens clean micro-surface Popup with concise counts + live shortcut keycap
  toggle.hover(true, cx);
  rendered.clear(); popups.clear();
  view.render(cx);
  assert.ok(popups.has('pm-herdr-lists-tip'), 'hovering drawer bar opens custom Popup tooltip');
  assert.deepEqual(rendered.get('pm-herdr-lists-tip-text')?.texts, ['2 空间 · 1 终端']);
  assert.deepEqual(rendered.get('pm-herdr-lists-tip-active')?.texts, ['1 活跃']);
  assert.deepEqual(rendered.get('pm-herdr-lists-shortcut')?.texts, ['⇧⌘E']);
  assert.equal(rendered.get('pm-herdr-lists-tip-card')?.bordered, false, 'tooltip card has no heavy border');

  // Clicking drawer bar toggles layout and dismisses hover tooltip
  rendered.get('pm-herdr-lists-toggle').click({}, cx);
  assert.deepEqual(runs.at(-1), ['layout.toggle', { id: 'herdr-lists' }], 'clicking drawer bar calls layout.toggle');
  assert.equal(view.drawerHover, false, 'clicking drawer bar clears hover state');

  // Expanded state: herdr-lists visible -> pm-list resizes to px, shows 收起, and hover tooltip reflects Hide + shortcut
  curTree.children[0].children[0].children[2].hidden = false;
  curTree.children[0].children[0].children[1].size = { weight: 1 };
  view.state.lang = 'en';
  curPlatform = 'linux';
  curKeys = [{ section: 'layout:dudu', keys: 'ctrl-shift-e', action: 'layout.toggle:herdr-lists' }];
  rendered.clear(); popups.clear(); runs.length = 0;
  view.render(cx);
  assert.equal(runs[0][0], 'layout.resize');
  assert.equal(runs[0][1].id, 'pm-list');
  assert.equal(runs[0][1].px, list.listHeight(1, false, true) + list.DRAWER_ROW);
  assert.deepEqual(rendered.get('pm-herdr-lists-hide')?.texts, ['Hide']);
  rendered.get('pm-herdr-lists-toggle').hover(true, cx);
  rendered.clear(); popups.clear();
  view.render(cx);
  assert.deepEqual(rendered.get('pm-herdr-lists-tip-text')?.texts, ['Hide Spaces & Agents']);
  assert.deepEqual(rendered.get('pm-herdr-lists-shortcut')?.texts, ['Ctrl+Shift+E']);

  // Compact rail mode also uses frameless hover + custom Popup without native tooltip
  view.compact = true;
  curTree.children[0].children[0].children[2].hidden = true;
  rendered.clear(); popups.clear();
  view.render(cx);
  assert.equal(rendered.get('pm-herdr-lists-toggle')?.nativeTooltip, null);
  assert.ok(popups.has('pm-herdr-lists-tip'), 'compact rail hover opens custom Popup');
  assert.deepEqual(rendered.get('pm-herdr-lists-tip-text')?.texts, ['Spaces & Agents · 3']);
});

test('formatShortcut, herdrListsShortcut, and drawerTipParts handle platforms, overrides, and EN/ZH copy', () => {
  assert.equal(list.formatShortcut('cmd-shift-e', 'macos'), '⇧⌘E');
  assert.equal(list.formatShortcut('cmd-alt-s', 'macos'), '⌥⌘S');
  assert.equal(list.formatShortcut('ctrl-shift-e', 'linux'), 'Ctrl+Shift+E');
  assert.equal(list.formatShortcut('ctrl-shift-e', 'windows'), 'Ctrl+Shift+E');
  assert.equal(list.formatShortcut('', 'macos'), '');

  // layout:dudu takes precedence over global; object actions and custom keys are honored
  const both = [
    { section: 'global', keys: 'cmd-alt-s', action: 'layout.toggle:herdr-lists' },
    { section: 'layout:dudu', keys: 'cmd-shift-e', action: 'layout.toggle:herdr-lists' },
  ];
  assert.equal(list.herdrListsShortcut(both, 'dudu', 'macos'), '⇧⌘E');
  assert.equal(list.herdrListsShortcut(both, 'main', 'macos'), '⌥⌘S');
  assert.equal(list.herdrListsShortcut([
    { section: 'layout:dudu', keys: 'cmd-opt-s', action: { command: 'layout.toggle', args: { id: 'herdr-lists' } } },
  ], 'dudu', 'macos'), '⌘S'.includes('S') ? list.formatShortcut('cmd-opt-s', 'macos') : '');
  assert.equal(list.herdrListsShortcut([
    { section: 'layout:dudu', keys: 'cmd-alt-s', action: { command: 'layout.toggle', args: { id: 'herdr-lists' } } },
  ], 'dudu', 'macos'), '⌥⌘S');
  assert.equal(list.herdrListsShortcut([], 'dudu', 'macos'), '');

  assert.deepEqual(
    list.drawerTipParts({ hidden: true, badge: { spacesCount: 18, agentsCount: 31, active: 1 }, lang: 'en', shortcut: '⇧⌘E' }),
    { text: '18 spaces · 31 agents', activeText: '1 active', shortcut: '⇧⌘E', a11y: '18 spaces · 31 agents · 1 active · ⇧⌘E' },
  );
  assert.deepEqual(
    list.drawerTipParts({ hidden: true, badge: { spacesCount: 1, agentsCount: 1, active: 0 }, lang: 'en', shortcut: '' }),
    { text: '1 space · 1 agent', activeText: '', shortcut: '', a11y: '1 space · 1 agent' },
  );
  assert.deepEqual(
    list.drawerTipParts({ hidden: true, badge: { spacesCount: 0, agentsCount: 0, active: 0 }, lang: 'zh', shortcut: '⇧⌘E' }),
    { text: '展开 Spaces & Agents', activeText: '', shortcut: '⇧⌘E', a11y: '展开 Spaces & Agents · ⇧⌘E' },
  );
  assert.deepEqual(
    list.drawerTipParts({ hidden: false, badge: { spacesCount: 18, agentsCount: 31, active: 1 }, lang: 'zh', shortcut: '⇧⌘E' }),
    { text: '收起 Spaces & Agents', activeText: '', shortcut: '⇧⌘E', a11y: '收起 Spaces & Agents · ⇧⌘E' },
  );
});

test('pm-list shows display_name/space_name while matching terminals by project, and offers hover rename for local projects', () => {
  assert.equal(list.pmName({ name: 'pm-web', project: 'webapp-dir', display_name: '前端工作台' }), '前端工作台');
  assert.equal(list.pmName({ name: 'pm-api', project: 'api-dir', space_name: 'API Gateway' }), 'API Gateway');
  assert.equal(list.pmName({ name: 'pm-ops', project: 'ops' }), 'ops');

  const local = {
    lang: 'zh',
    pms: [{ name: 'pm-web', project: 'webapp-dir', display_name: '前端工作台', repo: '/r/webapp-dir', pane: 'hc:t1', status: 'idle' }],
    events: [],
  };
  const terms = [{ address: 't1', state: 'live', labels: { pm: 'webapp-dir' }, status: 'working' }];
  const rows = list.pmRows(local, {}, terms, [{ address: 't1', status: 'working' }]);
  assert.equal(rows[0].label, '前端工作台');
  assert.equal(rows[0].project, 'webapp-dir');
  assert.equal(rows[0].exact, true);
  assert.equal(rows[0].status, 'working');

  const source = readFileSync(new URL('./main.js', import.meta.url), 'utf8')
    .replace(/^import .*;$/gm, '').replace('export default class PmList', 'class PmList');
  const rendered = new Map();
  const overlays = [];
  const element = () => {
    const rec = { id: '', texts: [], click: null };
    const node = new Proxy(rec, {
      get(target, prop) {
        if (prop === 'id') return v => { target.id = v; rendered.set(v, target); return node; };
        if (prop === 'child') return c => { if (typeof c === 'string') target.texts.push(c); return node; };
        if (prop === 'children') return arr => { for (const c of arr || []) if (typeof c === 'string') target.texts.push(c); return node; };
        if (prop === 'when') return (cond, fn) => (cond ? fn(node) : node);
        if (prop === 'on_click') return fn => { target.click = fn; return node; };
        return () => node;
      },
    });
    return node;
  };
  const bindings = {
    ...list, View: class {}, div: element, svg: element, image: element, v_flex: element, h_flex: element,
    theme: () => ({ chrome: '#111', surface: '#1a1a1a', raised: '#222', border: '#333', hover: '#2a2a2a', selected: '#333', foreground: '#eee', muted: '#999', dim: '#666', working: '#3fb950', blocked: '#f85149', accent: '#58a6ff' }),
    home: () => '/h', appHome: () => '/a', exec: async () => ({}), readTextFile: async () => '',
    watchFolder: async () => {}, layout: () => ({ id: 'root', children: [] }), run: () => {},
    terminals: () => terms, agents: () => [], panes: () => [], spaces: () => [],
    shared: () => null, setShared: () => {}, openOverlay: spec => overlays.push(spec),
    execPython: async () => ({}), localStorage: { setItem() {}, getItem() { return null; } },
  };
  const PmList = new Function(...Object.keys(bindings), `${source}; return PmList;`)(...Object.values(bindings));
  const view = new PmList();
  Object.assign(view, { state: local, remote: {}, changed: {}, folded: true, compact: false, narrow: false, hover: 'pm-web', error: '' });
  view.render({ notify() {}, stop_propagation() {} });
  assert.ok(rendered.get('rename-pm-web'), 'hovered local project row renders rename icon button');
  assert.ok(rendered.get('archive-pm-web'), 'hovered local project row still renders archive icon button');
  rendered.get('rename-pm-web').click({}, { stop_propagation() {} });
  assert.deepEqual(overlays, [{ mod: 'pm-dash', props: { dialog: 'rename', pm: 'pm-web' }, kind: 'dialog', width: 420, height: 224 }]);

  // Remote registered project: hover offers archive (with machine in props) while keeping rename local-only.
  overlays.length = 0;
  rendered.clear();
  const remote = {
    dev: {
      pms: [{ name: 'pm-api', project: 'api', display_name: 'Remote API', repo: '/home/dev/api', pane: 'hc:t9', status: 'idle' }],
      tasks: [{ id: 't1', pm: 'pm-api', status: 'in_progress' }],
      events: [],
    },
  };
  Object.assign(view, { state: local, remote, hover: 'dev/pm-api' });
  view.render({ notify() {}, stop_propagation() {} });
  assert.equal(rendered.get('rename-dev/pm-api'), undefined, 'remote row keeps rename hidden');
  assert.ok(rendered.get('archive-dev/pm-api'), 'hovered remote row renders archive icon button');
  rendered.get('archive-dev/pm-api').click({}, { stop_propagation() {} });
  assert.deepEqual(overlays, [{ mod: 'pm-dash', props: { dialog: 'archive', pm: 'dev/pm-api', machine: 'dev' }, kind: 'popup', width: 340, height: 274 }]);
});

test('Windows client PmList reloads remote-states.json on remote cache signal/watch and opens remote project conversation instead of terminal', async () => {
  const source = readFileSync(new URL('./main.js', import.meta.url), 'utf8')
    .replace(/^import [\s\S]*?;$/gm, '').replace('export default class PmList', 'class PmList');
  const stage = { id: 'pm-stage', active: 'work', children: [{ id: 'work' }, { id: 'pm-board' }, { id: 'pm-project' }] };
  const terms = [
    term('198.51.100.10/t1k6', { labels: { pm: 'dudu' }, status: 'idle' }),
    term('198.51.100.10/t2', { labels: { pm: 'Nova' }, status: 'idle' }),
    term('198.51.100.10/t3', { labels: { pm: 'issues' }, status: 'idle' }),
  ];
  let cacheText = null;
  let cacheDirExists = false;
  let wakeCacheWatch = null;
  const sharedMap = new Map();
  const runs = [], sharedCalls = [], afterTimers = [];
  const tasks = [];
  const cx = {
    spawn: fn => { const p = Promise.resolve().then(() => fn(cx)); tasks.push(p); return p; },
    timer: {
      every: () => ({ cancel() {} }),
      after: (_ms, fn) => { afterTimers.push(fn); return { cancel() {} }; },
    },
    notify: () => {},
  };
  const element = () => {
    const node = new Proxy({}, { get: (_t, key) => (...args) => {
      if (key === 'when' && args[0]) args[1](node);
      return node;
    } });
    return node;
  };
  const bindings = {
    ...list, View: class {}, div: element, svg: element, image: element, v_flex: element, h_flex: element, Popup: { new: () => element() },
    theme: () => ({}),
    home: () => 'C:\\Users\\dev',
    appHome: () => 'C:\\Users\\dev\\.config\\herdr-app',
    // Windows has no `sh` on PATH; fallback LEDGER_HOME_SH rejects.
    exec: async () => { throw new Error('ENOENT: sh'); },
    readTextFile: async path => (path === 'C:\\Users\\dev\\.dudu/cache/remote-states.json' ? cacheText : null),
    watchFolder: path => {
      if (path === 'C:\\Users\\dev\\.dudu/cache') {
        if (!cacheDirExists) return Promise.reject(new Error('ENOENT: cache'));
        return new Promise(resolve => { wakeCacheWatch = resolve; });
      }
      return new Promise(() => {});
    },
    layout: () => ({ id: 'root', children: [stage] }),
    run: (cmd, args) => runs.push([cmd, args]),
    terminals: () => terms,
    agents: () => [],
    panes: () => terms.map(t => ({ terminal: t.address })),
    spaces: () => [],
    shared: key => sharedMap.get(key),
    setShared: (key, val) => { sharedMap.set(key, val); sharedCalls.push([key, val]); },
    openOverlay: () => {},
    keys: () => [],
    window: () => ({ platform: 'windows' }),
    execPython: async () => ({
      code: 0,
      stdout: JSON.stringify({ home: 'C:\\Users\\dev\\.dudu', lang: 'en', pms: [], tasks: [], events: [] }),
    }),
    localStorage: { setItem() {}, getItem() { return null; } },
  };
  const PmList = new Function(...Object.keys(bindings), `${source}; return PmList;`)(...Object.values(bindings));
  const view = new PmList();
  view.init({}, cx);
  for (let i = 0; i < 6; i++) await new Promise(r => setImmediate(r));

  // Before remote-states.json exists, remote terminals fall back to unregistered rows.
  const beforeRows = list.allPmRows(view.state, view.remote, terms, []);
  assert.equal(beforeRows.length, 3);
  assert.ok(beforeRows.every(r => r.unregistered === true));
  assert.ok(beforeRows.every(r => view.viewable(r) === false));

  // Once pm-nav creates cache/, writes remote-states.json, and sets shared('pm-remote-cache'),
  // PmList's re-render reloads the cache immediately and arms the cache watcher.
  cacheDirExists = true;
  cacheText = JSON.stringify({
    at: Date.now(),
    states: {
      '198.51.100.10': {
        pms: [
          { name: 'pm-dudu', project: 'dudu', pane: 'hc:t1k6', status: 'idle' },
          { name: 'pm-nova', project: 'Nova', pane: 'hc:t2', status: 'idle' },
          { name: 'pm-issues', project: 'issues', pane: 'hc:t3', status: 'idle' },
        ],
        tasks: [],
        events: [],
      },
    },
  });
  sharedMap.set('pm-remote-cache', '198.51.100.10:pm-dudu:0,pm-issues:0,pm-nova:0');
  view.render(cx);
  assert.equal(afterTimers.length, 1);
  afterTimers.shift()(cx);
  for (let i = 0; i < 6; i++) await new Promise(r => setImmediate(r));
  assert.equal(typeof wakeCacheWatch, 'function', 'cache folder watcher is armed once cache exists');

  const afterRows = list.allPmRows(view.state, view.remote, terms, []);
  assert.equal(afterRows.length, 3);
  assert.ok(afterRows.every(r => !r.unregistered), 'all remote PMs are now registered from remote-states.json');
  assert.ok(afterRows.every(r => view.viewable(r) === true), 'all remote PMs open pm-project');

  const duduRow = afterRows.find(r => r.key === '198.51.100.10/pm-dudu');
  assert.ok(duduRow);
  view.open(duduRow);
  assert.deepEqual(sharedCalls, [['pm-project', { pm: '198.51.100.10/pm-dudu', machine: '198.51.100.10' }]]);
  assert.deepEqual(runs.at(-1), ['layout.select', { stack: 'pm-stage', child: 'pm-project' }]);
});

test('parseRemoteStates accepts both pm-nav envelope and bare daemon map, and PmList keeps display_name without flickering', async () => {
  const devState = {
    pms: [{ name: 'pm-issues', project: 'issues', display_name: '工单系统', space_name: '工单系统', pane: 'hc:t10z', status: 'idle' }],
    tasks: [],
    events: [],
  };
  assert.deepEqual(list.parseRemoteStates(JSON.stringify({ at: 1, states: { dev: devState } })), { dev: devState });
  assert.deepEqual(list.parseRemoteStates(JSON.stringify({ dev: devState })), { dev: devState });
  assert.deepEqual(list.remotePmStates(JSON.stringify({ dev: devState })), { dev: devState });
  assert.deepEqual(list.parseRemoteStates(JSON.stringify({ at: 1, states: {} })), {});
  assert.deepEqual(list.parseRemoteStates('{}'), {});
  for (const invalid of [null, undefined, '', '{', 'null', '[]', '{"states":[]}', '{"at":1}', '{"error":"oops"}']) {
    assert.equal(list.parseRemoteStates(invalid), null, `invalid payload: ${String(invalid)}`);
  }

  const source = readFileSync(new URL('./main.js', import.meta.url), 'utf8')
    .replace(/^import [\s\S]*?;$/gm, '').replace('export default class PmList', 'class PmList');
  const terms = [term('dev/t10z', { labels: { pm: 'issues' }, status: 'done' })];
  let cacheMode = 'envelope';
  const cx = {
    spawn: fn => Promise.resolve().then(() => fn(cx)),
    timer: { every: () => ({ cancel() {} }), after: () => ({ cancel() {} }) },
    notify: () => {},
  };
  const bindings = {
    ...list, View: class {}, div: () => {}, svg: () => {}, image: () => {}, v_flex: () => {}, h_flex: () => {},
    theme: () => ({}), home: () => '/h', appHome: () => '/a',
    exec: async () => ({ code: 0, stdout: '/h/.dudu', stderr: '' }),
    readTextFile: async path => {
      if (path !== '/h/.dudu/cache/remote-states.json') return '';
      if (cacheMode === 'envelope') return JSON.stringify({ at: Date.now(), states: { dev: devState } });
      if (cacheMode === 'bare') return JSON.stringify({ dev: devState });
      if (cacheMode === 'corrupt') return '{truncated';
      if (cacheMode === 'io-error') throw new Error('EAGAIN');
      if (cacheMode === 'empty') return JSON.stringify({ at: Date.now(), states: {} });
      return '';
    },
    watchFolder: () => new Promise(() => {}),
    layout: () => ({ id: 'root', children: [] }), run: () => {},
    terminals: () => terms, agents: () => [], panes: () => [],
    shared: () => null, setShared: () => {}, openOverlay: () => {},
    execPython: async () => ({ code: 0, stdout: JSON.stringify({ home: '/h/.dudu', lang: 'zh', pms: [], tasks: [], events: [] }) }),
    localStorage: { setItem() {}, getItem() { return null; } },
  };
  const PmList = new Function(...Object.keys(bindings), `${source}; return PmList;`)(...Object.values(bindings));
  const view = new PmList();
  view.init({}, cx);
  for (let i = 0; i < 6; i++) await new Promise(r => setImmediate(r));

  const labelNow = () => list.allPmRows(view.state, view.remote, terms, []).map(r => [r.key, r.label, Boolean(r.unregistered)]);
  assert.deepEqual(labelNow(), [['dev/pm-issues', '工单系统', false]]);

  // When dudu-daemon overwrites remote-states.json with bare `{ dev: state }`, display_name stays intact.
  cacheMode = 'bare';
  await view.readRemoteCache('/h/.dudu');
  assert.deepEqual(labelNow(), [['dev/pm-issues', '工单系统', false]]);

  // Transient corrupt JSON or read error retains the last good remote snapshot instead of dropping to `issues`.
  cacheMode = 'corrupt';
  await view.readRemoteCache('/h/.dudu');
  assert.deepEqual(labelNow(), [['dev/pm-issues', '工单系统', false]]);

  cacheMode = 'io-error';
  await view.readRemoteCache('/h/.dudu');
  assert.deepEqual(labelNow(), [['dev/pm-issues', '工单系统', false]]);

  // Explicit empty state clears remote machines once disconnected.
  cacheMode = 'empty';
  await view.readRemoteCache('/h/.dudu');
  assert.deepEqual(labelNow(), [['terminal:dev/t10z', 'issues', true]]);
});

test('pm-list consumes Layer 0 golden contract fixtures and validates contract_version', () => {
  const fixturesDir = new URL('../pm-dash/skill/scripts/pmlib/contracts/fixtures/', import.meta.url);
  const stateDoc = JSON.parse(readFileSync(new URL('state.fixture.json', fixturesDir), 'utf8'));
  const remoteRaw = readFileSync(new URL('remote-states.fixture.json', fixturesDir), 'utf8');
  const remoteDoc = JSON.parse(remoteRaw);

  assert.equal(stateDoc.contract_version, 1);
  assert.equal(remoteDoc.contract_version, 1);
  for (const pm of stateDoc.pms) {
    assert.equal(typeof pm.worktrees, 'string');
    assert.ok(Array.isArray(pm.folders));
  }

  const parsedRemote = list.parseRemoteStates(remoteRaw);
  assert.ok(parsedRemote && parsedRemote['dev-box']);
  assert.equal(list.parseRemoteStates(JSON.stringify({ contract_version: 0, at: 1, states: {} })), null);
  assert.equal(list.parseRemoteStates(JSON.stringify({ contract_version: '1', at: 1, states: {} })), null);

  const rows = list.allPmRows(stateDoc, parsedRemote, [], []);
  assert.equal(rows.length, 4);
  const remoteAlpha = rows.find(r => r.key === 'dev-box/pm-alpha');
  assert.ok(remoteAlpha);
  assert.equal(remoteAlpha.label, 'Alpha App');
  assert.equal(remoteAlpha.waiting, 1);
});

test('pm-list shows quiet PM header and clears PM row highlight while No Workspace is active', () => {
  assert.equal(list.isQuickViewing({ active: 'pm-project' }, { mode: 'quick' }), true);
  assert.equal(list.isQuickViewing({ active: 'pm-project' }, { pm: 'pm-dudu' }), false);
  assert.equal(list.isQuickViewing({ active: 'work' }, { mode: 'quick' }), false);

  const source = readFileSync(new URL('./main.js', import.meta.url), 'utf8')
    .replace(/^import .*;$/gm, '').replace('export default class PmList', 'class PmList');
  const rendered = new Map();
  const element = () => {
    const rec = { id: '', texts: [], selectedBg: false };
    const node = new Proxy(rec, {
      get(target, prop) {
        if (prop === 'id') return v => { target.id = v; rendered.set(v, target); return node; };
        if (prop === 'child') return c => { if (typeof c === 'string') target.texts.push(c); return node; };
        if (prop === 'bg') return c => { if (c === '#333') target.selectedBg = true; return node; };
        if (prop === 'when') return (cond, fn) => (cond ? fn(node) : node);
        return () => node;
      },
    });
    return node;
  };
  const tree = {
    id: 'root',
    children: [
      { id: 'sidebar', children: [{ id: 'sidebar-lists', children: [
        { id: 'pm-nav', type: 'block', content: { mod: 'pm-nav' } },
        { id: 'pm-list', type: 'block', content: { mod: 'pm-list' } },
      ] }] },
      { id: 'pm-stage', type: 'stack', active: 'pm-project', children: [{ id: 'pm-project' }] },
    ],
  };
  let curProjectShared = { mode: 'quick', quickId: 'q-1' };
  const bindings = {
    ...list, View: class {}, div: element, svg: element, image: element, v_flex: element, h_flex: element, Popup: { new: () => element() },
    theme: () => ({ chrome: '#111', surface: '#1a1a1a', raised: '#222', border: '#333', hover: '#2a2a2a', selected: '#333', foreground: '#eee', muted: '#999', dim: '#666', working: '#3fb950', blocked: '#f85149', accent: '#58a6ff' }),
    home: () => '/h', appHome: () => '/a', exec: async () => ({}), readTextFile: async () => '',
    watchFolder: async () => {}, layout: () => tree, run: () => {},
    terminals: () => [], agents: () => [], panes: () => [], spaces: () => [],
    shared: k => (k === 'pm-project' ? curProjectShared : k === 'layout' ? 'dudu' : null),
    setShared: () => {}, openOverlay: () => {}, keys: () => [], window: () => ({ platform: 'macos' }),
    execPython: async () => ({}), localStorage: { setItem() {}, getItem() { return null; } },
  };
  const PmList = new Function(...Object.keys(bindings), `${source}; return PmList;`)(...Object.values(bindings));
  const view = new PmList();
  Object.assign(view, {
    state: { lang: 'zh', pms: [{ name: 'pm-dudu', project: 'dudu', status: 'idle' }], events: [] },
    remote: {}, changed: {}, folded: true, compact: false, narrow: false, hover: null, drawerHover: false, error: '',
  });
  view.render({ notify() {} });
  assert.ok(rendered.get('pm-list-header'), 'quiet PM header renders');
  assert.equal(rendered.get('pm-pm-dudu').selectedBg, false, 'PM row is not highlighted during No Workspace mode');

  curProjectShared = { pm: 'pm-dudu' };
  rendered.clear();
  view.render({ notify() {} });
  assert.equal(rendered.get('pm-pm-dudu').selectedBg, true, 'PM row highlights when viewing that PM');
});
