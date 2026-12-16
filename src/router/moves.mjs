// What a move costs (design E, E5): the router reads the numbers of the first event of each answer (message_start:
// input, cache read, cache write; numbers only, never text) and, for the first two answers after a move to another
// provider, keeps them in one line per move of `moves.jsonl` in the state folder (append only, local). The words of
// `hoprig auto status`, the Providers page and Home's weekly line come from here. A provider that reports no cache
// numbers (or only zeros) is "cache not reported", never a made-up 0.
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { CACHE_HEADERS } from '../addons/gateways.mjs';
import { stateDir } from '../paths.mjs';

export const MOVES_FILE = 'moves.jsonl';
const SSE_MAX = 64 * 1024; // message_start is the first event: nothing past this is read
const JSON_MAX = 4 * 1024 * 1024; // a whole answer that is not streamed carries its usage at its end
const READ_MAX = 5000;
const DAY = 86_400_000;
const WEEK = 7 * DAY;

const count = (v) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? Math.round(v) : null);

/**
 * The numbers of one answer's usage: { input, cacheRead, cacheWrite }, each null when the provider leaves it out. All of
 * them 0 is a placeholder (a gateway that puts the real usage only in message_delta), not a figure: null.
 */
export function usageNumbers(u) {
  if (!u || typeof u !== 'object') return null;
  const out = { input: count(u.input_tokens), cacheRead: count(u.cache_read_input_tokens), cacheWrite: count(u.cache_creation_input_tokens) };
  const told = Object.values(out).filter((n) => n !== null);
  return told.length === 0 || told.every((n) => n === 0) ? null : out;
}

// The unpackers of the body encodings a provider may answer with (Anthropic answers `br` when Claude Code accepts it).
const UNPACK = { gzip: zlib.createGunzip, 'x-gzip': zlib.createGunzip, deflate: zlib.createInflate, br: zlib.createBrotliDecompress, zstd: zlib.createZstdDecompress };

/**
 * A tap on an answer's body: `write(chunk)` for each chunk as it passes, `end()` at its end; `done(numbers | null)` is
 * called once. A stream: the usage of its message_start; a JSON answer: the usage of its body. Nothing else is kept.
 * `encoding` (the answer's content-encoding): a packed body is unpacked on the side, only as far as the numbers need;
 * an encoding this cannot unpack reads as "not reported".
 */
export function usageTap(contentType, done, onFirst = () => {}, encoding = '') {
  const enc = String(encoding || '').trim().toLowerCase();
  if (enc && enc !== 'identity') return packedTap(enc, (inner) => usageTap(contentType, inner), done, onFirst);
  const streamed = /event-stream/i.test(String(contentType || ''));
  let buf = '';
  let size = 0;
  let over = false;
  let later = false; // message_start had only placeholder zeros: a message_delta of this (small) answer may say them
  const finish = (v) => {
    if (over) return;
    over = true;
    buf = '';
    done(v);
  };
  const scan = () => {
    let i;
    while ((i = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, i).trim();
      buf = buf.slice(i + 1);
      if (!line.startsWith('data:')) continue;
      try {
        const j = JSON.parse(line.slice(5).trim());
        if (j && j.type === 'message_start' && !later) {
          const u = usageNumbers(j.message && j.message.usage);
          if (u) return finish(u);
          later = true;
        } else if (later && j && j.type === 'message_delta' && j.usage) {
          const u = usageNumbers(j.usage);
          if (u && u.input !== null) return finish(u);
        }
      } catch { /* not this line */ }
    }
    return undefined;
  };
  return {
    write(chunk) {
      if (size === 0) onFirst();
      if (over) return;
      size += chunk.length;
      if (size > (streamed ? SSE_MAX : JSON_MAX)) return finish(null);
      buf += chunk.toString('utf8');
      if (streamed) scan();
    },
    end() {
      if (over) return;
      if (streamed) {
        buf += '\n';
        scan();
        return finish(null);
      }
      try {
        const j = JSON.parse(buf);
        return finish(usageNumbers(j && j.usage));
      } catch {
        return finish(null);
      }
    },
  };
}

/** usageTap over a packed body: the chunks go through an unpacker, what it gives goes to a plain tap. */
function packedTap(enc, plain, done, onFirst) {
  let over = false;
  let z = null;
  const finish = (v) => {
    if (over) return;
    over = true;
    if (z) z.destroy(); // the numbers are known (or never will be): nothing more is unpacked
    done(v);
  };
  const inner = plain(finish);
  const make = Object.hasOwn(UNPACK, enc) ? UNPACK[enc] : null; // `constructor`, `__proto__`: not an unpacker
  if (!make) {
    let first = true;
    return { write() { if (first) { first = false; onFirst(); } finish(null); }, end() { finish(null); } };
  }
  z = make();
  z.on('data', (c) => { if (!over) inner.write(c); });
  z.on('end', () => { if (!over) inner.end(); });
  z.on('error', () => finish(null));
  let size = 0;
  return {
    write(chunk) {
      if (size === 0) onFirst();
      size += chunk.length;
      if (!over) z.write(chunk);
    },
    end() {
      if (!over) z.end();
    },
  };
}

/** The gateway's own word for its cache (the headers its table entry names, gateways.mjs), kept only as a short plain word. */
export function gatewayCache(headers = {}) {
  const v = CACHE_HEADERS.map((h) => headers[h]).find((x) => x !== undefined);
  const s = typeof v === 'string' ? v.trim().toLowerCase() : '';
  return /^[a-z0-9._:-]{1,24}$/.test(s) ? s : null;
}

// ---- the file ----

const file = () => path.join(stateDir(), MOVES_FILE);

/** Append one move. Never throws: the record is never worth a request's trouble. */
export function keepMove(rec) {
  try {
    fs.mkdirSync(stateDir(), { recursive: true, mode: 0o700 });
    fs.appendFileSync(file(), `${JSON.stringify(rec)}\n`, { mode: 0o600 });
  } catch { /* a state folder that cannot be written */ }
}

/** Every move kept, oldest first (the last READ_MAX lines); a damaged line is passed over. */
export function readMoves() {
  let text = '';
  try { text = fs.readFileSync(file(), 'utf8'); } catch { return []; }
  const out = [];
  for (const line of text.split('\n').slice(-READ_MAX)) {
    if (!line) continue;
    try {
      const r = JSON.parse(line);
      if (r && typeof r === 'object' && typeof r.at === 'string' && Number.isFinite(Date.parse(r.at))) out.push(r);
    } catch { /* passed over */ }
  }
  return out;
}

// ---- the words ----

export const RULE_WORDS = { S: 'start', C: 'cache gone', W: 'wall ahead', L: 'limit', B: 'billed by use', turn: 'back to the first' };
const WINDOW_WORDS = { fiveHour: '5-hour', week: 'weekly' };

/** 999, 380k, 1.2M. */
export function shortCount(n) {
  if (n < 1000) return String(Math.round(n));
  if (n < 999_500) return `${Math.round(n / 1000)}k`;
  return `${(n / 1e6).toFixed(1)}M`;
}

const positive = (n) => typeof n === 'number' && n > 0;
/** The provider said something about its cache in the two answers: a read or a write above 0. */
export const cacheReported = (r) => [r.first, r.second].some((a) => a && (positive(a.cacheRead) || positive(a.cacheWrite)));
/** Tokens the first answer had to take without the cache (input plus what was written), or null when nothing was told. */
export function coldTokens(r) {
  const f = r.first;
  if (!f || f.input === null || f.input === undefined) return null;
  if (f.input === 0 && !positive(f.cacheRead) && !positive(f.cacheWrite)) return null; // a placeholder kept before, not a figure
  return f.input + (cacheReported(r) ? f.cacheWrite || 0 : 0);
}

const pad = (n) => String(n).padStart(2, '0');
const localTime = (ms) => `${pad(new Date(ms).getHours())}:${pad(new Date(ms).getMinutes())}`;

/**
 * One move in plain words: "12:40 Team -> Ultra, wall ahead (4% left), 182k tokens without cache, first answer 9 s, then
 * 96% from cache, cost 3% of Ultra's 5-hour limit". Only what is known is said.
 */
export function moveText(r, { fmtTime = localTime, arrow = ' -> ' } = {}) {
  const segs = [`${fmtTime(Date.parse(r.at))} ${r.from}${arrow}${r.to}`];
  const rule = RULE_WORDS[r.rule] || 'moved';
  segs.push(r.rule === 'W' && Number.isFinite(r.fromLeft) ? `${rule} (${Math.round(r.fromLeft)}% left)` : rule);
  if (!r.first) {
    segs.push('no answer measured yet');
    return segs.join(', ');
  }
  const reported = cacheReported(r);
  const cold = coldTokens(r);
  if (cold !== null) segs.push(reported ? `${shortCount(cold)} tokens without cache` : `${shortCount(cold)} tokens sent`);
  if (!reported) segs.push('cache not reported');
  if (r.first.gateway) segs.push(`gateway cache: ${r.first.gateway}`);
  if (Number.isFinite(r.first.ms)) segs.push(`first answer ${Math.max(1, Math.round(r.first.ms / 1000))} s`);
  const s = r.second;
  if (reported && s) {
    const total = (s.input || 0) + (s.cacheRead || 0) + (s.cacheWrite || 0);
    if (total > 0 && s.cacheRead !== null) segs.push(`then ${Math.round((100 * s.cacheRead) / total)}% from cache`);
  }
  const w = r.window;
  if (w && Number.isFinite(w.before) && Number.isFinite(w.after) && w.before >= w.after) segs.push(`cost ${Math.round(w.before - w.after)}% of ${r.to}'s ${WINDOW_WORDS[w.name] || '5-hour'} limit`);
  return segs.join(', ');
}

/** The moves of the last day, newest first, in plain words (at most `max`). */
export function recentMoveLines({ now = Date.now(), fmtTime = localTime, arrow = ' -> ', max = 10, list = readMoves() } = {}) {
  return list.filter((r) => { const t = Date.parse(r.at); return t <= now && now - t < DAY; }).reverse().slice(0, max).map((r) => moveText(r, { fmtTime, arrow }));
}

const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;

/** The week's part of Home's weekly line: { text: "9 moves, 1.4M tokens without cache", byRule: [{ rule, label, n }] } or null. */
export function weekMoves(list = readMoves(), now = Date.now()) {
  const week = list.filter((r) => { const t = Date.parse(r.at); return t <= now && now - t < WEEK; });
  if (!week.length) return null;
  const told = week.filter((r) => cacheReported(r) && coldTokens(r) !== null);
  const tokens = told.reduce((a, r) => a + coldTokens(r), 0);
  const byRule = [];
  for (const r of week) {
    const row = byRule.find((x) => x.rule === r.rule);
    if (row) row.n++;
    else byRule.push({ rule: r.rule, label: RULE_WORDS[r.rule] || 'moved', n: 1 });
  }
  return { text: `${plural(week.length, 'move')}, ${told.length ? `${shortCount(tokens)} tokens without cache` : 'cache not reported'}`, byRule };
}

// ---- the router's book: per conversation, its size, the share of a window one reply takes, and an open move ----

/** The tightest window of usage figures ({ fiveHour?: { pct }, week?: { pct } }): { name, left } or null. */
export function tightest(u) {
  if (!u || typeof u !== 'object') return null;
  let best = null;
  for (const name of ['fiveHour', 'week']) {
    const w = u[name];
    if (!w || !Number.isFinite(w.pct)) continue;
    const left = Math.max(0, Math.min(100, 100 - w.pct));
    if (!best || left < best.left) best = { name, left };
  }
  return best;
}

const SHARES_KEPT = 5;
const OPEN_MS = 30 * 60_000; // a move whose second answer never came is kept as it is after this

/**
 * `createMoveBook({ keep, log, now })`: what the router keeps per conversation (numbers only). `answered(id, facts)` for
 * every answered main-thread request returns a tap ({ write, end }); `noteTurn(id, provider, left)` at each answered
 * turn start keeps the share of the window one reply used there; `sweep()` keeps moves left open too long.
 */
export function createMoveBook({ keep = keepMove, log = () => {}, now = Date.now } = {}) {
  const convs = new Map();
  const of = (id) => {
    let c = convs.get(id);
    if (!c) {
      c = { size: null, turn: null, shares: [], open: null };
      convs.set(id, c);
      if (convs.size > 500) convs.delete(convs.keys().next().value);
    }
    return c;
  };
  const close = (c) => {
    if (c.open) keep(c.open.rec);
    c.open = null;
  };
  return {
    size: (id) => (convs.get(id) ? convs.get(id).size : null),
    shares: (id) => (convs.get(id) ? [...convs.get(id).shares] : []),
    noteTurn(id, provider, left) {
      if (!Number.isFinite(left)) return;
      const c = of(id);
      if (c.turn && c.turn.provider === provider && c.turn.left >= left) {
        c.shares.push(Math.round((c.turn.left - left) * 10) / 10);
        if (c.shares.length > SHARES_KEPT) c.shares.shift();
      } else if (!c.turn || c.turn.provider !== provider) c.shares = [];
      c.turn = { provider, left };
    },
    /**
     * facts: { moved, rule, fromName, toName, sentAt, headers, contentType, medianMs, fromLeft, before ({ name, left } of
     * the new provider before the move), after ({ name, left } from this answer's figures) }.
     */
    answered(id, f) {
      const c = of(id);
      if (f.moved) {
        close(c);
        c.open = {
          n: 0, at: now(),
          rec: { v: 1, at: new Date(now()).toISOString(), conv: id.slice(0, 8), from: f.fromName, to: f.toName, rule: f.rule, size: c.size, fromLeft: Number.isFinite(f.fromLeft) ? f.fromLeft : null, first: null, second: null, window: null },
        };
        if (f.before && f.after && f.before.name === f.after.name) c.open.rec.window = { name: f.before.name, before: f.before.left, after: f.after.left };
      }
      const open = c.open;
      let firstByte = null;
      return usageTap(f.contentType, (u) => {
        if (u) c.size = (u.input || 0) + (u.cacheRead || 0) + (u.cacheWrite || 0);
        if (!open || c.open !== open) return;
        const nums = u || { input: null, cacheRead: null, cacheWrite: null };
        const said = `cache ${f.toName}: ${nums.input ?? 'not reported'} sent, ${nums.cacheRead ?? 'not reported'} from cache, ${nums.cacheWrite ?? 'not reported'} written${gatewayCache(f.headers) ? ` (gateway: ${gatewayCache(f.headers)})` : ''}`;
        log(said);
        if (open.n === 0) {
          open.rec.first = { ...nums, ms: firstByte !== null && Number.isFinite(f.sentAt) ? firstByte - f.sentAt : null, medianMs: Number.isFinite(f.medianMs) ? f.medianMs : null, gateway: gatewayCache(f.headers) };
          open.n = 1;
        } else {
          open.rec.second = nums;
          close(c);
        }
      }, () => { if (firstByte === null) firstByte = now(); }, f.headers && f.headers['content-encoding']);
    },
    sweep() {
      for (const c of convs.values()) if (c.open && now() - c.open.at > OPEN_MS) close(c);
    },
  };
}

/** The lines of `hoprig auto status` about the moves of the last day: "Moved:    12:40 Team -> Ultra, …", newest first. */
export function moveStatusLines(o = {}) {
  return recentMoveLines(o).map((l) => `Moved:     ${l}`);
}
