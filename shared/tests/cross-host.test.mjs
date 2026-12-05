import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import test from 'node:test';
import * as mod from '../../mods/pm-project/model.js';
import { buildAdviseConfigArgv, readAdvisorMaxCalls } from '../domain/advisor.js';
import { SLASH_COMMANDS, detectSlashTrigger } from '../domain/slash.js';
import { extractMentionLinks } from '../domain/mentions.js';
import { formatQuotedMessage, decodeQuotedMessage, splitQuotedMessage, normalizeQuotes } from '../domain/quotes.js';
import { isArchivedTask, projectArchiveIndex, taskBucket } from '../domain/taskBuckets.js';

const limits = [10, 15, 20];
const trigger = { start: 1, end: 5, query: 'adv' };
const quote = { sourceEventKey: 'event1', fullText: 'line', author: 'user' };
const header = '> [↩ user](quote:event1)\n> line';
const legacyAppWire = `${header}\n\nremark\n\n---\n\noverall`;
const fixture = new URL('../../mods/pm-dash/skill/scripts/pmlib/contracts/fixtures/state.fixture.json', import.meta.url);

test('source and packaged Herdr share the Advisor, slash and mention table', () => {
  for (const build of [buildAdviseConfigArgv, mod.buildAdviseConfigArgv]) {
    for (const n of limits) {
      assert.deepEqual(build({ scope: 'global', profile: 'deep', maxCalls: n }),
        ['advise', 'config', '--profile', 'deep', '--max-calls', String(n), '--json']);
    }
    assert.deepEqual(build({ scope: 'project', projectSlug: 'B/p', machine: 'B', maxCalls: 35 }),
      ['advise', 'config', '--project', 'p', '--max-calls', '20', '--json']);
    assert.deepEqual(build({ scope: 'global', profile: 'deep', maxCalls: 35, previousMaxCalls: 35 }),
      ['advise', 'config', '--profile', 'deep', '--json']);
    assert.deepEqual(build({ scope: 'global', show: true, json: false }), ['advise', 'config', '--show']);
  }
  assert.equal(readAdvisorMaxCalls(35), 35);
  assert.equal(mod.normalizeAdvisorGlobal({ max_calls: 35 }).max_calls, 35);
  assert.deepEqual(mod.SLASH_COMMANDS, SLASH_COMMANDS);
  for (const detect of [detectSlashTrigger, mod.detectSlashCommandQuery]) {
    assert.deepEqual(detect(' /adv'), trigger);
    assert.deepEqual(detect('\t/adv'), trigger);
    assert.equal(detect(' /Users/project', 5), null);
    assert.equal(detect('\n/adv'), null);
  }
  const mention = '[@S](session:t1)';
  assert.deepEqual(extractMentionLinks(mention), [
    { start: 0, end: mention.length, raw: mention, label: '@S', scheme: 'session', rawTarget: 't1' },
  ]);
  assert.deepEqual(mod.parseMentionSpans(mention), [
    { start: 0, end: mention.length, raw: mention, label: 'S', kind: 'session', target: 't1' },
  ]);
});

test('annotated quote wire is readable in either direction, including historical messages', () => {
  for (const decode of [splitQuotedMessage, mod.splitQuotedMessage]) {
    for (const wire of [legacyAppWire, legacyAppWire.replace('event1)', 'event1#reply=1)')]) {
      const { quotes, text } = decode(wire.replaceAll('\n', '\r\n'));
      assert.deepEqual([quotes[0].reply, text], ['remark', 'overall']);
    }
    const lastHeader = header.replace('event1', 'event2');
    const oldMulti = decode(`${header}\n\nfirst\n\n${lastHeader}\n\nlast`);
    assert.deepEqual(oldMulti.quotes.map(q => q.reply), ['first', 'last']);
    assert.equal(oldMulti.text, '');
    const oldPlain = decode(`${header}\n\nordinary message`);
    assert.deepEqual([oldPlain.quotes[0].reply, oldPlain.text], [undefined, 'ordinary message']);
    for (const prose of ['甲\n---\n乙', '甲\n\n---\n乙', '甲\n---\n\n乙', '甲\n\n --- \n\n乙']) {
      const unmarked = decode(`${header}\n\n${prose}`);
      assert.deepEqual([unmarked.quotes[0].reply, unmarked.text], [undefined, prose]);
    }
    for (const encode of [formatQuotedMessage, mod.formatQuotedMessage]) {
      for (const reply of ['', 'remark', 'one\n---\ntwo', header, '🙂\n\nother']) {
        for (const body of ['', 'overall', 'one\n---\ntwo', header]) {
          const parsed = decode(encode([{ ...quote, reply }], body));
          assert.deepEqual([parsed.quotes[0].reply || '', parsed.text], [reply, body]);
        }
      }
    }
  }
  const answer = decodeQuotedMessage(formatQuotedMessage([{ ...quote, reply: 'remark' }], 'overall', { to: 'A' }));
  assert.deepEqual([answer.answerPrefix, answer.quotes[0].reply, answer.overallText], ['【A】', 'remark', 'overall']);
  assert.equal(normalizeQuotes([quote, { targetKey: 'event1', text: 'line' }]).length, 1);
});

test('archived wins over finished in the activity window, preview and partial index', () => {
  const state = JSON.parse(readFileSync(fixture));
  const pm = state.pms.find(row => row.name === 'pm-alpha');
  const recent = state.tasks.find(t => t.id === 'alpha-0');
  assert.ok(isArchivedTask(recent));
  for (const tasks of [state.tasks, state.tasks.filter(t => t.id !== recent.id)]) {
    const index = projectArchiveIndex(pm, tasks);
    assert.equal(taskBucket(recent, index), 'archived');
    const tree = mod.taskTree(pm, tasks, state.events);
    assert.equal(tree.archived.filter(r => r.task === recent.id).length, 1);
    assert.ok(!tree.finished.some(r => r.task === recent.id));
  }
  assert.equal(taskBucket({ id: recent.id, status: 'done' }, new Set([recent.id])), 'archived');
  for (const [status, expected] of [['done', 'finished'], ['abandoned', 'abandoned'], ['review', 'open']]) {
    assert.equal(taskBucket({ status }), expected);
  }
  const archived_tasks = Array.from({ length: 50 }, (_, i) => ({ ...recent, id: 'older-' + i }));
  const partial = { ...pm, archived_tasks, archived_count: 52 };
  const event = { type: 'thread', task: 'unknown-off-board', status: 'done' };
  const tree = mod.taskTree(partial, [recent], [event]);
  assert.equal(tree.archived.length, 50);
  assert.ok(tree.archivedIds.has(recent.id));
  assert.deepEqual(tree.finished, []);
});

// Run against the actual independent client checkout when supplied. Its installed esbuild
// resolves TS and extensionless imports in memory; no dependency is needed in standalone D.
test('live App and Herdr production functions exchange annotated messages and agree on Advisor/slash', {
  skip: !process.env.DUDU_APP_ROOT && 'set DUDU_APP_ROOT to an App checkout with its dependencies installed',
}, async t => {
  const root = resolve(process.env.DUDU_APP_ROOT);
  const { build } = createRequire(resolve(root, 'package.json'))('esbuild');
  const bundle = await build({
    stdin: {
      resolveDir: root,
      contents: `
        export { buildAdviseConfigArgv } from './src/domain/advisor';
        export { detectSlashTrigger } from './src/domain/slashCommands';
        export { normalizeQuote, extractMentionLinksFromText } from './src/domain/composer';
        export { buildTaskTree } from './src/domain';
        export { buildMultiQuoteOutgoingMessage, parseAnnotatedQuoteMessage } from './src/components/conversation/quoteStack';
      `,
    },
    platform: 'node', format: 'esm', bundle: true, write: false,
  });
  const app = await import('data:text/javascript;base64,' + Buffer.from(bundle.outputFiles[0].contents).toString('base64'));
  for (const maxCalls of limits) {
    const opts = { scope: 'global', profile: 'deep', maxCalls };
    assert.deepEqual(app.buildAdviseConfigArgv(opts), mod.buildAdviseConfigArgv(opts));
  }
  assert.deepEqual(app.detectSlashTrigger(' /adv'), mod.detectSlashCommandQuery(' /adv'));
  const appQuote = app.normalizeQuote(quote);
  const fromApp = app.buildMultiQuoteOutgoingMessage('overall', [{ quote: appQuote, reply: 'remark' }]);
  const herdrRead = mod.splitQuotedMessage(fromApp);
  assert.deepEqual([herdrRead.quotes[0].reply, herdrRead.text], ['remark', 'overall']);
  const second = { sourceEventKey: 'event2', fullText: 'second', author: 'user' };
  for (const replies of [['remark'], ['remark', ''], ['', 'remark'], ['first', 'last']]) {
    const entries = replies.map((reply, i) => ({ ...[quote, second][i], reply }));
    const fromMod = mod.formatQuotedMessage(entries, 'overall');
    if (!replies.at(-1)) assert.match(fromMod, /quote:event2#reply=1&lines=0\)/);
    const appRead = app.parseAnnotatedQuoteMessage(fromMod);
    assert.deepEqual(appRead.segments.map(s => s.reply), replies);
    assert.equal(appRead.overallText, 'overall');
    const modRead = mod.splitQuotedMessage(fromMod);
    assert.deepEqual(modRead.quotes.map(q => q.reply || ''), replies);
    assert.equal(modRead.text, 'overall');
  }

  // Run the same assertions on the real client even before it vendors the new modules.
  // A missing adoption is reported as TODO. Once vendored, these become hard assertions.
  const { files } = JSON.parse(readFileSync(resolve(root, 'src/shared/manifest.json')));
  await t.test('App pending chips retain session:t1', { todo: !files['domain/mentions.js'] }, () => {
    const { mentions } = app.extractMentionLinksFromText('[@S](session:t1)');
    assert.deepEqual(mentions.map(m => [m.kind, m.target]), [['session', 't1']]);
  });
  await t.test('App Finished excludes archived alpha-0', { todo: !files['domain/taskBuckets.js'] }, () => {
    const { tasks, pms } = JSON.parse(readFileSync(fixture));
    const tree = app.buildTaskTree(tasks, [], pms.find(row => row.name === 'pm-alpha'));
    assert.ok(!tree.finished.some(row => row.id === 'alpha-0'));
  });
});
