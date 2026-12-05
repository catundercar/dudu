// GENERATED from mods/_shared/runtime/remote.js@09e91a67bf54 — DO NOT EDIT DIRECTLY
// Mod-side shell command templates and remote probe output parsers.
// Host-specific runtime utilities (intentionally kept in mods/_shared/runtime/, not dudu/shared/).

// The ledger home pm.py uses: PM_HOME, else ~/.claude/pm where an earlier install
// keeps it (not when ~/.claude/pm symlinks to ~/.dudu), else ~/.dudu. `pm.py state`
// reports it as `home`; this shell line answers the same question before the first
// state arrives.
export const LEDGER_HOME_SH = 'if [ -n "$PM_HOME" ]; then printf %s "$PM_HOME"; ' +
  'elif [ -d "$HOME/.claude/pm" ] && ! [ "$HOME/.claude/pm" -ef "$HOME/.dudu" ]; then printf %s "$HOME/.claude/pm"; else printf %s "$HOME/.dudu"; fi';

// Where another machine may keep pm.py: the desktop bundle, then each agent's skill folder.
export const PM_SCRIPTS = [
  '.config/herdr-app/mods/pm-dash/skill/scripts/pm.py',
  '.claude/skills/pm/scripts/pm.py',
  '.codex/skills/pm/scripts/pm.py',
  '.pi/agent/skills/pm/scripts/pm.py',
];

// One shell line for `hc exec --on <machine>`: run `state` with the first script that exists.
export function remoteStateCommand(scripts = PM_SCRIPTS) {
  return `for f in ${scripts.map(path => `"$HOME/${path}"`).join(' ')}; do ` +
    'if [ -f "$f" ]; then exec python3 "$f" state; fi; done; echo "pm.py not found" >&2; exit 127';
}

export function remotePmArgv(args, scripts = PM_SCRIPTS) {
  return ['sh', ['-c', `for f in ${scripts.map(path => `"$HOME/${path}"`).join(' ')}; do ` +
    'if [ -f "$f" ]; then exec env -u HC_TERMINAL_ID -u HERDR_PANE_ID python3 "$f" "$@"; fi; done; ' +
    'echo "pm.py not found" >&2; exit 127', 'sh', ...args]];
}

export const REMOTE_PROBE_SH = [
  'printf "HOME\\t%s\\n" "$HOME"',
  'pm_found=""',
  `for rel in ${PM_SCRIPTS.join(' ')}; do if [ -f "$HOME/$rel" ]; then pm_found="$HOME/$rel"; break; fi; done`,
  'printf "PM\\t%s\\n" "$pm_found"',
  'if [ -n "$PM_HOME" ]; then ledger="$PM_HOME"; elif [ -d "$HOME/.claude/pm" ] && ! [ "$HOME/.claude/pm" -ef "$HOME/.dudu" ]; then ledger="$HOME/.claude/pm"; else ledger="$HOME/.dudu"; fi',
  'printf "LEDGER\\t%s\\n" "$ledger"',
  'for raw in "$@"; do',
  '  p="$raw"; case "$p" in "~") p="$HOME";; "~/"*) p="$HOME/${p#??}";; esac',
  '  if [ -d "$p" ]; then',
  '    resolved=$(cd "$p" 2>/dev/null && pwd -P) || resolved="$p"',
  '    is_git=0; branch=""',
  '    if command -v git >/dev/null 2>&1 && git -C "$resolved" rev-parse --is-inside-work-tree >/dev/null 2>&1; then',
  '      is_git=1; branch=$(git -C "$resolved" symbolic-ref --short HEAD 2>/dev/null || git -C "$resolved" rev-parse --short HEAD 2>/dev/null || true)',
  '    fi',
  '    printf "DIR\\t1\\t%s\\t%s\\t%s\\t%s\\n" "$raw" "$resolved" "$is_git" "$branch"',
  '  else',
  '    printf "DIR\\t0\\t%s\\t%s\\t0\\t\\n" "$raw" "$p"',
  '  fi',
  'done',
].join('\n');

export const REMOTE_LIST_DIRS_SH = [
  'target="${1:-$HOME}"',
  'case "$target" in "") target="$HOME";; "~") target="$HOME";; "~/"*) target="$HOME/${target#??}";; esac',
  'if [ ! -d "$target" ]; then parent=$(dirname "$target"); if [ -d "$parent" ]; then target="$parent"; else target="$HOME"; fi; fi',
  'cur=$(cd "$target" 2>/dev/null && pwd -P) || cur="$target"',
  'printf "BASE\\t%s\\t%s\\n" "$cur" "$HOME"',
  'for d in "$cur"/*/; do',
  '  [ -d "$d" ] || continue',
  '  base=$(basename "$d")',
  '  case "$base" in .*|node_modules|target|__pycache__) continue;; esac',
  '  full="${cur%/}/$base"',
  '  is_git=0; branch=""',
  '  if command -v git >/dev/null 2>&1 && git -C "$full" rev-parse --is-inside-work-tree >/dev/null 2>&1; then',
  '    is_git=1; branch=$(git -C "$full" symbolic-ref --short HEAD 2>/dev/null || git -C "$full" rev-parse --short HEAD 2>/dev/null || true)',
  '  fi',
  '  printf "ENTRY\\t%s\\t%s\\t%s\\t%s\\n" "$base" "$full" "$is_git" "$branch"',
  'done',
].join('\n');

export const REMOTE_MKDIR_SH = [
  'p="$1"',
  'case "$p" in "~") p="$HOME";; "~/"*) p="$HOME/${p#??}";; esac',
  'mkdir -p "$p" && resolved=$(cd "$p" && pwd -P) && printf "%s\\n" "$resolved"',
].join('\n');

export function parseRemoteProbe(stdout) {
  const out = { home: '', pmScript: '', ledgerHome: '', dirs: [] };
  for (const line of String(stdout || '').split('\n')) {
    if (!line) continue;
    const parts = line.split('\t');
    if (parts[0] === 'HOME') out.home = parts[1] || '';
    else if (parts[0] === 'PM') out.pmScript = parts[1] || '';
    else if (parts[0] === 'LEDGER') out.ledgerHome = parts[1] || '';
    else if (parts[0] === 'DIR') {
      out.dirs.push({
        exists: parts[1] === '1',
        raw: parts[2] || '',
        path: parts[3] || parts[2] || '',
        git: parts[4] === '1',
        branch: parts[5] || '',
      });
    }
  }
  return out;
}

export function parseRemoteDirs(stdout) {
  const out = { base: '', home: '', entries: [] };
  for (const line of String(stdout || '').split('\n')) {
    if (!line) continue;
    const parts = line.split('\t');
    if (parts[0] === 'BASE') {
      out.base = parts[1] || '';
      out.home = parts[2] || '';
    } else if (parts[0] === 'ENTRY') {
      out.entries.push({
        name: parts[1] || '',
        path: parts[2] || '',
        git: parts[3] === '1',
        branch: parts[4] || '',
      });
    }
  }
  out.entries.sort((a, b) => Number(b.git) - Number(a.git) || a.name.localeCompare(b.name));
  return out;
}
