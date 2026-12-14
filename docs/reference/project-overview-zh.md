# dudu

[English](README.md) | **简体中文**

[![Release](https://img.shields.io/badge/release-v0.4.2-blue)](https://github.com/catundercar/dudu/releases/latest) [![License: MIT](https://img.shields.io/badge/license-MIT-green)](LICENSE) [![Website](https://img.shields.io/badge/website-catundercar.github.io%2Fdudu-black)](https://catundercar.github.io/dudu/)

**每个项目一位常驻的协调者（Orchestrator），替你编排所有编程智能体。**

你只需要和每个项目的协调者（Orchestrator）对话。它替你拆解目标、在彼此隔离的 git worktree 中并行派发多个编程智能体、换用不同模型进行独立代码审查、运行全量门禁后再合并主线——并且只在真正需要你拍板时，用问题卡打断你。

基于 [Herdr](https://herdr.dev) 桌面端构建，**对编程智能体保持中立**——Claude Code、Codex、`agy`、`pi`、Gemini CLI、`opencode` 或任意自定义 CLI 编程代理，都可以担任协调者（Orchestrator）或执行开发者（Worker）。

```mermaid
flowchart LR
    You["你"] <-->|"项目对话"| Mgr["协调者<br/>(本地 ~/.dudu 持久台账与记忆)"]
    Mgr -->|"并行派活"| Work["多个编程智能体<br/>(独立 git worktree 与分支)"]
    Work -->|"提交与汇报"| Rev["跨模型独立审查<br/>(换用不同模型，只读审计)"]
    Rev -->|"审查通过"| Gate["门禁合并<br/>(单测 + UI 渲染门禁 → main)"]
    Sup["监督内核<br/>(事件驱动投递 + W1–W7 自愈恢复)"] -.->|"观察与自愈"| Work
    Sup -.->|"推送事件"| Mgr
    Mgr -.->|"问题卡（仅需你拍板时）"| You
```

![dudu 看板：任务派发、返回审查、阻塞等待拍板](demo.gif)

*录屏使用的是虚构演示数据。*

---

## 核心能力：协调者（Orchestrator）为你做什么

1. **持久协调者与跨会话项目记忆**
   项目对话、任务台账与双层记忆（个人记忆 + 项目记忆，支持可选的后台记忆整理）全部以纯文件形式落盘在本地 `~/.dudu`（可通过 `PM_HOME` 覆盖）。由于项目状态与单次模型会话解耦，协调者可以随时压缩上下文、切换模型或在固定终端座位里重启，无感接手且不丢历史决策。

2. **并行隔离的 Worktree 开发**
   每个任务都会获得独立的 git 分支、隔离的 worktree 和专属子代理终端。多个编程智能体可以同时实现功能、修 bug、做调研而互不踩踏工作区，并支持按任务复杂度配置多档模型与推理力度（`light`、`standard`、`hard`、`deep` 或自定义配置档）。

3. **跨模型独立代码审查与门禁合并**
   开发分支完成后，dudu 会自动派出**不同模型或不同智能体**以只读模式做独立代码审查；审查未通过时可自动升档重试。每个项目的合并操作串行执行，只有在审查通过且项目测试与 UI 渲染门禁全部绿灯后，代码才会合入 `main`。在 dudu 自己的仓库里，协调者在 2026 年 12 月 6 日到 14 日开出、现已合并的任务有 34 个：合并前全部经过独立的只读审查，其中 31 个由不同于作者的模型审查；10 个（29%）被审查打回过至少一次。

4. **默认不打扰——只在需要你拍板时弹出问题卡**
   全链路事件驱动（`hc events` + 系统原生文件通知 kqueue / inotify / Windows 目录通知），后台自动推进汇报与流转，没有轮询空转，也没有子代理弹窗轰炸。遇到产品或架构取舍时，协调者会在项目对话里发出交互式**问题卡**（给出推荐选项，也支持直接输入你的想法），其余细节无需你盯着终端。

5. **监督内核与自动恢复阶梯（`W1–W7`）**
   内置监督内核跨运行时持续观察轮次状态、终端输出与因果投递回执，对常见智能体异常按阶梯自动恢复，告别守着终端排查卡死：
   - **`W1` / `W2` — 上游挂起与异常死轮：** 分级打断、退避续跑，以及可选的备用模型档位切换。
   - **`W3` — 交互式确认框：** 自动处理已知安全提示（如目录信任、更新弹窗），真正的权限或决策确认升级交给你。
   - **`W4` — 前台命令挂住：** 仅对卡住的前台命令按 `SIGINT` → `SIGTERM` → `SIGKILL` 逐级发信号，不丢当前推理轮次。
   - **`W5` / `W6` — 进程假死与发送未接住：** 识别屏幕状态、补敲回车或幂等重发未开轮的消息，必要时在原座位重启并从台账接手。
   - **`W7` — 监督器心跳过期：** 自动检测并拉起监督器。

---

## 工作区与平台能力

围绕协调者的编排闭环，dudu 提供一套安静克制的桌面工作区体验：

- **平权多文件夹项目（`0..N` 个仓库）：** 一个项目可关联 0 个、1 个或多个完全平等的文件夹/代码仓库（没有主副仓层级），输入框内通过 `@` 统一引用线程、Library 文档或仓库文件。
- **无工作区直开智能体（No Workspace）：** 无需建项目或绑定仓库，直接从侧栏启动临时编程智能体；每次会话运行在各自独立的空沙箱中。
- **看板 Token 增量统计分析：** 对本地 Claude Code、Codex、`agy` 与 `pi` 转写日志做字节偏移增量聚合，实时展示 Token 用量、估算 API 等效费用、提示词缓存节省，以及按模型、智能体与线程维度的拆解，不拖慢看板刷新。
- **多段引用批注与高清图片灯箱：** 划选多段对话内容收进类 Claude 的 **「With reply」** 待发引用标签，一次聚焦回复；点击对话或文档中的任意图片即可打开全窗口高清缩放灯箱。
- **跨机项目与实验性远端 Worker：** 直接在本机桌面创建、打开并驱动另一台已连接 Herdr 机器上的项目（支持跨机透传文件与截图附件）；将 Worker 跨机派发到与协调者不同的机器或自托管节点也已支持，可通过 `"experimental": {"remote_workers": true}` 开启。
- **全局搜索（`⌘K` / `Ctrl+K`）：** 单一快捷键统一检索项目对话、任务线程、Library 文档与记忆。
- **全平台支持：** 支持 macOS、Linux 与 Windows，安装器仅依赖 Python 3.9+ 标准库（Windows 无需 Bash）。

---

## 环境要求

- **任意编程智能体 CLI**（已安装并完成登录认证），用于担任协调者与开发执行者。内置支持 Claude Code、Codex、`agy` 与 `pi`；Gemini CLI、`opencode` 及自定义 CLI 可在 `config.json` 中配置（见 [配置说明](docs/guide.md#configuration)）。
- **[Herdr](https://herdr.dev) 桌面端**，且 `herdr-app` 与 `herdr-core`（`hc`）已加入 `PATH`。
- **Python 3.9+**（仅用标准库；已在 Python 3.12 与 3.14 测试）。
- **Git**，用于仓库分支与隔离的 worker worktree。

---

## 安装

克隆或下载本仓库后，在仓库根目录执行：

```bash
./install.sh                # macOS / Linux（或 Git Bash）
python -X utf8 install.py   # Windows（cmd / PowerShell）或任意无 Bash 环境
```

安装脚本会自动把内置技能安装到已检测到的编程智能体目录、配置对应钩子、安装桌面端扩展模块，并生成 `dudu` 布局（覆盖前会自动备份你的本地修改）。安装后请重启正在运行的智能体会话。

- 仅预览不写入文件：`./install.sh --dry-run`（或 `python -X utf8 install.py --dry-run`）
- 卸载并保留本地台账：`./install.sh --uninstall`
- 也可以直接从 [herdr.dev](https://herdr.dev/layouts) 添加布局，在看板中点击 **Set up** 一键完成配置。

任务台账、项目对话、记忆与 `config.json` 默认存放在 `~/.dudu`（可通过 `PM_HOME` 指定）。早期使用 `~/.claude/pm` 的安装仍可正常工作，也可随时执行 `pm.py home --migrate` 无损迁移——详见 [台账目录与迁移](docs/guide.md#ledger-home-and-migration)。

---

## 快速上手

1. 切换到 `dudu` 布局：

   ```bash
   herdr-app do layout.switch '{"name":"dudu"}'
   ```

2. 点击侧栏的 **Projects** 新建项目（支持本机或远端机器、关联 `0..N` 个文件夹）并启动协调者；或者在 Herdr 的项目目录中直接打开任意编程智能体让它接管本项目（也可运行 `pm.py start --repo /path/to/project --kind <agent>`）。
3. 给协调者一个具体目标，例如：“加一个搜索过滤器，安排另一个模型审查 diff，跑通相关测试后合入主线。”
4. 在 **Projects** 看板或项目对话中查看并行进展，只在弹出**问题卡**时拍板决策即可。

---

## 更多文档

- [完整使用指南（英文）](docs/guide.md)：[安装选项](docs/guide.md#install) · [从 herdr.dev 添加](docs/guide.md#add-it-from-herdrdev) · [上手命令](docs/guide.md#get-started) · [配置项](docs/guide.md#configuration) · [通知与静默](docs/guide.md#alerts) · [事件驱动投递](docs/guide.md#pm-notifications) · [卸载](docs/guide.md#uninstall) · [手动布局配置](docs/guide.md#manual-desktop-layout-fallback) · [仓库结构](docs/guide.md#repository-structure)
- [架构设计与调研文档索引](docs/README.md)
- [更新日志](CHANGELOG.md) · [参与贡献](CONTRIBUTING.md)

---

## Roadmap

当前仍在规划中的未完成事项：

- **更多编程智能体的一等安装与转写适配：** 目前已支持 Claude Code、Codex、`agy` 与 `pi`；Gemini CLI、`opencode` 及自定义 CLI 可通过 `--kind` / `config.json` 运行，后续将继续扩展更多运行时的自动技能/钩子安装与原生转写解析。
- **跨机与自托管 Worker 转正：** 跨机项目现已开箱可用；将 Worker 派发到与协调者不同机器的能力（`experimental.remote_workers`）目前仍处于实验阶段、默认关闭。
- **上游能力：单终端或子代理级别的提示音控制：** `dudu` 布局已屏蔽派发 Worker 的桌面通知弹窗，但完成提示音目前受限于 Herdr 仅提供全局 `sounds.enabled` 开关，需上游支持按终端或子代理静音。
- **看板内一键卸载：** 目前支持在看板内一键安装与更新，卸载仍需运行 `./install.sh --uninstall` / `python -X utf8 install.py --uninstall`。

欢迎在 Issue 中提交需求建议与问题反馈。

---

## 许可证

[MIT](LICENSE)
