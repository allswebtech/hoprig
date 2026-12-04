// The presses that manage the gateway Hoprig sets up itself, as TRouteAI's own page uses them (#/providers/trouteai,
// web/trouteaipage.js): Start, Stop, Restart, Start at boot, Update, Remove, the Log, the Password. The same routes as
// Computer → Health → Gateways (src/addons/gatewayhost.mjs and the add-on jobs); only the place is new. Start goes at once
// and Restart too while no session works through it; both say what they do in a toast. Every other press, and a Restart
// that would cut a session's step, asks first and names the computer in its question. Each
// sends `confirm` with the computer's name and writes what it did under Manage (`out`). `ctx`: { g (the gateway's row of
// GET /api/gatewayhost), computer, out, reload, via (the names of the providers that go through it; null: not known) }.
import { APP_NAME } from './brand.js';
import { icon } from './icons.js';
import { add, api, btn, confirmSheet, fill, h, openSheet, promptSheet, toast } from './lib.js';
import { errorBox, okBox } from './shell.js';
import { busy, cmdLine } from './joinlink.js';

/** What a press did, in its own lines ("Stopped TRouteAI's service. …"), else `plain`. */
export const said = (r, plain) => (r && Array.isArray(r.lines) && r.lines.length ? `${r.lines.join('. ')}.` : plain);

/** A start's first lines, shown once (a first password among them): never again after this page shows them. */
export function firstBox(lines) {
  if (!Array.isArray(lines) || !lines.length) return null;
  return h('div.cp-first', h('p.hint', 'What it printed as it started, shown this once: copy a first password now. Hoprig keeps none of it.'), h('pre.output', lines.join('\n')));
}

/** The shortest password Hoprig sets for the gateway: the same as its own public link asks for. */
export const PASSWORD_MIN = 12;

const base = (ctx) => `/api/gatewayhost/${ctx.g.id}`;
// The longest wait a browser timer takes (about 24 days): the busy toast of a press ends with its answer, never before.
const UNTIL_ANSWER = 2 ** 31 - 1;

/**
 * One press: asks first (`ask`, the default), sends, shows what happened, and draws the page again. A press that tells
 * (`tell`: Start, and Restart also after its question) says at once what it does (`doing`) in a toast that stays until
 * the answer, however long that takes, then its result (`say(r)`) in another: the line under Manage is drawn anew with the page, and Manage may
 * be closed.
 */
async function press(ctx, { title, text, ok, path, body = {}, say = null, done = (r) => okBox(say(r)), ask = true, tell = !ask, doing = 'Working on it…' }) {
  if (ask && !(await confirmSheet({ title, text, ok: ok || title.replace(/\?$/, '') }))) return;
  fill(ctx.out, busy(doing));
  const wait = tell ? toast(doing, { kind: 'busy', ms: UNTIL_ANSWER }) : null;
  try {
    const r = await api(path, { ...body, confirm: ctx.computer });
    if (wait) wait.remove();
    fill(ctx.out, done(r), firstBox(r.first));
    if (tell) toast(say(r));
  } catch (e) {
    if (wait) wait.remove();
    if (tell) toast(e, { kind: 'error', ms: 9000 });
    return fill(ctx.out, errorBox(e), firstBox(e.data && e.data.first));
  }
  ctx.reload();
}

export const startIt = (ctx) => press(ctx, {
  ask: false,
  doing: `Starting ${ctx.g.title}…`,
  path: `${base(ctx)}/start`,
  say: (r) => said(r, `${ctx.g.title} runs.`),
});

export const stopIt = (ctx) => press(ctx, {
  title: `Stop ${ctx.g.title} on ${ctx.computer}?`,
  text: ctx.g.service.made ? 'It is stopped now; its service starts it again after a restart.' : 'Sessions that use it stop working until it runs again.',
  ok: 'Stop',
  path: `${base(ctx)}/stop`,
  say: (r) => said(r, `${ctx.g.title} stopped.`),
});

const many = (n, one, more) => `${n} ${n === 1 ? one : more}`;

/**
 * The question before a Restart, or null when it goes at once: a restart cuts the current step of every session working
 * through the gateway. Read when pressed from this computer's sessions and chats (GET /api/state): one whose provider is
 * one of `ctx.via`, or an Auto session that runs on one now (its `autoOn`); an Auto session that does not say where it
 * runs counts as one that may, while Auto mode's order holds one of them. Sessions that cannot be read: it asks.
 */
export async function restartQuestion(ctx) {
  const title = `Restart ${ctx.g.title} on ${ctx.computer}?`;
  const via = Array.isArray(ctx.via) ? ctx.via : null;
  if (via && !via.length) return null;
  let st = null;
  try {
    st = await api('~/api/state');
  } catch {
    /* said below */
  }
  if (!via || !st || !Array.isArray(st.sessions)) return { title, text: 'Hoprig cannot see now whether a session is working through it. If one is, its current step is lost.', ok: 'Restart' };
  const autoMay = ((st.autoSwitch && st.autoSwitch.order) || []).some((n) => via.includes(n));
  let sure = 0;
  let may = 0;
  for (const s of st.sessions) {
    if (!s || s.kind === 'shell' || s.status !== 'working' || !s.profile) continue;
    if (via.includes(s.profile.name) || (s.autoOn && via.includes(s.autoOn.name))) sure += 1;
    else if (s.profile.name === 'auto' && !s.autoOn && autoMay) may += 1;
  }
  if (!sure && !may) return null;
  const text = !sure
    ? `${many(may, 'session on Auto mode is', 'sessions on Auto mode are')} working and may go through it: ${may === 1 ? 'its' : 'their'} current step may be lost.`
    : may
      ? `${many(sure + may, 'session is', 'sessions are')} working through it (${may} of them on Auto mode, which may use another provider): their current step may be lost.`
      : `${many(sure, 'session is', 'sessions are')} working through it: ${sure === 1 ? 'its' : 'their'} current step is lost.`;
  return { title, text, ok: 'Restart' };
}

export async function restartIt(ctx) {
  const q = await restartQuestion(ctx);
  return press(ctx, {
    ...(q || {}),
    ask: q !== null,
    tell: true,
    doing: `Restarting ${ctx.g.title}…`,
    path: `${base(ctx)}/restart`,
    say: (r) => said(r, `${ctx.g.title} restarted.`),
  });
}

/** "Show what it printed first" after a start made elsewhere. */
export const showFirst = (ctx) => press(ctx, {
  title: `Show what ${ctx.g.title} printed first on ${ctx.computer}?`,
  text: 'It is shown this once, then Hoprig forgets it.',
  ok: 'Show it',
  path: `${base(ctx)}/first`,
  done: () => null,
});

/** Update and Remove are the add-ons' own jobs: their lines show as they come. */
export async function addonJob(ctx, action, title, text, ok) {
  if (!(await confirmSheet({ title, text, ok, danger: action === 'remove' }))) return;
  const out = h('pre.output', { 'aria-live': 'polite' });
  fill(ctx.out, busy(`${{ update: 'Updating', remove: 'Removing' }[action] || 'Installing'} ${ctx.g.title}…`), out);
  try {
    await api(`/api/addons/${ctx.g.id}/${action}`, { confirm: ctx.computer });
    let from = 0;
    for (;;) {
      const j = await api(`/api/addons/${ctx.g.id}/job?from=${from}`);
      if (j.lines.length) add(out, `${j.lines.join('\n')}\n`);
      from = j.next;
      if (!j.running) {
        if (j.result && !j.result.ok) throw new Error(j.result.error || `${ctx.g.title} could not ${action}`);
        break;
      }
      await new Promise((res) => setTimeout(res, 1000));
    }
    ctx.reload();
  } catch (e) {
    add(ctx.out, errorBox(e));
  }
}

export const updateIt = (ctx) => addonJob(ctx, 'update', `Update ${ctx.g.title} on ${ctx.computer}?`,
  `${ctx.g.copy === 'global' ? `${ctx.g.title} runs from a copy installed with npm there. The version this ${APP_NAME} was tested with is put into ${APP_NAME}'s own folder and started in its place if it runs; the npm copy is left as it was.` : `${ctx.g.title} is updated to the version this ${APP_NAME} was tested with, and started again if it runs.`} A copy at that version or newer is left as it is. Its lines show here as they come.`,
  'Update');

export const removeIt = (ctx) => addonJob(ctx, 'remove', `Remove ${ctx.g.title} from ${ctx.computer}?`,
  `It is stopped and its copy in ${APP_NAME}'s own folder is taken away. Its data (your providers and keys) and the provider ${ctx.g.title} made are kept, so a later Set up finds them.`,
  'Remove');

export async function showLog(ctx) {
  fill(ctx.out, busy('Reading the log…'));
  try {
    const r = await api(`${base(ctx)}/log`);
    fill(ctx.out,
      r.lines.length ? h('pre.output', r.lines.join('\n')) : h('p.hint', 'The log is empty: nothing has been written yet.'),
      r.left ? h('p.hint', `${r.left} ${r.left === 1 ? 'line was' : 'lines were'} left out because they may hold a password or a key.`) : null);
  } catch (e) {
    fill(ctx.out, errorBox(e));
  }
}

export async function passwordSheet(ctx) {
  let where;
  try {
    where = await api(`${base(ctx)}/password`);
  } catch (e) {
    return fill(ctx.out, errorBox(e));
  }
  const say = where.exists
    ? `${ctx.g.title}'s first password is in the file ${where.file} on ${ctx.computer}.`
    : `${ctx.g.title}'s first password file is not there any more: you have set your own, or it was removed.`;
  const pw = await promptSheet({ title: `Set a new password for ${ctx.g.title}?`, text: `${say} At least ${PASSWORD_MIN} characters. Every browser signed in to ${ctx.g.title} is signed out. ${APP_NAME} does not keep it.`, ok: 'Set a new password', type: 'password', check: (v) => (v.length >= PASSWORD_MIN && v.length <= 200 ? '' : `At least ${PASSWORD_MIN} characters`) });
  if (!pw) return;
  try {
    const r = await api(`${base(ctx)}/password`, { password: pw, confirm: ctx.computer });
    fill(ctx.out, okBox(r.line));
    ctx.reload();
  } catch (e) {
    fill(ctx.out, errorBox(e));
  }
}

/** Start at boot: the file it writes is shown first. On: made; off: removed. */
export async function bootSheet(ctx) {
  const { g, computer } = ctx;
  const on = !g.service.made;
  let plan;
  try {
    plan = await api(`${base(ctx)}/service`);
  } catch (e) {
    return fill(ctx.out, errorBox(e));
  }
  const yes = await openSheet({ title: on ? `Start ${g.title} at boot on ${computer}?` : `Stop starting ${g.title} at boot on ${computer}?`, wide: true }, (close) => [
    h('p.sheet-text', on ? `${g.running ? `${g.title} is stopped now and started again as a service. ` : ''}It then starts by itself after a restart of ${computer}. This file is written there:` : 'It is stopped and this file is removed:'),
    h('code.cp-unitpath', plan.file),
    on ? h('pre.output.cp-unit', plan.text) : null,
    h('p.sheet-text', on ? 'Then these run there:' : 'Then:'),
    h('pre.output.cp-unit', (on ? plan.commands : [`stop and disable it, remove ${plan.file}`]).join('\n')),
    h('div.sheet-actions', h('button.btn.secondary', { type: 'button', onclick: () => close(false) }, 'Cancel'), h('button.btn.primary', { type: 'button', onclick: () => close(true) }, on ? 'Turn on' : 'Turn off')),
  ]);
  if (yes !== true) return;
  fill(ctx.out, busy('Working on it…'));
  try {
    const r = await api(`${base(ctx)}/service`, { on, confirm: computer });
    fill(ctx.out, okBox(on ? `${g.title} starts at boot on ${computer}.` : `${g.title} no longer starts at boot.`), h('pre.output', r.lines.join('\n')));
  } catch (e) {
    fill(ctx.out, errorBox(e));
  }
  ctx.reload();
}

/** Services of this computer start only after a login: say so, with the one press that fixes it (or the line to type). */
export function lingerLine(d, out, reload) {
  if (d.linger !== 'off') return null;
  return h('p.banner.warn', icon('alert', { size: 18 }), h('span', `Services of ${d.computer} start only after you log in there, not after a restart.`),
    btn('small secondary', { label: 'Let them start after a restart', onclick: async () => {
      if (!(await confirmSheet({ title: `Let services of ${d.computer} start after a restart?`, text: `This needs administrator rights there. It runs: ${d.lingerCommand}`, ok: `Run it on ${d.computer}` }))) return;
      try {
        const r = await api('/api/gatewayhost/linger', { confirm: d.computer });
        if (r.ok) fill(out, okBox(`Services of ${d.computer} now start after a restart.`));
        else fill(out, errorBox(`sudo on ${d.computer} asks for a password, which this page never takes. Type this once in a terminal on ${d.computer}:`), cmdLine(r.command));
      } catch (e) {
        return fill(out, errorBox(e));
      }
      reload();
    } }));
}
