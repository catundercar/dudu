import {
  withAlpha,
  isDarkTheme,
  mixHex,
  tonalSurfaces,
  solidText,
} from './shared/tokens/surfaces.js';
import { parseRemoteStatesEnvelope } from './shared/normalize/state.js';
import { folderName } from './shared/domain/paths.js';
import {
  terminalFor,
  terminalTargetFor,
  focusPlan,
  AGENT_PROGRAM_NAMES,
  agentProgramName as agentName,
} from './shared/domain/terminals.js';
import {
  foldReviews,
  disconnected,
  isClosedTask,
  reviewWorking,
  lostSummary,
  taskNumber,
  formatTaskNumber,
  cleanTaskLog,
  taskDependencies,
} from './shared/domain/threads.js';
import {
  STEP_LABEL_UNITS,
  PLAN_STRINGS,
  inferStepAnchor,
  parsePlanItems,
  taskSteps,
  isPostGateTask,
} from './shared/domain/steps.js';
import {
  mergeStates,
  projectCounts,
  projectName,
  lastEventAt,
  age,
  archivedDay,
} from './shared/domain/merge.js';
import {
  TOOLTIP_MAX_WIDTH,
  TOOLTIP_MIN_WIDTH,
  TOOLTIP_MAX_LINES,
  TOOLTIP_FONT_SIZE,
  TOOLTIP_LINE_HEIGHT,
  TOOLTIP_PAD_X,
  TOOLTIP_PAD_Y,
  TOOLTIP_MARGIN,
  TOOLTIP_GAP,
  tooltipMaxWidth,
  wrapTooltipText,
  clampTooltipRect,
  tooltipLayout,
  windowControlButtons,
} from './shared/domain/ui.js';
import {
  LEDGER_HOME_SH,
  PM_SCRIPTS,
  remoteStateCommand,
  remotePmArgv,
  REMOTE_PROBE_SH,
  REMOTE_LIST_DIRS_SH,
  REMOTE_MKDIR_SH,
  parseRemoteProbe,
  parseRemoteDirs,
} from './shared/runtime/remote.js';

export {
  withAlpha,
  isDarkTheme,
  mixHex,
  tonalSurfaces,
  solidText,
} from './shared/tokens/surfaces.js';
export { folderName } from './shared/domain/paths.js';
export {
  terminalFor,
  terminalTargetFor,
  focusPlan,
  AGENT_PROGRAM_NAMES as AGENT_NAMES,
  agentProgramName as agentName,
} from './shared/domain/terminals.js';
export {
  foldReviews,
  disconnected,
  isClosedTask,
  reviewWorking,
  lostSummary,
  taskNumber,
  formatTaskNumber,
  cleanTaskLog,
  taskDependencies,
} from './shared/domain/threads.js';
export {
  STEP_LABEL_UNITS,
  PLAN_STRINGS,
  inferStepAnchor,
  parsePlanItems,
  taskSteps,
  isPostGateTask,
} from './shared/domain/steps.js';
export {
  mergeStates,
  projectCounts,
  projectName,
  lastEventAt,
  age,
  archivedDay,
} from './shared/domain/merge.js';
export {
  TOOLTIP_MAX_WIDTH,
  TOOLTIP_MIN_WIDTH,
  TOOLTIP_MAX_LINES,
  TOOLTIP_FONT_SIZE,
  TOOLTIP_LINE_HEIGHT,
  TOOLTIP_PAD_X,
  TOOLTIP_PAD_Y,
  TOOLTIP_MARGIN,
  TOOLTIP_GAP,
  tooltipMaxWidth,
  wrapTooltipText,
  clampTooltipRect,
  tooltipLayout,
  windowControlButtons,
} from './shared/domain/ui.js';
export {
  LEDGER_HOME_SH,
  PM_SCRIPTS,
  remoteStateCommand,
  remotePmArgv,
  REMOTE_PROBE_SH,
  REMOTE_LIST_DIRS_SH,
  REMOTE_MKDIR_SH,
  parseRemoteProbe,
  parseRemoteDirs,
} from './shared/runtime/remote.js';

const STRINGS = {
  en: {
    in_progress: 'In progress', working: 'Working', blocked: 'Blocked', review: 'Review',
    reviewed: 'Reviewed',
    idle: 'Idle', done: 'Done', offline: 'Offline', pending: 'Pending', cancelled: 'Cancelled', unknown: 'Unknown',
    disconnected: 'Disconnected', closedReattach: 'Closed · can reattach', reviewClosed: 'Review · closed',
    paused: 'Paused', proposed: 'Proposed', merged: 'Merged', released: 'Released', abandoned: 'Abandoned',
    cleanup: 'Merged · not retired',
    noPm: 'No PM', unassigned: 'Unassigned project',
    waitingForProject: (name, n) => `${name} has ${n} ${n === 1 ? 'item' : 'items'} waiting for you`,
    conclusion: parts => parts.length ? parts.join('; ') + '.' : 'Nothing is waiting for you right now.',
    prompt: 'You sent a message', reply: 'PM replied to this turn',
    allProjects: 'All your projects', waiting: n => `${n} ${n === 1 ? 'item' : 'items'} waiting`,
    nothingWaiting: 'Nothing waiting', notDesktop: 'Not in desktop', inDesktop: 'In desktop', localMachine: 'Local',
    pmProjectFallback: "PM session is not in the desktop app. Click opens the project's space.",
    pmDesktopMissing: 'PM session is not in the desktop app. Start it there and run pm.py claim.',
    blockedWaiting: 'Blocked · Waiting for you', answered: 'Answered', workingNow: 'Working…',
    task: 'Task', projects: 'Project PMs', tasks: 'Tasks', running: 'Running',
    recent: 'Recent activity', replay: 'Replay · ', noEvents: 'No new records yet.', idleReplay: 'Idle replay',
    noLogs: 'No logs yet', openTerminal: 'Click to open its terminal', board: 'Board', readError: 'Could not read ledger. Retrying soon',
    live: 'Live from ledger', loading: 'Reading ledger…',
    setupTitle: 'Set up PM', setup: 'Set up', settingUp: 'Setting up…', checkingSetup: 'Checking PM setup…',
    setupDescription: "Copies the PM skill into your coding agents' skill folders (Claude Code, Codex, pi) and adds their hooks.",
    setupDone: 'Done. Restart your coding agent sessions, then say "act as PM for this project".',
    setupOutdated: 'A PM skill update is available.', update: 'Update',
    setupIncomplete: 'Setup did not finish. Try again.',
    setupLocal: 'PM is not set up on this computer. Projects on other machines open as usual; Set up to run PMs here.',
    // No Python 3.8+ to run the PM scripts (Windows: the Microsoft Store stub does not count).
    noPython: 'PM needs Python 3 first. Install Python 3.8 or newer from python.org, restart Herdr, then click Set up.',
    noPythonWindows: 'PM needs Python 3 first. Install it from python.org, or run winget install Python.Python.3.12 in a terminal. Then restart Herdr and click Set up.',
    line: (name, text) => `${name}: ${text}`,
    summaryLead: (p, r) => `${p} ${p === 1 ? 'project' : 'projects'} · ${r} ${r === 1 ? 'task' : 'tasks'} running ·`,
    summaryWaiting: w => `${w} ${w === 1 ? 'item' : 'items'} waiting`,
    summary: (p, r, w) => `${p} ${p === 1 ? 'project' : 'projects'} · ${r} ${r === 1 ? 'task' : 'tasks'} running · ${w} ${w === 1 ? 'item' : 'items'} waiting`,

    // The Projects page, the project board and their dialogs. "Projects" is a name, in every language.
    projectsTitle: 'Projects', listView: 'List', boardView: 'Board', chatView: 'Conversation', switchToChat: 'Back to Conversation',
    pageSummary: (p, r, w) => `${p} ${p === 1 ? 'project' : 'projects'} · ${r} ${r === 1 ? 'thread' : 'threads'} working · ${w} waiting for you`,
    count_waiting: n => `Needs you ${n}`, count_working: n => `In progress ${n}`, count_review: n => `Review ${n}`,
    count_proposed: n => `Not started ${n}`, count_merged_today: n => `Merged ${n}`,
    noOpen: 'No threads in progress', idlePm: 'The PM is idle; nothing is open.', noProjects: 'No projects yet. Start one with +.',
    archivedN: n => `Archived ${n}`, archivedTitle: 'Archived', backToProjects: 'Projects',
    archivedSummary: n => `${n} ${n === 1 ? 'project' : 'projects'} · restoring starts a new PM that takes over from the handover`,
    pausedLine: (n, titles) => `Paused ${n}: ${titles}`, nothingPaused: 'Nothing was open', archivedOn: day => `archived ${day}`,
    restore: 'Restore', openProject: 'Open project', renameProject: 'Rename project', archiveProject: 'Archive project', newProject: 'New project',
    renameTitle: name => `Rename ${name}`, renamePlaceholder: 'Project name',
    renameHint: 'Changes the display name everywhere without affecting tasks or history.',
    save: 'Save', saving: 'Saving…',
    renameEmpty: 'Project name cannot be empty.',
    renameControlChars: 'Project name cannot contain line breaks or control characters.',
    renameTooLong: 'Project name is too long (max 80 characters).',
    renameDuplicate: name => `A project named “${name}” already exists.`,
    windowMinimize: 'Minimize', windowMaximize: 'Maximize', windowRestore: 'Restore', windowClose: 'Close',
    remoteProject: 'On another machine: click opens its conversation',
    archiveTitle: name => `Archive ${name}?`, archiveLead: 'The PM session closes, and these threads are marked paused and stop reminding you:',
    archiveNone: 'The PM session closes. No threads are open.',
    archiveKeep: 'The conversation, the ledger and the decisions you made all stay. On restore a new PM takes over from the handover.',
    cancel: 'Cancel', archive: 'Archive', thread_blocked: 'Needs you', thread_in_progress: 'In progress',
    thread_review: 'Review', thread_proposed: 'Not started',
    machine: 'Machine',
    machineOfflineTip: (m, st) => `${m} is ${st}; connect with hc machine login`,
    remoteConnectedCount: n => `${n} remote connected via hc`,
    folder: 'Folder', folders: 'Folders', chooseFolder: 'Choose a folder…',
    optionalFoldersHint: 'Optional · link 0 or more folders',
    foldersLinkedCount: n => `Optional · ${n} ${n === 1 ? 'folder' : 'folders'} linked`,
    foldersZeroHint: 'Optional · 0 linked (can add anytime later)',
    foldersOnMachine: m => `Folders on ${m}`,
    addFolder: 'Add folder…',
    addFolderOn: m => `Add folder on ${m}…`,
    noFoldersLinked: 'No folders linked yet',
    noFoldersRemoteHint: 'No folders linked yet — click to add or leave empty…',
    enterRemotePath: m => `Path on ${m}, e.g. ~/project/repo…`,
    browse: 'Browse', browseRemoteTip: m => `Browse folders on ${m}`,
    add: 'Add', notFound: 'Not found',
    folderNotFoundRemote: m => `Directory does not exist on ${m}`,
    createRemoteFolder: 'Create folder', creatingFolder: 'Creating…', checkingPath: 'Checking…',
    remotePickerEmpty: 'No subfolders here', remotePickerUp: 'Up',
    remotePickerHint: '↵ to add · Esc close',
    remotePmMissing: m => `pm.py was not found on ${m}. Install the pm skill on ${m} first.`,
    removeFolder: 'Unlink folder', folderBadge: 'folder',
    name: 'Name', manager: 'Manager',
    spacePreview: (name, m) => m ? `${m} space: “${name}”` : `space: “${name}”`,
    readyZeroFolders: 'ready even with 0 folders',
    notInstalled: 'not installed',
    machineConnected: 'Connected',
    dedicatedSpaceHint: (name, m) => name
      ? (m ? `Starts PM on ${m} in space “${name}” and opens conversation.` : `Starts PM in space “${name}” and opens conversation.`)
      : (m ? `Starts PM on ${m} in a dedicated space and opens conversation.` : 'Starts PM in a dedicated space and opens conversation.'),
    placeHint: 'Starts PM in its dedicated space and opens conversation.',
    create: 'Create · ⌘↵', creating: 'Starting the PM…',
    workspaceFolders: n => `Workspace folders (${n})`,
    unlinkFolderActiveWarn: (alias, n) => `${n} active threads still run in “${alias}”. Unlink anyway?`,
    ledgerOpen: (name, n, titles) => `The ledger already has ${n} open ${n === 1 ? 'item' : 'items'} for ${name} (${titles}); the new PM takes ${n === 1 ? 'it' : 'them'} over.`,
    failedAction: text => `Failed: ${text}`,
    endedCount: n => `Ended ${n}`, endedRecent: titles => `Latest: ${titles}`, endedMore: n => `Click to see all ${n}`,
    showDropped: n => `Show ${n} abandoned`, hideDropped: n => `Hide ${n} abandoned`,
    unclaimedBlocked: n => `Unclaimed blocked ${n}`, unclaimedShort: 'Unclaimed',
    unclaimedTip: 'Blocked tasks with no project PM (not counted in waiting for you). Click to view on the board.',
    today: 'Today', yesterday: day => `Yesterday · ${day}`, earlier: 'Earlier',
    tokUsage: 'Token Usage', tokAnalytics: 'Token Analytics', tokToday: 'today', tokHit: 'hit',
    tokCacheHit: 'cache hit', tokReqs: n => `${n} reqs`, tokTasksSess: (t, s) => `${t} threads · ${s} sess`,
    tokRangeToday: 'Today', tokRange7d: '7d', tokRange30d: '30d', tokRangeAll: 'All',
    tokAgentAll: 'All Agents', tokAgentClaude: 'Claude', tokAgentAgy: 'agy', tokAgentCodex: 'Codex', tokAgentPi: 'pi',
    tokDimModel: 'Model', tokDimTask: 'Thread', tokDimAgent: 'Agent',
    tokMetricTokens: 'Tokens', tokMetricCost: 'Cost', tokMetricRequests: 'Requests',
    tokKpiTotal: 'Total Tokens', tokKpiTotalTag: 'incl. cache',
    tokKpiTotalSub: (i, o, c) => `In ${i} · Out ${o} · Cache ${c}`,
    tokKpiReqs: 'Requests & Threads', tokKpiErr: n => `${n} ${n === 1 ? 'error' : 'errors'}`,
    tokKpiCost: 'Est. API Cost', tokKpiSaved: s => `Saved ${s}`,
    tokKpiSavedTip: 'Estimated net prompt-cache savings at API list rates: cache-read discount minus cache-write surcharge (min $0). Reference only; subscriptions are not billed per token.',
    tokKpiCostSub: 'API list-rate equiv · sub not billed',
    tokKpiHit: 'Cache Hit Rate', tokKpiHitTag: 'of prompt',
    tokKpiHitSub: (p, br) => br ? `Prompt ${p} · ${br}` : `Prompt ${p}`,
    tokDedupHint: 'Local logs & subagents deduplicated',
    tokDedupTip: 'Incrementally parsed from local agent logs (~/.claude, ~/.gemini/antigravity-cli, ~/.codex, ~/.pi) into a local SQLite cache. Requests and subagents are deduplicated and attributed to projects/threads by session ID and working directory.',
    tokAdhocTag: 'Local',
    tokAdhocSub: 'Local standalone sessions (outside ledger)',
    tokAdhocTip: 'Standalone manual sessions matched to this project directory from local agent logs (Claude / agy / Codex / pi), not linked to a ledger task.',
    tokScopeAll: 'All projects', tokScopeOne: name => `${name}`,
    tokCacheMs: ms => `incremental cache ${ms}ms`,
    tokChartSubHour: 'Hourly today · stacked by runtime',
    tokChartSubDay: 'Daily · stacked by runtime',
    tokChartSubWeek: 'Weekly · stacked by runtime',
    tokDimSubModel: 'Sorted by token volume',
    tokDimSubTask: 'PM & threads (work + review) · click to jump',
    tokDimSubAgent: 'All 4 runtime adapters',
    tokPmInline: tok => `PM ${tok}`,
    tokPmCostSub: (tok, cost, pct) => `PM ${tok} · ${cost} (${pct}) · API list-rate`,
    tokPmAgentSub: (tok, cost) => `PM ${tok} (${cost})`,
    tokPmModelSub: tok => `PM ${tok}`,
    tokAdvisorBadge: 'Advisor', tokCoding: 'Work', tokReview: 'Review',
    tokShare: p => `${p} share`, tokCacheWriteUnavail: 'Cache write — (agy N/A)',
    tokCacheWriteAmt: w => `Cache write ${w}`, tokCacheReadAmt: r => `Cache read ${r}`,
    tokAdapterReady: 'Adapter ready', tokNoData: 'No token usage recorded in this window yet.',
    tokRefreshTip: 'Refresh token analytics', tokCollapseTip: 'Collapse token analytics',
    tokExpandTip: 'Expand token analytics', tokPeak: 'Peak', tokLoading: 'Scanning transcripts…',
    ...PLAN_STRINGS.en,
  },
  zh: {
    in_progress: '进行中', working: '工作中', blocked: '阻塞', review: '待审',
    reviewed: '审查有结果',
    idle: '空闲', done: '完成', offline: '离线', pending: '待办', cancelled: '取消', unknown: '未知',
    disconnected: '已断开', closedReattach: '已关闭，可重连', reviewClosed: '待审 · 已关闭',
    paused: '暂停', proposed: '提议', merged: '已合并', released: '已发布', abandoned: '放弃',
    cleanup: '已合并 · 待回收',
    noPm: '无 PM', unassigned: '未分配项目',
    waitingForProject: (name, n) => `${name} 有 ${n} 件事等你`,
    conclusion: parts => parts.length ? parts.join('；') + '。' : '现在没有等你的事。',
    prompt: '你发来一条消息', reply: 'PM 回复了这一轮',
    allProjects: '项目都在这里', waiting: n => `${n} 件等你`,
    nothingWaiting: '没有等你的事', notDesktop: '不在 desktop', inDesktop: '在 desktop', localMachine: '本机',
    pmProjectFallback: 'PM 会话不在 desktop 里，点击打开该项目的空间。',
    pmDesktopMissing: 'PM 会话不在 desktop 里。在 desktop 里启动后运行 pm.py claim。',
    blockedWaiting: '阻塞 · 等你', answered: '已回答', workingNow: '工作中…',
    task: '任务', projects: '项目 PM', tasks: '任务', running: '在跑',
    recent: '最近发生了什么', replay: '回放 · ', noEvents: '还没有新的记录。', idleReplay: '空闲回放',
    noLogs: '暂无日志', openTerminal: '点击跳到该终端', board: '看 板', readError: '台账读取失败，稍后重试',
    live: '实时，来自台账', loading: '正在读取台账…',
    setupTitle: '设置 PM', setup: '设置', settingUp: '正在设置…', checkingSetup: '正在检查 PM 设置…',
    setupDescription: '将 PM 技能复制到各编程 agent 的技能目录（Claude Code、Codex、pi），并添加它们的 hooks。',
    setupDone: '设置完成。重启编程 agent 的会话，然后说“作为本项目的 PM”。',
    setupOutdated: 'PM 技能有可用更新。', update: '更新',
    setupIncomplete: '设置尚未完成，请重试。',
    setupLocal: '本机还没设置 PM。其他机器上的项目照常能打开；要在本机跑 PM 再点「设置」。',
    noPython: 'PM 需要先装 Python 3：从 python.org 安装 3.8 或更新的版本，装好后重开 Herdr，再点「设置」。',
    noPythonWindows: 'PM 需要先装 Python 3：从 python.org 下载安装，或在终端运行 winget install Python.Python.3.12。装好后重开 Herdr，再点「设置」。',
    line: (name, text) => `${name}：${text}`,
    summaryLead: (p, r) => `${p} 个项目 · ${r} 个任务在跑 ·`,
    summaryWaiting: w => `${w} 件事等你`,
    summary: (p, r, w) => `${p} 个项目 · ${r} 个任务在跑 · ${w} 件事等你`,

    projectsTitle: 'Projects', listView: '列表', boardView: '看板', chatView: '对话', switchToChat: '返回对话',
    pageSummary: (p, r, w) => `${p} 个项目 · ${r} 个线程在做 · ${w} 件等你`,
    count_waiting: n => `等你 ${n}`, count_working: n => `进行中 ${n}`, count_review: n => `待审 ${n}`,
    count_proposed: n => `未开始 ${n}`, count_merged_today: n => `已合并 ${n}`,
    noOpen: '没有进行中的线程', idlePm: 'PM 空闲，没有在办的事。', noProjects: '还没有项目。点 + 新建一个。',
    archivedN: n => `已归档 ${n}`, archivedTitle: '已归档', backToProjects: 'Projects',
    archivedSummary: n => `${n} 个项目 · 恢复后 PM 重新启动，从交接记录接手`,
    pausedLine: (n, titles) => `暂停 ${n}：${titles}`, nothingPaused: '归档时没有在办的事', archivedOn: day => `${day} 归档`,
    restore: '恢复', openProject: '打开项目', renameProject: '重命名项目', archiveProject: '归档项目', newProject: '新建项目',
    renameTitle: name => `重命名「${name}」`, renamePlaceholder: '项目名称',
    renameHint: '修改全界面显示名称，不影响已有任务与对话记录。',
    save: '保存', saving: '正在保存…',
    renameEmpty: '项目名称不能为空。',
    renameControlChars: '项目名称不能包含换行或控制字符。',
    renameTooLong: '项目名称过长（最多 80 个字符）。',
    renameDuplicate: name => `已存在名为「${name}」的项目。`,
    windowMinimize: '最小化', windowMaximize: '最大化', windowRestore: '还原', windowClose: '关闭',
    remoteProject: '在另一台机器上：点击打开对话',
    archiveTitle: name => `归档 ${name}?`, archiveLead: 'PM 会话会关掉，下面这些线程标成暂停，不再提醒你：',
    archiveNone: 'PM 会话会关掉。现在没有在办的线程。',
    archiveKeep: '对话、台账和你做过的决定都留着。恢复时新 PM 从交接记录接手。',
    cancel: '取消', archive: '归档', thread_blocked: '等你', thread_in_progress: '进行中',
    thread_review: '待审', thread_proposed: '未开始',
    machine: '机器',
    machineOfflineTip: (m, st) => `${m} 当前 ${st}；请用 hc machine login 连接`,
    remoteConnectedCount: n => `已通过 hc 连接 ${n} 台远端机器`,
    folder: '文件夹', folders: '文件夹', chooseFolder: '选择文件夹…',
    optionalFoldersHint: '可选 · 支持关联 0 或多个文件夹',
    foldersLinkedCount: n => `可选 · 已关联 ${n} 个文件夹`,
    foldersZeroHint: '可选 · 暂关联 0 个（创建后也可随时添加）',
    foldersOnMachine: m => `${m} 上的文件夹`,
    addFolder: '添加文件夹…',
    addFolderOn: m => `在 ${m} 上添加文件夹…`,
    noFoldersLinked: '暂未关联文件夹',
    noFoldersRemoteHint: '暂未关联文件夹 — 点击添加或直接留空创建…',
    enterRemotePath: m => `${m} 上的路径，如 ~/project/repo…`,
    browse: '浏览', browseRemoteTip: m => `浏览 ${m} 上的文件夹`,
    add: '添加', notFound: '目录不存在',
    folderNotFoundRemote: m => `${m} 上不存在该目录`,
    createRemoteFolder: '新建此目录', creatingFolder: '正在创建…', checkingPath: '正在检查…',
    remotePickerEmpty: '当前目录下没有子文件夹', remotePickerUp: '上一级',
    remotePickerHint: '↵ 添加 · Esc 关闭',
    remotePmMissing: m => `${m} 上未找到 pm.py，请先在 ${m} 安装 pm 技能。`,
    removeFolder: '解除关联', folderBadge: '目录',
    name: '名称', manager: '管理者',
    spacePreview: (name, m) => m ? `${m} 空间：「${name}」` : `空间：「${name}」`,
    readyZeroFolders: '0 个文件夹也能直接创建',
    notInstalled: '未安装',
    machineConnected: '已连接',
    dedicatedSpaceHint: (name, m) => name
      ? (m ? `在 ${m} 的专属空间「${name}」启动 PM 并打开对话。` : `在专属空间「${name}」启动 PM 并打开对话。`)
      : (m ? `在 ${m} 的专属空间启动 PM 并打开对话。` : '在专属空间启动 PM 并打开对话。'),
    placeHint: '在专属空间启动 PM 并直接打开对话。',
    create: '创建 · ⌘↵', creating: '正在启动 PM…',
    workspaceFolders: n => `关联文件夹（${n}）`,
    unlinkFolderActiveWarn: (alias, n) => `「${alias}」下仍有 ${n} 个进行中线程，确定解除关联？`,
    ledgerOpen: (name, n, titles) => `台账里已有 ${name} 的 ${n} 件没结束的事（${titles}），新 PM 会接着管。`,
    failedAction: text => `没有成功：${text}`,
    endedCount: n => `已结束 ${n}`, endedRecent: titles => `最近：${titles}`, endedMore: n => `点开看全部 ${n} 条`,
    showDropped: n => `显示放弃的 ${n} 条`, hideDropped: n => `隐藏放弃的 ${n} 条`,
    unclaimedBlocked: n => `无人认领的阻塞 ${n}`, unclaimedShort: '无人认领',
    unclaimedTip: '没有对应项目 PM 的阻塞任务（不计入「等你」）。点击到看板查看。',
    today: '今天', yesterday: day => `昨天 · ${day}`, earlier: '更早',
    tokUsage: 'Token 用量', tokAnalytics: 'Token 用量分析', tokToday: '今日', tokHit: '命中',
    tokCacheHit: '命中', tokReqs: n => `${n} 请求`, tokTasksSess: (t, s) => `${t} 任务 · ${s} 会话`,
    tokRangeToday: '今天', tokRange7d: '7 天', tokRange30d: '30 天', tokRangeAll: '全部',
    tokAgentAll: '全部 Agent', tokAgentClaude: 'Claude', tokAgentAgy: 'agy', tokAgentCodex: 'Codex', tokAgentPi: 'pi',
    tokDimModel: '按模型', tokDimTask: '按任务', tokDimAgent: '按 Agent',
    tokMetricTokens: 'Token', tokMetricCost: '费用', tokMetricRequests: '请求',
    tokKpiTotal: '总 Token', tokKpiTotalTag: '缓存 + 读写',
    tokKpiTotalSub: (i, o, c) => `输入 ${i} · 输出 ${o} · 缓存 ${c}`,
    tokKpiReqs: '请求与任务', tokKpiErr: n => `${n} 次异常`,
    tokKpiCost: '估算费用', tokKpiSaved: s => `缓存省 ${s}`,
    tokKpiSavedTip: '按 API 标价估算的提示词缓存净节省：缓存读折扣减去缓存写溢价（最低为 $0）。仅供参考，订阅制不按量扣款。',
    tokKpiCostSub: 'API 等效单价估算 · 订阅制不扣款',
    tokKpiHit: '缓存命中率', tokKpiHitTag: '占提示词',
    tokKpiHitSub: (p, br) => br ? `提示词 ${p} · ${br}` : `提示词 ${p}`,
    tokDedupHint: '本地会话日志与子代理已去重合并',
    tokDedupTip: '增量只读解析本机各 Agent 原始日志（~/.claude、~/.gemini/antigravity-cli、~/.codex、~/.pi）并缓存到本地 SQLite；请求与子代理按会话 ID 及项目目录归属并去重合并，不调外部账单 API。',
    tokAdhocTag: '本地',
    tokAdhocSub: '本机独立手动会话（未挂任务）',
    tokAdhocTip: '从本机 Agent 原始会话日志（Claude / agy / Codex / pi）按项目目录自动识别出的独立手动会话，未挂在台账任务下。',
    tokScopeAll: '全部项目', tokScopeOne: name => `${name} 项目`,
    tokCacheMs: ms => `增量游标缓存 ${ms}ms`,
    tokChartSubHour: '今日按小时 · 堆叠色区分运行时',
    tokChartSubDay: '按天汇总 · 堆叠色区分运行时',
    tokChartSubWeek: '按周汇总 · 堆叠色区分运行时',
    tokDimSubModel: '按 Token 消耗排序',
    tokDimSubTask: '含 PM 自身与任务（编码+审查）· 点击跳转',
    tokDimSubAgent: '四类运行时适配器全覆盖',
    tokPmInline: tok => `PM ${tok}`,
    tokPmCostSub: (tok, cost, pct) => `PM 自身 ${tok} · ${cost} (${pct}) · 等效单价`,
    tokPmAgentSub: (tok, cost) => `PM ${tok} (${cost})`,
    tokPmModelSub: tok => `PM ${tok}`,
    tokAdvisorBadge: 'Advisor 独立拆账', tokCoding: '编码', tokReview: '审查',
    tokShare: p => `占 ${p}`, tokCacheWriteUnavail: '缓存写 — (agy 暂缺)',
    tokCacheWriteAmt: w => `缓存写 ${w}`, tokCacheReadAmt: r => `缓存读 ${r}`,
    tokAdapterReady: '适配器已就绪', tokNoData: '当前时间窗口内暂无 Token 记录。',
    tokRefreshTip: '刷新 Token 统计', tokCollapseTip: '收起 Token 分析舱',
    tokExpandTip: '展开 Token 分析舱', tokPeak: '峰值', tokLoading: '正在扫描会话日志…',
    ...PLAN_STRINGS.zh,
  },
};
function word(lang, key, ...args) {
  const value = STRINGS[lang === 'zh' ? 'zh' : 'en'][key];
  return typeof value === 'function' ? value(...args) : value ?? key;
}
export { word as dashWord };
export const label = (lang, status) => word(lang, status) || status || word(lang, 'unknown');

// Facts come from setup.py --status, per agent with a summary. Ready: at least one
// agent is fully set up and no installed copy is outdated. An agent that has the
// skill but lacks its hooks is not ready; Set up installs them.
export function setupState(status) {
  const summary = status?.summary, list = key => Array.isArray(summary?.[key]) ? summary[key] : [];
  if (!list('installed').length) return 'missing';
  if (list('outdated').length) return 'outdated';
  return list('ready').length ? 'ready' : 'missing';
}

// Set up missing (or still being checked) covers the Projects page with the Set up card only while
// there is nothing to show: projects on other machines are read over hc and need no Set up here.
export function setupCoversPage(status, state) {
  if (status !== null && status !== 'missing') return false;
  return !(Array.isArray(state?.pms) ? state.pms : []).some(pm => pm && pm.machine);
}

export function shouldRecheckSetup(status, busy = false, checking = false) {
  return !busy && !checking && (status === 'missing' || status === 'outdated');
}

// A PM card's status line names its agent program quietly when the ledger knows it.
export function pmStatusText(lang, row) {
  return [label(lang, row.live), row.agent].filter(Boolean).join(' · ');
}

export function taskStatusText(lang, row) {
  if (row.cleanup) return word(lang, 'cleanup');
  if (disconnected(row)) return word(lang, isClosedTask(row) ? 'closedReattach' : 'disconnected');
  // Answered (pm.py's `answered`): it waits for the PM now, not for the user.
  if (row.status === 'blocked') return word(lang, row.answered ? 'answered' : 'blockedWaiting');
  if (row.status === 'review' && isClosedTask(row)) return word(lang, 'reviewClosed');
  if (['review', 'paused', 'proposed', 'done', 'merged', 'released', 'abandoned', 'cancelled'].includes(row.status)) return label(lang, row.status);
  return row.live === 'working' ? word(lang, 'workingNow') : label(lang, row.status);
}

// What waits undelivered for a project's PM (`pm.py state` pms[].undelivered): the events of a batch
// (`count`) and the messages past their delivery SLA (`messages`, the alert.undelivered route's hub
// outlet), which may be there with no batch at all (`count` 0).
export function undeliveredSummary(lang, undelivered) {
  if (!undelivered || typeof undelivered !== 'object') return '';
  const count = (Number(undelivered.count) || 0) + (Number(undelivered.messages) || 0);
  if (count <= 0) return '';
  const secs = Math.max(60, Number(undelivered.waiting_seconds) || 0);
  const dur = age(secs * 1000, lang);
  return lang === 'zh' ? `${count} 条未送达（${dur}）` : `${count} undelivered (${dur})`;
}

// Rows already contain scaled stage coordinates. The viewport is translated
// into that same coordinate system from the current painted stage bounds.
// Prefer floating beside the row (left, then right) so adjacent rows in the
// vertical task list stay uncovered and reachable; fall back above/below only
// when neither horizontal side fits, still avoiding neighbor rows when possible.
export function hoverCardPosition(row, stageHeight, viewport, height, scale = 1, options = {}) {
  const top = Math.max(0, viewport.top), stageBottom = Math.min(stageHeight, viewport.bottom);
  if (!(height > 0) || row.y + row.h <= top || row.y >= stageBottom) return null;
  const gap = 6 * scale;
  const minW = options.minWidth ?? 200 * scale;
  const maxSideW = options.maxSideWidth ?? 400 * scale;
  const maxW = options.maxWidth ?? 520 * scale;
  const minH = Math.max(0, options.minHeight ?? 0);
  // A short 1-task stage may be shorter than one card while the scroll viewport has plenty of room.
  const sideBottom = stageBottom - top >= height ? stageBottom
    : Math.min(viewport.bottom, Math.max(stageBottom, top + height));
  const sideSpan = sideBottom - top;
  const leftEdge = Math.max(0, viewport.left ?? 0);
  const anchorX = options.columnX ?? row.x;
  const leftW = anchorX - gap - leftEdge;
  if (leftW >= minW && sideSpan > 0 && sideSpan >= minH) {
    const w = Math.min(maxSideW, leftW), h = Math.min(height, sideSpan);
    const y = Math.max(top, Math.min(row.y, sideBottom - h));
    return { x: anchorX - gap - w, y, w, h, side: 'left' };
  }
  const stageW = options.stageWidth ?? Math.max(row.x + row.w, viewport.right ?? 0);
  const rightEdge = viewport.right !== undefined ? Math.min(stageW, viewport.right) : stageW;
  const rightW = rightEdge - (row.x + row.w) - gap;
  if (rightW >= minW && sideSpan > 0 && sideSpan >= minH) {
    const w = Math.min(maxSideW, rightW), h = Math.min(height, sideSpan);
    const y = Math.max(top, Math.min(row.y, sideBottom - h));
    return { x: row.x + row.w + gap, y, w, h, side: 'right' };
  }
  const w = Math.min(maxW, row.w);
  if (w <= 0) return null;
  const vpBelow = Math.max(0, stageBottom - row.y - row.h - gap);
  const vpAbove = Math.max(0, row.y - gap - top);
  let clearBelow = vpBelow, clearAbove = vpAbove;
  if (Array.isArray(options.rows)) {
    for (const other of options.rows) {
      if (!other || other === row || (row.id && other.id === row.id) || !(other.h > 0)) continue;
      if (other.x + other.w <= row.x || other.x >= row.x + w) continue;
      if (other.y >= row.y + row.h) clearBelow = Math.min(clearBelow, Math.max(0, other.y - row.y - row.h - gap * 2));
      else if (other.y + other.h <= row.y) clearAbove = Math.min(clearAbove, Math.max(0, row.y - other.y - other.h - gap * 2));
    }
  }
  const canClear = clearBelow >= height || clearAbove >= height ||
    ((clearBelow > 0 || clearAbove > 0) && Math.max(clearBelow, clearAbove) >= minH && minH > 0);
  const below = canClear ? clearBelow : vpBelow;
  const above = canClear ? clearAbove : vpAbove;
  const up = below < height && (above >= height || above > below);
  const h = Math.min(height, up ? above : below);
  return h > 0 && h >= minH ? { x: row.x, y: up ? row.y - gap - h : row.y + row.h + gap,
    w, h, side: up ? 'above' : 'below' } : null;
}

export function cachedRemoteStates(text, now = Date.now()) {
  return parseRemoteStatesEnvelope(text, {
    nowMs: now,
    maxAgeMs: 10 * 60 * 1000,
    allowBareMap: false,
    strictStateArrays: true,
  });
}

// Pure geometry and state comparison. No host APIs.
export const pmId = name => `pm:${name || ''}`;
export const taskId = id => `task:${id}`;
export function boardFrame(width) {
  const w = Math.max(560, width), wide = w >= 1500;
  // Give up outer whitespace before introducing horizontal overflow at 560px.
  const inset = Math.min(wide ? 36 : 28, (w - 560) / 2);
  const feedWidth = wide ? 330 : 0, gap = wide ? 36 : 0;
  return { width: w, inset, wide, feedWidth, gap, graphWidth: w - inset * 2 - feedWidth - gap };
}

// `view`: the board's own state, by PM name: which ended lists are open (`open`), which show their
// abandoned tasks (`dropped`), and today ("YYYY-MM-DD") for their day headings.
export function fitBoard(state, width, height, fixedHeight, view = {}) {
  const frame = boardFrame(width);
  // The scale follows the folded board: an opened ended list adds height that scrolls.
  const folded = layout(state, frame.graphWidth, height, 1, frame.wide, { ...view, open: [] });
  const fixed = fixedHeight ?? (frame.wide ? 160 : 210 + Math.min(5, state.events.length) * 30);
  const scale = Math.max(.6, Math.min(1, (height - fixed) / folded.height));
  const same = scale === 1 && !view.open?.length;
  return { ...(same ? folded : layout(state, frame.graphWidth, height, scale, frame.wide, view)), frame, scale };
}

// ---- Bundles: one PM's tasks on the board ---------------------------------------

// Active tasks bundle by status, the one waiting for the user first; an unknown status (or none)
// follows in a bundle of its own. Reviewing and answered tasks stay in the Working ('in_progress')
// bundle, sorted post-gate -> review -> answered -> in_progress (newest updated first inside each).
// Ended tasks fold into one node; abandoned ones (and cancelled) hide behind it.
export const BUNDLES = ['blocked', 'in_progress', 'proposed', 'paused'];
export const ENDED = ['done', 'merged', 'released'];
export const DROPPED = ['abandoned', 'cancelled'];
const newestFirst = (a, b) => String(b.updated || '').localeCompare(String(a.updated || ''));
const bundleRank = status => BUNDLES.includes(status) ? BUNDLES.indexOf(status) : BUNDLES.length;
const workingSubRank = task => {
  if (isPostGateTask(task)) return 0;
  if (task?.status === 'review') return 1;
  if (task?.status === 'blocked' && task?.answered) return 2;
  return 3;
};

// Stable throughout: urgency then newest-first within Working, ledger order within other bundles,
// and among ended tasks of the same minute.
export function boardGroups(tasks) {
  const bundles = [], ended = [], dropped = [];
  for (const task of tasks) {
    if (ENDED.includes(task.status)) ended.push(task);
    else if (DROPPED.includes(task.status)) dropped.push(task);
    else {
      const rawStatus = task.status || '';
      const status = rawStatus === 'review' || (rawStatus === 'blocked' && task.answered) ? 'in_progress' : rawStatus;
      let bundle = bundles.find(b => b.status === status);
      if (!bundle) bundles.push(bundle = { status, tasks: [] });
      bundle.tasks.push(task);
    }
  }
  const working = bundles.find(b => b.status === 'in_progress');
  if (working) working.tasks.sort((a, b) => workingSubRank(a) - workingSubRank(b) || newestFirst(a, b));
  bundles.sort((a, b) => bundleRank(a.status) - bundleRank(b.status));
  return { bundles, ended: ended.sort(newestFirst), dropped: dropped.sort(newestFirst) };
}
// What an opened ended list shows: the ended tasks, and the abandoned ones only when asked.
export const endedList = ({ ended, dropped }, showDropped) =>
  showDropped ? [...ended, ...dropped].sort(newestFirst) : ended;

export const bundleLabel = (lang, status) =>
  ['blocked', 'review', 'in_progress', 'proposed'].includes(status) ? word(lang, `thread_${status}`) : label(lang, status);

const DAY = /^\d{4}-\d{2}-\d{2}/;
export function previousDay(day) {
  if (!DAY.test(String(day || ''))) return '';
  const [y, m, d] = day.slice(0, 10).split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d - 1)).toISOString().slice(0, 10);
}
// A newest-first list cut into days: today, yesterday, then each older date; the undated last.
export function endedDays(tasks, today, lang) {
  const days = [];
  for (const task of tasks) {
    const key = DAY.exec(String(task.updated || ''))?.[0] || '';
    if (days.at(-1)?.key !== key) days.push({ key, tasks: [], title: !key ? word(lang, 'earlier') :
      key === today ? word(lang, 'today') : key === previousDay(today) ? word(lang, 'yesterday', key.slice(5)) : key.slice(5) });
    days.at(-1).tasks.push(task);
  }
  return days;
}
// "HH:MM" on `day`, else "MM-DD HH:MM", from the ledger's "YYYY-MM-DD HH:MM".
export function endedTime(updated, day) {
  const text = String(updated || '');
  if (!DAY.test(text)) return '';
  return day && text.startsWith(day) ? text.slice(11, 16) : text.slice(5, 16);
}

export function layout(state, width = 980, _height = 640, scale = 1, wide = width >= 1300, view = {}) {
  const w = Math.max(560, width), rows = [], wires = [], guides = [], links = [], routes = {};
  const open = view.open || [], showDropped = view.dropped || [];
  // A board scoped to one project (scopeState) starts at its PM: there is no hub to wire from.
  const hub = !state.project;
  const you = { id: 'you', title: 'dudu', x: 0, y: 0, w: hub ? (wide ? 176 : 148) : 0, h: hub ? 148 : 0 };
  if (hub) rows.push(you);
  const groups = [...state.pms];
  for (const task of state.tasks) {
    if (!groups.some(p => (p.name || '') === (task.pm || ''))) groups.push({ name: task.pm || '',
      sourceName: task.sourcePm, machine: task.machine, project: '', status: 'offline' });
  }
  const fit = Math.min(1, (w - 560) / 420);
  const pw = wide ? 260 : 168 + Math.round(46 * fit);
  const px = hub ? you.w + (wide ? 150 : 20 + Math.round(64 * fit)) : 0;
  // Room between the PMs and the tasks: each bundle's trunk, then its fork into the rows.
  const reach = hub ? (wide ? 120 : 32 + Math.round(52 * fit)) : (wide ? 200 : 56 + Math.round(104 * fit));
  const tx = px + pw + reach, fork = tx - Math.min(44, Math.round(reach * .4));
  const rowHeight = wide ? 36 : 32, rowGap = 4, labelHeight = 18, bundleGap = 10, laneGap = wide ? 14 : 10;
  const endedHeight = rowHeight + 6, entryHeight = 26, dayHeight = 20;
  const machines = [...new Set(groups.map(p => p.machine || ''))].map((machine, i) => ({
    machine, number: i + 1, title: machine || word(state.lang, 'localMachine'),
  }));
  // Wrap machine chips inside the PM column; even long hostnames cannot
  // collide with the task heading. Positions use the same scale as the rows.
  let chipX = state.lang === 'zh' ? 54 : 82, chipY = 0;
  for (const machine of machines) {
    machine.label = `${machines.length > 1 ? machine.number + ' · ' : ''}${machine.title}`;
    machine.w = Math.min(pw, 16 + [...machine.label].reduce((n, c) => n + (c.codePointAt(0) > 255 ? 11 : 6.6), 0));
    if (chipX + machine.w > pw) { chipX = 0; chipY += 22; }
    machine.x = px + chipX; machine.y = chipY * scale; machine.h = 18 * scale;
    chipX += machine.w + 8;
  }
  const bodyTop = Math.max(28, chipY + 26);
  let y = bodyTop;
  for (const p of groups) {
    const pm = p.name || '', base = { pm, machine: p.machine };
    const parts = boardGroups(state.tasks.filter(t => (t.pm || '') === pm));
    const latest = [...state.events].reverse().find(e => e.pm === p.name);
    const pmRow = { ...p, id: pmId(p.name), type: 'pm', title: projectName(p) || word(state.lang, 'noPm'),
      machineNumber: machines.length > 1 ? machines.find(m => m.machine === (p.machine || '')).number : null,
      latest: eventText(latest, state.lang), x: px, y, w: pw, h: 48 };
    rows.push(pmRow);
    const top = y, anchors = [], link = (id, from, to, extra) => links.push({ id, owner: pmRow, from, to, ...extra });
    let bottom = y;
    for (const bundle of parts.bundles) {
      rows.push({ ...base, id: `label:${pm}:${bundle.status}`, type: 'label', status: bundle.status,
        title: bundleLabel(state.lang, bundle.status), count: bundle.tasks.length, x: tx + 2, y, w: w - tx - 2, h: labelHeight });
      y += labelHeight + 4;
      const members = bundle.tasks.map((t, i) => {
        const row = { ...t, task: t.id, id: taskId(t.id), type: 'task', first: i === 0, x: tx, y, w: w - tx, h: rowHeight };
        rows.push(row); y += rowHeight + rowGap;
        return row;
      });
      bottom = y - rowGap; y = bottom + bundleGap + 4;
      anchors.push(members[0].y + rowHeight / 2, members.at(-1).y + rowHeight / 2);
      if (members.length === 1) {
        link(members[0].id, pmRow, members[0]);
        routes[members[0].id] = [members[0].id];
        continue;
      }
      // One trunk from the PM to the bundle's fork, then a branch to each of its tasks.
      const middle = (members[0].y + members.at(-1).y + rowHeight) / 2, trunk = `trunk:${pm}:${bundle.status}`;
      const junction = { ...base, id: `junction:${pm}:${bundle.status}`, type: 'junction', status: bundle.status,
        members: members.map(r => r.id), x: fork - 3, y: middle - 3, w: 6, h: 6 };
      rows.push(junction);
      link(trunk, pmRow, junction, { members: junction.members });
      for (const row of members) {
        link(row.id, junction, row, { trunk });
        routes[row.id] = [trunk, row.id];
      }
    }
    if (parts.ended.length || parts.dropped.length) {
      const expanded = open.includes(pm), showing = showDropped.includes(pm);
      // One static line for all of them. "Ended N" never counts the abandoned ones.
      const node = { ...base, id: `ended:${pm}`, type: 'ended', count: parts.ended.length, dropped: parts.dropped.length,
        open: expanded, showDropped: showing, recent: parts.ended.slice(0, 3).map(t => t.title || t.sourceId || t.id),
        peek: parts.ended.slice(0, 6), x: tx, y, w: w - tx, h: endedHeight };
      rows.push(node);
      link(node.id, pmRow, node, { ended: true });
      for (const t of [...parts.ended, ...parts.dropped]) routes[taskId(t.id)] = [node.id];
      anchors.push(y + endedHeight / 2);
      y += endedHeight; bottom = y;
      const list = expanded ? endedList(parts, showing) : [];
      if (list.length) {
        // Opened in place under the node, by day, along one straight guide (not a wire per task).
        y += 8;
        for (const day of endedDays(list, view.today, state.lang)) {
          rows.push({ ...base, id: `day:${pm}:${day.key}`, type: 'day', title: day.title, x: tx + 34, y, w: w - tx - 34, h: dayHeight });
          y += dayHeight + 2;
          for (const t of day.tasks) {
            rows.push({ ...t, task: t.id, id: taskId(t.id), type: 'task', entry: true, time: endedTime(t.updated, day.key),
              x: tx + 26, y, w: w - tx - 26, h: entryHeight });
            y += entryHeight + 1;
          }
        }
        bottom = y - 1;
        guides.push({ ...base, id: `guide:${pm}`, x: tx + 18, y: node.y + endedHeight,
          h: bottom - entryHeight / 2 - node.y - endedHeight });
      }
    }
    // The PM sits at the middle of its folded rows; an opened list grows below without moving it.
    const middle = anchors.length ? (anchors[0] + anchors.at(-1)) / 2 : top + 24;
    pmRow.y = Math.max(top, middle - 24);
    y = Math.max(bottom, pmRow.y + pmRow.h) + laneGap;
  }
  const bodyBottom = Math.max(bodyTop + you.h, y - (groups.length ? laneGap : 0));
  const height = bodyBottom + 32;
  you.y = bodyTop + (bodyBottom - bodyTop - you.h) / 2;
  // Keep column positions/widths; only the hub's own width scales. Build
  // wires from these same rows so static curves and moving packets agree.
  for (const row of [...rows, ...guides]) { row.y *= scale; row.h *= scale; }
  you.w *= scale;
  const wire = (id, from, to, pm, extra) => {
    const a = [from.x + from.w, from.y + from.h / 2], b = [to.x, to.y + to.h / 2];
    const mx = (a[0] + b[0]) / 2;
    wires.push({ id, pm, from: from.id, to: to.id, points: [a, [mx, a[1]], [mx, b[1]], b], straight: a[1] === b[1], ...extra });
  };
  for (const pm of rows.filter(r => r.type === 'pm')) {
    if (hub) wire(pm.id, you, pm, pm.name || '');
    for (const { id, owner, from, to, ...extra } of links) if (owner === pm) wire(id, from, to, pm.name || '', extra);
  }
  return { rows, wires, guides, routes, machines, pmX: px, taskX: tx,
    bodyTop: bodyTop * scale, bodyBottom: bodyBottom * scale, width: w, height: height * scale };
}

export function pmColor(name) {
  const palette = ['ansi4', 'ansi5', 'ansi6', 'ansi3', 'ansi2', 'ansi1'];
  let hash = 0;
  for (const char of name || '') hash = (Math.imul(hash, 31) + char.codePointAt(0)) >>> 0;
  return palette[hash % palette.length];
}

// Unified overview/board counts using pm.py's definitions:
// - waiting ("等你"): claimed by an active PM, blocked and not answered (review does not count).
// - running ("在干活"): claimed by an active PM, in progress and terminal not offline.
// - unclaimed ("没人认领的阻塞"): blocked and not answered with no registered PM; tracked separately.
// Prefers `state.counts` (and per-PM `pm.counts`) from pm.py, falling back to folded tasks for older pm.py.
export function counts(state) {
  const pms = Array.isArray(state?.pms) ? state.pms : [];
  const activePms = pms.filter(p => !p?.archived);
  const allPmNames = new Set(pms.map(p => p?.name).filter(Boolean));
  const tasks = foldReviews(state?.tasks);
  const c = state?.counts;
  const hasStateCounts = Boolean(c && Number.isFinite(c.working) && Number.isFinite(c.waiting) && Number.isFinite(c.unclaimed_blocked));
  let running = 0, review = 0, waiting = 0, unclaimed = 0;
  const waitingByPm = [];
  for (const pm of activePms) {
    const pc = projectCounts(pm, tasks);
    running += pc.working;
    review += pc.review;
    waiting += pc.waiting;
    if (pc.waiting > 0) {
      waitingByPm.push({ name: projectName(pm) || word(state?.lang, 'unassigned'), count: pc.waiting });
    }
  }
  if (hasStateCounts) {
    running = c.working;
    waiting = c.waiting;
    review = Number.isFinite(c.review) ? c.review : review;
    unclaimed = c.unclaimed_blocked;
  } else {
    unclaimed = tasks.filter(t => (!t?.pm || !allPmNames.has(t.pm)) && t.status === 'blocked' && !t.answered).length;
  }
  const blocked = waiting;
  const conclusion = word(state?.lang, 'conclusion', waitingByPm.map(({ name, count }) => word(state?.lang, 'waitingForProject', name, count)));
  return { running, review, blocked, waiting, unclaimed, conclusion };
}

export function eventText(e, lang) {
  return !e ? '' : e.text || (e.kind === 'prompt' ? word(lang, 'prompt') : e.kind === 'reply' ? word(lang, 'reply') : '');
}
export function newEvents(previous, next) {
  if (!previous) return [];
  const seen = new Set(previous.events.map(e => e.key));
  return next.events.filter(e => !seen.has(e.key) && seen.add(e.key));
}
export function pointAt(points, u) {
  const v = 1 - u, c = [v*v*v, 3*v*v*u, 3*v*u*u, u*u*u];
  return { x: points.reduce((s,p,i) => s + c[i]*p[0], 0), y: points.reduce((s,p,i) => s + c[i]*p[1], 0) };
}

// A PM's activity never makes a different worker's wire active.
export function wireFlows(wire, rows) {
  // A bundle's trunk flows while any of its tasks does; the ended node's line never does.
  if (wire.members) return wire.members.some(id => wireFlows({ to: id }, rows));
  const target = rows.find(row => row.id === wire.to);
  if (!target || target.live !== 'working') return false;
  return target.type === 'pm' || (target.type === 'task' &&
    !['paused', 'proposed', 'done', 'merged', 'released', 'abandoned', 'cancelled'].includes(target.status));
}

// Arc-length resampling at 2px, retaining the residual between fine segments.
export function sampleWire(points) {
  const out = [{ ...pointAt(points, 0), distance: 0 }];
  let previous = out[0], remaining = 2, total = 0;
  for (let i = 1; i <= 600; i++) {
    const next = pointAt(points, i / 600);
    let distance = Math.hypot(next.x - previous.x, next.y - previous.y);
    total += distance;
    while (distance >= remaining) {
      const u = remaining / distance;
      previous = { x: previous.x + (next.x - previous.x) * u, y: previous.y + (next.y - previous.y) * u };
      out.push({ ...previous, distance: out.length * 2 });
      distance = Math.hypot(next.x - previous.x, next.y - previous.y);
      remaining = 2;
    }
    remaining -= distance;
    previous = next;
  }
  const end = { ...pointAt(points, 1), distance: total };
  if (total - out[out.length - 1].distance < 1e-6) out[out.length - 1] = end;
  else out.push(end); // Keep the exact endpoint, including the final <2px tail.
  return out;
}

export const PACKET_SPEED = 260; // px/s for every wire, in either direction.
export const PACKET_STEP = 24;

export function arcHops(samples, reverse = false) {
  const total = samples.at(-1)?.distance || 0;
  const at = distance => {
    if (distance <= 0) return { x: samples[0].x, y: samples[0].y };
    if (distance >= total) return { x: samples.at(-1).x, y: samples.at(-1).y };
    let lo = 0, hi = samples.length - 1;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (samples[mid].distance < distance) lo = mid;
      else hi = mid;
    }
    const a = samples[lo], b = samples[hi], u = (distance - a.distance) / (b.distance - a.distance);
    return { x: a.x + (b.x - a.x) * u, y: a.y + (b.y - a.y) * u };
  };
  const hops = [];
  for (let start = 0; start < total; start += PACKET_STEP) {
    const end = Math.min(total, start + PACKET_STEP), distance = end - start;
    hops.push({ from: at(reverse ? total - start : start), to: at(reverse ? total - end : end),
      distance, duration: distance / PACKET_SPEED * 1000 });
  }
  return hops;
}

// ---- The Projects page ------------------------------------------------------

export const PROJECT_NAME_MAX = 80;
export function validateProjectName(raw, lang = 'en', { pms = [], currentPm = '' } = {}) {
  const name = String(raw || '').trim();
  if (!name) return { ok: false, name: '', error: word(lang, 'renameEmpty') };
  if (/[\x00-\x1f\x7f]/.test(name)) return { ok: false, name, error: word(lang, 'renameControlChars') };
  if (name.length > PROJECT_NAME_MAX) return { ok: false, name, error: word(lang, 'renameTooLong') };
  const lower = name.toLowerCase();
  const selfName = typeof currentPm === 'string' ? currentPm : String(currentPm?.name || '');
  const list = Array.isArray(pms) ? pms : [];
  const dup = list.find(p => p && p.name !== selfName && projectName(p).toLowerCase() === lower);
  if (dup) return { ok: false, name, error: word(lang, 'renameDuplicate', name) };
  return { ok: true, name, error: '' };
}
export function renameArgv(script, pm, newName) {
  const target = typeof pm === 'string' ? pm : (pm?.repo || pm?.sourceName || pm?.name || projectName(pm));
  return [script, 'project', 'rename', String(target), String(newName || '').trim()];
}

// What a board shows: one project's PM, threads and events (`project`: its PM's name), or every
// project that is not archived. Tasks no PM owns stay on the all-projects board.
export function scopeState(state, project = '') {
  const keep = project ? pm => pm.name === project : pm => !pm.archived;
  const pms = state.pms.filter(keep), shown = new Set(pms.map(pm => pm.name));
  const hidden = new Set(state.pms.filter(pm => !keep(pm)).map(pm => pm.name));
  const mine = pm => project ? shown.has(pm) : !hidden.has(pm);
  const tasks = state.tasks.filter(t => mine(t.pm));
  const events = state.events.filter(e => mine(e.pm));
  const out = { ...state, project, pms, tasks, events };
  if (project) {
    if (pms.length === 1 && pms[0]?.counts && typeof pms[0].counts === 'object') {
      out.counts = { projects: 1, ...projectCounts(pms[0], tasks), unclaimed_blocked: 0 };
    } else {
      delete out.counts;
    }
  }
  return out;
}

const OPEN = ['blocked', 'in_progress', 'review', 'proposed'];
// The card's quiet numbers, most urgent first, without the zeros.
export const COUNT_ORDER = ['waiting', 'working', 'review', 'proposed', 'merged_today'];
export const countChips = counts => COUNT_ORDER.filter(k => counts[k] > 0).map(k => [k, counts[k]]);

// The cards of the Projects page from a merged state (mergeStates): those in work, most recently
// active first, and the archived ones, newest archive first. `lines`: {pm name: lastPmLine(...)}.
export function projectCards(state, lines = {}, today = '') {
  const cards = state.pms.map(pm => ({
    key: pm.name, sourceName: pm.sourceName || pm.name || '', slug: pm.slug || '',
    name: projectName(pm), repo: pm.repo || '',
    folders: Array.isArray(pm.folders) ? pm.folders : [],
    spaceId: pm.space_id || '', spaceName: pm.space_name || '',
    machine: pm.machine || '', status: pm.status || '',
    agent: agentName(pm.agent), archived: pm.archived || null, counts: projectCounts(pm, state.tasks, today),
    ...(!pm.archived && pm.lost && typeof pm.lost === 'object' ? { lost: pm.lost } : {}),
    ...(!pm.archived && pm.undelivered && typeof pm.undelivered === 'object' ? { undelivered: pm.undelivered } : {}),
    at: lastEventAt(state.events, pm.name), line: lines[pm.name] || [],
    paused: state.tasks.filter(t => (t.pm || '') === pm.name && t.status === 'paused').map(t => t.title || t.sourceId || t.id),
  }));
  return { active: cards.filter(c => !c.archived).sort((a, b) => b.at - a.at || a.name.localeCompare(b.name)),
    archived: cards.filter(c => c.archived).sort((a, b) => String(b.archived).localeCompare(String(a.archived))) };
}
// Blocked tasks with no registered PM: not counted in "waiting for you", shown separately in the overview.
export function unclaimedBlocked(state) {
  const pmNames = new Set((Array.isArray(state?.pms) ? state.pms : []).map(p => p?.name).filter(Boolean));
  const tasks = foldReviews(state?.tasks).filter(t => (!t?.pm || !pmNames.has(t.pm)) && t.status === 'blocked' && !t.answered);
  const count = Number.isFinite(state?.counts?.unclaimed_blocked) ? state.counts.unclaimed_blocked : tasks.length;
  return { count, tasks };
}
export function pageTotals(cards, state = null) {
  const c = state?.counts;
  const projects = Number.isFinite(c?.projects) ? c.projects : cards.length;
  const working = Number.isFinite(c?.working) ? c.working : cards.reduce((n, card) => n + card.counts.working, 0);
  const waiting = Number.isFinite(c?.waiting) ? c.waiting : cards.reduce((n, card) => n + card.counts.waiting, 0);
  return state ? { projects, working, waiting, unclaimed: unclaimedBlocked(state).count } : { projects, working, waiting };
}

// The PM's newest words in a conversation log (JSON lines): the first line of its last `pm` event,
// as text and link pieces ([title](thread:id) keeps its title), without markdown marks.
export function lastPmLine(text) {
  let last = '';
  for (const line of String(text || '').split('\n')) {
    try { const e = JSON.parse(line); if (e?.type === 'pm' && typeof e.text === 'string' && e.text.trim()) last = e.text; }
    catch (_) { /* not an event */ }
  }
  const first = last.split('\n').map(l => l.trim()).find(Boolean) || '';
  const plain = s => s.replace(/\*\*|__|`/g, '').replace(/^[-*>#]+\s*/, '');
  const pieces = [], links = /\[([^\]]+)\]\(([^)]+)\)/g;
  let at = 0, m;
  while ((m = links.exec(first))) {
    if (m.index > at) pieces.push({ text: plain(first.slice(at, m.index)) });
    pieces.push({ text: plain(m[1]), link: m[2] });
    at = m.index + m[0].length;
  }
  if (at < first.length) pieces.push({ text: plain(first.slice(at)) });
  return pieces.filter(p => p.text);
}

// The threads archiving pauses: a project's open ones, those waiting for the user first; a review
// thread goes with the task it reviews (foldReviews).
export function archiveThreads(state, pm) {
  return foldReviews(state.tasks).filter(t => (t.pm || '') === pm && OPEN.includes(t.status))
    .sort((a, b) => OPEN.indexOf(a.status) - OPEN.indexOf(b.status));
}

// ---- New project --------------------------------------------------------------

export const KINDS = ['claude', 'agy', 'codex', 'pi'];
// Open work the ledger already keeps under this project name or any linked folder: the new PM takes it over.
export function ledgerOpen(state, name, repoOrFolders = '') {
  const folderList = Array.isArray(repoOrFolders)
    ? repoOrFolders.map(f => typeof f === 'string' ? f : f?.path || '')
    : [repoOrFolders];
  const keys = new Set([name, ...folderList.map(folderName)].map(v => String(v || '').trim().toLowerCase()).filter(Boolean));
  return keys.size ? state.tasks.filter(t => [...OPEN, 'paused'].includes(t.status) && keys.has(String(t.project || '').toLowerCase())) : [];
}
export const LOCAL_GIT_PROBE_SH = [
  'p="$1"',
  'if [ -d "$p" ]; then',
  '  resolved=$(cd "$p" 2>/dev/null && pwd -P) || resolved="$p"',
  '  is_git=0; branch=""',
  '  if command -v git >/dev/null 2>&1 && git -C "$resolved" rev-parse --is-inside-work-tree >/dev/null 2>&1; then',
  '    is_git=1; branch=$(git -C "$resolved" symbolic-ref --short HEAD 2>/dev/null || git -C "$resolved" rev-parse --short HEAD 2>/dev/null || true)',
  '  fi',
  '  printf "DIR\\t1\\t%s\\t%s\\t%s\\t%s\\n" "$p" "$resolved" "$is_git" "$branch"',
  'else',
  '  printf "DIR\\t0\\t%s\\t%s\\t0\\t\\n" "$p" "$p"',
  'fi',
].join('\n');
export function normalizeMachines(rawListing) {
  const arr = Array.isArray(rawListing) ? rawListing : Array.isArray(rawListing?.machines) ? rawListing.machines : [];
  const seen = new Set();
  const out = [];
  for (const m of arr) {
    const name = typeof m?.name === 'string' ? m.name.trim() : '';
    if (!name || seen.has(name)) continue;
    seen.add(name);
    const state = String(m?.state || 'unreachable');
    out.push({ name, state, connected: state === 'connected', sinceMs: m?.since_ms ?? null });
  }
  return out.sort((a, b) => Number(b.connected) - Number(a.connected) || a.name.localeCompare(b.name));
}
export function initialMachineForDialog(machines, activeSpaces = []) {
  const active = (Array.isArray(activeSpaces) ? activeSpaces : []).find(s => s?.active);
  const m = active?.machine ? String(active.machine) : '';
  if (m && (Array.isArray(machines) ? machines : []).some(item => item?.name === m && item?.connected)) return m;
  return '';
}
export function disambiguateFolderAlias(path, existing = []) {
  const norm = String(path || '').replace(/\/+$/, '');
  const parts = norm.split('/').filter(Boolean);
  const base = parts.at(-1) || 'folder';
  const taken = new Set((Array.isArray(existing) ? existing : []).map(a => String(a || '').toLowerCase()).filter(Boolean));
  if (!taken.has(base.toLowerCase())) return base;
  const parent = parts.length >= 2 ? parts.at(-2) : '';
  if (parent) {
    const cand = `${parent}-${base}`;
    if (!taken.has(cand.toLowerCase())) return cand;
  }
  let n = 2;
  while (taken.has(`${base}-${n}`.toLowerCase())) n++;
  return `${base}-${n}`;
}
export function addFolderEntry(folders, entry) {
  const list = Array.isArray(folders) ? folders : [];
  const rawPath = typeof entry === 'string' ? entry : entry?.path || '';
  const normPath = String(rawPath).trim().replace(/\/+$/, '') || (rawPath.startsWith('/') ? '/' : '');
  if (!normPath) return list;
  if (list.some(f => String(f?.path || '').replace(/\/+$/, '') === normPath)) return list;
  const alias = (typeof entry === 'object' && entry?.alias) ? String(entry.alias).trim()
    : disambiguateFolderAlias(normPath, list.map(f => f.alias));
  return [...list, {
    path: normPath,
    alias,
    git: Boolean(typeof entry === 'object' ? entry?.git : false),
    branch: typeof entry === 'object' ? String(entry?.branch || '') : '',
  }];
}
export function removeFolderEntry(folders, path) {
  const target = String(path || '').replace(/\/+$/, '');
  return (Array.isArray(folders) ? folders : []).filter(f => String(f?.path || '').replace(/\/+$/, '') !== target);
}
export function canSubmitNewProject(form, { busy = false, remoteReady = true } = {}) {
  if (busy) return false;
  if (form?.machine && !remoteReady) return false;
  return Boolean(String(form?.name || '').trim());
}
// What the form runs: pm.py start for 0..N equal folders, name, and agent kind (1:1 Space, no --space).
export function startArgv(script, form, { noAppSpace = false, json = false } = {}) {
  const folderList = Array.isArray(form?.folders)
    ? form.folders.map(f => String(typeof f === 'string' ? f : f?.path || '').trim()).filter(Boolean)
    : (form?.repo ? [String(form.repo).trim()] : []);
  const effName = String(form?.name || '').trim() || folderName(folderList[0]);
  const argv = [script, 'start'];
  for (const p of folderList) argv.push('--folder', p);
  if (effName) argv.push('--name', effName);
  argv.push('--kind', form?.kind || 'claude');
  if (noAppSpace) argv.push('--no-app-space');
  if (json) argv.push('--json');
  return argv;
}
export function stripMachinePrefix(id, machine = '') {
  const s = String(id || '');
  return machine && s.startsWith(`${machine}/`) ? s.slice(machine.length + 1) : s;
}
export function qualifyForMachine(id, machine = '') {
  const s = String(id || '');
  if (!s || !machine) return s;
  return s.startsWith(`${machine}/`) ? s : `${machine}/${s}`;
}
export function shouldCloseSpaceAfterArchive({ machine = '', spaceId = '', pmTerminal = '', spaces = [], terminals = [] } = {}) {
  const list = Array.isArray(spaces) ? spaces : [];
  const terms = Array.isArray(terminals) ? terminals : [];
  const qSpace = qualifyForMachine(spaceId, machine);
  const qPm = qualifyForMachine(pmTerminal, machine);
  const sp = (qSpace && list.find(s => s?.id === qSpace))
    || (qPm && list.find(s => Array.isArray(s?.tabs) && s.tabs.some(tab => Array.isArray(tab?.terminals) && tab.terminals.some(t => t?.terminal === qPm))));
  if (!sp?.id || !Array.isArray(sp.tabs)) return { close: false, spaceId: sp?.id || '' };
  const termByAddr = new Map(terms.filter(t => t?.address).map(t => [t.address, t]));
  for (const tab of sp.tabs) {
    if (!tab || typeof tab !== 'object' || !Array.isArray(tab.terminals)) {
      return { close: false, spaceId: sp.id };
    }
    const tabTerms = tab.terminals;
    if (typeof tab.panes === 'number' && tab.panes > tabTerms.length) return { close: false, spaceId: sp.id };
    for (const t of tabTerms) {
      const addr = qualifyForMachine(t?.terminal || '', machine);
      if (!addr) return { close: false, spaceId: sp.id };
      if (qPm && addr === qPm) continue;
      const info = termByAddr.get(addr);
      if (!info) return { close: false, spaceId: sp.id };
      if (info.state === 'finished') continue;
      if (machine) return { close: false, spaceId: sp.id };
      if (info.state !== 'live') return { close: false, spaceId: sp.id };
      const isIdleShell = Boolean(info.program?.shell) && info.status !== 'working';
      if (!isIdleShell) return { close: false, spaceId: sp.id };
    }
  }
  return { close: true, spaceId: sp.id };
}
export function resolveRestoreSpace({ machine = '', spaceId = '', spaces = [] } = {}) {
  const qSpace = qualifyForMachine(spaceId, machine);
  if (!qSpace) return { reuse: false, qualifiedSpaceId: '' };
  const exists = (Array.isArray(spaces) ? spaces : []).some(s => s?.id === qSpace);
  return exists ? { reuse: true, qualifiedSpaceId: qSpace } : { reuse: false, qualifiedSpaceId: '' };
}

// ---- Esc ----------------------------------------------------------------------

// Esc goes back one layer, one layer a press (page = shared('pm-dash')): a task's hover card (or the
// ended node's preview) closes first; then the opened ended lists fold; then one project's board goes
// back to that project's conversation, the archived projects back to the list, and the Projects page
// (list or board) back to the page it covered, as a second Projects click does ('back', which pm-nav decides). A dialog over the page has the keyboard and
// closes itself. Only while the stage shows this page (shown); otherwise null, and the key goes on.
export function escapeTarget(shown, page, { hoverCard = false, ended = false, tokens = false } = {}) {
  if (!shown) return null;
  if (hoverCard) return { hoverCard: true };
  // Only a board on screen has ended lists or token shelf to fold: the list and archived pages go on.
  if (ended && (page?.project || page?.view === 'board')) return { ended: true };
  if (tokens && (page?.project || page?.view === 'board')) return { tokens: true };
  if (page?.project) return { project: page.project };
  if (page?.view === 'archived') return { view: 'list' };
  return { back: true };
}

// ---- Board Token Analytics helpers (pure JS, zero host APIs) -------------------------------

export const TOKENS_EXPANDED_KEY = 'pm-dash.tokens.expanded';
export const TOKEN_RANGES = ['today', '7d', '30d', 'all'];
export const TOKEN_METRICS = ['tokens', 'cost', 'requests'];
export const TOKEN_DIMS = ['model', 'task', 'agent'];
export const TOKEN_AGENTS = ['all', 'claude', 'agy', 'codex', 'pi'];
export const RUNTIME_ORDER = ['claude', 'agy', 'codex', 'pi'];

export function readTokensExpanded(storage) {
  try {
    return storage?.getItem?.(TOKENS_EXPANDED_KEY) === '1';
  } catch (_) {
    return false;
  }
}

export function writeTokensExpanded(storage, expanded) {
  try {
    storage?.setItem?.(TOKENS_EXPANDED_KEY, expanded ? '1' : '0');
  } catch (_) { /* Ignore unavailable storage. */ }
}

export function parseTokenAnalytics(text) {
  try {
    const data = JSON.parse(text);
    if (!data || typeof data !== 'object' || data.version !== 1 || !data.projects || typeof data.projects !== 'object') {
      return null;
    }
    return data;
  } catch (_) {
    return null;
  }
}

export function formatTokens(n) {
  const v = Number(n) || 0;
  if (v <= 0) return '0';
  if (v >= 1_000_000_000) return `${(v / 1_000_000_000).toFixed(2)}B`;
  if (v >= 1_000_000) return `${(v / 1_000_000).toFixed(1)}M`;
  if (v >= 1_000) return `${(v / 1_000).toFixed(1)}K`;
  return String(Math.round(v));
}

export function formatCompactInt(n) {
  const v = Math.round(Number(n) || 0);
  return String(v).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}

export function formatUsd(n, { decimals = 2 } = {}) {
  const v = Number(n) || 0;
  if (v <= 0) return '$0.00';
  if (v < 0.01) return '<$0.01';
  const [intPart, decPart] = v.toFixed(decimals).split('.');
  const formattedInt = intPart.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return decPart !== undefined ? `$${formattedInt}.${decPart}` : `$${formattedInt}`;
}

export function formatPct(ratio, decimals = 1) {
  const r = Math.max(0, Math.min(1, Number(ratio) || 0));
  return `${(r * 100).toFixed(decimals)}%`;
}

export function selectTokenScope(data, scope = '', pms = []) {
  const projects = data?.projects;
  if (!projects || typeof projects !== 'object') return null;
  if (!scope) {
    return {
      key: '__all__',
      label: '',
      ranges: projects.__all__?.ranges || null,
      scanMs: Number(data?.scan_ms) || 0,
    };
  }
  const pmObj = Array.isArray(pms) ? pms.find(p => p?.name === scope || p?.sourceName === scope) : null;
  const candidates = [
    scope,
    scope.replace(/^pm-/, ''),
    pmObj?.sourceName,
    pmObj?.sourceName?.replace(/^pm-/, ''),
    pmObj?.display_name,
    pmObj?.space_name,
    pmObj?.project,
    folderName(pmObj?.repo),
  ].filter(Boolean);
  for (const cand of candidates) {
    const lower = String(cand).toLowerCase();
    for (const [slug, entry] of Object.entries(projects)) {
      if (slug === '__all__') continue;
      if (slug.toLowerCase() === lower || String(entry?.pm_name || '').toLowerCase() === lower ||
          String(entry?.project || '').toLowerCase() === lower) {
        return {
          key: slug,
          label: (pmObj ? projectName(pmObj) : '') || entry?.project || slug,
          ranges: entry?.ranges || null,
          scanMs: Number(data?.scan_ms) || 0,
        };
      }
    }
  }
  // Scope has no recorded usage yet: return empty range structure instead of falling back to __all__.
  return {
    key: scope,
    label: (pmObj ? projectName(pmObj) : '') || scope.replace(/^pm-/, ''),
    ranges: null,
    scanMs: Number(data?.scan_ms) || 0,
  };
}

function emptyPmSummary() {
  return {
    total_tokens: 0, input_tokens: 0, output_tokens: 0, cache_read_tokens: 0, cache_write_tokens: 0,
    prompt_tokens: 0, requests: 0, errors: 0, sessions: 0, cost_usd: 0, cache_savings_usd: 0,
    cache_hit_rate: 0, share: 0, agents: [], models: [], by_agent: {},
  };
}

function emptySlice(range = 'today') {
  return {
    range,
    bucket_mode: range === 'today' ? 'hour' : 'day',
    kpi: {
      total_tokens: 0, input_tokens: 0, output_tokens: 0, cache_read_tokens: 0, cache_write_tokens: 0,
      prompt_tokens: 0, requests: 0, errors: 0, tasks: 0, sessions: 0,
      cost_usd: 0, cache_savings_usd: 0, cache_hit_rate: 0,
      pm_tokens: 0, pm_cost_usd: 0, pm_requests: 0, pm_sessions: 0,
      by_agent_hit_rate: {}, by_agent_requests: {},
    },
    pm: emptyPmSummary(),
    buckets: [],
    by_model: [],
    by_task: [],
    by_agent: RUNTIME_ORDER.map(a => ({
      agent: a,
      label: { claude: 'Claude Code', agy: 'Antigravity (agy)', codex: 'Codex CLI', pi: 'pi Agent' }[a],
      requests: 0, errors: 0, sessions: 0, tasks: 0,
      total_tokens: 0, input_tokens: 0, output_tokens: 0, cache_read_tokens: 0, cache_write_tokens: 0,
      cache_write_available: a !== 'agy', cache_hit_rate: 0, cost_usd: 0, cache_savings_usd: 0,
      pm_tokens: 0, pm_cost_usd: 0, pm_requests: 0, pm_sessions: 0,
    })),
  };
}

export function isAdhocTokenRow(row) {
  if (!row || typeof row !== 'object') return false;
  return row.status === 'adhoc'
    || row.task_status === 'adhoc'
    || String(row.id || '').startsWith('other:')
    || String(row.task_id || '').startsWith('other:');
}

export function selectBreakdownRows(rows = [], dim = 'task', limit = 6) {
  const list = Array.isArray(rows) ? rows : [];
  if (dim === 'agent') return list.slice(0, 4);
  if (dim !== 'task' || list.length <= limit) return list.slice(0, limit);
  const top = list.slice(0, limit);
  const topIds = new Set(top.map(r => r?.id));
  const extraPm = list.slice(limit).filter(r => r?.role === 'pm' && ((r.total_tokens || 0) > 0 || (r.requests || 0) > 0) && !topIds.has(r.id));
  if (!extraPm.length) return top;
  const keepNonPm = Math.max(0, limit - extraPm.length);
  const kept = [];
  for (const r of top) {
    if (r?.role === 'pm' || kept.filter(x => x?.role !== 'pm').length < keepNonPm) kept.push(r);
  }
  return [...kept, ...extraPm];
}

export function sparklineBars(buckets = [], count = 12) {
  const list = Array.isArray(buckets) ? buckets : [];
  if (!list.length) return Array.from({ length: count }, () => 0);
  // Pick the most recent `count` active-window buckets (or compress evenly if > count).
  const activeEnd = list.reduce((last, b, idx) => ((Number(b?.total_tokens) || 0) > 0 ? idx : last), -1);
  let slice;
  if (list.length <= count) {
    slice = list;
  } else if (activeEnd >= 0) {
    const start = Math.max(0, Math.min(list.length - count, activeEnd - count + 1));
    slice = list.slice(start, start + count);
  } else {
    slice = list.slice(-count);
  }
  const vals = slice.map(b => Number(b?.total_tokens) || 0);
  const peak = Math.max(1, ...vals);
  const ratios = vals.map(v => (v > 0 ? Math.max(0.14, v / peak) : 0));
  while (ratios.length < count) ratios.unshift(0);
  return ratios;
}

export function filterTokenSlice(rawSlice, { agent = 'all', metric = 'tokens', dim = 'task' } = {}) {
  const base = rawSlice && typeof rawSlice === 'object' ? rawSlice : emptySlice();
  const baseKpi = base.kpi || emptySlice().kpi;
  const activeAgent = RUNTIME_ORDER.includes(agent) ? agent : 'all';

  let kpi;
  let pm;
  if (activeAgent === 'all') {
    kpi = { ...baseKpi };
    if (base.pm && typeof base.pm === 'object') {
      pm = { ...emptyPmSummary(), ...base.pm };
    } else {
      // Backwards-compatible derivation from by_task when reading pre-pm cached JSON
      const pmRows = (base.by_task || []).filter(r => r?.role === 'pm');
      const pmTok = pmRows.reduce((s, r) => s + (Number(r.total_tokens) || 0), 0);
      const pmCost = pmRows.reduce((s, r) => s + (Number(r.cost_usd) || 0), 0);
      const pmReqs = pmRows.reduce((s, r) => s + (Number(r.requests) || 0), 0);
      pm = {
        ...emptyPmSummary(),
        total_tokens: pmTok,
        cost_usd: pmCost,
        requests: pmReqs,
        share: (kpi.total_tokens || 0) > 0 ? pmTok / kpi.total_tokens : 0,
      };
    }
  } else {
    const agRow = (base.by_agent || []).find(a => a.agent === activeAgent) || emptySlice().by_agent.find(a => a.agent === activeAgent);
    const promptTok = (agRow.input_tokens || 0) + (agRow.cache_read_tokens || 0) + (agRow.cache_write_tokens || 0);
    const pmAg = base.pm?.by_agent?.[activeAgent];
    const pmTok = pmAg ? (Number(pmAg.total_tokens) || 0) : (Number(agRow.pm_tokens) || 0);
    const pmCost = pmAg ? (Number(pmAg.cost_usd) || 0) : (Number(agRow.pm_cost_usd) || 0);
    const pmReqs = pmAg ? (Number(pmAg.requests) || 0) : (Number(agRow.pm_requests) || 0);
    const pmSess = pmAg ? (Number(pmAg.sessions) || 0) : (Number(agRow.pm_sessions) || 0);
    kpi = {
      total_tokens: agRow.total_tokens || 0,
      input_tokens: agRow.input_tokens || 0,
      output_tokens: agRow.output_tokens || 0,
      cache_read_tokens: agRow.cache_read_tokens || 0,
      cache_write_tokens: agRow.cache_write_tokens || 0,
      prompt_tokens: promptTok,
      requests: agRow.requests || 0,
      errors: agRow.errors || 0,
      tasks: agRow.tasks || 0,
      sessions: agRow.sessions || 0,
      cost_usd: agRow.cost_usd || 0,
      cache_savings_usd: agRow.cache_savings_usd || 0,
      cache_hit_rate: agRow.cache_hit_rate || 0,
      pm_tokens: pmTok,
      pm_cost_usd: pmCost,
      pm_requests: pmReqs,
      pm_sessions: pmSess,
      by_agent_hit_rate: agRow.cache_hit_rate ? { [activeAgent]: agRow.cache_hit_rate } : {},
      by_agent_requests: agRow.requests ? { [activeAgent]: agRow.requests } : {},
    };
    pm = {
      ...emptyPmSummary(),
      ...(pmAg || {}),
      total_tokens: pmTok,
      cost_usd: pmCost,
      requests: pmReqs,
      sessions: pmSess,
      share: kpi.total_tokens > 0 ? pmTok / kpi.total_tokens : 0,
      agents: pmTok > 0 ? [activeAgent] : [],
      models: Array.isArray(pmAg?.models) ? pmAg.models : [],
    };
  }

  const rawBuckets = Array.isArray(base.buckets) ? base.buckets : [];
  const metricField = metric === 'cost' ? 'by_agent_cost' : metric === 'requests' ? 'by_agent_requests' : 'by_agent_tokens';
  const metricScalar = metric === 'cost' ? 'cost_usd' : metric === 'requests' ? 'requests' : 'total_tokens';
  const buckets = rawBuckets.map(b => {
    const map = b[metricField] || {};
    const agents = activeAgent === 'all' ? RUNTIME_ORDER : [activeAgent];
    let val = 0;
    const segments = [];
    for (const a of agents) {
      const av = Number(map[a]) || 0;
      if (av <= 0) continue;
      if (a === 'claude') {
        const advVal = metric === 'cost' ? (Number(b.advisor_cost) || 0)
          : metric === 'tokens' ? (Number(b.advisor_tokens) || 0) : 0;
        const advPart = Math.min(av, Math.max(0, advVal));
        const mainPart = Math.max(0, av - advPart);
        if (mainPart > 0) segments.push({ key: 'claude', value: mainPart });
        if (advPart > 0) segments.push({ key: 'fable', value: advPart });
      } else {
        segments.push({ key: a, value: av });
      }
      val += av;
    }
    if (activeAgent === 'all' && val === 0 && Number(b[metricScalar]) > 0) {
      val = Number(b[metricScalar]) || 0;
      segments.push({ key: 'claude', value: val });
    }
    return {
      key: b.key,
      label: b.label,
      value: val,
      total_tokens: activeAgent === 'all' ? (Number(b.total_tokens) || 0) : (Number(b.by_agent_tokens?.[activeAgent]) || 0),
      cost_usd: activeAgent === 'all' ? (Number(b.cost_usd) || 0) : (Number(b.by_agent_cost?.[activeAgent]) || 0),
      requests: activeAgent === 'all' ? (Number(b.requests) || 0) : (Number(b.by_agent_requests?.[activeAgent]) || 0),
      by_agent_tokens: b.by_agent_tokens || {},
      by_agent_cost: b.by_agent_cost || {},
      by_agent_requests: b.by_agent_requests || {},
      segments,
    };
  });
  const maxBucket = Math.max(0, ...buckets.map(b => b.value));
  const peakBucket = buckets.reduce((best, b) => (b.value > (best?.value || 0) ? b : best), null);

  let rows = [];
  if (dim === 'model') {
    rows = (base.by_model || [])
      .filter(m => activeAgent === 'all' || m.agent === activeAgent)
      .slice()
      .sort((a, b) => (metric === 'cost' ? b.cost_usd - a.cost_usd : metric === 'requests' ? b.requests - a.requests : b.total_tokens - a.total_tokens));
  } else if (dim === 'agent') {
    rows = (base.by_agent || [])
      .filter(a => activeAgent === 'all' || a.agent === activeAgent)
      .slice();
  } else {
    rows = (base.by_task || [])
      .map(t => {
        if (activeAgent === 'all') return t;
        const tok = Number(t.by_agent?.[activeAgent]) || 0;
        const cost = Number(t.by_agent_cost?.[activeAgent]) || 0;
        const reqs = Number(t.by_agent_requests?.[activeAgent]) || 0;
        if (tok <= 0 && reqs <= 0) return null;
        const io = t.by_agent_io?.[activeAgent];
        return {
          ...t,
          total_tokens: tok,
          cost_usd: cost,
          requests: reqs,
          input_tokens: io ? (Number(io.input_tokens) || 0) : 0,
          output_tokens: io ? (Number(io.output_tokens) || 0) : 0,
          cache_read_tokens: io ? (Number(io.cache_read_tokens) || 0) : 0,
          cache_write_tokens: io ? (Number(io.cache_write_tokens) || 0) : 0,
          models: Array.isArray(io?.models) && io.models.length ? io.models : t.models,
          agents: [activeAgent],
          work_tokens: tok,
          review_tokens: 0,
          share: kpi.total_tokens > 0 ? tok / kpi.total_tokens : 0,
        };
      })
      .filter(Boolean)
      .sort((a, b) => (metric === 'cost' ? b.cost_usd - a.cost_usd : metric === 'requests' ? b.requests - a.requests : b.total_tokens - a.total_tokens));
  }

  return {
    range: base.range || 'today',
    bucketMode: base.bucket_mode || 'hour',
    kpi,
    pm,
    buckets,
    maxBucket,
    peakBucket,
    rows,
  };
}
