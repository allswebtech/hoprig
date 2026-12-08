// A preview that runs on another computer, opened from the main computer's page (docs/PREVIEW.md "A preview on another
// computer"). The page for another computer is the main computer's own page; its preview routes are relayed there
// (machines/index.mjs). That computer's answer names ITS proxy and ITS loopback, which the owner's browser cannot reach.
// So the main computer shows the preview through its OWN private proxy, exactly as one of its own previews: the address
// follows how its page was opened (address.mjs: this computer, his own domain, a temporary address), Open is its own
// one-time ticket link, and the proxy reaches the program through an SSH forward on this computer's 127.0.0.1 to that
// computer's 127.0.0.1:<the program's port> (forward.mjs, the same forward "Open its page" of a gateway uses). The program
// still sees its own port in Host and Origin (rewrite.mjs appPortOf). Nothing else of that computer is reached.
//
//   view({ computer, ssh, host, st, forward, unforward })   the relayed state `st`, with this computer's address in it
//   rows({ computer, ssh, host, list, forward, unforward })  the relayed All previews list, each row as view() makes it
//   act({ computer, host, st, action, forward })            one press of a missing address (address.mjs act), here
//   dropped(sid)                                            its forward closed by itself (idle): its addresses end
//   close()                                                 every address of another computer's preview ends
//
// `forward(sid, port)` → the forward's port here; `unforward(sid)` closes it. `ssh`: that computer is reached by SSH (a
// forward needs it). Not by SSH: no address and no Open, so the sheet says its one plain line (words.mjs).
import { makeAddresses } from './address.mjs';

const ID = /^[0-9a-f]{12}$/;
const portOk = (p) => Number.isInteger(p) && p > 0 && p < 65536;
const NO_LINK = { address: null, open: null, need: null, note: null, making: false };
// No press: the line says why, and the state is read again by itself (a forward that failed is tried at the next read).
export const NOT_SSH = 'This computer is not linked by SSH, so its preview opens only on its own dashboard. You can still Check it.';
const awayOf = (words) => ({ ...NO_LINK, need: { kind: 'away', words, press: null } });
// The first read that sees a preview running starts its forward and its proxy entry: that same read waits for the entry
// (at most this long), so its answer carries Open at once instead of only the next read (which came seconds later).
export const ENTRY_WAIT_MS = 3000;
const within = (p, ms) => {
  let t;
  return Promise.race([p, new Promise((r) => { t = setTimeout(r, ms); t.unref?.(); })]).finally(() => clearTimeout(t));
};

export function hubOpen({ proxy, fixed, tunnels, make = makeAddresses } = {}) {
  const per = new Map(); // computer name → its addresses (the names on his domain are per project and computer)
  const appPorts = new Map(); // sid → the program's own port on that computer
  const live = new Map(); // sid → unforward
  const whose = new Map(); // sid → the computer's name
  // The proxy as address.mjs uses it: each entry gets the program's own port, and the forward as a fixed target.
  const wrapped = {
    open: (e) => proxy.open({ ...e, appPort: appPorts.get(e.of || e.id), target: '127.0.0.1' }),
    ready: () => proxy.ready(),
    get proxy() { return proxy.proxy; },
  };
  const adOf = (computer) => {
    if (!per.has(computer)) per.set(computer, make({ proxy: wrapped, fixed, tunnels, computer }));
    return per.get(computer);
  };
  // A preview that stopped has no id any more: its folder's `at` is the same id (runner.mjs idOf), so its address ends.
  const idOf = (st) => (st && typeof st === 'object' ? (typeof st.id === 'string' && ID.test(st.id) ? st.id : typeof st.at === 'string' && ID.test(st.at) ? st.at : null) : null);
  const sidOf = (computer, st) => `${computer}-${idOf(st)}`;
  const shown = (st) => !!idOf(st) && !st.public;

  async function end(computer, sid) {
    const ad = per.get(computer);
    if (ad) await ad.end(sid).catch(() => {});
    appPorts.delete(sid);
    whose.delete(sid);
    const un = live.get(sid);
    live.delete(sid);
    if (un) un();
  }

  /** The preview `st` as this computer shows it: { dir, project, s, host } for address.mjs, or null when it does not run. */
  async function whoOf({ computer, host, st, forward, unforward }) {
    const sid = sidOf(computer, st);
    if (st.state !== 'running' || !portOk(st.port)) {
      if (live.has(sid) || appPorts.has(sid)) await end(computer, sid);
      return null;
    }
    // Back on another port (a restart): the old forward and its addresses end here first, so their cleanup (the old
    // forward's close tells dropped()) can never take the new port away.
    if (appPorts.has(sid) && appPorts.get(sid) !== st.port) await end(computer, sid);
    const at = await forward(sid, st.port);
    if (!portOk(at)) throw new Error('the forward has no port');
    appPorts.set(sid, st.port);
    whose.set(sid, computer);
    if (unforward) live.set(sid, () => unforward(sid));
    return { dir: sid, project: typeof st.project === 'string' && st.project ? st.project : 'preview', s: { id: sid, state: 'running', port: at }, host };
  }

  async function view(o) {
    const { st } = o;
    if (!shown(st)) return st;
    if (!o.ssh) return st.state === 'running' ? { ...st, ...awayOf(NOT_SSH) } : st;
    let who;
    try {
      who = await whoOf(o);
    } catch (e) {
      return { ...st, ...awayOf(`The preview could not be reached over SSH: ${String((e && e.message) || e).slice(0, 160)}`) };
    }
    if (!who) return st;
    const ad = adOf(o.computer);
    ad.kick(who);
    let v = ad.view(who);
    if (v.making) {
      await within(ad.idle(), ENTRY_WAIT_MS);
      v = ad.view(who);
    }
    return { ...st, ...v, kinds: [] };
  }

  async function act(o) {
    if (!shown(o.st) || o.st.state !== 'running') return { ok: false, error: 'The preview is not running.' };
    const who = await whoOf(o);
    if (!who) return { ok: false, error: 'The preview is not running.' };
    return adOf(o.computer).act({ ...who, action: o.action });
  }

  /** The All previews list of that computer: each row as view() makes it. The list is read once, not polled, so a row
   *  whose entry is still being made is waited for (at most `waitMs`) and read again. */
  async function rows(o, waitMs = 5000) {
    const list = Array.isArray(o.list) ? o.list : [];
    const first = await Promise.all(list.map((st) => view({ ...o, st })));
    if (!first.some((r) => r && r.making)) return first;
    await Promise.race([Promise.all([...per.values()].map((ad) => ad.idle())), new Promise((r) => setTimeout(r, waitMs).unref?.())]);
    return Promise.all(list.map((st) => view({ ...o, st })));
  }

  return {
    view,
    rows,
    act,
    /** The forward of `sid` closed by itself (idle): its addresses end; the next read opens both again. */
    dropped(sid) {
      const c = whose.get(sid);
      if (c && live.has(sid)) {
        live.delete(sid);
        void end(c, sid);
      }
    },
    /** For the tests: resolves when nothing is being made. */
    idle: () => Promise.all([...per.values()].map((ad) => ad.idle())),
    async close() {
      const forwards = [...live.values()];
      live.clear();
      await Promise.all([...per.values()].map((ad) => ad.close()));
      for (const un of forwards) un();
      appPorts.clear();
      whose.clear();
    },
  };
}
