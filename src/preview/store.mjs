// What Hoprig keeps about previews, in <stateDir>/previews.json (never in the project's own repository):
//   { commands: { <real folder>: { run: [words], port: "auto" | "{port}" | number } },   the owner's own confirmed command
//     records:  { <id>: { id, dir, shell, mark, port, kind, text, source, state, why, startedAt, chat } } }  what runs
// The file is mode 600. A record is rewritten at each change of state, so a restart of the dashboard can pick up a
// preview whose shell is still alive (tmux keeps shells).
import fs from 'node:fs';
import path from 'node:path';
import { stateDir } from '../paths.mjs';

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
export const RECORDS_MAX = 100;

export const previewsFile = () => path.join(stateDir(), 'previews.json');
export const markDir = () => path.join(stateDir(), 'previews');

function readAll() {
  try {
    const j = JSON.parse(fs.readFileSync(previewsFile(), 'utf8'));
    return { commands: isObj(j.commands) ? j.commands : {}, records: isObj(j.records) ? j.records : {} };
  } catch {
    return { commands: {}, records: {} };
  }
}
function writeAll(all) {
  try {
    fs.mkdirSync(path.dirname(previewsFile()), { recursive: true });
    const records = Object.fromEntries(Object.entries(all.records).slice(-RECORDS_MAX));
    fs.writeFileSync(previewsFile(), `${JSON.stringify({ commands: all.commands, records }, null, 2)}\n`, { mode: 0o600 });
  } catch {
    /* the state folder cannot be written: the preview runs, and is simply not picked up after a restart */
  }
}

export const store = {
  command(dir) {
    const c = readAll().commands;
    return Object.hasOwn(c, dir) && isObj(c[dir]) && Array.isArray(c[dir].run) ? c[dir] : null;
  },
  setCommand(dir, cmd) {
    const all = readAll();
    if (cmd === null) delete all.commands[dir];
    else Object.defineProperty(all.commands, dir, { value: cmd, enumerable: true, writable: true, configurable: true });
    writeAll(all);
  },
  records: () => Object.values(readAll().records).filter(isObj),
  put(rec) {
    const all = readAll();
    delete all.records[rec.id];
    all.records[rec.id] = rec; // the newest last
    writeAll(all);
  },
  drop(id) {
    const all = readAll();
    delete all.records[id];
    writeAll(all);
  },
};
