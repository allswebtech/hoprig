// Free models in Add provider (and the first-run card's link to it): TRouteAI's Free combo as a provider, drawn from the
// offer of GET ~/api/gatewayhost/trouteai/free (src/addons/gatewaymanage.mjs). Shown only when this computer's TRouteAI
// has the Free combo feature, or its set-up where none is installed here; a gateway that is older or does not run shows
// nothing. The free keys are added in TRouteAI's own page (Open TRouteAI); Hoprig never asks for one. The words, and
// the one read of the offer, are web/freewords.js (the first-run card imports only that).
import { icon } from './icons.js';
import { api, fill, h, link, press } from './lib.js';
import { errorBox } from './shell.js';
import { SHIPPED_PAGE, openGatewayPage } from './trouteai.js';
import { FREE_WORDS as W, freeStep } from './freewords.js';

const F = (p = '') => `~/api/gatewayhost/trouteai/free${p}`;

/**
 * The step of Free models, drawn into `ctx.panel`: { panel, back(), finish(text), close() }. `offer`: loadFreeOffer's answer.
 */
export async function freeSheet(offer, ctx) {
  const step = freeStep(offer);
  // No TRouteAI here: its set-up, on its own page (the one place it is set up), then the free tiers there.
  if (step.setup) {
    const go = h('button.btn.primary', { type: 'button', onclick: () => { if (ctx.close) ctx.close(); location.hash = link(SHIPPED_PAGE); } }, W.setUp);
    return fill(ctx.panel, ctx.back(),
      h('div.add-ready-title', icon('sparkle', { size: 18 }), h('strong', W.title), h('span.hint', ` · ${W.tag}`)),
      h('p.sheet-text', W.line),
      h('p.hint', step.text),
      h('div.sheet-actions', go));
  }
  const out = h('div');
  const hint = h('p.hint');
  const tick = step.tick ? h('input', { type: 'checkbox' }) : null;
  const use = step.use ? h('button.btn.primary', { type: 'button' }, W.use) : null;
  if (use) use.disabled = Boolean(tick); // Use waits for the tick where one is asked
  if (tick) tick.addEventListener('change', () => { use.disabled = !tick.checked; });
  const host = await api('~/api/gatewayhost').catch(() => ({}));
  const open = h('button.btn.secondary', { type: 'button', onclick: () => openGatewayPage({ computer: host.computer, port: offer.port, signedIn: host.signedIn || [], publicUrl: null }, (text, more) => fill(hint, text || '', more || null)) }, W.open);
  if (use) {
    use.addEventListener('click', press(use, async () => {
      use.disabled = true;
      try {
        const r = await api(F('/use'), { confirm: host.computer, ...(tick && tick.checked ? { consent: true } : {}) });
        // Which APIs it answers decides which coding tools may use it: asked once now (Test on its page does it again).
        await api(`~/api/accounts/${encodeURIComponent(r.name)}/test`, {}).catch(() => {});
        ctx.finish(W.added(r.name));
      } catch (e) {
        fill(out, errorBox(e));
        use.disabled = Boolean(tick) && !tick.checked;
      }
    }));
  }
  fill(ctx.panel, ctx.back(),
    h('div.add-ready-title', icon('sparkle', { size: 18 }), h('strong', W.title), h('span.hint', ` · ${W.tag}`)),
    h('p.sheet-text', W.line),
    h('p.hint', `${W.figure} ${offer.figure.line}`),
    offer.trains.length ? h('div.banner.warn', icon('alert', { size: 18 }), h('span', W.trains(offer.trains))) : null,
    tick ? h('label.fieldrow.free-tick', tick, h('span', W.consent)) : null,
    tick ? h('p.hint', W.leaveOut) : null,
    h('p.hint', step.text),
    hint, out,
    h('div.sheet-actions', open, use));
}
