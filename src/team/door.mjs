// The team chat's one door: ONE Telegram long poll (getUpdates) while a bot token is kept, and nothing at all without
// one (no loop, no timer). The dashboard has no inbound route for it, so nothing of it is public.
//
// Who is heard: only a private chat linked to a person of the team (its chat id and user id). Anybody else is not
// answered at all, except a link code, which is told whether it worked (at most LINK_ATTEMPTS a chat in ten minutes;
// five wrong codes burn the live one: people.mjs). A group, a channel or another bot is never answered or linked.
//
// What it does: a task given to a person (`by` names him or his role) is sent to his chat once (a ledger in the state
// folder keeps what went where), and only when the owner approved that send: his own press on the Work page that set
// `by`, or his Send on the task's card under Needs you (approve). A `by` set any other way (a session's command, a
// program or a hand edit of the Work file, Tia, an old role word) waits as that card (held). His answer sets the task:
// Done, Working on it, a note or a question (assign.mjs).
// His words go into the task's note as his words; nothing he writes is ever an instruction to Tia or a session.
// The offset of the poll is kept BEFORE the updates are handled: a restart in the middle never handles one twice.
// A crash between a send and its ledger line sends that task once more after the restart.
// An approval line is signed: an HMAC of the task, its `by` and the hash of the message he saw, under a key that lives
// only in the team's key folder (<config>/team/ok.key, mode 600, held from a session's reads by the key wall), the way
// the yes for a project's commands is signed (ship/allow.mjs). A line written by hand, copied onto another task, or kept
// under another key holds nothing: that task waits as his card. A backup does not carry the key, so after a restore
// on another computer every send not made yet waits for his Send again.
// The ledger and the approvals keep at most SENT_MAX lines, never by dropping a line of an open task (that task would
// go again): over it, the oldest lines of closed or gone tasks go, and a task whose send line went loses its approval
// too, so a task opened again waits for his Send.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { stateDir } from '../paths.mjs';
import { replaceFile } from '../replacefile.mjs';
import { withLock } from '../work/lock.mjs';
import { CLOSED } from '../work/model.mjs';
import { HELP, LINKED, NOTE_FULL, NOT_LINKED, NO_OPEN, NO_TASK, TEXT_ONLY, answerOf, buttons, changeFor, dueSends, heldSends, messageHash, okKey, taskMessage, thanks } from './assign.mjs';
import { changeTeam, codeIn, linkedTo, peopleFor, readBot, readTeam, teamDir, tryCode } from './people.mjs';
import { TOKEN_WORDS, botApi } from './telegram.mjs';

export const SEND_MS = 30_000;
const LINK_ATTEMPTS = 5;
const ATTEMPT_WINDOW_MS = 10 * 60_000;
const BACKOFF_FIRST_MS = 5_000;
const BACKOFF_MAX_MS = 5 * 60_000;
const SENT_MAX = 2000;
const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
export const sentFile = () => path.join(stateDir(), 'team-sent.json');
// The sends the owner approved: { v: 1, ok: [{ item, by, at }] }, beside the ledger.
export const okFile = () => path.join(stateDir(), 'team-ok.json');

function readList(file, key) {
  try {
    const d = JSON.parse(fs.readFileSync(file, 'utf8'));
    return isObj(d) && Array.isArray(d[key]) ? d[key].filter(isObj) : [];
  } catch {
    return [];
  }
}
function writeList(file, key, list) {
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, `${JSON.stringify({ v: 1, [key]: list })}\n`, { mode: 0o600 });
  replaceFile(tmp, file);
}
/**
 * `list` within SENT_MAX: the oldest lines of tasks that are closed or not in `items` go first; a line of an open task
 * never goes. `items`: the Work list, or null when it cannot be read (then nothing goes). → { list, gone: Set of ids }
 */
function bounded(list, items) {
  const gone = new Set();
  let over = list.length - SENT_MAX;
  if (over <= 0 || !items) return { list, gone };
  const open = new Set(items.filter((it) => it.id && !CLOSED.has(it.status)).map((it) => it.id));
  const kept = list.filter((x) => {
    if (over <= 0 || open.has(x.item)) return true;
    over--;
    gone.add(x.item);
    return false;
  });
  return { list: kept, gone };
}
const readSent = () => readList(sentFile(), 'sent');
/** Add a line to the ledger; a task whose lines went loses its approvals with them. */
async function addSent(line, items) {
  const { gone } = await withLock(sentFile(), async () => {
    const b = bounded([...readSent(), line], items);
    writeList(sentFile(), 'sent', b.list);
    return b;
  });
  if (gone.size) await withLock(okFile(), async () => writeList(okFile(), 'ok', readList(okFile(), 'ok').filter((x) => !gone.has(x.item))));
}
/** The key that signs his approvals: made once, at his first press (never at a look). */
export const okKeyFile = () => path.join(teamDir(), 'ok.key');
function okSecret({ make = false } = {}) {
  try {
    const k = fs.readFileSync(okKeyFile(), 'utf8').trim();
    if (/^[0-9a-f]{64}$/.test(k)) return k;
  } catch {
    /* made below */
  }
  if (!make) return null;
  fs.mkdirSync(teamDir(), { recursive: true, mode: 0o700 });
  try {
    fs.writeFileSync(okKeyFile(), `${crypto.randomBytes(32).toString('hex')}\n`, { mode: 0o600, flag: 'wx' });
  } catch {
    /* another process made it first */
  }
  return okSecret();
}
const signOf = (key, item, by, m) => crypto.createHmac('sha256', key).update(`${item}\0${by}\0${m}`).digest('hex');
const signed = (key, x) => {
  if (typeof x.item !== 'string' || typeof x.by !== 'string' || typeof x.m !== 'string' || typeof x.sig !== 'string') return false;
  const a = Buffer.from(x.sig);
  const b = Buffer.from(signOf(key, x.item, x.by, x.m));
  return a.length === b.length && crypto.timingSafeEqual(a, b);
};
/** The approvals that hold: only lines signed under this computer's key. */
const readOk = () => {
  const key = okSecret();
  return new Set(key ? readList(okFile(), 'ok').filter((x) => signed(key, x)).map((x) => okKey(x.item, x.by, x.m)) : []);
};

const nameOf = (f) => [f.first_name, f.last_name].filter(Boolean).join(' ').slice(0, 60);

/**
 * o: { store() (Work's store: list(), status(), edit(); throws when there is no Work list), today() (YYYY-MM-DD),
 * fetch, base (tests), now(), log, sendMs, sleep(ms, signal) (tests) }.
 * → { start(), close(), restart(), sendDue(), handle(update), status() }.
 */
export function teamDoor(o = {}) {
  const now = () => (o.now ? o.now() : Date.now());
  const log = o.log || (() => {});
  const api = (token) => botApi(token, { fetch: o.fetch, base: o.base });
  const attempts = new Map(); // chat → [times] of link codes it sent
  let loop = null; // { ac, done }
  let timer = null;
  let sending = null;
  let state = { running: false, error: null, at: null };

  const note = (error) => {
    state = { ...state, error, at: new Date(now()).toISOString() };
    if (error) log(`team chat: ${error}`);
  };
  const reply = (bot, chat, text, extra) => api(bot.token).sendMessage(chat, text, extra).catch((e) => log(`team chat: a reply was not sent (${e.message})`));

  /** Send each task due to a linked person, once. */
  function sendDue() {
    if (!sending) sending = sendOnce().finally(() => (sending = null));
    return sending;
  }
  async function sendOnce() {
    const bot = readBot();
    if (!bot) return [];
    const team = readTeam();
    if (!team.people.some((p) => p.chat)) return [];
    let items;
    try {
      items = o.store().list().items;
    } catch {
      return []; // no Work list: nothing to send
    }
    const out = [];
    for (const { item, person } of dueSends(items, team, readSent(), peopleFor, readOk())) {
      try {
        // The buttons carry a key of the ledger's line (Telegram gives the message's number only after the send).
        const key = crypto.randomBytes(5).toString('hex');
        const m = await api(bot.token).sendMessage(person.chat.id, taskMessage(item), { reply_markup: buttons(key) });
        await addSent({ item: item.id, person: person.id, chat: person.chat.id, msg: m.message_id, key, at: new Date(now()).toISOString() }, items);
        out.push({ item: item.id, person: person.id });
      } catch (e) {
        log(`team chat: the task ${item.id} was not sent to ${person.id} (${e.message})`);
        if (e.code === 401 || e.code === 404) break;
      }
    }
    return out;
  }

  /** The task a linked person means: the one whose message he answered or pressed, else his only open one. */
  function taskOf(person, msg, key = null) {
    const mine = readSent().filter((s) => s.person === person.id && s.chat === person.chat.id);
    if (msg || key) {
      const s = mine.find((x) => (key ? x.key === key : x.msg === msg));
      return s ? { id: s.item } : { none: NO_TASK };
    }
    let open = [];
    try {
      const items = o.store().list().items;
      const ids = new Set(mine.map((s) => s.item));
      open = items.filter((it) => ids.has(it.id) && !['done', 'dropped'].includes(it.status));
    } catch {
      /* no list: said below */
    }
    if (open.length === 1) return { id: open[0].id };
    return { none: open.length ? NO_TASK : NO_OPEN };
  }

  /** Apply one answer of `person` to task `id`. → the words the bot answers with. */
  async function apply(person, id, answer) {
    const st = o.store();
    const it = st.list().items.find((x) => x.id === id);
    if (!it) return 'That task is not in the list any more.';
    const ch = changeFor(it, answer, person.name, o.today ? o.today() : new Date(now()).toISOString().slice(0, 10));
    if (ch.closed) return `The task ${it.title} is closed already.`;
    if (ch.full) return NOTE_FULL;
    try {
      if (ch.status === 'done' && ch.note === undefined) await st.status({ id }, 'done');
      else if (Object.keys(ch).length) await st.edit({ id }, ch);
    } catch (e) {
      log(`team chat: the answer of ${person.id} to ${id} was not written (${e.message})`);
      return 'That could not be written to the task just now. Try again in a while.';
    }
    return thanks(answer, it.title);
  }

  async function stranger(bot, ev) {
    const code = codeIn(ev.text);
    if (code === null) return; // nobody but the team is answered: no "who are you"
    const t = now();
    const list = (attempts.get(ev.chat) || []).filter((x) => t - x < ATTEMPT_WINDOW_MS);
    if (list.length >= LINK_ATTEMPTS) return;
    // The chats whose tries are all older than the window are forgotten: the map holds the last ten minutes only.
    for (const [chat, times] of attempts) if (!times.some((x) => t - x < ATTEMPT_WINDOW_MS)) attempts.delete(chat);
    list.push(t);
    attempts.set(ev.chat, list);
    const r = await changeTeam((team) => tryCode(team, ev, code, t));
    await reply(bot, ev.chat, r.ok ? LINKED(r.person.name) : NOT_LINKED);
  }

  /** One update of Telegram's. */
  async function handle(u) {
    const bot = readBot();
    if (!bot || !isObj(u)) return;
    if (isObj(u.callback_query)) return button(bot, u.callback_query);
    const m = u.message;
    if (!isObj(m) || !isObj(m.chat) || !isObj(m.from)) return;
    // A group, a channel, another bot: never answered, never linked.
    if (m.chat.type !== 'private' || m.from.is_bot) return;
    const ev = { chat: String(m.chat.id), user: String(m.from.id), name: nameOf(m.from), text: typeof m.text === 'string' ? m.text : null, reply: isObj(m.reply_to_message) ? m.reply_to_message.message_id : null };
    const person = linkedTo(readTeam(), ev.chat, ev.user);
    if (!person) return stranger(bot, ev);
    if (ev.text === null) return reply(bot, ev.chat, TEXT_ONLY);
    const t = ev.text.trim();
    if (/^\/(start|help)(@\w+)?$/i.test(t) || codeIn(t)) return reply(bot, ev.chat, HELP);
    const task = taskOf(person, ev.reply);
    if (task.none) return reply(bot, ev.chat, task.none);
    return reply(bot, ev.chat, await apply(person, task.id, answerOf(t)));
  }

  async function button(bot, q) {
    const answer = (text) => api(bot.token).answerCallback(q.id, text).catch(() => {});
    const chat = isObj(q.message) && isObj(q.message.chat) ? q.message.chat : null;
    const person = chat && chat.type === 'private' && isObj(q.from) ? linkedTo(readTeam(), String(chat.id), String(q.from.id)) : null;
    if (!person) return answer('This chat is not linked.');
    const m = /^([dw]):([0-9a-f]{10})$/.exec(String(q.data || ''));
    if (!m) return answer();
    const task = taskOf(person, null, m[2]);
    if (task.none) return answer(task.none);
    const words = await apply(person, task.id, { kind: m[1] === 'd' ? 'done' : 'doing' });
    await answer(words);
    return reply(bot, String(chat.id), words);
  }

  const sleep = o.sleep || ((ms, signal) => new Promise((r) => {
    const t = setTimeout(r, ms);
    signal.addEventListener('abort', () => (clearTimeout(t), r()), { once: true });
  }));

  async function poll(L) {
    let backoff = 0;
    while (!L.ac.signal.aborted) {
      const bot = readBot();
      if (!bot || bot.token !== L.token) break;
      try {
        const updates = await api(bot.token).getUpdates(readTeam().offset || 0, L.ac.signal);
        backoff = 0;
        state = { running: true, error: null, at: new Date(now()).toISOString() };
        if (Array.isArray(updates) && updates.length) {
          const max = Math.max(...updates.map((x) => Number(x.update_id) || 0));
          await changeTeam((team) => void (team.offset = max + 1)); // before they are handled
          for (const u of updates) {
            if (L.ac.signal.aborted) break;
            try {
              await handle(u);
            } catch (e) {
              log(`team chat: an update was not handled (${String(e.message).slice(0, 200)})`);
            }
          }
        }
        await sendDue();
      } catch (e) {
        if (L.ac.signal.aborted || e.code === 'stopped') break;
        if (e.code === 401 || e.code === 404) {
          note(TOKEN_WORDS[401]); // asking again changes nothing until a new token
          break;
        }
        note(TOKEN_WORDS[e.code] || e.message);
        backoff = e.code === 429 && e.retryAfter ? e.retryAfter * 1000 : Math.min(backoff ? backoff * 2 : BACKOFF_FIRST_MS, BACKOFF_MAX_MS);
        if (e.code === 409) backoff = Math.max(backoff, 60_000);
        await sleep(backoff, L.ac.signal);
      }
    }
    state = { ...state, running: false };
  }

  function start() {
    if (loop || !readBot()) return;
    const L = { ac: new AbortController(), token: readBot().token };
    loop = L;
    state = { running: true, error: null, at: null };
    L.done = poll(L).finally(() => {
      if (loop === L) loop = null;
    });
    timer = setInterval(() => sendDue().catch(() => {}), o.sendMs || SEND_MS);
    timer.unref?.();
  }
  async function close() {
    clearInterval(timer);
    timer = null;
    const L = loop;
    loop = null;
    if (L) {
      L.ac.abort();
      await L.done;
    }
    if (sending) await sending.catch(() => {});
  }
  /**
   * The owner approved the send of task `id` to whom `by` names, with the message it has now (his own press: the page
   * showed him that message). → true when it was not approved yet; false when the task is not in the list.
   */
  async function approve(id, by) {
    if (typeof id !== 'string' || typeof by !== 'string') return false;
    let items = null;
    try {
      items = o.store().list().items;
    } catch {
      /* no list: nothing to approve */
    }
    const it = items && items.find((x) => x.id === id);
    if (!it) return false;
    const m = messageHash({ ...it, by });
    const key = okSecret({ make: true });
    return withLock(okFile(), async () => {
      const list = readList(okFile(), 'ok');
      if (list.some((x) => x.item === id && x.by === by && x.m === m && signed(key, x))) return false;
      writeList(okFile(), 'ok', bounded([...list, { item: id, by, m, at: new Date(now()).toISOString(), sig: signOf(key, id, by, m) }], items).list);
      return true;
    });
  }
  /** The tasks of `items` that wait for his yes: Map id → the linked people they would go to. None without a bot. */
  function held(items) {
    if (!readBot()) return new Map();
    return new Map(heldSends(items, readTeam(), readSent(), peopleFor, readOk()).map((x) => [x.item.id, x.people]));
  }
  return {
    start,
    close,
    approve,
    held,
    /** A token kept or removed: the poll starts again with it, or stops. */
    async restart() {
      await close();
      state = { running: false, error: null, at: null };
      start();
    },
    sendDue,
    handle,
    status: () => ({ ...state, running: !!loop }),
    /** For tests: the chats whose link tries are kept. */
    linkTries: () => attempts.size,
    /** For tests: the poll of the moment ends. */
    done: () => (loop ? loop.done : Promise.resolve()),
  };
}

// ---- Desk (src/desk/dashfeature.mjs, POST /api/desk/tell): a person of the team told on his chat, in fixed words ----

/** Desk's closed kinds: what a person gets, each with Desk's link and nothing of a customer. */
export const DESK_WORDS = Object.freeze({
  'chat-given': (link) => `A chat in Inbox is given to you. Open it here: ${link}`,
  'signin-link': (link) => `Your sign-in link for Inbox. It works once, within 10 minutes: ${link}`,
});
/** At most this many tells a person an hour, whatever Desk asks (a Desk gone wrong cannot flood a chat). */
export const DESK_TELLS_PER_HOUR = 30;
const HOUR_MS = 3_600_000;
const deskTold = new Map(); // person id → the times of his tells in the last hour

/** A link of Desk's own: an http(s) address on `origin` (Desk's public one), no sign-in in it, no space or control character. */
export function deskLink(link, origin) {
  if (typeof link !== 'string' || !link || link.length > 2000 || /[\s\u0000-\u001f\u007f-\u009f]/.test(link) || typeof origin !== 'string' || !origin) return null;
  try {
    const u = new URL(link);
    const o = new URL(origin);
    if (!['https:', 'http:'].includes(u.protocol) || u.username || u.password || u.origin !== o.origin) return null;
    return u.href;
  } catch {
    return null;
  }
}

/**
 * Tell `person` (a team person's id) on his linked Telegram chat, in the fixed words of `kind`, with `link`. Desk gives
 * no words of its own: a kind not in DESK_WORDS, or a link that is not on Desk's own address (`origin`), is refused, so
 * a customer's text can never reach a person's chat this way. Whether the owner allowed Desk to tell this person is
 * Desk's own record (its person's `tell`, set by the owner when he adds him); this side holds the words, the link and
 * the hourly limit. → { state: sent | unlinked | refused }.
 */
export async function tellPerson({ person, kind, link } = {}, { origin, fetch, base, now = Date.now(), team = readTeam(), bot = readBot(), log = () => {} } = {}) {
  if (!Object.hasOwn(DESK_WORDS, kind)) return { state: 'refused' };
  const href = deskLink(link, origin);
  if (!href) return { state: 'refused' };
  const p = typeof person === 'string' ? team.people.find((x) => x.id === person) : null;
  if (!p || !p.chat || !bot) return { state: 'unlinked' };
  const recent = (deskTold.get(p.id) || []).filter((t) => t > now - HOUR_MS && t <= now);
  if (recent.length >= DESK_TELLS_PER_HOUR) {
    deskTold.set(p.id, recent);
    return { state: 'refused' };
  }
  try {
    await botApi(bot.token, { fetch, base }).sendMessage(p.chat.id, DESK_WORDS[kind](href));
  } catch (e) {
    log(`team chat: Inbox's ${kind} was not sent to ${p.id} (${e.message})`);
    return { state: 'refused' };
  }
  deskTold.set(p.id, [...recent, now]);
  return { state: 'sent' };
}
