// What runs by itself, on Work → Today (web/workpulse.js calls it): a running row's kind line and its Stop, and the
// one line "Runs by itself" over the rows (only while something is on), which opens the sheet "What runs by itself":
// the three kinds (web/kinds.js) in their fixed order, each with its sentence, what is on, its one stop and its page.
// Every number is the server's: GET /api/automation, /api/automation/log, /api/operator/settings, /api/work/missions.
import { money as moneyOf } from './chat/words.js';
import { KINDS } from './kinds.js';
import { ago, api, btn, fill, h, link, openSheet, toast } from './lib.js';
import { toggle } from './shell.js';
import { store } from './store.js';

const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
// The page's one cost format (web/chat/words.js).
const money = (v) => moneyOf(Number(v) || 0);
// The activity log's lines of a fixed rule (Settings → While you are away), for "last 12 min ago".
const RULE_LOGS = ['retry', 'restore', 'idle', 'mend'];

/**
 * A running row's kind line, one line beside its Stop on a phone: "AI automation · by its schedule" (the row's title is
 * the schedule's name; its model stands on the time line, web/workpulse.js), or null (no kind).
 */
export function kindLine(u) {
  if (!u || !Object.hasOwn(KINDS, String(u.does))) return null;
  const by = u.startedBy && u.startedBy === `the schedule "${u.title}"` ? 'its schedule' : u.startedBy;
  return [KINDS[u.does].name, by ? `by ${by}` : null].filter(Boolean).join(' · ');
}

/**
 * How a running row is stopped (src/work/pulse.mjs `stop`): a run that ends by itself by its Stop; a mission's run on
 * its mission (its Stop asks its own question); a session where it runs (its Stop is there); another dashboard's run
 * there. → an element, or null where there is no way from here. o: { after() (read Progress again), sessions }.
 */
export function stopControl(u, { after = () => {}, sessions = store.all.flatMap((m) => m.sessions || []) } = {}) {
  if (u.stop === 'run') {
    // Busy, single and its end beside it: the one press rule of h() (web/lib.js press) holds it.
    return btn('secondary small', { label: 'Stop', onclick: async () => {
      try {
        const r = await api('/api/work/alone/stop', { run: u.run });
        toast(r.said || 'You stopped it.', { kind: 'ok' });
      } catch (x) {
        toast(x, { kind: 'error' });
      }
      after();
    } });
  }
  if (u.stop === 'mission') return h('a.btn.secondary.small', { href: link('#/work/team') }, 'Stop it on its mission');
  if (u.stop === 'elsewhere') return h('span.hint', 'Started by another dashboard; stop it there');
  if (u.stop === 'open' && u.type === 'session' && typeof u.id === 'string') {
    const conv = u.id.slice('session:'.length);
    const chat = sessions.find((s) => s.kind === 'chat' && s.sessionId === conv && s.chatId);
    return chat ? h('a.btn.secondary.small', { href: link(`#/chat/${chat.chatId}`) }, 'Open') : null;
  }
  return null;
}

/** What is on, counted: { rules, schedules, paused, team } (a part not read counts as nothing on). */
function onNow({ automation, operator, team }) {
  const st = automation ? automation.settings || {} : null;
  const paused = !!(st && st.paused);
  // The switches of Settings → While you are away; "Mend problems by itself" has its own switch, which Pause all does not hold.
  const held = st && !paused ? [st.retry && st.retry.enabled, automation.restoreOn, st.idle && st.idle.shells, st.idle && st.idle.gateway].filter(Boolean).length : 0;
  const rules = held + (operator && operator.mends !== false ? 1 : 0);
  const schedules = st && !paused && st.schedules && st.schedules.enabled ? (automation.schedules || []).filter((x) => x.enabled && Number.isFinite(x.nextAt)) : []; // a past one-time schedule has no next run
  return { rules, schedules, paused, team: !!(team && team.settings && team.settings.on) };
}

/** The one line over Progress's rows: "Runs by itself: 5 rules · 3 schedules · Tia's team", or null when nothing is on. */
export function byItselfWords(d) {
  const n = onNow(d);
  const parts = [n.rules ? plural(n.rules, 'rule') : null, n.schedules.length ? plural(n.schedules.length, 'schedule') : null, n.team ? "Tia's team" : null].filter(Boolean);
  return parts.length ? `Runs by itself: ${parts.join(' · ')}` : null;
}

/** "today 18:00" or "on 5 Dec 08:30", in the computer's time zone. */
function whenWords(ms, now, tz) {
  const o = (x) => ({ timeZone: tz || undefined, ...x });
  const day = (t) => new Intl.DateTimeFormat('en-CA', o({ year: 'numeric', month: '2-digit', day: '2-digit' })).format(new Date(t));
  const time = new Intl.DateTimeFormat('en-GB', o({ hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })).format(new Date(ms));
  return day(ms) === day(now) ? `today ${time}` : `on ${new Intl.DateTimeFormat('en-GB', o({ day: 'numeric', month: 'short' })).format(new Date(ms))} ${time}`;
}

const block = (id, lines, control, href, place) => h('section.bi-block', { dataset: { kind: id } },
  h('h3.bi-name', KINDS[id].name), h('p.hint.bi-sentence', KINDS[id].sentence), ...lines.map((l) => h('p.bi-on', l)), control,
  h('a.bi-way', { href: link(href) }, place));

/**
 * The sheet's body. d: { automation, operator, team, lastAt (ms of the newest act of a rule, or null), now, tz };
 * o: { after() } after a change.
 */
export function byItselfBody(d, { after = () => {} } = {}) {
  const n = onNow(d);
  const now = d.now || Date.now();
  const tz = d.tz || (d.automation && d.automation.timeZone) || '';
  const save = async (patch) => {
    try {
      await api('/api/automation/settings', patch);
      after();
    } catch (e) {
      toast(e, { kind: 'error' });
      throw e;
    }
  };
  const rulesLine = n.rules ? `${plural(n.rules, 'rule')} on · ${d.lastAt ? `last ${ago(d.lastAt)}` : 'has not acted yet'}` : 'No rule is on';
  const pause = toggle('Pause all automations', n.paused, (v) => save({ paused: v }),
    'Holds every automation of this computer: While you are away, the schedules, queued messages, the workspace\'s By itself and updates. Mend problems by itself and Tia\'s team are not held by it.');
  const next = n.schedules.map((x) => x.nextAt).filter(Number.isFinite).sort((a, b) => a - b)[0];
  const dec = d.operator && d.operator.active && d.operator.decide && d.operator.decide.on ? d.operator.decide : null;
  const jobLine = [n.schedules.length ? `${plural(n.schedules.length, 'schedule')} on` : 'No schedule is on', next ? `next ${whenWords(next, now, tz)}` : null,
    dec ? `Tia decides: ${dec.today ? dec.today.calls : 0} of ${dec.perDay} calls today` : null].filter(Boolean).join(' · ');
  const st = d.automation ? d.automation.settings || {} : {};
  const runSchedules = toggle('Run schedules', !!(st.schedules && st.schedules.enabled), (v) => save({ schedules: { enabled: v } }), 'Off: no schedule starts; each keeps its time.');
  const t = d.team || {};
  const working = (t.missions || []).filter((m) => m.face === 'running').length;
  const spent = t.spent ? `${money(t.spent.usd)} of ${money(t.settings && t.settings.capUsd)} today${t.spent.unknown ? `, ${plural(t.spent.unknown, 'run')} of no known cost` : ''}` : null;
  const teamLine = n.team ? `Tia's team: on, ${plural(working, 'mission')} working${spent ? `, ${spent}` : ''}` : "Tia's team: off";
  const hers = n.team || !!(d.operator && d.operator.acts);
  const off = hers ? btn('danger small', { icon: 'power', label: 'Tia OFF', onclick: async () => {
    try {
      const r = await api('/api/operator/off', {});
      toast(r.said || 'Tia is off.', { kind: 'ok' });
    } catch (x) {
      toast(x, { kind: 'error' });
    }
    after();
  } }) : h('p.hint', 'Tia is off: nothing of hers starts by itself.');
  return h('div.bi-sheet',
    block('rule', [rulesLine], pause, '#/settings/automations', 'Settings → While you are away'),
    block('job', [jobLine], runSchedules, '#/work/schedules', 'Work → Schedules'),
    block('agent', [teamLine], off, '#/work/team', 'Work → Team'));
}

/** Everything the line and the sheet read, each part null when it cannot be read. */
async function readAll() {
  const [automation, operator, team, log] = await Promise.all(['/api/automation', '/api/operator/settings', '/api/work/missions', '/api/automation/log?limit=50'].map((p) => api(p).catch(() => null)));
  const last = log && Array.isArray(log.entries) ? log.entries.find((e) => RULE_LOGS.includes(e.automation)) : null;
  return { automation, operator, team, lastAt: last ? Date.parse(last.time) || null : null };
}

/** The one line into `slot` (nothing while nothing is on); its press opens the sheet. o: { after() } after a change. */
export async function paintByItself(slot, { after = () => {} } = {}) {
  let d;
  try {
    d = await readAll();
  } catch {
    return fill(slot);
  }
  const words = byItselfWords(d);
  const again = () => {
    paintByItself(slot, { after });
    after();
  };
  fill(slot, words ? btn('ghost small wk-byitself', { label: words, onclick: () => openSheet({ title: 'What runs by itself' }, () => byItselfBody(d, { after: again })) }) : null);
}
