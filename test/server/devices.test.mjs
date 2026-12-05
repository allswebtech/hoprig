// A phone signs in with a one-time code or the password and gets a device key: the owner's own login in a header,
// with a name, listed and ended one by one. Over real HTTP with a stand-in backend.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import test from 'node:test';
import { sandbox } from './helpers.mjs';

const box = sandbox('devices');
test.after(() => box.cleanup());

const { saveConfig } = await import('../../src/config.mjs');
const { hashPassword } = await import('../../src/server/auth.mjs');
const { createServer } = await import('../../src/server/server.mjs');
const { createLoginLink } = await import('../../src/server/loginlink.mjs');
const tokens = await import('../../src/machines/tokens.mjs');
const { putMachine, removeMachine } = await import('../../src/machines/store.mjs');

const backend = { list: async () => [], capture: async () => '' };
const PW = 'right-password';
const CHAT = '11111111-2222-3333-4444-555555555555';
const keyShape = /^hpd_[A-Za-z0-9_-]{43}$/;
const linkToken = (origin) => createLoginLink({ baseUrl: origin }).url.split('#link=').pop();

async function withServer(fn) {
  saveConfig({ server: { passwordHash: await hashPassword(PW), tokens: [] } });
  const app = createServer({ backend, watch: false });
  const { port } = await app.listen(0, '127.0.0.1');
  const origin = `http://127.0.0.1:${port}`;
  // A native app: no Origin, no cookie. `as` is a device key; `cookie` a browser session.
  const call = (method, p, { body, key, cookie, origin: o, headers = {} } = {}) =>
    fetch(`${origin}${p}`, {
      method,
      headers: {
        ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
        ...(key ? { Authorization: `Bearer ${key}` } : {}),
        ...(cookie ? { Cookie: cookie } : {}),
        ...(o ? { Origin: o } : {}),
        ...headers,
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
  const json = async (r) => ({ status: r.status, headers: r.headers, body: await r.json().catch(() => null) });
  const phone = async (name = 'Pixel 8', platform = 'android') => {
    const r = await json(await call('POST', '/api/devices/signin', { body: { password: PW, name, platform } }));
    assert.equal(r.status, 200, JSON.stringify(r.body));
    return r.body;
  };
  const browser = async () => {
    const r = await call('POST', '/api/login', { body: { password: PW }, origin });
    assert.equal(r.status, 200);
    return r.headers.get('set-cookie').split(';')[0];
  };
  try {
    await fn({ origin, call, json, phone, browser, app });
  } finally {
    await app.close();
  }
}

test('the password gives a device key; the answer holds the key once, the device and the computer; no cookie', async () => {
  await withServer(async ({ call, json, origin }) => {
    const r = await json(await call('POST', '/api/devices/signin', { body: { password: PW, name: 'iPhone 15', platform: 'ios' } }));
    assert.equal(r.status, 200);
    assert.match(r.body.key, keyShape);
    assert.equal(r.body.device.name, 'iPhone 15');
    assert.match(r.body.device.id, /^[0-9a-f]{12}$/);
    assert.deepEqual(Object.keys(r.body.computer).sort(), ['id', 'name', 'version']);
    assert.ok(r.body.computer.name && /^[0-9a-f]{32}$/.test(r.body.computer.id) && /^\d+\.\d+\.\d+/.test(r.body.computer.version));
    assert.equal(r.headers.get('set-cookie'), null, 'a phone is not given a browser session');
    assert.equal(JSON.stringify(r.body).includes(PW), false);
    // The key is not stored, not logged: neither the file nor the activity log holds it.
    const files = [path.join(box.state, 'devices.json'), path.join(box.state, 'automation.log')];
    for (const f of files) assert.equal(fs.readFileSync(f, 'utf8').includes(r.body.key), false, path.basename(f));
    assert.ok(origin);
  });
});

test('a sign-in code gives a device key once; the second use, a bad code and a mix of both are refused', async () => {
  await withServer(async ({ call, json, origin }) => {
    const link = linkToken(origin);
    const r = await json(await call('POST', '/api/devices/signin', { body: { link, name: 'Pixel 8', platform: 'android' } }));
    assert.equal(r.status, 200);
    assert.match(r.body.key, keyShape);
    const again = await json(await call('POST', '/api/devices/signin', { body: { link, name: 'Pixel 8', platform: 'android' } }));
    assert.equal(again.status, 401);
    assert.equal(again.body.code, 'bad-link');
    assert.equal(JSON.stringify(again.body).includes('hpd_'), false);
    assert.equal((await json(await call('POST', '/api/devices/signin', { body: { link: 'x'.repeat(43) } }))).status, 401);
    const both = await json(await call('POST', '/api/devices/signin', { body: { link: linkToken(origin), password: PW } }));
    assert.equal(both.status, 400);
    assert.equal((await json(await call('POST', '/api/devices/signin', { body: {} }))).status, 400);
    assert.equal((await json(await call('POST', '/api/devices/signin', { body: { password: 42 } }))).status, 400);
  });
});

test('a wrong password is 401 and counted like the login: five tries, then 429 with Retry-After; a code has a count of its own', async () => {
  await withServer(async ({ call, json, origin }) => {
    for (let i = 0; i < 5; i++) {
      const r = await json(await call('POST', '/api/devices/signin', { body: { password: `wrong-${i}` } }));
      assert.equal(r.status, 401);
      assert.equal(r.body.code, 'bad-password');
    }
    const locked = await call('POST', '/api/devices/signin', { body: { password: PW } });
    assert.equal(locked.status, 429);
    assert.ok(Number(locked.headers.get('retry-after')) > 0);
    // Wrong passwords never fill the count of the codes: the owner's way in stays open.
    const ok = await json(await call('POST', '/api/devices/signin', { body: { link: linkToken(origin) } }));
    assert.equal(ok.status, 200);
    // Six wrong codes lock the codes.
    let last = 0;
    for (let i = 0; i < 7; i++) last = (await call('POST', '/api/devices/signin', { body: { link: `${'a'.repeat(42)}${i}` } })).status;
    assert.equal(last, 429);
  });
});

test('a device key is the owner: it reaches what a cookie reaches, a change needs no Origin, and a wrong key is nobody', async () => {
  await withServer(async ({ call, json, phone, browser, origin }) => {
    const { key } = await phone();
    assert.deepEqual((await json(await call('GET', '/api/me', { key }))).body, { authed: true });
    assert.equal((await call('GET', '/api/state', { key })).status, 200);
    assert.equal((await call('GET', '/api/state')).status, 401);
    assert.equal((await call('GET', '/api/state', { key: `hpd_${'A'.repeat(43)}` })).status, 401);
    assert.equal((await call('GET', '/api/state', { key: 'garbage' })).status, 401);
    // A change from the phone has no Origin; the same change with only a cookie and no Origin is still refused.
    assert.equal((await call('POST', '/api/chats/not-there/send', { key, body: { text: 'x' } })).status, 404);
    const cookie = await browser();
    assert.equal((await call('POST', '/api/chats/not-there/send', { cookie, body: { text: 'x' } })).status, 403, 'a cookie still needs its own site');
    assert.equal((await call('POST', '/api/chats/not-there/send', { cookie, key: `hpd_${'A'.repeat(43)}`, body: { text: 'x' } })).status, 403, 'a wrong key does not lift the Origin check');
    // The relay path of a hub answers a device key like a cookie (an unknown computer is 404, not 401 or 403).
    assert.equal((await call('GET', '/m/nobody/api/state', { key })).status, 404);
    assert.equal((await call('GET', '/m/nobody/api/state')).status, 401);
    assert.ok(origin);
  });
});

test('the live chat stream and its pictures take a device key, as they take the cookie', async () => {
  await withServer(async ({ call, phone }) => {
    const { key } = await phone();
    assert.equal((await call('GET', `/api/chats/${CHAT}/stream`)).status, 401);
    assert.equal((await call('GET', `/api/chats/${CHAT}/stream`, { key })).status, 404, 'past the login: no such chat');
    assert.equal((await call('GET', `/api/chats/${CHAT}/attachment?name=a.png`, { key })).status, 404);
  });
});

test('a device key is not a computer token, and a computer token is not a device key', async () => {
  await withServer(async ({ call, json, phone }) => {
    const { key } = await phone();
    const { token } = tokens.createToken('office');
    // The gate of the other computers leaves a device key alone: it ends at the login, not at the token's 401 "token".
    const wrong = await json(await call('GET', '/api/state', { key: `hpd_${'B'.repeat(43)}` }));
    assert.equal(wrong.status, 401);
    assert.equal(wrong.body.code, undefined);
    // A computer token still works as before, and the phones' routes are not its.
    assert.equal((await call('GET', '/api/state', { key: token })).status, 200);
    for (const [m, p] of [['GET', '/api/devices'], ['POST', '/api/devices/0123456789ab/revoke'], ['POST', '/api/devices/self/signout']]) {
      const r = await json(await call(m, p, { key: token, body: m === 'POST' ? {} : undefined }));
      assert.equal(r.status, 403, `${m} ${p}`);
      assert.equal(r.body.code, 'token-forbidden');
    }
    assert.equal((await call('GET', '/api/devices', { key })).status, 200);
  });
});

test('where a route is for the browser only, a device key is refused', async () => {
  await withServer(async ({ call, json, phone, browser }) => {
    const { key } = await phone();
    const cookie = await browser();
    assert.notEqual((await call('GET', '/api/assistant', { cookie })).status, 403, 'the page may');
    const r = await json(await call('GET', '/api/assistant', { key }));
    assert.equal(r.status, 403);
    // The terminal's socket wants the page's own Origin: a phone has none.
    const net = await import('node:net');
    const port = Number(new URL((await call('GET', '/healthz')).url).port);
    const status = await new Promise((resolve) => {
      const s = net.connect(port, '127.0.0.1', () => s.write(`GET /ws/term?name=x HTTP/1.1\r\nHost: 127.0.0.1:${port}\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\nSec-WebSocket-Version: 13\r\nAuthorization: Bearer ${key}\r\n\r\n`));
      s.once('data', (d) => { resolve(Number(/^HTTP\/1.1 (\d+)/.exec(String(d))[1])); s.destroy(); });
    });
    assert.ok([401, 403].includes(status), String(status));
  });
});

test('the list shows each phone, marks the one asking, and never a key or a hash; a browser asks too', async () => {
  await withServer(async ({ call, json, phone, browser }) => {
    const a = await phone('iPhone 15', 'ios');
    const b = await phone('Pixel 8', 'android');
    const r = await json(await call('GET', '/api/devices', { key: a.key }));
    assert.equal(r.status, 200);
    assert.deepEqual(r.body.devices.map((d) => d.name).sort(), ['Pixel 8', 'iPhone 15']);
    assert.deepEqual(r.body.devices.filter((d) => d.current).map((d) => d.id), [a.device.id]);
    for (const d of r.body.devices) assert.deepEqual(Object.keys(d).sort(), ['created', 'current', 'id', 'lastUsed', 'name', 'platform']);
    const text = JSON.stringify(r.body);
    assert.equal(text.includes(a.key) || text.includes(b.key) || text.includes('hash') || text.includes('hpd_'), false);
    const cookie = await browser();
    const page = await json(await call('GET', '/api/devices', { cookie }));
    assert.equal(page.status, 200);
    assert.equal(page.body.devices.some((d) => d.current), false);
    assert.equal((await call('GET', '/api/devices')).status, 401);
  });
});

test('Sign out of one phone ends its key at once and leaves the other; a browser may press it with its own site; an unknown id is 404', async () => {
  await withServer(async ({ call, json, phone, browser, origin }) => {
    const a = await phone('iPhone 15', 'ios');
    const b = await phone('Pixel 8', 'android');
    const cookie = await browser();
    assert.equal((await call('POST', `/api/devices/${a.device.id}/revoke`, { cookie, body: {} })).status, 403, 'a cookie needs its Origin');
    const r = await json(await call('POST', `/api/devices/${a.device.id}/revoke`, { cookie, origin, body: {} }));
    assert.equal(r.status, 200);
    assert.equal(r.body.revoked.name, 'iPhone 15');
    assert.equal((await call('GET', '/api/state', { key: a.key })).status, 401, 'its next call');
    assert.equal((await call('GET', '/api/chats/' + CHAT + '/stream', { key: a.key })).status, 401);
    assert.equal((await call('GET', '/api/state', { key: b.key })).status, 200);
    assert.equal((await call('POST', `/api/devices/${a.device.id}/revoke`, { cookie, origin, body: {} })).status, 404);
    // A phone ends no phone by its id (only the browser does); it ends itself by self/signout.
    assert.equal((await call('POST', `/api/devices/${b.device.id}/revoke`, { key: b.key, body: {} })).status, 403);
    assert.equal((await call('POST', '/api/devices/self/signout', { key: b.key, body: {} })).status, 200);
    assert.equal((await call('GET', '/api/state', { key: b.key })).status, 401);
  });
});

test('rename: a phone gets a new name; a bad one is made fit, a missing one is 400', async () => {
  await withServer(async ({ call, json, phone, browser, origin }) => {
    const a = await phone('iPhone 15', 'ios');
    const cookie = await browser();
    const r = await json(await call('POST', `/api/devices/${a.device.id}/rename`, { cookie, origin, body: { name: "Kitchen's phone" } }));
    assert.equal(r.status, 200);
    assert.equal(r.body.device.name, "Kitchen's phone");
    assert.equal((await json(await call('GET', '/api/devices', { cookie }))).body.devices[0].name, "Kitchen's phone");
    assert.equal((await call('POST', `/api/devices/${a.device.id}/rename`, { cookie, origin, body: {} })).status, 400);
    assert.equal((await call('POST', `/api/devices/${a.device.id}/rename`, { cookie, origin, body: { name: '   ' } })).status, 400);
    assert.equal((await call('POST', '/api/devices/0123456789ab/rename', { cookie, origin, body: { name: 'x' } })).status, 404);
  });
});

test('Sign out of this computer, from the app: the key ends; a browser has no device to sign out', async () => {
  await withServer(async ({ call, json, phone, browser, origin }) => {
    const a = await phone();
    const b = await phone('Other', 'ios');
    const r = await json(await call('POST', '/api/devices/self/signout', { key: a.key, body: {} }));
    assert.equal(r.status, 200);
    assert.equal((await call('GET', '/api/state', { key: a.key })).status, 401);
    assert.equal((await call('GET', '/api/state', { key: b.key })).status, 200, 'only this phone');
    // The key that was signed out gets 401 everywhere, /api/me too (the app's me() then hears it is signed out), also
    // through another computer's path; a request without any key still learns plainly that it is not signed in.
    for (const p of ['/api/me', '/m/other/api/me', '/api/chats', '/api/devices']) {
      const r = await json(await call('GET', p, { key: a.key }));
      assert.equal(r.status, 401, p);
      if (p.endsWith('/api/me')) assert.deepEqual(r.body, { authed: false }, p);
    }
    assert.equal((await call('GET', '/api/me', { key: `hpd_${'A'.repeat(43)}` })).status, 401, 'a key nobody was given');
    assert.deepEqual((await json(await call('GET', '/api/me'))).body, { authed: false });
    assert.equal((await call('GET', '/api/me')).status, 200, 'no key: the login page asks this');
    const cookie = await browser();
    assert.deepEqual((await json(await call('GET', '/api/me', { key: a.key, cookie }))).body, { authed: true }, 'the browser\'s own session is not held back by a stale key');
    const web = await json(await call('POST', '/api/devices/self/signout', { cookie, origin, body: {} }));
    assert.equal(web.status, 409);
    assert.equal(web.body.code, 'not-a-device');
    assert.equal((await call('GET', '/api/state', { cookie })).status, 200, 'the browser stays signed in');
  });
});

test('a new password ends every device key, also while the server runs; a new key under it works', async () => {
  await withServer(async ({ call, json, phone, browser, origin }) => {
    const a = await phone('iPhone 15', 'ios');
    const b = await phone('Pixel 8', 'android');
    const cookie = await browser();
    const r = await call('POST', '/api/settings/password', { cookie, origin, body: { current: PW, next: 'another-password-9' } });
    assert.equal(r.status, 200);
    assert.equal((await call('GET', '/api/state', { key: a.key })).status, 401);
    assert.equal((await call('GET', '/api/state', { key: b.key })).status, 401);
    const old = await call('POST', '/api/devices/signin', { body: { password: PW } });
    assert.equal(old.status, 401);
    const c = await json(await call('POST', '/api/devices/signin', { body: { password: 'another-password-9', name: 'Pixel 8', platform: 'android' } }));
    assert.equal(c.status, 200);
    assert.equal((await call('GET', '/api/state', { key: c.body.key })).status, 200);
  });
});

test('the Activity log has a line when a phone signs in and when one is signed out, without any key', async () => {
  await withServer(async ({ call, phone, browser, origin }) => {
    const a = await phone('iPhone 15', 'ios');
    const cookie = await browser();
    await call('POST', `/api/devices/${a.device.id}/revoke`, { cookie, origin, body: {} });
    const lines = fs.readFileSync(path.join(box.state, 'automation.log'), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
    const did = lines.map((l) => l.did);
    assert.ok(did.includes('iPhone 15 signed in'), did.join(' | '));
    assert.ok(did.includes('iPhone 15 was signed out'), did.join(' | '));
    assert.equal(JSON.stringify(lines).includes('hpd_'), false);
  });
});

test('a device key alone, or with a dummy Cookie header, is refused on what is the browser only; the app routes still work', async () => {
  await withServer(async ({ call, json, phone, browser }) => {
    const { key } = await phone();
    const refused = [
      ['POST', '/api/pair/code'],
      ['POST', '/api/login/links'],
      ['POST', '/api/links/code'],
      ['POST', '/api/joins'],
      ['GET', '/api/tokens'],
      ['POST', '/api/tokens/abc/hub'],
      ['POST', '/api/public-link'],
      ['POST', '/api/gatewayhost/abc/public'],
      ['POST', '/api/gateways/defined/add'],
      ['POST', '/api/devices/abc123abc123/revoke'],
      ['POST', '/api/devices/abc123abc123/rename'],
      ['POST', '/api/settings/password'],
    ];
    for (const [m, p] of refused) {
      for (const extra of [{}, { headers: { Cookie: 'x=1' } }]) {
        const r = await json(await call(m, p, { key, body: m === 'POST' ? {} : undefined, ...extra }));
        assert.equal(r.status, 403, `${m} ${p} ${JSON.stringify(extra)}`);
        assert.equal(r.body.code, 'device-forbidden');
      }
    }
    for (const p of ['/api/me', '/api/devices', '/api/chats']) {
      const r = await call('GET', p, { key });
      assert.equal(r.status, 200, p);
    }
    // The person's own browser session is not held back by the list.
    const cookie = await browser();
    const r = await json(await call('GET', '/api/tokens', { cookie }));
    assert.equal(r.status, 200);
  });
});

// The hub relays /m/<computer>/api/… to another computer with its own token, as the owner's page: what a device key may
// not do here it may not do there either (turn on that computer's public link, hand out its codes).
test('a device key is refused the same on another computer\'s path through the hub, and nothing reaches it', async () => {
  const seen = [];
  const other = http.createServer((req, res) => {
    seen.push(`${req.method} ${req.url}`);
    req.resume();
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end('{"ok":true}');
  });
  await new Promise((r) => other.listen(0, '127.0.0.1', r));
  putMachine({ name: 'alpha', label: 'Alpha', via: 'url', url: `http://127.0.0.1:${other.address().port}`, token: 'hop_' + 'made-up-token', tokenId: null, added: 1 });
  try {
    await withServer(async ({ call, json, phone }) => {
      const { key } = await phone();
      const refused = [
        ['POST', '/api/public-link'],
        ['POST', '/api/public-link/temporary/add-service'],
        ['POST', '/api/login/links'],
        ['POST', '/api/pair/code'],
        ['GET', '/api/tokens'],
        ['POST', '/api/settings/password'],
      ];
      for (const [m, p] of refused) {
        const r = await json(await call(m, `/m/alpha${p}`, { key, body: m === 'POST' ? { on: true } : undefined }));
        assert.equal(r.status, 403, `${m} /m/alpha${p}`);
        assert.equal(r.body && r.body.code, 'device-forbidden', p);
      }
      assert.deepEqual(seen, [], 'nothing of it reached the other computer');
      // What a phone may do there still goes through.
      assert.equal((await call('GET', '/m/alpha/api/state', { key })).status, 200);
      assert.deepEqual(seen, ['GET /api/state']);
    });
  } finally {
    removeMachine('alpha');
    other.closeAllConnections();
    await new Promise((r) => other.close(r));
  }
});

// ROOTUPD-1: a browser signed in by a code (Connect a phone, the QR's address) got a plain login cookie, so Settings →
// Phones said "No phone is signed in." right under "Phone signed in", and that browser could never be signed out there.
test('ROOTUPD-1: a browser signed in by a code is listed with a name and its last use, and its Sign out ends that cookie', async () => {
  await withServer(async ({ origin, call, json, browser }) => {
    const ua = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1';
    const r = await call('POST', '/api/login/link', { body: { token: linkToken(origin) }, origin, headers: { 'User-Agent': ua } });
    assert.equal(r.status, 200);
    const scanned = r.headers.get('set-cookie').split(';')[0];
    const own = await browser(); // signed in by the password: not a phone, not listed
    const list = await json(await call('GET', '/api/devices', { cookie: own }));
    assert.equal(list.body.devices.length, 1, JSON.stringify(list.body));
    const d = list.body.devices[0];
    assert.equal(d.name, 'Browser on an iPhone');
    assert.equal(d.platform, 'browser');
    assert.equal(typeof d.lastUsed, 'number');
    assert.equal(d.current, false);
    assert.deepEqual(Object.keys(d).sort(), ['created', 'current', 'id', 'lastUsed', 'name', 'platform']);
    assert.equal((await json(await call('GET', '/api/devices', { cookie: scanned }))).body.devices[0].current, true, 'the browser itself is marked');
    const out = await json(await call('POST', `/api/devices/${d.id}/revoke`, { cookie: own, origin, body: {} }));
    assert.equal(out.status, 200);
    assert.equal(out.body.revoked.name, 'Browser on an iPhone');
    assert.equal((await call('GET', '/api/state', { cookie: scanned })).status, 401, 'its cookie ends at once');
    assert.equal((await call('GET', '/api/state', { cookie: own })).status, 200, 'the other browser stays signed in');
    assert.deepEqual((await json(await call('GET', '/api/devices', { cookie: own }))).body.devices, []);
  });
});

// ROOTUPD-3: Connect a phone pressed again made a new code and showed only the newest, while the earlier one still
// signed a browser in for 15 minutes. The page names the code it replaces; that one ends, and no other.
test('ROOTUPD-3: a new code made in place of an earlier one ends that one only', async () => {
  await withServer(async ({ origin, call, json, browser }) => {
    const own = await browser();
    const make = async (extra = {}) => {
      const r = await json(await call('POST', '/api/login/links', { cookie: own, origin, body: { base: origin, ...extra } }));
      assert.equal(r.status, 200, JSON.stringify(r.body));
      return { id: r.body.id, token: r.body.url.split('#link=').pop() };
    };
    const first = await make();
    const other = await make(); // made elsewhere (hoprig link, another page): not replaced
    const second = await make({ replaces: first.id });
    assert.equal((await json(await call('GET', `/api/login/links/${first.id}`, { cookie: own }))).body.status, 'expired');
    assert.equal((await call('POST', '/api/login/link', { body: { token: first.token }, origin })).status, 401, 'the replaced code no longer signs in');
    assert.equal((await call('POST', '/api/login/link', { body: { token: other.token }, origin })).status, 200, 'another code still works');
    assert.equal((await call('POST', '/api/login/link', { body: { token: second.token }, origin })).status, 200, 'the new one works');
    for (const bad of ['zz', 42, '../x']) assert.equal((await call('POST', '/api/login/links', { cookie: own, origin, body: { base: origin, replaces: bad } })).status, 400);
  });
});

// LBL-8 (SETTINGS-3): a phone's used or old code got "This sign-in code was used already or is too old." and no way on.
// LBL-7 (TIA-23): the push test with no address said "set a notification URL first"; the page calls it the push address.
test('LBL-8 and LBL-7: a used code says how to get a new one; the push test names the push address', async () => {
  await withServer(async ({ call, json, origin, browser }) => {
    const link = linkToken(origin);
    assert.equal((await call('POST', '/api/devices/signin', { body: { link, name: 'Pixel 8' } })).status, 200);
    const again = await json(await call('POST', '/api/devices/signin', { body: { link, name: 'Pixel 8' } }));
    assert.equal(again.status, 401);
    assert.equal(again.body.error, 'This sign-in code was used already or is too old. On the computer, press Connect a phone again.');
    const cookie = await browser();
    const r = await json(await call('POST', '/api/notify/test', { cookie, origin, body: {} }));
    assert.equal(r.status, 400);
    assert.equal(r.body.error, 'Set a push address first.');
  });
});
