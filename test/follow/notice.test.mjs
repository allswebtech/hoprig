// The notice and its grant: what a linked computer checks before it follows a new hub. Each refusal has its own test, and
// the good notice passes (so a refusal is the rule's doing, never the fixture's).
import assert from 'node:assert/strict';
import test from 'node:test';
import { followWorld } from './world.mjs';

const w = await followWorld('notice');
const { A, B, N, G } = w;
test.after(() => w.cleanup());
const F = await import('../../src/machines/follow.mjs');
const Gr = await import('../../src/machines/grants.mjs');
const { saveConfig } = await import('../../src/config.mjs');
const { createToken } = await import('../../src/machines/tokens.mjs');

const URL_N = 'https://nova.example.com';
const dirOf = (c) => c.ws;
/** The grant nova makes for `target`, as nova. */
const grantFor = (target, epoch = 1, over = {}) => (N.use(), Gr.issueGrant({ to: { label: target.label, id: target.id }, epoch, ...over }));
/** The notice alpha signs for `target`, as alpha. */
const noticeFor = (target, { epoch = 1, grant = grantFor(target, epoch), now, to = { label: 'nova', id: N.id, url: URL_N } } = {}) => (A.use(), F.makeNotice({ to, target: { label: target.label, id: target.id }, epoch, grant, ...(now ? { now } : {}) }));
const checkAtB = (body, over = {}) => (B.use(), F.checkNotice(body, { dir: dirOf(B), ...over }));
const refused = (fn, code, status) => assert.throws(fn, (e) => e.code === code && (status === undefined || e.status === status), `refused with ${code}`);

test('a good notice and grant pass on the linked computer', () => {
  const c = checkAtB(noticeFor(B));
  assert.equal(c.notice.to.label, 'nova');
  assert.equal(c.notice.epoch, 1);
  assert.equal(c.grant.for.id, B.id);
});

test('a notice with another signature than the old hub is refused', () => {
  const good = noticeFor(B);
  // Signed by gamma, claiming to be from alpha.
  G.use();
  const forged = F.makeNotice({ to: { label: 'nova', id: N.id, url: URL_N }, target: { label: 'beta', id: B.id }, epoch: 1, grant: grantFor(B) });
  const asAlpha = JSON.parse(forged.notice);
  asAlpha.from = { label: 'alpha', id: A.id };
  const text = JSON.stringify(asAlpha);
  refused(() => checkAtB({ notice: text, sig: forged.sig }), 'notice-signature', 403);
  // A notice changed after it was signed (another address for the new hub).
  const edited = JSON.stringify({ ...JSON.parse(good.notice), to: { label: 'nova', id: N.id, url: 'https://evil.example.com' } });
  refused(() => checkAtB({ notice: edited, sig: good.sig }), 'notice-signature', 403);
  // No signature at all.
  refused(() => checkAtB({ notice: good.notice, sig: '' }), 'notice-signature', 403);
});

test('a grant with another signature than the new hub is refused', () => {
  const tampered = (g) => {
    const [body, sig] = g.split('.');
    const p = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
    return `${Buffer.from(JSON.stringify({ ...p, exp: p.exp + 1000 })).toString('base64url')}.${sig}`;
  };
  refused(() => checkAtB(noticeFor(B, { grant: tampered(grantFor(B)) })), 'grant', 403);
  // A grant gamma made and signed (so its signature is gamma's), naming nova as the hub.
  G.use();
  const g = Gr.issueGrant({ to: { label: 'beta', id: B.id }, epoch: 1 });
  const p = JSON.parse(Buffer.from(g.split('.')[0], 'base64url').toString('utf8'));
  const fake = `${Buffer.from(JSON.stringify({ ...p, hub: { label: 'nova', id: N.id } })).toString('base64url')}.${g.split('.')[1]}`;
  refused(() => checkAtB(noticeFor(B, { grant: fake })), 'grant', 403);
});

test('an epoch that is the same as the computer own, or lower, is refused', () => {
  B.use();
  saveConfig({ follow: { epoch: 2, hub: null } });
  refused(() => checkAtB(noticeFor(B, { epoch: 2 })), 'notice-epoch', 409);
  refused(() => checkAtB(noticeFor(B, { epoch: 1 })), 'notice-epoch', 409);
  assert.equal(checkAtB(noticeFor(B, { epoch: 3 })).notice.epoch, 3, 'a higher one passes');
  saveConfig({ follow: { epoch: 0, hub: null } });
});

test('a grant that was made for another computer is refused', () => {
  refused(() => checkAtB(noticeFor(B, { grant: grantFor(G) })), 'grant', 403);
});

test('a notice for another computer is refused (its label and id are checked)', () => {
  refused(() => checkAtB(noticeFor(G)), 'notice-target', 403);
  // The right label with another id.
  const n = noticeFor(B);
  const p = { ...JSON.parse(n.notice), for: { label: 'beta', id: 'f'.repeat(32) } };
  A.use();
  refused(() => checkAtB({ notice: JSON.stringify(p), sig: n.sig }), 'notice-target', 403);
});

test('a grant that nova already took is refused at nova the second time', () => {
  const g = grantFor(B);
  N.use();
  assert.equal(Gr.takeGrant(g, { label: 'beta', id: B.id }).for.id, B.id, 'the first claim takes it');
  refused(() => Gr.takeGrant(g, { label: 'beta', id: B.id }), 'grant-used', 403);
  // Another computer cannot take it either, used or not.
  refused(() => Gr.takeGrant(grantFor(B), { label: 'gamma', id: G.id }), 'grant', 403);
  // A grant of another hub (alpha made it) is not taken at nova.
  A.use();
  const alien = Gr.issueGrant({ to: { label: 'beta', id: B.id }, epoch: 1 });
  N.use();
  refused(() => Gr.takeGrant(alien, { label: 'beta', id: B.id }), 'grant', 403);
  // Too old.
  const old = grantFor(B, 1, { now: Date.now() - 31 * 24 * 3600 * 1000 });
  refused(() => Gr.takeGrant(old, { label: 'beta', id: B.id }), 'grant-old', 403);
});

test('an old notice is refused, and a notice from a hub other than the one followed is refused', () => {
  refused(() => checkAtB(noticeFor(B, { now: Date.now() - 2 * 24 * 3600 * 1000 })), 'notice-old', 403);
  B.use();
  saveConfig({ follow: { epoch: 0, hub: { label: 'gamma', id: G.id } } });
  refused(() => checkAtB(noticeFor(B)), 'notice-hub', 403);
  saveConfig({ follow: { epoch: 0, hub: null } });
});

test('a key in the brain that is not the pinned one stops the notice (no one on the path can put in his own)', () => {
  // The first check above pinned alpha and nova on beta. Now alpha key in beta brain is swapped for gamma key.
  const fs = w.fs || null;
  void fs;
  return import('node:fs').then(({ default: nfs }) => import('node:path').then(({ default: path }) => {
    const file = path.join(B.brain, 'computers', 'alpha.json');
    const keep = nfs.readFileSync(file, 'utf8');
    const j = JSON.parse(keep);
    j.keys = JSON.parse(nfs.readFileSync(path.join(B.brain, 'computers', 'gamma.json'), 'utf8')).keys;
    nfs.writeFileSync(file, JSON.stringify(j, null, 2) + '\n');
    try {
      refused(() => checkAtB(noticeFor(B)), 'key-changed', 409);
    } finally {
      nfs.writeFileSync(file, keep);
    }
  }));
});

test('a notice that names the right label with another id than the brain holds is refused, even when its signature is good', async () => {
  const n = noticeFor(B);
  const p = { ...JSON.parse(n.notice), from: { label: 'alpha', id: 'e'.repeat(32) } };
  A.use();
  const K = await import('../../src/workspace/transferkeys.mjs');
  const text = JSON.stringify(p);
  refused(() => checkAtB({ notice: text, sig: K.signText(F.NOTICE_DOMAIN, text) }), 'notice-signature', 403);
});
