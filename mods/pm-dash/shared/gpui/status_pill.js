// GENERATED from mods/_shared/gpui/status_pill.js@047dd5e3e48d — DO NOT EDIT DIRECTLY
// Reusable GPUI status dot and status pill builders consuming `shared/tokens/status.js`.
// Pure UI builder with zero direct imports from gpui-kit/gpui-base/herdr so Node tests can import it directly.

import { getStatusMeta, resolveStatusColor } from '../tokens/status.js';
import { isDarkTheme, withAlpha } from '../tokens/surfaces.js';
import { FONT_SIZE, RADIUS } from '../tokens/scales.js';

export function renderStatusDot({ ui, status, theme, size = 7 }) {
  const { div, h_flex } = ui;
  const meta = getStatusMeta(status);
  const color = resolveStatusColor(status, theme) || theme?.muted || '#888888';
  if (meta.dot === 'ring') {
    const outer = Math.max(9, size + 3);
    const inner = Math.max(3, Math.round(size * 0.55));
    return h_flex().size(outer).flex_none().rounded_full().border(1.25).border_color(color)
      .items_center().justify_center()
      .child(div().size(inner).rounded_full().bg(color));
  }
  if (meta.dot === 'hollow') {
    return div().size(size).flex_none().rounded_full().border(1.25).border_color(color);
  }
  return div().size(size).flex_none().rounded_full().bg(color);
}

export function renderStatusPill({ ui, status, theme, lang = 'en', label = '', compact = false }) {
  const { div, h_flex } = ui;
  const meta = getStatusMeta(status);
  const dark = isDarkTheme(theme || {});
  const color = resolveStatusColor(status, theme) || theme?.muted || '#888888';
  const text = label || meta.labels[lang === 'zh' ? 'zh' : 'en'];
  const bg = withAlpha(color, dark ? meta.bgAlpha.dark : meta.bgAlpha.light);
  const border = withAlpha(color, dark ? meta.borderAlpha.dark : meta.borderAlpha.light);
  return h_flex()
    .flex_none()
    .items_center()
    .gap(compact ? 4 : 5)
    .px(compact ? 5 : 6)
    .py(compact ? 1 : 1.5)
    .rounded(RADIUS.sm)
    .bg(bg)
    .border(1)
    .border_color(border)
    .child(renderStatusDot({ ui, status, theme, size: compact ? 6 : 6.5 }))
    .child(div().text_size(compact ? FONT_SIZE.xxs : FONT_SIZE.xs).font_medium().text_color(color).child(text));
}
