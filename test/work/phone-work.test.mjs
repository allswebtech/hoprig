// The phone app's Work view: with its device key it reads what runs and what waits for the owner
// (/api/work/progress), adds a task (a text or a link shared to the app), and answers a task in review with Accept or
// Send back, with no Origin, as the browser does with its own. Tia's token is refused as before.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { FIXTURE, tempWork } from './helpers.mjs';

const t = tempWork('work-phone');
test.after(() => t.cleanup());
const { saveConfig } = await import('../../src/config.mjs');
const { hashPassword } = await import('../../src/server/auth.mjs');
const { createServer } = await import('../../src/server/server.mjs');

// tempWork() gave this server a workspace of its own (never the real one, which a dashboard maps when it starts).
assert.ok(process.env.HOPRIG_WORKSPACE_DIR.startsWith(t.root));
const shop = path.join(t.projects, 'shop');
t.repo(shop, { 'README.md': '# shop\n', 'docs/plans/deadlines.json': fs.readFileSync(FIXTURE, 'utf8') });

test('a phone reads Work progress, adds a shared link as a task, and reaches Accept and Send back', async () => {
  saveConfig({ server: { passwordHash: await hashPassword('pw'), roots: [t.home] } });
  const app = createServer({ backend: { list: async () => [], capture: async () => '' }, watch: false, dashboardFile: false });
  const { port } = await app.listen(0, '127.0.0.1');
  const origin = `http://127.0.0.1:${port}`;
  try {
    const call = async (method, p, { body, bearer, cookie, o } = {}) => {
      const r = await fetch(origin + p, { method, headers: { ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...(bearer ? { Authorization: `Bearer ${bearer}` } : {}), ...(cookie ? { Cookie: cookie } : {}), ...(o ? { Origin: o } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
      return { status: r.status, body: await r.json().catch(() => null), headers: r.headers };
    };
    const cookie = (await call('POST', '/api/login', { body: { password: 'pw' }, o: origin })).headers.get('set-cookie').split(';')[0];
    assert.equal((await call('POST', '/api/work/settings', { cookie, o: origin, body: { place: 'project', project: 'shop', path: 'docs/plans', ownerId: 'alex' } })).status, 200);
    const key = (await call('POST', '/api/devices/signin', { body: { password: 'pw', name: 'Pixel 8', platform: 'android' } })).body.key;

    const p = await call('GET', '/api/work/progress', { bearer: key });
    assert.equal(p.status, 200, JSON.stringify(p.body));
    for (const k of ['running', 'waiting', 'done', 'failed', 'counts', 'line']) assert.ok(Object.hasOwn(p.body, k), k);

    // A link shared to the app: a task with the link in its note, from the phone, with no Origin.
    const add = await call('POST', '/api/work/items', { bearer: key, body: { title: 'Read the cart bug report', note: 'https://example.com/issues/12' } });
    assert.equal(add.status, 200, JSON.stringify(add.body));
    const list = (await call('GET', '/api/work', { bearer: key })).body.items;
    const it = list.find((x) => x.title === 'Read the cart bug report');
    assert.ok(it, 'the task is in the list');
    assert.equal(it.note, 'https://example.com/issues/12');
    assert.ok(Number.isInteger(it.at));

    // A task in review: the phone's Accept and Send back are the browser's own routes.
    assert.equal((await call('POST', `/api/work/items/${encodeURIComponent(it.id)}/status`, { bearer: key, body: { at: it.at, status: 'review' } })).status, 200);
    const back = await call('POST', `/api/work/items/${encodeURIComponent(it.id)}/send-back`, { bearer: key, body: { at: it.at, text: 'Look at the mobile cart too' } });
    const backByPage = await call('POST', `/api/work/items/${encodeURIComponent(it.id)}/send-back`, { cookie, o: origin, body: { at: it.at, text: 'Look at the mobile cart too' } });
    assert.notEqual(back.status, 403, JSON.stringify(back.body));
    assert.equal(back.status === 200 || back.status === backByPage.status, true, `${back.status} ${backByPage.status}`);
    const accept = await call('POST', `/api/work/items/${encodeURIComponent(it.id)}/accept`, { bearer: key, body: { at: it.at } });
    assert.notEqual(accept.status, 403, JSON.stringify(accept.body));

    // Tia's token is still refused.
    assert.equal((await call('GET', '/api/work/progress', { bearer: `tia_${'0'.repeat(16)}` })).status, 401);
  } finally {
    await app.close();
  }
});
