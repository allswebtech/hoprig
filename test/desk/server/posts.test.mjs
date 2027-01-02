// Posts (src/desk/posts/, features/posts.mjs) on the running server: who may reach the routes, the approval bound to
// text, media, account and time, the queue (send, missed, retry, never twice), the vendor that keeps the time, drafts
// from a feed, and Delete Inbox data.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'hoprig-desk-posts-')));
const home = path.join(tmp, 'h');
Object.assign(process.env, { HOME: home, USERPROFILE: home, HOPRIG_CONFIG_DIR: path.join(home, 'c'), HOPRIG_STATE_DIR: path.join(home, 's') });
test.after(() => fs.rmSync(tmp, { recursive: true, force: true }));

const { kit } = await import('./kit.mjs');
const { stateOf, writeKeys } = await import('../../../src/desk/social/account.mjs');
const { ROUTES, RECORDS, PAGES } = await import('../../../src/desk/features/posts.list.mjs');
const feature = (await import('../../../src/desk/features/posts.mjs')).default;
const { makeAllsWeb, writeKey, keyFile } = await import('../../../src/desk/posts/allsweb.mjs');
const { mediaPath } = await import('../../../src/desk/posts/posts.mjs');
const { asPublishError, PublishError } = await import('../../../src/desk/posts/publisher.mjs');
const { NetError, netFailure } = await import('../../../src/desk/social/http.mjs');
const { SendError } = await import('../../../src/desk/transport.mjs');
const { draftText, entries } = await import('../../../src/desk/posts/feed.mjs');
const { nextFree } = await import('../../../web/desk/m/posts.js');

const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(40, 1)]);
const MIN = 60_000;

/** A publisher whose answers a test sets; it keeps what it was asked. */
function fake(extra = {}) {
  const f = {
    jobs: [], answers: [],
    limits: { network: 'fake', textMax: 20, mediaMax: 2, types: ['image/png'] },
    async publish(job) {
      f.jobs.push(job);
      const a = f.answers.shift() ?? { externalId: `x${f.jobs.length}`, url: 'https://example.test/p' };
      if (a instanceof Error) throw a;
      return a;
    },
    ...extra,
  };
  return f;
}

async function setup(publisher = fake()) {
  const k = await kit(tmp, { features: [{ ...feature, name: 'posts', ROUTES, RECORDS, PAGES }] });
  k.desk.parts.publisherOf = (kind) => (kind === 'allsweb' ? publisher : null);
  const owner = await k.owner();
  const account = await k.desk.addAccount({ kind: 'allsweb', label: 'Shop page' });
  const get = async () => (await k.call('GET', '/api/posts', { cookie: owner })).json;
  const post = (p, body) => k.call('POST', p, { cookie: owner, body });
  const save = async ({ id = null, body = 'Hello', due = null, targets = [{ account, body: null, media: [] }] } = {}) => {
    const r = await post('/api/posts/save', { id, body, due, targets });
    assert.equal(r.status, 200, r.text);
    return r.json.post;
  };
  const approve = (p, now = false) => post(`/api/posts/${p.id}/approve`, { hash: p.hash, now });
  /** The one timer fired now (the test's clock moved first). */
  const tick = async () => {
    k.desk.scheduler.kick('posts:due');
    await new Promise((r) => setTimeout(r, 40));
  };
  const one = async (id) => (await get()).posts.find((p) => p.id === id);
  return { k, owner, account, publisher, get, post, save, approve, tick, one };
}

test('every posts route is the owner\'s: signed out is 401, a member of the team is 403', async () => {
  const { k, owner } = await setup();
  try {
    const { cookie } = await k.member('p_ravi', owner);
    for (const r of ROUTES) {
      assert.equal(r.who, 'owner', r.name);
      const p = r.path.replace(':post', 'q_none0000').replace(':media', 'a_none0000');
      const req = r.method === 'POST' ? { body: {} } : {};
      assert.equal((await k.call(r.method, p, req)).status, 401, r.name);
      assert.equal((await k.call(r.method, p, { ...req, cookie })).status, 403, r.name);
    }
  } finally {
    await k.close();
  }
});

test('the approval binds text, media, account and time; any change voids it; a posted one goes once', async () => {
  const s = await setup();
  const { k, publisher } = s;
  try {
    const due = k.now() + 60 * MIN;
    let p = await s.save({ due });
    // The text changed after he saw it: refused.
    await s.save({ id: p.id, body: 'Changed', due });
    assert.deepEqual((await s.approve(p)).json, { error: 'post-changed' });
    p = await s.one(p.id);
    assert.equal((await s.approve(p)).status, 200);
    assert.equal((await s.one(p.id)).state, 'approved');
    p = await s.save({ id: p.id, body: 'Changed again', due });
    assert.equal(p.state, 'draft', 'an edit voids the approval');
    await s.approve(p);
    const before = k.desk.scheduler.size();
    assert.equal(publisher.jobs.length, 0, 'not before its time');
    k.now.t = due;
    await s.tick();
    assert.equal(publisher.jobs.length, 1);
    assert.equal(publisher.jobs[0].text, 'Changed again');
    assert.match(publisher.jobs[0].key, /^hoprig:q_/);
    assert.ok(!k.logs.some((l) => l.includes('not told')), 'the open page hears of it');
    const done = await s.one(p.id);
    assert.deepEqual([done.state, done.targets[0].state, done.targets[0].url], ['done', 'posted', 'https://example.test/p']);
    assert.equal(k.desk.scheduler.size(), before - 1, 'nothing waits, so no job is left');
    assert.deepEqual((await s.approve(done, true)).json, { error: 'post-sent' });
    assert.deepEqual((await s.post('/api/posts/save', { id: p.id, body: 'x', due: null, targets: [] })).json, { error: 'post-sent' });
  } finally {
    await k.close();
  }
});

test('the network\'s limits refuse an approval; a past time is not "now" without Post now', async () => {
  const s = await setup();
  const { k } = s;
  try {
    assert.deepEqual((await s.approve(await s.save({ body: 'x'.repeat(21) }))).json, { error: 'post-long' });
    assert.deepEqual((await s.approve(await s.save({ body: '  ' }))).json, { error: 'post-empty' });
    assert.deepEqual((await s.approve(await s.save({ targets: [] }))).json, { error: 'post-account' });
    const past = await s.save({ due: k.now() - 5 * MIN });
    assert.deepEqual((await s.approve(past)).json, { error: 'post-time' });
    assert.equal((await s.approve(past, true)).status, 200);
    assert.equal((await s.one(past.id)).state, 'done');
  } finally {
    await k.close();
  }
});

test('a slot missed by more than the limit asks him and does not post late', async () => {
  const s = await setup();
  const { k, publisher } = s;
  try {
    const p = await s.save({ due: k.now() + 10 * MIN });
    await s.approve(p);
    k.now.t += 60 * MIN;
    await s.tick();
    let now = await s.one(p.id);
    assert.deepEqual([now.targets[0].state, publisher.jobs.length], ['missed', 0]);
    assert.equal((await s.approve(now, true)).status, 200);
    now = await s.one(p.id);
    assert.deepEqual([now.state, publisher.jobs.length], ['done', 1]);
  } finally {
    await k.close();
  }
});

test('a refusal that may pass is tried again; one that may have gone out never is', async () => {
  const s = await setup();
  const { k, publisher } = s;
  try {
    publisher.answers = [new SendError('pace')];
    const a = await s.save();
    await s.approve(a, true);
    assert.equal((await s.one(a.id)).targets[0].state, 'waiting');
    k.now.t += MIN;
    await s.tick();
    assert.equal((await s.one(a.id)).targets[0].state, 'posted');
    assert.equal(publisher.jobs[0].key, publisher.jobs[1].key, 'the same key on a retry');

    publisher.answers = [new SendError('network')];
    const b = await s.save();
    await s.approve(b, true);
    const failed = (await s.one(b.id)).targets[0];
    assert.equal(failed.state, 'failed');
    assert.match(failed.error, /may have gone out/);
    const asked = publisher.jobs.length;
    k.now.t += 60 * MIN;
    await s.tick();
    assert.equal(publisher.jobs.length, asked);

    publisher.answers = [new PublishError('No such page.')];
    const c = await s.save();
    await s.approve(c, true);
    assert.equal((await s.one(c.id)).targets[0].error, 'No such page.');
  } finally {
    await k.close();
  }
});

test('media arrive in pieces, are shown, join the approval, and a changed file is not sent', async () => {
  const s = await setup();
  const { k, account, publisher } = s;
  try {
    const p = await s.save({ due: k.now() + 10 * MIN });
    const add = (body) => s.post(`/api/posts/${p.id}/media`, { name: 'a.png', type: 'image/png', ...body });
    const first = await add({ media: null, data: PNG.subarray(0, 20).toString('base64'), offset: 0, last: false });
    assert.equal(first.status, 200, first.text);
    const { media } = first.json;
    assert.equal((await add({ media, data: PNG.subarray(20).toString('base64'), offset: 5, last: true })).status, 400, 'a piece out of order');
    assert.deepEqual((await add({ media, data: PNG.subarray(20).toString('base64'), offset: 20, last: true })).json, { media, done: true });
    const other = await s.save();
    assert.deepEqual((await s.post(`/api/posts/${other.id}/media`, { media, name: 'b.png', type: 'image/png', data: 'AAAA', offset: PNG.length, last: true })).json, { error: 'post-upload' }, 'another post\'s file is not written into');
    const shown = await k.call('GET', `/api/posts/media/${media}`, { cookie: s.owner });
    assert.deepEqual([shown.status, shown.headers['content-type']], [200, 'image/png']);
    let now = await s.one(p.id);
    assert.deepEqual(now.media.map((m) => [m.id, m.size]), [[media, PNG.length]]);
    assert.notEqual(now.hash, p.hash);
    await s.approve(now);
    fs.writeFileSync(mediaPath(media), Buffer.concat([PNG, Buffer.from('!')]));
    k.now.t += 10 * MIN;
    await s.tick();
    now = await s.one(p.id);
    assert.deepEqual([now.targets[0].state, publisher.jobs.length], ['failed', 0]);
    assert.match(now.targets[0].error, /changed after you approved/);
    // A text of its own for the account; removing the file voids the approval and deletes it.
    await s.save({ id: p.id, targets: [{ account, body: 'Own words', media: [] }] });
    assert.equal((await s.post(`/api/posts/${p.id}/media/${media}/remove`, {})).status, 200);
    assert.equal(fs.existsSync(mediaPath(media)), false);
    await s.approve(await s.one(p.id), true);
    assert.equal(publisher.jobs.at(-1).text, 'Own words');
  } finally {
    await k.close();
  }
});

test('a vendor that keeps the time gets the post at approval, is looked at after it, and gives it back for an edit', async () => {
  const cancelled = [];
  let state = 'scheduled';
  const publisher = fake({
    schedules: true,
    cancelOk: true,
    check: async () => ({ state, url: 'https://example.test/live' }),
    cancel: async (job) => (cancelled.push(job.ref), publisher.cancelOk),
  });
  publisher.answers = [{ state: 'scheduled', ref: 'v1' }, { state: 'scheduled', ref: 'v2' }];
  const s = await setup(publisher);
  const { k } = s;
  try {
    const due = k.now() + 24 * 60 * MIN;
    let p = await s.save({ due });
    await s.approve(p);
    assert.equal(publisher.jobs[0].at, due);
    assert.equal((await s.one(p.id)).targets[0].atVendor, true);
    publisher.cancelOk = false;
    assert.deepEqual((await s.post('/api/posts/save', { id: p.id, body: 'New', due, targets: [] })).json, { error: 'post-held-there' });
    publisher.cancelOk = true;
    p = await s.save({ id: p.id, body: 'New', due });
    assert.deepEqual(cancelled, ['v1', 'v1']);
    await s.approve(p);
    k.now.t = due + 3 * MIN;
    await s.tick();
    assert.equal((await s.one(p.id)).targets[0].state, 'waiting');
    state = 'posted';
    k.now.t += 10 * MIN;
    await s.tick();
    const done = await s.one(p.id);
    assert.deepEqual([done.state, done.targets[0].url], ['done', 'https://example.test/live']);
  } finally {
    await k.close();
  }
});

test('unlinking an account takes back what the vendor holds, and keeps the account when it cannot', async () => {
  const cancelled = [];
  const publisher = fake({ schedules: true, cancelOk: false, cancel: async (job) => (cancelled.push(job.ref), publisher.cancelOk) });
  publisher.answers = [{ state: 'scheduled', ref: 'v1' }];
  const s = await setup(publisher);
  const { k, account } = s;
  try {
    const p = await s.save({ due: k.now() + 24 * 60 * MIN });
    await s.approve(p);
    assert.deepEqual((await s.post(`/api/numbers/${account}/unlink`, {})).json, { error: 'post-held-there' });
    publisher.cancelOk = true;
    assert.equal((await s.post(`/api/numbers/${account}/unlink`, {})).status, 200);
    assert.deepEqual(cancelled, ['v1', 'v1']);
    const t = (await s.one(p.id)).targets[0];
    assert.deepEqual([t.state, t.atVendor], ['failed', false]);
  } finally {
    await k.close();
  }
});

test('nothing of a post goes out while its vendor copy is taken back for a change', async () => {
  let s = null;
  const publisher = fake({
    schedules: true,
    cancel: async () => {
      s.k.now.t += 10 * MIN;
      await s.tick();
      return true;
    },
  });
  publisher.answers = [{ state: 'scheduled', ref: 'v1' }, { state: 'wait', afterMs: MIN }];
  s = await setup(publisher);
  const { k, account } = s;
  try {
    const other = await k.desk.addAccount({ kind: 'allsweb', label: 'Second page' });
    const targets = [account, other].sort().map((a) => ({ account: a, body: null, media: [] }));
    const p = await s.save({ due: k.now() + 24 * 60 * MIN, targets });
    await s.approve(p);
    assert.equal(publisher.jobs.length, 2);
    await s.save({ id: p.id, body: 'New', due: p.due, targets });
    assert.equal(publisher.jobs.length, 2);
  } finally {
    await k.close();
  }
});

test('a send under way when Inbox stopped is not sent again', async () => {
  const s = await setup();
  const { k, publisher } = s;
  try {
    const p = await s.save({ due: k.now() + 60 * MIN });
    await s.approve(p);
    k.desk.store.view({ role: 'system', id: 'system' }).run("UPDATE post_target SET state = 'sending' WHERE number_id IN (SELECT id FROM seen)");
    feature.start(k.desk);
    assert.equal((await s.one(p.id)).targets[0].state, 'failed');
    assert.equal(publisher.jobs.length, 0);
  } finally {
    await k.close();
  }
});

const FEED = (ids) => `<feed>${ids.map((i) => `<entry><id>tag:${i}</id><title>v${i}.0</title><link rel="alternate" href="https://example.test/r/${i}"/><content type="html">&lt;p&gt;Fixes &amp;amp; more&lt;/p&gt;</content></entry>`).join('')}</feed>`;

test('a feed becomes drafts that wait for him: the newest first time, then only what is new', async () => {
  assert.deepEqual(entries(FEED([1]))[0], { id: 'tag:1', title: 'v1.0', text: 'Fixes & more', url: 'https://example.test/r/1' });
  assert.equal(entries('<rss><item><title><![CDATA[Hi]]></title><link>https://example.test/a</link></item></rss>')[0].url, 'https://example.test/a');
  assert.ok([...draftText({ title: 't'.repeat(900), text: '', url: 'https://example.test/x' }, 100)].length <= 100);
  const s = await setup(fake({ limits: { network: 'fake', textMax: 500 } }));
  const { k, account, publisher } = s;
  try {
    let found = [2, 1];
    k.desk.parts.readFeed = async () => entries(FEED(found));
    const source = { id: null, name: 'Releases', url: 'https://example.test/releases.atom', accounts: [account], when: { kind: 'daily', time: '10:00', days: [] } };
    assert.deepEqual((await s.post('/api/posts/sources', { sources: [{ ...source, url: 'http://example.test/x' }] })).json, { error: 'post-feed' });
    assert.equal((await s.post('/api/posts/sources', { sources: [source] })).status, 200);
    assert.deepEqual((await s.post('/api/posts/sources/run', {})).json, { made: 1 });
    found = [3, 2, 1];
    assert.deepEqual((await s.post('/api/posts/sources/run', {})).json, { made: 1 });
    const { posts, sources } = await s.get();
    assert.deepEqual(posts.map((p) => [p.state, p.source, p.body.split('\n')[0]]).sort(), [['draft', 'Releases', 'v2.0'], ['draft', 'Releases', 'v3.0']]);
    assert.equal(sources[0].error, null);
    assert.equal(publisher.jobs.length, 0, 'a draft is never posted by itself');
  } finally {
    await k.close();
  }
});

test('AllsWeb Social: connect adds the chosen accounts; the calls carry the key, a dry run\'s token and one idempotency key', async () => {
  const KEY = ['awkey', 'TESTVALUE', '0123'].join('_');
  const calls = [];
  const answer = (data, status = 200) => ({ ok: status < 300, status, json: async () => data });
  const send = async (url, init) => {
    const route = url.replace('https://www.allsweb.com/api/social/v1/', '');
    const body = typeof init.body === 'string' ? JSON.parse(init.body) : null;
    calls.push({ method: init.method, route, body, headers: init.headers });
    if (url === 'https://upload.test/put') return answer({});
    if (route === 'me') return answer({ workspaces: [{ id: 'w1' }] });
    if (route.startsWith('accounts')) return answer({ accounts: [{ id: 'acc-1', network: 'bluesky', handle: 'shop.test', capabilities: { text_max: 300, images_max: 4, image_types: ['image/png'] } }] });
    if (route === 'media') return answer({ media_id: 'm1', upload: { url: 'https://upload.test/put', headers: { 'Content-Type': 'image/png' } } }, 201);
    if (route === 'media/m1/complete') return answer({ media_id: 'm1', status: 'checking' });
    if (route.startsWith('media/m1')) return answer({ status: 'ready' });
    if (route === 'posts') return body.dry_run ? answer({ confirm_token: 'token-of-dry-run' }) : answer({ post_id: 'pp1' }, 201);
    if (route.startsWith('posts/pp1/cancel')) return answer({ targets: [{ status: 'cancelled' }] });
    return answer({ error: { message: 'No such thing.', next: 'Look again.' } }, 404);
  };
  const publisher = makeAllsWeb({ fetch: send });
  const s = await setup(publisher);
  const { k } = s;
  try {
    k.desk.parts.allsweb = publisher;
    const look = await s.post('/api/posts/connect', { key: KEY, add: [] });
    assert.deepEqual(look.json.accounts, [{ external: 'acc-1', network: 'bluesky', handle: 'shop.test', added: false }]);
    const added = await s.post('/api/posts/connect', { key: KEY, add: ['acc-1'] });
    assert.equal(added.json.accounts[0].added, true);
    await s.post('/api/posts/connect', { key: KEY, add: ['acc-1'] });
    const accounts = (await s.get()).accounts.filter((a) => a.network === 'bluesky');
    assert.equal(accounts.length, 1, 'added once');
    const id = accounts[0].id;
    assert.deepEqual([accounts[0].textMax, accounts[0].keepsTime], [300, true]);
    assert.equal(fs.readFileSync(keyFile(id), 'utf8'), KEY);
    assert.ok(!JSON.stringify([added.json, await s.get(), k.logs]).includes(KEY), 'the key is never answered or logged');

    const file = path.join(tmp, 'pic.png');
    fs.writeFileSync(file, PNG);
    const job = { number: id, text: 'Hi', media: [{ path: file, type: 'image/png', name: 'pic.png', size: PNG.length }], at: Date.UTC(2027, 0, 5, 10), key: 'hoprig:q_1:n_1:1', resume: null, setting: (key) => ({ external: 'acc-1', workspace: 'w1' })[key] ?? null };
    calls.length = 0;
    assert.deepEqual(await publisher.publish(job), { state: 'scheduled', ref: 'pp1', url: null });
    const made = calls.filter((c) => c.route === 'posts');
    assert.deepEqual([made[0].body.dry_run, made[1].body.confirm_token, made[1].headers['idempotency-key'], made[1].body.when], [true, 'token-of-dry-run', job.key, '2027-01-05T10:00:00.000Z']);
    assert.equal(calls.find((c) => c.method === 'PUT').headers.authorization, undefined, 'the upload address gets no key');
    assert.equal(await publisher.cancel({ ...job, ref: 'pp1' }), true);
    await assert.rejects(publisher.check({ ...job, ref: 'gone' }), /No such thing\. Look again\./);
    writeKey(id, KEY);
  } finally {
    await k.close();
  }
});

test('Delete Inbox data takes the posts, their files and the vendor\'s copies', async () => {
  const cancelled = [];
  const publisher = fake({ schedules: true, cancel: async (job) => (cancelled.push(job.ref), true) });
  publisher.answers = [{ state: 'scheduled', ref: 'v9' }];
  const s = await setup(publisher);
  const { k } = s;
  try {
    const p = await s.save({ due: k.now() + 60 * MIN });
    const media = (await s.post(`/api/posts/${p.id}/media`, { media: null, name: 'a.png', type: 'image/png', data: PNG.toString('base64'), offset: 0, last: true })).json.media;
    await s.approve(await s.one(p.id));
    await k.desk.wipe();
    assert.deepEqual(cancelled, ['v9']);
    assert.equal(fs.existsSync(mediaPath(media)), false);
    assert.equal(k.desk.store.view({ role: 'system', id: 'system' }).get('SELECT count(*) AS c FROM post').c, 0);
  } finally {
    await k.close();
  }
});

test('the social publishers through the queue: the account\'s channel and money cap are read, and what was spent is kept', async () => {
  const k = await kit(tmp, { features: [{ ...feature, name: 'posts', ROUTES, RECORDS, PAGES }] });
  const realFetch = globalThis.fetch;
  const asked = [];
  globalThis.fetch = async (url, init) => {
    const u = new URL(url);
    asked.push(u.host);
    const answer = u.host === 'api.telegram.org' ? { ok: true, result: { message_id: 7, chat: { id: -100, username: 'shop' } } } : { data: { id: '42' } };
    return new Response(JSON.stringify(answer), { status: 200, headers: { 'content-type': 'application/json' } });
  };
  try {
    const owner = await k.owner();
    const telegram = await k.desk.addAccount({ kind: 'telegram', label: 'Bot', prepare: async (id) => writeKeys(id, { token: ['111111', 'x'.repeat(35)].join(':') }) });
    const x = await k.desk.addAccount({ kind: 'twitter', label: 'X', prepare: async (id) => writeKeys(id, { clientId: 'app', access: 'a', refresh: 'r', until: Date.now() + 3_600_000 }) });
    stateOf(k.store, telegram).set('channel', '@shop');
    stateOf(k.store, x).set('capCents', 100);
    const post = (p, body) => k.call('POST', p, { cookie: owner, body });
    const saved = await post('/api/posts/save', { id: null, body: 'Hello', due: null, targets: [{ account: telegram, body: null, media: [] }, { account: x, body: null, media: [] }] });
    assert.equal(saved.status, 200, saved.text);
    assert.equal((await post(`/api/posts/${saved.json.post.id}/approve`, { hash: saved.json.post.hash, now: true })).status, 200);
    let targets = [];
    for (let i = 0; i < 100 && !(targets.length && targets.every((t) => t.state === 'posted')); i += 1) {
      k.desk.scheduler.kick('posts:due');
      await new Promise((r) => setTimeout(r, 20));
      targets = (await k.call('GET', '/api/posts', { cookie: owner })).json.posts[0].targets;
    }
    assert.deepEqual(targets.map((t) => [t.state, t.error]), [['posted', null], ['posted', null]]);
    for (const host of ['api.telegram.org', 'api.x.com']) assert.ok(asked.some((h) => h === host), host);
    assert.equal(stateOf(k.store, x).get(`spend:${new Date().toISOString().slice(0, 7)}`), '15');
  } finally {
    globalThis.fetch = realFetch;
    await k.close();
  }
});

test('the next free queue time skips the ones a post has', () => {
  const now = new Date(2027, 0, 4, 12, 0).getTime();
  const taken = [{ due: new Date(2027, 0, 4, 18, 0).getTime(), state: 'approved' }];
  assert.equal(nextFree(['10:00', '18:00'], taken, now), new Date(2027, 0, 5, 10, 0).getTime());
  assert.equal(nextFree([], [], now), null);
});

test('a network\'s own count and its limit beside a file refuse an approval, not the send', async () => {
  const s = await setup(fake({ limits: { network: 'fake', textMax: 20, captionMax: 4, mediaMax: 2, types: ['image/png'], length: (t) => t.length * 2 } }));
  try {
    assert.deepEqual((await s.approve(await s.save({ body: 'x'.repeat(11) }))).json, { error: 'post-long' });
    const p = await s.save({ body: 'abc' });
    await s.post(`/api/posts/${p.id}/media`, { media: null, name: 'a.png', type: 'image/png', data: PNG.toString('base64'), offset: 0, last: true });
    const withFile = await s.one(p.id);
    assert.equal(withFile.media.length, 1);
    assert.deepEqual((await s.approve(withFile)).json, { error: 'post-long' });
  } finally {
    await s.k.close();
  }
});

test('a send that never left this computer is tried again; one that may have arrived is not', () => {
  const never = asPublishError(netFailure(new NetError(false), { publishing: true }));
  assert.deepEqual([never.sent, never.retry], ['no', true]);
  assert.equal(asPublishError(netFailure(new NetError(true), { publishing: true })).sent, 'maybe');
});
