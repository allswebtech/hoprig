// Every move of a session to another provider, by whoever made it (a tap on the page, Auto mode's watcher, a rule of
// Tia's), and every carry-on of a chat's cut turn, for the last day: <state>/moves.json, [{ session, from, to, at }]. The Operator's limit rule reads it so that
// it never moves a session back to a provider it left within the hour, whoever moved it then. Written atomically;
// a broken or missing file is an empty log.
import fs from 'node:fs';
import path from 'node:path';
import { stateDir } from './paths.mjs';
import { replaceFile } from './replacefile.mjs';

const DAY = 24 * 3600_000;
const MAX = 200;
const file = () => path.join(stateDir(), 'moves.json');

// A chat's record also says (noteChat): `chat` (its id), `kind` ('move' to another provider, or 'carry': a cut turn carried
// on where it is), `cause` (one closed word), `carried` (the turn was carried on), `sentence` (Hoprig's sentence that did
// it, by its name). Never the text of a message.
export const CAUSES = Object.freeze(['limit', 'signin', 'restart', 'hand', 'auto']);
export const SENTENCES = Object.freeze(['continue', 'restart']);
const CHAT_ID = /^[A-Za-z0-9_-]{1,80}$/;
const str = (v) => (typeof v === 'string' ? v : null);

/** Every record of the last day, whole (a time later than `now` counts as now). */
function all(now) {
  try {
    const d = JSON.parse(fs.readFileSync(file(), 'utf8'));
    return (Array.isArray(d) ? d : [])
      .filter((m) => m && typeof m.session === 'string' && typeof m.to === 'string' && Number.isFinite(m.at))
      .map((m) => ({
        session: m.session, from: str(m.from), to: m.to, at: Math.min(m.at, now),
        ...(typeof m.chat === 'string' && CHAT_ID.test(m.chat) ? { chat: m.chat, kind: m.kind === 'carry' ? 'carry' : 'move', cause: CAUSES.includes(m.cause) ? m.cause : null, carried: m.carried === true, sentence: SENTENCES.includes(m.sentence) ? m.sentence : null } : {}),
      }))
      .filter((m) => now - m.at < DAY);
  } catch {
    return [];
  }
}

/** The moves of the last day to another provider (a turn carried on where it is leaves no provider). */
export function recentMoves(now = Date.now()) {
  return all(now).filter((m) => m.kind !== 'carry').map((m) => ({ session: m.session, from: m.from, to: m.to, at: m.at }));
}

function add(entry) {
  try {
    const list = [...all(entry.at), entry].slice(-MAX);
    fs.mkdirSync(stateDir(), { recursive: true });
    const tmp = `${file()}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(list), { mode: 0o600 });
    replaceFile(tmp, file());
  } catch {
    /* a move that is not noted is still a move */
  }
}

/** Note one move; never in the way of the move itself. */
export function noteMove({ session, from, to, at = Date.now() }) {
  add({ session: String(session), from: from == null ? null : String(from), to: String(to), at });
}

/**
 * Note one move of a chat, or one carry-on of its cut turn (from = to): its id, the providers, the cause (CAUSES) and
 * whether Hoprig carried the turn on, by which sentence (SENTENCES). A record without a chat id or a known cause is not
 * kept; a sentence that is not one of the names is kept as none.
 */
export function noteChat({ chat, from, to, cause, carried = false, sentence = null, at = Date.now() }) {
  if (typeof chat !== 'string' || !CHAT_ID.test(chat) || !CAUSES.includes(cause) || typeof to !== 'string' || !to) return;
  const f = from == null ? null : String(from);
  add({ session: `chat:${chat}`, chat, from: f, to, at, kind: f === to ? 'carry' : 'move', cause, carried: carried === true, sentence: carried === true && SENTENCES.includes(sentence) ? sentence : null });
}
