// `hoprig backup` from the first set-up to the restore on a fresh home, as a person types it: the code shown once and
// never again, the dry run before the yes, an export of one kind as plain JSON. Nothing it prints holds a value.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { gitWorld } from '../workspace/gitfix.mjs';

const MARK = 'MARKVALUE-cli-91fd';
const w = gitWorld('bk-cli');
const A = w.computer('alpha');
const B = w.computer('beta');
const C = w.computer('gamma');
test.after(() => w.cleanup());
const { main } = await import('../../src/backup/cli.mjs');

async function hop(c, args, { secret = null, answer = 'y', interactive = true, env = undefined } = {}) {
  c.use();
  let out = '';
  let err = '';
  const code = await main(args, { write: (s) => (out += s), error: (s) => (err += s), interactive, askHidden: async () => secret, ask: async () => answer, gateway: null, backupDeps: { gateway: null }, ...(env ? { env } : {}) });
  return { code, out, err };
}

const put = (f, t) => {
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, t, { mode: 0o600 });
};
A.use();
put(path.join(A.env.HOPRIG_PROFILES_DIR, 'shop-api.env'), `LABEL="Shop API"\nANTHROPIC_API_KEY=${MARK}\n`);
put(path.join(A.env.HOPRIG_STATE_DIR, 'chats.json'), '[{"id":"c1"}]');
const dir = path.join(A.home, 'backups');
let code;

test('setup: one command, the recovery code once with where to keep it; the status never shows it again', async () => {
  const r = await hop(A, ['setup', '--folder', dir]);
  assert.equal(r.code, 0, r.err);
  code = /\n {4}([A-Z2-7-]{32})\n/.exec(r.out)[1];
  assert.match(r.out, /Keep it where you keep your passwords/);
  assert.match(r.out, /every day at 03:30/);
  const s = await hop(A, []);
  assert.match(s.out, /Backups go to the folder .*backups, every day at 03:30; the newest 7 stay\./);
  assert.ok(!s.out.includes(code));
});

test('now and list; an export of one kind is plain JSON without the key', async () => {
  const n = await hop(A, ['now']);
  assert.equal(n.code, 0, n.err);
  assert.match(n.out, /Backed up to the folder .*: hoprig-\d{8}-\d{6}-[0-9a-f]+\.hoprigbackup/);
  const l = await hop(A, ['list']);
  assert.equal(l.out.trim().split('\n').length, 1);
  const e = await hop(A, ['export', '--only', 'providers']);
  const doc = JSON.parse(e.out);
  assert.equal(doc.items[0].name, 'shop-api');
  assert.ok(!e.out.includes(MARK));
  for (const x of [n, l, e]) assert.ok(!x.out.includes(MARK));
});

test('on a fresh home: the dry run first, nothing changed without the yes, then the restore and the steps that are yours', async () => {
  const file = path.join(dir, fs.readdirSync(dir)[0]);
  const shop = path.join(B.env.HOPRIG_PROFILES_DIR, 'shop-api.env');
  const d = await hop(B, ['import', file, '--dry-run'], { secret: code });
  assert.equal(d.code, 0, d.err);
  assert.match(d.out, /Comes back:\n\s+Providers/);
  assert.match(d.out, /The Claude sign-in: sign in again through Claude Code's own sign-in\./);
  assert.match(d.out, /Providers\s+1/);
  assert.match(d.out, /A dry run: nothing was changed\./);
  assert.ok(!fs.existsSync(shop));
  const no = await hop(B, ['import', file], { secret: code, answer: 'n' });
  assert.match(no.out, /Nothing was changed\./);
  assert.ok(!fs.existsSync(shop));
  const wrong = await hop(B, ['import', file, '--yes'], { secret: 'AAAA-AAAA-AAAA-AAAA-AAAA-AAAA-AA' });
  assert.equal(wrong.code, 1);
  assert.match(wrong.err, /the recovery code is not right/);
  const yes = await hop(B, ['import', file, '--yes'], { secret: code.toLowerCase() });
  assert.equal(yes.code, 0, yes.err);
  assert.match(yes.out, /Restored\./);
  assert.match(yes.out, /Sign in to Claude Code again/);
  assert.equal(fs.readFileSync(shop, 'utf8'), `LABEL="Shop API"\nANTHROPIC_API_KEY=${MARK}\n`);
  assert.ok(!yes.out.includes(MARK) && !d.out.includes(MARK));
  const none = await hop(B, ['import', file], { interactive: false });
  assert.equal(none.code, 2);
  assert.match(none.err, /typed in a terminal, or given with --secret-stdin/);
});

test('in a session\'s shell: no set-up, no export that makes a recovery code, no restore; what only reads still answers', async () => {
  const env = { CLAUDECODE: '1' };
  const keyOf = (c) => path.join(c.env.HOPRIG_CONFIG_DIR, 'backup', 'key.json');
  for (const args of [['setup', '--folder', path.join(C.home, 'b')], ['setup', '--github', '--new-code'], ['setup', '--folder', path.join(C.home, 'b'), '--passphrase'], ['export', '-o', path.join(C.home, 'x.hoprigbackup')]]) {
    const r = await hop(C, args, { env, secret: 'a passphrase of twelve' });
    assert.equal(r.code, 1, args.join(' '));
    assert.match(r.err, /your own terminal, not in a session or a terminal of the dashboard \(CLAUDECODE is set here\)/, args.join(' '));
    assert.doesNotMatch(r.out, /recovery code|[A-Z2-7]{4}-[A-Z2-7]{4}-/, args.join(' '));
    assert.ok(!fs.existsSync(keyOf(C)), `${args.join(' ')}: no key made`);
  }
  assert.ok(!fs.existsSync(path.join(C.home, 'x.hoprigbackup')));
  // A restore of A's own backup in its session's shell: refused before anything is fetched or opened.
  const shop = path.join(A.env.HOPRIG_PROFILES_DIR, 'shop-api.env');
  put(shop, 'LABEL="Changed here"\n');
  for (const args of [['import', 'latest', '--yes'], ['restore', 'latest', '--yes'], ['import', path.join(dir, fs.readdirSync(dir)[0]), '--yes']]) {
    const r = await hop(A, args, { env: { HOPRIG_TERM_ID: 't1' } });
    assert.equal(r.code, 1, args.join(' '));
    assert.match(r.err, /HOPRIG_TERM_ID is set here/, args.join(' '));
    assert.equal(r.out, '', args.join(' '));
  }
  assert.equal(fs.readFileSync(shop, 'utf8'), 'LABEL="Changed here"\n', 'nothing was restored');
  assert.ok(!fs.existsSync(path.join(A.env.HOPRIG_STATE_DIR, 'move-kept')), 'nothing was swapped');
  // What changes nothing and shows no key still answers in a session.
  assert.equal((await hop(A, [], { env })).code, 0);
  assert.equal((await hop(A, ['list'], { env })).code, 0);
  const dry = await hop(A, ['import', 'latest', '--dry-run'], { env });
  assert.equal(dry.code, 0, dry.err);
  assert.match(dry.out, /A dry run: nothing was changed\./);
});
