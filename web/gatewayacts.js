// The presses that manage the gateway Hoprig sets up itself, as TRouteAI's own page uses them (#/providers/trouteai,
// web/trouteaipage.js): Start, Stop, Restart, Start at boot, Update, Remove, the Log, the Password. The same routes as
// Computer → Health → Gateways (src/addons/gatewayhost.mjs and the add-on jobs); only the place is new. Start goes at once
// and Restart too while no session works through it; both say what they do in a toast. Every other press, and a Restart
// that would cut a session's step, asks first and names the computer in its question. Each
// sends `confirm` with the computer's name and writes what it did under Manage (`out`). `ctx`: { g (the gateway's row of
// GET /api/gatewayhost), computer, out, reload, via (the names of the providers that go through it; null: not known) }.
import { APP_NAME } from './brand.js';
import { icon } from './icons.js';
import { add, api, btn, confirmSheet, fill, h, link, openSheet, ownSteps, promptSheet, toast } from './lib.js';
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
async function press(ctx, { title, text, ok, path, body = {}, say = null, done = (r) => okBox(say(r)), ask = true, tell = !ask, doing = 'Working on it…', el = null }) {
  if (refused(ctx.g)) return;
  if (ask && !(await confirmSheet({ title, text, ok: ok || title.replace(/\?$/, '') }))) return;
  // The pressed button shows it runs and takes no second press; what happens shows right beside it (placeBeside).
  const out = placeBeside(el, ctx.out);
  ownSteps(el); // its words and its end show beside it: the shared press rule adds no line of its own
  if (el) {
    el.disabled = true;
    el.setAttribute('aria-busy', 'true');
  }
  const free = () => {
    if (!el) return;
    el.disabled = false;
    el.removeAttribute('aria-busy');
  };
  fill(out, busy(doing));
  const wait = tell ? toast(doing, { kind: 'busy', ms: UNTIL_ANSWER }) : null;
  try {
    const r = await api(path, { ...body, confirm: ctx.computer });
    if (wait) wait.remove();
    free();
    fill(out, done(r), firstBox(r.first));
    if (tell) toast(say(r));
  } catch (e) {
    if (wait) wait.remove();
    free();
    if (tell) toast(e, { kind: 'error', ms: 9000 });
    return fill(out, errorBox(e), firstBox(e.data && e.data.first));
  }
  ctx.reload();
}

export const startIt = (ctx, el = null) => press(ctx, {
  el,
  ask: false,
  doing: `Starting ${ctx.g.title}…`,
  path: `${base(ctx)}/start`,
  say: (r) => said(r, `${ctx.g.title} runs.`),
});

export const stopIt = (ctx, el = null) => press(ctx, {
  el,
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

export async function restartIt(ctx, el = null) {
  const q = await restartQuestion(ctx);
  return press(ctx, {
    el,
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

// ---------- the version, and the add-on's own jobs (Install, Update, Remove) ----------

/** Is version `a` newer than `b` (x.y.z, a pre-release part left aside)? */
const newerThan = (a, b) => {
  const n = (v) => String(v).split('-')[0].split('.').map((x) => Number(x) || 0);
  const [x, y] = [n(a), n(b)];
  for (let i = 0; i < 3; i += 1) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0);
  return false;
};

/**
 * The one line about the version of a gateway Hoprig sets up itself (its row of GET /api/gatewayhost: version, pin, the
 * newest on npm as `registry`): which version runs, which one this Hoprig sets up, and a newer one on npm, which comes
 * with a newer Hoprig and never with this Update. → { text, update: Update brings the pin, newer: npm's newer one or
 * null }, or null when the version or the pin is not known.
 */
export function versionWords(g) {
  if (!g || !g.version || !g.pin) return null;
  const has = `${g.title} ${g.version} ${g.running ? 'runs' : 'is installed'}`;
  const top = newerThan(g.version, g.pin) ? g.version : g.pin;
  const newer = g.registry && newerThan(g.registry, top) ? g.registry : null;
  const more = newer ? ` ${g.title} ${newer} is out: it comes with a newer ${APP_NAME}.` : '';
  if (newerThan(g.pin, g.version)) return { text: `${has}. This ${APP_NAME} sets up ${g.pin}: Update brings it.${more}`, update: true, newer };
  if (newerThan(g.version, g.pin)) return { text: `${has}. This ${APP_NAME} sets up ${g.pin}, an older one, so Update leaves it as it is.${more}`, update: false, newer };
  return { text: `${has}, the version this ${APP_NAME} sets up.${more}`, update: false, newer };
}

/**
 * The version line as a part of a page, with Update beside it when Update brings the pin, and, when npm has a newer one,
 * Update Hoprig (the update of Hoprig in Settings → Updates, offered only when that page says a newer Hoprig is out).
 * `here`: this dashboard's own computer (another computer's Hoprig is updated there). Null when nothing is known.
 */
export function versionPart(g, { update = null, here = true, quiet = false } = {}) {
  const w = versionWords(g);
  // `quiet`: a job just ended well and said the version in its own sentence; the line is shown only when it adds something.
  if (!w || (quiet && !w.update && !w.newer)) return null;
  const hoprig = h('span.gw-hoprig');
  if (w.newer && here) {
    api('~/api/updates').then((u) => {
      const me = ((u && u.items) || []).find((i) => i.id === 'hoprig');
      if (me && me.updateAvailable) fill(hoprig, h('a.btn.small.secondary', { href: link('#/settings/updates') }, `Update ${APP_NAME}`));
    }).catch(() => {});
  }
  const press = w.update && update ? btn('small secondary', { label: 'Update', onclick: (e) => update(e.currentTarget) }) : null;
  return h(`div.banner.${w.update ? 'warn' : 'info'}.gw-version`, icon(w.update ? 'alert' : 'info', { size: 18 }),
    h('div.gw-version-body', h('span', w.text), h('div.gw-version-acts', press, hoprig)));
}

/**
 * Where a press shows what it does: in a box right after the part it was pressed in (its banner, its gateway's row, its
 * row under Manage, the status line), so it is seen beside the button; `fallback` when it was not pressed in one.
 */
export function placeBeside(el, fallback) {
  const anchor = el && typeof el.closest === 'function' ? el.closest('.banner, .cp-gwrow, button.row, .tr-state') : null;
  if (!anchor || !anchor.parentNode) return fallback;
  const next = anchor.nextElementSibling;
  if (next && next.classList.contains('gw-job')) return next;
  const box = h('div.gw-job', { role: 'status', 'aria-live': 'polite' });
  anchor.after(box);
  return box;
}

// The press that runs now for each gateway on this page (its words), so a second press of any of its buttons does nothing.
const running = new Map();
/** What runs now for gateway `id` ("Updating TRouteAI to 1.1.6…"), or null. */
export const jobBusy = (id) => running.get(id) || null;
/** Refuses a press while another of this gateway runs: says so in a toast and answers true. */
const refused = (g) => {
  const now = jobBusy(g.id);
  if (now) toast(`${now} Wait until it ends.`);
  return Boolean(now);
};

const toPin = (g) => Boolean(g.pin && (!g.version || newerThan(g.pin, g.version)));
/** What a job does, said at once: on the page, and in the pressed button's shorter words. */
const jobWords = (action, g) => ({
  update: `Updating ${g.title}${toPin(g) ? ` to ${g.pin}` : ''}…`,
  install: `Installing ${g.title}${g.pin ? ` ${g.pin}` : ''}…`,
  remove: `Removing ${g.title}…`,
}[action] || `Working on ${g.title}…`);
const buttonWords = (action, g) => ({ update: toPin(g) ? `Updating to ${g.pin}…` : 'Updating…', install: 'Installing…', remove: 'Removing…' }[action] || 'Working…');
// The steps an update, install or remove says as it goes (localgateway.mjs), each up to its "…": the newest is shown.
const STEP = /^(?:Stopping|Downloading and installing|Starting|Removing)[^…]*…/;
const stepOf = (lines) => {
  for (let i = lines.length - 1; i >= 0; i -= 1) {
    const m = STEP.exec(String(lines[i]));
    if (m) return m[0];
  }
  return null;
};
const NPM_NOISE = [/^npm error\s+at /, /^npm error\s{2,}[\w$]+: /, /^npm error\s*[{}]\s*$/, /^npm error\s*$/, /^\s*$/];
/** How a job that worked ends when the add-on gave no sentence of its own (an older Hoprig on that computer). */
const doneWords = (action, g) => ({ update: `${g.title} is updated.`, install: `${g.title} is installed.`, remove: `${g.title} was removed.` }[action] || 'Done.');
/** The end of a job: its one sentence, and on a failure the log's last lines in a fold. */
function endOf(result, action, g, lines) {
  if (!result || result.ok) return okBox((result && result.said) || doneWords(action, g));
  // The fold holds what npm said; the sentence above it is not repeated there (the job writes it as its last line too).
  // npm's lines that say nothing to a person (its error object, empty lines) are left out, as the set-up's are.
  const said = lines.filter((l) => l !== result.error && !NPM_NOISE.some((re) => re.test(String(l))));
  return errorBox(result.error || `${g.title} could not ${action === 'remove' ? 'be removed' : action === 'install' ? 'be installed' : 'be updated'}.`, null, said.slice(-8).join('\n'));
}

/**
 * Follow a job of the add-on (POST /api/addons/<id>/<action> was sent, or a page found it running) in `out`, once a second
 * until it ends: the step it is at in plain words, what it runs in a closed fold, then its one sentence. While it runs
 * the pressed `button` is busy (its words say what runs) and every other press of this gateway is refused. `reload`
 * draws the page again at the end; `wait`: the pause between two looks (tests pass their own).
 */
export async function followJob({ g, action, out, button = null, from = 0, lines = [], reload = () => {}, wait = () => new Promise((r) => setTimeout(r, 1000)) }) {
  const doing = jobWords(action, g);
  running.set(g.id, doing);
  // The words of the button: a row's title (a row of Manage: its first span is the icon's box), else its one span.
  const label = button ? button.querySelector('.row-title') || button.querySelector('span') : null;
  const was = label ? [...(label.childNodes || label.children || [])] : [];
  if (button) {
    button.disabled = true;
    button.setAttribute('aria-busy', 'true');
    if (label) fill(label, buttonWords(action, g));
  }
  const pre = h('pre.output', lines.length ? `${lines.join('\n')}\n` : '');
  const step = h('div');
  const draw = () => fill(step, busy(stepOf(lines) || doing));
  draw();
  fill(out, step, h('details.adv', h('summary', 'What it runs'), pre));
  let end = null;
  try {
    for (;;) {
      const j = await api(`/api/addons/${g.id}/job?from=${from}`);
      if (j.lines && j.lines.length) {
        lines.push(...j.lines);
        add(pre, `${j.lines.join('\n')}\n`);
        draw();
      }
      from = j.next;
      if (!j.running) {
        end = endOf(j.result, action, g, lines);
        if (j.result && !j.result.ok) toast(j.result.error || doing, { kind: 'error', ms: 9000 });
        else toast((j.result && j.result.said) || doneWords(action, g));
        break;
      }
      await wait();
    }
  } catch (e) {
    end = [errorBox(e), h('p.hint', 'It may still be running there: open this page again in a minute to see how it ended.')];
  }
  running.delete(g.id);
  if (button) {
    button.disabled = false;
    button.removeAttribute('aria-busy');
    if (label) fill(label, ...was);
  }
  fill(out, end);
  reload();
}

/**
 * What a page opened (or drawn again) shows of the add-on's job `job` (GET /api/addons/<id>/job?from=0): one that runs,
 * followed as if it was just pressed; how one ended in the last ten minutes, in its sentence; else null.
 */
export function jobPart(g, job, reload) {
  if (!job || !job.action || !['install', 'update', 'remove'].includes(job.action)) return null;
  const out = h('div.gw-job', { role: 'status', 'aria-live': 'polite' });
  if (job.running) {
    if (!jobBusy(g.id)) followJob({ g, action: job.action, out, from: job.next, lines: [...(job.lines || [])], reload });
    else fill(out, busy(jobBusy(g.id)));
    return out;
  }
  if (!job.endedAt || Date.now() - job.endedAt > 10 * 60_000) return null;
  out.dataset.ended = !job.result || job.result.ok ? 'ok' : 'failed';
  return fill(out, endOf(job.result, job.action, g, job.lines || []));
}

/**
 * Install, Update and Remove are the add-ons' own jobs. The question first; then the pressed button shows it runs, the
 * steps show right beside it (placeBeside), and the end is one sentence. `el`: the pressed button.
 */
export async function addonJob(ctx, action, title, text, ok, el = null) {
  if (refused(ctx.g)) return;
  if (!(await confirmSheet({ title, text, ok, danger: action === 'remove' }))) return;
  const out = placeBeside(el, ctx.out);
  ownSteps(el); // the steps show beside it (followJob): the shared press rule adds no line of its own
  fill(out, busy(jobWords(action, ctx.g)));
  try {
    await api(`/api/addons/${ctx.g.id}/${action}`, { confirm: ctx.computer });
  } catch (e) {
    return fill(out, errorBox(e));
  }
  return followJob({ g: ctx.g, action, out, button: el, reload: ctx.reload });
}

/** What Update does, said in its question: to which version, the copy installed with npm, and where its steps show. */
export function updateText(g) {
  const to = g.pin ? ` (${g.pin})` : '';
  const first = g.copy === 'global'
    ? `${g.title} runs from a copy installed with npm there. The version this ${APP_NAME} was tested with${to} is put into ${APP_NAME}'s own folder and started in its place if it runs; the npm copy is left as it was.`
    : `${g.title} is updated to the version this ${APP_NAME} was tested with${to}, and started again if it runs.`;
  return `${first} A copy at that version or newer is left as it is. Its steps show here, under the button.`;
}

/**
 * Update's question: what it does, and, since Update stops a gateway that runs, Restart's own sentence about the sessions
 * working through it at this moment (restartQuestion); nothing more while none does or while it does not run.
 */
export async function updateQuestion(ctx) {
  const text = updateText(ctx.g);
  if (!ctx.g.running) return text;
  const q = await restartQuestion(ctx);
  return q ? `${text} ${q.text}` : text;
}

export const updateIt = async (ctx, el = null) => addonJob(ctx, 'update', `Update ${ctx.g.title} on ${ctx.computer}?`, await updateQuestion(ctx), 'Update', el);

export const removeIt = (ctx, el = null) => addonJob(ctx, 'remove', `Remove ${ctx.g.title} from ${ctx.computer}?`,
  `It is stopped and its copy in ${APP_NAME}'s own folder is taken away. Its data (your providers and keys) and the provider ${ctx.g.title} made are kept, so a later Set up finds them.`,
  'Remove', el);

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
