// Where an iPhone build, test or publish runs, picked per run in one order (round of 20 Dec 2026, research3 E1):
//   1. this computer is a Mac with Xcode            → here
//   2. a linked Mac (Computers, by SSH) answers     → there
//   3. a linked Mac does not answer, and its card addresses were kept when it was added → one wake packet, a wait of
//      up to a minute, then there (src/ios/wake.mjs)
//   4. GitHub's Mac, when its route is ready        → the cloud (src/ios/cloud.mjs, job.mjs)
//   5. the iPhone look, for a test only             → Preview's look (src/ios/look.mjs)
// The live Simulator (Preview's iPhone simulator) needs a Mac: it never goes to 4 or 5 by itself, its line says what
// GitHub's Mac gives instead. `pin` (--on): 'this', 'github' or a computer's name; a pinned route that cannot run is
// said, never swapped for another.
//
//   chooseRoute(facts, { need, pin }) → { id: 'here' | 'linked' | 'wake' | 'cloud' | 'look' | null, mac, line, why }
//     facts: { os, xcode (Xcode's version here, or null), macs: [{ name, label, reach (true | false | null: not
//              asked), wake: [addresses] }], cloud ('ready' or not), look ('ready' or not) }
//     need: 'build' | 'test' | 'publish' | 'live'
//   routeFacts({ os, xcodeHere, machines, reach }) → the Mac part of the facts (cloud and look come from the doctor)
//   resolveRoute(facts, o, io) → the route after the wake was tried: a Mac that woke is 'linked', one that did not is
//     passed over with its line
import { loadMachines } from '../machines/store.mjs';
import { localMac, sshMac } from './macexec.mjs';
import { sendWake, waitAwake } from './wake.mjs';
import { MINUTES } from './doctor.mjs';

export const NEEDS = Object.freeze(['build', 'test', 'publish', 'live']);
// Read at call time: doctor.mjs imports this file too.
const cloudTime = () => `about ${MINUTES[0]} to ${MINUTES[1]} minutes`;
const LIVE_NO_MAC = 'GitHub\'s Mac gives pictures and a short video of a test instead (hoprig ios test).';

/** The linked Macs of machines.json: added by SSH, and a Mac by what they said at pairing. */
export const linkedMacs = (machines = loadMachines()) => machines.filter((m) => m.via === 'ssh' && m.info && m.info.platform === 'darwin');

export function chooseRoute(f, { need = 'build', pin = null } = {}) {
  const macs = f.macs || [];
  const here = f.os === 'darwin' && f.xcode ? { id: 'here', mac: null, line: `This Mac, with Xcode ${f.xcode}.` } : null;
  const up = macs.find((m) => m.reach === true);
  const asleep = macs.find((m) => m.reach !== true && !m.tried && (m.wake || []).length);
  const linked = up ? { id: 'linked', mac: up.name, line: `${up.label} (linked) answers: it runs there.` } : null;
  const wake = asleep ? { id: 'wake', mac: asleep.name, line: `${asleep.label} does not answer: Hoprig sends one wake packet and waits up to a minute, then runs it there.` } : null;
  const cloudOk = f.cloud === 'ready' && need !== 'live';
  const cloud = cloudOk ? { id: 'cloud', mac: null, line: `${macs.length ? `${macs.map((m) => m.label).join(' and ')} cannot be reached` : 'No Mac of yours is here'}: GitHub's Mac runs it (${cloudTime()}).` } : null;
  const look = need === 'test' && f.look === 'ready' ? { id: 'look', mac: null, line: 'No Mac here or online: the iPhone look in Preview, not a real iPhone; native plugins are not covered.' } : null;
  const why = [];
  if (f.os === 'darwin' && !f.xcode) why.push('This Mac has no Xcode yet: Set up this computer, its iPhone kit.');
  for (const m of macs) if (m.reach !== true && !(m.wake || []).length) why.push(`${m.label} does not answer, and Hoprig kept no address to wake it (add it again by SSH while it is on).`);

  if (pin) {
    const pinned = pin === 'this' ? here : pin === 'github' ? cloud : [linked, wake].find((r) => r && r.mac === pin) || null;
    if (pinned) return { ...pinned, why };
    const known = pin === 'this' || pin === 'github' || macs.some((m) => m.name === pin);
    const line = !known ? `No linked Mac is named ${String(pin).slice(0, 40)}: hoprig machines lists them.`
      : pin === 'this' ? (f.os === 'darwin' ? 'This Mac has no Xcode yet: Set up this computer, its iPhone kit.' : 'This computer is not a Mac.')
        : pin === 'github' ? (need === 'live' ? `The live Simulator needs a Mac. ${LIVE_NO_MAC}` : 'GitHub\'s Mac is not ready for this app: hoprig ios doctor says what is missing.')
          : `${macs.find((m) => m.name === pin).label} does not answer${macs.find((m) => m.name === pin).tried ? ' and did not wake' : ', and Hoprig kept no address to wake it'}.`;
    return { id: null, mac: null, line, why };
  }
  const pick = here || linked || wake || cloud || look;
  if (pick) return { ...pick, why };
  const line = need === 'live' ? `The live Simulator needs a Mac: this computer is not one and no linked Mac answers. ${LIVE_NO_MAC}`
    : need === 'test' ? 'No Mac here or online, GitHub\'s Mac is not ready and the iPhone look is not offered: hoprig ios doctor says what is missing.'
      : 'No Mac here or online, and GitHub\'s Mac is not ready: hoprig ios doctor says what is missing.';
  return { id: null, mac: null, line, why };
}

/** The Mac part of the facts: Xcode here, the linked Macs and whether each answers now (asked side by side). */
export async function routeFacts({ os = process.platform, xcodeHere = async () => null, machines = loadMachines(), reach = async () => false } = {}) {
  const macs = linkedMacs(machines);
  const [xcode, ...answers] = await Promise.all([os === 'darwin' ? xcodeHere().catch(() => null) : null, ...macs.map((m) => reach(m).catch(() => false))]);
  return { os, xcode, macs: macs.map((m, i) => ({ name: m.name, label: m.label || m.name, reach: answers[i], wake: (m.info && m.info.wake) || [] })) };
}

/**
 * The route to run on: a 'wake' pick sends the packet and waits; the Mac that woke is 'linked', one that did not is
 * marked as not answering and the order goes on (its line comes first in `said`). io: { send (wake.mjs sendWake),
 * reach(name) → true when it answers, sleep, now, waitMs }
 */
export async function resolveRoute(facts, o = {}, io = {}) {
  const said = [];
  let f = facts;
  for (;;) {
    const r = chooseRoute(f, o);
    if (r.id !== 'wake') return { ...r, said };
    const m = f.macs.find((x) => x.name === r.mac);
    said.push(`${m.label} does not answer: one wake packet sent, waiting up to a minute.`);
    await (io.send || sendWake)(m.wake);
    const woke = await waitAwake(() => io.reach(m.name), { sleep: io.sleep, now: io.now, waitMs: io.waitMs });
    if (woke) return { id: 'linked', mac: m.name, line: `${m.label} woke up: it runs there.`, why: r.why, said };
    said.push(`${m.label} did not wake within a minute (it may be shut down, on battery, or on Wi-Fi without a sleep proxy).`);
    f = { ...f, macs: f.macs.map((x) => (x.name === m.name ? { ...x, tried: true } : x)) };
  }
}

/** The Macs as the real computer has them: this one (Xcode's version), the linked ones over SSH, the real wake. */
export function realMacs({ cacheMs = 0, now = Date.now } = {}) {
  const byName = (name) => linkedMacs().find((m) => m.name === name);
  let facts = null;
  let at = 0;
  return {
    // Asked once per command; the dashboard asks again after cacheMs (each linked Mac is one ssh of 5 s at most).
    facts: () => {
      if (facts && (!cacheMs || now() - at < cacheMs)) return facts;
      at = now();
      return (facts = routeFacts({
        xcodeHere: async () => {
          const r = await localMac().run(['xcodebuild', '-version'], { timeoutMs: 20_000 });
          return r.ok ? (/Xcode\s+(\d+(?:\.\d+)*)/.exec(r.out.toString('utf8')) || [])[1] || null : null;
        },
        reach: (m) => sshMac(m).reach(),
      }));
    },
    mac: (r) => (r.id === 'here' ? localMac() : sshMac(byName(r.mac))),
    reach: (name) => (byName(name) ? sshMac(byName(name)).reach() : false),
  };
}
