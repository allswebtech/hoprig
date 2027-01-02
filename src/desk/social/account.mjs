// What every social account keeps: its keys in its own folder (paths.mjs accountDir, mode 0600, never in the store) and
// its settings and cursors in the store's account_state. Only node: imports and Desk's own.
import { replaceFile } from '../../replacefile.mjs';
import fs from 'node:fs';
import path from 'node:path';
import { accountDir } from '../paths.mjs';
import { SYSTEM } from '../store.mjs';

const keyFile = (number) => path.join(accountDir(number), 'keys.json');

export function readKeys(number) {
  try {
    return JSON.parse(fs.readFileSync(keyFile(number), 'utf8'));
  } catch {
    return null;
  }
}

/** Written whole beside and renamed, so a stop in the middle never leaves half a sign-in (a refresh token is used once). */
export function writeKeys(number, keys) {
  fs.mkdirSync(accountDir(number), { recursive: true, mode: 0o700 });
  const tmp = `${keyFile(number)}.new`;
  fs.writeFileSync(tmp, JSON.stringify(keys), { mode: 0o600 });
  replaceFile(tmp, keyFile(number));
}

/** The settings and cursors of one account: get(key) → string or null; set(key, value). */
export function stateOf(store, number) {
  const sys = store.view(SYSTEM);
  return Object.freeze({
    get: (key) => sys.get('SELECT value FROM account_state WHERE number_id = ? AND key = ? AND number_id IN (SELECT id FROM seen)', number, key)?.value ?? null,
    set(key, value) {
      sys.run(
        'INSERT INTO account_state (number_id, key, value) SELECT ?, ?, ? WHERE ? IN (SELECT id FROM seen) ON CONFLICT (number_id, key) DO UPDATE SET value = excluded.value',
        number, key, String(value), number,
      );
    },
  });
}

/** The external id of the newest message in a thread that came in, or null: what a reply answers when none was picked. */
export function lastInbound(store, number, thread) {
  return store.view(SYSTEM).get(
    "SELECT message.external_id AS id FROM message JOIN chat ON chat.id = message.chat_id WHERE chat.number_id = ? AND chat.thread = ? AND message.direction = 'in' AND chat.number_id IN (SELECT id FROM seen) ORDER BY message.at DESC, message.rowid DESC LIMIT 1",
    number, thread,
  )?.id ?? null;
}
