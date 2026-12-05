import test from 'node:test';
import assert from 'node:assert/strict';

import {
  withAlpha,
  relativeLuminance,
  isDarkTheme,
  mixHex,
  solidText,
  tonalSurfaces,
} from '../tokens/surfaces.js';
import {
  STATUS_KEYS,
  STATUS_META,
  getStatusMeta,
  resolveStatusColor,
} from '../tokens/status.js';
import {
  RADIUS,
  SPACE,
  FONT_SIZE,
  LINE_HEIGHT,
  MOTION,
  TOOLTIP_SCALE,
} from '../tokens/scales.js';

test('withAlpha preserves existing alpha, supports #rgb/#rrggbb/#rrggbbaa, and passes non-hex through', () => {
  assert.equal(withAlpha('#000', 0.5), '#00000080');
  assert.equal(withAlpha('#58a6ff', 0.25), '#58a6ff40');
  assert.equal(withAlpha('#58a6ff80', 0.5), '#58a6ff40');
  assert.equal(withAlpha('#58a6ff', 0), '#58a6ff00');
  assert.equal(withAlpha('#58a6ff', 2), '#58a6ffff');
  assert.equal(withAlpha('transparent', 0.5), 'transparent');
  assert.equal(withAlpha('', 0.5), '');
});

test('isDarkTheme, relativeLuminance, mixHex, and solidText derive contrast-safe tokens for any host theme', () => {
  const dark = { foreground: '#ededf0', background: '#17191d', surface: '#1d2026', accent_foreground: '#0b1424' };
  const light = { foreground: '#1c1d1f', background: '#ffffff', surface: '#f8f7f3', accentFg: '#ffffff' };

  assert.equal(isDarkTheme(dark), true);
  assert.equal(isDarkTheme(light), false);
  assert.equal(isDarkTheme('graphite'), true);
  assert.equal(isDarkTheme('paper'), false);
  assert.ok(relativeLuminance('#ffffff') > 0.99);
  assert.equal(relativeLuminance('#000000'), 0);

  assert.equal(mixHex('#000000', '#ffffff', 0.5), '#808080');
  assert.equal(mixHex('#102030', '#102030', 0.3), '#102030');
  assert.equal(mixHex('#abc', '#def', 0), '#aabbcc');
  assert.equal(mixHex('invalid', '#ffffff', 0.5), 'invalid');

  assert.equal(solidText('#17191d', dark), '#ededf0');
  assert.equal(solidText('#ededf0', dark), '#0b1424');
  assert.equal(solidText('#2563eb', light), '#ffffff');
});

test('tonalSurfaces produces dark and light micro-surface ladders plus cross-client aliases', () => {
  const darkTheme = {
    foreground: '#ededf0',
    background: '#17191d',
    surface: '#1d2026',
    raised: '#252932',
    accent: '#5e9eff',
    border: '#2b303b',
  };
  const lightTheme = {
    foreground: '#1c1d1f',
    background: '#ffffff',
    surface: '#f8f7f3',
    raised: '#eeece6',
    accent: '#2563eb',
    border: '#e2dfd7',
  };

  const d = tonalSurfaces(darkTheme);
  assert.equal(d.dark, true);
  assert.equal(d.segActive, '#252932');
  assert.equal(d.borderSubtle, d.hairline);
  assert.equal(d.hover, d.chipHover);
  assert.equal(d.selected, d.chipOpen);
  assert.equal(d.tonalGroupBg, d.pod);
  assert.equal(d.tonalCardBg, d.card);
  assert.ok(relativeLuminance(d.well) < relativeLuminance(darkTheme.background));
  assert.ok(relativeLuminance(d.pod) > relativeLuminance(darkTheme.background));

  // Same-surface dark theme still derives distinct pod/card layers
  const flatDark = tonalSurfaces({ ...darkTheme, surface: darkTheme.background });
  assert.notEqual(flatDark.pod, darkTheme.background);
  assert.notEqual(flatDark.card, flatDark.pod);

  const l = tonalSurfaces(lightTheme);
  assert.equal(l.dark, false);
  assert.equal(l.segActive, lightTheme.background);
  assert.equal(l.borderSubtle, l.hairline);
  assert.equal(l.tonalGroupBg, l.pod);
  assert.ok(relativeLuminance(l.well) < relativeLuminance(lightTheme.background));
});

test('STATUS_META covers all 8 canonical statuses and normalizes ledger/live aliases', () => {
  assert.deepEqual([...STATUS_KEYS], [
    'working', 'blocked', 'review', 'done', 'paused', 'proposed', 'archived', 'offline',
  ]);
  for (const key of STATUS_KEYS) {
    const meta = STATUS_META[key];
    assert.equal(meta.key, key);
    assert.ok(typeof meta.colorRole === 'string' && meta.colorRole.length > 0);
    assert.ok(meta.bgAlpha.dark > 0 && meta.bgAlpha.light > 0);
    assert.ok(meta.borderAlpha.dark > 0 && meta.borderAlpha.light > 0);
    assert.ok(meta.labels.en && meta.labels.zh);
  }
  assert.equal(STATUS_META.working.pulse, true);
  assert.equal(STATUS_META.blocked.pulse, false);

  assert.equal(getStatusMeta('in_progress').key, 'working');
  assert.equal(getStatusMeta('merged').key, 'done');
  assert.equal(getStatusMeta('released').key, 'done');
  assert.equal(getStatusMeta('error').key, 'blocked');
  assert.equal(getStatusMeta('disconnected').key, 'offline');
  assert.equal(getStatusMeta('abandoned').key, 'archived');
  assert.equal(getStatusMeta('something_unknown').key, 'offline');

  const theme = { working: '#3fb950', blocked: '#f0883e', accent: '#5e9eff', ansi2: '#57ab5a', muted: '#9da2ae', dim: '#6b707d' };
  assert.equal(resolveStatusColor('in_progress', theme), '#3fb950');
  assert.equal(resolveStatusColor('blocked', theme), '#f0883e');
  assert.equal(resolveStatusColor('review', theme), '#5e9eff');
  assert.equal(resolveStatusColor('merged', theme), '#57ab5a');
});

test('scales exports pure numeric radius/space/typography/motion/tooltip constants', () => {
  for (const table of [RADIUS, SPACE, FONT_SIZE, LINE_HEIGHT, MOTION, TOOLTIP_SCALE]) {
    assert.ok(Object.keys(table).length > 0);
    for (const [k, v] of Object.entries(table)) {
      assert.equal(typeof v, 'number', `${k} must be numeric`);
      assert.ok(Number.isFinite(v) && v > 0, `${k} must be positive`);
    }
  }
  assert.ok(RADIUS.xs < RADIUS.md && RADIUS.md < RADIUS.card && RADIUS.pill === 9999);
  assert.ok(SPACE.xs < SPACE.md && SPACE.md < SPACE.xl);
  assert.equal(MOTION.spinMs, 900);
});
