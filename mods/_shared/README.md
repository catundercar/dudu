# `mods/_shared/` — Mod-Side Shared GPUI Components & Host Runtime Helpers

This folder is a **source-only directory** (not registered as a Herdr mod and not copied by `install.py`).
Its modules are synced byte-for-byte (with a `// GENERATED from ...` SHA header) into individual `mods/pm-*` directories via:

```bash
python3 scripts/sync_shared.py --apply
python3 scripts/sync_shared.py --check
```

## Layout

- `gpui/steps.js` — Shared GPUI Steps & Waiting Card builders (`renderStepsCard`, `renderDepsCard`), synced into `mods/pm-dash/steps.js` and `mods/pm-project/steps.js`.
- `gpui/status_pill.js` — Shared GPUI status dot & status pill helpers consuming `shared/tokens/status.js` and `shared/tokens/surfaces.js`.
- `runtime/python.js` — Cross-platform Python 3.8+ discovery (`findPython`, `execPython`), synced into `mods/{pm-dash,pm-list,pm-nav,pm-project}/python.js`.
- `runtime/error_log.js` — Persistent rotating mod error log (`createErrorLogger`), synced into `mods/{pm-dash,pm-nav,pm-project}/error_log.js`.
- `runtime/remote.js` — Mod-side shell command templates & remote probe parsers (`LEDGER_HOME_SH`, `PM_SCRIPTS`, `remoteStateCommand`, `remotePmArgv`, `REMOTE_*_SH`, `parseRemoteProbe`, `parseRemoteDirs`), synced into `mods/*/shared/runtime/remote.js`.
