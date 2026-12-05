// Pure UI builders for No Workspace / QuickSession view in pm-project.
// Zero direct imports from gpui-kit/gpui-base/herdr so Node tests can import directly.

import {
  word, withAlpha, isDarkTheme, tonalSurfaces, solidText,
  clock, shortPath, formatBytes, contextShort,
  splitQuotedMessage, quotePreviewLine, quoteCardPreview, quoteScopeTip, composerEnterAction,
  markdownChunks, codeChunks, isPreviewableImage,
} from './model.js';
import {
  quickEngineBadge, quickMachineLabel, formatQuickQuestionReply,
} from './quick.js';

function statusToneColor(status, t) {
  if (status === 'blocked') return t.blocked;
  if (status === 'working') return t.working ?? t.ansi2 ?? t.accent;
  if (status === 'idle') return t.dim;
  return t.dim;
}

function quickStatusMark(status, t, ui, size = 7) {
  if (status === 'working') {
    return ui.svg(ui.SPINNER).size(size + 5).flex_none().text_color(t.working ?? t.ansi2 ?? t.accent).spin(900);
  }
  const dot = ui.div().flex_none().size(size).rounded_full();
  if (status === 'blocked') return dot.bg(t.blocked);
  if (status === 'archived') return dot.border(1.5).border_color(t.dim);
  return dot.border(1.5).border_color(t.idle ?? t.dim);
}

/**
 * Render the top header bar for No Workspace mode (shared by split headerOnly & standalone mode).
 */
export function renderQuickHeaderBar(data, actions, t, ui, { standalone = true, keyFocus = null } = {}) {
  const { div, svg, h_flex, icon, withTip, keepPress, windowControls, SPINNER } = ui;
  const lang = data.lang || 'en';
  const surf = tonalSurfaces(t);
  const stop = (_e, cx) => cx?.stop_propagation?.();
  const wrapPress = el => (keepPress && keyFocus ? keepPress(el, keyFocus) : el.on_mouse_down('left', stop));
  const tipWrap = (key, el, tip, opts = {}) => (
    standalone && withTip
      ? withTip(key, el, tip, t, { placement: 'below-right', ...opts })
      : (tip ? el.tooltip(tip) : el)
  );
  const hdrBtn = (id, iconName, tip, action, { active = false, danger = false, disabled = false, size = 15 } = {}) => {
    const btn = h_flex().id(id).size(30).flex_none().rounded(8).items_center().justify_center()
      .text_color(active ? t.foreground : (danger ? t.muted : t.muted))
      .accessibility_label(tip)
      .when(active, el => el.bg(surf.chipOpen).text_color(t.accent))
      .when(!disabled && action, el => el.cursor_pointer().hover(s => s
        .bg(danger ? withAlpha(t.blocked, .15) : t.hover)
        .text_color(danger ? t.blocked : t.foreground))
        .on_click((_e, cx) => { cx?.stop_propagation?.(); action(cx); }))
      .when(disabled || !action, el => el.opacity(.4))
      .child(icon(iconName, size));
    return tipWrap(id, wrapPress(btn), tip, { placement: 'below-right' });
  };

  const cur = data.activeSession || null;
  const isNew = Boolean(data.newMode || !cur);
  const base = h_flex().id('pm-quick-header-bar');
  const bar = (standalone
    ? base.h(56).flex_none()
    : base.size_full().bg(t.canvas).text_size(14).text_color(t.foreground))
    .pl(24).pr(14).gap(10).items_center();

  const titleEl = h_flex().min_w(0).gap(8).items_center()
    .child(svg('mods/pm-project/quick.svg').size(16).flex_none().text_color(cur ? statusToneColor(cur.status, t) : t.muted))
    .child(div().id('quick-header-title').min_w(0).truncate().text_size(15).font_semibold().text_color(t.foreground)
      .child(isNew ? word(lang, 'quickNewTitle') : cur.title))
    .when(Boolean(cur && !isNew && actions.onStartRename), el => el.child(wrapPress(
      tipWrap('quick-rename-btn', h_flex().id('quick-rename-btn').size(24).flex_none().rounded(7).items_center().justify_center()
        .cursor_pointer().text_color(t.dim).hover(s => s.bg(t.hover).text_color(t.foreground))
        .accessibility_label(word(lang, 'quickRename'))
        .on_click((_e, cx) => { cx?.stop_propagation?.(); actions.onStartRename?.(cx); })
        .child(icon('pencil', 12.5)), word(lang, 'quickRename'), { placement: 'below-left' }),
    )));

  const metaParts = [];
  if (cur && !isNew) {
    metaParts.push(quickMachineLabel(cur.displayMachine, data.localHost, lang));
    metaParts.push(quickEngineBadge(cur, lang));
    const ctx = contextShort(cur.contextTokens);
    if (ctx) metaParts.push(ctx);
  }
  const metaEl = metaParts.length > 0
    ? div().id('quick-header-meta').flex_none().truncate().text_size(12).text_color(t.dim)
        .child(metaParts.join(' · '))
    : null;

  const promoteBtn = cur && !isNew && cur.canPromote && !cur.promotedTo
    ? wrapPress(tipWrap('quick-promote-btn', h_flex().id('quick-promote-btn').h(28).px(10).gap(6).rounded(8).flex_none().items_center()
        .cursor_pointer().bg(withAlpha(t.accent, surf.dark ? .18 : .11))
        .hover(s => s.bg(withAlpha(t.accent, surf.dark ? .26 : .18)))
        .text_size(12).font_medium().text_color(t.accent)
        .accessibility_label(word(lang, 'promoteToProject'))
        .on_click((_e, cx) => { cx?.stop_propagation?.(); actions.onOpenPromote?.(cx); })
        .child(icon('folder-plus', 13.5))
        .child(div().whitespace_nowrap().child(word(lang, 'promoteToProjectBtn'))),
      word(lang, 'promoteToProject'), { placement: 'below-right' }))
    : null;

  const filesCount = cur ? Number(cur.scratchFilesCount || 0) : 0;
  const filesBtn = cur && !isNew
    ? wrapPress(tipWrap('quick-files-toggle', h_flex().id('quick-files-toggle').h(28).px(9).gap(6).rounded(8).flex_none().items_center()
        .cursor_pointer()
        .bg(data.filesOpen ? surf.chipOpen : surf.softChip)
        .hover(s => s.bg(data.filesOpen ? surf.chipOpen : t.hover))
        .text_size(12).font_medium()
        .text_color(data.filesOpen ? t.accent : t.foreground)
        .accessibility_label(word(lang, 'scratchFiles', filesCount))
        .on_click((_e, cx) => { cx?.stop_propagation?.(); actions.onToggleFiles?.(cx); })
        .child(icon('file', 13.5).text_color(data.filesOpen ? t.accent : t.muted))
        .child(div().whitespace_nowrap().child(word(lang, 'scratchFilesShort', filesCount))),
      word(lang, 'scratchFiles', filesCount), { placement: 'below-right' }))
    : null;

  const termTip = cur
    ? (cur.terminalAddress ? word(lang, 'quickLiveTerminal', cur.terminal) : word(lang, 'quickNoTerminal'))
    : '';
  const termBtn = cur && !isNew && !cur.archived
    ? hdrBtn('quick-terminal-btn', 'terminal', termTip,
        cur.terminalAddress ? cx => actions.onToggleTerminal?.(cx) : null,
        { active: Boolean(data.terminalOpen), disabled: !cur.terminalAddress })
    : null;

  const stopBtn = cur && !isNew && cur.status === 'working'
    ? hdrBtn('quick-stop-btn', 'stop', word(lang, 'quickStop'), cx => actions.onStop?.(cx))
    : null;

  const archiveBtn = cur && !isNew
    ? hdrBtn(
        cur.archived ? 'quick-restore-btn' : 'quick-archive-btn',
        cur.archived ? 'restore' : 'archive',
        word(lang, cur.archived ? 'quickRestore' : 'quickArchive'),
        cx => (cur.archived ? actions.onRestore?.(cx) : actions.onArchive?.(cx)),
      )
    : null;

  const deleteBtn = cur && !isNew
    ? hdrBtn('quick-delete-btn', 'trash', word(lang, 'quickDelete'), cx => actions.onAskDelete?.(cx), { danger: true })
    : null;

  return bar
    .child(h_flex().flex_1().min_w(0).gap(10).items_center()
      .child(titleEl)
      .when(Boolean(metaEl), el => el.child(metaEl)))
    .when(Boolean(data.actionBusy), el => el.child(svg(SPINNER).size(13).flex_none().text_color(t.muted).spin(900)))
    .when(Boolean(data.errorTip), el => el.child(tipWrap('quick-err', div().id('quick-err').text_color(t.blocked).child('!'), data.errorTip)))
    .when(Boolean(promoteBtn), el => el.child(promoteBtn))
    .when(Boolean(filesBtn), el => el.child(filesBtn))
    .when(Boolean(termBtn || stopBtn || archiveBtn || deleteBtn), el => el.child(
      h_flex().id('quick-header-actions').gap(2).items_center()
        .when(Boolean(termBtn), a => a.child(termBtn))
        .when(Boolean(stopBtn), a => a.child(stopBtn))
        .when(Boolean(archiveBtn), a => a.child(archiveBtn))
        .when(Boolean(deleteBtn), a => a.child(deleteBtn)),
    ))
    .when(Boolean(windowControls), el => el.child(windowControls));
}

/**
 * Render the horizontal session tab strip directly below the header.
 */
export function renderQuickTabStrip({
  ui, theme: t, lang, activeSessions = [], archivedSessions = [],
  activeKey = '', newMode = false, showArchived = false, shortcut = '', localHost = '',
  actions = {},
}) {
  const { div, h_flex, icon, withTip } = ui;
  const surf = tonalSurfaces(t);
  const shown = showArchived ? [...activeSessions, ...archivedSessions] : activeSessions;

  const newTip = word(lang, 'quickNewWithKey', shortcut);
  const newBtn = h_flex().id('quick-tab-new').h(28).px(9).gap(5).rounded(7).flex_none().items_center()
    .cursor_pointer()
    .bg(newMode ? surf.chipOpen : surf.softChip)
    .hover(s => s.bg(newMode ? surf.chipOpen : t.hover))
    .text_size(12).font_medium().text_color(newMode ? t.accent : t.foreground)
    .accessibility_label(newTip)
    .on_click((_e, cx) => { cx?.stop_propagation?.(); actions.onNew?.(cx); })
    .child(icon('plus', 12.5).text_color(newMode ? t.accent : t.muted))
    .child(div().whitespace_nowrap().child(newTip));

  const archivedBtn = archivedSessions.length > 0
    ? h_flex().id('quick-archived-toggle').h(26).px(8).gap(4).rounded(7).flex_none().items_center()
        .cursor_pointer()
        .when(showArchived, el => el.bg(surf.softChip))
        .hover(s => s.bg(t.hover).text_color(t.foreground))
        .text_size(11.5).text_color(showArchived ? t.foreground : t.dim)
        .on_click((_e, cx) => { cx?.stop_propagation?.(); actions.onToggleArchived?.(cx); })
        .child(icon('archive', 11.5))
        .child(div().whitespace_nowrap().child(word(lang, 'quickArchived', archivedSessions.length)))
    : null;

  return h_flex().id('quick-tab-strip').w_full().min_h(38).px(20).py(5).gap(8).flex_none()
    .items_center().justify_between()
    .border_b(1).border_color(surf.hairline)
    .child(h_flex().id('quick-tab-list').flex_1().min_w(0).flex_wrap().gap(4).items_center()
      .children(shown.map(sess => {
        const selected = !newMode && sess.key === activeKey;
        const tip = [
          sess.title,
          quickMachineLabel(sess.displayMachine, localHost, lang),
          quickEngineBadge(sess, lang),
          sess.archived ? word(lang, 'quickArchived', 1) : word(lang, sess.status === 'working' ? 'quickWorking' : sess.status === 'blocked' ? 'quickBlocked' : 'quickIdle'),
        ].filter(Boolean).join(' · ');
        const chip = h_flex().id(`quick-tab-${sess.key}`).h(28).max_w(260).px(9).gap(6).rounded(7).flex_none().items_center()
          .cursor_pointer()
          .when(selected, el => el.bg(t.raised))
          .when(sess.archived && !selected, el => el.opacity(.7))
          .hover(s => s.bg(selected ? t.raised : t.hover))
          .accessibility_label(tip)
          .on_click((_e, cx) => { cx?.stop_propagation?.(); actions.onSelect?.(sess.key, cx); })
          .child(quickStatusMark(sess.status, t, ui, 6))
          .child(div().min_w(0).truncate().text_size(12.5)
            .when(selected, el => el.font_medium())
            .text_color(selected ? t.foreground : t.muted)
            .child(sess.title))
          .when(Boolean(sess.displayMachine), el => el.child(
            div().flex_none().font_family('monospace').text_size(10.5).text_color(t.dim).child(sess.displayMachine),
          ));
        return withTip ? withTip(`quick-tab-${sess.key}`, chip, tip, t, { placement: 'below-left' }) : chip.tooltip(tip);
      })))
    .child(h_flex().flex_none().gap(6).items_center()
      .when(Boolean(archivedBtn), el => el.child(archivedBtn))
      .child(newBtn));
}

/**
 * Render an interactive Question Card inside a QuickSession conversation turn.
 */
export function renderQuickQuestionCard({
  ui, theme: t, lang, part, disabled = false,
  onSelectOption, onOwnWords,
}) {
  const { div, v_flex, h_flex } = ui;
  const surf = tonalSurfaces(t);
  const qs = Array.isArray(part.questions) ? part.questions : [];
  const unanswered = !part.output;

  const card = v_flex().id(`quick-question-${part.key}`).w_full().px(14).py(12).gap(10).rounded(12)
    .bg(t.surface).border_1().border_color(unanswered ? t.blocked : t.border);

  card.child(h_flex().w_full().gap(6).items_center()
    .child(div().flex_none().size(6).rounded_full().bg(unanswered ? t.blocked : t.dim))
    .child(div().text_size(11.5).font_semibold().text_color(unanswered ? t.blocked : t.muted)
      .child(word(lang, 'sessionQuestionLabel')))
    .child(div().flex_1().min_w(0).truncate().font_family('monospace').text_size(11).text_color(t.dim)
      .child(part.name || 'AskUserQuestion')));

  qs.forEach((q, qi) => {
    const qBox = v_flex().id(`quick-question-${part.key}-${qi}`).w_full().gap(6);
    if (q.header) {
      qBox.child(div().w_full().whitespace_normal().text_size(13.5).font_semibold().text_color(t.foreground).child(q.header));
    }
    if (q.question && q.question !== q.header) {
      qBox.child(div().w_full().whitespace_normal().text_size(13.5).text_color(t.foreground).child(q.question));
    }
    if (Array.isArray(q.options) && q.options.length > 0) {
      const optList = v_flex().w_full().gap(5);
      q.options.forEach((opt, oi) => {
        const canClick = unanswered && !disabled && typeof onSelectOption === 'function';
        optList.child(v_flex().id(`quick-question-opt-${part.key}-${qi}-${oi}`).w_full().px(10).py(7).gap(2)
          .rounded(8).bg(t.raised)
          .when(canClick, el => el.cursor_pointer().hover(s => s.bg(t.hover))
            .on_click((_e, cx) => {
              cx?.stop_propagation?.();
              onSelectOption(formatQuickQuestionReply(q, opt), part.id, cx);
            }))
          .child(h_flex().w_full().gap(6).items_center()
            .child(div().flex_1().min_w(0).whitespace_normal().text_size(13).font_medium().text_color(t.foreground)
              .child(`${oi + 1}. ${opt.label}`))
            .when(Boolean(opt.recommended), el => el.child(h_flex().h(18).px(6).rounded(5).flex_none().items_center()
              .bg(withAlpha(t.accent, surf.dark ? .18 : .12)).text_size(10.5).font_medium().text_color(t.accent)
              .child(word(lang, 'recommended')))))
          .when(Boolean(opt.description), el => el.child(div().w_full().whitespace_normal()
            .text_size(11.5).text_color(t.dim).child(opt.description))));
      });
      qBox.child(optList);
    }
    card.child(qBox);
  });

  if (part.output) {
    card.child(div().id(`quick-question-out-${part.key}`).w_full().pt(6).border_t(1).border_color(surf.hairline)
      .whitespace_normal().text_size(12).text_color(part.error ? t.blocked : t.dim)
      .child(`${word(lang, 'sessionQuestionAnswered')}: ${part.output}`));
  } else {
    card.child(h_flex().w_full().pt(2).gap(8).items_center().justify_between()
      .child(div().flex_1().min_w(0).whitespace_normal().text_size(11.5).text_color(t.dim)
        .child(word(lang, 'quickAnswerHint')))
      .when(Boolean(onOwnWords && !disabled), el => el.child(
        h_flex().id(`quick-question-own-${part.key}`).h(24).px(8).rounded(6).flex_none().items_center()
          .cursor_pointer().bg(surf.softChip).hover(s => s.bg(t.hover))
          .text_size(11.5).text_color(t.foreground)
          .on_click((_e, cx) => { cx?.stop_propagation?.(); onOwnWords(cx); })
          .child(word(lang, 'quickOwnWords')),
      )));
  }

  return card;
}

/**
 * Render the bottom composer for No Workspace (supports New mode with Host/Model selectors and Follow-up mode).
 */
export function renderQuickComposer({
  ui, theme: t, lang, draft = '', files = [], quotes = [], attachError = '',
  enabled = true, newMode = false, placeholder = '', disabledTip = '',
  inputState, machineLabel = '', modelLabel = '',
  machineMenuOpen = false, modelMenuOpen = false,
  machineOptions = [], modelOptions = [], selectedMachine = '', selectedModelKey = 'auto',
  metaBadge = '', busy = false,
  actions = {},
}) {
  const { div, svg, v_flex, h_flex, Textarea, icon, Popup, withTip, SPINNER } = ui;
  const surf = tonalSurfaces(t);
  const ready = enabled && !busy && Boolean(String(draft || '').trim() || files.length || quotes.length);

  const quoteBar = quotes.length > 0
    ? v_flex().id('quick-composer-quotes').w_full().pt(6).pr(6).gap(4)
        .when(quotes.length > 3, el => el.max_h(116).overflow_y_scrollbar())
        .children(quotes.map((q, qi) => {
          const from = word(lang, 'quoteFrom', q.author || 'Agent', q.time);
          const scopeTip = quoteScopeTip(lang, q);
          return h_flex().id(`quick-quote-${qi}`).w_full().h(26).pl(8).pr(4).gap(6).rounded(7).items_center()
            .bg(t.raised)
            .child(div().flex_none().text_size(11).text_color(t.dim).child(scopeTip))
            .child(div().flex_none().text_size(11).text_color(t.muted).child(from))
            .child(div().flex_1().min_w(0).truncate().text_size(12).text_color(t.foreground).child(quotePreviewLine(q.text)))
            .child(h_flex().id(`quick-quote-x-${qi}`).size(18).flex_none().rounded(5).items_center().justify_center()
              .cursor_pointer().text_color(t.dim).hover(s => s.bg(t.hover).text_color(t.foreground))
              .on_click((_e, cx) => { cx?.stop_propagation?.(); actions.onRemoveQuote?.(q.id, cx); })
              .child(icon('close', 10)));
        }))
    : null;

  const fileCards = (files.length > 0 || attachError)
    ? h_flex().id('quick-composer-files').flex_wrap().gap(6).pt(6).pr(6)
        .children(files.map((p, fi) => h_flex().id(`quick-file-${fi}`).h(26).pl(8).pr(4).gap(6).rounded(7).items_center()
          .bg(t.raised).text_size(12).text_color(t.foreground)
          .child(icon('file', 12).text_color(t.muted))
          .child(div().max_w(180).truncate().child(String(p).split(/[\\/]/).pop() || p))
          .child(h_flex().id(`quick-file-x-${fi}`).size(18).rounded(5).items_center().justify_center()
            .cursor_pointer().text_color(t.dim).hover(s => s.bg(t.hover).text_color(t.foreground))
            .on_click((_e, cx) => { cx?.stop_propagation?.(); actions.onDetach?.(p, cx); })
            .child(icon('close', 10)))))
        .when(Boolean(attachError), el => el.child(div().px(8).py(3).rounded(6).bg(withAlpha(t.blocked, .14))
          .text_size(11.5).text_color(t.blocked).child(attachError)))
    : null;

  const hint = div().absolute().left(0).top(8).right(0).truncate().text_size(14).text_color(t.dim).child(placeholder);
  const field = enabled && Textarea && inputState
    ? div().relative().w_full().min_h(34).py(6).when(!draft, el => el.child(hint))
        .child(Textarea.new(inputState).w_full().text_size(14).text_color(t.foreground))
    : div().w_full().py(8).text_size(14).text_color(t.dim).truncate().child(disabledTip || placeholder);

  const clipBtn = h_flex().id('quick-attach-btn').size(28).flex_none().rounded(7).items_center().justify_center()
    .text_color(t.muted)
    .when(enabled, el => el.cursor_pointer().hover(s => s.bg(t.hover).text_color(t.foreground))
      .on_click((_e, cx) => { cx?.stop_propagation?.(); actions.onPickFiles?.(cx); }))
    .child(icon('clip', 14.5));

  const popoverBg = [t.popover, t.surface, surf.card].find(Boolean) || t.surface;
  const pill = (id, label, active, onClick) => h_flex().id(id).h(26).px(9).gap(5).rounded(7).flex_none().items_center()
    .cursor_pointer()
    .bg(active ? surf.chipOpen : surf.softChip)
    .hover(s => s.bg(active ? surf.chipOpen : t.hover))
    .text_size(12).font_medium().text_color(active ? t.accent : t.muted)
    .on_click((_e, cx) => { cx?.stop_propagation?.(); onClick?.(cx); })
    .child(div().whitespace_nowrap().child(label))
    .child(icon('chevron', 10).text_color(t.dim));

  const machinePicker = newMode
    ? Popup.new('quick-machine-popup', pill('quick-machine-pill', machineLabel, machineMenuOpen, actions.onToggleMachineMenu))
        .anchor('bottom_left')
        .when(machineMenuOpen, p => p.content(
          v_flex().id('quick-machine-menu').w(220).p(6).gap(2).rounded(10).bg(popoverBg)
            .border_1().border_color(surf.hairline).shadow_md()
            .children(machineOptions.map(opt => {
              const sel = opt.id === selectedMachine;
              return h_flex().id(`quick-machine-opt-${opt.id || 'local'}`).h(28).px(8).gap(6).rounded(7).items_center()
                .cursor_pointer()
                .when(sel, el => el.bg(t.selected))
                .hover(s => s.bg(t.hover))
                .on_click((_e, cx) => { cx?.stop_propagation?.(); actions.onSelectMachine?.(opt.id, cx); })
                .child(div().flex_1().min_w(0).truncate().text_size(12.5)
                  .when(sel, el => el.font_medium()).text_color(t.foreground).child(opt.label))
                .when(sel, el => el.child(icon('check', 12).text_color(t.accent)));
            })),
        ))
    : null;

  const modelPicker = newMode
    ? Popup.new('quick-model-popup', pill('quick-model-pill', modelLabel, modelMenuOpen, actions.onToggleModelMenu))
        .anchor('bottom_left')
        .when(modelMenuOpen, p => p.content(
          v_flex().id('quick-model-menu').w(250).max_h(280).p(6).gap(2).rounded(10).bg(popoverBg)
            .border_1().border_color(surf.hairline).shadow_md().overflow_y_scrollbar()
            .children(modelOptions.map(opt => {
              const sel = opt.key === selectedModelKey;
              return h_flex().id(`quick-model-opt-${opt.key}`).min_h(30).px(8).py(4).gap(6).rounded(7).items_center()
                .cursor_pointer()
                .when(sel, el => el.bg(t.selected))
                .hover(s => s.bg(t.hover))
                .on_click((_e, cx) => { cx?.stop_propagation?.(); actions.onSelectModel?.(opt.key, cx); })
                .child(v_flex().flex_1().min_w(0).gap(1)
                  .child(div().truncate().text_size(12.5).when(sel, el => el.font_medium()).text_color(t.foreground).child(opt.label))
                  .when(Boolean(opt.detail), d => d.child(div().truncate().text_size(10.5).text_color(t.dim).child(opt.detail))))
                .when(sel, el => el.child(icon('check', 12).text_color(t.accent)));
            })),
        ))
    : null;

  const sendBtn = h_flex().id('quick-send-btn').size(30).flex_none().rounded(15).items_center().justify_center()
    .when(ready, el => el.cursor_pointer().on_click((_e, cx) => { cx?.stop_propagation?.(); actions.onSend?.(cx); }))
    .bg(ready ? t.solid : t.raised)
    .text_color(ready ? t.solid_foreground : t.muted)
    .child(busy ? svg(SPINNER).size(14).spin(900) : icon('send', 14.5));

  const sendWrapped = withTip
    ? withTip('quick-send-btn', sendBtn, word(lang, 'send'), t, { placement: 'above-right' })
    : sendBtn;

  return v_flex().id('quick-composer').w_full().px(14).pt(6).pb(10).gap(4).rounded(16)
    .bg(t.surface).border_1().border_color(enabled ? (t.input || t.border) : t.border)
    .when(!enabled, el => el.opacity(.65))
    .on_key_down((e, cx) => {
      const action = composerEnterAction(e, {
        enabled: enabled && !busy,
        text: inputState?.value?.() ?? draft,
        filesCount: files.length,
        quotesCount: quotes.length,
      });
      if (action === 'send') { cx?.stop_propagation?.(); actions.onSend?.(cx); }
    })
    .when(enabled && Boolean(actions.onDrop), el => el.on_drop((e, cx) => actions.onDrop(e?.paths || [], cx)))
    .when(Boolean(quoteBar), el => el.child(quoteBar))
    .when(Boolean(fileCards), el => el.child(fileCards))
    .child(field)
    .child(h_flex().w_full().pt(2).gap(6).items_center().justify_between()
      .child(h_flex().flex_1().min_w(0).gap(6).items_center()
        .child(clipBtn)
        .when(Boolean(machinePicker), el => el.child(machinePicker))
        .when(Boolean(modelPicker), el => el.child(modelPicker))
        .when(!newMode && Boolean(metaBadge), el => el.child(div().min_w(0).truncate().text_size(11.5).text_color(t.dim).child(metaBadge))))
      .child(sendWrapped));
}

/**
 * Render the right-side Scratch Files panel (`~/.dudu/quick/<id>/work/` read-only explorer + preview).
 */
export function renderScratchFilesPanel({
  ui, theme: t, lang, session, filesData = null, loading = false, error = '',
  selectedPath = '', preview = null, previewLoading = false, copied = false, width = 368, homeDir = '',
  filesScroll = null, previewScroll = null, imageState = null,
  actions = {},
}) {
  const { div, svg, v_flex, h_flex, TextView, icon, withTip, SPINNER } = ui;
  const surf = tonalSurfaces(t);
  const files = Array.isArray(filesData?.files) ? filesData.files : [];
  const cwdText = shortPath(filesData?.cwd || session?.cwd || '', homeDir);
  const canOpenDir = Boolean(session && !session.displayMachine && (filesData?.cwd || session.cwd));

  const copyTip = word(lang, copied ? 'pathCopied' : 'copyPath');
  const openTip = canOpenDir ? word(lang, 'openFolder') : word(lang, 'quickRemoteOpenDisabled');

  const header = h_flex().id('quick-files-header').h(42).px(12).gap(6).flex_none().items_center().justify_between()
    .border_b(1).border_color(surf.hairline)
    .child(h_flex().flex_1().min_w(0).gap(6).items_center()
      .child(div().text_size(13).font_semibold().text_color(t.foreground).truncate()
        .child(word(lang, 'scratchFiles', files.length)))
      .when(loading, el => el.child(svg(SPINNER).size(12).flex_none().text_color(t.muted).spin(900))))
    .child(h_flex().flex_none().gap(4).items_center()
      .when(Boolean(cwdText), el => el.child(
        withTip
          ? withTip('quick-files-open', h_flex().id('quick-files-open').h(24).px(7).gap(4).rounded(6).items_center()
              .text_size(11.5).text_color(t.muted)
              .when(canOpenDir, b => b.cursor_pointer().hover(s => s.bg(t.hover).text_color(t.foreground))
                .on_click((_e, cx) => { cx?.stop_propagation?.(); actions.onOpenFolder?.(cx); }))
              .when(!canOpenDir, b => b.opacity(.4))
              .child(icon('external-open', 12))
              .child(div().whitespace_nowrap().child(word(lang, 'openFolder'))), openTip, t, { panel: true, placement: 'below-right' })
          : div(),
      ))
      .when(Boolean(cwdText), el => el.child(
        withTip
          ? withTip('quick-files-copy', h_flex().id('quick-files-copy').size(24).rounded(6).items_center().justify_center()
              .cursor_pointer().text_color(copied ? (t.ansi2 ?? t.accent) : t.muted)
              .hover(s => s.bg(t.hover).text_color(t.foreground))
              .on_click((_e, cx) => { cx?.stop_propagation?.(); actions.onCopyPath?.(cx); })
              .child(icon(copied ? 'check' : 'clip', 12.5)), copyTip, t, { panel: true, placement: 'below-right' })
          : div(),
      ))
      .child(h_flex().id('quick-files-close').size(24).rounded(6).items_center().justify_center()
        .cursor_pointer().text_color(t.dim).hover(s => s.bg(t.hover).text_color(t.foreground))
        .on_click((_e, cx) => { cx?.stop_propagation?.(); actions.onClose?.(cx); })
        .child(icon('close', 12))));

  const pathStrip = cwdText
    ? h_flex().id('quick-files-cwd').px(12).py(6).bg(surf.well).border_b(1).border_color(surf.hairline)
        .child(div().flex_1().min_w(0).truncate().font_family('monospace').text_size(11).text_color(t.dim)
          .child(cwdText))
    : null;

  const listEl = error
    ? div().px(12).py(10).text_size(12).text_color(t.blocked).whitespace_normal().child(error)
    : files.length === 0
      ? div().px(12).py(14).text_size(12.5).text_color(t.dim).child(word(lang, 'scratchFilesEmpty'))
      : v_flex().id('quick-files-list').w_full().max_h(210).p(8).gap(2).overflow_y_scrollbar()
          .when(Boolean(filesScroll), el => el.track_scroll(filesScroll))
          .children(files.map((f, idx) => {
            const sel = f.path === selectedPath;
            const img = isPreviewableImage(f.path);
            return h_flex().id(`quick-file-row-${idx}`).h(28).px(8).gap(7).rounded(7).items_center()
              .cursor_pointer()
              .when(sel, el => el.bg(t.selected))
              .hover(s => s.bg(sel ? t.selected : t.hover))
              .on_click((_e, cx) => { cx?.stop_propagation?.(); actions.onSelectFile?.(f.path, cx); })
              .child(icon(img ? 'image' : 'file', 13).flex_none().text_color(sel ? t.foreground : t.dim))
              .child(div().flex_1().min_w(0).truncate().font_family('monospace').text_size(12)
                .when(sel, el => el.font_medium()).text_color(sel ? t.foreground : t.muted).child(f.path))
              .child(div().flex_none().font_family('monospace').text_size(10.5).text_color(t.dim)
                .child(formatBytes(f.size)));
          }));

  let previewEl;
  if (!selectedPath) {
    previewEl = div().p(12).text_size(12).text_color(t.dim).child(word(lang, 'quickFilePreviewEmpty'));
  } else if (isPreviewableImage(selectedPath) && imageState?.entry && !session?.displayMachine) {
    previewEl = v_flex().p(12).gap(8)
      .child(h_flex().gap(6).items_center().justify_between()
        .child(div().min_w(0).truncate().font_family('monospace').text_size(11.5).text_color(t.foreground).child(selectedPath))
        .child(h_flex().id('quick-file-zoom').h(24).px(8).gap(4).rounded(6).flex_none().items_center()
          .cursor_pointer().bg(surf.softChip).hover(s => s.bg(t.hover)).text_size(11.5).text_color(t.foreground)
          .on_click((_e, cx) => { cx?.stop_propagation?.(); actions.onOpenImageLightbox?.(cx); })
          .child(icon('zoom-in', 12))
          .child(word(lang, 'imageZoomLightbox'))))
      .when(Boolean(imageState.entry?.path), el => el.child(
        ui.image(imageState.entry.path).max_w_full().max_h(260).rounded(8).cursor_pointer()
          .on_click((_e, cx) => { cx?.stop_propagation?.(); actions.onOpenImageLightbox?.(cx); }),
      ));
  } else if (previewLoading) {
    previewEl = h_flex().p(12).gap(6).items_center().text_size(12).text_color(t.dim)
      .child(svg(SPINNER).size(12).spin(900)).child(word(lang, 'docLoading'));
  } else if (preview?.binary) {
    previewEl = div().p(12).text_size(12).text_color(t.dim).whitespace_normal()
      .child(word(lang, 'quickBinaryFile', selectedPath, preview.size || 0));
  } else if (preview?.error) {
    previewEl = div().p(12).text_size(12).text_color(t.blocked).whitespace_normal().child(preview.error);
  } else if (preview && typeof preview.text === 'string') {
    const isMd = /\.(md|markdown)$/i.test(selectedPath);
    const ext = selectedPath.includes('.') ? selectedPath.split('.').pop().toLowerCase() : '';
    const bodyText = preview.text.length > 24000 ? `${preview.text.slice(0, 24000)}\n…` : preview.text;
    const chunks = TextView ? (isMd ? markdownChunks(bodyText) : codeChunks(bodyText, ext)) : [];
    previewEl = v_flex().id('quick-file-preview-scroll').flex_1().min_h(0).p(12).overflow_y_scrollbar()
      .when(Boolean(previewScroll), el => el.track_scroll(previewScroll))
      .child(TextView
        ? v_flex().w_full().gap(6).children(chunks.map((chunk, ci) =>
            div().w_full().text_size(isMd ? 12.5 : 11.5).text_color(t.foreground)
              .child(TextView.markdown(`quick-prev-md-${ci}`, chunk).selectable(true))))
        : div().w_full().font_family('monospace').text_size(11.5).line_height('17px')
            .text_color(t.foreground).whitespace_normal().child(bodyText));
  } else {
    previewEl = div().p(12).text_size(12).text_color(t.dim).child(word(lang, 'quickFilePreviewEmpty'));
  }

  return v_flex().id('quick-files-panel').w(width).h_full().flex_none().py(8).pr(8)
    .child(v_flex().id('quick-files-card').size_full().rounded(12).overflow_hidden()
      .bg(t.background).border_1().border_color(t.border)
      .when(!isDarkTheme(t), el => el.shadow_xs())
      .child(header)
      .when(Boolean(pathStrip), el => el.child(pathStrip))
      .child(listEl)
      .when(Boolean(selectedPath), el => el.child(v_flex().flex_1().min_h(0).border_t(1).border_color(surf.hairline)
        .child(previewEl))));
}

/**
 * Render the Promote to Project modal overlay.
 */
export function renderQuickPromoteModal({
  ui, theme: t, lang, session, nameValue = '', folders = [], folderInputValue = '',
  gitInit = false, busy = false, error = '',
  nameInput = null, folderInput = null, actions = {},
}) {
  const { div, svg, v_flex, h_flex, Input, icon, SPINNER } = ui;
  const surf = tonalSurfaces(t);
  const stop = (_e, cx) => cx?.stop_propagation?.();
  const popoverBg = [t.popover, t.surface, surf.card].find(Boolean) || t.surface;

  return div().id('quick-promote-overlay').absolute().inset(0).flex().items_center().justify_center()
    .child(div().id('quick-promote-backdrop').absolute().inset(0).bg(withAlpha('#000000', isDarkTheme(t) ? .52 : .28))
      .on_mouse_down('left', (_e, cx) => { cx?.stop_propagation?.(); if (!busy) actions.onClose?.(cx); }))
    .child(v_flex().id('quick-promote-modal').w(480).max_w('90%').p(18).gap(14).rounded(14)
      .bg(popoverBg).border_1().border_color(surf.hairline).shadow_lg()
      .on_mouse_down('left', stop)
      .child(h_flex().w_full().justify_between().items_center()
        .child(div().text_size(15).font_semibold().text_color(t.foreground).child(word(lang, 'promoteToProjectBtn')))
        .child(h_flex().id('quick-promote-close').size(26).rounded(7).items_center().justify_center()
          .cursor_pointer().text_color(t.dim).hover(s => s.bg(t.hover).text_color(t.foreground))
          .on_click((_e, cx) => { cx?.stop_propagation?.(); if (!busy) actions.onClose?.(cx); })
          .child(icon('close', 13))))
      .child(div().text_size(12.5).text_color(t.muted).whitespace_normal().child(word(lang, 'promoteHint')))
      .child(v_flex().gap(5)
        .child(div().text_size(12).font_medium().text_color(t.foreground).child(word(lang, 'promoteProjectName')))
        .child(div().relative().w_full().h(34).px(10).rounded(8).bg(surf.well).border_1().border_color(surf.hairline)
          .flex().items_center()
          .when(!nameValue, el => el.child(div().absolute().left(10).right(10).truncate().text_size(13).text_color(t.dim)
            .child(word(lang, 'promoteProjectNamePlaceholder'))))
          .when(Boolean(Input && nameInput), el => el.child(Input.new(nameInput).w_full().h(26).items_center().text_size(13).text_color(t.foreground)))))
      .child(v_flex().gap(6)
        .child(h_flex().justify_between().items_center()
          .child(div().text_size(12).font_medium().text_color(t.foreground).child(word(lang, 'promoteFoldersLabel')))
          .child(h_flex().id('quick-promote-pick').h(24).px(8).gap(4).rounded(6).items_center()
            .cursor_pointer().bg(surf.softChip).hover(s => s.bg(t.hover)).text_size(11.5).text_color(t.foreground)
            .on_click((_e, cx) => { cx?.stop_propagation?.(); actions.onPickFolder?.(cx); })
            .child(icon('folder-plus', 12))
            .child(word(lang, 'promoteChooseFolder'))))
        .when(folders.length > 0, el => el.child(v_flex().gap(4).children(folders.map((folder, idx) =>
          h_flex().id(`quick-promote-folder-${idx}`).h(28).px(8).gap(6).rounded(7).items_center().bg(t.raised)
            .child(icon('folder', 12.5).text_color(t.muted))
            .child(div().flex_1().min_w(0).truncate().font_family('monospace').text_size(11.5).text_color(t.foreground).child(folder))
            .child(h_flex().id(`quick-promote-folder-x-${idx}`).size(20).rounded(5).items_center().justify_center()
              .cursor_pointer().text_color(t.dim).hover(s => s.bg(t.hover).text_color(t.foreground))
              .on_click((_e, cx) => { cx?.stop_propagation?.(); actions.onRemoveFolder?.(idx, cx); })
              .child(icon('close', 11)))))))
        .child(h_flex().gap(6).items_center()
          .child(div().relative().flex_1().min_w(0).h(30).px(8).rounded(7).bg(surf.well).border_1().border_color(surf.hairline)
            .flex().items_center()
            .when(!folderInputValue, el => el.child(div().absolute().left(8).right(8).truncate().font_family('monospace')
              .text_size(11.5).text_color(t.dim).child('~/project/repos/new-tool')))
            .when(Boolean(Input && folderInput), el => el.child(Input.new(folderInput).w_full().h(22).items_center().font_family('monospace').text_size(11.5).text_color(t.foreground))))
          .child(h_flex().id('quick-promote-add-path').h(30).px(10).rounded(7).flex_none().items_center()
            .cursor_pointer().bg(surf.softChip).hover(s => s.bg(t.hover)).text_size(12).text_color(t.foreground)
            .on_click((_e, cx) => { cx?.stop_propagation?.(); actions.onAddFolderInput?.(cx); })
            .child(word(lang, 'promoteAddFolder'))))
        .when(folders.length > 0, el => el.child(
          h_flex().id('quick-promote-git-init').gap(6).pt(2).items_center().cursor_pointer()
            .on_click((_e, cx) => { cx?.stop_propagation?.(); actions.onToggleGitInit?.(cx); })
            .child(h_flex().size(15).rounded(4).items_center().justify_center()
              .bg(gitInit ? t.accent : surf.well).border_1().border_color(gitInit ? t.accent : surf.hairline)
              .when(gitInit, c => c.child(icon('check', 10).text_color(solidText(t.accent, t)))))
            .child(div().text_size(12).text_color(t.muted).child(word(lang, 'promoteGitInit'))),
        ))
        .when(folders.length === 0, el => el.child(
          div().text_size(11.5).text_color(t.dim).whitespace_normal().child(word(lang, 'promoteEmptyFoldersHint')),
        )))
      .when(Boolean(error), el => el.child(div().px(10).py(7).rounded(8).bg(withAlpha(t.blocked, .14))
        .text_size(12).text_color(t.blocked).whitespace_normal().child(error)))
      .child(h_flex().w_full().pt(2).gap(8).justify_end().items_center()
        .child(h_flex().id('quick-promote-cancel').h(32).px(12).rounded(8).items_center()
          .cursor_pointer().bg(surf.softChip).hover(s => s.bg(t.hover)).text_size(12.5).text_color(t.muted)
          .on_click((_e, cx) => { cx?.stop_propagation?.(); if (!busy) actions.onClose?.(cx); })
          .child(word(lang, 'cancel')))
        .child(h_flex().id('quick-promote-submit').h(32).px(14).gap(6).rounded(8).items_center()
          .when(!busy && Boolean(String(nameValue || session?.title || '').trim()), el => el.cursor_pointer()
            .bg(t.solid).text_color(t.solid_foreground).hover(s => s.opacity(.92))
            .on_click((_e, cx) => { cx?.stop_propagation?.(); actions.onSubmit?.(cx); }))
          .when(busy || !String(nameValue || session?.title || '').trim(), el => el.bg(t.raised).text_color(t.dim).opacity(.7))
          .when(busy, el => el.child(svg(SPINNER).size(12).spin(900)))
          .child(word(lang, busy ? 'promoting' : 'promoteSubmit')))));
}

/**
 * Render the Delete confirmation modal overlay.
 */
export function renderQuickDeleteConfirmModal({
  ui, theme: t, lang, session, busy = false, error = '', actions = {},
}) {
  const { div, svg, v_flex, h_flex, icon, SPINNER } = ui;
  const surf = tonalSurfaces(t);
  const stop = (_e, cx) => cx?.stop_propagation?.();
  const popoverBg = [t.popover, t.surface, surf.card].find(Boolean) || t.surface;

  return div().id('quick-delete-overlay').absolute().inset(0).flex().items_center().justify_center()
    .child(div().id('quick-delete-backdrop').absolute().inset(0).bg(withAlpha('#000000', isDarkTheme(t) ? .52 : .28))
      .on_mouse_down('left', (_e, cx) => { cx?.stop_propagation?.(); if (!busy) actions.onCancel?.(cx); }))
    .child(v_flex().id('quick-delete-modal').w(400).max_w('90%').p(18).gap(12).rounded(14)
      .bg(popoverBg).border_1().border_color(surf.hairline).shadow_lg()
      .on_mouse_down('left', stop)
      .child(h_flex().gap(8).items_center()
        .child(icon('trash', 16).text_color(t.blocked))
        .child(div().text_size(14.5).font_semibold().text_color(t.foreground).child(word(lang, 'quickDelete'))))
      .child(div().text_size(13).text_color(t.muted).whitespace_normal()
        .child(word(lang, 'quickDeleteConfirm', session?.title || session?.id || '')))
      .when(Boolean(error), el => el.child(div().px(10).py(6).rounded(7).bg(withAlpha(t.blocked, .14))
        .text_size(12).text_color(t.blocked).whitespace_normal().child(error)))
      .child(h_flex().w_full().pt(4).gap(8).justify_end().items_center()
        .child(h_flex().id('quick-delete-cancel').h(30).px(12).rounded(8).items_center()
          .cursor_pointer().bg(surf.softChip).hover(s => s.bg(t.hover)).text_size(12.5).text_color(t.muted)
          .on_click((_e, cx) => { cx?.stop_propagation?.(); if (!busy) actions.onCancel?.(cx); })
          .child(word(lang, 'cancel')))
        .child(h_flex().id('quick-delete-confirm').h(30).px(12).gap(6).rounded(8).items_center()
          .when(!busy, el => el.cursor_pointer().bg(t.blocked).text_color(solidText(t.blocked, t))
            .on_click((_e, cx) => { cx?.stop_propagation?.(); actions.onConfirm?.(cx); }))
          .when(busy, el => el.bg(t.raised).text_color(t.dim))
          .when(busy, el => el.child(svg(SPINNER).size(12).spin(900)))
          .child(word(lang, 'quickDeleteShort')))));
}

/**
 * Render the Rename Session modal overlay.
 */
export function renderQuickRenameModal({
  ui, theme: t, lang, value = '', input = null, busy = false, error = '', actions = {},
}) {
  const { div, svg, v_flex, h_flex, Input, icon, SPINNER } = ui;
  const surf = tonalSurfaces(t);
  const stop = (_e, cx) => cx?.stop_propagation?.();
  const popoverBg = [t.popover, t.surface, surf.card].find(Boolean) || t.surface;
  const valid = Boolean(String(value || '').trim());

  return div().id('quick-rename-overlay').absolute().inset(0).flex().items_center().justify_center()
    .child(div().id('quick-rename-backdrop').absolute().inset(0).bg(withAlpha('#000000', isDarkTheme(t) ? .52 : .28))
      .on_mouse_down('left', (_e, cx) => { cx?.stop_propagation?.(); if (!busy) actions.onCancel?.(cx); }))
    .child(v_flex().id('quick-rename-modal').w(400).max_w('90%').p(18).gap(12).rounded(14)
      .bg(popoverBg).border_1().border_color(surf.hairline).shadow_lg()
      .on_mouse_down('left', stop)
      .child(h_flex().w_full().justify_between().items_center()
        .child(div().text_size(14.5).font_semibold().text_color(t.foreground).child(word(lang, 'quickRename')))
        .child(h_flex().id('quick-rename-close').size(26).rounded(7).items_center().justify_center()
          .cursor_pointer().text_color(t.dim).hover(s => s.bg(t.hover).text_color(t.foreground))
          .on_click((_e, cx) => { cx?.stop_propagation?.(); if (!busy) actions.onCancel?.(cx); })
          .child(icon('close', 13))))
      .child(div().relative().w_full().h(34).px(10).rounded(8).bg(surf.well).border_1().border_color(surf.hairline)
        .flex().items_center()
        .when(!value, el => el.child(div().absolute().left(10).right(10).truncate().text_size(13).text_color(t.dim)
          .child(word(lang, 'quickRenamePlaceholder'))))
        .when(Boolean(Input && input), el => el.child(Input.new(input).w_full().h(26).items_center().text_size(13).text_color(t.foreground))))
      .when(Boolean(error), el => el.child(div().px(10).py(6).rounded(7).bg(withAlpha(t.blocked, .14))
        .text_size(12).text_color(t.blocked).whitespace_normal().child(error)))
      .child(h_flex().w_full().pt(4).gap(8).justify_end().items_center()
        .child(h_flex().id('quick-rename-cancel').h(30).px(12).rounded(8).items_center()
          .cursor_pointer().bg(surf.softChip).hover(s => s.bg(t.hover)).text_size(12.5).text_color(t.muted)
          .on_click((_e, cx) => { cx?.stop_propagation?.(); if (!busy) actions.onCancel?.(cx); })
          .child(word(lang, 'cancel')))
        .child(h_flex().id('quick-rename-submit').h(30).px(14).gap(6).rounded(8).items_center()
          .when(!busy && valid, el => el.cursor_pointer().bg(t.solid).text_color(t.solid_foreground)
            .hover(s => s.opacity(.92))
            .on_click((_e, cx) => { cx?.stop_propagation?.(); actions.onSubmit?.(cx); }))
          .when(busy || !valid, el => el.bg(t.raised).text_color(t.dim).opacity(.7))
          .when(busy, el => el.child(svg(SPINNER).size(12).spin(900)))
          .child(word(lang, 'quickRename')))));
}
