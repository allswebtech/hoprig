// TRouteAI's own page (#/providers/trouteai): is it running, open it, what is in it, and everything to manage it.
// The first phone screen holds five things and nothing dangerous: the status line, Open TRouteAI, the Accounts (its head,
// Read limits now, up to three compact rows), Add account and the top of the first fold. The rest is one press away in
// folds that start closed: Combos, Public address, Share with your other computers, Manage (where Stop and Remove are).
// One load when the page opens or after a press; nothing polls except a set-up while it runs. Every press goes to this computer's own routes
// (/api/gatewayhost/trouteai/…); Start goes at once, Restart too while no session works through it, every other change asks first. The router (web/accounts.js) hands #/providers/trouteai to trouteaiPage.
import { icon } from './icons.js';
import { add, ago, api, btn, confirmSheet, copyText, fill, h, link, machine, toast } from './lib.js';
import { NO_CHANGE, errorBox, fold, okBox, skeletonRows, toggle } from './shell.js';
import { addSharedRow, sharing } from './gateways.js';
import { busy } from './joinlink.js';
import { accountRow, addSheet, combosPart, keysSheet, openGatewayPage, publicOffWords } from './trouteai.js';
import { bootSheet, jobPart, lingerLine, passwordSheet, removeIt, restartIt, showFirst, showLog, startIt, stopIt, updateIt, versionPart } from './gatewayacts.js';

const ID = 'trouteai';
const T = (p) => `~/api/gatewayhost/${ID}${p}`;
/** Accounts shown before "All N accounts". */
export const ROWS_SHOWN = 5;
/** The first TRouteAI that the public address, the provider list and the signed-in page need (the server decides by the version). */
export const GATEWAY_NEEDS = '1.0.13';
export const PUBLIC_SENTENCE = 'Anyone on the internet can then reach two things at this address: TRouteAI\'s page, behind its password, and its model address, behind its keys.';

/** The one line of what a refused public address needs, and the press that fixes it: [sentence, kind]. */
export function publicNeed(p) {
  const words = {
    'link-custom': [p.why && /token/.test(p.why) ? p.why : 'Hoprig\'s public link is not a Custom one yet. In Settings, Public link, choose Custom (your own domain on a named tunnel), then come back here.', 'settings'],
    'link-off': ['Hoprig\'s public link is off. In Settings, Public link, turn it on, then come back here.', 'settings'],
    'first-password': ['TRouteAI still uses its first password. Set your own first.', 'password'],
    'no-password': ['TRouteAI has no password. Set one first.', 'password'],
    'open-api': ['TRouteAI answers its model address without a key, so it stays private.', null],
    'not-running': ['Start TRouteAI first.', 'start'],
    'gateway-old': [`The public address needs TRouteAI ${GATEWAY_NEEDS}: only from that version does it treat a request for a public name as from outside. Press Update.`, 'update'],
    'dns-taken': [`There is already a DNS record for ${p.hostname} in Cloudflare. Delete it there first.`, null],
  }[p.need];
  return words || [p.why || 'TRouteAI\'s public address cannot be turned on now.', null];
}

/** The public address fold: its words by state. `ctx`: { computer, reload, out, g, port }. */
function publicFold(p, ctx) {
  const on = p.state === 'on';
  const f = fold('trouteai-public', `Public address · ${on ? 'On' : 'Off'}`);
  const body = f.querySelector('.fold-body');
  // A Cancel and a refusal both put the switch back (shell.js keepSwitch); a refusal is said in the box below.
  const sw = toggle(on ? 'Reach TRouteAI from anywhere' : `Reach TRouteAI from anywhere${p.hostname ? ` at https://${p.hostname}` : ''}`, on, async (want) => {
    const ok = await confirmSheet(want
      ? { title: 'Open TRouteAI to the internet?', text: `${PUBLIC_SENTENCE} TRouteAI restarts once so its own links use this address. Sessions that use it wait a moment.`, ok: 'Turn on' }
      : { title: 'Close TRouteAI to the internet?', text: 'The address stops leading to TRouteAI, and TRouteAI restarts once. Its DNS record stays in Cloudflare: delete it there if you no longer need it.', ok: 'Turn off', danger: true });
    if (!ok) throw NO_CHANGE;
    try {
      const r = await api(T('/public'), { confirm: ctx.computer, on: want });
      fill(ctx.out, okBox((r.lines || []).join('. ') || (want ? 'TRouteAI has a public address.' : 'TRouteAI is closed to the internet.')));
    } catch (e) {
      fill(ctx.out, errorBox(e));
      throw NO_CHANGE;
    }
    ctx.reload();
    return true;
  });
  if (on) {
    fill(body,
      h('div.btnrow', h('input.field.mono', { value: p.url, readonly: true, 'aria-label': 'TRouteAI public address', onfocus: (e) => e.target.select() }),
        btn('secondary', { icon: 'copy', label: 'Copy', onclick: async () => toast((await copyText(p.url)) ? 'Address copied' : 'Copy did not work') }),
        h('a.btn.secondary', { href: p.url, target: '_blank', rel: 'noopener noreferrer' }, 'Open')),
      p.answers === false ? h('p.hint', 'It does not answer from here yet.') : null,
      p.linkOn === false ? h('p.hint', 'It does not answer until Hoprig\'s public link is on again.') : null,
      p.told === false ? h('p.hint', 'TRouteAI uses this address for its own links after its next restart (Restart is under Manage).') : null,
      h('p.hint', PUBLIC_SENTENCE), sw);
    return f;
  }
  if (p.state === 'unavailable') {
    const [sentence, kind] = publicNeed(p);
    fill(body, h('p.hint', sentence),
      kind === 'settings' ? h('a.btn.secondary', { href: link('#/settings/public-link') }, 'Open Settings, Public link') : null,
      kind === 'password' ? btn('secondary', { icon: 'key', label: 'Set a new password', onclick: () => passwordSheet(ctx) }) : null,
      kind === 'start' ? btn('secondary', { icon: 'play', label: 'Start', onclick: (e) => startIt(ctx, e.currentTarget) }) : null,
      kind === 'update' ? btn('secondary', { icon: 'download', label: 'Update', onclick: (e) => updateIt(ctx, e.currentTarget) }) : null);
    return f;
  }
  fill(body, h('p.hint', PUBLIC_SENTENCE), sw);
  return f;
}

/** A row of the Manage fold: a title, what it is now, and the press. */
const manageRow = (ic, title, sub, onclick, cls = '') => h(`button.row${cls}`, { type: 'button', onclick },
  h('span.row-icon', icon(ic)), h('span.row-main', h('span.row-title', title), sub ? h('span.row-sub', sub) : null), icon('chevronRight', { size: 18 }));

function manageFold(ctx, gw) {
  const { g } = ctx;
  const boot = g.service && (g.service.kind === 'systemd' || g.service.kind === 'launchd');
  return fold('trouteai-manage', 'Manage',
    h('div', { role: 'status' }, ctx.out),
    lingerLine(ctx.host, ctx.out, ctx.reload),
    h('div.rows',
      boot ? manageRow('restore', 'Start at boot', g.service.made ? 'On' : 'Off', () => bootSheet(ctx)) : null,
      g.running ? manageRow('refresh', 'Restart', null, (e) => restartIt(ctx, e.currentTarget)) : null,
      // What Update brings: the version this Hoprig sets up (never the newest on npm), beside the one there now.
      manageRow('download', 'Update', g.pin ? `${g.version ? `Version ${g.version} now · ` : ''}this Hoprig sets up ${g.pin}` : gw && gw.version ? `Version ${gw.version}` : null, (e) => updateIt(ctx, e.currentTarget)),
      manageRow('key', 'Password', null, () => passwordSheet(ctx)),
      manageRow('text', 'Log', null, () => showLog(ctx)),
      g.running ? manageRow('key', 'Keys Hoprig made', null, () => keysSheet(ctx)) : null,
      g.firstWaiting ? manageRow('key', 'Show what it printed first', null, () => showFirst(ctx)) : null,
      g.running ? manageRow('stop', 'Stop', null, (e) => stopIt(ctx, e.currentTarget)) : null,
      manageRow('trash', 'Remove TRouteAI', null, (e) => removeIt(ctx, e.currentTarget), '.tr-danger')));
}

/**
 * When TRouteAI runs but does not work (its pages or its model list fail), or does not start because a part of its
 * install is missing: the first line, the one line why (the server's words) and the one press that mends it. Null when the
 * server said nothing is wrong.
 */
export function brokenFacts(g) {
  if (!g || g.works !== false || !g.worksWhy) return null;
  return { first: 'TRouteAI runs but does not work.', why: g.worksWhy, button: g.mend === 'update' ? 'Update' : 'Restart' };
}

/** The status line: a dot, the state, the version, the computer, and whether sessions use it (and which gateway they use instead). */
function statusLine(ctx, gw, others = []) {
  const { g } = ctx;
  const used = gw && gw.usedAs;
  const broken = g.running ? brokenFacts(g) : null;
  const first = broken ? broken.first : g.running ? ['Running', gw && gw.version ? `version ${gw.version}` : null, `on ${ctx.computer}`].filter(Boolean).join(' · ') : 'Not running';
  return h('div.tr-status', { role: 'status' },
    h('div.tr-state', h(`span.tr-dot.${g.running && !broken ? 'on' : 'off'}`, { 'aria-hidden': 'true' }), h('span.tr-state-text', first),
      g.running ? null : btn('primary', { icon: 'play', label: 'Start', onclick: (e) => startIt(ctx, e.currentTarget) })),
    used
      ? h('p.hint', 'Your sessions use it as ', h('a', { href: link(`#/providers/${encodeURIComponent(used.name)}`) }, used.label || used.name), g.running ? null : g.problem ? ', so they cannot answer until it runs.' : '. The first session on that provider starts it again.')
      : h('p.hint', 'Your sessions do not use it yet.', others.length ? ` ${otherWords(others)}` : ''));
}

/** Which provider the sessions use instead, and which gateway it goes through (a provider that points at another gateway). */
export const otherWords = (others) => {
  const a = others[0];
  const where = a.viaGateway ? a.viaGateway.title : `${a.remote.title || 'a gateway'} on ${a.remote.computer}`;
  return `${a.label} goes through ${where}${others.length > 1 ? `, and ${others.length - 1} more through other gateways` : ''}.`;
};

/** Why it is not running, as far as the computer knows: what Start does, and the end of its log. Filled when the log is read. */
function whyStopped(ctx, { start = true } = {}) {
  // Where it listens is the server's own sentence (gateway/trouteai.mjs listensSentence): a host name is not a network.
  const lead = start ? h('p.hint', `Start runs it on port ${ctx.g.port}.${ctx.g.listens ? ` ${ctx.g.listens}` : ''}`) : null;
  const box = h('div.tr-why', { role: 'status' }, lead);
  api(T('/log')).then((r) => {
    const tail = (r.lines || []).slice(-4);
    fill(box, lead,
      tail.length ? [h('p.hint', 'The end of its log:'), h('pre.output', tail.join('\n'))] : h('p.hint', 'Its log is empty: it has not written anything yet.'));
  }).catch(() => {});
  return box;
}

/** The accounts: its head with Read limits now, then up to five compact rows, then "All N accounts". */
function accountsPart(ctx, accounts, first) {
  const list = h('div.rows');
  let all = false;
  let limits = first;
  const paint = () => {
    const shown = all ? accounts : accounts.slice(0, ROWS_SHOWN);
    fill(list, ...(accounts.length
      ? [...shown.map((a) => accountRow(a, limits && limits[a.id], ctx, ctx.reload)),
        !all && accounts.length > ROWS_SHOWN ? h('button.row.tr-more', { type: 'button', onclick: () => { all = true; paint(); } }, h('span.row-main', h('span.row-title', `All ${accounts.length} accounts`)), icon('chevronDown', { size: 18 })) : null]
      : [h('p.hint', 'No account yet. Add the provider your coding tools should use.')]));
  };
  paint();
  // Read limits now: every turned-on account is asked live, then the rows show what came back.
  const reread = async (e) => {
    const me = e.currentTarget;
    me.disabled = true;
    try {
      const got = {};
      for (const a of accounts.filter((x) => x.on)) Object.assign(got, (await api(T(`/limits?account=${encodeURIComponent(a.id)}`))).limits);
      limits = got;
      paint();
      toast('Limits read');
    } catch (er) {
      toast(er, { kind: 'error', ms: 9000 });
    }
    me.disabled = false;
  };
  return h('div.tr-accounts',
    h('div.tr-acchead', h('h2.group-head', h('span', 'Accounts'), accounts.length ? h('span.group-count', String(accounts.length)) : null),
      accounts.length ? btn('small secondary', { icon: 'refresh', label: 'Read limits now', onclick: reread }) : null),
    list);
}

/** What TRouteAI is and what the one press does, above Set up on a computer where it is not set up. */
export const SETUP_LEAD = 'TRouteAI is a free gateway on this computer: with it, Claude Code uses OpenAI, Gemini, OpenRouter or a local model. Set up installs it, starts it and adds it as a provider, in about a minute.';

// The steps a set-up says as it goes (src/gateway/trouteai.mjs setupShippedGateway), each up to its "…".
const STEP = /^(?:Installing|Starting|Waiting until|Making the key)[^…]*…/;
/** The newest step of a set-up's lines in plain words ("Installing TRouteAI…"), or null. */
export function stepOf(lines) {
  for (let i = lines.length - 1; i >= 0; i -= 1) {
    const m = STEP.exec(String(lines[i]));
    if (m) return m[0];
  }
  return null;
}

/**
 * Set up in one press (POST …/setup, src/addons/gatewayhost.mjs), with no second question: the step it is at in plain
 * words, what it runs in a closed fold, and a failure in its one sentence with npm's short tail under Details. `job`: a
 * set-up this page found running or failed when it opened (a reload, a second browser), shown as it is. It follows a
 * running job once a second until it ends (the one wait of this page); `done()` draws the page again after it worked,
 * `alive()` ends the following when the page is left. `head`: the page's state line, which says the same as the step
 * below it (never "is not set up" above "Waiting until TRouteAI is ready…").
 */
/** The gateway page's one sentence (R-21): what a gateway is, and why one is worth having. */
export const GATEWAY_INTRO = 'One address on this computer that passes sessions to other AI providers, so a limit or a phone still works.';
export const SETTING_UP = 'Setting up TRouteAI on this computer…';
export const NOT_SET_UP = 'TRouteAI is not set up on this computer.';
function setupPart({ computer, job = null, lead = null, label = 'Set up TRouteAI', done, alive, head = null }) {
  const box = h('div.tr-setup');
  const pre = h('pre.output');
  const step = h('div', { role: 'status', 'aria-live': 'polite' });
  const lines = [];
  const say = (text) => head && fill(head, text);
  const idle = (failed = null) => (say(NOT_SET_UP), fill(box,
    failed ? [errorBox(failed.error, null, (failed.tail || []).join('\n')), failed.endedAt ? h('p.hint', `Tried ${ago(failed.endedAt)}.`) : null] : lead ? h('p.hint', lead) : null,
    btn('primary', { icon: 'play', label: failed ? 'Set up again' : label, onclick: (e) => { e.currentTarget.disabled = true; start(); } })));
  async function follow(from) {
    say(SETTING_UP);
    fill(step, busy(stepOf(lines) || 'Setting up TRouteAI…'));
    fill(box, step, h('p.hint', 'It takes about a minute. It goes on if you leave this page, and this page shows where it is when you come back.'),
      h('details.adv', h('summary', 'What it runs'), pre));
    for (;;) {
      await new Promise((r) => setTimeout(r, 1000));
      if (!alive()) return undefined;
      let j;
      try {
        j = await api(T(`/setup/job?from=${from}`));
      } catch (e) {
        return fill(box, errorBox(e, () => follow(from)));
      }
      if (j.lines.length) {
        lines.push(...j.lines);
        add(pre, `${j.lines.join('\n')}\n`);
        fill(step, busy(stepOf(lines) || 'Setting up TRouteAI…'));
      }
      from = j.next;
      if (!j.running) {
        if (!j.result || j.result.ok) {
          if (j.result) toast('TRouteAI is set up');
          return done();
        }
        return idle({ ...j.result, endedAt: j.endedAt });
      }
    }
  }
  async function start() {
    try {
      await api(T('/setup'), { confirm: computer });
    } catch (e) {
      idle();
      return add(box, errorBox(e));
    }
    lines.length = 0;
    fill(pre);
    return follow(0);
  }
  if (job && job.running) {
    lines.push(...job.lines);
    fill(pre, job.lines.length ? `${job.lines.join('\n')}\n` : '');
    follow(job.next);
  } else idle(job && job.result && !job.result.ok ? { ...job.result, endedAt: job.endedAt } : null);
  return box;
}

/** #/providers/trouteai. `frame` is the page frame the router passes. */
export function trouteaiPage({ frame }) {
  const body = h('div.tr-page', skeletonRows(3));
  frame({ title: 'TRouteAI', intro: GATEWAY_INTRO, introOnPhone: false, page: 'providers', back: link('#/providers'), backLabel: 'Providers', body: [body] });
  let alive = true;

  async function load() {
    if (machine.current) return fill(body, h('p.hint', 'TRouteAI\'s page is for the computer you are on. Open this dashboard on that computer to manage its TRouteAI.'));
    let host;
    let gws;
    let accts;
    let job;
    let addonJob;
    try {
      host = await api('~/api/gatewayhost');
      gws = await api('~/api/gateways/all').catch(() => null);
      accts = await api('~/api/accounts').catch(() => null);
      // A set-up that runs or failed (started on another page, or before a reload): shown as it is, never hidden.
      job = await api(T('/setup/job?from=0')).catch(() => null);
      // An Install, Update or Remove that runs (pressed before a reload, or in another browser), or ended a moment ago.
      addonJob = await api(`/api/addons/${ID}/job?from=0`).catch(() => null);
    } catch (e) {
      return alive && fill(body, errorBox(e, load));
    }
    if (!alive) return;
    const g = (host.gateways || []).find((x) => x.id === ID && !x.defined);
    if (!g) return fill(body, errorBox('This version of Hoprig has no TRouteAI to manage.'));
    const gw = gws && gws.computers && gws.computers[0] ? gws.computers[0].gateways.find((x) => x.id === ID) : null;
    const out = h('div', { role: 'status' });
    // `via`: the providers that go through it, for the question before a Restart (gatewayacts.js restartQuestion).
    const ctx = { g, host, computer: host.computer, port: g.port, out, reload: load, signedIn: host.signedIn || [], via: accts ? (accts.accounts || []).filter((a) => a.viaGateway && a.viaGateway.id === ID).map((a) => a.name) : null };
    if (job && job.running) {
      const head = h('p.tr-state-text', SETTING_UP);
      return fill(body, h('div.tr-status', head), setupPart({ computer: host.computer, job, done: load, alive: () => alive, head }));
    }
    const failedJob = job && job.result && !job.result.ok ? job : null;
    const jobNow = jobPart(g, addonJob, load);
    if (!g.installed) {
      const head = h('p.tr-state-text', NOT_SET_UP);
      return fill(body, h('div.tr-status', head), jobNow,
        setupPart({ computer: host.computer, job: failedJob, lead: SETUP_LEAD, done: load, alive: () => alive, head }),
        // Another computer's gateway is the other way to the same providers: said as that, not as a second set-up.
        h('p.hint.tr-or', 'Or use a gateway that another computer of yours shares:'), addSharedRow(load));
    }
    const others = ((accts && accts.accounts) || []).filter((a) => (a.viaGateway && a.viaGateway.id !== ID) || a.remote);
    const parts = [statusLine(ctx, gw, others), jobNow];
    // A set-up that failed after its install worked (the start, the ready wait, the token, the key) is shown in every state
    // here, with Set up again, until sessions use it or a new set-up runs.
    if (!(gw && gw.usedAs) && (failedJob || (g.running && !brokenFacts(g)))) parts.push(setupPart({ computer: host.computer, job: failedJob, label: 'Use it for my sessions', done: load, alive: () => alive }));
    const broken = brokenFacts(g);
    const problem = broken ? g.problem : g.problem || g.restart; // a Restart line would repeat the press of the line why
    if (broken) {
      // It listens but does not work, or a part of its install is missing: the line why and the one press, before anything
      // that would ask it for its accounts (nothing is asked of a copy that is known to fail).
      const brokenBanner = h('div.banner.warn', icon('alert', { size: 18 }), h('span', broken.why),
        btn('small secondary', { label: broken.button, onclick: (e) => (broken.button === 'Update' ? updateIt(ctx, e.currentTarget) : restartIt(ctx, e.currentTarget)) }));
      parts.push(brokenBanner);
      if (g.running) {
        parts.push(whyStopped(ctx, { start: false }), addSharedRow(load), manageFold(ctx, gw));
        return fill(body, ...parts);
      }
    }
    if (problem) {
      parts.push(h('div.banner.warn', icon('alert', { size: 18 }), h('span', problem),
        g.problem ? btn('small secondary', { label: 'Update', onclick: (e) => updateIt(ctx, e.currentTarget) }) : btn('small secondary', { label: 'Restart', onclick: (e) => restartIt(ctx, e.currentTarget) })));
    }
    // Which version runs and which this Hoprig sets up, in one line (a newer one on npm comes with a newer Hoprig). Its
    // Update is beside it only when no line above has one already; nothing changes by itself.
    parts.push(versionPart(g, { quiet: Boolean(jobNow && jobNow.dataset.ended === 'ok'), update: broken || problem ? null : (el) => updateIt(ctx, el) }));
    if (!g.running) {
      parts.push(whyStopped(ctx), addSharedRow(load), manageFold(ctx, gw));
      return fill(body, ...parts);
    }
    // Its program runs but nothing answers (the other list knocks on its port): its accounts would be refused, so they
    // are not asked for. One line says so, and Manage has Restart.
    if (gw && gw.running === false) {
      parts.push(h('div.banner.warn', icon('alert', { size: 18 }), h('span', 'It runs, but it does not answer yet. Restart it under Manage.')), addSharedRow(load), manageFold(ctx, gw));
      return fill(body, ...parts);
    }
    const hint = h('div.tr-open-hint', { role: 'status' });
    let pub = { state: 'unavailable', need: 'not-running' };
    let accounts = { accounts: [] };
    let limits = null;
    try {
      [pub, accounts] = await Promise.all([api(T('/public')).catch(() => pub), api(T('/accounts'))]);
      limits = (await api(T('/limits')).catch(() => ({ limits: null }))).limits;
    } catch (e) {
      parts.push(errorBox(e, load), manageFold(ctx, gw));
      return fill(body, ...parts);
    }
    ctx.computer = accounts.computer || ctx.computer;
    const pubFold = publicFold(pub, ctx);
    const goPublic = () => {
      pubFold.open = true;
      pubFold.scrollIntoView({ block: 'center' });
    };
    const openState = { computer: ctx.computer, port: g.port, signedIn: ctx.signedIn, publicUrl: pub.state === 'on' ? pub.url : null, goPublic };
    const onLoop = ['localhost', '127.0.0.1', '[::1]', '::1'].includes(location.hostname);
    const paintHint = (t, more) => fill(hint, t ? h('p.hint', t) : null, more);
    if (!onLoop && !openState.publicUrl) paintHint(publicOffWords(openState), btn('small secondary', { label: 'Go to Public address', onclick: goPublic }));
    openState.update = () => updateIt(ctx);
    parts.push(
      h('div.tr-open', btn('primary block', { icon: 'external', label: 'Open TRouteAI', onclick: () => openGatewayPage(openState, paintHint) }), hint,
        h('p.hint', 'Accounts, combos, its password and the public address are managed on this page. Its other settings are on its own page: the button opens it, signed in.')),
      accountsPart(ctx, accounts.accounts, limits),
      h('div.savebar.start', btn('secondary', { icon: 'plus', label: 'Add account', onclick: () => addSheet({ computer: ctx.computer, port: g.port, signedIn: ctx.signedIn, update: () => updateIt(ctx) }, load) })),
      combosPart({ computer: ctx.computer }),
      pubFold);
    parts.push(gw && gw.ready ? sharing(gw, load, `Share with your other computers · ${gw.shared ? 'On' : 'Off'}`) : addSharedRow(load));
    parts.push(manageFold(ctx, gw));
    fill(body, ...parts);
  }
  load();
  return () => { alive = false; };
}
