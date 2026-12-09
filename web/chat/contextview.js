// What fills a chat's context, drawn in the panel when its Context row is opened: "20% used" and "195k / 1.0M" (the
// model's window, as Claude Code gives it to a status line script and in a result's modelUsage; its terminal /context
// measures against the auto-compact window instead), one bar cut into a coloured part per
// category the coding tool reports, a row per category (a coloured square, the name, the tokens, the percent of the
// window), and where Claude Code compacts in the words of its own /context row (words.js compactAtWords). The
// categories are the coding tool's own, as it reports them (src/chat/controls.mjs usageNow keeps their names and
// tokens, without the free space and buffer of the auto-compact window); what is deferred (not in the window) is grey
// and comes last. Nothing is added that the coding tool did not say.
import { h } from '../lib.js';
import { CONTEXT_FULL, compactAtWords, contextPercent, kilo } from './words.js';

// The colours of the categories the coding tool names most, from the theme (light and dark); any other in grey.
const COLOR = { messages: '--accent', 'system tools': '--warm', 'mcp tools': '--ok', 'memory files': '--info', 'custom agents': '--warn' };
const QUIET = /free space|autocompact|buffer|deferred/i; // not what the conversation used: grey, after the rest

/**
 * The figures of the context from the chat's usage: { percent, used, window, parts: [{ name, tokens, percent (of the
 * window; null for what is deferred), color (a CSS colour), quiet (free space and the like) }] } or null when the
 * coding tool does not say how full it is.
 */
export function contextFigures(u = {}) {
  const percent = contextPercent(u);
  if (percent === null) return null;
  const win = Number.isFinite(u.contextWindow) && u.contextWindow > 0 ? u.contextWindow : null;
  const cats = Array.isArray(u.contextCategories) ? u.contextCategories : [];
  const parts = cats.map((c) => {
    const quiet = QUIET.test(c.name);
    const deferred = /deferred/i.test(c.name);
    const key = COLOR[String(c.name).toLowerCase()];
    return {
      name: c.name, tokens: c.tokens, quiet, deferred,
      percent: win && !deferred ? Math.round((c.tokens / win) * 1000) / 10 : null,
      color: quiet ? 'var(--border-strong)' : key ? `var(${key})` : 'var(--muted)',
    };
  });
  return { percent, used: Number.isFinite(u.contextUsed) ? u.contextUsed : null, window: win, parts: [...parts.filter((p) => !p.quiet), ...parts.filter((p) => p.quiet)] };
}

/**
 * The opened Context row's body. o: { compact() | null (offered where the coding tool can compact), hint (a line for
 * when the categories are not known) } → nodes
 */
export function contextBody(u, o = {}) {
  const f = contextFigures(u);
  if (!f) return [];
  const inBar = f.parts.filter((p) => !p.quiet && p.percent !== null);
  // No categories known: the bar is one part, the used share.
  const segs = inBar.length ? inBar.map((p) => ({ w: p.percent, color: p.color, name: p.name })) : [{ w: f.percent, color: 'var(--accent)', name: 'Used' }];
  return [
    h('div.chat-ctx-top', h('strong', f.percent >= 100 ? 'Full' : `${f.percent}% used`), f.used !== null && f.window ? h('span', `${kilo(f.used)} / ${kilo(f.window)}`) : null),
    h('div.chat-ctx-bar', { role: 'img', 'aria-label': `${f.percent}% of the context used` }, segs.map((s) => h('span', { title: s.name, style: { width: `${Math.max(0, Math.min(100, s.w))}%`, background: s.color } }))),
    f.percent >= 100 ? h('p.chat-hint', `${CONTEXT_FULL}.`) : null,
    f.parts.length ? h('ul.chat-ctx-rows', f.parts.map((p, i) => h(`li${p.quiet ? '.is-quiet' : ''}${p.quiet && !(f.parts[i - 1] || {}).quiet ? '.is-first-quiet' : ''}`,
      h('span.chat-ctx-sq', { 'aria-hidden': 'true', style: { background: p.color } }), h('span.chat-ctx-name', p.name), h('span.chat-ctx-n', kilo(p.tokens)), h('span.chat-ctx-pc', p.percent === null ? '—' : `${p.percent}%`))))
      : o.hint ? h('p.chat-hint', o.hint) : null,
    compactAtWords(u) ? h('p.chat-hint', `${compactAtWords(u)}.`) : null,
    o.compact ? h('button.btn.small.secondary.chat-ctx-compact', { type: 'button', 'data-keep-focus': 'ctx-compact', title: 'Goes on from a summary of the conversation, as it does by itself when the context is nearly full', onclick: () => o.compact() }, 'Compact now') : null,
  ];
}
