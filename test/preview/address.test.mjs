// The address of a preview follows how he opened Hoprig (src/preview/address.mjs): this computer straight, his own domain
// and a random address through the private proxy. All the parts it talks to are stand-ins here.
import assert from 'node:assert/strict';
import test from 'node:test';
import { makeAddresses } from '../../src/preview/address.mjs';

const dir = '/work/shop';
const running = { id: 'abc123abc123', state: 'running', port: 5100 };
const DOMAIN = 'hop.example.com';

function kit({ named = true, on = false, bin = true, fixedHost = DOMAIN, tunnelFails = null, setupFails = null } = {}) {
  const log = { opened: [], stopped: [], removed: [], restarts: 0, names: [], tunnels: [], tunnelStops: 0, installs: 0, setups: 0 };
  const st = { on, kept: new Map() };
  const proxy = {
    port: () => 8822,
    ready: async () => 8822,
    async open(e) { log.opened.push(e); return e.local ? { ...e, listen: 8830 } : e; },
    proxy: { stop: (id) => log.stopped.push(id), remove: (id) => log.removed.push(id), has: () => true, ticket: (id, { name } = {}) => `http://${name}:8830/__hoprig/enter?t=t-${id}` },
  };
  const fixed = {
    hostname: () => fixedHost,
    mode: () => (named ? 'named' : 'token'),
    on: () => st.on,
    hostFor: (project) => st.kept.get(project) || null,
    async name({ project, computer }) {
      log.names.push({ project, computer });
      if (!st.on) return { ok: false, error: 'Turn on previews on your domain first.' };
      const host = `${project}-${computer}-preview.example.com`;
      st.kept.set(project, host);
      return { ok: true, hostname: host };
    },
    async setup() {
      log.setups++;
      if (setupFails) return { ok: false, error: setupFails };
      st.on = true;
      return { ok: true, changed: true };
    },
    check: async () => ({ ok: true }),
    restart: () => { log.restarts++; },
  };
  const tunnels = {
    available: () => bin,
    count: 0,
    async install() { log.installs++; bin = true; return { ok: true }; },
    async start(port) {
      if (tunnelFails) return { ok: false, error: tunnelFails };
      log.tunnels.push(port);
      tunnels.count++;
      const url = `https://quiet-${log.tunnels.length}.trycloudflare.com`;
      return { ok: true, url, stop: async () => { log.tunnelStops++; } };
    },
  };
  const a = makeAddresses({ proxy, fixed, tunnels, computer: 'desk', later: (fn) => fn() });
  return { a, log, st, tunnels, fixed };
}
const ask = (k, host, project = 'shop', s = running) => k.a.view({ dir, project, s, host });

test('the kind follows how Hoprig was opened', () => {
  const { a } = kit();
  assert.equal(a.kindOf('localhost:7433'), 'computer');
  assert.equal(a.kindOf('127.0.0.1:7433'), 'computer');
  assert.equal(a.kindOf('[::1]:7433'), 'computer');
  assert.equal(a.kindOf(DOMAIN), 'domain');
  assert.equal(a.kindOf('HOP.example.com:443'), 'domain');
  assert.equal(a.kindOf('quiet-fox.trycloudflare.com'), 'random');
  assert.equal(a.kindOf('192.168.1.20:7433'), 'random');
  assert.equal(a.kindOf('other.example.org'), 'random');
});

test('on this computer: through the proxy too, known from the START, on the other loopback name and its own port', async () => {
  const k = kit();
  const starting = { id: 'abc123abc123', state: 'starting', port: 5100 };
  await k.a.kick({ dir, project: 'shop', s: starting, host: 'localhost:7433' });
  await k.a.idle();
  assert.deepEqual(k.log.opened, [{ id: 'abc123abc123-l', of: 'abc123abc123', local: true, port: 5100 }], 'the entry is there while it starts (its waiting page)');
  assert.equal(ask(k, 'localhost:7433', 'shop', starting).open, null, 'no Open before Ready');
  await k.a.kick({ dir, project: 'shop', s: running, host: 'localhost:7433' });
  await k.a.idle();
  assert.equal(k.log.opened.length, 1, 'at Ready the same entry: a page opened while it started stays signed in');
  const v = ask(k, 'localhost:7433');
  assert.equal(v.kind, 'computer');
  assert.equal(v.address, 'http://127.0.0.1:8830/');
  assert.equal(v.open, '/preview/go/abc123abc123-l', 'Open is the one-time ticket link');
  assert.equal(v.need, null);
  assert.equal(ask(k, '127.0.0.1:7433').address, 'http://localhost:8830/');
  assert.equal(JSON.stringify([ask(k, 'localhost:7433'), ask(k, '127.0.0.1:7433')]).includes('5100'), false, 'the dev server\'s own port is given to nobody');
  await k.a.end('abc123abc123');
  assert.deepEqual(k.log.stopped, ['abc123abc123-l'], 'Stop: its address says not running (the same port at the next start)');
});

test('on this computer before its entry is made: no address yet, never the dev server\'s port', () => {
  const k = kit();
  const v = ask(k, 'localhost:7433');
  assert.equal(v.address, null);
  assert.equal(v.making, true);
});

test('the Check gets the local proxy address and a ticket of its own, on every way in', async () => {
  for (const [host, name] of [['localhost:7433', '127.0.0.1'], ['127.0.0.1:7433', 'localhost'], [DOMAIN, '127.0.0.1']]) {
    const k = kit({ on: true });
    const c = await k.a.checkAddress({ dir, project: 'shop', s: running, host });
    assert.equal(c.address, `http://${name}:8830/`, host);
    assert.equal(c.enter, `http://${name}:8830/__hoprig/enter?t=t-abc123abc123-l`);
    assert.equal(k.log.opened.filter((e) => e.local).length, 1);
  }
});

test('his domain, not set up: one plain line and one press, no address, localhost never shown', () => {
  const k = kit({ on: false });
  const v = ask(k, DOMAIN);
  assert.equal(v.kind, 'domain');
  assert.equal(v.address, null);
  assert.equal(v.open, null);
  assert.equal(v.need.kind, 'setup-domain');
  assert.equal(v.need.press, 'Set up previews on example.com');
  assert.match(v.need.words, /not set up/);
  assert.ok(!JSON.stringify(v).includes('localhost'));
});

test('the one press sets previews up, makes the name, opens the proxy entry, and restarts the tunnel once', async () => {
  const k = kit({ on: false });
  const r = await k.a.act({ dir, project: 'shop', s: running, host: DOMAIN, action: 'setup-domain' });
  assert.equal(r.ok, true);
  assert.equal(k.log.setups, 1);
  assert.equal(k.log.restarts, 1);
  assert.deepEqual(k.log.opened.map((e) => [e.id, e.origin, e.port]), [['abc123abc123', 'https://shop-desk-preview.example.com', 5100]]);
  const v = ask(k, DOMAIN);
  assert.equal(v.address, 'https://shop-desk-preview.example.com/');
  assert.equal(v.open, '/preview/go/abc123abc123');
  assert.equal(v.need, null);
});

test('a second project and a second preview never restart the tunnel', async () => {
  const k = kit({ on: true });
  await k.a.kick({ dir, project: 'shop', s: running, host: DOMAIN });
  await k.a.idle();
  const two = { ...running, id: 'def456def456', port: 5200 };
  await k.a.kick({ dir: '/work/blog', project: 'blog', s: two, host: DOMAIN });
  await k.a.idle();
  assert.equal(k.log.restarts, 0);
  assert.equal(k.log.setups, 0);
  assert.equal(k.log.opened.length, 2);
  assert.equal(ask(k, DOMAIN).address, 'https://shop-desk-preview.example.com/');
  // asked again for the same, nothing more is made
  await k.a.kick({ dir, project: 'shop', s: running, host: DOMAIN });
  await k.a.idle();
  assert.equal(k.log.opened.length, 2);
  assert.equal(k.log.names.length, 2);
});

test('a set-up that fails says why in one line and offers the press again', async () => {
  const k = kit({ on: false, setupFails: 'cloudflared could not write the rule.' });
  const r = await k.a.act({ dir, project: 'shop', s: running, host: DOMAIN, action: 'setup-domain' });
  assert.equal(r.ok, false);
  const v = ask(k, DOMAIN);
  assert.equal(v.need.kind, 'domain-failed');
  assert.match(v.need.words, /could not write the rule/);
  assert.equal(v.need.press, 'Try again');
  assert.equal(k.log.restarts, 0);
});

test('through a phone or the temporary link: a random address only on his press', async () => {
  const k = kit();
  for (const host of ['quiet-fox.trycloudflare.com', '192.168.1.20:7433']) {
    const v = ask(k, host);
    assert.equal(v.kind, 'random');
    assert.equal(v.address, null);
    assert.equal(v.need.kind, 'random');
    assert.equal(v.need.press, 'Get a temporary address');
  }
  assert.equal(k.log.tunnels.length, 0);
  const r = await k.a.act({ dir, project: 'shop', s: running, host: '192.168.1.20:7433', action: 'random' });
  assert.equal(r.ok, true);
  assert.deepEqual(k.log.tunnels, [8822]);
  assert.equal(k.log.opened[0].origin, 'https://quiet-1.trycloudflare.com');
  assert.equal(k.log.opened[0].id, 'abc123abc123-r');
  const v = ask(k, '192.168.1.20:7433');
  assert.equal(v.address, 'https://quiet-1.trycloudflare.com/');
  assert.equal(v.open, '/preview/go/abc123abc123-r');
  assert.match(v.note, /Changes each time/);
  assert.match(v.note, /Streaming/);
  assert.equal(k.a.publicOf('abc123abc123'), 'https://quiet-1.trycloudflare.com/');
  assert.equal(k.a.publicOf('nothing'), null);
});

test('without the tunnel program: one line and the press that installs it', async () => {
  const k = kit({ bin: false });
  const v = ask(k, '192.168.1.20:7433');
  assert.equal(v.need.kind, 'install-tunnel');
  assert.equal(v.need.press, 'Install it');
  await k.a.act({ dir, project: 'shop', s: running, host: '192.168.1.20:7433', action: 'install-tunnel' });
  assert.equal(k.log.installs, 1);
  assert.equal(ask(k, '192.168.1.20:7433').need.kind, 'random');
});

test('a random address that cannot connect says why; at most three at once', async () => {
  const bad = kit({ tunnelFails: 'cloudflared gave no address.' });
  await bad.a.act({ dir, project: 'shop', s: running, host: 'x.trycloudflare.com', action: 'random' });
  const v = ask(bad, 'x.trycloudflare.com');
  assert.equal(v.need.kind, 'random-failed');
  assert.match(v.need.words, /gave no address/);

  const k = kit();
  for (let i = 0; i < 3; i++) {
    const r = await k.a.act({ dir: `/w/p${i}`, project: `p${i}`, s: { ...running, id: `id${i}`.padEnd(12, '0') }, host: 'x.trycloudflare.com', action: 'random' });
    assert.equal(r.ok, true);
  }
  const r4 = await k.a.act({ dir: '/w/p3', project: 'p3', s: { ...running, id: 'id3'.padEnd(12, '0') }, host: 'x.trycloudflare.com', action: 'random' });
  assert.equal(r4.ok, false);
  assert.match(r4.error, /at most 3/i);
  assert.equal(k.log.tunnels.length, 3);
});

test('ending a preview ends its address: the random tunnel goes, the domain name stays reserved', async () => {
  const k = kit({ on: true });
  await k.a.act({ dir, project: 'shop', s: running, host: 'x.trycloudflare.com', action: 'random' });
  await k.a.end('abc123abc123');
  assert.equal(k.log.tunnelStops, 1);
  assert.deepEqual(k.log.removed, ['abc123abc123-r']);
  assert.equal(ask(k, 'x.trycloudflare.com').address, null);

  const two = { ...running, id: 'def456def456' };
  await k.a.kick({ dir: '/work/blog', project: 'blog', s: two, host: DOMAIN });
  await k.a.idle();
  await k.a.end('def456def456');
  assert.deepEqual(k.log.stopped, ['def456def456']);
  assert.equal(k.st.kept.get('blog'), 'blog-desk-preview.example.com');
});

test('closing the dashboard ends every random tunnel', async () => {
  const k = kit();
  await k.a.act({ dir, project: 'shop', s: running, host: 'x.trycloudflare.com', action: 'random' });
  await k.a.act({ dir: '/w/b', project: 'b', s: { ...running, id: 'zzz111zzz111' }, host: 'x.trycloudflare.com', action: 'random' });
  await k.a.close();
  assert.equal(k.log.tunnelStops, 2);
});

test('a preview that is not running has no address and asks nothing', () => {
  const k = kit();
  for (const host of ['localhost:7433', DOMAIN, 'x.trycloudflare.com']) {
    const v = ask(k, host, 'shop', { id: 'abc123abc123', state: 'starting', port: 5100 });
    assert.equal(v.address, null);
    assert.equal(v.open, null);
    assert.equal(v.need, null);
  }
});

test('on his domain the proxy knows a preview from its START (its waiting page), the address is shown only at Ready', async () => {
  const k = kit({ on: true });
  const starting = { id: 'abc123abc123', state: 'starting', port: 5100 };
  await k.a.kick({ dir, project: 'shop', s: starting, host: DOMAIN });
  await k.a.idle();
  assert.deepEqual(k.log.opened, [{ id: 'abc123abc123', origin: 'https://shop-desk-preview.example.com', port: 5100 }], 'the entry is there while it starts');
  assert.equal(ask(k, DOMAIN, 'shop', starting).open, null, 'no Open before Ready');
  await k.a.kick({ dir, project: 'shop', s: running, host: DOMAIN });
  await k.a.idle();
  assert.equal(k.log.opened.length, 1, 'at Ready the same entry: the sign-ins made while it started stay');
  assert.equal(ask(k, DOMAIN).open, '/preview/go/abc123abc123');
  await k.a.kick({ dir, project: 'shop', s: { ...starting, state: 'stopped' }, host: DOMAIN });
  assert.equal(k.log.opened.length, 1, 'a stopped one gets nothing');
});

test('one preview opened from two places keeps two addresses, each for its own kind', async () => {
  const k = kit({ on: true });
  await k.a.kick({ dir, project: 'shop', s: running, host: DOMAIN });
  await k.a.idle();
  assert.equal(ask(k, 'x.trycloudflare.com').address, null, 'the domain name is not the answer for a phone on the temporary link');
  assert.equal(ask(k, 'x.trycloudflare.com').need.kind, 'random');
  await k.a.act({ dir, project: 'shop', s: running, host: 'x.trycloudflare.com', action: 'random' });
  assert.equal(ask(k, DOMAIN).address, 'https://shop-desk-preview.example.com/');
  assert.equal(ask(k, DOMAIN).open, '/preview/go/abc123abc123');
  assert.equal(ask(k, 'x.trycloudflare.com').open, '/preview/go/abc123abc123-r');
  await k.a.end('abc123abc123');
  assert.equal(k.log.tunnelStops, 1);
  assert.deepEqual(k.log.removed, ['abc123abc123-r']);
  assert.deepEqual(k.log.stopped, ['abc123abc123']);
});

function held(k) {
  let release; const gate = new Promise((r) => { release = r; });
  const real = k.tunnels.start;
  k.tunnels.start = async (port) => { await gate; return real(port); };
  return release;
}

test('a preview that ends while its temporary address is being made leaves nothing open', async () => {
  const k = kit();
  const release = held(k);
  const p = k.a.act({ dir, project: 'shop', s: running, host: '192.168.1.20:7433', action: 'random' });
  await new Promise((r) => setTimeout(r, 5));
  await k.a.end(running.id);
  release();
  const r = await p;
  assert.equal(r.ok, false);
  assert.equal(k.a.publicOf(running.id), null);
  assert.equal(k.log.tunnelStops, 1);
  assert.equal(k.log.opened.length, 0);
});

test('a dashboard that closes while a temporary address is being made stops that tunnel too', async () => {
  const k = kit();
  const release = held(k);
  const p = k.a.act({ dir, project: 'shop', s: running, host: '192.168.1.20:7433', action: 'random' });
  await new Promise((r) => setTimeout(r, 5));
  await k.a.close();
  release();
  await p;
  assert.equal(k.log.tunnelStops, 1);
  assert.equal(k.a.publicOf(running.id), null);
});

test('a preview that ends while its name on his domain is being made is not opened afterwards', async () => {
  const k = kit({ on: true });
  let release; const gate = new Promise((r) => { release = r; });
  const real = k.fixed.name;
  k.fixed.name = async (x) => { await gate; return real(x); };
  k.a.kick({ dir, project: 'shop', s: running, host: DOMAIN });
  await new Promise((r) => setTimeout(r, 5));
  await k.a.end(running.id);
  release();
  await k.a.idle();
  assert.equal(k.log.opened.length, 0);
  assert.equal(k.a.publicOf(running.id), null);
});
