// Shared by the Node renderer regression and the headless Herdr check.
export function agentRefLoad(count = 512, scenario = '') {
  const pm = { name: 'pm-sample', helpers: [] };
  const tasks = [], terms = [], live = [], events = [];
  for (let i = 0; i < count; i++) {
    const id = 'task-' + i, addr = 't' + (1000 + i), helper = 't' + (3000 + i);
    tasks.push({ id, pm: pm.name, number: i + 1, pane: 'hc:' + addr, status: 'in_progress' });
    terms.push({ address: addr, labels: { task: id }, state: 'live' },
      { address: helper, labels: { helper: 'side-' + i }, state: 'live' });
    live.push({ address: addr, status: 'working' }, { address: helper, status: 'working' });
    pm.helpers.push({ terminal: helper, name: 'side-' + i, status: 'running' });
    events.push({ type: 'pm', seq: i + 1, at: new Date(Date.UTC(2026, 0, 1, 10, 0, i)).toISOString().slice(0, 19).replace('T', ' '),
      text: 'Report ' + i + ' hc:' + addr + ' [task](thread:' + id + ')' });
  }
  if (scenario === 'paragraphs') {
    events[events.length - 1].text += Array.from({ length: 64 }, (_, i) =>
      '\n\nAnalysis paragraph ' + i + ' for hc:t1001 with context and [task](thread:task-1).').join('');
  } else if (scenario === 'threads') {
    events.push(...tasks.map((task, i) => ({ type: 'thread', task: task.id, at: '2026-01-01 12:00:00',
      status: 'in_progress', title: 'Thread ' + i, text: 'Started' })));
  }
  return { pm, tasks, terms, live, events };
}
