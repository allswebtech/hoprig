// Shared bits of the move tests: a tree hash of a made-up home, and parts made by hand as the old computer would make them.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

/** Every file under `dir` (relative path → sha256), skipping what a move itself writes on the receiver before the confirm. */
export function treeHash(dir, skip = []) {
  const out = {};
  const walk = (d) => {
    for (const n of fs.readdirSync(d).sort()) {
      const p = path.join(d, n);
      const rel = path.relative(dir, p).split(path.sep).join('/');
      if (skip.some((s) => rel === s || rel.startsWith(`${s}/`))) continue;
      const st = fs.lstatSync(p);
      if (st.isSymbolicLink()) out[rel] = `-> ${fs.readlinkSync(p)}`;
      else if (st.isDirectory()) walk(p);
      else out[rel] = crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');
    }
  };
  if (fs.existsSync(dir)) walk(dir);
  return out;
}

/** What a receiver's own state is, for "Discard puts it back": the home without the files a move's legs write by themselves. */
export const SKIP = ['.state/credmove-nonces.json', '.state/credmove.log', '.state/move-in', 'Workspace/ai_brain/.git'];

/** The text of every file under `dir`, joined: for "this marker is nowhere". */
export function allText(dir) {
  let t = '';
  const walk = (d) => {
    for (const n of fs.readdirSync(d)) {
      const p = path.join(d, n);
      const st = fs.lstatSync(p);
      if (st.isSymbolicLink()) continue;
      if (st.isDirectory()) walk(p);
      else if (st.size < 8 * 1024 * 1024) t += `\n${p}\n${fs.readFileSync(p, 'latin1')}`;
    }
  };
  if (fs.existsSync(dir)) walk(dir);
  return t;
}

/**
 * Parts made by hand as alpha would make them for gamma: `entries` [{ g, p, data }], small parts. → { parts: [sealed Buffer],
 * nonce, size, sha }. `W.hub(N, expect)` gives the nonce first.
 */
export async function makeParts(W, { entries, partBytes = 200, nonce, now, me, to, sha: shaOver } = {}) {
  const { containerWriter, sealParts } = await import('../../src/move/parts.mjs');
  const { peerKeys } = await import('../../src/workspace/transferkeys.mjs');
  const { thisComputer } = await import('../../src/workspace/computer.mjs');
  W.A.use();
  const file = path.join(W.A.home, `.bundle-${crypto.randomBytes(3).toString('hex')}`);
  const w = containerWriter(file);
  for (const e of entries) w.add(e.g, e.p, Buffer.from(e.data), 0o600);
  const { size, sha } = w.end();
  const c = thisComputer();
  const peer = peerKeys({ label: 'gamma', dir: W.A.ws });
  const parts = [];
  for await (const x of sealParts({ file, size, sha: shaOver || sha, me: me || { label: c.label, id: c.id }, to: to || { label: 'gamma', id: peer.id, x25519: peer.x25519 }, nonce, now: now ?? W.clock.t, partBytes })) parts.push(x.sealed);
  fs.rmSync(file, { force: true });
  return { parts, nonce, size, sha };
}

export const sampleEntries = (aHome) => [
  { g: 'settings', p: 'config.json', data: JSON.stringify({ claudeArgs: ['--sample'] }) },
  { g: 'settings', p: 'meta.json', data: JSON.stringify({ v: 1, home: aHome, label: 'alpha', id: 'x', writer: null, gateway: null, epoch: 1 }) },
  { g: 'providers', p: 'profiles/sample.env', data: `LABEL=Sample\nANTHROPIC_API_KEY=${'k'.repeat(500)}\n` },
  { g: 'links', p: 'links.json', data: '[]' },
];
