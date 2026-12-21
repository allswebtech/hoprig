// The journal of the changes Hoprig made on hosting panels: one entry per change, written to disk before each of its
// parts begins and after it ends, in the shape of a go-live's journal (src/ship/live.mjs): the parts in order, the
// outcome, and one line that says how to go back. A deploy has two parts, the backup and then the deploy; the
// other changes have one.
//
//   <state>/host/journal/<id>.json   { id, act, link, panel, account, at, what, parts: [{ part, state, said, at }],
//                                       outcome: running | done | failed, said, back, pid }
//
// An entry still "running" whose process is gone was cut off (a restart of the dashboard): it is shown as cut, with
// its way back, and nothing runs it again by itself. What a panel said is kept as one plain line (ops.mjs panelLine);
// no token or password is ever part of an entry.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { stateDir } from '../paths.mjs';
import { alive } from '../procid.mjs';
import { writeSynced } from '../work/journal.mjs';
import { panelLine } from './ops.mjs';

export const journalDir = () => path.join(stateDir(), 'host', 'journal');
const ID_RE = /^h[0-9]{13}-[0-9a-f]{6}$/;
const KEEP = 200;
const fileOf = (id) => path.join(journalDir(), `${id}.json`);
const write = (e) => writeSynced(fileOf(e.id), `${JSON.stringify(e, null, 1)}\n`);

/** A new entry for change `act` on link `link` ({ name, panel, user }), written before anything is sent. */
export function openEntry({ act, link, what, now = Date.now() }) {
  const e = {
    id: `h${now}-${crypto.randomBytes(3).toString('hex')}`, act, link: link.name, panel: link.panel, account: link.user,
    at: new Date(now).toISOString(), what: panelLine(what), parts: [], outcome: 'running', said: '', back: '', pid: process.pid,
  };
  write(e);
  return e;
}

/** Part `part` begins (state running) or ends (done, failed): written at once. */
export function notePart(e, part, state, said = '', now = Date.now()) {
  const at = new Date(now).toISOString();
  const i = e.parts.findIndex((p) => p.part === part);
  const p = { part, state, said: panelLine(said), at };
  if (i < 0) e.parts.push(p);
  else e.parts[i] = p;
  write(e);
  return e;
}

/** The change ended: its outcome, what happened in one line, and how to go back. */
export function closeEntry(e, outcome, said, back = '') {
  Object.assign(e, { outcome, said: panelLine(said), back: panelLine(back) });
  delete e.pid;
  write(e);
  prune();
  return e;
}

/** Only the newest KEEP entries stay. */
function prune() {
  const ids = idsByAge();
  for (const id of ids.slice(KEEP)) fs.rmSync(fileOf(id), { force: true });
}

const idsByAge = () => {
  let names = [];
  try {
    names = fs.readdirSync(journalDir());
  } catch {
    return [];
  }
  return names.filter((n) => n.endsWith('.json')).map((n) => n.slice(0, -5)).filter((id) => ID_RE.test(id)).sort().reverse();
};

/** The newest entries first (of one link when `link` is given): a running one whose process is gone says it was cut. */
export function listJournal({ link = null, limit = 50 } = {}) {
  const out = [];
  for (const id of idsByAge()) {
    let e;
    try {
      e = JSON.parse(fs.readFileSync(fileOf(id), 'utf8'));
    } catch {
      continue;
    }
    if (!e || typeof e !== 'object' || (link && e.link !== link)) continue;
    if (e.outcome === 'running' && e.pid !== process.pid && !alive(e.pid)) {
      e = { ...e, outcome: 'cut', said: 'Hoprig stopped while this change ran: look at the panel before you run it again' };
    }
    const { pid, ...shown } = e; // eslint-disable-line no-unused-vars
    out.push(shown);
    if (out.length >= limit) break;
  }
  return out;
}
