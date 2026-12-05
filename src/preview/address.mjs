// The address of a preview follows how the owner opened Hoprig (design B, section 2; docs/PREVIEW.md):
//
//   the page is on this computer itself (a loopback name)   "computer": the other loopback name, at the proxy's own port for
//                                                                       this preview (proxy.local), through the private proxy
//   the page is on his own domain (the Custom address)       "domain":   a name on that domain, through the private proxy
//   anything else (the temporary link, a network address)    "random":   a quick tunnel of its own, through the private proxy
//
// EVERY address goes THROUGH the private proxy (proxy.mjs), the local one too: Open is the dashboard's one-time ticket
// link (/preview/go/<id>), so the preview opens signed in and a stranger sees the private page; the dev server sees one
// Host and Origin for every page (a Flutter debug server runs the app only in pages of the origin its first page had), and
// a page opened while it starts gets the proxy's waiting page. The dev server's own port is given to nobody. This file decides
// the kind, says what is missing in one line and one press ("need"), and makes the address on that press; the parts it
// talks to are given (proxy feature, his domain's steps, the tunnel maker), so each is a stand-in in the tests.
//
//   view({ dir, project, s, host })          sync, from what is kept: { kind, address, open, need, note, making }
//   kick({ dir, project, s, host })          a preview that starts or runs gets its proxy entry for this page's kind from the
//                                            START (no press): the local one, or the name on his domain
//   checkAddress({ dir, project, s, host })  the Check's way in: the local proxy address and a ticket of its own → { address, enter }
//   act({ ..., action })                     setup-domain | random | install-tunnel: one press → { ok, error? }
//   end(id)                                  a preview ended: its address ends (a random tunnel goes; a domain name stays kept)
//   idle()                                   resolves when nothing is being made (for the tests)
//   close()                                  the dashboard stops: every random tunnel ends
//
// `fixed`: { hostname(), mode(), on(), hostFor(project, computer), name({ project, computer }), setup(), check(), restart() }
// `tunnels`: { available(), install(), start(port) → { ok, url, stop() } | { ok: false, error } }
import { otherLoopback } from '../machines/forward.mjs';
import { zoneOf } from '../addons/previewdomain.mjs';

export const MAX_RANDOM = 3;
const LOOPBACK = new Set(['localhost', '127.0.0.1', '[::1]', '::1']);
const hostOf = (h) => String(h || '').toLowerCase().replace(/^(\[[^\]]*\]|[^:]*)(:\d+)?$/, '$1');
export const RANDOM_NOTE = 'Changes each time. Streaming replies (SSE) do not work here.';

export function makeAddresses({ proxy, fixed, tunnels, computer = 'pc', later = (fn) => setTimeout(fn, 300).unref?.() } = {}) {
  const entries = new Map(); // preview id → { kind, origin, host, port, stop? }
  const busy = new Map(); // dir → the promise of what is being made
  const failed = new Map(); // dir → { kind, words }
  const note = (v) => ({ address: null, open: null, need: null, note: null, making: false, ...v });

  const kindOf = (host) => {
    const h = hostOf(host);
    if (LOOPBACK.has(h)) return 'computer';
    const mine = fixed.hostname();
    if (mine && h === hostOf(mine)) return 'domain';
    return 'random';
  };
  const openLink = (id) => `/preview/go/${id}`;
  // A preview opened from two places (his domain and a phone on the temporary link) has two addresses: the proxy's id of the
  // random one is the preview's id with "-r"; the link behind Open names that id.
  const keyOf = (id, kind) => (kind === 'random' ? `${id}-r` : kind === 'computer' ? `${id}-l` : id);
  const entryOf = (s, kind) => {
    const e = s && s.id ? entries.get(keyOf(s.id, kind)) : null;
    return e && e.port === s.port ? e : null;
  };

  function view({ dir, project, s, host }) {
    const kind = kindOf(host);
    const out = note({ kind });
    if (!s || s.state !== 'running' || !s.port) return out;
    const e = entryOf(s, kind);
    const fail = failed.get(dir);
    if (kind === 'computer') {
      if (e) return { ...out, address: `http://${otherLoopback(host)}:${e.listen}/`, open: openLink(keyOf(s.id, kind)) };
      if (fail) return { ...out, need: { kind: 'local-failed', words: fail.words, press: 'Try again' } };
      return { ...out, making: true }; // kick makes the entry
    }
    if (e) return { ...out, address: `${e.origin}/`, open: openLink(keyOf(s.id, kind)), note: kind === 'random' ? RANDOM_NOTE : null };
    if (busy.has(dir)) return { ...out, making: true };
    if (kind === 'domain') {
      const zone = zoneOf(fixed.hostname());
      if (fail) return { ...out, need: { kind: 'domain-failed', words: fail.words, press: 'Try again' } };
      if (!fixed.on()) return { ...out, need: { kind: 'setup-domain', words: `Previews on ${zone} are not set up yet.`, press: `Set up previews on ${zone}` } };
      return { ...out, making: true }; // set up: kick makes the name and the entry
    }
    if (fail) return { ...out, need: { kind: 'random-failed', words: fail.words, press: 'Try again' } };
    if (!tunnels.available()) return { ...out, need: { kind: 'install-tunnel', words: 'A temporary address needs cloudflared, which is not installed yet.', press: 'Install it' } };
    return { ...out, need: { kind: 'random', words: 'This page is not on the computer that runs the site, so it needs an address of its own.', press: 'Get a temporary address' } };
  }

  // Ended previews and a closing dashboard: an act that was waiting must not open anything afterwards.
  const gens = new Map();
  let closing = false;
  const genOf = (id) => gens.get(id) || 0;
  const gone = (id, g) => closing || genOf(id) !== g;

  const track = (dir, p) => {
    const q = p.finally(() => { if (busy.get(dir) === q) busy.delete(dir); });
    busy.set(dir, q);
    return q;
  };

  /** The name on his domain (kept per project and computer) and the proxy's entry for it. */
  async function domainEntry({ dir, project, s }) {
    const g0 = genOf(s.id);
    const r = await fixed.name({ project, computer });
    if (!r.ok) {
      failed.set(dir, { words: r.error || 'The address could not be made.' });
      return { ok: false, error: r.error };
    }
    failed.delete(dir);
    if (gone(s.id, g0)) return { ok: false, error: 'The preview has stopped.' };
    const origin = `https://${r.hostname}`;
    await proxy.open({ id: s.id, origin, port: s.port });
    entries.set(s.id, { kind: 'domain', origin, host: r.hostname, port: s.port });
    return { ok: true };
  }

  /** The local way: the proxy's listener of this preview (one port per preview, kept) and its entry. */
  async function localEntry({ s }) {
    const g0 = genOf(s.id);
    const key = keyOf(s.id, 'computer');
    const e = await proxy.open({ id: key, of: s.id, local: true, port: s.port });
    if (gone(s.id, g0)) {
      proxy.proxy.stop(key);
      return { ok: false, error: 'The preview has stopped.' };
    }
    entries.set(key, { kind: 'computer', listen: e.listen, port: s.port });
    return { ok: true };
  }
  const local = new Map(); // dir → the promise of the local entry being made (apart from the domain's and random's)

  function kickLocal({ dir, s }) {
    if (entryOf(s, 'computer')) return Promise.resolve({ ok: true });
    if (local.has(dir)) return local.get(dir);
    const p = localEntry({ s }).catch((e) => {
      failed.set(dir, { words: String(e && e.message || e).slice(0, 200) });
      return { ok: false, error: String(e && e.message || e) };
    }).finally(() => { if (local.get(dir) === p) local.delete(dir); });
    local.set(dir, p);
    return p;
  }

  function kick({ dir, project, s, host }) {
    // From the START, not from Ready: a tab of this address that is open already (a bookmark, an old tab, the frame) gets
    // the proxy's waiting page while it builds, not the half-built app (proxy.mjs). Open is still offered at Ready only.
    if (!s || (s.state !== 'running' && s.state !== 'starting') || !s.port || !s.id) return;
    const kind = kindOf(host);
    if (kind === 'computer') {
      if (!failed.has(dir)) void kickLocal({ dir, s });
      return;
    }
    if (kind !== 'domain') return;
    if (!fixed.on() || entryOf(s, 'domain') || busy.has(dir) || failed.has(dir)) return;
    track(dir, domainEntry({ dir, project, s }).catch((e) => failed.set(dir, { words: String(e && e.message || e).slice(0, 200) })));
  }

  /** The Check's way in, whatever the page: the local proxy address on a loopback name and a one-time ticket of its own. */
  async function checkAddress({ dir, s, host }) {
    if (!s || !s.id || !s.port) return null;
    const made = await kickLocal({ dir, s });
    const e = entryOf(s, 'computer');
    if (!made.ok || !e) return null;
    const name = kindOf(host) === 'computer' ? otherLoopback(host) : '127.0.0.1';
    const enter = proxy.proxy.ticket(keyOf(s.id, 'computer'), { name });
    return enter ? { address: `http://${name}:${e.listen}/`, enter } : null;
  }

  async function randomEntry({ dir, s }) {
    if ([...entries.values()].filter((e) => e.kind === 'random').length >= MAX_RANDOM) {
      return { ok: false, error: `At most ${MAX_RANDOM} temporary addresses at once. Stop one preview first.` };
    }
    const g0 = genOf(s.id);
    const port = await proxy.ready(); // the proxy's own listener (started on first use): the tunnel leads there
    const t = await tunnels.start(port);
    if (t.ok && gone(s.id, g0)) {
      try { await t.stop(); } catch { /* gone already */ }
      return { ok: false, error: 'The preview has stopped.' };
    }
    if (!t.ok) {
      failed.set(dir, { words: `The temporary address could not connect: ${String(t.error || '').slice(0, 200)}` });
      return { ok: false, error: t.error };
    }
    failed.delete(dir);
    await proxy.open({ id: keyOf(s.id, 'random'), of: s.id, origin: t.url, port: s.port });
    entries.set(keyOf(s.id, 'random'), { kind: 'random', origin: t.url, host: new URL(t.url).host, port: s.port, stop: t.stop });
    return { ok: true, url: t.url };
  }
  async function act({ dir, project, s, host, action }) {
    if (busy.has(dir)) {
      await busy.get(dir).catch(() => {});
    }
    const run = async () => {
      if (action === 'setup-domain') {
        if (kindOf(host) !== 'domain') return { ok: false, error: 'This page is not on your domain.' };
        failed.delete(dir);
        let changed = false;
        if (fixed.mode() === 'token') {
          const c = await fixed.check();
          if (!c.ok) { failed.set(dir, { words: c.error }); return c; }
        } else if (!fixed.on()) {
          const r = await fixed.setup();
          if (!r.ok) { failed.set(dir, { words: r.error || 'Previews could not be set up.' }); return r; }
          changed = !!r.changed;
        }
        const made = await domainEntry({ dir, project, s });
        if (made.ok && changed) later(() => fixed.restart()); // after the answer: the dashboard blinks once, here and never per preview
        return made;
      }
      if (action === 'local') {
        if (kindOf(host) !== 'computer') return { ok: false, error: 'This page is not on the computer that runs the site.' };
        failed.delete(dir);
        return kickLocal({ dir, s });
      }
      if (action === 'install-tunnel') {
        const r = await tunnels.install();
        if (!r.ok) failed.set(dir, { words: `cloudflared could not be installed: ${String(r.error || '').slice(0, 200)}` });
        else failed.delete(dir);
        return r;
      }
      if (action === 'random') {
        if (kindOf(host) === 'computer') return { ok: false, error: 'This page is on the computer that runs the site.' };
        if (!tunnels.available()) return { ok: false, error: 'cloudflared is not installed yet.' };
        return randomEntry({ dir, s });
      }
      return { ok: false, error: 'no such step' };
    };
    return track(dir, run().catch((e) => {
      failed.set(dir, { words: String((e && e.message) || e).slice(0, 200) });
      return { ok: false, error: String((e && e.message) || e) };
    }));
  }

  async function end(id) {
    gens.set(id, genOf(id) + 1);
    if (entries.has(`${id}-r`)) await end(`${id}-r`);
    if (entries.has(`${id}-l`)) await end(`${id}-l`);
    const e = entries.get(id);
    if (!e) return;
    entries.delete(id);
    if (e.kind === 'computer') proxy.proxy.stop(id); // its port stays this preview's: an old tab says "not running"
    else if (e.kind === 'random') {
      try { await e.stop(); } catch { /* gone already */ }
      proxy.proxy.remove(id);
    } else proxy.proxy.stop(id); // the name stays reserved for the project; its page says "not running"
  }

  return {
    kindOf,
    view,
    /** The stable address of `project` on his domain when previews there are set up, else null (decision 3). */
    domainOrigin: (project) => {
      if (!fixed.on() || !fixed.hostFor) return null;
      const h = fixed.hostFor(project, computer);
      return h ? `https://${h}` : null;
    },
    /** The address of a preview that is not the local one (the Check asks it, without signing in, to see that it is private). */
    publicOf: (id) => { const e = entries.get(id) || entries.get(`${id}-r`); return e ? `${e.origin}/` : null; },
    kick,
    checkAddress,
    act,
    end,
    idle: async () => { while (busy.size || local.size) await Promise.allSettled([...busy.values(), ...local.values()]); },
    forget: (dir) => failed.delete(dir),
    async close() {
      closing = true;
      const all = [...entries.keys()];
      await Promise.all(all.map((id) => end(id)));
    },
  };
}
