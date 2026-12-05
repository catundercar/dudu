import test from 'node:test';
import assert from 'node:assert/strict';

import { normalizeDirPath, folderName, isSubpath } from '../domain/paths.js';
import {
  AGENT_PROGRAM_NAMES,
  agentProgramName,
  isQuickRef,
  terminalFor,
  terminalTargetFor,
  focusPlan,
  DEFAULT_COMPACT_TOKENS,
  resolveCompactTokens,
  contextTokens,
  contextShort,
  contextLabel,
  pmContextLevel,
  pmContextTip,
} from '../domain/terminals.js';
import {
  foldReviews,
  disconnected,
  isClosedTask,
  reviewWorking,
  waitingCount,
  lostSummary,
  taskNumber,
  formatTaskNumber,
  cleanTaskLog,
  taskDependencies,
} from '../domain/threads.js';
import {
  inferStepAnchor,
  parsePlanItems,
  taskSteps,
  isPostGateTask,
} from '../domain/steps.js';
import {
  projectName,
  age,
  archivedDay,
  lastEventAt,
  projectCounts,
  mergeStates,
} from '../domain/merge.js';
import {
  tooltipMaxWidth,
  wrapTooltipText,
  clampTooltipRect,
  tooltipLayout,
  windowControlButtons,
  formatShortcut,
} from '../domain/ui.js';

test('path helpers handle both POSIX `/` and Windows `\\` separators cleanly', () => {
  assert.equal(normalizeDirPath('/Users/dev/repo///'), '/Users/dev/repo');
  assert.equal(normalizeDirPath('/'), '/');
  assert.equal(normalizeDirPath('C:\\Users\\dev\\repo\\'), 'C:/Users/dev/repo');
  assert.equal(normalizeDirPath('C:\\'), 'C:/');
  assert.equal(normalizeDirPath(''), '');

  assert.equal(folderName('/Users/dev/dudu/'), 'dudu');
  assert.equal(folderName('C:\\Users\\dev\\dudu\\'), 'dudu');
  assert.equal(folderName('D:/work/app///'), 'app');
  assert.equal(folderName('/'), '');

  assert.equal(isSubpath('C:\\Users\\dev\\repo\\src', 'C:/Users/dev/repo/'), true);
  assert.equal(isSubpath('/a/b/c', '/a/b'), true);
  assert.equal(isSubpath('/a/bc', '/a/b'), false);
});

test('terminal matching handles Windows paths, remote machine isolation, and focusPlan parent walk', () => {
  const pmRow = { type: 'pm', name: 'pm-win', project: 'win', repo: 'C:\\Users\\dev\\app\\' };
  const terms = [
    { address: 't1', state: 'live', cwd: 'C:/Users/dev/app', program: { agent: 'claude' } },
    { address: 'dev/t2', state: 'live', cwd: 'C:/Users/dev/app', labels: { pm: 'win' } },
  ];
  // Local fallback matches Windows path across \ vs / and ignores remote machine terminal
  const target = terminalTargetFor(pmRow, terms);
  assert.equal(target.exact, false);
  assert.equal(target.terminal.address, 't1');

  // Remote PM matches only remote namespace
  const remoteMatch = terminalFor({ ...pmRow, machine: 'dev' }, terms);
  assert.equal(remoteMatch.address, 'dev/t2');

  // focusPlan skips another PM's pane and falls back to project home pane
  const chain = [
    { address: 't-other-pm', labels: { pm: 'other' } },
    { address: 't-worker', parent: 't-other-pm', labels: { task: 'k1' } },
    { address: 't-home', labels: { pm: 'mine' } },
  ];
  assert.deepEqual(focusPlan('t-worker', chain, ['t-other-pm', 't-home'], 't-home'), {
    focus: 't-home',
    peek: 't-worker',
  });
  assert.equal(agentProgramName('claude'), AGENT_PROGRAM_NAMES.claude);
  assert.equal(isQuickRef({ mode: 'quick' }), true);
  assert.equal(isQuickRef({ pm: 'pm-a' }), false);
});

test('contextLabel and pmContextTip support both (tokens, lang) and (lang, tokens) consistently', () => {
  assert.equal(resolveCompactTokens(undefined), DEFAULT_COMPACT_TOKENS);
  assert.equal(resolveCompactTokens(0), 0);
  assert.equal(contextTokens(123_456.9), 123_456);
  assert.equal(contextShort(123_456), '123k');
  assert.equal(contextShort(800), '800');

  assert.equal(contextLabel(123_000, 'zh'), '上下文 123k');
  assert.equal(contextLabel('zh', 123_000), '上下文 123k');
  assert.equal(contextLabel(123_000, 'en'), 'Context 123k');
  assert.equal(contextLabel('en', 123_000), 'Context 123k');

  assert.equal(pmContextLevel(160_000, 200_000), 'normal');
  assert.equal(pmContextLevel(160_001, 200_000), 'near');
  assert.equal(pmContextLevel(200_001, 200_000), 'over');
  assert.equal(pmContextTip(210_000, 'zh'), pmContextTip('zh', 210_000));
  assert.match(pmContextTip(175_000, 'en', 200_000), /approaching 200k compaction/);
});

test('foldReviews unifies Layer 0 review_map precedence (open beats closed, newer beats older)', () => {
  const parent = { id: 't1', pm: 'pm-a', status: 'in_progress', title: 'Task 1' };
  const openNew = { id: 't1-r2', pm: 'pm-a', review_of: 't1', status: 'in_progress', title: 'Review 2' };
  const closedOld = { id: 't1-r1', pm: 'pm-a', review_of: 't1', status: 'done', title: 'Review 1' };

  // Open review always wins over closed review regardless of array order (matches readmodel.py)
  const f1 = foldReviews([parent, openNew, closedOld]);
  const p1 = f1.find(t => t.id === 't1');
  assert.equal(p1.status, 'review');
  assert.equal(p1.review.id, 't1-r2');

  const f2 = foldReviews([parent, closedOld, openNew]);
  const p2 = f2.find(t => t.id === 't1');
  assert.equal(p2.status, 'review');
  assert.equal(p2.review.id, 't1-r2');

  // Among two open reviews, newer (earlier in newest-first tasks list) wins
  const openOlder = { id: 't1-r0', pm: 'pm-a', review_of: 't1', status: 'blocked', title: 'Review 0' };
  const f3 = foldReviews([parent, openNew, openOlder]);
  assert.equal(f3.find(t => t.id === 't1').review.id, 't1-r2');

  // Unbacked non-contract fields do not mutate a task's status when no review row targets it
  const plain = { id: 't2', pm: 'pm-a', status: 'in_progress' };
  const f4 = foldReviews([parent, openNew, plain]);
  assert.equal(f4.find(t => t.id === 't2').status, 'in_progress');
});

test('reviewWorking handles both string and object hc status, and lostSummary supports compact & full forms', () => {
  const task = {
    id: 't1',
    status: 'review',
    review: { id: 't1-r', status: 'in_progress', pane: 'hc:t9' },
  };
  const termsObj = [{ address: 't9', state: 'live', labels: { task: 't1-r' }, status: { state: 'working' } }];
  assert.equal(reviewWorking(task, termsObj, []), true);
  assert.equal(reviewWorking(task, [{ ...termsObj[0], status: { state: 'idle' } }], [{ address: 't9', status: 'working' }]), true);
  assert.equal(reviewWorking(task, [{ ...termsObj[0], status: 'idle' }], []), false);

  assert.equal(disconnected({ offline: true, status: 'in_progress' }), true);
  assert.equal(disconnected({ offline: true }), true);
  assert.equal(disconnected({ offline: true, status: 'blocked' }), false);
  assert.equal(isClosedTask({ offline: true, closed: true }), true);
  assert.equal(isClosedTask({ offline: true, pane: 'hc:t1', closed: { pane: 'hc:t2' } }), false);

  const lost = { pm: { address: 't1' }, threads: [{ id: 'a' }], restart: true };
  assert.equal(lostSummary('en', lost), 'PM and 1 agent did not come back after restart');
  assert.equal(lostSummary('en', lost, { compact: true }), 'PM and 1 agent did not come back');
  assert.equal(lostSummary('zh', { ...lost, restart: false }), 'PM 和 1 个 agent 停了，没在运行');
  assert.equal(lostSummary('zh', { ...lost, restart: false }, { compact: true }), 'PM 和 1 个 agent 停了');

  assert.equal(waitingCount({ name: 'pm-a', counts: { waiting: 3 } }, []), 3);
  assert.equal(waitingCount({ name: 'pm-a' }, [{ pm: 'pm-a', status: 'blocked', answered: false }]), 1);
  assert.equal(taskNumber({ number: 42 }), 42);
  assert.equal(formatTaskNumber({ num: 7 }), '#7');
  assert.deepEqual(cleanTaskLog('status=review, commit=abc1234; ready'), { text: 'ready', commit: 'abc1234' });
});

test('steps, dependencies, mergeStates, and ui helpers work end-to-end', () => {
  assert.equal(inferStepAnchor('实现核心功能'), 'work');
  assert.equal(inferStepAnchor('独立代码审查'), 'review');
  assert.equal(inferStepAnchor('合进 main'), 'merge');
  assert.equal(inferStepAnchor('装到本机和远端机'), 'custom');

  const items = parsePlanItems('[x] 实现; [>] 审查; [ ] 合入 main');
  assert.deepEqual(items.map(i => [i.anchor, i.state]), [
    ['work', 'done'],
    ['review', 'doing'],
    ['merge', 'todo'],
  ]);

  const postTask = {
    id: 't1',
    status: 'in_progress',
    landed: true,
    plan: '[x] 实现; [x] 合进 main; [>] 装到本机',
  };
  const steps = taskSteps(postTask, { lang: 'zh' });
  assert.equal(steps.postGate, true);
  assert.equal(isPostGateTask(postTask), true);

  const depTask = { id: 't2', pm: 'pm-a', status: 'proposed', depends_on: ['t1'] };
  const deps = taskDependencies(depTask, [{ id: 't1', pm: 'pm-a', status: 'merged', title: 'Base' }]);
  assert.equal(deps.allMet, true);
  assert.equal(deps.ready, true);

  assert.equal(projectName({ display_name: 'My App', name: 'pm-x' }), 'My App');
  assert.equal(age(120_000, 'en'), '2m');
  assert.equal(age(120_000, 'zh'), '2 分钟');
  assert.equal(archivedDay('2026-11-29 10:00'), '11-29');
  assert.equal(lastEventAt([{ pm: 'pm-a', at_ms: 1700000000000 }], 'pm-a'), 1700000000000);
  assert.deepEqual(projectCounts({ name: 'pm-a' }, [{ pm: 'pm-a', status: 'in_progress' }]), {
    working: 1, waiting: 0, review: 0, proposed: 0, merged_today: 0,
  });

  const merged = mergeStates(
    { lang: 'en', pms: [{ name: 'pm-a' }], tasks: [], events: [] },
    { dev: { pms: [{ name: 'pm-b' }], tasks: [{ id: 'b1', pm: 'pm-b', status: 'in_progress' }], events: [] } },
  );
  assert.deepEqual(merged.pms.map(p => p.name), ['pm-a', 'dev/pm-b']);
  assert.equal(merged.tasks[0].id, 'dev/b1');

  assert.equal(tooltipMaxWidth({ viewWidth: 320 }), 288);
  const wrapped = wrapTooltipText('hello world '.repeat(40), 200);
  assert.equal(wrapped.truncated, true);
  const lay = tooltipLayout('short tip', { viewWidth: 400 });
  assert.ok(lay && lay.lines.length === 1);
  const clamped = clampTooltipRect({ x: 10, y: 10, w: 20, h: 20 }, { w: 100, h: 40 }, { x: 0, y: 0, w: 300, h: 200 });
  assert.equal(clamped.placement, 'below-left');
  assert.equal(windowControlButtons({ platform: 'windows', buttons: true, maximized: false }).length, 3);
  assert.equal(formatShortcut('cmd-shift-e', 'macos'), '⇧⌘E');
  assert.equal(formatShortcut('ctrl-shift-e', 'windows'), 'Ctrl+Shift+E');
});
