// Home on a new install (the first-run design): ONE card of two steps instead of the empty Home. Step 1 signs in to
// Claude (found already done when Claude Code is signed in on this computer); step 2 starts the first session, in a new
// project (New project: the same project as Workspace's New project, with git and the workspace's files) or in the
// person's own folder. It goes when the first session exists (a session on Home), or when he closes it; nothing else
// closes it, so a New project pressed before the sign-in leaves step 1 in view (Get started then shows it).
import { claudeSignIn } from './claudelogin.js';
import { markFirstChat } from './chat/firstchat.js';
import { icon } from './icons.js';
import { api, btn, fill, h, link, toast } from './lib.js';
import { FREE_LINK, FREE_WORDS, loadFreeOffer } from './freewords.js';

/** The words of the card (a test holds them). */
export const FIRST_WORDS = {
  title: 'Welcome to Hoprig',
  signIn: 'Sign in to Claude',
  signedIn: 'Signed in to Claude',
  providerReady: 'Provider ready',
  signInButton: 'Sign in',
  paid: 'No Claude plan? Pay as you use',
  key: 'Have a key, or another AI company? Add provider',
  start: 'Start your first session',
  project: 'New project',
  projectNext: 'a new folder with git, ready in a minute',
  own: 'My own folder',
  ownNext: 'pick a folder already on this computer',
};

/** Where New project leads: Workspace's New project, the one project maker (src/pcsetup/project.mjs projectNew). */
export const NEW_PROJECT = '#/new-project';

/**
 * Whether Home shows the first-run card: the checklist is there, this dashboard is not a hub, the card was not closed
 * (or marked done by a first chat) and this computer has no session at all.
 */
export const isFirstRun = ({ onb, hub, dismissed, sessions }) => !!(onb && Array.isArray(onb.steps) && !hub && !dismissed && sessions === 0);

/** Step 1 as the server lists it: { done, action }, and `by` the provider's label when a provider did it, not a sign-in. */
export const signInStep = (onb) => {
  const s = onb && Array.isArray(onb.steps) ? onb.steps.find((x) => x.id === 'claude') : null;
  const by = s && s.done && s.by && s.by.label ? { by: String(s.by.label) } : {};
  return { done: !!(s && s.done), action: s && !s.done ? s.action : null, ...by };
};

/**
 * A folder of its own and a chat in it at once (POST /api/onboarding/first-chat, an empty folder without git). The card
 * no longer uses it: its New project is Workspace's (NEW_PROJECT). Kept for the address and older pages.
 */
export async function newProject() {
  try {
    const { dir } = await api('~/api/onboarding/first-chat', {});
    markFirstChat();
    await (await import('./chat/start.js')).startChat(dir, {});
  } catch (e) {
    toast(e, { kind: 'error' });
  }
}

/** The card. `o`: { refresh(), run(action) (the checklist's own way to install Claude Code), onDismiss() }. */
export function firstRunCard(onb, o = {}) {
  const one = signInStep(onb);
  const w = FIRST_WORDS;
  const mark = (done) => h('span.gs-mark', done ? icon('check', { size: 14 }) : h('span.gs-dot'));
  // No plan and no key: the shipped gateway's Free combo, only where this computer's copy has it (web/freewords.js).
  const free = h('span.gs-free');
  if (!one.done) loadFreeOffer().then((offer) => offer && !offer.provider && fill(free, h('a.gs-paid', { href: link(FREE_LINK) }, FREE_WORDS.first)));
  const signIn = h('li.gs-step' + (one.done ? '.done' : '.next'),
    mark(one.done),
    h('span.gs-body', h('span.gs-title', !one.done ? w.signIn : one.by ? `${w.providerReady}: ${one.by}` : w.signedIn),
      one.done ? null : h('a.gs-paid', { href: '#', onclick: (e) => { e.preventDefault(); claudeSignIn({ done: o.refresh, console: true }); } }, w.paid),
      // A key, or Kimi, GLM, DeepSeek, OpenAI and the rest: Providers with its Add provider sheet open.
      one.done ? null : h('a.gs-paid', { href: link('#/providers?show=add') }, w.key),
      one.done ? null : free),
    one.done ? null : h('button.btn.small.primary', { type: 'button', onclick: () => (one.action && one.action.kind === 'install-claude' && o.run ? o.run(one.action) : claudeSignIn({ done: o.refresh })) },
      one.action && one.action.kind === 'install-claude' ? one.action.label || 'Install Claude Code' : w.signInButton));
  // Each choice says what happens next, one line each under the step's title.
  const start = h('li.gs-step' + (one.done ? '.next' : ''),
    mark(false),
    h('span.gs-body', h('span.gs-title', w.start),
      h('span.gs-detail', `${w.project}: ${w.projectNext}`),
      h('span.gs-detail', `${w.own}: ${w.ownNext}`)),
    h('span.gs-buttons',
      h(`a.btn.small.${one.done ? 'primary' : 'secondary'}`, { href: link(NEW_PROJECT) }, h('span', w.project)),
      // My own folder: the folder list itself (New session's Another folder), not the projects.
      btn('secondary.small', { label: w.own, onclick: async () => (await import('./newsession-popup.js')).openNewSession({ folder: true }) })));
  return h('section.getstarted.firstrun', { 'aria-label': w.title },
    h('header.gs-head', h('h2.gs-heading', w.title),
      h('button.btn.icon.ghost.small', { type: 'button', title: 'Close', 'aria-label': 'Close', onclick: o.onDismiss }, icon('x', { size: 16 }))),
    h('ol.gs-steps', signIn, start));
}
