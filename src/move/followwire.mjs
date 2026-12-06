// The seam between the move and the follow (src/machines/follow.mjs): the computers that were linked to the old hub
// follow the new one by themselves. The pieces, in the order they run:
//   N, before it asks the old hub to hand over   prepare()   a grant for each computer that must follow (A too: it joins N as an
//                                                ordinary computer); the plan { to, epoch, grants } waits in N's move state
//   A, when N says confirming                    handOver()  the outbox of A (the notices), and A follows N by the same grant
//   N, after the swap                            become()    N is the hub of that epoch; A's token and A's hub entry go
//   N, when the confirm fails                    abort()     nothing is expected any more
// A name of a computer in the lists is the brain label (workspace) and id: a computer with none cannot follow.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { computersHere, thisComputer } from '../workspace/computer.mjs';
import { workspaceDir } from '../workspace/layout.mjs';
import { loadMachines } from '../machines/store.mjs';

/** The computers a bundle's link list names, with their brain label and id (from A's brain files): what N expects. */
export function followersIn(list, { dir = workspaceDir(), except = [] } = {}) {
  const files = computersHere(dir).files;
  const out = [];
  for (const m of Array.isArray(list) ? list : []) {
    const label = m && m.workspace;
    const f = label && files.find((x) => x.label === label);
    if (!f || !f.id || except.includes(label)) continue;
    out.push({ label, id: f.id, name: m.name, ...(m.via === 'ssh' && typeof m.target === 'string' ? { target: m.target } : {}), ...(m.own === false ? { own: false } : {}) });
  }
  return out;
}

/**
 * This computer's SSH public key (type and key, no comment), the first of the usual names: a linked computer that cannot dial
 * this one lets it in with it. null when there is none (then such a computer cannot follow by itself).
 */
export function ownSshKey(home = os.homedir()) {
  for (const name of ['id_ed25519.pub', 'id_ecdsa.pub', 'id_rsa.pub']) {
    try {
      const [type, key] = fs.readFileSync(path.join(home, '.ssh', name), 'utf8').trim().split(/\s+/);
      if (type && key) return `${type} ${key}`;
    } catch {
      /* not this one */
    }
  }
  return null;
}

/** On N, before the hand-over. → { plan } (public: it goes to A over the link A already has) */
export async function prepare({ from, epoch, computers, url = null, ssh = ownSshKey(), now = Date.now(), fromTarget = null }) {
  const F = await import('../machines/follow.mjs');
  const me = thisComputer();
  const base = url || (await import('../machines/cli.mjs')).linkBase().url;
  const list = followersIn(computers, { except: [me.label, from.label] });
  // The computer the move came from: an SSH target only when this computer reaches it by SSH (a move back: its own entry).
  list.push({ label: from.label, id: from.id, name: from.label, ...(typeof fromTarget === 'string' && fromTarget ? { target: fromTarget } : {}) });
  const { grants } = F.expectFollowers({ computers: list, epoch, ssh, from, now });
  return { to: { label: me.label, id: me.id, url: base }, epoch, grants };
}

/** On N, when the confirm failed or was cut: nothing is expected. */
export async function abort() {
  const F = await import('../machines/follow.mjs');
  F.expectFollowers({ computers: [], epoch: 0 });
  (await import('../machines/grants.mjs')).voidOpenGrants();
}

/** On N, after the swap: this is the hub of `epoch`; the old hub's token and its entry as our hub are gone (one write each). */
export async function become({ epoch, revokeIds = [], back = null }) {
  const F = await import('../machines/follow.mjs');
  const J = await import('../machines/join.mjs');
  F.becomeHub({ epoch, revokeIds, back });
  J.saveJoined(J.loadJoined().filter((h) => !revokeIds.includes(h.tokenId)));
}

/**
 * On A, once it is in moved mode: queue the notices for its linked computers, and follow N itself by a notice to itself
 * (it then joins N as an ordinary computer). `plan`: N's { to, epoch, grants }. → { queued, skipped }
 */
export async function handOverTo({ plan, machines = loadMachines(), dir = workspaceDir(), now = Date.now() }) {
  const F = await import('../machines/follow.mjs');
  const me = thisComputer();
  const files = computersHere(dir).files;
  const computers = [];
  for (const m of machines) {
    const label = m.info && m.info.workspace;
    const f = label && files.find((x) => x.label === label);
    if (f && f.id && label !== plan.to.label && label !== me.label) computers.push({ name: m.name, label, id: f.id });
  }
  const r = F.handOver({ to: plan.to, epoch: plan.epoch, computers, grants: plan.grants, now });
  // A is an ordinary computer of N now: the same notice, signed by A for itself, answered by the same claim.
  const g = plan.grants[me.label];
  if (typeof g === 'string') {
    try {
      const body = F.makeNotice({ to: plan.to, target: { label: me.label, id: me.id }, epoch: plan.epoch, grant: g, now });
      await F.applyNotice(body, { callerTokenId: null, now, self: true });
    } catch {
      /* N is not reachable from here yet: A stays a computer N has to wait for (its page says so) */
    }
  }
  return r;
}
