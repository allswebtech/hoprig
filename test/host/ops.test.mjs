// The operations as data (src/host/ops/*.json, made by tools/host-ops.mjs from cPanel's own spec) and one call of
// each (src/host/ops.mjs): only the slice, reads only where the spec says read, the query checked, the answer
// unwrapped in each of the panel's shapes.
import assert from 'node:assert/strict';
import test from 'node:test';
import { SLICE, buildOps, exampleOf } from '../../tools/host-ops.mjs';
import { callOp, opsOf, parseAnswer, pathOf, queryOf } from '../../src/host/ops.mjs';
import { TOKEN, fixtures, startPanel } from './fakepanel.mjs';

test('the data holds exactly the slice of the generator, from spec 11.140, with no key-shaped value', () => {
  for (const panel of ['cpanel', 'whm']) {
    const d = opsOf(panel);
    assert.equal(d.spec.version, '11.140.0.0');
    assert.match(d.spec.source, /^https:\/\/api\.docs\.cpanel\.net\/_spec\/specifications\/(cpanel|whm)\.openapi\.json$/);
    const hand = panel === 'cpanel' ? ['cron', 'cron-add', 'cron-remove'] : [];
    assert.deepEqual(Object.keys(d.ops).sort(), [...Object.keys(SLICE[panel]), ...hand].sort());
    for (const [id, op] of Object.entries(d.ops)) {
      assert.ok(['read', 'link', 'through', 'change'].includes(op.kind), `${panel} ${id}: ${op.kind}`);
      // A change is sent as a POST (its values in the body), and only a line the spec marks as a change is one.
      if (op.kind === 'change') assert.equal(op.method, 'POST', `${panel} ${id}`);
      if (!id.startsWith('cron')) assert.equal(op.call, SLICE[panel][id][0].slice(1));
    }
    const values = (v) => (Array.isArray(v) ? v.flatMap(values) : v && typeof v === 'object' ? Object.values(v).flatMap(values) : [v]);
    for (const v of values(fixtures(panel))) assert.doesNotMatch(String(v), /[A-Za-z0-9+/=_-]{32,}|-----BEGIN/, `${panel} fixtures hold no key-shaped value`);
  }
  // The one change the read half needs (a token at link) is kind link, never read.
  assert.equal(opsOf('cpanel').ops['make-token'].kind, 'link');
});

test('the generator refuses a line the spec does not back, and never copies a sensitive example', () => {
  const spec = { paths: {
    '/A/read': { get: { 'x-readonly': true, summary: 'A read', parameters: [{ in: 'query', name: 'n', required: true, schema: { type: 'integer' } }],
      responses: { 200: { content: { 'application/json': { schema: { properties: { result: { properties: { data: { type: 'array', items: { properties: { x: { type: 'string', example: 'one' } } } } } } } } } } } } } },
    '/A/write': { get: { 'x-readonly': false, summary: 'A change' } },
    '/A/secret': { get: { 'x-readonly': true, responses: { 200: { content: { 'application/json': { schema: { properties: { result: { properties: { data: { properties: { token: { type: 'string', 'x-sensitive': true, example: 'ABCDEF' } } } } } } } } } } } } },
  } };
  const { ops, examples } = buildOps(spec, 'cpanel', { r: ['/A/read', 'read'], s: ['/A/secret', 'read'] });
  assert.deepEqual(ops.r.params, { n: { type: 'integer', required: true } });
  assert.deepEqual(ops.r.fields, ['x']);
  assert.deepEqual(examples.r, [{ x: 'one' }]);
  assert.deepEqual(examples.s, { token: 'example-sensitive-value' });
  assert.throws(() => buildOps(spec, 'cpanel', { w: ['/A/write', 'read'] }), /marked as a change/);
  assert.throws(() => buildOps(spec, 'cpanel', { w: ['/A/read', 'change'] }), /not marked as a change/);
  assert.equal(buildOps(spec, 'cpanel', { w: ['/A/write', 'change'] }).ops.w.method, 'POST');
  assert.throws(() => buildOps(spec, 'cpanel', { m: ['/A/missing', 'read'] }), /not in the spec/);
  assert.equal(exampleOf({ type: 'string', example: 'x'.repeat(40) }), 'example-long-value');
});

test('a query takes only the spec\'s names, of their type; a required one must be there', () => {
  const op = { call: 'X/y', params: { n: { type: 'integer', required: true }, e: { type: 'integer', enum: [0, 1] }, s: { type: 'string', maxLength: 5 } } };
  assert.deepEqual(queryOf(op, { n: 3, e: 1, s: 'abc' }), { n: '3', e: '1', s: 'abc' });
  assert.throws(() => queryOf(op, {}), /needs n/);
  assert.throws(() => queryOf(op, { n: 'x' }), /whole number/);
  assert.throws(() => queryOf(op, { n: 1, e: 2 }), /one of 0, 1/);
  assert.throws(() => queryOf(op, { n: 1, s: 'abcdef' }), /5 characters/);
  assert.throws(() => queryOf(op, { n: 1, s: 'a\nb' }), /one line/);
  assert.throws(() => queryOf(op, { n: 1, other: 1 }), /no parameter other/);
});

test('each kind of call has its address: UAPI, API 2, WHM API 1, and a cPanel read through WHM', () => {
  const cp = { panel: 'cpanel', user: 'bob' };
  const whm = { panel: 'whm', user: 'root' };
  const c = opsOf('cpanel').ops;
  assert.equal(pathOf(cp, c.shell, {}), '/execute/SSH/get_shell');
  assert.equal(pathOf(cp, c.php, { vhost: 'example.com' }), '/execute/LangPHP/php_get_vhost_versions?vhost=example.com');
  assert.equal(pathOf(cp, c.cron, {}), '/json-api/cpanel?cpanel_jsonapi_user=bob&cpanel_jsonapi_apiversion=2&cpanel_jsonapi_module=Cron&cpanel_jsonapi_func=listcron');
  assert.equal(pathOf(whm, opsOf('whm').ops.version, {}), '/json-api/version?api.version=1');
  assert.equal(pathOf(whm, c.disk, {}, 'bob'), '/json-api/uapi_cpanel?api.version=1&cpanel.user=bob&cpanel.module=Quota&cpanel.function=get_quota_info');
  assert.match(pathOf(whm, c.cron, {}, 'bob'), /^\/json-api\/cpanel\?cpanel_jsonapi_user=bob&cpanel_jsonapi_apiversion=2/);
});

test('answers: a refused token and a page say the next step; panel errors come back as plain lines', () => {
  const cp = { panel: 'cpanel', user: 'bob' };
  const op = opsOf('cpanel').ops.disk;
  assert.throws(() => parseAnswer(cp, op, { status: 401, body: '' }), (e) => e.code === 'token-refused' && /Manage API Tokens/.test(e.message));
  assert.throws(() => parseAnswer(cp, op, { status: 200, body: '<html>' }), (e) => e.code === 'not-api');
  assert.deepEqual(parseAnswer(cp, op, { status: 200, body: JSON.stringify({ status: 0, errors: ['You do not have\nthe feature\u0007 "x".'] }) }),
    { ok: false, data: null, errors: ['You do not have the feature "x".'], warnings: [] });
  // The shape the spec documents (apiversion, func, module, result) is unwrapped as well.
  assert.deepEqual(parseAnswer(cp, op, { status: 200, body: JSON.stringify({ apiversion: 3, result: { status: 1, data: { megabytes_used: 5 } } }) }).data, { megabytes_used: 5 });
});

test('against a made-up panel: every read of the slice answers, a link operation is refused on the read path', async () => {
  const p = await startPanel({ trusted: true, fail: { postgres: ['The PostgreSQL feature is not enabled.'] } });
  const link = { panel: 'cpanel', user: 'bob', host: '127.0.0.1', port: p.port };
  try {
    for (const [id, op] of Object.entries(opsOf('cpanel').ops)) {
      if (op.kind !== 'read') continue;
      const r = await callOp(link, id, id === 'php' ? { vhost: 'example.com' } : {}, { token: TOKEN, ca: p.ca });
      assert.equal(r.ok, id !== 'postgres', id);
    }
    assert.ok(p.requests.every((r) => r.auth === `cpanel bob:${TOKEN}`));
    const n = p.requests.length;
    await assert.rejects(callOp(link, 'make-token', { name: 'x' }, { token: TOKEN, ca: p.ca }), (e) => e.code === 'kind');
    assert.equal(p.requests.length, n, 'nothing was sent');
  } finally {
    await p.close();
  }
});

test('a WHM link reads its own functions and runs cPanel reads as one account', async () => {
  const p = await startPanel({ panel: 'whm', user: 'root', trusted: true });
  const link = { panel: 'whm', user: 'root', host: '127.0.0.1', port: p.port };
  try {
    assert.deepEqual((await callOp(link, 'version', {}, { token: TOKEN, ca: p.ca })).data, { version: '11.88.0.9999' });
    const disk = await callOp(link, 'disk', {}, { token: TOKEN, ca: p.ca, as: 'bob' });
    assert.equal(disk.ok, true);
    assert.equal(typeof disk.data.megabytes_used, 'number');
    assert.equal((await callOp(link, 'cron', {}, { token: TOKEN, ca: p.ca, as: 'bob' })).ok, true);
    assert.ok(p.requests.every((r) => r.auth === `whm root:${TOKEN}`));
    await assert.rejects(callOp(link, 'uapi', {}, { token: TOKEN, ca: p.ca }), (e) => e.code === 'kind');
  } finally {
    await p.close();
  }
});

test('a change is refused on the read path; on the change path it is a POST with every value in its body, none in the address', async () => {
  const p = await startPanel({ trusted: true });
  const link = { panel: 'cpanel', user: 'bob', host: '127.0.0.1', port: p.port };
  // A password of the test's own, made of two joined strings: no key-shaped value stands in the test.
  const pw = ['Pass', 'Word4Test'].join('');
  try {
    await assert.rejects(callOp(link, 'db-user', { name: 'bob_app', password: pw }, { token: TOKEN, ca: p.ca }), (e) => e.code === 'kind');
    assert.equal(p.requests.length, 0, 'nothing was sent');
    const r = await callOp(link, 'db-user', { name: 'bob_app', password: pw }, { token: TOKEN, ca: p.ca, kinds: ['change'] });
    assert.equal(r.ok, true);
    const q = p.requests.at(-1);
    assert.equal(q.method, 'POST');
    assert.equal(q.inAddress, '/execute/Mysql/create_user');
    assert.deepEqual(q.form, { name: 'bob_app', password: pw });
    // API 2 too: the crontab line goes in the body.
    const c = await callOp(link, 'cron-add', { command: 'php cron.php', minute: '0', hour: '*', day: '*', month: '*', weekday: '*' }, { token: TOKEN, ca: p.ca, kinds: ['change'] });
    assert.equal(c.ok, true);
    assert.equal(p.requests.at(-1).inAddress, '/json-api/cpanel');
    assert.equal(p.requests.at(-1).form.cpanel_jsonapi_func, 'add_line');
    // A fixed value of the slice is sent whatever the caller gives (the backup takes the home folder).
    await callOp(link, 'backup', {}, { token: TOKEN, ca: p.ca, kinds: ['change'] });
    assert.equal(p.requests.at(-1).form.homedir, 'include');
    // Through WHM only reads go to an account.
    await assert.rejects(callOp({ ...link, panel: 'whm' }, 'db-user', { name: 'x', password: pw }, { token: TOKEN, ca: p.ca, kinds: ['change'], as: 'bob' }), (e) => e.code === 'kind');
  } finally {
    await p.close();
  }
});
