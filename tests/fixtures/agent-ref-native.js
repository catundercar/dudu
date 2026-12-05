// Entry point for an isolated copy of pm-project. A null end tests the cold render.
// A numbered end replays preparation and asks the native renderer for that history page.
import Project from './project.js';
import { agentRefLoad } from './agent-ref-load.js';

export function createAgentRefProbe(end = null, scenario = '', innerPage = 0) {
  const { pm, tasks, terms, live, events } = agentRefLoad(512, scenario);
  const data = { pmName: pm.name, machine: '', stateFor: '', lang: 'en',
    state: { pms: [pm], tasks, lang: 'en' }, events, pastes: [], pending: [], finishedExtra: [],
    terms: () => terms, live: () => live };
  if (end !== null) {
    // check() renders once. Replay the actual timer callbacks during module load;
    // the page itself always goes through the host's normal render deadline.
    const view = Object.assign(Object.create(Project.prototype), data);
    const queue = [];
    const timerCx = { timer: { after: (_ms, fn) => queue.push(fn) }, notify() {} };
    const now = new Date(), pad = n => String(n).padStart(2, '0');
    const today = now.getFullYear() + '-' + pad(now.getMonth() + 1) + '-' + pad(now.getDate());
    view.resolveTimelineData(pm, today, false, timerCx);
    view.withRenderSnapshot(() => view.currentAgentRefIndex(timerCx));
    let slowest = 0;
    for (let i = 0; i < queue.length; i++) {
      const started = Date.now();
      queue[i](timerCx);
      slowest = Math.max(slowest, Date.now() - started);
    }
    if (!view._agentJob?.index || view._timelineCache.preparing) throw new Error('Preparation incomplete');
    view.showHistoryPage(end, timerCx);
    if (innerPage) {
      const kind = scenario === 'threads' ? 'threads' : 'pm';
      const item = view._timelineCache.items.filter(i => i.kind === kind).at(-1);
      const prefix = scenario === 'threads' ? 'thread-rows-' : 'paragraphs-';
      data.partPages = new Map([[prefix + item.key, innerPage]]);
    }
    Object.assign(data, { _agentJob: view._agentJob, _timelineCache: view._timelineCache, historyPageKey: view.historyPageKey });
    console.warn('Prepared in ' + queue.length + ' callbacks, max ' + slowest + ' ms');
  }
  return class AgentRefProbe extends Project {
    init(p, cx) {
      super.init(p, new Proxy(cx, {
        get(target, key) {
          if (key === 'spawn') return () => {};
          if (key === 'timer') return { after() {}, every() {} };
          return target[key];
        },
      }));
      Object.assign(this, data);
    }
    renderInlineAgentChip(...args) {
      this.chips++;
      return super.renderInlineAgentChip(...args);
    }
    renderMarkdownWithAgents(id, ...args) {
      const match = /-p(\d+)$/.exec(id);
      if (match) this.paragraphs.push(Number(match[1]));
      return super.renderMarkdownWithAgents(id, ...args);
    }
    threadLine(row, ...args) {
      this.threadRows.push(row.task);
      return super.threadLine(row, ...args);
    }
    render(cx) {
      this.chips = 0;
      this.paragraphs = [];
      this.threadRows = [];
      const start = Date.now();
      const pane = this.renderConversationPane(cx);
      const elapsed = Date.now() - start;
      const rows = this.lastBlocks.flatMap(b => b.parts || []).filter(p => p.kind === 'pm');
      if (end === null && scenario !== 'threads' && rows.at(-1)?.text !== events.at(-1).text) throw new Error('Missing latest message');
      if (end !== null && (this._timelineCache.preparing || this.chips !== rows.length + Math.max(0, this.paragraphs.length - 1))) throw new Error('Missing prepared chips');
      console.warn('Rendered ' + JSON.stringify({ elapsed, chips: this.chips, paragraphs: this.paragraphs, threads: this.threadRows, messages: rows.map(p => p.text.split(' ')[1]) }));
      return pane;
    }
  };
}

export default createAgentRefProbe();
