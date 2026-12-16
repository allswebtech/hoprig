// What each finished piece of work cost, kept on this computer only, and the one line Home shows from it.
//
// `work-use.jsonl` in Hoprig's state folder: one JSON line per finished piece of work, appended, never sent anywhere
// (no route returns a line of it, only the sums below). A record: { v: 1, id, at (ISO time it ended), source (mission |
// work | chat), kind (runner | coder | thinker | chat), project, tokens (new input and output; cache reads apart, as
// models/parts.mjs counts them; null: not reported), cached, minutes, models, first (true | false | null: its check
// passed without a second try; null: nothing checked it), fixes, provider, cacheSilent (a provider that reported no
// cache read over 20 or more turns of one conversation) }. A chat is one record by its id: each idle writes it again
// and the newest line of an id wins when the file is read.
//
// The week is the last 7 days, last week the 7 before them, "before" the four weeks before this week. The quality alarm
// is a closed rule: a kind with 10 or more checked tasks this week whose right-first-time share is 15 points or more
// below its share before gives ONE row with two presses. Use <model> sets an override (work-use-choices.json: what the
// table of models reads through overrideFor), Keep stays silent for four weeks. Nothing moves to a weaker model, ever.
import fs from 'node:fs';
import path from 'node:path';
import { stateDir } from '../paths.mjs';
import { replaceFile } from '../replacefile.mjs';
import { readTranscriptUse } from '../models/parts.mjs';
import { readMoves, weekMoves } from '../router/moves.mjs';

export const USE_FILE = 'work-use.jsonl';
export const CHOICES_FILE = 'work-use-choices.json';
export const KIND_IDS = ['runner', 'coder', 'thinker', 'chat'];
export const SOURCES = ['mission', 'work', 'chat'];
export const LABEL = { runner: 'Running', coder: 'Code', thinker: 'Hard thinking', chat: 'Plain chats' };
const DAY = 86_400_000;
const WEEK = 7 * DAY;
const BEFORE = 28 * DAY;
export const ALARM_TASKS = 10;
export const ALARM_POINTS = 15;
const BASELINE_MIN = 5; // checked tasks before this week that make a share worth comparing with
const READ_MAX = 20_000;

// The model of each kind today and the one above it (the table of models: src/models/kinds.json). A kind with no row in
// UP has nothing above it. No path here ever names a lower one.
export const OWN = { runner: 'sonnet', coder: 'opus', thinker: 'fable' };
export const UP = { runner: 'opus', coder: 'fable' };
const RANK = { sonnet: 0, opus: 1, fable: 2 };
export const rank = (m) => (m in RANK ? RANK[m] : -1);
const Name = (m) => `${m[0].toUpperCase()}${m.slice(1)}`;

const fin = (n) => Number.isFinite(n) && n >= 0;
const text = (s, max) => (typeof s === 'string' && s ? s.slice(0, max) : null);
const fail = (status, message) => Object.assign(new Error(message), { status });

/** One record as it is kept, or null when it is not whole. Only known fields, numbers as numbers. */
export function cleanRecord(r) {
  if (!r || typeof r !== 'object' || Array.isArray(r)) return null;
  if (typeof r.id !== 'string' || !r.id || r.id.length > 120) return null;
  if (typeof r.at !== 'string' || !Number.isFinite(Date.parse(r.at))) return null;
  if (!KIND_IDS.includes(r.kind) || !SOURCES.includes(r.source)) return null;
  if (r.tokens !== null && r.tokens !== undefined && !fin(r.tokens)) return null;
  if (r.minutes !== null && r.minutes !== undefined && !fin(r.minutes)) return null;
  return {
    v: 1,
    id: r.id,
    at: new Date(Date.parse(r.at)).toISOString(),
    source: r.source,
    kind: r.kind,
    project: text(r.project, 80),
    tokens: fin(r.tokens) ? Math.round(r.tokens) : null,
    cached: fin(r.cached) ? Math.round(r.cached) : null,
    minutes: fin(r.minutes) ? Math.round(r.minutes * 10) / 10 : null,
    models: (Array.isArray(r.models) ? r.models : []).filter((m) => typeof m === 'string' && m).map((m) => m.slice(0, 80)).slice(0, 6),
    first: r.first === true || r.first === false ? r.first : null,
    fixes: Number.isInteger(r.fixes) && r.fixes >= 0 ? r.fixes : 0,
    provider: text(r.provider, 80),
    cacheSilent: r.cacheSilent === true,
  };
}

const file = () => path.join(stateDir(), USE_FILE);

/** Every record of the file, one per id (the newest line wins), oldest first. A damaged line is passed over. */
export function readUse() {
  let lines;
  try {
    lines = fs.readFileSync(file(), 'utf8').split('\n');
  } catch {
    return [];
  }
  const byId = new Map();
  for (const line of lines.slice(-READ_MAX)) {
    if (!line) continue;
    let r;
    try {
      r = cleanRecord(JSON.parse(line));
    } catch {
      continue;
    }
    if (r) {
      byId.delete(r.id);
      byId.set(r.id, r);
    }
  }
  return [...byId.values()].sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
}

/** Append one record (true), or refuse one that is not whole (false). */
export function keepUse(record) {
  const r = cleanRecord(record);
  if (!r) return false;
  fs.mkdirSync(stateDir(), { recursive: true, mode: 0o700 });
  fs.appendFileSync(file(), `${JSON.stringify(r)}\n`, { mode: 0o600 });
  return true;
}

// ---------- where the records come from (read from files, never told by a model) ----------

const sum = (list, key) => (list.some((x) => fin(x[key])) ? list.reduce((a, x) => a + (fin(x[key]) ? x[key] : 0), 0) : null);
const KIND_BY_WORK = { code: 'coder', run: 'runner' };
/** The kind of a model's name: Sonnet runs, Opus writes code, Fable thinks (the table of models). */
const kindOfModel = (m) => (/fable/i.test(m || '') ? 'thinker' : /sonnet|haiku/i.test(m || '') ? 'runner' : 'coder');

/**
 * One record per mission task that ended (done, his or failed) and has a role. `workOf(role)`: the role's work, code or
 * run. Tokens and minutes are the sums over the task's runs; `first` is its firstPass.
 */
export function missionRecords(missions, workOf = () => 'code') {
  const out = [];
  for (const m of missions || []) {
    for (const t of m.tasks || []) {
      if (!t.role || !['done', 'his', 'failed'].includes(t.state)) continue;
      const runs = Array.isArray(t.runs) ? t.runs : [];
      const mine = (m.line || []).filter((l) => l && l.task === t.id && typeof l.at === 'string');
      const at = mine.length ? mine[mine.length - 1].at : m.endedAt || m.createdAt;
      const kind = /fable/i.test(t.model || '') ? 'thinker' : KIND_BY_WORK[workOf(t.role)] || 'coder';
      out.push({
        id: `mission:${m.id}:${t.id}`, at, source: 'mission', kind, project: m.project || null, tokens: sum(runs, 'tokens'), cached: null,
        minutes: sum(runs, 'minutes'), models: t.model ? [t.model] : [], first: t.firstPass === true || t.firstPass === false ? t.firstPass : null,
        fixes: t.fixes || 0, provider: (runs.find((r) => r.provider) || {}).provider || null,
      });
    }
  }
  return out.filter((r) => cleanRecord(r));
}

/** One record per Work run that ended and no mission owns (`owned`: the run ids of mission tasks). No check judged it. */
export function runRecords(runs, owned = new Set()) {
  const out = [];
  for (const r of runs || []) {
    if (!['done', 'failed'].includes(r.state) || r.by === 'look' || !r.endedAt || owned.has(r.id)) continue;
    const u = r.used && typeof r.used === 'object' ? r.used : null;
    const ms = Date.parse(r.endedAt) - Date.parse(r.startedAt);
    out.push({
      id: `work:${r.id}`, at: r.endedAt, source: 'work', kind: kindOfModel(r.model), project: r.project || null,
      tokens: u ? (u.input || 0) + (u.output || 0) + (u.cacheWrite || 0) : null, cached: u ? u.cacheRead || 0 : null,
      minutes: Number.isFinite(ms) && ms >= 0 ? ms / 60_000 : null, models: r.model ? [r.model] : [], first: null, fixes: 0, provider: r.provider || null,
    });
  }
  return out.filter((r) => cleanRecord(r));
}

/** Keep the records not kept yet, never a second line for the same id. → how many were written. */
export function keepNew(records) {
  const have = new Set(readUse().map((r) => r.id));
  let n = 0;
  for (const r of records) if (!have.has(r.id) && keepUse(r)) n += 1;
  return n;
}

export const CACHE_TURNS = 20;
/**
 * A chat's record from its conversation file `file` (Claude Code's own record): tokens new and cached apart, minutes
 * from its first to its last message. null: nothing to read. `cacheSilent`: 20 or more turns and no cache read at all.
 */
export function chatRecord({ id, file: f, project = null, provider = null }) {
  const t = f ? readTranscriptUse(f) : null;
  if (!t || !t.messages) return null;
  const r = {
    id: `chat:${id}`, at: new Date(t.last || Date.now()).toISOString(), source: 'chat', kind: 'chat', project, tokens: t.tokens, cached: t.use.cached,
    minutes: t.first !== null && t.last !== null ? (t.last - t.first) / 60_000 : null, models: t.model ? [t.model] : [], first: null, fixes: 0, provider,
    cacheSilent: t.messages >= CACHE_TURNS && t.use.cached === 0,
  };
  return cleanRecord(r) ? r : null;
}

/** Keep a chat's record at its idle: only Claude's own conversation file is read. → whether a record was kept. */
export function keepChat(chat) {
  if (!chat || !chat.engine || chat.engine.id !== 'claude') return false;
  let file = null;
  try {
    file = chat.file();
  } catch {
    return false;
  }
  const r = chatRecord({ id: chat.id, file, project: chat.cwd ? path.basename(chat.cwd) : null, provider: chat.profile || null });
  return r ? keepUse(r) : false;
}

// ---------- the line and the table ----------

/** 999, 380k, 1.2M. */
export function shortCount(n) {
  if (n < 1000) return String(Math.round(n));
  if (n < 999_500) return `${Math.round(n / 1000)}k`;
  return `${(n / 1e6).toFixed(1)}M`;
}

const between = (list, from, to) => list.filter((r) => {
  const t = Date.parse(r.at);
  return t > from && t <= to;
});

/** The sums of records: { tasks, tokens (the average of those that reported), minutes (average), judged, right }. */
export function sumOf(list) {
  const toks = list.filter((r) => r.tokens !== null);
  const mins = list.filter((r) => r.minutes !== null);
  const judged = list.filter((r) => r.first !== null);
  return {
    tasks: list.length,
    tokens: toks.length ? Math.round(toks.reduce((a, r) => a + r.tokens, 0) / toks.length) : null,
    minutes: mins.length ? Math.max(1, Math.round(mins.reduce((a, r) => a + r.minutes, 0) / mins.length)) : null,
    judged: judged.length,
    right: judged.filter((r) => r.first).length,
  };
}

const windows = (list, now) => ({
  now: between(list, now - WEEK, now),
  last: between(list, now - 2 * WEEK, now - WEEK),
  before: between(list, now - WEEK - BEFORE, now - WEEK),
});

const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
// "380k tokens and about 11 min each": each part only when it was reported (a provider that reports no tokens is not
// named: the line says what is known).
const eachWords = (s) => {
  const parts = [s.tokens === null ? null : `${shortCount(s.tokens)} tokens`, s.minutes === null ? null : `about ${s.minutes} min`].filter(Boolean);
  return parts.length ? `${parts.join(' and ')} each` : '';
};
// "4 tasks done, about 28 min each, 3 right first time" for one week's sums.
const weekWords = (s, done) => [`${plural(s.tasks, 'task')}${done}`, eachWords(s), s.judged ? `${s.right} right first time` : ''].filter(Boolean).join(', ');

/**
 * "This week: 4 tasks done, about 28 min each." and, only when last week had work, "Last week: 3 tasks, about 15 min
 * each." → { line, now, last } (the sums), or null when neither week has any work.
 */
export function weekLine(list, now = Date.now()) {
  const w = windows(list, now);
  const a = sumOf(w.now);
  const b = sumOf(w.last);
  if (!a.tasks && !b.tasks) return null;
  const head = a.tasks ? `This week: ${weekWords(a, ' done')}.` : 'This week: nothing yet.';
  const tail = b.tasks ? ` Last week: ${weekWords(b, '')}.` : '';
  return { line: `${head}${tail}`, now: a, last: b };
}

/** One cell of the table: "12 tasks · 380k · 11 min · 9 right", or a dash where there was no work. */
export const cellText = (s) => (s.tasks ? [plural(s.tasks, 'task'), s.tokens === null ? null : shortCount(s.tokens), s.minutes === null ? null : `${s.minutes} min`, s.judged ? `${s.right} right` : null].filter(Boolean).join(' · ') : '-');

/** The table behind the line: one row per kind that has work this week or last, in the table's order. */
export function weekTable(list, now = Date.now()) {
  const rows = [];
  for (const kind of KIND_IDS) {
    const w = windows(list.filter((r) => r.kind === kind), now);
    if (!w.now.length && !w.last.length) continue;
    const a = sumOf(w.now);
    const b = sumOf(w.last);
    rows.push({ kind, label: LABEL[kind], now: a, before: b, nowText: cellText(a), beforeText: cellText(b) });
  }
  return { rows };
}

/** "Cache: not reported by <provider>." when a provider's conversation this week or last had no cache read in 20 turns. */
export function cacheNote(list, now = Date.now()) {
  const names = [...new Set(between(list, now - 2 * WEEK, now).filter((r) => r.cacheSilent).map((r) => r.provider || 'this provider'))];
  return names.length ? `Cache: not reported by ${names.join(', ')}.` : null;
}

// ---------- the owner's answer to the alarm ----------

const choicesFile = () => path.join(stateDir(), CHOICES_FILE);
/** { use: { kind: { model, at } }, keep: { kind: ms } } */
export function readChoices() {
  try {
    const j = JSON.parse(fs.readFileSync(choicesFile(), 'utf8'));
    return { use: j && typeof j.use === 'object' && j.use ? j.use : {}, keep: j && typeof j.keep === 'object' && j.keep ? j.keep : {} };
  } catch {
    return { use: {}, keep: {} };
  }
}
/** The model the owner chose for a kind from the alarm row, or null. The table of models reads this, nothing else does. */
export const overrideFor = (kind) => {
  const m = readChoices().use[kind];
  return m && typeof m.model === 'string' && m.model in RANK ? m.model : null;
};

/** The quality alarm: null, or { kind, label, now, tasks, beforeRight, beforeTasks, model, text }. */
export function alarm(list, now = Date.now(), choices = readChoices()) {
  const w = windows(list, now);
  for (const kind of ['runner', 'coder']) {
    if (choices.use[kind] || (Number.isFinite(choices.keep[kind]) && choices.keep[kind] > now - BEFORE)) continue;
    const a = sumOf(w.now.filter((r) => r.kind === kind));
    const b = sumOf(w.before.filter((r) => r.kind === kind));
    if (a.judged < ALARM_TASKS || b.judged < BASELINE_MIN) continue;
    // share before - share now >= 15 points, in whole numbers
    if ((b.right * a.judged - a.right * b.judged) * 100 < ALARM_POINTS * a.judged * b.judged) continue;
    const model = UP[kind];
    return {
      kind, label: LABEL[kind], now: a.right, tasks: a.judged, beforeRight: b.right, beforeTasks: b.judged, model,
      text: `${LABEL[kind]} tasks were right first time ${a.right} of ${a.judged} this week (${b.right} of ${b.judged} before). Use ${Name(model)} for ${LABEL[kind].toLowerCase()}?`,
    };
  }
  return null;
}

/** The owner's press on the row: use (the next model for the kind), keep (silent for four weeks), undo (the override off). */
export function choose(kind, action, now = Date.now()) {
  if (!['use', 'keep', 'undo'].includes(action)) throw fail(400, 'choose use, keep or undo');
  if (!KIND_IDS.includes(kind)) throw fail(400, 'that is not a kind of work');
  const c = readChoices();
  if (action === 'use') {
    if (!UP[kind]) throw fail(400, `there is no stronger model for ${LABEL[kind].toLowerCase()}`);
    c.use[kind] = { model: UP[kind], at: new Date(now).toISOString() };
  } else if (action === 'keep') c.keep[kind] = now;
  else {
    delete c.use[kind];
    delete c.keep[kind];
  }
  fs.mkdirSync(stateDir(), { recursive: true, mode: 0o700 });
  // Whole or not at all: a page that reads the choices meanwhile never sees half a file.
  const tmp = `${choicesFile()}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, `${JSON.stringify(c)}\n`, { mode: 0o600 });
  replaceFile(tmp, choicesFile());
  return c;
}

/** What Home and the table draw: the line, the table, the one row (or null), the cache note. null: nothing to show. */
export function homeView(list = readUse(), now = Date.now(), moves = readMoves()) {
  const w = weekLine(list, now);
  const choices = readChoices();
  const overrides = Object.entries(choices.use).filter(([k, v]) => v && v.model in RANK && UP[k]).map(([kind, v]) => ({ kind, label: LABEL[kind], model: v.model }));
  // Auto's moves of the week (src/router/moves.mjs): one more part of the line, and by reason behind the same press.
  const weekly = weekMoves(moves, now);
  if (!w && !overrides.length && !weekly) return null;
  const line = w ? (weekly ? `${w.line} ${weekly.text[0].toUpperCase()}${weekly.text.slice(1)}.` : w.line) : weekly ? `This week: ${weekly.text}.` : null;
  return {
    line, table: weekTable(list, now), alarm: alarm(list, now, choices), overrides, cache: cacheNote(list, now),
    ...(weekly ? { moves: `Moves by reason: ${weekly.byRule.map((r) => `${r.label} ${r.n}`).join(', ')}.` } : {}),
  };
}
