// Herdr's own agent notices ("<program> finished", "<program> needs you") go to
// the agent when clicked: action agent.focus {terminal}. In the pm layout only
// the PM's notices show: an agent the PM dispatched reports to the PM, and the
// PM's own turn ending is what brings the person in.

// True for an agent notice about an agent the PM or a worker dispatched: its terminal
// has a `task` or `helper.of` label, or an ancestor up its `parent` chain is a PM
// (`pm`, or legacy `pm.retired` from an older peer's rotation), task worker (`task`),
// or helper (`helper.of`). Both notice kinds ("finished" and "needs you") are hidden.
// Anything unclear shows the toast (fail open); a PM's own terminal, agents the person
// started, and every other notify() pass through.
export function isWorkerNotice(notice, terminals) {
  const action = notice?.action;
  const address = action?.args?.terminal;
  if (action?.name !== 'agent.focus' || typeof address !== 'string' || !address) return false;
  if (!Array.isArray(terminals)) return false;
  const byAddress = new Map();
  for (const t of terminals) {
    if (t?.address) byAddress.set(t.address, t);
  }
  const terminal = byAddress.get(address);
  if (!terminal) return false;
  if (terminal.labels?.pm || terminal.labels?.['pm.retired']) return false;
  if (terminal.labels?.task || terminal.labels?.['helper.of']) return true;
  const seen = new Set([address]);
  for (let up = terminal.parent; up && !seen.has(up); up = byAddress.get(up)?.parent) {
    seen.add(up);
    const anc = byAddress.get(up);
    if (!anc) return false;
    if (anc.labels?.pm || anc.labels?.['pm.retired'] || anc.labels?.task || anc.labels?.['helper.of']) return true;
  }
  return false;
}

// Hides only agents dispatched by the PM or a worker (`isWorkerNotice`).
export function isHiddenNotice(notice, terminals) {
  return isWorkerNotice(notice, terminals);
}

export { focusPlan } from './shared/domain/terminals.js';
