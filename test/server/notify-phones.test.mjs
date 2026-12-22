// A push goes to several addresses: the owner's own (server.notify) and one per phone that gave the app's address
// (src/server/devices.mjs), each with its own events. A phone gets the title, one short line with no code and no
// secret, and the link; the owner's headers never go to a phone's address.
import assert from 'node:assert/strict';
import http from 'node:http';
import test from 'node:test';
import { PHONE_EVENTS, PHONE_LINE_MAX, cleanPhonePush, phoneEvent, phoneTakes, sendNotification } from '../../src/server/notify.mjs';

async function receivers(n) {
  const got = Array.from({ length: n }, () => []);
  const status = Array.from({ length: n }, () => 200);
  const servers = await Promise.all(got.map((list, i) => new Promise((resolve) => {
    const srv = http.createServer((req, res) => {
      let body = '';
      req.on('data', (c) => (body += c));
      req.on('end', () => {
        list.push({ headers: req.headers, body, url: req.url });
        res.writeHead(status[i]);
        res.end();
      });
    });
    srv.listen(0, '127.0.0.1', () => resolve(srv));
  })));
  const urls = servers.map((s) => `http://127.0.0.1:${s.address().port}/up`);
  const close = () => servers.forEach((s) => {
    s.closeAllConnections();
    s.close();
  });
  return { got, status, urls, close };
}

test('a phone push address: json by default with the events of "needs you", ntfy when asked, nothing stray', () => {
  assert.equal(cleanPhonePush(null), null);
  assert.equal(cleanPhonePush({ url: null }), null, 'no address: none');
  assert.deepEqual(cleanPhonePush({ url: 'https://push.example/up/abc?up=1' }), { url: 'https://push.example/up/abc?up=1', format: 'json', events: [...PHONE_EVENTS] });
  assert.deepEqual(PHONE_EVENTS, ['attention', 'limit', 'automation', 'desk']);
  assert.deepEqual(cleanPhonePush({ url: 'https://ntfy.sh/hoprig-topic', format: 'ntfy', events: ['waiting', 'attention', 'waiting'] }), { url: 'https://ntfy.sh/hoprig-topic', format: 'ntfy', events: ['waiting', 'attention'] });
  assert.throws(() => cleanPhonePush({ url: 'file:///etc/passwd' }), /https/);
  assert.throws(() => cleanPhonePush({ url: 'http://push.example/up/abc' }), /must start with https:\/\//, 'a phone takes https only');
  assert.throws(() => cleanPhonePush({ url: 'https://x.example', headers: { A: 'b' } }), /"headers" is not something push takes/, 'a phone sets no headers');
  assert.throws(() => cleanPhonePush({ url: 'https://x.example', events: ['party'] }), /events/);
  assert.throws(() => cleanPhonePush('https://x.example'), /object/);
});

test('what a phone gets: one line, no code, no secret, no sign-in code, cut short; the link as it is', () => {
  const key = ['sk-ant-api03', 'AbCdEfGhIjKlMnOpQrStUvWxYz0123456789'].join('-');
  const ev = { status: 'waiting', session: 'shop', title: 'shop has finished', url: 'https://desk.example/#/s/shop' };
  assert.equal(phoneEvent({ ...ev, message: 'Done.\n```js\nconst a = 1;\n```' }).message, 'Done.');
  assert.equal(phoneEvent({ ...ev, message: '```\nrm -rf build\n```\nThe tests pass.' }).message, 'The tests pass.', 'a fenced block goes whole');
  assert.equal(phoneEvent({ ...ev, message: 'I changed `cart.total()` in the cart.' }).message, 'I changed … in the cart.');
  assert.doesNotMatch(phoneEvent({ ...ev, message: `Set the key ${key} in the file.` }).message, /AbCdEfGh/);
  assert.equal(phoneEvent({ ...ev, message: 'Open https://desk.example/#link=abcdef123456 now' }).message.includes('abcdef123456'), false);
  const long = phoneEvent({ ...ev, message: 'word '.repeat(80) }).message;
  assert.ok(long.length <= PHONE_LINE_MAX && long.endsWith('…'), long);
  assert.equal(phoneEvent(ev).url, ev.url);
  const link = phoneEvent({ status: 'link', force: true, title: 'New public link for this dashboard', message: 'https://a-b.trycloudflare.com', url: 'https://a-b.trycloudflare.com' });
  assert.equal(link.message, 'https://a-b.trycloudflare.com', 'the new address is the message of a link push');
});

test('one event reaches the owner and each phone whose events hold it; his headers stay his; force reaches all', async () => {
  const r = await receivers(3);
  try {
    const [own, ph1, ph2] = r.urls;
    const phones = [
      { id: 'aaaaaaaaaaaa', name: 'Pixel 8', push: { url: ph1, format: 'json', events: ['attention'] } },
      { id: 'bbbbbbbbbbbb', name: 'iPhone', push: { url: ph2, format: 'ntfy', events: ['waiting'] } },
    ];
    const cfg = { url: own, format: 'json', headers: { Authorization: ['Bearer', 'own-receiver-token'].join(' ') } };
    const ev = { status: 'attention', session: 'shop', title: 'shop needs your OK', message: 'May I run `npm test`?', url: 'https://desk.example/#/s/shop' };
    const out = await sendNotification(cfg, ev, { phones, log: () => {} });
    assert.equal(out.sent, true);
    assert.deepEqual(out.phones, [{ id: 'aaaaaaaaaaaa', sent: true, status: 200 }]);
    assert.equal(r.got[0].length, 1, 'the owner');
    assert.equal(r.got[1].length, 1, 'the phone that takes "attention"');
    assert.equal(r.got[2].length, 0, 'the phone that takes only "waiting"');
    assert.equal(JSON.parse(r.got[0][0].body).message, 'May I run `npm test`?', 'the owner gets the line as before');
    const body = JSON.parse(r.got[1][0].body);
    assert.deepEqual(body, { title: 'shop needs your OK', message: 'May I run …?', session: 'shop', status: 'attention', url: 'https://desk.example/#/s/shop' });
    assert.equal(r.got[1][0].headers.authorization, undefined, 'his token never goes to a phone');
    assert.equal(r.got[0][0].headers.authorization, cfg.headers.Authorization);

    // A forced event (a test, the keeper, a new public link) goes to every phone; an ntfy phone reads the Title.
    await sendNotification(null, { force: true, status: 'automation', session: 'work', title: 'Work: 1 waits for you', message: 'Cart fix', url: '' }, { phones, log: () => {} });
    assert.equal(r.got[0].length, 1, 'no address of his: not sent there');
    assert.equal(r.got[1].length, 2);
    assert.equal(r.got[2].length, 1);
    assert.equal(r.got[2][0].headers.title, 'Work: 1 waits for you');
    assert.equal(r.got[2][0].body, 'Cart fix');

    // Work's messages (force 'own'): his own address takes them whatever its events (he chose them item by item);
    // each phone keeps its own events (last review of 0.5.0, should-fix 3).
    const work = { force: 'own', status: 'automation', session: 'work', title: 'Done: Cart fix', message: 'Cart fix', url: '' };
    const auto = { id: 'cccccccccccc', name: 'Tablet', push: { url: ph1, format: 'json' } };
    const w = await sendNotification({ ...cfg, events: ['limit'] }, work, { phones: [...phones, auto], log: () => {} });
    assert.equal(w.sent, true);
    assert.equal(r.got[0].length, 2, 'his address');
    assert.deepEqual(w.phones.map((p) => p.id), ['cccccccccccc'], 'only the phone whose events (the default) hold "automation"');
    assert.deepEqual([phoneTakes(phones[0], 'automation'), phoneTakes(auto, 'automation'), phoneTakes(phones[0], 'automation', true)], [false, true, true]);
    const none = await sendNotification(null, work, { phones, log: () => {} });
    assert.equal(none.sent, false, 'no address of his and no phone that takes it');
    assert.equal(r.got[1].length, 3);
    assert.equal(r.got[2].length, 1);

    // Nothing of his, the only phone fails: not sent, with why.
    r.status[1] = 410;
    const failed = await sendNotification(null, { status: 'attention', session: 's', title: 't' }, { phones: [phones[0]], log: () => {} });
    assert.equal(failed.sent, false);
    assert.match(failed.error, /410/);
    // His fails, a phone takes it: sent (Work's teller then sends it no second time).
    r.status[0] = 500;
    r.status[1] = 200;
    const half = await sendNotification(cfg, ev, { phones, log: () => {} });
    assert.equal(half.sent, true);
    assert.equal(half.error, undefined);
    // No phone and no address: as before.
    assert.deepEqual(await sendNotification(null, ev, { phones: [] }), { sent: false, error: 'no URL set' });
  } finally {
    r.close();
  }
});
