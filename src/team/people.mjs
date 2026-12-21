// The team of Work (docs/WORK.md, "People"): the people a task can be given to, each with a name, a role and the chat
// he is told on, and the one Telegram bot that tells them. Kept in Hoprig's key folder for the team, <config>/team
// (mode 700, each file mode 600), which a session's own tools are not let read (keywall.mjs):
//   bot.json    { token, username, id }   the bot's token as BotFather gave it: never returned by a route, never logged
//   team.json   { v: 1, people: [{ id, name, role, chat: { id, user, name, at } | null }], code, offset }
// A person's id is what a task's `by` names ("ravi"); a role ("design") names everyone who has it.
//
// Linking a chat (the design of SixPanel's chat door, written again here): the owner presses Link for one person and
// gets a one-time code that lives LINK_MS; only its hash is kept. The person sends it to the bot (its Start button
// does). A wrong code counts against the live one: LINK_TRIES wrong ones burn it. Only a private chat is ever linked,
// by its chat id and its user id together. A new code replaces the one before.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { configDir } from '../paths.mjs';
import { replaceFile } from '../replacefile.mjs';
import { withLock } from '../work/lock.mjs';

export const teamDir = () => path.join(configDir(), 'team');
const teamFile = () => path.join(teamDir(), 'team.json');
const botFile = () => path.join(teamDir(), 'bot.json');
export const LINK_MS = 10 * 60_000;
export const LINK_TRIES = 5;
export const PEOPLE_MAX = 50;
export const PERSON_RE = /^[a-z][a-z0-9-]{0,30}$/;
const ROLE_RE = /^[a-z][a-z0-9-]{0,30}$/;
// Letters a person cannot mistake for another (no 0 and O, no 1 and I).
const CODE_ALPHA = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
// Who does a task already has these words of its own (model.mjs whoOf): a person may not take them.
const TAKEN = new Set(['me', 'ai']);

const bad = (m, status = 400) => Object.assign(new Error(m), { status });
const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

function keep(file, value) {
  fs.mkdirSync(teamDir(), { recursive: true, mode: 0o700 });
  const tmp = `${file}.${process.pid}.${crypto.randomBytes(3).toString('hex')}.tmp`;
  fs.writeFileSync(tmp, `${JSON.stringify(value)}\n`, { mode: 0o600 });
  replaceFile(tmp, file);
}
const readJson = (file) => {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
};

const EMPTY = () => ({ v: 1, people: [], code: null, offset: 0 });
/** The team as it is kept (a file that is not ours reads as an empty team). */
export function readTeam() {
  const d = readJson(teamFile());
  if (!isObj(d) || d.v !== 1 || !Array.isArray(d.people)) return EMPTY();
  return { ...EMPTY(), ...d, people: d.people.filter((p) => isObj(p) && PERSON_RE.test(String(p.id))) };
}
/** Change the team under one lock: fn(team) changes it in place and returns what the caller gets. */
export function changeTeam(fn) {
  return withLock(teamFile(), async () => {
    const d = readTeam();
    const out = await fn(d);
    keep(teamFile(), d);
    return out;
  });
}

/** The bot as it is kept: { token, username, id } or null. */
export function readBot() {
  const b = readJson(botFile());
  return isObj(b) && typeof b.token === 'string' && b.token ? b : null;
}
export const keepBot = (b) => keep(botFile(), { token: b.token, username: String(b.username || '').slice(0, 64), id: Number(b.id) || 0 });
export const dropBot = () => fs.rmSync(botFile(), { force: true });

// ---------- people ----------

/** A person's name: one line of 1 to 60 characters that are text. */
function cleanName(v) {
  if (typeof v !== 'string') throw bad('the name must be text');
  const s = v.replace(/[\u0000-\u001f\u007f-\u009f\u061c\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g, '').trim();
  if (!s || s.length > 60) throw bad('a name is 1 to 60 characters');
  return s;
}
/**
 * The id a name gets ("Ravi Kumar" → "ravi-kumar"), free among the people's ids and roles (a task given to a role word
 * goes to everyone who has it, never to one new person of that name) and not a word Work keeps.
 */
export function idFor(name, people) {
  const taken = new Set(people.flatMap((p) => [p.id, p.role].filter(Boolean)));
  let base = name.normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 24).replace(/-+$/g, '');
  if (!base || !/^[a-z]/.test(base)) base = `person${base ? `-${base}` : ''}`.slice(0, 24);
  if (TAKEN.has(base)) base = `${base}-1`;
  if (!taken.has(base)) return base;
  for (let n = 2; ; n++) if (!taken.has(`${base}-${n}`)) return `${base}-${n}`;
}

/** Add a person { name, role? }. → the person. */
export function addPerson(team, input) {
  if (!isObj(input)) throw bad('send the person as a JSON object');
  for (const k of Object.keys(input)) if (!['name', 'role'].includes(k)) throw bad(`"${String(k).slice(0, 30)}" is not something a person has (name, role)`);
  if (team.people.length >= PEOPLE_MAX) throw bad(`the team has ${PEOPLE_MAX} people, the most it keeps`);
  const name = cleanName(input.name);
  const role = cleanRole(input.role);
  const p = { id: idFor(name, team.people), name, role, chat: null };
  if (role && team.people.some((x) => x.id === role)) throw bad(`"${role}" is a person's name here: give the role another word`);
  team.people.push(p);
  return p;
}
function cleanRole(v) {
  if (v === undefined || v === null || v === '') return '';
  const s = typeof v === 'string' ? v.trim().toLowerCase().replace(/\s+/g, '-') : '';
  if (!ROLE_RE.test(s) || TAKEN.has(s)) throw bad('a role is one word of lower-case letters, digits and "-" (design, sales), not "me" or "ai"');
  return s;
}
/** Change a person's name or role. */
export function editPerson(team, id, input) {
  const p = personOf(team, id);
  if (!isObj(input)) throw bad('send the change as a JSON object');
  for (const k of Object.keys(input)) if (!['name', 'role'].includes(k)) throw bad(`"${String(k).slice(0, 30)}" is not something a person has (name, role)`);
  if (input.name !== undefined) p.name = cleanName(input.name);
  if (input.role !== undefined) {
    const role = cleanRole(input.role);
    if (role && team.people.some((x) => x.id === role)) throw bad(`"${role}" is a person's name here: give the role another word`);
    p.role = role;
  }
  return p;
}
export function personOf(team, id) {
  const p = team.people.find((x) => x.id === id);
  if (!p) throw bad('there is no such person in the team', 404);
  return p;
}
export function removePerson(team, id) {
  const p = personOf(team, id);
  team.people = team.people.filter((x) => x !== p);
  if (team.code && team.code.person === id) team.code = null;
  return p;
}

/** The people a task's `by` names: the person of that id, else everyone of that role. */
export function peopleFor(team, by) {
  if (typeof by !== 'string' || TAKEN.has(by)) return [];
  const one = team.people.filter((p) => p.id === by);
  return one.length ? one : team.people.filter((p) => p.role && p.role === by);
}

/** A person as the page sees him: no chat id, only whether and when he linked, and the name his chat shows. */
export const publicPerson = (p) => ({ id: p.id, name: p.name, role: p.role || '', linked: !!p.chat, ...(p.chat ? { chatName: p.chat.name || '', linkedAt: p.chat.at } : {}) });

// ---------- the one-time link code ----------

const codeHash = (c) => crypto.createHash('sha256').update(`hoprig-team-link:${c}`).digest('hex');
export const normCode = (c) => String(c || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
const shown = (c) => `${c.slice(0, 4)}-${c.slice(4)}`;
function sameHash(a, b) {
  const x = Buffer.from(String(a || ''), 'hex');
  const y = Buffer.from(String(b || ''), 'hex');
  return x.length === 32 && x.length === y.length && crypto.timingSafeEqual(x, y);
}

/** A new code for person `id` (the one before goes). → { code: "ABCD-2345", raw, expiresAt }. */
export function newCode(team, id, now = Date.now()) {
  personOf(team, id);
  let raw = '';
  for (const b of crypto.randomBytes(8)) raw += CODE_ALPHA[b & 31];
  team.code = { hash: codeHash(raw), exp: now + LINK_MS, tries: 0, person: id };
  return { code: shown(raw), raw, expiresAt: new Date(now + LINK_MS).toISOString() };
}

/** The code in a message: "/start ABCD2345" (the Start button), "/link ABCD-2345", or null. */
export function codeIn(text) {
  const m = /^\/(?:link|start)(?:@\w+)?\s+([A-Za-z0-9-]{8,12})$/i.exec(String(text || '').trim());
  return m ? normCode(m[1]) : null;
}

/**
 * A code sent from private chat `ev` ({ chat, user, name }). → { ok, person? }. A wrong one counts; the fifth burns
 * the live code. A right one links the person's chat and the code is gone.
 */
export function tryCode(team, ev, code, now = Date.now()) {
  const c = team.code;
  if (!c || !c.hash || !(c.exp > now)) return { ok: false };
  if (!sameHash(codeHash(code), c.hash)) {
    c.tries = (c.tries || 0) + 1;
    if (c.tries >= LINK_TRIES) team.code = { burnedAt: new Date(now).toISOString(), person: c.person };
    return { ok: false };
  }
  const p = team.people.find((x) => x.id === c.person);
  team.code = null;
  if (!p) return { ok: false };
  // One chat is one person: linked to another before, it leaves him.
  for (const x of team.people) if (x.chat && x.chat.id === ev.chat) x.chat = null;
  p.chat = { id: ev.chat, user: ev.user, name: String(ev.name || '').slice(0, 80), at: new Date(now).toISOString() };
  return { ok: true, person: p };
}

/** The person a private chat is linked to (its chat id AND its user id), or null. */
export const linkedTo = (team, chat, user) => team.people.find((p) => p.chat && p.chat.id === chat && p.chat.user === user) || null;

/** The code as the page sees it: { live, expiresAt, person } or { burned, person } or null. */
export function codeState(team, now = Date.now()) {
  const c = team.code;
  if (!c) return null;
  if (c.exp > now) return { live: true, expiresAt: new Date(c.exp).toISOString(), person: c.person };
  if (c.burnedAt) return { burned: true, person: c.person };
  return null;
}
