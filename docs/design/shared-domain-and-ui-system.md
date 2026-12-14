# 共享领域层、跨语言契约与统一 UI 体系设计

| 变更时间 | 依据 | 主要变更 |
|---|---|---|
| 2026-11-30 | 三仓审查 #502、共享领域任务 #508 | 区分历史基线、当前消费入口和待验收条件，规定 Advisor、引用备注和任务归组的跨端行为 |

> **状态：大部分已实现。** 共享 ESM 模块、契约 Schema 与样例、同步和导出检查已经落地；dudu-app 已接入 Advisor、斜杠命令、引用备注、@ 提及和任务分组这五个共享模块，Rust 端也改为写自己的 remote-states 并校验运行时身份。还没完成的是公共的 GPUI 卡片和弹窗组件，以及完整的跨仓库联合发布检查。

[TOC]

## 1. 背景与审查基线

最初盘点发现，独立 pmlib 落后 23 个提交，四个 mod 之间有 38 个同名导出，App 与 mods 之间有 155 个同名导出。彼时两份 GPUI `steps.js` 缺少一致性检查。这些数字属于迁移前基线。现在核心镜像、steps 副本和 mod 同名导出均有检查。

下文以 D 表示 dudu，P 表示独立 pmlib 包，A 表示 dudu-app。#502 的最终审查提交分别为 D `4f32a2e`、P `fca0484`、A `0f05f5a`，当时 D 的 55 个生成文件与 A 清单的 12 个文件均匹配上游。#508 基于 D `e787256`，与 P `68e8c4a` 的核心文件比较为 147 匹配、18 保留。下述 Rust 和 App 现状均以审查的 A 提交为准。

| 同一份输入 | #502 的生产入口读回 | #508 的验证边界 |
|---|---|---|
| Advisor 为 deep、15 次，输入 ` /adv` | Herdr 把 15 写成 10、不开菜单，App 写 15、开菜单 | 两端实际 argv 与触发解析结果已对照。Herdr 输入框键入空格再键入 /adv 的 GPUI 模型回归验证了 PmSlashOpen |
| 单条引用、备注 remark、总评 overall | App 写出的备注在 Herdr 中变成正文的一部分 | 两个真实写入器分别写出，交给另一端读取；Quick 会话气泡按引文、备注、总评的顺序展示 |
| `[@S](session:t1)` | Herdr 有引用跨度，App 待发标签为空 | D 新共享扫描器与 mod 识别 session，A 的待发解析仍待接入 |
| state golden 中的 `alpha-0` | Herdr 放入 Archived，App 放入 Finished | D 实际树与共享分桶均排除 Finished，A 的桌面和移动共用树仍待接入 |

## 2. 总体架构

D 持有 Python 公共核心、生产者契约和纯 ESM 源码。P 提供独立包入口。App 的 Rust 层还会转换并聚合数据，需分别校验转换的输入、输出。两个渲染宿主各自处理交互、持久化草稿和样式。

```mermaid
flowchart TD
    D["D · skill 内的 pmlib 核心"] -->|托管文件单向导出| P["P · src/pmlib"]
    PA["P 独有的 RPC、入口、安装器和包资源"] --> P
    D --> C["contracts · state / remote-states / tokens"]
    C -->|已接入 golden| N["D · Python 与 Node"]
    C -.->|待接入同一份 golden| R["A · Rust bridge / daemon，多机聚合"]
    C -.->|待接入同一份 golden| V["A · Vitest"]
    P --> R --> A["A · React Desktop / Mobile"]
    S["D · shared 纯 ESM"] -->|按清单生成| M["D · Herdr GPUI mods"]
    S -->|按 A 清单 vendor| A
    G["D · mods/_shared 的 GPUI 与 runtime 源文件"] --> M
    T["A · themePalettes.js"] --> CSS["生成的 CSS 变量"] --> A
```

## 3. 后端源头与跨语言契约

### 3.1 公共核心、包适配与运行时身份

D 的 `mods/pm-dash/skill/scripts/pmlib/` 是公共核心的开发源。默认导出保留 P 的 `cli.py`、`__init__.py` 适配差异，以及 P 独有的 `rpc.py`、`__main__.py`、`installer.py`、`skill_data/`。测试目录亦在核心导出范围之外。D 的安装入口是 `mods/pm-dash/setup.py`。联合验收要逐一执行两个 CLI 的公共命令。审查重放过一次漏发，旧 P 核心比较通过，包入口仍不认识 `task archive`。

运行时目标是同机的 CLI、mod、RPC、远端 state 能比较构建标识与能力，防止一次操作选中不同版本。审查时 state 缺 `source_sha`，RPC ping 只有 ok/version，Rust 按子命令回退，远程 mod 与 App 的解析顺序不同。构建来源固定、安装产物检查、重连握手和未知大版本处理均待联合验收。

### 3.2 生产者与消费者

| 边界 | 已有约定与证据 | 尚需验证 |
|---|---|---|
| `state` v1 | `worktrees` 为路径字符串。全局 advisor/profiles、项目 advisor、全局/项目 task_archive、项目 archived_tasks/archived_count 是可选扩展。最近归档的任务可同时出现在活动窗口和索引。菜单可按 archived_count 的存在判断归档能力 | 老 v1 与未知大版本分别验证。核对 50 条预览与 51 条反例。#502 的 Python 校验器未检查 maxItems |
| `remote-states.json` | Schema 指定 pm-nav 写入。必需 contract_version、at（毫秒）、states，可选 failed。禁止额外键，旧设计举例中的 v 不符合 Schema。pm-nav 与 golden 均省略 failed | pm-nav 已连接但拉取失败时保留上次快照，确认断开后移除。A 的 Rust 在审查基线上仍将成功项裸 map 写入同一路径。两入口交错刷新、进程重启后冷读均需验证 |
| `tokens` v1 | Python 与 Schema 定义字段及 Saved 净值。D 的 Node 读取真实生产者夹具 | 真实 Rust 聚合同一份本机与远端样本，#502 得到 331 个字段实例错误，包括缺 end_epoch/errors、时间类型改变。需验证聚合响应契约与非零 Advisor 样本 |
| `hc ls/get --json` | shared/normalize/hc.js 和手造样例覆盖字段归一化 | 带版本、平台、来源的脱敏 ls/get 输出快照待补 |
| 盘上登记与任务文件 | 登记与任务变更经 Layer 0 CLI/RPC。App 也直接只读枚举目录，如 os_ops.rs | 安装态验证 CLI/RPC 实际调用来源，继续限制台账写入入口 |

最小的空缓存示例：

```json
{"contract_version":1,"at":0,"states":{}}
```

## 4. 共享 ESM 与两端分发

A `0f05f5a` 的 manifest 列出 11 个 JS 模块和一个声明文件。#508 的五个新模块尚未列入这份 App 清单。

| 源目录 | 审查时两端共有 | #508 新增，Herdr 已调用 |
|---|---|---|
| shared/tokens | surfaces.js、status.js、scales.js | |
| shared/normalize | hc.js、state.js | |
| shared/domain | paths.js、terminals.js、threads.js、steps.js、merge.js、ui.js | advisor.js、slash.js、quotes.js、mentions.js、taskBuckets.js |
| shared/types | index.d.ts（App 类型声明） | |

Herdr 从 mod 自己的目录加载 ESM。D 将本次五个模块同时生成到 `mods/_shared/domain/` 与 `mods/pm-project/shared/domain/`。已有 GPUI/runtime 的源文件仍在 `mods/_shared/gpui/` 和 `runtime/`。D 与 A 的同步脚本按各自清单规范化 CRLF 为 LF，对正文计算 SHA-256，以前 12 位写入生成头，再比较带头文件；A 另保存完整源码、生成文件和 bundle 哈希。D 无 TS 编译或 npm/esbuild 运行依赖，允许手写声明文件。App 端从仓内 vendored 文件打包。

### 4.1 跨端行为

**Advisor 与 slash。** 编辑范围为整数 1 到 20，默认 2。读取既有正整数保留原值。只改档位时传入 previousMaxCalls，若旧值大于 20 且未改动，argv 省略 --max-calls，后端保留已有配置。显式写入超过 20 的新上限取 20。项目清除、全局清除、只读查看和只更新次数分别构造参数。slash 表定义 /advisor 与 /advise；首行可有空格或制表符，斜杠前有普通文字、已换行、或命令 token 内还有斜杠均不触发。宿主负责 IME、已关闭菜单和选择动作。

**引用与备注。** 去重依据目标、scope、偏移区间和引文原文，保留首项，最多八条。规范写入保留 Markdown 引文，URI 片段保留 scope/p/r；有备注时写 reply=1 与 LF 归一化后的备注行数 lines。末条无备注但需要消除歧义时写 lines=0。若前文有备注且还有总评，末条写 reply=1&lines=0，旧 Herdr 才会消费总评分隔线。一组引用带备注且另有总评时，用独占一行的 --- 引出总评。行数使新读者能保留备注或总评内部的分隔线和引用头。答题前缀、附件和标签布局仍沿用宿主入口。

```text
> [↩ user](quote:event1#reply=1&lines=1)
> line

remark

---

overall
```

历史 Herdr 的 reply=1 没有行数，按旧分隔线读取。旧 App 没有 URI 备注标志，引用之间的文字属于前一条备注，末条后的备注与总评按旧 App 写入的精确边界（独占一行的三个短横线，上下各有空行）拆开。普通正文中的紧邻分隔线保留。若历史无标记正文恰好包含相同空行和分隔线，其字节无法区分，按旧 App 的备注与总评读取。仅有单条未标记引用和一段无分隔文字时，旧 App 的单备注与普通正文可产生相同字节，保留普通正文读法。共享 mention 扫描返回 thread/library/file/session 的原始目标、标签和跨度；文件可访问性、导航和待发草稿替换由宿主处理。

**任务分桶。** 先看 archived_at 或项目归档索引，再判定放弃、结束和开放态。归档索引按任务 ID 去重并补充活动窗口中的已归档任务。Herdr 展示至多 50 项，归档总数来自 archived_count。仅在事件中出现且归档预览不全的任务留待账本分页判定，避免误入 Finished。已离开活动窗口的归档任务仍能从预览恢复。

### 4.2 宿主边界

composer 的草稿、输入替换、剪贴板和附件，对话流与问答卡生成，Threads 树组装、终端跳转，以及 Board 布局和搜索仍有宿主实现。提取纯函数不改变 GPUI 与 React 的渲染边界。路径处理继续覆盖 Windows 和 POSIX 两种分隔符。

## 5. Design Tokens

Herdr 使用宿主当前主题，App 的 graphite、ink、moss、paper 四套调色板存放在 `src/styles/themePalettes.js`。App 的 gen-tokens.mjs 根据调色板和共享派生函数生成 tokens.generated.css，由 theme.css 导入。

| 共享规则 | 使用位置及覆盖范围 |
|---|---|
| withAlpha、mixHex、isDarkTheme、tonalSurfaces | 两端按基础主题派生边线、悬停与选中表面、嵌套卡片底色 |
| STATUS_META | 定义颜色角色、透明度、形态、脉冲和标签。GPUI status_pill 与 React StatusPill 使用这张表。App 的 ProjectHeader 仍自行映射 working/blocked/done |
| scales | 圆角、间距、字号、行高和动效刻度。App 生成 CSS 变量，GPUI 按需使用，现有精细尺寸的替换须按页面复验 |

## 6. 组件库与宿主工具

| 宿主 | 已采用的位置 | 余项 |
|---|---|---|
| App Markdown | conversation/MarkdownContent.tsx 转导共享组件，split/MarkdownContent.tsx 以薄包装保留 breaks/allowHtml 默认值 | 保留两入口的图片、链接与文档渲染回归 |
| App 对话与步骤 | ConversationStream、MobileConversationView 均调用 QuestionCard。ThreadDetailTab 与 MobileWorkbenchSheet 调用 StepsCard | 按控件和页面记录采用情况 |
| App 基础控件 | ui/ 中已有 Button、Badge、StatusPill、Input、Surface、ModalShell、SegmentedControl 等，配套 CSS Modules。桌面 Advisor 使用 combobox/listbox，移动保留原生 select | 桌面 Advisor 选择器尚在业务组件，保留键盘与窄标题回归 |
| Herdr GPUI 与运行时 | mods/_shared/gpui/ 下为 steps.js、status_pill.js。runtime/ 下为 python.js、error_log.js、remote.js | 公共 card.js、modal.js 仍属计划项 |

## 7. 检查命令与覆盖范围

| 执行位置与命令 | 比较对象与失败条件 |
|---|---|
| D · `python3 scripts/export_pmlib.py --target ../pmlib --check` | 比较真实 P 的托管文件，缺失、额外或漂移失败。默认不比较保留适配文件。D 的 run_checks 运行导出器临时仓单测，发布仍需指定真实 P 提交，执行包入口能力测试 |
| D · `python3 -m unittest discover -s mods/pm-dash/skill/scripts/tests -p test_contracts.py` | 生产者 Schema、golden 和输出断言。脱敏检查限定 contracts 内 JSON/Markdown 及指定路径/IP 模式。缓存写者扫描限 D 的 mods；独立 P 跳过该扫描 |
| D · `python3 scripts/sync_shared.py --apply` / `--check` | 生成清单副本后比对头与正文，源或目标缺失、内容漂移、受管目录多余文件均失败。steps 在清单内 |
| D · `python3 -m unittest discover -s tests -p test_sync_shared.py` | 检查相等性、CRLF、孤立目录重建及非生成 mod JS 的同名导出。改名的同义函数、A 的 TS 在扫描范围外 |
| D · `node --test` | 共享域、实际 mod 模型与生产者 golden。设置 DUDU_APP_ROOT 指向装有依赖的 A 检出，会额外执行两端真实读写入口；未同步的 App 模块对应待验断言会显示 TODO |
| A · `node scripts/sync-shared.mjs --check --source ../dudu/shared --json` | 核对 vendored 文件、manifest 和指定上游的受管文件。联合任务需读回 upstream_checked=true。离线自检只验证本地文件，清单外的新模块也不会自动加入 |
| A · `npm run check:tokens` / `npm run check:styles` | CSS 重生成有差异时失败。样式检查已为 error 模式，覆盖裸 hex、指定 rgba 和 React 数字圆角。CSS 中的圆角、rgb、字符串尺寸、原生 select 等仍可通过 |
| 跨仓发布 | 固定 D/P/A 提交，以同一 golden 经 Python、Node、Vitest、Rust 生产入口校验；覆盖组合缓存写者、非零 Advisor 和安装后 CLI/RPC 身份。#502 尚无完整联合门禁 |

## 8. 阶段验收矩阵

| 阶段 | 已有证据 | 开放的验收条件 |
|---|---|---|
| 0a · 核心与独立包 | 公共核心已经追平。#502 验过 P 的 advise config、task archive 和子目录项目 | 同机来源握手、兼容能力协商、打包来源和安装态。Windows 安装、NTFS ACL 与 VM 冒烟须关联相应构建记录 |
| 0b · 设计修订 | 本文按 #502 的三个固定提交校订，并区分 #508 的 D 改动 | 并行的后端或 App 修复合入后按实际提交补充验收 |
| 1 · 契约 | 生产者与 D Node 已读真实 golden；state 与 remote 内嵌 state 有 Advisor/归档可选字段 | A/Rust 仓内测试仍用手造数据。跨仓缓存单写者、聚合 Token、未来版本和预览上限负例待验 |
| 2 · ESM | 两端已有清单检查，D 新增 5 个模块，Herdr 消费实际副本。App 与 Herdr 的 Advisor、前导空格及带总评的备注引用已用真实函数对读 | A 需扩展同步清单、替换 Advisor/slash、quoteStack、待发 mention 与任务树调用。验收 session 标签及 alpha-0 在桌面和移动仅出现在 Archived |
| 3 · UI | 派生 CSS、基础原语、共享 QuestionCard/StepsCard 和样式 error 检查已有调用。#502 在 87 个文件中三条样式规则零命中 | 同一批文件仍有 2,380 处 inline style、458 个 button、6 个 select 源码命中。逐页核对原语采用率、键盘、窄屏和视觉；截图、Windows/iOS 设备、安装态分别附实测记录 |

## 9. 已定事项与待办

- [x] Python 与 tokens Schema 已统一 Saved 为净额：缓存读取节省减去 cache-write 相对标准输入的溢价，下限为 0。Herdr tooltip 解释净值，App 目前仅显示 Saved 数值。
- [x] App 已使用 CSS 变量与 CSS Modules。四套调色板归 App，派生规则与语义表归 D 的 shared。
- [x] remote-states 契约指定 pm-nav 为写入方，失败机器保留快照。若改由后端统一写，需同时修订 Schema 和回归样本。
- [ ] 迁移 Rust 对该缓存的写入并验证交错刷新；验证 Token 聚合响应、公共 CLI 注册与运行时身份。
- [ ] 在 A 的 desktop/mobile 共用入口消费 #508 的五个模块，补齐归档、待发标签与同一份生产者 golden 的断言。
