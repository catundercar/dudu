import test from 'node:test';
import assert from 'node:assert/strict';

import {
  parsePaneAddress,
  splitMachineAddress,
  termStatusWord,
  normalizeHcTerminal,
  normalizeHcList,
} from '../normalize/hc.js';
import {
  CONTRACT_VERSION,
  stateClockOffsetMs,
  normalizeWorktreesPath,
  normalizePmRecord,
  normalizeStatePayload,
  parseRemoteStatesEnvelope,
} from '../normalize/state.js';

test('hc normalization handles hc: prefixes, machine prefixes, string/object statuses, and missing fields', () => {
  assert.equal(parsePaneAddress('hc:t12'), 't12');
  assert.equal(parsePaneAddress('  dev/t12  '), 'dev/t12');
  assert.equal(parsePaneAddress(null), '');

  assert.deepEqual(splitMachineAddress('dev-box/t4'), { machine: 'dev-box', pane: 't4' });
  assert.deepEqual(splitMachineAddress('hc:t4'), { machine: '', pane: 't4' });
  assert.deepEqual(splitMachineAddress(''), { machine: '', pane: '' });

  assert.equal(termStatusWord('working'), 'working');
  assert.equal(termStatusWord({ state: 'blocked' }), 'blocked');
  assert.equal(termStatusWord({ status: 'idle' }), 'idle');
  assert.equal(termStatusWord(null), '');

  const norm = normalizeHcTerminal({
    address: 'hc:dev/t9',
    status: { state: 'working' },
    labels: null,
    parent: 'hc:dev/t1',
    cwd: 'C:\\Users\\dev\\repo\\',
  });
  assert.equal(norm.address, 'dev/t9');
  assert.equal(norm.state, 'live');
  assert.equal(norm.statusWord, 'working');
  assert.deepEqual(norm.labels, {});
  assert.equal(norm.parent, 'dev/t1');

  assert.equal(normalizeHcTerminal(null), null);
  assert.equal(normalizeHcTerminal({ state: 'live' }), null);

  const list = normalizeHcList({
    terminals: [
      null,
      { id: 't1', status: 'idle', alive: true },
      { address: 't2', status: { state: 'working' }, alive: false },
    ],
  });
  assert.deepEqual(list.map(t => [t.address, t.state, t.statusWord]), [
    ['t1', 'live', 'idle'],
    ['t2', 'exited', 'working'],
  ]);
});

test('state normalization defensively handles worktrees string, missing arrays, and clock skew', () => {
  assert.equal(CONTRACT_VERSION, 1);
  assert.equal(normalizeWorktreesPath('/workspace/wt'), '/workspace/wt');
  assert.equal(normalizeWorktreesPath(['/first', '/second']), '/first');
  assert.equal(normalizeWorktreesPath(null), '');

  const pm = normalizePmRecord({
    name: 'pm-a',
    worktrees: null,
    folders: [{ path: '/repo/a' }, { path: '' }, null],
    helpers: 'bad',
  });
  assert.equal(pm.worktrees, '');
  assert.equal(pm.folders.length, 1);
  assert.deepEqual(pm.helpers, []);

  const state = normalizeStatePayload({ pms: [pm, null], tasks: 'bad', lang: 'zh' });
  assert.equal(state.contract_version, 1);
  assert.equal(state.lang, 'zh');
  assert.equal(state.pms.length, 1);
  assert.deepEqual(state.tasks, []);
  assert.deepEqual(state.events, []);
  assert.deepEqual(state.quick_sessions, []);

  const sampleNow = '2026-11-28 12:00:00';
  const localParsed = new Date(sampleNow.replace(' ', 'T')).getTime();
  const offset = stateClockOffsetMs({ now: sampleNow, server_now_ms: localParsed - 3600_000 });
  assert.equal(offset, 3600_000);
  assert.equal(stateClockOffsetMs(null), 0);
});

test('parseRemoteStatesEnvelope supports v1 envelope, legacy envelope, bare map, and rejects corrupt/stale payloads', () => {
  const validState = { pms: [{ name: 'pm-r' }], tasks: [], events: [] };
  const v1 = JSON.stringify({ contract_version: 1, at: 5000, states: { box: validState } });
  assert.deepEqual(parseRemoteStatesEnvelope(v1, { nowMs: 6000, maxAgeMs: 60_000 }), { box: validState });

  // Stale envelope rejected when maxAgeMs is enforced
  assert.equal(parseRemoteStatesEnvelope(v1, { nowMs: 100_000, maxAgeMs: 60_000 }), null);
  // Future timestamp rejected when nowMs/maxAgeMs enforced
  assert.equal(parseRemoteStatesEnvelope(v1, { nowMs: 4000, maxAgeMs: 60_000 }), null);
  // Invalid contract_version rejected
  assert.equal(parseRemoteStatesEnvelope(JSON.stringify({ contract_version: 0, at: 5000, states: {} })), null);
  assert.equal(parseRemoteStatesEnvelope(JSON.stringify({ contract_version: '1', at: 5000, states: {} })), null);

  // Legacy bare map tolerated when allowBareMap=true, rejected when allowBareMap=false
  const bare = JSON.stringify({ box: validState });
  assert.deepEqual(parseRemoteStatesEnvelope(bare, { allowBareMap: true }), { box: validState });
  assert.equal(parseRemoteStatesEnvelope(bare, { allowBareMap: false }), null);

  // Corrupt JSON returns null (never throws) so callers retain last good snapshot
  assert.equal(parseRemoteStatesEnvelope('{broken'), null);
  assert.equal(parseRemoteStatesEnvelope('[]'), null);
});
