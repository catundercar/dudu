# `dudu/shared/` — Pure ESM Shared Domain & Token Derivation Layer (Layer 1)

This directory is the **single source of truth** for cross-client pure domain logic, external protocol normalization, and Design Token derivation rules shared by:

- `dudu/mods/*` (Herdr GPUI mods — synced byte-for-byte into `mods/<mod>/shared/` via `scripts/sync_shared.py`);
- `dudu-app` (Tauri + React Desktop / Mobile — vendored copy in Phase 2B with source SHA verification).

## Architectural Rules

1. **Pure ESM JS + JSDoc / `.d.ts` only — zero build chain**:
   - No `.ts` files, no `package.json`, no npm/esbuild/tsc toolchain in `dudu`.
   - Every module is standard ES2022+ JavaScript runnable directly by `node --test` and Herdr's JS runtime.
   - Hand-written TypeScript declarations live in [`types/index.d.ts`](./types/index.d.ts) for downstream TS consumers.
2. **Side-effect free & host-agnostic**:
   - No `herdr.*`, `node:fs`, `child_process`, Tauri `invoke`, DOM/React, GPUI `View`, or shell templates.
   - Mod-specific GPUI components and host runtime helpers belong in `mods/_shared/`.
3. **Derivation rules only — never hardcoded palettes**:
   - `tokens/surfaces.js` derives tonal micro-surfaces from any host theme (`theme`).
   - `tokens/status.js` defines `STATUS_META` semantic roles, alphas, indicators, and label keys.
   - `tokens/scales.js` exports pure numeric scales (`RADIUS`, `SPACE`, `FONT_SIZE`, `LINE_HEIGHT`, `MOTION`, `TOOLTIP_SCALE`).
   - Built-in theme palettes (`graphite` / `ink` / `moss` / `paper`) belong solely to `dudu-app`.
4. **Cross-platform path discipline (POSIX & Windows)**:
   - All path helpers in `domain/paths.js` and `domain/terminals.js` handle both `/` and `\` separators cleanly.

## Layout

```text
shared/
├── README.md
├── tokens/
│   ├── surfaces.js     # withAlpha, relativeLuminance, mixHex, isDarkTheme, solidText, tonalSurfaces
│   ├── status.js       # STATUS_META, STATUS_KEYS, getStatusMeta, resolveStatusColor
│   └── scales.js       # RADIUS, SPACE, FONT_SIZE, LINE_HEIGHT, MOTION, TOOLTIP_SCALE
├── normalize/
│   ├── hc.js           # parsePaneAddress, splitMachineAddress, termStatusWord, normalizeHcTerminal, normalizeHcList
│   └── state.js        # CONTRACT_VERSION, stateClockOffsetMs, normalizeWorktreesPath, normalizePmRecord, normalizeStatePayload, parseRemoteStatesEnvelope
├── domain/
│   ├── paths.js        # normalizeDirPath, folderName, isSubpath
│   ├── merge.js        # mergeStates, projectCounts, projectName, lastEventAt, age, archivedDay
│   ├── terminals.js    # liveTerminalsFor, terminalFor, terminalTargetFor, focusPlan, context*, AGENT_PROGRAM_NAMES, isQuickRef
│   ├── threads.js      # CLOSED_STATUSES, foldReviews, disconnected, isClosedTask, reviewWorking, waitingCount, lostSummary, taskNumber, formatTaskNumber, cleanTaskLog, taskDependencies
│   ├── steps.js        # STEP_LABEL_UNITS, PLAN_STRINGS, planWord, inferStepAnchor, parsePlanItems, taskSteps, isPostGateTask
│   └── ui.js           # TOOLTIP_*, tooltipMaxWidth, wrapTooltipText, clampTooltipRect, tooltipLayout, windowControlButtons, formatShortcut
├── types/
│   └── index.d.ts      # TypeScript declarations for downstream TS consumers
└── tests/
    └── *.test.mjs      # node --test unit + Layer 0 golden contract tests
```

## Sync & Verification Commands

```bash
# Sync shared/ and mods/_shared/ into mods/pm-* with generated SHA headers
python3 scripts/sync_shared.py --apply

# Verify zero byte-level drift (also wired into tests/run_checks.py)
python3 scripts/sync_shared.py --check

# Run shared/ unit and Layer 0 golden contract tests
node --test shared/tests/*.test.mjs
```
