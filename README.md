# dudu

**English** | [简体中文](README.zh-CN.md)

[![Release](https://img.shields.io/badge/release-v0.4.2-blue)](https://github.com/catundercar/dudu/releases/latest) [![License: MIT](https://img.shields.io/badge/license-MIT-green)](LICENSE) [![Website](https://img.shields.io/badge/website-catundercar.github.io%2Fdudu-black)](https://catundercar.github.io/dudu/)

**One persistent orchestrator agent per project that runs all your coding agents.**

You talk only to your project's orchestrator. It breaks down your goal, dispatches multiple coding agents in parallel isolated git worktrees, sends finished branches to a different model for independent code review, runs full merge gates, and interrupts you with a question card only when a decision is needed.

Built on the [Herdr](https://herdr.dev) desktop app and **agent-neutral by design** — Claude Code, Codex, `agy`, `pi`, Gemini CLI, `opencode`, or any custom CLI coding agent can act as either the orchestrator or a worker.

```mermaid
flowchart LR
    You["You"] <-->|"Project conversation"| Mgr["Orchestrator Agent<br/>(Persistent ledger & memory in ~/.dudu)"]
    Mgr -->|"Parallel dispatch"| Work["Coding Agents<br/>(Isolated git worktrees & branches)"]
    Work -->|"Commit & report"| Rev["Independent Reviewer<br/>(Different model, read-only)"]
    Rev -->|"Approved diff"| Gate["Merge Gate<br/>(Tests + UI render checks → main)"]
    Sup["Supervisor Kernel<br/>(Event delivery + W1–W7 auto-recovery)"] -.->|"Watches & heals"| Work
    Sup -.->|"Delivers events"| Mgr
    Mgr -.->|"Question Card (decisions only)"| You
```

![dudu board: a task is dispatched, comes back for review, another one gets blocked](demo.gif)

*The recording uses invented demo data.*

---

## Core: What the Orchestrator Does

1. **Persistent Orchestrator & Cross-Session Project Memory**
   Your project conversation, task ledger, and two-layer memory (personal + project, with optional background memory consolidation) live as plain files in `~/.dudu` (override with `PM_HOME`). Because state is decoupled from any single model session, an orchestrator can compact context, switch models, or restart in its fixed terminal seat and continue without losing history or decisions.

2. **Parallel Isolated Worktree Development**
   Each task gets its own git branch, isolated worktree, and dedicated sub-agent terminal. Multiple coding agents can build features, fix bugs, and run investigations in parallel without stepping on each other's working trees, using configurable model and effort tiers (`light`, `standard`, `hard`, `deep`, or custom profiles).

3. **Cross-Model Independent Code Review & Gated Merges**
   When a worker finishes, dudu automatically launches a read-only reviewer on a **different model or agent** to audit the branch before anything lands. Failed reviews can escalate to a stronger tier; merges are serialized per project and only land on `main` after review approval and the project's test and UI render checks pass. On dudu's own repository, the orchestrator opened 34 tasks between December 6 and 14, 2026 that have since been merged: every one was reviewed in a separate read-only session before the merge, 31 of them by a different model than the one that wrote the code, and the reviewer sent 10 (29%) back at least once.

4. **Quiet by Default — Question Cards Only When You Need to Decide**
   Event-driven delivery (`hc events` + native OS file notifications via kqueue, inotify, or Windows directory notifications) advances tasks in the background with no polling loops and no worker toast spam. When a product or architecture call is genuinely needed, the orchestrator posts an interactive **Question Card** (recommended options plus free-text reply) right inside the project conversation.

5. **Supervisor Kernel & Self-Healing Recovery Ladder (`W1–W7`)**
   A built-in supervisor observes live turn states, terminal output, and causal delivery receipts across runtimes, recovering from common agent failures automatically so you don't have to babysit terminals:
   - **`W1` / `W2` — Upstream stalls & errored turns:** staged interrupt, retry with backoff, and optional fallback profile switch.
   - **`W3` — Interactive prompts:** auto-handles known safe dialogs (such as folder trust / update prompts) or escalates real confirmations to you.
   - **`W4` — Hung foreground commands:** progressively signals the stuck command (`SIGINT` → `SIGTERM` → `SIGKILL`) so the turn can keep going.
   - **`W5` / `W6` — Frozen processes & missed submissions:** classifies the screen, nudges or idempotently re-submits unstarted prompts, or restarts the orchestrator seat from the ledger.
   - **`W7` — Stale supervisor:** detects expired heartbeats and revives supervision automatically.

---

## Workspace & Platform

Everything around the orchestrator loop is built to keep multi-agent work legible without getting in your way:

- **Equal Multi-Folder Projects (`0..N` repos):** Attach zero, one, or multiple equal folders or repositories to a single project — no primary/secondary hierarchy — and pull threads, Library docs, or repo files into context with inline `@` mentions.
- **No Workspace (Quick Agents):** Spin up an ad-hoc coding agent straight from the sidebar without creating a project or attaching a repository; each quick session runs in its own isolated empty sandbox.
- **Board Token Analytics:** Incremental byte-offset rollups across local Claude Code, Codex, `agy`, and `pi` transcripts, showing tokens, estimated API-equivalent cost, prompt-cache savings, and breakdowns by model, agent, or thread without slowing down the board.
- **Multi-Quote Remarks & Image Lightbox:** Highlight multiple passages across conversation turns into a Claude-style **"With reply"** chip stack and send one focused response; click any inline or document image for full-window zoom and pan inspection.
- **Cross-Machine Projects & Experimental Remote Workers:** Create, open, and drive projects hosted on another connected Herdr machine right from your desktop (including transparent file and screenshot attachments). Dispatching workers onto a different machine from their orchestrator or onto self-hosted worker nodes is also available behind `"experimental": {"remote_workers": true}`.
- **Global Search (`⌘K` / `Ctrl+K`):** One unified search bar across project conversations, threads, Library documents, and Memories.
- **Cross-Platform:** Supports macOS, Linux, and Windows with a pure Python 3.9+ standard-library installer (no Bash required on Windows).

---

## Requirements

- **Any coding agent CLI**, installed and authenticated, for both the orchestrator and workers. Claude Code, Codex, `agy`, and `pi` are supported out of the box; Gemini CLI, `opencode`, and any custom CLI can be configured in `config.json` (see [Configuration](docs/guide.md#configuration)).
- **The [Herdr](https://herdr.dev) desktop app**, with `herdr-app` and `herdr-core` (`hc`) available on your `PATH`.
- **Python 3.9+** (standard library only; tested on Python 3.12 and 3.14).
- **Git** for repository branches and isolated worker worktrees.

---

## Install

Clone or download this repository, then run from its root:

```bash
./install.sh                # macOS / Linux (or Git Bash)
python -X utf8 install.py   # Windows (cmd / PowerShell) or any platform without Bash
```

The installer copies the bundled skill into each detected coding agent, configures hooks where supported, installs the desktop mods, and creates the `dudu` layout (backing up any local edits first). Restart running agent sessions afterwards.

- Preview without writing files: `./install.sh --dry-run` (or `python -X utf8 install.py --dry-run`)
- Uninstall while keeping your ledger: `./install.sh --uninstall`
- You can also add the layout from [herdr.dev](https://herdr.dev/layouts) and click **Set up** on the board.

By default, the ledger (tasks, conversations, memories, and `config.json`) lives in `~/.dudu` (override with `PM_HOME`). Earlier installs using `~/.claude/pm` keep working and can migrate safely with `pm.py home --migrate` — see [Ledger home and migration](docs/guide.md#ledger-home-and-migration).

---

## Get Started

1. Switch to the `dudu` layout:

   ```bash
   herdr-app do layout.switch '{"name":"dudu"}'
   ```

2. Open **Projects** in the sidebar to create a project (local or remote, with `0..N` folders) and start its orchestrator — or open any coding agent session in your project folder inside Herdr and ask it to manage the project (or run `pm.py start --repo /path/to/project --kind <agent>`).
3. Give the orchestrator a concrete goal, for example: *"Add a search filter, have another model review the diff, run the relevant tests, and merge when green."*
4. Track parallel work from the **Projects** board or project conversation, and answer **Question Cards** only when the orchestrator asks for your decision.

---

## Documentation

- [Full Guide](docs/guide.md): [Install options](docs/guide.md#install) · [Add from herdr.dev](docs/guide.md#add-it-from-herdrdev) · [Get started](docs/guide.md#get-started) · [Configuration](docs/guide.md#configuration) · [Alerts](docs/guide.md#alerts) · [Event-driven notifications](docs/guide.md#pm-notifications) · [Uninstall](docs/guide.md#uninstall) · [Manual layout fallback](docs/guide.md#manual-desktop-layout-fallback) · [Repository structure](docs/guide.md#repository-structure)
- [Architecture & Research Notes](docs/README.md)
- [Changelog](CHANGELOG.md) · [Contributing](CONTRIBUTING.md)

---

## Roadmap

Open items still on the roadmap:

- **First-class setup & transcript adapters for more coding agents.** Claude Code, Codex, `agy`, and `pi` are supported today; Gemini CLI, `opencode`, and custom CLIs already run via `--kind` / `config.json`, while automated skill/hook installation and native transcript parsers for additional runtimes remain to be expanded.
- **Graduating cross-machine & self-hosted workers.** Cross-machine projects work out of the box; dispatching workers onto a different machine from their orchestrator (`experimental.remote_workers`) is currently experimental and off by default.
- **Upstream: per-terminal or per-sub-agent alert sound control.** The `dudu` layout suppresses dispatched worker toasts, while completion sounds still depend on upstream Herdr adding per-terminal or sub-agent controls beyond the global `sounds.enabled` toggle.
- **One-click uninstall from the board.** Setup and updates run directly from the board; removal currently still uses `./install.sh --uninstall` / `python -X utf8 install.py --uninstall`.

Requests and bug reports are welcome in the issues.

---

## License

[MIT](LICENSE)
