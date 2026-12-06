// The move back while the new hub N lives, for computers linked by SSH only (docs/MOVE.md, "Undo"): the old hub A can dial
// N, N cannot dial A. The receiver decides and the sender waits as in the forward move; only the transport is turned round:
// A pulls. A alone decides every step after N's press; N never decides by a timer.
//   N  ask()     A's back right asks once: the card on N's page (state/move-back.json)
//      seal()    N's owner typed A's name: N's whole state now, sealed for A's pinned key with A's one-time number, into
//                state/move-back-out (600 in 700) for one hour
//      view(), part(i), step()   what A reads and the steps A takes: confirming (N hands over), hub (N tells its computers
//                and the back right goes), abort (N puts its own state back)
//   A  tick()    asked -> fetches and checks every part as a receiver does, stages, confirms by itself (his Undo was the
//                consent) -> confirming-sent -> hub-due -> done; abort-due when it was cut before or in its swap
import fs from 'node:fs';
import path from 'node:path';
import { loadConfig } from '../config.mjs';
import { stateDir } from '../paths.mjs';
import { replaceFile } from '../replacefile.mjs';
import { BACK_DAYS, backOpen, storedTokens, sweepBackRights } from '../machines/tokens.mjs';
import { recordHubActivity } from '../machines/tokenaudit.mjs';
import { logLeg } from '../workspace/credmove.mjs';
import { dateWords, movedMode } from './mode.mjs';
import { clearIncoming, liveState, readState, receivePart } from './stage.mjs';

const fail = (status, message, code) => Object.assign(new Error(message), { status, ...(code ? { code, details: { code } } : {}) });
const DAY = 24 * 3600_000;
export const BACK_MS = BACK_DAYS * DAY;
const OUT_MS = 3600_000;
/** Under the 4 MB an answer of the relay may have, as base64. */
const BACK_PART = 2.5 * 1024 * 1024;

const readJson = (f) => {
  try {
    return JSON.parse(fs.readFileSync(f, 'utf8'));
  } catch {
    return null;
  }
};
const writeJson = (f, o) => {
  if (o === null) return fs.rmSync(f, { force: true });
  fs.mkdirSync(stateDir(), { recursive: true, mode: 0o700 });
  const tmp = `${f}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, `${JSON.stringify(o)}\n`, { mode: 0o600 });
  replaceFile(tmp, f);
};

// ======================= N =======================

const askFile = () => path.join(stateDir(), 'move-back.json');
export const outBack = () => path.join(stateDir(), 'move-back-out');
export const readAsk = () => readJson(askFile());
const writeAsk = (a) => writeJson(askFile(), a);
export function clearAsk() {
  writeAsk(null);
  fs.rmSync(outBack(), { recursive: true, force: true });
}

/** The stored back right of this token id, while it is open; else null. */
export const backEntryOf = (id, now = Date.now()) => (id ? storedTokens().find((t) => t.id === id && backOpen(t, now)) || null : null);

/** back/ask { nonce }: one ask, the card on N. */
export function ask(entry, nonce, now = Date.now()) {
  if (typeof nonce !== 'string' || !/^[0-9a-f]{32}$/.test(nonce)) throw fail(400, 'send the one-time number of the ask', 'nonce');
  if (movedMode()) throw fail(409, 'this computer is not your hub', 'moved');
  const a = readAsk();
  if (a && a.status === 'moved') throw fail(409, 'Hoprig is moving back right now', 'busy');
  clearAsk();
  writeAsk({ v: 1, status: 'asked', from: entry.back.label, fromId: entry.back.id, tokenId: entry.id, nonce, at: now });
  logLeg({ leg: 'move-back-ask', from: entry.back.label });
  return { ok: true, status: 'asked' };
}

/** The ask as this page shows it, or null; an ask whose right is gone goes. */
export function askView(now = Date.now()) {
  const a = readAsk();
  if (!a) return null;
  if (a.status !== 'moved' && !backEntryOf(a.tokenId, now)) {
    clearAsk();
    return null;
  }
  return ['asked', 'ready'].includes(a.status) ? { label: a.from, status: a.status } : null;
}

/** back/state: what A reads. */
export function view(entry, now = Date.now()) {
  let a = readAsk();
  if (a && a.tokenId !== entry.id) a = null;
  if (a && a.status === 'ready' && now - a.readyAt > OUT_MS) {
    fs.rmSync(outBack(), { recursive: true, force: true });
    a = { ...a, status: 'asked' };
    writeAsk(a);
  }
  return { status: a ? a.status : 'none', ...(a && a.status === 'ready' ? { n: a.n } : {}), hubEpoch: Number(loadConfig().hubEpoch) || 0 };
}

/** back/part?i: one sealed part, only while ready. */
export function part(entry, i) {
  const a = readAsk();
  const k = Number(i);
  if (!a || a.tokenId !== entry.id || a.status !== 'ready') throw fail(409, 'nothing is ready to move back', 'not-ready');
  if (!Number.isInteger(k) || k < 0 || k >= a.n) throw fail(400, 'there is no such part', 'part');
  return { sealed: fs.readFileSync(path.join(outBack(), `${k}.sealed`)).toString('base64') };
}

/** Not now: the ask ends; A's page says so. */
export function refuse() {
  const a = readAsk();
  if (!a || !['asked', 'ready'].includes(a.status)) throw fail(409, 'nothing asks for Hoprig back', 'no-ask');
  fs.rmSync(outBack(), { recursive: true, force: true });
  writeAsk({ ...a, status: 'refused' });
  return { ok: true };
}

/**
 * The owner's press on N: Move it back to A, with A's name typed. `deps`: { dir, projects, options, gw, run, now, pullBrain,
 * peerKeys, lookNow, sealMove, thisComputer }. → { ok, n, words }
 */
export async function seal(typed, deps) {
  const { dir, projects, options = {}, gw, run, now = Date.now, pullBrain = async () => {} } = deps;
  const a = readAsk();
  if (!a || !['asked', 'ready'].includes(a.status)) throw fail(409, 'nothing asks for Hoprig back', 'no-ask');
  if (!backEntryOf(a.tokenId, now())) throw fail(410, `${a.from} can no longer ask for Hoprig back`, 'over');
  if (typed !== a.from) throw fail(400, `type ${a.from} to move Hoprig back there`, 'type-name');
  if (movedMode()) throw fail(409, 'this computer is not your hub', 'moved');
  const { peerKeys } = await import('../workspace/transferkeys.mjs');
  const { thisComputer } = await import('../workspace/computer.mjs');
  const { lookNow } = await import('./look.mjs');
  const { sealMove } = await import('./send.mjs');
  await pullBrain();
  const peer = peerKeys({ label: a.from, dir }); // A's key from the AI brain, pinned: never one that came over the link
  if (peer.id !== a.fromId) throw fail(409, `the id of ${a.from} is not the one in your AI brain`, 'key-unknown');
  const l = await lookNow({ dir, projects, options, gw, run });
  if (l.view.tooBig) throw fail(413, l.view.tooBigWords, 'too-big');
  const me = thisComputer();
  const epoch = (Number(loadConfig().hubEpoch) || 0) + 1;
  fs.rmSync(outBack(), { recursive: true, force: true });
  fs.mkdirSync(outBack(), { recursive: true, mode: 0o700 });
  fs.chmodSync(outBack(), 0o700);
  const r = await sealMove({ dir, projects, options, gw, run, l, epoch, me: { label: me.label, id: me.id }, to: { label: a.from, id: peer.id, x25519: peer.x25519 }, nonce: a.nonce, now, partBytes: BACK_PART, deliver: async (p) => {
    fs.writeFileSync(path.join(outBack(), `${p.i}.sealed`), p.sealed, { mode: 0o600 });
  } });
  writeAsk({ ...a, status: 'ready', n: r.n, readyAt: now(), epoch, signIn: options.signIn === true });
  logLeg({ leg: 'move-back-sealed', to: a.from, parts: r.n, bytes: r.size });
  return { ok: true, n: r.n, words: `${a.from} takes Hoprig now. This computer stops being your hub when it does.` };
}

/**
 * back/step from A. `deps`: { enter(o), restore(o), handOver(plan), now }. confirming { nonce, followPlan }: N hands over
 * (once; a repeat answers handed). hub { epoch }: N tells its computers and the back right goes. abort: N puts its state back
 * when it moved for this ask, else the ask goes. → { ok, ... }
 */
export async function step(entry, b, deps) {
  const a = readAsk();
  const mine = a && a.tokenId === entry.id ? a : null;
  const m = movedMode();
  if (b.step === 'confirming') {
    if (!mine || b.nonce !== mine.nonce) throw fail(409, 'nothing is ready to move back', 'not-ready');
    if (mine.status === 'moved' && m && m.label === mine.from) return { ok: true, handed: true };
    if (mine.status !== 'ready') throw fail(409, 'nothing is ready to move back', 'not-ready');
    await deps.enter({ to: { label: mine.from, id: mine.fromId }, epoch: mine.epoch, signIn: mine.signIn === true, back: true });
    writeAsk({ ...mine, status: 'moved', ...(b.followPlan && typeof b.followPlan === 'object' ? { followPlan: b.followPlan } : {}) });
    return { ok: true, handed: true };
  }
  if (b.step === 'hub') {
    if (!mine || mine.status !== 'moved' || !m || m.label !== mine.from || Number(b.epoch) !== Number(m.epoch)) throw fail(409, 'this computer did not hand Hoprig over to that hub', 'not-moved');
    if (mine.followPlan) await deps.handOver(mine.followPlan).catch(() => {});
    sweepBackRights({ id: mine.tokenId, now: deps.now() });
    clearAsk();
    recordHubActivity(`Hoprig moved back to ${mine.from}: it is your hub again`);
    return { ok: true };
  }
  if (b.step === 'abort') {
    if (mine && mine.status === 'moved' && m && m.label === mine.from) {
      await deps.restore({ typed: mine.from });
      clearAsk();
      return { ok: true, restored: true };
    }
    if (mine) clearAsk();
    return { ok: true };
  }
  throw fail(400, 'say which step: confirming, hub or abort', 'step');
}

/** The hourly sweep on N: a back right whose seven days are over goes, said in its Activity. */
export function sweep(now = Date.now()) {
  for (const label of sweepBackRights({ now })) recordHubActivity(`${label} can no longer ask for Hoprig back`);
  askView(now);
}

// ======================= A =======================

const undoFile = () => path.join(stateDir(), 'move-undo.json');
export const readUndo = () => readJson(undoFile());
export const writeUndo = (u) => writeJson(undoFile(), u);

/** What A's page says about the undo while it is moved. */
export function undoView(m, now = Date.now()) {
  const u = readUndo();
  const left = Math.max(0, Math.ceil((m.at + BACK_MS - now) / DAY));
  const busy = u && !['asked', 'refused'].includes(u.phase);
  const over = left === 0 && !busy;
  const words = over
    ? overWords(m)
    : !u ? (left === 1 ? 'Undo (1 day left): tomorrow the undo ends.' : null)
    : { asked: `${m.label} was asked to move Hoprig back. Press Move it back on ${m.label}.`, refused: `${m.label} said Not now. Press Undo to ask again.`, 'confirming-sent': `Hoprig is moving back here from ${m.label}.`, 'hub-due': `Hoprig is moving back here from ${m.label}.`, 'abort-due': `The move back was stopped: ${m.label} is put back as it was.` }[u.phase] || null;
  return { phase: u ? u.phase : null, daysLeft: left, ...(over ? { over: true } : {}), words };
}
export const overWords = (m) => `Hoprig moved to ${m.label} on ${dateWords(m.at)}. The 7 days to undo are over.`;

/** At start: a confirm that was running is not any more. Its swap was finished (the epoch is there) or it was cut. */
export function healUndo() {
  const u = readUndo();
  if (!u || u.phase !== 'confirming-sent') return;
  liveState(); // a swap cut in the middle is rolled back first
  const done = !movedMode() && Number(loadConfig().hubEpoch) >= Number(u.epoch);
  if (done) clearIncoming(); // the swap was finished: a stage left here could only show a card that times out
  writeUndo({ ...u, phase: done ? 'hub-due' : 'abort-due' });
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * One look of A. `deps`: { call(o) → { status, json } | null (over its link to N), dir, now, confirm({ handover }),
 * finished(u) (A is the hub again: what follows), handoverMs, pollMs }.
 */
export async function tick(deps) {
  const { call, dir, now } = deps;
  const u = readUndo();
  if (!u) return;
  const m = movedMode();
  if (['asked', 'refused'].includes(u.phase) && (!m || now() >= m.at + BACK_MS)) return writeUndo(null);
  if (u.phase === 'refused') return;
  if (u.phase === 'asked') {
    const r = await call({ method: 'GET', path: '/api/move/back/state' });
    if (!r || r.status !== 200 || !r.json) return;
    if (r.json.status === 'refused') return writeUndo({ ...u, phase: 'refused' });
    if (r.json.status !== 'ready') return;
    clearIncoming();
    let staged = null;
    try {
      for (let i = 0; i < r.json.n; i++) {
        const p = await call({ method: 'GET', path: `/api/move/back/part?i=${i}`, timeoutMs: 120_000 });
        if (!p || p.status !== 200 || !p.json || typeof p.json.sealed !== 'string') throw fail(502, 'a part did not come');
        // The same checks as a forward move's receiver: receiver, N's signature against its pinned key, age, A's number, index.
        const got = await receivePart({ sealed: Buffer.from(p.json.sealed, 'base64'), dir, now: now(), tokenId: null, cfg: { ...loadConfig(), movedTo: undefined } });
        if (got.staged) staged = got.staged;
      }
    } catch (e) {
      clearIncoming();
      logLeg({ leg: 'move-back-pull', from: u.label, result: 'refused', why: e.code || 'error' });
      return;
    }
    if (!staged) return clearIncoming();
    writeUndo({ ...u, phase: 'confirming-sent', epoch: Number(r.json.hubEpoch) + 1 });
    return confirmBack(deps);
  }
  if (u.phase === 'confirming-sent') {
    if (!m && Number(loadConfig().hubEpoch) >= Number(u.epoch)) return writeUndo({ ...u, phase: 'hub-due' });
    const s = liveState(now());
    if (s && s.status === 'staged') return confirmBack(deps);
    return writeUndo({ ...u, phase: 'abort-due' });
  }
  if (u.phase === 'hub-due') return hubStep(deps);
  if (u.phase === 'abort-due') {
    liveState(now()); // a cut swap is rolled back: this computer is moved, as before the press
    const r = await call({ method: 'POST', path: '/api/move/back/step', body: { step: 'abort' } });
    if (!r || r.status !== 200) return;
    clearIncoming();
    writeUndo(null);
    logLeg({ leg: 'move-back-aborted', from: u.label });
  }
}

/** A confirms by itself: the hand-over is step confirming, repeated until N says handed. */
async function confirmBack(deps) {
  const { call } = deps;
  const u = readUndo();
  let refused = false;
  try {
    await deps.confirm({
      handover: async () => {
        const end = Date.now() + (deps.handoverMs ?? 30_000);
        for (;;) {
          const s = readState();
          const r = await call({ method: 'POST', path: '/api/move/back/step', body: { step: 'confirming', nonce: u.nonce, ...(s && s.followPlan ? { followPlan: s.followPlan } : {}) } });
          if (r && r.status === 200 && r.json && r.json.handed) return;
          if (r && r.status === 409) {
            refused = true;
            throw new Error('refused');
          }
          if (Date.now() > end) throw new Error('no answer in time');
          await sleep(deps.pollMs ?? 400);
        }
      },
    });
  } catch (e) {
    // No answer: the step may have arrived, so A asks again at its next look (N answers handed). Anything else: N goes back.
    if (!refused && e.code === 'handover') return;
    writeUndo({ ...u, phase: 'abort-due' });
    return;
  }
  writeUndo({ ...u, phase: 'hub-due' });
  return hubStep(deps);
}

async function hubStep(deps) {
  const u = readUndo();
  const r = await deps.call({ method: 'POST', path: '/api/move/back/step', body: { step: 'hub', epoch: Number(u.epoch) } });
  // 403: the back right went with an earlier hub step whose answer was lost.
  if (!r || !(r.status === 200 || r.status === 401 || r.status === 403)) return;
  writeUndo(null);
  await deps.finished(u).catch(() => {});
  logLeg({ leg: 'move-back-done', from: u.label });
}
