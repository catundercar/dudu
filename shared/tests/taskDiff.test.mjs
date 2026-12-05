import assert from 'node:assert/strict';
import test from 'node:test';
import {
  normalizeChangeSummary, normalizeChangeFiles, normalizeChangePatch,
} from '../normalize/taskDiff.js';

const base = { schema: 'task-diff/v1', snapshot: 'snapshot-a', project: 'project-a', task: 'task-a',
  state: 'ok', next_cursor: null };
const repo = { repo_id: 'r-a', alias: 'repo-a', ownership: 'shared', state: 'detected_only', files: 0,
  counts: { committed: 0, working: 0, untracked: 0 }, plus: null, minus: null };
const row = { path: 'file-a', path_key: 'p-a', scope: 'working', status: 'MM', attribution: 'observed',
  parts: [{ stage: 'staged', file_id: 'f-a', preview: 'text' }, { stage: 'unstaged', file_id: 'f-b', preview: 'text' }] };

test('summary preserves attribution, unknown statistics, and ordinary-directory evidence', () => {
  const touched = [{ path: 'notes-a', operation: 'write', availability: 'metadata_only', evidence: 'tool_success' }];
  for (const repos of [[repo], []]) {
    const page = normalizeChangeSummary({ ...base, view: 'summary', repos, touched, warnings: [], next_cursor: 'cursor-a' });
    assert.deepEqual(page.repos, repos);
    assert.deepEqual(page.touched, touched);
    assert.equal(page.next_cursor, 'cursor-a');
  }
});

test('files preserve both worktree stages and patch pages preserve partial lines and line endings', () => {
  const page = { ...base, view: 'files', repo_id: 'r-a', files: [row] };
  assert.deepEqual(normalizeChangeFiles(page).files[0].parts, row.parts);
  const lines = [{ kind: 'add', text: '', new_line: 1, old_line: null, eol: 'crlf' },
    { kind: 'add', text: 'part', new_line: 2, part_index: 0, continued: true }];
  const patch = { ...base, view: 'patch', repo_id: 'r-a', file_id: 'f-c', stage: 'untracked', lines, next_cursor: 'cursor-a' };
  assert.deepEqual(normalizeChangePatch(patch).lines, lines);
  assert.equal(normalizeChangePatch(patch).has_more, true);
  for (const selector of ['repo_id', 'snapshot', 'stage', 'file_id', 'task', 'project']) {
    assert.throws(() => normalizeChangePatch(patch, { [selector]: 'another' }), /invalid_diff_response/);
  }
  assert.throws(() => normalizeChangeSummary({ schema: base.schema, error: { code: 'stale_snapshot' } }), /stale_snapshot/);
  assert.throws(() => normalizeChangeFiles({ ...page, files: [{ ...row, parts: [] }] }), /invalid_diff_response/);
  assert.throws(() => normalizeChangePatch({ ...patch, schema: 'other' }), /invalid_diff_response/);
});

test('legacy summary, commit files and offset-based patches retain their original fields', () => {
  const file = { path: 'file-a', status: 'A', insertions: 3, deletions: 0 };
  const summary = { state: 'ok', branch: 'branch-a', commits: [{ hash: 'abc1234' }], files: [file], uncommitted: 1 };
  assert.deepEqual(normalizeChangeSummary(summary).commits, summary.commits);
  assert.equal(normalizeChangeSummary(summary).repos[0].counts.working, 1);
  assert.equal(normalizeChangeFiles(summary).files[0].parts[0].plus, 3);
  assert.equal(normalizeChangePatch({ state: 'ok', lines: [], next_offset: 4 }).next_offset, 4);
  assert.throws(() => normalizeChangeSummary(summary, { project: 'project-a' }), /invalid_diff_response/);
});

test('a terminal continuation fragment is visibly incomplete without offering another page', () => {
  const line = { kind: 'add', new_line: 1, text: 'piece', part_index: 1, continued: true };
  const patch = { ...base, view: 'patch', repo_id: 'r-a', file_id: 'f-a', stage: 'untracked', lines: [line] };
  const broken = normalizeChangePatch(patch);
  assert.equal(broken.has_more, false);
  assert.equal(broken.truncated_lines, true);
  assert.deepEqual(broken.lines, [line]);
  const more = normalizeChangePatch({ ...patch, next_cursor: 'c-a' });
  assert.equal(more.has_more, true);
  assert.ok(!more.truncated_lines);
  const complete = normalizeChangePatch({ ...patch, lines: [{ ...line, continued: false, eol: 'none' }] });
  assert.ok(!complete.has_more && !complete.truncated_lines);
});
