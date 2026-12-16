// Home → "Get started": the steps a new owner goes through (GET /api/onboarding, src/setup/onboarding.mjs), as a
// compact checklist. Done steps are ticked and quiet, the next one is prominent with its one button, optional ones
// wait under "Not needed now". Once every required step is done it shrinks to one line; closing it is remembered on the
// server (server.getStartedDismissed), so it stays closed on the phone too.
import { icon } from './icons.js';
import { add, api, btn, fill, h, link, openSheet, toast } from './lib.js';
import { linkBrainSheet } from './brainlink.js';
import { claudeSignIn } from './claudelogin.js';
import { signIn } from './computers.js';
import { errorBox, okBox, quietNav } from './shell.js';
import { gitDone, gitRows, openGitSetup } from './gitsetup.js';
import { firstRunCard, isFirstRun } from './firstrun.js';
import { store } from './store.js';
import { SETTINGS_ALIASES } from './settings.js';

/** Where a "page" action leads. */
export const TARGETS = {
  'pc/setup': '#/computer/setup',
  'pc/projects': '#/workspace',
  'settings/skills': '#/skills',
  'settings/signin-device': `#/settings/${SETTINGS_ALIASES['signin-device']}`,
  'settings/accounts': '#/providers',
  'settings/computers': '#/computers',
};

export const PITCH = 'Install it on a fresh computer and it sets everything up; on a computer that already has things, it shows what is there and sets up what is missing.';

/**
 * A hub (`hoprig setup --hub`: a small server that links the owner's computers and codes on none) gets its own short
 * checklist instead of the coding one: it is reachable, a first computer joined, the phone signed in. `onb` is the
 * server's checklist (its "phone" step is reused), `ctx`: { https, joined }. The same shape as GET /api/onboarding.
 */
export function hubOnboarding(onb, { https, joined }) {
  const phone = onb && Array.isArray(onb.steps) ? onb.steps.find((s) => s.id === 'phone') : null;
  const steps = [
    { id: 'reachable', title: 'This main computer is reachable', done: !!https, optional: false,
      detail: https ? 'Open over HTTPS at its own address.' : 'Open it at its HTTPS address; the setup of the main computer gives it one.', action: https ? null : { kind: 'page', target: 'settings/security' } },
    { id: 'computer', title: 'A first computer joined', done: !!joined, optional: false,
      detail: joined ? '' : 'Add the computer you code on: its sessions then show here.', action: { kind: 'page', target: 'settings/computers' } },
    { id: 'phone', title: phone ? phone.title : 'Your phone signed in', done: !!(phone && phone.done), optional: false,
      detail: phone ? phone.detail : '', action: phone ? phone.action : { kind: 'page', target: 'settings/signin-device' } },
  ];
  return { steps, done: steps.filter((s) => s.done).length, total: steps.length };
}

/** True when this dashboard is a hub: marked by its setup, or (an older setup) no Claude Code here and others linked. */
/**
 * The coding checklist with the Git and GitHub step added (GET /api/workspace/git `g`; null: an older computer, the
 * list as the server gave it). It comes after the server's steps; its button opens the guided terminal step.
 */
export function withGitStep(onb, g) {
  if (!onb || !Array.isArray(onb.steps) || !g || onb.steps.some((s) => s.id === 'git')) return onb;
  const done = gitDone(g);
  const step = { id: 'git', title: 'Git and GitHub set up', optional: true, done,
    // Only what set-up lacks: files not saved yet are the brain row's daily line, never this step's.
    detail: done ? `signed in as ${g.gh.account}` : gitRows(g).filter((r) => !r.ok && !(r.id === 'brain' && g.brain && g.brain.remote && g.brain.upstream)).map((r) => `${r.title[0].toLowerCase()}${r.title.slice(1)}: ${r.text[0].toLowerCase()}${r.text.slice(1)}`).join('; '),
    action: done ? null : { kind: 'git' } };
  // Optional, like the rules, the phone and the skills: a first session needs only Claude Code, the tools and a project.
  return { ...onb, steps: [...onb.steps, step] };
}

export function isHub(own, onb, computers) {
  if (own && own.hub) return true;
  const claude = onb && Array.isArray(onb.steps) ? onb.steps.find((s) => s.id === 'claude') : null;
  return !!(claude && !claude.done && /not installed/i.test(claude.detail || '') && computers > 1);
}

/**
 * What to show. mode: "hidden" (closed by the owner, or nothing to show), "open" (a required step is missing) or
 * "collapsed" (every required step done). `next` is the first required step not done.
 */
export function planGetStarted(onb, { dismissed = false } = {}) {
  if (!onb || !Array.isArray(onb.steps) || !onb.steps.length) return { mode: 'hidden', steps: [], later: [], next: null, done: 0, total: 0, claudeReady: false };
  // One list: the steps a first session needs and every step done, ticked; "Not needed now" holds only steps not done.
  // The count is of that one list, the same closed and open.
  const steps = onb.steps.filter((s) => !s.optional || s.done);
  const later = onb.steps.filter((s) => s.optional && !s.done);
  const next = steps.find((s) => !s.optional && !s.done) || null;
  const done = steps.filter((s) => s.done).length;
  const total = steps.length;
  const claude = onb.steps.find((s) => s.id === 'claude');
  return {
    mode: dismissed ? 'hidden' : next ? 'open' : 'collapsed',
    steps, later, next, done, total,
    claudeReady: !!(claude && claude.done),
  };
}

/** "provider" said once in plain words, where a newcomer meets it first: the second-provider step. */
export const PROVIDER_PLAIN = 'A provider is what a session runs on: a Claude plan, an API key or a gateway.';

/** "Working rules" said once in plain words, under the step, done or not. */
export const RULES_PLAIN = 'Rules every session of Claude Code follows, yours to edit.';
export function withRulesWords(onb) {
  if (!onb || !Array.isArray(onb.steps)) return onb;
  return { ...onb, steps: onb.steps.map((s) => (s.id === 'rules' && s.done ? { ...s, detail: `${s.detail ? `${s.detail[0].toUpperCase()}${s.detail.slice(1).replace(/\.$/, '')}. ` : ''}${RULES_PLAIN}`, always: true } : s)) };
}

/** After the first session, while no phone is signed in: the card's next line leads to Settings → Phones. */
export const PHONE_LINE = 'Open it on your phone';
export const PHONE_PAGE = '#/settings/phones';
const phoneLine = () => h('a.gs-more.gs-phone', { href: PHONE_PAGE }, PHONE_LINE);
export const wantsPhone = (onb) => !!(onb && Array.isArray(onb.steps) && onb.steps.some((s) => s.id === 'phone' && !s.done));

/** The second-provider step with the plain words after its own detail (the step's title is the server's). */
export function withProviderWords(onb) {
  if (!onb || !Array.isArray(onb.steps)) return onb;
  return { ...onb, steps: onb.steps.map((s) => (s.id === 'account2' && !s.done ? { ...s, detail: `${s.detail ? `${s.detail.replace(/\.$/, '')}. ` : ''}${PROVIDER_PLAIN}` } : s)) };
}

/**
 * The skills step with the AI brain's skills that Claude Code does not read yet (GET /api/brain `skills.brainOnly`):
 * its detail says how many, and its button links the brain (the same sheet as the AI brain page). The count stays
 * the skills Claude Code loads, as on Skills and the AI brain page.
 */
export function withBrainSkills(onb, brainOnly) {
  if (!onb || !Array.isArray(onb.steps) || !(brainOnly > 0)) return onb;
  return { ...onb, steps: onb.steps.map((s) => (s.id === 'skills' ? { ...s, done: false, detail: skillsWords(s, brainOnly), action: { kind: 'link-brain' } } : s)) };
}

/**
 * The skills step's words when the AI brain holds skills Claude Code does not read yet: "skill" said once in plain
 * words, and "AI brain" or "link" not at all (a newcomer knows neither). The count Claude Code knows is the server's
 * (its detail starts with it); `more` is the brain's.
 */
export function skillsWords(step, more) {
  const n = step && step.done ? Number((/^(\d+)/.exec(step.detail || '') || [])[1]) || 0 : 0;
  const stored = `${more} more ${more === 1 ? 'is' : 'are'} stored but not switched on.`;
  if (n > 0) return `Claude Code knows ${n} extra ${n === 1 ? 'skill' : 'skills'} (a ready-made way of working). ${stored}`;
  return `${more} ${more === 1 ? 'skill' : 'skills'} (a ready-made way of working) ${more === 1 ? 'is' : 'are'} stored but not switched on.`;
}

/** The label of a step's one button. */
export function actionLabel(a) {
  if (!a) return null;
  if (a.kind === 'terminal' || a.kind === 'claude-login') return a.label || 'Open a terminal';
  if (a.kind === 'git') return 'Set up git and GitHub';
  if (a.kind === 'install-claude') return a.label || 'Install Claude Code';
  // A step that one press does names what it does (the server's label); an older Hoprig's step sends none.
  if (a.kind === 'request') return a.label || 'Do it';
  if (a.kind === 'link-brain') return 'Switch on';
  // The phone step's press makes a sign-in code at once (phoneSheet): the button says so.
  if (a.kind === 'page' && a.target === 'settings/signin-device') return 'Connect a phone';
  return 'Open';
}

/** Install Claude Code in the page (POST /api/onboarding/install-claude), its output live in a sheet. */
function installClaude(after) {
  let alive = true;
  openSheet({ title: 'Install Claude Code', subtitle: 'With its official installer, for you only (no administrator rights).', wide: true }, (close) => {
    const out = h('pre.output', { 'aria-live': 'polite' });
    const state = h('div', h('div.inline-busy', h('div.spinner.small', { 'aria-hidden': 'true' }), h('span', 'Installing…')));
    (async () => {
      try {
        await api('~/api/onboarding/install-claude', {});
      } catch (e) {
        return fill(state, errorBox(e));
      }
      let from = 0;
      for (;;) {
        await new Promise((r) => setTimeout(r, 800));
        if (!alive) return;
        const j = await api(`~/api/onboarding/job?from=${from}`).catch(() => null);
        if (!j) continue;
        if (j.lines.length) add(out, `${j.lines.join('\n')}\n`);
        out.scrollTop = out.scrollHeight;
        from = j.next;
        if (!j.running) {
          const ok = j.result && j.result.ok;
          return fill(state, ok ? okBox(`Claude Code ${j.result.version || ''} is installed. Next: sign in to Claude.`) : errorBox('It did not install: see the output, then try again.'),
            h('div.sheet-actions', btn('primary', { label: 'Close', onclick: () => close() })));
        }
      }
    })();
    return [out, state];
  }).then(() => {
    alive = false;
    after?.();
  });
}

/**
 * The phone step's sheet: the code of Settings → Phones (signIn of computers.js), made at once.
 * Only his press of the step's button makes a code; an address alone (#/settings/phones) never does.
 */
export function phoneSheet(after) {
  let alive = true;
  // No subtitle: the line under the code says how to scan it (it was said twice).
  return openSheet({ title: 'Connect a phone' }, () => {
    const parts = signIn({ isAlive: () => alive });
    // He pressed the step's button to get the code: it is shown now, not after a second press of the same words. The
    // button then makes another code, so it says so, as a second choice: an earlier code still works once until its
    // time (the server keeps each one apart).
    const make = parts[1] && typeof parts[1].querySelector === 'function' ? parts[1].querySelector('button') : null;
    if (make) {
      queueMicrotask(() => {
        make.click();
        make.className = make.className.replace(/\bprimary\b/, 'secondary');
        const label = make.querySelector('span');
        if (label) fill(label, 'Make a new code');
      });
    }
    return [...parts, h('p.hint', 'A new code does not end the one before: each works once, until its time runs out.')];
  }).then(() => {
    alive = false;
    after?.();
  });
}

/** Run a step's action: open a part of the page, install Claude Code or sign it in (in the page), a terminal session, or call a route. */
export async function runAction(a, after) {
  try {
    if (a.kind === 'git') {
      if (await openGitSetup()) after?.();
    } else if (a.kind === 'install-claude') installClaude(after);
    else if (a.kind === 'link-brain') await linkBrainSheet(after, { prefix: '~', switchOn: true }); // the button said Switch on
    else if (a.kind === 'claude-login') await claudeSignIn({ done: after }); // in the page, no terminal
    else if (a.kind === 'page' && a.target === 'settings/signin-device') await phoneSheet(after);
    else if (a.kind === 'page') location.hash = link(TARGETS[a.target] || '#/settings');
    else if (a.kind === 'terminal') {
      const r = await api('~/api/onboarding/run', { run: a.run });
      location.hash = `#/s/${encodeURIComponent(r.session)}`;
    } else if (a.kind === 'request') {
      await api(`~${a.path}`, a.body || {}, a.method || 'POST');
      toast('Done');
      after?.();
    }
  } catch (e) {
    toast(e, { kind: 'error' });
  }
}

/**
 * The checklist card, or null. `opts`: { dismissed, expanded, onDismiss, onToggle, refresh, firstRun, phone }.
 * `phone`: a session exists, so the card's next line is the way to the phone (while none is signed in).
 */
export function getStartedCard(onb, opts = {}) {
  const p = planGetStarted(onb, { dismissed: opts.dismissed });
  if (p.mode === 'hidden') return null;
  const phone = opts.phone && wantsPhone(onb) ? phoneLine() : null;
  // One count on the card ("N of M done"); the steps for later sit under "Not needed now" without a number of their own.
  const close = h('button.btn.icon.ghost.small', { type: 'button', title: 'Close Get started', 'aria-label': 'Close Get started', onclick: opts.onDismiss }, icon('x', { size: 16 }));
  if (p.mode === 'collapsed' && !opts.expanded) {
    return h('section.getstarted.collapsed', { 'aria-label': 'Get started' },
      h('span.gs-tick', icon('check', { size: 16 })),
      // The line itself opens the list: on a phone the folded card is this one line and its close mark
      // (page-home.css), and Open it on your phone and the steps not needed now are in the list it opens.
      h('button.gs-line', { type: 'button', 'aria-expanded': 'false', title: 'Show the steps', onclick: opts.onToggle }, h('strong', 'Get started'), ` · ${p.done} of ${p.total} done`),
      phone,
      p.later.length ? h('button.btn.small.ghost.gs-notnow', { type: 'button', onclick: opts.onToggle }, 'Not needed now') : null,
      close);
  }
  const step = (s) => {
    const isNext = p.next && s.id === p.next.id;
    return h(`li.gs-step${s.done ? '.done' : ''}${isNext ? '.next' : ''}`,
      h('span.gs-mark', s.done ? icon('check', { size: 14 }) : h('span.gs-dot')),
      h('span.gs-body',
        h('span.gs-title', s.title),
        s.detail && (isNext || !s.done || s.always) ? h('span.gs-detail', s.detail) : null),
      // Every open step has its button: a person who comes for one step (the phone) must not wait for the others.
      !s.done && s.action
        ? h(`button.btn.small${isNext ? '.primary' : '.secondary'}`, { type: 'button', onclick: () => runAction(s.action, opts.refresh) }, actionLabel(s.action))
        : null);
  };
  const head = h('header.gs-head',
    h('h2.gs-heading', 'Get started', h('span.gs-count', ` · ${p.done} of ${p.total} done`)),
    p.mode === 'collapsed' ? h('button.btn.small.ghost', { type: 'button', onclick: opts.onToggle }, 'Less') : null,
    close);
  const meter = h('div.gs-meter', { role: 'progressbar', 'aria-label': 'Steps done', 'aria-valuemin': 0, 'aria-valuemax': p.total, 'aria-valuenow': p.done }, h('i', { style: { width: `${p.total ? Math.round((p.done / p.total) * 100) : 0}%` } }));
  // Some steps done: only the next one, so the sessions stay in view; the rest opens in place.
  if (p.mode === 'open' && p.done > 0 && !opts.expanded) {
    return h('section.getstarted.compact', { 'aria-label': 'Get started' },
      head, meter,
      h('ol.gs-steps', step(p.next)),
      phone,
      h('button.gs-more', { type: 'button', onclick: opts.onToggle }, 'Show all steps'));
  }
  return h('section.getstarted', { 'aria-label': 'Get started' },
    head,
    opts.firstRun && (opts.expanded || p.done === 0) ? h('p.gs-pitch', PITCH) : null,
    meter,
    h('ol.gs-steps', p.steps.map(step)),
    phone,
    p.later.length
      ? h('details.gs-later', { open: p.mode === 'collapsed' },
        h('summary', 'Not needed now'),
        h('ol.gs-steps', p.later.map(step)))
      : null,
    p.mode === 'open' && p.done > 0 ? h('button.gs-more', { type: 'button', onclick: opts.onToggle }, 'Show less') : null);
}

/** Home's "Get started" area: loads the steps, keeps them fresh while Home is open. Returns { el, stop }. */
export function getStartedArea({ firstRun = () => false, onChange = () => {} } = {}) {
  const el = h('div.gs-area');
  let onb = null;
  let expanded = false;
  let timer = null;
  let stopped = false;
  const own = () => store.all.find((m) => m.machine === null) || null;
  const dismissed = () => !!(own() && own().getStartedDismissed);
  const hub = () => isHub(own(), onb, store.all.length);
  // On a hub the checklist is the hub's own (hubOnboarding); elsewhere the coding one from the server.
  let git = null; // GET /api/workspace/git, for the Git and GitHub step
  let brainOnly = 0; // GET /api/brain skills.brainOnly, for the skills step
  const steps = () => (onb && hub() ? hubOnboarding(onb, { https: location.protocol === 'https:', joined: store.all.length > 1 }) : withGitStep(withRulesWords(withBrainSkills(withProviderWords(onb), brainOnly)), git));
  // A new install with no session: the first-run card in place of the checklist (firstrun.js). The page's body gets the
  // class "first-run", which hides what an empty Home would show beside it (page-home.css).
  const first = () => isFirstRun({ onb, hub: hub(), dismissed: dismissed(), sessions: (own() && own().sessions ? own().sessions.length : 1) });
  const paint = () => {
    document.body.classList.toggle('first-run', first());
    // Until the first session the welcome card is all there is: no numbers in the menu.
    quietNav(first());
    if (first()) {
      fill(el, firstRunCard(onb, {
        refresh: load,
        run: (a) => runAction(a, load),
        onDismiss: async () => {
          try {
            await api('~/api/settings', { server: { getStartedDismissed: true } });
            await store.refresh();
            toast('Closed. At the foot of the Settings list, Show Get started again brings it back.', { ms: 8000, action: { label: 'Open Settings', run: () => (location.hash = link('#/settings')) } });
          } catch (e) {
            toast(e, { kind: 'error' });
          }
          paint();
          onChange();
        },
      }));
      return onChange();
    }
    fill(el, getStartedCard(steps(), {
      dismissed: dismissed(),
      expanded,
      firstRun: firstRun() && !hub(),
      phone: !firstRun() && !hub(),
      refresh: load,
      onToggle: () => {
        expanded = !expanded;
        paint();
      },
      onDismiss: async () => {
        try {
          await api('~/api/settings', { server: { getStartedDismissed: true } });
          await store.refresh();
          toast('Closed. At the foot of the Settings list, Show Get started again brings it back.', { ms: 8000, action: { label: 'Open Settings', run: () => (location.hash = link('#/settings')) } });
        } catch (e) {
          toast(e, { kind: 'error' });
        }
        paint();
        onChange();
      },
    }));
    onChange();
  };
  async function load() {
    clearTimeout(timer);
    try {
      let brain;
      [onb, git, brain] = await Promise.all([api('~/api/onboarding'), api('~/api/workspace/git').catch(() => null), api('~/api/brain').catch(() => null)]);
      brainOnly = (brain && brain.skills && brain.skills.brainOnly) || 0;
    } catch {
      onb = null; // another dashboard's token, an old server: no checklist
    }
    if (stopped) return;
    paint();
    timer = setTimeout(load, 60_000);
  }
  load();
  // Closed on another device, or the state arrived after the steps: draw again when "dismissed" changes.
  let was = '';
  const unsubscribe = store.subscribe(() => {
    const now = JSON.stringify([dismissed(), hub(), store.all.length]);
    if (now !== was) {
      was = now;
      if (onb) paint();
    }
  });
  return { el, repaint: paint, first, plan: () => planGetStarted(steps(), { dismissed: dismissed() }), stop: () => { stopped = true; clearTimeout(timer); unsubscribe(); document.body.classList.remove('first-run'); quietNav(false); } };
}
