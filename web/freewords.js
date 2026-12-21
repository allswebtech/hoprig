// Free models (TRouteAI's Free combo, src/gateway/freecombo.mjs) as words and rules, and the one read of the offer; no
// page elements, so a test reads them alone and the first-run card stays light (web/freemodels.js draws them). The
// figure is the gateway's own sentence with its date; Hoprig adds no number of its own.
import { api } from './lib.js';

export const FREE_WORDS = {
  title: 'Free models',
  tag: 'Free, slower, for trying',
  line: 'The free tiers of several AI companies, one after the other through TRouteAI: when one is at its limit, the next one answers until the first starts again. Slower than a plan, and for trying.',
  figure: 'TRouteAI counts:',
  make: 'TRouteAI makes the Free combo from the free tiers you connect there. Open TRouteAI, add the free providers its Free tiers page lists (under Providers), then press Free under Combos. Then come back here.',
  install: 'TRouteAI, the free gateway that makes the Free combo, is not set up on this computer yet. Set it up on its page, add the free providers its Free tiers page lists, press Free under Combos, then come back here.',
  setUp: 'Set up TRouteAI',
  empty: 'TRouteAI\'s Free combo has no free tier yet. Open TRouteAI, add a free key, then press Free under Combos again.',
  trains: (names) => `The free tier of ${names.join(', ')} may use your prompts to improve its company's products.`,
  consent: 'I agree that these free tiers may use my prompts',
  leaveOut: 'Or leave that step out of the Free combo in TRouteAI, and come back.',
  use: 'Use free models',
  open: 'Open TRouteAI',
  more: 'More free tiers are added in TRouteAI\'s own page.',
  added: (name) => `Added as the provider ${name}. Choose it for a session; Auto mode does not use it by itself.`,
  inUse: (name) => `Already added, as the provider ${name}.`,
  first: 'No plan and no key? Free models: free, slower, for trying',
};

/** Where the first-run card and Add provider lead for it: Providers with this part open. */
export const FREE_PART = 'free';
export const FREE_LINK = `#/providers?show=${FREE_PART}`;

/** Whether an offer (GET …/free) is shown at all: a gateway that has the Free combo feature, or none installed here. */
export const offered = (r) => Boolean(r && r.offer && ['ready', 'empty', 'make', 'install'].includes(r.offer.state));

/** What the sheet shows for an offer: { text, use (the Use button), tick (the consent line), setup (TRouteAI's page) }. */
export function freeStep(offer) {
  if (offer.state === 'install') return { text: FREE_WORDS.install, use: false, tick: false, setup: true };
  if (offer.provider) return { text: FREE_WORDS.inUse(offer.provider), use: false, tick: false };
  if (offer.state === 'make') return { text: FREE_WORDS.make, use: false, tick: false };
  if (offer.state === 'empty') return { text: FREE_WORDS.empty, use: false, tick: false };
  return { text: FREE_WORDS.more, use: true, tick: offer.trains.length > 0 && !offer.consented };
}

/** The offer of this computer's TRouteAI (GET ~/api/gatewayhost/trouteai/free), or null: never an error. */
export async function loadFreeOffer() {
  try {
    const r = await api('~/api/gatewayhost/trouteai/free');
    return offered(r) ? r.offer : null;
  } catch {
    return null;
  }
}
