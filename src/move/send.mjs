// The act on the old computer A (docs/MOVE.md): the owner typed the receiver's name and pressed Move.
//   1. the receiver is one of the computers linked here and marked as the owner's own, and its name was typed;
//   2. its transfer keys are read from the AI brain (the brain is pulled first) and pinned, never taken from the link:
//      with no key there the owner is told to open its page once; a changed key blocks until he presses Trust;
//   3. the receiver is asked for its one-time number (its id is checked against the brain's file of that computer);
//   4. the gateway is stopped for the copy and started again at once; the bundle is written to a file of this
//      computer's state folder (600 in 700), cut into parts of 4 MB and sealed ('hoprig move v1');
//   5. the parts go to the receiver one by one over the link A already has to it; the last one answers with the card.
// Nothing changes here yet: A stays the hub until the owner presses Make this my hub on N (the poll below hands over).
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { loadConfig } from '../config.mjs';
import { replaceFile } from '../replacefile.mjs';
import { cleanLabel, thisComputer } from '../workspace/computer.mjs';
import { logLeg, notOwn } from '../workspace/credmove.mjs';
import { ensureKeys, peerKeys } from '../workspace/transferkeys.mjs';
import { stateDir } from '../paths.mjs';
import { gather } from './bundle.mjs';
import { lookNow } from './look.mjs';
import { containerWriter, outDir, sealParts } from './parts.mjs';

const fail = (status, message, code) => Object.assign(new Error(message), { status, ...(code ? { code, details: { code } } : {}) });

export const outgoingFile = () => path.join(stateDir(), 'move-outgoing.json');
export const readOutgoing = () => {
  try {
    return JSON.parse(fs.readFileSync(outgoingFile(), 'utf8'));
  } catch {
    return null;
  }
};
export const writeOutgoing = (o) => {
  if (o === null) return fs.rmSync(outgoingFile(), { force: true });
  fs.mkdirSync(stateDir(), { recursive: true, mode: 0o700 });
  const tmp = `${outgoingFile()}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, `${JSON.stringify(o)}\n`, { mode: 0o600 });
  replaceFile(tmp, outgoingFile());
};

/** The linked computer called `name` (its machine name or its label), or null. */
export function machineFor(name, machines) {
  const n = String(name || '');
  return machines().find((m) => m.name === n || m.label === n) || null;
}

/**
 * `deps`: { dir, projects, gw, call(machine, { method, path, body }) → { status, json }, machines() → list, pullBrain(),
 * now(), run }. → { ok, to, card }
 */
export async function startMove({ to, typed, seen, options = {}, deps }) {
  const { dir, projects, gw = {}, call, machines, pullBrain = async () => {}, now = Date.now, run } = deps;
  if (readOutgoing() && now() - readOutgoing().at < 2 * 3600_000) throw fail(409, 'a move is waiting for the new computer already: finish or cancel it first', 'busy');
  const c = thisComputer();
  if (!c.label || !c.id) throw fail(409, 'this computer has no label in the workspace yet: give it one first (hoprig workspace label)');
  const m = machineFor(to, machines);
  if (!m) throw fail(404, 'that computer is not linked here: link it first (Computers, Add a computer)', 'no-computer');
  const name = cleanLabel(m.label || m.name) || m.name;
  if (m.own === false) throw fail(403, `${name} is marked as not your own computer: a move of Hoprig never goes to such a computer`, 'not-own');
  if (typed !== name && typed !== m.name) throw fail(400, `type ${name} to move Hoprig there`, 'type-name');
  // A look at what moves, as the owner saw it: a change since then is shown again first.
  const l = await lookNow({ dir, projects, options, gw, run });
  if (l.view.tooBig) throw fail(413, l.view.tooBigWords, 'too-big');
  if (typeof seen === 'string' && seen !== l.view.seen) throw fail(409, 'what moves changed since you looked: look again', 'stale');

  ensureKeys();
  await pullBrain();
  // The receiver's keys are the AI brain's, by its label: the link only says which computer's file to read.
  const asked = await call(m, { method: 'POST', path: '/api/move/expect', body: { from: c.label } });
  if (asked.status !== 200 || !asked.json || !asked.json.nonce) throw fail(asked.status === 404 ? 409 : asked.status || 502, asked.json && asked.json.error ? asked.json.error : `${name} did not answer the move`, 'expect');
  const them = asked.json;
  // The computer's name in the workspace (its label there) is not always the name the dashboard shows for it (a host
  // name): the brain's file of that label says whose keys they are, and its id must be the one the receiver gave.
  const peer = peerKeys({ label: cleanLabel(them.label), dir }); // 409 key-unknown / key-changed: the owner is told what to do
  if (notOwn({ dir, label: cleanLabel(them.label) })) throw fail(403, `${name} is marked as not your own computer in your AI brain: a move of Hoprig never goes to such a computer`, 'not-own');
  if (peer.id !== them.id) throw fail(409, `the id ${name} gave is not the one in your AI brain: open ${name}'s page once, save the brain there and here, then try again`, 'key-unknown');

  const epoch = (Number(loadConfig().hubEpoch) || 0) + 1;
  let card = null;
  const peerTo = { label: cleanLabel(them.label), id: peer.id, x25519: peer.x25519 };
  const n = await sealMove({ dir, projects, options, gw, run, l, epoch, me: { label: c.label, id: c.id }, to: peerTo, nonce: them.nonce, now, deliver: async (part) => {
    const r = await call(m, { method: 'POST', path: '/api/move/receive', body: { sealed: part.sealed.toString('base64') }, timeoutMs: 120_000 });
    if (r.status !== 200) throw fail(r.status || 502, r.json && r.json.error ? r.json.error : `${name} refused a part`, (r.json && r.json.code) || 'receive');
    if (r.json && r.json.staged) card = r.json.staged;
  } });
  if (!card) throw fail(502, `${name} did not say the move is ready: nothing was changed there`, 'receive');
  writeOutgoing({ v: 1, to: cleanLabel(them.label), toId: peer.id, machine: m.name, at: now(), epoch, signIn: options.signIn === true });
  logLeg({ leg: 'move-send', to: name, parts: n.n, bytes: n.size });
  return { ok: true, to: name, card, words: card.words };
}

/**
 * The bundle of this computer now, sealed part by part for `to` with its one-time number `nonce`; each part goes to
 * `deliver(part)` (a push to the receiver, or a file for its pull). The gateway is stopped for the copy and started again.
 * `l`: the look (lookNow) the owner saw. → { n, size }
 */
export async function sealMove({ dir, projects, options = {}, gw = {}, run, l, epoch, me, to, nonce, now = Date.now, deliver, partBytes }) {
  fs.mkdirSync(outDir(), { recursive: true, mode: 0o700 });
  fs.chmodSync(outDir(), 0o700);
  const file = path.join(outDir(), `bundle-${crypto.randomBytes(4).toString('hex')}`);
  let stopped = false;
  let info;
  try {
    if (gw.stop && l.plan.facts.gateway) {
      await gw.stop();
      stopped = true;
    }
    const g = await gather({ dir, projects, options, gw, run, gwLook: l.gwNow, epoch });
    const w = containerWriter(file);
    try {
      for (const f of g.files) w.add(f.g, f.p, f.data ? f.data : { file: f.file }, f.mode);
    } catch (e) {
      w.abort();
      throw e;
    }
    info = w.end();
  } finally {
    if (stopped && gw.start) {
      try {
        await gw.start();
      } catch {
        /* the page shows the gateway's own state */
      }
    }
  }
  try {
    let n = 0;
    for await (const part of sealParts({ file, size: info.size, sha: info.sha, me, to, nonce, now: now(), ...(partBytes ? { partBytes } : {}) })) {
      n = part.n;
      await deliver(part);
    }
    return { n, size: info.size };
  } finally {
    fs.rmSync(file, { force: true });
  }
}
