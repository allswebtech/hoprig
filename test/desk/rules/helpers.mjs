// A Desk store of made-up numbers, people and chats for the tests of the rules, Tia and assignment. Each test file
// gets its own home and temporary folder; the store is a real openStore fed by the fake transport.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// The stores deskStore opened: closed before the folder goes (Windows refuses to delete a SQLite file that is open).
const opened = new Set();

export function deskHome(name) {
  const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), `hd5-${name}-`)));
  const home = path.join(tmp, 'h');
  Object.assign(process.env, { HOME: home, USERPROFILE: home, HOPRIG_CONFIG_DIR: path.join(home, 'c'), HOPRIG_STATE_DIR: path.join(home, 's') });
  const cleanup = () => {
    for (const s of opened) s.close();
    opened.clear();
    fs.rmSync(tmp, { recursive: true, force: true });
  };
  return { tmp, cleanup };
}

export const T0 = Date.UTC(2026, 11, 21, 9, 0, 0);

/** A store with one API number and one QR number (both linked), the owner and two members of the team. */
export async function deskStore(tmp, { file = null, seenBy = 'team' } = {}) {
  const S = await import('../../../src/desk/store.mjs');
  const { fakeTransport } = await import('../fakes/transport.mjs');
  let n = 0;
  const clock = { t: T0 };
  const now = () => clock.t;
  const tick = (ms = 1000) => (clock.t += ms);
  const store = S.openStore(file || path.join(tmp, `d5-${Date.now()}-${Math.random().toString(16).slice(2)}.sqlite`), { now });
  opened.add(store);
  const sys = store.view(S.SYSTEM);
  const api = store.addNumber({ kind: 'api', label: 'Shop API' });
  const qr = store.addNumber({ kind: 'qr', label: 'Shop QR' });
  sys.run('UPDATE number SET seen_by = ? WHERE id IN (SELECT id FROM seen)', seenBy);
  for (const [id, name, role] of [['owner', 'Owner', 'owner'], ['p_ravi', 'Ravi', 'member'], ['p_sita', 'Sita', 'member']]) {
    sys.run('INSERT INTO person (id, name, role, available, tell, added_at) VALUES (?, ?, ?, 1, ?, ?)', id, name, role, role === 'member' ? 1 : 0, T0 + (n += 1));
  }
  const tApi = fakeTransport({ number: api, kind: 'api', linked: true, clock: () => tick(1000) });
  const tQr = fakeTransport({ number: qr, kind: 'qr', linked: true, clock: () => tick(1000) });
  const results = [];
  const feed = async (ev) => {
    results.push(store.ingest(ev));
  };
  await tApi.start(feed);
  await tQr.start(feed);
  /** One message in on a number; → the ingest result. */
  const inbound = async (t, o = {}) => {
    await t.inbound(o);
    return results[results.length - 1];
  };
  return { S, store, sys, api, qr, tApi, tQr, inbound, now, tick, clock, results };
}
