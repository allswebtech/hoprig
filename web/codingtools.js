// The Coding tools card of Settings → New sessions: which coding tools the dashboard offers (the ones this version
// has: src/codetools/index.mjs), one switch each (the only one that is on is greyed: at least one stays on), whether
// each is installed, and two folds named by what is in them: the providers that serve each tool and how to start a
// session with it, and what each tool can do here. A session of another tool starts from New session (the coding tool chosen
// there: a chat, or a terminal) and from a terminal (`hoprig opencode <provider>`). The server side:
// src/codetools/feature.mjs (GET /api/codetools, POST /api/codetools/<id>); an install through Settings → Version and updates
// (POST /api/updates/run). The old page #/settings/new-sessions?show=coding-tools opens New sessions (settings.js).
import { icon } from './icons.js';
import { api, btn, fill, h, link, toast } from './lib.js';
import { fold, panel, toggle } from './shell.js';

const SCOPE = 'Claude Code can do everything here. OpenCode: a session in the App or in a Terminal, the providers that fit it, the shared AI brain, updates, and Tia (she starts its sessions in the App when you name it, and every OK of one comes to you). Auto mode and plan usage work with Claude Code only.';

/** The one line in the Settings list. */
export const summaryOf = (v) => `On: ${v.tools.filter((t) => t.on).map((t) => t.name).join(', ')}`;

/** The providers of a coding tool as the owner named them (an older computer sends the short names only). */
export const labelsOf = (t) => (Array.isArray(t.providerLabels) && t.providerLabels.length === t.providers.length ? t.providerLabels : t.providers);

/** What a tool's part of the fold "Providers and how to start" says: its providers, and how a session of it starts. */
function howOf(t) {
  const missing = t.managed && !t.installed;
  const providers = t.providers.length ? h('p.hint', `Providers for it: ${labelsOf(t).join(', ')}.`) : null;
  let start = null;
  if (t.id === 'claude') start = h('p.hint', 'New session starts it, in the App or in a Terminal.');
  else if (!missing && t.on && t.providers.length) {
    // One way to start it: New session, with this coding tool chosen there (in the App or in a Terminal).
    start = [
      h('p.hint', `New session starts it: choose App or Terminal there, then ${t.name}.`),
      h('p.hint', 'Or in a terminal: ', h('code', t.command), '.'),
    ];
  }
  const lines = [providers, start].flat().filter(Boolean);
  return lines.length ? h('div.ct-how', { 'data-tool': t.id }, h('p.ct-how-name', h('strong', t.name)), lines) : null;
}

function toolBlock(t, redraw, onCount) {
  const missing = t.managed && !t.installed;
  // The only tool that is on cannot be switched off (the server refuses it): greyed, and its line says why.
  const last = t.on && onCount === 1;
  const noProvider = t.providers.length ? null
    : h('p.banner.warn', icon('alert', { size: 18 }), h('span', `No provider serves ${t.name} yet. `,
      h('a', { href: link('#/providers') }, 'Providers'), t.id === 'codex' // only once Codex is offered again
        ? ': add an OpenAI key or a gateway (then Test it), or a Codex sign-in.'
        : ': add an OpenAI key, a Claude API key or a gateway, then Test it.'));
  const row = toggle(`Offer ${t.name} in New session`, t.on, async (on) => {
      try {
        redraw(await api(`/api/codetools/${t.id}`, { on }));
        return true;
      } catch (e) {
        toast(e, { kind: 'error' });
        redraw(null);
        return false;
      }
    }, { line: last ? 'Off hides it from New session; it is the only one on, so it stays on.' : 'Off hides it from New session; at least one stays on.', more: null }, { tool: t.id });
  if (last) row.querySelector('input').disabled = true;
  return h('div.ct-tool', { 'data-tool': t.id },
    row,
    noProvider,
    missing
      ? h('div.savebar', h('span.hint', 'Not installed. Hoprig installs it into its own tools folder, at the version it is tested with.'),
        btn('primary', { icon: 'download', label: `Install ${t.name}`, onclick: async () => {
          try {
            await api('/api/updates/run', { id: t.id });
            location.hash = link('#/settings/updates'); // its output follows there
          } catch (e) {
            toast(e, { kind: 'error', ms: 7000 });
          }
        } }))
      : null);
}

/** The card: one switch per coding tool, drawn when the list arrives. */
export function codingToolsPanel() {
  const body = h('div', h('div.empty', h('div.spinner', { 'aria-hidden': 'true' }), h('p', 'Loading…')));
  let view = null;
  const draw = (v) => {
    if (v) view = v;
    if (!view) return;
    // A keyboard user keeps their place when the switches are drawn again.
    const all = () => [...body.querySelectorAll('input, button, select, a[href]')];
    const at = all().indexOf(document.activeElement);
    const onCount = view.tools.filter((t) => t.on).length;
    const how = view.tools.map(howOf).filter(Boolean);
    fill(body, view.tools.map((t) => toolBlock(t, draw, onCount)),
      how.length ? fold('coding-tools-how', 'Providers and how to start', how) : null);
    if (at >= 0) all()[at]?.focus();
  };
  (async () => {
    try {
      draw(await api('/api/codetools'));
    } catch (e) {
      fill(body, h('div.empty', icon('alert', { size: 32 }), h('p', e.message)));
    }
  })();
  return panel({ id: 'coding-tools', icon: 'code', title: 'Coding tools', desc: 'Which coding tools New session offers.' }, body,
    fold('coding-tools-scope', 'What each tool can do here', h('p.hint', SCOPE)));
}
