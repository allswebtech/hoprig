// TRouteAI's own page (#/providers/trouteai): is it running, open it, what is in it, and everything to manage it.
// The first phone screen holds five things and nothing dangerous: the status line, Open TRouteAI, the Accounts (its head,
// Read limits now, up to three compact rows), Add account and the top of the first fold. The rest is one press away in
// folds that start closed: Combos, Public address, Share with your other computers, Manage (where Stop and Remove are).
// One load when the page opens or after a press; nothing polls. Every press goes to this computer's own routes
// (/api/gatewayhost/trouteai/…) and asks first. The router (web/accounts.js) hands #/providers/trouteai to trouteaiPage.
import { icon } from './icons.js';
import { api, btn, confirmSheet, copyText, fill, h, link, machine, toast } from './lib.js';
import { errorBox, fold, okBox, skeletonRows, toggle } from './shell.js';
import { addSharedRow, setupBlock, sharing } from './gateways.js';
import { accountRow, addSheet, combosPart, keysSheet, openGatewayPage, publicOffWords } from './trouteai.js';
import { bootSheet, lingerLine, passwordSheet, removeIt, restartIt, showFirst, showLog, startIt, stopIt, updateIt } from './gatewayacts.js';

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
  const sw = toggle(on ? 'Reach TRouteAI from anywhere' : `Reach TRouteAI from anywhere${p.hostname ? ` at https://${p.hostname}` : ''}`, on, async (want) => {
    const input = sw.querySelector('input');
    const ok = await confirmSheet(want
      ? { title: 'Open TRouteAI to the internet?', text: `${PUBLIC_SENTENCE} TRouteAI restarts once so its own links use this address. Sessions that use it wait a moment.`, ok: 'Turn on' }
      : { title: 'Close TRouteAI to the internet?', text: 'The address stops leading to TRouteAI, and TRouteAI restarts once. Its DNS record stays in Cloudflare: delete it there if you no longer need it.', ok: 'Turn off', danger: true });
    if (!ok) {
      input.checked = !want;
      return false;
    }
    try {
      const r = await api(T('/public'), { confirm: ctx.computer, on: want });
      fill(ctx.out, okBox((r.lines || []).join('. ') || (want ? 'TRouteAI has a public address.' : 'TRouteAI is closed to the internet.')));
    } catch (e) {
      input.checked = !want;
      fill(ctx.out, errorBox(e));
      return false;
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
      kind === 'start' ? btn('secondary', { icon: 'play', label: 'Start', onclick: () => startIt(ctx) }) : null,
      kind === 'update' ? btn('secondary', { icon: 'download', label: 'Update', onclick: () => updateIt(ctx) }) : null);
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
      g.running ? manageRow('refresh', 'Restart', null, () => restartIt(ctx)) : null,
      manageRow('download', 'Update', gw && gw.version ? `Version ${gw.version}` : null, () => updateIt(ctx)),
      manageRow('key', 'Password', null, () => passwordSheet(ctx)),
      manageRow('text', 'Log', null, () => showLog(ctx)),
      g.running ? manageRow('key', 'Keys Hoprig made', null, () => keysSheet(ctx)) : null,
      g.firstWaiting ? manageRow('key', 'Show what it printed first', null, () => showFirst(ctx)) : null,
      g.running ? manageRow('stop', 'Stop', null, () => stopIt(ctx)) : null,
      manageRow('trash', 'Remove TRouteAI', null, () => removeIt(ctx), '.tr-danger')));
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
      g.running ? null : btn('primary', { icon: 'play', label: 'Start', onclick: () => startIt(ctx) })),
    used
      ? h('p.hint', 'Your sessions use it as ', h('a', { href: link(`#/providers/${encodeURIComponent(used.name)}`) }, used.label || used.name), g.running ? null : ', so they cannot answer until it runs.')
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
  const lead = start ? h('p.hint', `Start runs it on port ${ctx.g.port}, listening on ${ctx.computer} only.`) : null;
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

/** #/providers/trouteai. `frame` is the page frame the router passes. */
export function trouteaiPage({ frame }) {
  const body = h('div.tr-page', skeletonRows(3));
  frame({ title: 'TRouteAI', intro: 'Lets your coding tools use AI accounts of other companies.', introOnPhone: false, page: 'providers', back: link('#/providers'), backLabel: 'Providers', body: [body] });
  let alive = true;

  async function load() {
    if (machine.current) return fill(body, h('p.hint', 'TRouteAI\'s page is for the computer you are on. Open this dashboard on that computer to manage its TRouteAI.'));
    let host;
    let gws;
    let accts;
    try {
      host = await api('~/api/gatewayhost');
      gws = await api('~/api/gateways/all').catch(() => null);
      accts = await api('~/api/accounts').catch(() => null);
    } catch (e) {
      return alive && fill(body, errorBox(e, load));
    }
    if (!alive) return;
    const g = (host.gateways || []).find((x) => x.id === ID && !x.defined);
    if (!g) return fill(body, errorBox('This version of Hoprig has no TRouteAI to manage.'));
    const gw = gws && gws.computers && gws.computers[0] ? gws.computers[0].gateways.find((x) => x.id === ID) : null;
    const out = h('div', { role: 'status' });
    const ctx = { g, host, computer: host.computer, port: g.port, out, reload: load, signedIn: host.signedIn || [] };
    const mine = { id: ID, title: g.title };
    if (!g.installed) {
      return fill(body, h('div.tr-status', h('p.tr-state-text', 'TRouteAI is not set up on this computer.')), setupBlock(mine, { done: load }), addSharedRow(load));
    }
    const others = ((accts && accts.accounts) || []).filter((a) => (a.viaGateway && a.viaGateway.id !== ID) || a.remote);
    const parts = [statusLine(ctx, gw, others)];
    if (!(gw && gw.usedAs) && g.running && !brokenFacts(g)) parts.push(setupBlock(mine, { done: load, label: 'Use it for my sessions' }));
    const broken = brokenFacts(g);
    const problem = broken ? g.problem : g.problem || g.restart; // a Restart line would repeat the press of the line why
    if (broken) {
      // It listens but does not work, or a part of its install is missing: the line why and the one press, before anything
      // that would ask it for its accounts (nothing is asked of a copy that is known to fail).
      const brokenBanner = h('div.banner.warn', icon('alert', { size: 18 }), h('span', broken.why),
        btn('small secondary', { label: broken.button, onclick: () => (broken.button === 'Update' ? updateIt(ctx) : restartIt(ctx)) }));
      parts.push(brokenBanner);
      if (g.running) {
        parts.push(whyStopped(ctx, { start: false }), addSharedRow(load), manageFold(ctx, gw));
        return fill(body, ...parts);
      }
    }
    if (problem) {
      parts.push(h('div.banner.warn', icon('alert', { size: 18 }), h('span', problem),
        g.problem ? btn('small secondary', { label: 'Update', onclick: () => updateIt(ctx) }) : btn('small secondary', { label: 'Restart', onclick: () => restartIt(ctx) })));
    } else if (g.newer && !broken) {
      // Its own copy is older than the one Install puts there now: nothing changes by itself, Update is the owner's press.
      parts.push(h('div.banner.warn', icon('alert', { size: 18 }), h('span', 'A newer TRouteAI is there.'), btn('small secondary', { label: 'Update', onclick: () => updateIt(ctx) })));
    }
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
