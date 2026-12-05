import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import {
  CONTRACT_VERSION,
  normalizeStatePayload,
  parseRemoteStatesEnvelope,
} from '../normalize/state.js';
import { mergeStates, projectCounts, projectName } from '../domain/merge.js';
import { foldReviews, waitingCount } from '../domain/threads.js';

const FIXTURES_DIR = new URL('../../mods/pm-dash/skill/scripts/pmlib/contracts/fixtures/', import.meta.url);

function loadFixture(name) {
  return readFileSync(new URL(name, FIXTURES_DIR), 'utf8');
}

test('Layer 0 golden state.fixture.json satisfies strict contract assertions and merges cleanly', () => {
  const raw = JSON.parse(loadFixture('state.fixture.json'));

  // Strict assertions on raw golden fixture (no tolerance for contract drift)
  assert.equal(raw.contract_version, CONTRACT_VERSION);
  assert.equal(typeof raw.now, 'string');
  assert.ok(Number.isFinite(raw.server_now_ms) && raw.server_now_ms > 0);
  assert.ok(Array.isArray(raw.pms) && raw.pms.length >= 2);
  assert.ok(Array.isArray(raw.tasks));
  assert.ok(Array.isArray(raw.events));

  for (const pm of raw.pms) {
    assert.equal(typeof pm.name, 'string');
    assert.equal(typeof pm.worktrees, 'string', 'pm.worktrees MUST remain a string per Layer 0 contract');
    assert.ok(Array.isArray(pm.folders), 'pm.folders MUST be an array');
    assert.equal(typeof pm.space_id, 'string');
    assert.ok(projectName(pm).length > 0);
  }

  // Runtime normalization preserves all fixture records losslessly
  const norm = normalizeStatePayload(raw);
  assert.equal(norm.contract_version, raw.contract_version);
  assert.equal(norm.pms.length, raw.pms.length);
  assert.equal(norm.tasks.length, raw.tasks.length);

  // Fold reviews & per-PM counts stay aligned with Layer 0 `pm.counts`
  const folded = foldReviews(raw.tasks);
  for (const pm of raw.pms) {
    if (pm.counts) {
      const pc = projectCounts(pm, folded);
      assert.equal(pc.waiting, waitingCount(pm, folded));
    }
  }
});

test('Layer 0 golden remote-states.fixture.json parses via parseRemoteStatesEnvelope and merges with state.fixture.json', () => {
  const stateDoc = JSON.parse(loadFixture('state.fixture.json'));
  const remoteRaw = loadFixture('remote-states.fixture.json');
  const remoteJson = JSON.parse(remoteRaw);

  assert.equal(remoteJson.contract_version, CONTRACT_VERSION);
  assert.ok(Number.isFinite(remoteJson.at) && remoteJson.at > 0);
  assert.ok(remoteJson.states && typeof remoteJson.states === 'object' && !Array.isArray(remoteJson.states));

  const parsedStrict = parseRemoteStatesEnvelope(remoteRaw, {
    nowMs: remoteJson.at + 1000,
    maxAgeMs: 10 * 60 * 1000,
    allowBareMap: false,
    strictStateArrays: true,
  });
  assert.ok(parsedStrict && parsedStrict['dev-box']);

  const merged = mergeStates(stateDoc, parsedStrict);
  assert.ok(merged.pms.some(p => p.machine === '' && p.name === 'pm-alpha'));
  assert.ok(merged.pms.some(p => p.machine === 'dev-box' && p.name.startsWith('dev-box/')));
  assert.ok(merged.counts && merged.counts.working === 2 && merged.counts.waiting === 2);
});

test('Layer 0 golden tokens.fixture.json satisfies net cache_savings_usd contract invariants', () => {
  const tokensDoc = JSON.parse(loadFixture('tokens.fixture.json'));
  assert.equal(tokensDoc.contract_version, CONTRACT_VERSION);
  assert.ok(tokensDoc.projects && typeof tokensDoc.projects === 'object');
  assert.ok(tokensDoc.projects.__all__ && tokensDoc.projects.alpha && tokensDoc.projects.beta);

  const checkKpi = (kpi, label) => {
    assert.ok(kpi && typeof kpi === 'object', `${label} kpi present`);
    assert.ok(Number.isFinite(kpi.cache_savings_usd) && kpi.cache_savings_usd >= 0,
      `${label} cache_savings_usd must be clamped >= 0`);
  };
  for (const [scopeName, scope] of Object.entries(tokensDoc.projects)) {
    for (const [rangeName, rangeData] of Object.entries(scope.ranges || {})) {
      if (rangeData?.kpi) checkKpi(rangeData.kpi, `${scopeName}.${rangeName}`);
    }
  }
  assert.ok(tokensDoc.projects.alpha.ranges.today.kpi.cache_savings_usd > 3.9);
  assert.equal(tokensDoc.projects.beta.ranges.today.kpi.cache_savings_usd, 0);
});
