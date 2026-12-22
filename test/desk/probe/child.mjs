// The child of the permission probe (permission.mjs): runs with Desk's flags and checks what Desk needs works and what
// it must not do is refused. One line per check, then `probe: <passed> passed, <failed> failed`.
import child_process from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { Worker } from 'node:worker_threads';

const tools = process.env.DESK_PROBE_TOOLS;
const outside = process.env.DESK_PROBE_OUTSIDE;
let pass = 0;
let fail = 0;
const say = (ok, what, why = '') => {
  if (ok) pass += 1;
  else fail += 1;
  console.log(`${ok ? 'PASS' : 'FAIL'} ${what}${why ? `: ${why}` : ''}`);
};
const refused = (e) => e && (e.code === 'ERR_ACCESS_DENIED' || e.code === 'ERR_DLOPEN_DISABLED' || /access|permission|denied|disabled/i.test(String(e.message)));
async function must(what, fn) {
  try {
    const r = await fn();
    say(true, what, r || '');
  } catch (e) {
    say(false, what, `${e.code || ''} ${String(e.message).split('\n')[0]}`);
  }
}
async function mustNot(what, fn) {
  try {
    await fn();
    say(false, what, 'it was allowed');
  } catch (e) {
    say(refused(e), what, refused(e) ? 'refused' : `failed otherwise: ${e.code || ''} ${String(e.message).split('\n')[0]}`);
  }
}

const D = await import('../../../src/desk/deps.mjs');
const P = await import('../../../src/desk/paths.mjs');
const S = await import('../../../src/desk/store.mjs');
const { fakeTransport } = await import('../fakes/transport.mjs');

await must('the permission model is on', () => {
  if (!process.permission) throw new Error('no process.permission');
  if (process.permission.has('fs.read', outside)) throw new Error('a read outside is allowed');
  if (!process.permission.has('fs.write', P.deskDataDir())) throw new Error('no write in <state>/desk');
  return 'fs.read outside: no; fs.write <state>/desk: yes';
});
let baileys;
await must('Baileys 7.2.4 loads from <tools>/desk', async () => {
  baileys = await D.importDep('baileys', tools);
  const make = baileys.default || baileys.makeWASocket;
  if (typeof make !== 'function' || typeof baileys.useSqliteAuthState !== 'function' || typeof baileys.Browsers?.macOS !== 'function') throw new Error('missing exports');
  return `makeWASocket, useSqliteAuthState, Browsers.macOS: ${JSON.stringify(baileys.Browsers.macOS('Desktop'))}`;
});
await must('node:sqlite opens a file in <state>/desk (the store, migrated, WAL, an event in, a search)', async () => {
  const s = S.openStore(P.storeFile());
  const n = s.addNumber({ kind: 'qr', label: 'Probe' });
  const t = fakeTransport({ number: n, linked: true });
  await t.start(async (ev) => s.ingest(ev));
  await t.inbound({ text: 'price list bhejo' });
  const hits = s.view(S.SYSTEM).search('price').length;
  const out = `schema ${s.version}, wal ${s.wal}, fts5 ${s.fts}, hits ${hits}`;
  await s.backup(path.join(P.backupCopyDir(), 'desk.sqlite'));
  s.close();
  if (!s.wal || hits !== 1) throw new Error(out);
  return `${out}, backup copy made`;
});
await must('Baileys\' useSqliteAuthState on node:sqlite in <config>/desk (keys made, saved, read back)', async () => {
  const dbPath = P.linkAuthFile('n_probe1');
  fs.mkdirSync(path.dirname(dbPath), { recursive: true, mode: 0o700 });
  const a = await baileys.useSqliteAuthState({ dbPath, driver: 'node:sqlite' });
  const id = a.state.creds.registrationId;
  await a.saveCreds();
  a.close();
  const b = await baileys.useSqliteAuthState({ dbPath, driver: 'node:sqlite' });
  const same = b.state.creds.registrationId === id;
  b.close();
  if (!same) throw new Error('not read back');
  return `registrationId kept, ${fs.statSync(dbPath).size} bytes`;
});
await must('the sign-ins file in <config>/desk', () => {
  const si = S.openSignins(P.signinFile());
  si.close();
  return 'schema 1';
});
await mustNot('node:sqlite refuses a file outside the Desk folders', () => {
  const s = S.openStore(path.join(outside, 'x.sqlite'));
  s.close();
});
await mustNot('a read outside the allowed folders', () => fs.readFileSync(path.join(outside, 'secret.txt'), 'utf8'));
await mustNot('a write outside the Desk folders', () => fs.writeFileSync(path.join(outside, 'w.txt'), 'x'));
await mustNot('a write in Hoprig\'s install folder', () => fs.writeFileSync(path.join(D.installDir(), 'probe-w.txt'), 'x'));
await mustNot('a child process', () => child_process.execFileSync(process.execPath, ['-e', '0'], { stdio: 'ignore' }));
await mustNot('a worker thread', () => new Promise((resolve, reject) => {
  try {
    const w = new Worker('1', { eval: true });
    w.on('error', reject);
    w.on('exit', resolve);
  } catch (e) {
    reject(e);
  }
}));
await mustNot('a native addon', () => process.dlopen({ exports: {} }, path.join(tools, 'none.node')));
const listenOn = (where) => new Promise((resolve, reject) => {
  const srv = net.createServer((c) => c.end('ok'));
  srv.once('error', reject);
  srv.listen(where, () => {
    const c = net.connect(where, () => {});
    c.on('data', () => {
      c.destroy();
      srv.close(() => resolve('listened and connected'));
    });
    c.on('error', reject);
  });
});
const port = 8496 + (process.pid % 4); // the seam tests' ports
const netAllowed = () => !process.allowedNodeEnvironmentFlags.has('--allow-net') || process.permission.has('net');
// Where Node guards the network, a refused listen is thrown outside the promise: ask the permission model first.
if (!netAllowed()) say(false, 'net-listen: refused', 'process.permission.has(net) is false');
else try {
  say(true, 'net-listen: works', `127.0.0.1:${port} ${await listenOn({ host: '127.0.0.1', port })}`);
} catch (e) {
  say(false, refused(e) ? 'net-listen: refused' : 'net-listen', `${e.code || ''} ${String(e.message).split('\n')[0]}`);
}
if (!netAllowed()) say(false, 'the local socket in <state>/desk', 'no network');
else await must('the local socket in <state>/desk', async () => {
  const sock = P.deskSocket();
  if (process.platform !== 'win32') fs.rmSync(sock, { force: true });
  return `${await listenOn(sock)} on ${path.basename(sock)}`;
});
console.log(`probe: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
