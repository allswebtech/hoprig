// "Today": the one screen for what needs the owner, worked out from the items (views of model.mjs). Pure.
//   needsYou   items not closed that are overdue or due this week (today and the six days after: inWeek), and items waiting for him
//              (`waiting`); overdue first, then waiting, then high priority, then the date. (The sessions that need an
//              OK are added by the page, which knows them.)
//              A task in review whose newest run by itself needed an OK that nobody was there to give (alone.mjs) needs
//              him too, with the tool, once: not also in toReview (its row has Accept and Send back all the same).
//              A task given to a person of the team that he did not give on his own page waits for his Send before it
//              goes to that person's chat (src/team/door.mjs held): "Send to Ravi on Telegram?", with `send` (the names).
//   toReview   items a session has done (`review`), for his look: Accept or Send back ("Do it", doit.mjs)
//   week       the next seven days, today first: per day the items dated that day that are not dropped
//   doneLately items done in the last seven days, newest first
import { CLOSED, WEEK_DAYS, addDays, inWeek } from './model.mjs';
import { askSend, taskMessage } from '../team/assign.mjs';

export { WEEK_DAYS, inWeek };

const rank = (it) => (typeof it.days === 'number' && it.days < 0 ? 0 : ['waiting', 'review'].includes(it.status) ? 1 : 2);
const pr = (it) => (it.priority === 'high' ? 0 : it.priority === 'low' ? 2 : 1);

/** The one order of a list of items: overdue, then waiting and review, then high priority, then the date (none last). */
export function rankItems(items) {
  return [...items].sort((a, b) => rank(a) - rank(b)
    || pr(a) - pr(b)
    || (a.date ? 0 : 1) - (b.date ? 0 : 1)
    || String(a.date || '').localeCompare(String(b.date || ''))
    || a.title.localeCompare(b.title));
}

/** Why an item needs the owner, in plain words: "3 days overdue", "due today", "waiting for you", … */
export function whyNeeded(it) {
  if (typeof it.days === 'number' && it.days < 0) return `${-it.days} day${it.days === -1 ? '' : 's'} overdue`;
  if (it.status === 'waiting') return 'waiting for you';
  if (it.status === 'review') return 'ready for your review';
  if (it.days === 0) return 'due today';
  if (it.days === 1) return 'due tomorrow';
  return `due in ${it.days} days`;
}

/** The tools a task's newest run by itself needed an OK for ("Bash, Edit"), or null. run: doit.mjs latest()'s. */
export function askedOf(run) {
  if (!run || run.by !== 'schedule' || run.state === 'running') return null;
  const m = /A step needed an OK and was refused \(([^()]{1,200})\)/.exec(String(run.reason || ''));
  return m ? m[1] : null;
}

/**
 * { today, needsYou: [item + why], toReview: [item], week: [{ date, items }], doneLately: [item], counts }. latest: each
 * task's newest run (doit.mjs latest(), by task id), for the runs by itself that needed an OK. held: Map task id → the
 * names its send waits for his yes for.
 */
export function todayView(items, today, latest = {}, held = new Map()) {
  const live = items.filter((it) => !CLOSED.has(it.status));
  // Only while the task waits in review: after Send back it is open again, and its run is no longer his to allow.
  const asked = new Map(live.filter((it) => it.status === 'review').map((it) => [it.id, askedOf(latest && latest[it.id])]).filter(([, a]) => a));
  const needs = live.filter((it) => held.has(it.id) || asked.has(it.id) || (it.status !== 'review' && ((typeof it.days === 'number' && it.days < 0) || inWeek(it.days) || it.status === 'waiting')));
  const week = [];
  for (let i = 0; i < WEEK_DAYS; i++) {
    const date = addDays(today, i);
    week.push({ date, items: rankItems(items.filter((it) => it.date === date && it.status !== 'dropped')) });
  }
  const since = addDays(today, -WEEK_DAYS);
  const doneLately = items.filter((it) => it.status === 'done' && it.doneAt && it.doneAt > since)
    .sort((a, b) => b.doneAt.localeCompare(a.doneAt) || a.title.localeCompare(b.title));
  return {
    today,
    needsYou: rankItems(needs).map((it) => (held.has(it.id)
      ? { ...it, why: askSend(held.get(it.id)), send: held.get(it.id), message: taskMessage(it) }
      : { ...it, why: asked.has(it.id) ? `its run by itself needed your OK (${asked.get(it.id)}), and nobody was there to allow it` : whyNeeded(it) })),
    toReview: rankItems(live.filter((it) => it.status === 'review' && !asked.has(it.id) && !held.has(it.id))),
    week,
    doneLately,
    counts: { all: items.length, open: live.length, done: items.length - live.length },
  };
}

/** An API number's token counts under Needs you this many days before it ends (Meta proposes tokens of 60 days). */
export const DESK_TOKEN_DAYS = 7;
const DAY_MS = 24 * 3_600_000;
const count = (x) => (Number.isInteger(x) && x > 0 ? x : 0);
const many = (k, one, more) => `${k} ${k === 1 ? one : more}`;

/**
 * Desk's one row under Needs you, from Desk's summary (src/addons/desk.mjs: { on, running, waiting, rulesToApprove,
 * numbers, tokenEnds, posts }), or null when nothing of Desk waits for the owner: "Desk: 3 chats wait, 1 rule to approve".
 * Counts only, never a customer's name or words. → { kind: 'desk', title, sub } | null
 */
export function deskRow(s, now = Date.now()) {
  if (!s || s.on !== true) return null;
  if (!s.running) return { kind: 'desk', title: 'Inbox is on but does not answer', sub: 'Turn it on again: Settings, Add-ons, Inbox.' };
  const numbers = Array.isArray(s.numbers) ? s.numbers : [];
  // A WhatsApp number is linked again; another account (email, social) is connected again, also when its token ended.
  const other = (x) => x.kind !== undefined && x.kind !== 'qr' && x.kind !== 'api';
  const ended = (x) => x.state === 'relink' || x.state === 'ended';
  const relink = numbers.filter((x) => x && !other(x) && ended(x)).length;
  const again = numbers.filter((x) => x && other(x) && (ended(x) || x.state === 'token')).length;
  const tokens = new Set(numbers.filter((x) => x && !other(x) && x.state === 'token').map((x) => x.id));
  for (const t of Array.isArray(s.tokenEnds) ? s.tokenEnds : []) if (t && Number.isFinite(t.at) && t.at - now < DESK_TOKEN_DAYS * DAY_MS) tokens.add(t.number);
  const parts = [
    count(s.waiting) ? many(count(s.waiting), 'chat waits', 'chats wait') : null,
    count(s.rulesToApprove) ? many(count(s.rulesToApprove), 'rule to approve', 'rules to approve') : null,
    relink ? many(relink, 'number to link again', 'numbers to link again') : null,
    tokens.size ? many(tokens.size, 'API token ends soon', 'API tokens end soon') : null,
    again ? many(again, 'account to connect again', 'accounts to connect again') : null,
    count(s.posts?.failed) ? many(count(s.posts.failed), 'post did not go', 'posts did not go') : null,
    count(s.posts?.drafts) ? many(count(s.posts.drafts), 'post draft to look at', 'post drafts to look at') : null,
  ].filter(Boolean);
  // Posts that wait for their time need nothing of him: said beside the rest, never a row of their own.
  const later = count(s.posts?.scheduled) ? ` ${many(count(s.posts.scheduled), 'post is', 'posts are')} scheduled.` : '';
  return parts.length ? { kind: 'desk', title: `Inbox: ${parts.join(', ')}`, sub: `Open Inbox to see them.${later}` } : null;
}
