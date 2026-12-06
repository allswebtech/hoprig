// Move Hoprig to another computer, as a server feature: { name: 'hubmove', routes } (docs/MOVE.md).
//
// On the OLD computer A (the owner's own page only: his cookie, never a token, Tia or a session):
//   POST /api/move/look      the dry run: groups, counts and sizes, what stays and why
//   POST /api/move/start     { to, typed, seen, options }: seal and send the bundle to the receiver; A is still the hub
//   POST /api/move/undo      { restore?, typed? }: ask the new hub to move Hoprig back (A pulls it, back.mjs), or put the
//                            sealed backup back (the new hub is lost)
//   GET  /api/move/state     what the page shows: moved or not, the backup's days, a move waiting, the follow count
// On the NEW computer N:
//   POST /api/move/expect    the present hub's token only: the one-time number and N's public keys (it can only stage)
//   POST /api/move/receive   the present hub's token only: one sealed part (the last one stages the whole)
//   GET  /api/move/peer      the present hub's token only: what N waits for (A polls it)
//   POST /api/move/handedover the present hub's token only: A says it handed over (moved mode is on)
//   POST /api/move/confirm   N's own cookie only: Make this my hub
//   POST /api/move/discard   N's own cookie only: Discard
//   POST /api/move/back      N's own cookie only: the old hub asked for Hoprig back: seal it for the old hub to pull
//   POST /api/move/back/refuse N's own cookie only: Not now
//   POST /api/move/back/ask, GET /api/move/back/state, GET /api/move/back/part, POST /api/move/back/step
//                            the old hub's back right only (seven days): the ask, what it reads, the parts, its steps
// Every route of the cookie kind is closed to Tia, a token and a linked computer; the token kind to everything else.
import path from 'node:path';
import { loadConfig } from '../config.mjs';
import { tokenIdOf } from '../machines/index.mjs';
import { thisComputer } from '../workspace/computer.mjs';
import { recordHubActivity } from '../machines/tokenaudit.mjs';
import { confirm } from './confirm.mjs';
import { sweepKept } from './kept.mjs';
import { lookNow } from './look.mjs';
import { movedMode, movedWords } from './mode.mjs';
import { backupState, dropFollowing, enterMoved, healMark, healRemoval, restoreBackup } from './moved.mjs';
import { readOutgoing, startMove, writeOutgoing } from './send.mjs';
import * as Back from './back.mjs';
import { issueNonce } from '../workspace/credmove.mjs';
import { discard, expect, liveState, readState, receivePart, waiting, withdraw, writeState } from './stage.mjs';
import fs from 'node:fs';

const fail = (status, message, code) => Object.assign(new Error(message), { status, ...(code ? { code, details: { code } } : {}) });
const RECEIVE_MAX = 8 * 1024 * 1024;
export const HANDOVER_MS = 30_000;

function rawBody(req, max) {
  return new Promise((resolve, reject) => {
    if (Number((req.headers || {})['content-length'] || 0) > max) return reject(fail(413, 'too large'));
    const chunks = [];
    let size = 0;
    req.on('data', (c) => {
      size += c.length;
      if (size > max) {
        reject(fail(413, 'too large'));
        req.destroy();
      } else chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * The chats on this hub whose project folder is not here (a move carries no project files): read each time, never kept.
 * Only on a computer that took a move (its hub epoch). -> { count, words } or null when there is none.
 */
let chatsSeen = null; // chats.json as last parsed, by its mtime and size (the page polls the state)
async function foldersWaiting() {
  if (!(Number(loadConfig().hubEpoch) > 0)) return null;
  let list = [];
  try {
    const f = path.join((await import('../paths.mjs')).stateDir(), 'chats.json');
    const st = fs.statSync(f);
    if (!chatsSeen || chatsSeen.f !== f || chatsSeen.m !== st.mtimeMs || chatsSeen.n !== st.size) chatsSeen = { f, m: st.mtimeMs, n: st.size, list: JSON.parse(fs.readFileSync(f, 'utf8')) };
    list = chatsSeen.list;
  } catch {
    return null;
  }
  const n = (Array.isArray(list) ? list : []).filter((r) => r && typeof r.cwd === 'string' && path.isAbsolute(r.cwd) && !fs.existsSync(r.cwd)).length;
  if (!n) return null;
  return { count: n, words: n === 1 ? '1 chat waits for its project folder: get it in Workspace.' : `${n} chats wait for their project folders: get them in Workspace.` };
}

/**
 * The feature. `sctx`: the server's context { readJson, caller, config? }. `opts` (tests hand in stand-ins):
 * { places() → { dir, projects }, gw, call(machine, o), machines() → list, hubToken(req) → token id | null, revoke(id), now,
 *   run, pullBrain, handoverMs, poll: false (no timer) }
 */
export function hubMoveFeature(sctx, opts = {}) {
  const now = opts.now || Date.now;
  const places = opts.places || (() => ({ dir: undefined, projects: undefined }));
  const gwOf = async () => opts.gw || (await import('./gw.mjs')).realGateway();
  const machines = opts.machines || (async () => (await import('../machines/store.mjs')).loadMachines());
  let machinesNow = [];
  const list = async () => (machinesNow = await machines());
  const callDefault = async (m, o) => {
    const hub = opts.hub && opts.hub();
    if (!hub) throw fail(503, 'the link to other computers is not ready');
    const { callJson } = await import('../machines/relay.mjs');
    return callJson(await hub.endpoint(m), { machine: m.label || m.name, method: o.method || 'GET', path: o.path, body: o.body, token: m.token, timeoutMs: o.timeoutMs || 15_000 });
  };
  const call = opts.call || callDefault;

  // ---- who is asking ----
  /** The owner's own page on this computer: the cookie, nothing else (no token, not Tia, not a linked computer's relay). */
  const cookieOnly = (req, what) => {
    const auth = String((req.headers && req.headers.authorization) || '');
    if (auth || sctx.caller(req) !== 'page') throw fail(403, `${what} is the owner's own step, on this computer's own page: never Tia, a token or another computer`, 'owner-only');
  };
  /** The present hub's token: a token this computer made for a hub of its owner's (a pairing code or SSH) or that it joined. */
  const hubTokenOf = opts.hubToken || ((req) => {
    if (sctx.caller(req) !== 'computer') return null;
    return tokenIdOf(req);
  });
  const hubOnly = async (req, what) => {
    const id = hubTokenOf(req);
    const ok = id && (opts.hubIds ? await opts.hubIds() : (await hubIds())).has(id);
    if (!ok) throw fail(403, `${what} is taken only from the hub of your computers, with its own token`, 'hub-only');
    return id;
  };
  /** The old hub's back right on this computer (tokens.mjs backRight), while its seven days last: the four back routes only. */
  const backOnly = (req) => {
    const e = Back.backEntryOf(hubTokenOf(req), now());
    if (!e) throw fail(403, 'this is taken only from the old hub of a move, for seven days', 'back-only');
    return e;
  };
  const hubIds = async () => {
    const out = new Set();
    try {
      for (const t of (await import('../machines/tokens.mjs')).storedTokens()) if (t.hub === true) out.add(t.id);
    } catch { /* none */ }
    try {
      for (const h of (await import('../machines/join.mjs')).loadJoined()) out.add(h.tokenId);
    } catch { /* none */ }
    return out;
  };

  const publish = async () => {
    const C = await import('../workspace/computer.mjs');
    try {
      await C.writeOwnFile(places());
    } catch {
      /* the brain is busy or not here: the upkeep writes it */
    }
  };

  const pullBrain = opts.pullBrain || (async () => {
    try {
      const { capture } = await import('../setup/system.mjs');
      const { dir } = places();
      if (dir) await (opts.run || capture)(['git', '-C', path.join(dir, 'ai_brain'), 'pull', '--ff-only', '-q'], { timeout: 20_000 });
    } catch {
      /* a brain without a server: what is here is read */
    }
  });

  // The public link is bound to this computer's tunnel: it stops with the hand-over (best effort: it may not be set up).
  const stopPublicLink = async () => {
    try {
      const a = (await import('../addons/index.mjs')).findAddon('public-link');
      if (a && a.stop) await a.stop();
    } catch {
      /* not set up */
    }
  };

  // The new computer is the hub now (its confirm is done): only now the computers linked here are told to follow it, and this
  // computer follows it too. A hand-over that was cut or undone never queues a notice.
  async function finished(o, ms) {
    try {
      if (o.follow && opts.followWire === true) {
        await (opts.handOverTo || (await import('./followwire.mjs')).handOverTo)({ plan: o.follow, machines: ms, dir: places().dir, now: now() });
        if (opts.follow) opts.follow().start();
      }
    } catch { /* the outbox is written again at the next look: the page says which computer has not followed */ }
    writeOutgoing(null);
  }

  // ---- A: the poll that hands over when the receiver confirms ----
  let busyTick = false;
  async function tick() {
    if (busyTick) return;
    busyTick = true;
    try {
      await forwardTick();
      await backTick();
    } finally {
      busyTick = false;
    }
  }
  async function forwardTick() {
    {
      const o = readOutgoing();
      if (!o) return;
      if (o.handover !== 'pending') healMark(); // cut inside enterMoved, before the backup: nothing was removed, this is the hub
      const ms = await list();
      const m = ms.find((x) => x.name === o.machine);
      if (!m) return writeOutgoing(null);
      // This computer took its move back: the receiver is told until it says it heard (also after a restart).
      if (o.withdraw === true) {
        const r = await call(m, { method: 'POST', path: '/api/move/withdraw', body: {}, timeoutMs: 8000 }).catch(() => null);
        if (r && (r.status === 200 || r.status === 403 || r.status === 409)) writeOutgoing(null);
        return;
      }
      // A token the receiver revoked is not an answer with a status: the relay throws computer-not-allowed. Here that is the
      // same as its 401: the receiver's confirm revoked this computer's token, so the move is done. The confirm may also have
      // made the token a back right, which the gate answers here with 403 token-forbidden (the relay: bad-answer, 403).
      const r = await call(m, { method: 'GET', path: '/api/move/peer', timeoutMs: 8000 }).catch((e) => (e && e.code === 'computer-not-allowed' ? { status: 401, json: null } : e && e.code === 'bad-answer' && e.status === 403 ? { status: 403, json: null } : null));
      const me = thisComputer();
      // Moved mode here has its backup (a mark without one was cleared above): a cut before the pending record counts as pending.
      if (movedMode()) {
        const since = o.handoverAt ?? o.at;
        // 'handed': the receiver is swapping now. That is not yet the hub: its swap may still fail, so nothing is queued; the
        // record stays and the next looks decide (done below, or the receiver went back to waiting).
        if (r && r.status === 200 && r.json && r.json.status === 'handed') return;
        // The receiver finished its confirm (its state is gone, and it says it is the hub of this move's epoch), or it no
        // longer takes this computer's token (its confirm revoked it): the move is done. It must NEVER be taken for "the
        // receiver went back to waiting" below: that would make this computer a second hub.
        if (r && r.status === 200 && r.json && r.json.status === 'none' && Number(r.json.hubEpoch) >= Number(movedMode().epoch)) return finished(o, ms);
        if (r && (r.status === 401 || r.status === 403) && now() - since > 5_000) return finished(o, ms);
        // The receiver went back to waiting (its confirm failed or timed out): this computer is the hub again.
        if (r && r.status === 200 && r.json && ['staged', 'none'].includes(r.json.status) && now() - since > 45_000) {
          // The record says first that the move is taken back, so a stop in between still tells the receiver afterwards.
          writeOutgoing({ ...o, withdraw: true });
          await restoreBackup({ typed: movedMode().label, dir: places().dir, gw: await gwOf(), now: now() }).catch(() => {});
          const w = await call(m, { method: 'POST', path: '/api/move/withdraw', body: {}, timeoutMs: 8000 }).catch(() => null);
          if (w && w.status === 200) writeOutgoing(null);
          return;
        }
        await call(m, { method: 'POST', path: '/api/move/handedover', body: {}, timeoutMs: 8000 }).catch(() => null);
        return;
      }
      if (now() - o.at > 2 * 3600_000) return writeOutgoing(null);
      if (!r || r.status !== 200 || !r.json) return;
      if (r.json.status === 'none') return writeOutgoing(null); // it was discarded there
      if (r.json.status === 'confirming' && r.json.from === me.label) {
        const gw = await gwOf();
        await enterMoved({ to: { label: o.to, id: o.toId }, epoch: o.epoch, signIn: o.signIn, gw, dir: places().dir, projects: places().projects, now: now(), run: opts.run, stopPublic: opts.stopPublic || stopPublicLink });
        // The computers linked here follow the new hub only when it is the hub (see finished): the plan waits in the record.
        writeOutgoing({ ...o, handover: 'pending', handoverAt: now(), ...(r.json.follow && opts.followWire === true ? { follow: r.json.follow } : {}) });
        await call(m, { method: 'POST', path: '/api/move/handedover', body: {}, timeoutMs: 8000 }).catch(() => null);
      }
    }
  }

  // ---- A: the move back, pulled over A's own link to N (back.mjs) ----
  const linkOf = (label) => machinesNow.find((x) => x.name === label || x.label === label || (x.info && x.info.workspace === label)) || null;
  async function backTick() {
    const u = Back.readUndo();
    if (!u) return;
    await list();
    const m = machinesNow.find((x) => x.name === u.machine) || linkOf(u.label);
    if (!m) return;
    const callN = (o) => call(m, { timeoutMs: 15_000, ...o }).catch((e) => (e && e.code === 'computer-not-allowed' ? { status: 403, json: null } : null));
    const fw = opts.followWire === true ? opts.followDeps || (await import('./followwire.mjs')) : null;
    const target = m.via === 'ssh' && typeof m.target === 'string' ? m.target : null;
    await Back.tick({
      call: callN, dir: places().dir, now, handoverMs: opts.handoverMs ?? HANDOVER_MS, pollMs: opts.handoverPollMs,
      confirm: ({ handover }) => confirmHere({ handover, follow: fw ? { ...fw, prepare: (o) => fw.prepare({ ...o, fromTarget: target }) } : null }),
      // A is the hub again: its old outbox stops, what it made to follow N goes, and every computer that still holds its
      // token is told to cancel what waits there for another hub; one that does not answer is told again by the follow keeper.
      finished: async (x) => {
        await dropFollowing({ label: x.label });
        const left = [];
        for (const c of await list()) {
          if (c === m || c.name === m.name) continue;
          const r = await call(c, { method: 'POST', path: '/api/follow/cancel', body: {}, timeoutMs: 8000 }).catch((e) => (e && (e.code === 'computer-not-allowed' || e.status === 403) ? { status: 403 } : null));
          if (!r || ![200, 401, 403].includes(r.status)) left.push(c.name);
        }
        if (left.length) {
          (await import('../machines/follow.mjs')).queueCancels(left);
          if (opts.follow) opts.follow().start();
        }
      },
    });
  }
  let timer = null;

  // ---- N: the confirm ----
  async function confirmHere(over = null) {
    const dir = places().dir;
    const gw = await gwOf();
    const wait = opts.handoverMs ?? HANDOVER_MS;
    return confirm({
      gw, dir, now: now(),
      handover: (over && over.handover) || opts.handover || (async () => {
        const end = Date.now() + wait;
        for (;;) {
          const s = readState();
          if (s && s.handed === true) return;
          if (s && s.withdrawn === true) throw new Error('withdrawn');
          if (Date.now() > end) throw new Error('no answer in time');
          await sleep(opts.handoverPollMs ?? 400);
        }
      }),
      follow: over ? over.follow : opts.followWire !== true ? null : opts.followDeps || (await import('./followwire.mjs')),
      revoke: opts.revoke || ((id) => import('../machines/tokens.mjs').then((t) => t.revokeToken(id, { log: false }))),
      onHub: async ({ from }) => {
        try {
          recordHubActivity(`This computer is your hub now: Hoprig moved here from ${from}`);
        } catch { /* the log is a convenience */ }
        // The computers that cannot dial this one are finished over SSH by the keeper: it runs from now on.
        try {
          if (opts.follow) opts.follow().start();
        } catch { /* it starts at the next start of the dashboard */ }
        // The chats that came without their project folder: said once in Activity (the card says it while it is so).
        try {
          const w = await foldersWaiting();
          if (w) recordHubActivity(w.words);
        } catch { /* the card says it */ }
        // An old hub that was undone: its sealed backup is not needed any more.
        const { backupDir } = await import('./moved.mjs');
        fs.rmSync(backupDir(), { recursive: true, force: true });
      },
    });
  }

  const routes = [
    ['POST', /^\/api\/move\/look$/, async (req) => {
      cookieOnly(req, 'Looking at a move of Hoprig');
      const b = await sctx.readJson(req);
      const o = b && typeof b.options === 'object' && b.options && !Array.isArray(b.options) ? b.options : {};
      for (const k of Object.keys(o)) if (!['signIn', 'gatewayLogs', 'conversations', 'credentials'].includes(k) || typeof o[k] !== 'boolean') throw fail(400, 'options are signIn, gatewayLogs, conversations and credentials, each true or false');
      const links = await list();
      const r = await lookNow({ ...places(), options: o, gw: await gwOf(), run: opts.run, linkState: (n) => (links.find((m) => m.name === n) && opts.online ? opts.online(n) : null) });
      return r.view;
    }],
    ['POST', /^\/api\/move\/start$/, async (req) => {
      cookieOnly(req, 'Moving Hoprig to another computer');
      const b = await sctx.readJson(req);
      if (!b || typeof b.to !== 'string' || typeof b.typed !== 'string') throw fail(400, 'say which computer, and type its name to move Hoprig there', 'type-name');
      const o = b.options && typeof b.options === 'object' && !Array.isArray(b.options) ? b.options : {};
      if (movedMode()) throw fail(409, movedWords(movedMode()), 'moved');
      (await import('../machines/follow.mjs')).assertNoneToFollow();
      await list();
      await publish(); // this computer's public keys go into its file of the brain (saved to the git server by the brain's own save)
      const r = await startMove({ to: b.to, typed: b.typed, seen: typeof b.seen === 'string' ? b.seen : undefined, options: o, deps: { ...places(), gw: await gwOf(), call, machines: () => machinesNow, pullBrain, now, run: opts.run } });
      if (opts.poll !== false) startTimer();
      return r;
    }],
    ['POST', /^\/api\/move\/undo$/, async (req) => {
      cookieOnly(req, 'Undoing a move of Hoprig');
      const b = await sctx.readJson(req);
      const m = movedMode();
      if (!m) throw fail(409, 'this computer is the hub: there is nothing to undo', 'not-moved');
      if (m.back) throw fail(409, `Hoprig moved back to ${m.label}: there is nothing to undo here. To make this computer your hub again, move Hoprig here from ${m.label}`, 'moved-back');
      const u = Back.readUndo();
      const busy = u && !['asked', 'refused'].includes(u.phase);
      if (b && b.restore === true) {
        if (busy) throw fail(409, `Hoprig is moving back here from ${m.label} right now`, 'busy');
        const r = await restoreBackup({ typed: b.typed, dir: places().dir, gw: await gwOf(), now: now() });
        Back.writeUndo(null);
        return r;
      }
      if (busy) throw fail(409, `Hoprig is moving back here from ${m.label} right now`, 'busy');
      if (now() >= m.at + Back.BACK_MS) throw fail(410, Back.overWords(m), 'over');
      await list();
      const x = linkOf(m.label);
      if (!x) throw fail(409, `${m.label} is not linked here any more: press ${m.label} is lost: restore here`, 'no-computer');
      // A's own one-time number for the parts N will seal (they come from N), valid while the undo is.
      const { nonce } = issueNonce({ from: m.label, now: now(), kind: 'move', ms: m.at + Back.BACK_MS - now() });
      const r = await call(x, { method: 'POST', path: '/api/move/back/ask', body: { nonce }, timeoutMs: 8000 }).catch((e) => ({ status: 502, json: { error: e.message } }));
      if (r.status !== 200) throw fail(r.status === 409 ? 409 : 502, `${m.label} did not take the ask${r.json && r.json.error ? `: ${String(r.json.error).slice(0, 160)}` : ''}`, 'ask');
      Back.writeUndo({ v: 1, phase: 'asked', label: m.label, id: m.id, machine: x.name, nonce, at: now() });
      if (opts.poll !== false) startTimer();
      return { ok: true, asked: true, words: Back.undoView(m, now()).words };
    }],
    ['GET', /^\/api\/move\/state$/, async (req) => {
      cookieOnly(req, 'Seeing the move of Hoprig');
      const m = movedMode();
      const o = readOutgoing();
      // What the follow duty still waits for (expected here and the outbox), never the list the confirm wrote once.
      const follow = (await import('../machines/follow.mjs')).notFollowed();
      const backAsk = m ? null : Back.askView(now());
      const waitingFolders = m ? null : await foldersWaiting();
      return {
        hub: !m, label: thisComputer().label,
        ...(m && m.back ? { moved: { label: m.label, at: m.at, back: true, words: `Hoprig moved back to ${m.label}. This computer is no longer your hub and uses no provider. To make it your hub again, move Hoprig here from ${m.label}.` } } : {}),
        ...(m && !m.back ? { moved: { label: m.label, at: m.at, words: `Hoprig moved to ${m.label}. This computer is no longer your hub and uses no provider.` }, undo: Back.undoView(m, now()) } : {}),
        ...(backAsk ? { backAsk } : {}),
        ...(waitingFolders ? { foldersWaiting: waitingFolders } : {}),
        ...(!(m && m.back) && backupState(now()) ? { backup: backupState(now()) } : {}),
        ...(o ? { outgoing: { to: o.to, at: o.at, handover: o.handover || null } } : {}),
        incoming: waiting(now()),
        follow,
      };
    }],
    ['POST', /^\/api\/move\/expect$/, async (req) => {
      await hubOnly(req, 'Taking a move of Hoprig');
      const b = await sctx.readJson(req);
      const cfg = loadConfig();
      await pullBrain(); // the old computer's keys are in the brain it saved: get them
      return expect({ from: b && typeof b.from === 'string' ? b.from : null, now: now(), publish, cfg });
    }],
    ['POST', /^\/api\/move\/receive$/, async (req) => {
      const tokenId = await hubOnly(req, 'Taking a move of Hoprig');
      const raw = await rawBody(req, RECEIVE_MAX);
      let b;
      try {
        b = JSON.parse(raw.toString('utf8'));
      } catch {
        throw fail(400, 'send JSON');
      }
      if (!b || typeof b.sealed !== 'string') throw fail(400, 'send one sealed part');
      const sealed = Buffer.from(b.sealed, 'base64');
      return receivePart({ sealed, dir: places().dir, now: now(), tokenId, cfg: loadConfig() });
    }],
    ['GET', /^\/api\/move\/peer$/, async (req) => {
      await hubOnly(req, 'Asking what a move of Hoprig waits for');
      const s = liveState(now());
      return { status: s ? (s.handed ? 'handed' : s.status) : 'none', from: s ? s.from : null, ...(s && s.status === 'confirming' && s.followPlan ? { follow: s.followPlan } : {}), label: thisComputer().label, hubEpoch: Number(loadConfig().hubEpoch) || 0 };
    }],
    ['POST', /^\/api\/move\/handedover$/, async (req) => {
      const id = await hubOnly(req, 'Saying that Hoprig was handed over');
      await sctx.readJson(req);
      const s = readState();
      if (!s || s.status !== 'confirming') throw fail(409, 'this computer is not waiting for a hand-over', 'none');
      if (s.tokenId && s.tokenId !== id) throw fail(403, 'the hand-over does not come from the computer that sent the move', 'hub-only');
      writeState({ ...s, handed: true });
      return { ok: true };
    }],
    ['POST', /^\/api\/move\/withdraw$/, async (req) => {
      const id = await hubOnly(req, 'Taking a move of Hoprig back');
      await sctx.readJson(req);
      return withdraw(id);
    }],
    ['POST', /^\/api\/move\/confirm$/, async (req) => {
      cookieOnly(req, 'Making this computer your hub');
      await sctx.readJson(req);
      return confirmHere();
    }],
    ['POST', /^\/api\/move\/discard$/, async (req) => {
      cookieOnly(req, 'Discarding a move of Hoprig');
      await sctx.readJson(req);
      return discard();
    }],
    ['POST', /^\/api\/move\/back$/, async (req) => {
      cookieOnly(req, 'Moving Hoprig back');
      const b = await sctx.readJson(req);
      if (!b || typeof b.typed !== 'string') throw fail(400, 'type the name of the computer that asks', 'type-name');
      const o = b.options && typeof b.options === 'object' && !Array.isArray(b.options) ? b.options : {};
      for (const k of Object.keys(o)) if (!['signIn', 'gatewayLogs', 'conversations', 'credentials'].includes(k) || typeof o[k] !== 'boolean') throw fail(400, 'options are signIn, gatewayLogs, conversations and credentials, each true or false');
      return Back.seal(b.typed, { ...places(), options: o, gw: await gwOf(), run: opts.run, now, pullBrain });
    }],
    ['POST', /^\/api\/move\/back\/refuse$/, async (req) => {
      cookieOnly(req, 'Saying Not now to a move of Hoprig back');
      await sctx.readJson(req);
      return Back.refuse();
    }],
    ['POST', /^\/api\/move\/back\/ask$/, async (req) => {
      const e = backOnly(req);
      const b = await sctx.readJson(req);
      return Back.ask(e, b && b.nonce, now());
    }],
    ['GET', /^\/api\/move\/back\/state$/, async (req) => Back.view(backOnly(req), now())],
    ['GET', /^\/api\/move\/back\/part$/, async (req, _m, q) => Back.part(backOnly(req), q && q.get('i'))],
    ['POST', /^\/api\/move\/back\/step$/, async (req) => {
      const e = backOnly(req);
      const b = (await sctx.readJson(req)) || {};
      const gw = await gwOf();
      return Back.step(e, b, {
        now,
        enter: (o) => enterMoved({ ...o, gw, dir: places().dir, projects: places().projects, now: now(), run: opts.run, stopPublic: opts.stopPublic || stopPublicLink }),
        restore: (o) => restoreBackup({ ...o, dir: places().dir, gw, now: now() }),
        // N tells its computers to follow the old hub, with the old hub's grants, and follows it itself.
        handOver: async (plan) => {
          if (opts.followWire !== true) return;
          await (opts.handOverTo || (await import('./followwire.mjs')).handOverTo)({ plan, machines: await list(), dir: places().dir, now: now() });
          if (opts.follow) opts.follow().start();
        },
      });
    }],
  ];

  function startTimer() {
    if (timer) return;
    timer = setInterval(() => tick().catch(() => {}), opts.pollMs || 2000);
    timer.unref?.();
  }

  return {
    name: 'hubmove',
    routes,
    core: { tick, confirmHere },
    start: () => {
      const cut = readOutgoing();
      if (cut && cut.handover !== 'pending') healMark(); // stopped inside enterMoved: nothing was removed, this is the hub
      healRemoval(); // stopped inside enterMoved after the backup: the removal is finished
      Back.healUndo(); // a move back cut before or in its swap is taken back, one cut after its epoch is finished
      if ((readOutgoing() || Back.readUndo()) && opts.poll !== false) startTimer();
      // A backup that is seven days old is deleted at start and then every hour; so is a back right (an Activity line says so).
      const sweep = () => {
        try {
          Back.sweep(now());
        } catch { /* the next hour */ }
        try {
          const s = readState();
          sweepKept({ now: now(), busy: s && s.kept });
        } catch { /* the next hour */ }
        return import('./moved.mjs').then((x) => x.sweepBackup(now())).catch(() => {});
      };
      sweep();
      if (opts.poll !== false) {
        const t = setInterval(sweep, 3600_000);
        t.unref?.();
      }
    },
    close: () => {
      if (timer) clearInterval(timer);
      timer = null;
    },
  };
}
