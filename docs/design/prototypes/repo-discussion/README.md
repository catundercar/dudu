# 仓库功能讨论 → 再立项 · 交互原型（方案 A）

基于设计文档 [`docs/design/repo-discussion-sessions.md`](../../repo-discussion-sessions.md)（方案 A · 项目内独立「讨论 / Discussions」）制作的单文件可交互 HTML 原型，视觉与令牌严格对齐 `dudu-app` / Herdr Plan B 极简克制微表面体系，支持 **Graphite（深色）** 与 **Paper（浅色）** 即时切换。

## 打开与交互方式

直接用浏览器打开同目录下的 [`index.html`](./index.html)（零构建、零外网依赖），通过顶栏在 4 个交互画布间自由切换：

1. **1–2 · 讨论入口与新建**（`?view=entry-new`）
   - 项目右侧 `Threads` 面板内独立「讨论 · Discussions」分组，展示活跃讨论、可展开/恢复的「已归档讨论」，且清晰不计入 `Board` 任务数。
   - 右侧「新讨论」面板支持切换只读隔离模型（如 `GPT-6.2-Astra high` / `Claude Opus 5.5` / `Gemini 4 Neon high`）、勾选 0..N 个平等项目目录（带 `只读` 徽标）、输入首问并直接进入讨论态。
2. **3 · 多轮只读讨论**（`?view=discuss`）
   - 左侧保持 `PM 主对话` 与 `发给 dudu PM` 输入框完全独立；右侧为 `d-42` 只读讨论视图。
   - 顶栏呈现「讨论 · 只读范围 · 模型」，消息流内置真实源码引用（含 `dudu-app / src/state/AppContext.tsx:650` 及 `文件已变化` 提示），点击可展开原文抽屉并触发「重新读取」；底部专属讨论输入框支持真实追加模拟追问。
3. **4 · 整理结论与 4 出口**（`?view=brief`）
   - 左侧为可勾选/编辑的冻结简报（`draft_rev: 2`），分列观察依据、已确认决定、备选项与未决问题。
   - 右侧提供 4 种可控出口的实时预览与幂等回执模拟：**存入 Library**、**发摘要给 PM**、**立项（默认候选 Proposed / 可切立即派工 Dispatch）**、**归档 / 丢弃**。
4. **5 · 移动端 iPhone 390×844**（`?view=mobile`）
   - 并排展示 3 屏真实 `390×844` 移动端视图：项目内讨论列表、全屏多轮只读对话、底部 4 出口选择 Sheet，均支持点击交互与深浅主题切换。

支持 URL 参数直达特定视图与主题：

- `view`: `entry-new` | `discuss` | `brief` | `mobile`
- `theme`: `graphite` | `paper`
- `mode=shot`: 隐藏原型导航条，切换为 2x 截图展示模式

## 2x 高清关键画面截图

以下命令将四张原型截图写入临时输出目录 `$OUT`：

- `repo-discussion-proto-entry-new-paper.png`（2880×1832 · Paper 浅色 · 讨论列表与新建面板）
- `repo-discussion-proto-desktop-discuss.png`（2880×1832 · Graphite 深色 · 多轮只读讨论与源码变化抽屉）
- `repo-discussion-proto-brief-exits.png`（2880×1832 · Graphite 深色 · 简报编辑器与 4 种可控出口）
- `repo-discussion-proto-mobile.png`（2640×1950 · Paper 浅色 · iPhone 390×844 三态全景）

复现命令（使用本机 Playwright 无头二进制，不触碰运行中浏览器）：

```bash
BIN="${CHROMIUM_EXECUTABLE:?Set this to a headless Chromium executable}"
HTML=$(python3 -c 'from pathlib import Path; print(Path("docs/design/prototypes/repo-discussion/index.html").resolve().as_uri())')
OUT=$(mktemp -d)
TMP=$(mktemp -d)
"$BIN" --headless --user-data-dir="$TMP/p1" --window-size=1440,916 --force-device-scale-factor=2 --hide-scrollbars --screenshot="$OUT/repo-discussion-proto-entry-new-paper.png" "$HTML?view=entry-new&theme=paper&mode=shot"
"$BIN" --headless --user-data-dir="$TMP/p2" --window-size=1440,916 --force-device-scale-factor=2 --hide-scrollbars --screenshot="$OUT/repo-discussion-proto-desktop-discuss.png" "$HTML?view=discuss&theme=graphite&mode=shot"
"$BIN" --headless --user-data-dir="$TMP/p3" --window-size=1440,916 --force-device-scale-factor=2 --hide-scrollbars --screenshot="$OUT/repo-discussion-proto-brief-exits.png" "$HTML?view=brief&theme=graphite&mode=shot"
"$BIN" --headless --user-data-dir="$TMP/p4" --window-size=1320,975 --force-device-scale-factor=2 --hide-scrollbars --screenshot="$OUT/repo-discussion-proto-mobile.png" "$HTML?view=mobile&theme=paper&mode=shot"
rm -rf "$TMP"
```
