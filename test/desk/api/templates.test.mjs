// An API number's approved templates (src/desk/api/templates.mjs): read from Meta (a fake Graph on 127.0.0.1), only
// approved ones whose parts Desk can fill (a text header or none, no media, no button with a variable), their
// parameters counted (positional {{1}} and named {{name}}), and the template part of a send built from them.
import assert from 'node:assert/strict';
import { test } from 'node:test';

const T = await import('../../../src/desk/api/templates.mjs');
const { graphClient } = await import('../../../src/desk/api/graph.mjs');
const { checkShape } = await import('../../../src/desk/shape.mjs');
const { RECORDS } = await import('../../../src/desk/transport.mjs');
const F = await import('./fixtures/meta.mjs');
const { fakeGraph, TEMPLATES } = await import('./fakegraph.mjs');

const g = await fakeGraph();
test.after(() => g.close());
const graph = graphClient({ token: F.TOKEN, appSecret: F.APP_SECRET, base: g.base });

test('templates: only the approved ones Inbox can fill, as Template records', async () => {
  const list = (await T.approvedTemplates(graph, F.WABA_ID)).map(T.recordOf);
  for (const t of list) checkShape(RECORDS.Template, t, 'template', RECORDS);
  assert.deepEqual(list.map((t) => [t.name, t.language, t.category, t.params]), [
    ['hello_world', 'en_US', 'utility', 0],
    ['order_ready', 'en', 'utility', 2],
    ['offer_named', 'hi', 'marketing', 2],
    ['login_code', 'en', 'authentication', 1],
  ]);
  assert.equal(list[0].text, 'Hello World\nWelcome and congratulations!!');
  assert.equal(list[1].text, 'Hi {{1}}, your order {{2}} is ready.');
  const call = g.calls.find((c) => c.path.endsWith('/message_templates'));
  assert.equal(call.query.status, 'APPROVED');
});

test('templates: pages are followed, a business id that is missing gives none', async () => {
  const many = Array.from({ length: 3 }, (_, i) => ({ ...TEMPLATES[0], id: `p${i}`, name: `page_${i}` }));
  let n = 0;
  const pager = {
    get: async (path, query) => {
      n += 1;
      const at = Number(query.after || 0);
      return { data: [many[at]], ...(at + 1 < many.length ? { paging: { cursors: { after: String(at + 1) }, next: 'x' } } : {}) };
    },
  };
  assert.deepEqual((await T.approvedTemplates(pager, F.WABA_ID)).map((t) => t.name), ['page_0', 'page_1', 'page_2']);
  assert.equal(n, 3);
  assert.deepEqual(await T.approvedTemplates(pager, null), []);
});

test('templates: the parameters of a send, positional and named, checked against the count', () => {
  const byName = Object.fromEntries(TEMPLATES.map((t) => [t.name, t]));
  assert.deepEqual(T.sendPart(byName.hello_world, []), { name: 'hello_world', language: { code: 'en_US' } });
  assert.deepEqual(T.sendPart(byName.order_ready, ['Ravi', 'A-12']), {
    name: 'order_ready',
    language: { code: 'en' },
    components: [{ type: 'body', parameters: [{ type: 'text', text: 'Ravi' }, { type: 'text', text: 'A-12' }] }],
  });
  assert.deepEqual(T.sendPart(byName.offer_named, ['Ravi', '10% off']), {
    name: 'offer_named',
    language: { code: 'hi' },
    components: [{ type: 'body', parameters: [{ type: 'text', parameter_name: 'name', text: 'Ravi' }, { type: 'text', parameter_name: 'offer', text: '10% off' }] }],
  });
  const header = { name: 'h', language: 'en', status: 'APPROVED', category: 'UTILITY', components: [{ type: 'HEADER', format: 'TEXT', text: 'Order {{1}}' }, { type: 'BODY', text: 'Dear {{1}}' }] };
  assert.equal(T.recordOf(header).params, 2);
  assert.deepEqual(T.sendPart(header, ['A-12', 'Ravi']).components, [
    { type: 'header', parameters: [{ type: 'text', text: 'A-12' }] },
    { type: 'body', parameters: [{ type: 'text', text: 'Ravi' }] },
  ]);
  assert.throws(() => T.sendPart(byName.order_ready, ['only one']), /2 values/);
  assert.throws(() => T.sendPart(byName.hello_world, ['extra']), /0 values/);
  assert.throws(() => T.sendPart(byName.order_ready, ['', 'x']), /empty/);
});

test('templates: a template Inbox cannot fill is left out (media header, a button with a variable, not approved)', () => {
  assert.equal(T.recordOf(TEMPLATES.find((t) => t.name === 'with_picture')), null);
  assert.equal(T.recordOf(TEMPLATES.find((t) => t.name === 'still_pending')), null);
  const button = { name: 'b', language: 'en', status: 'APPROVED', category: 'UTILITY', components: [{ type: 'BODY', text: 'Hi' }, { type: 'BUTTONS', buttons: [{ type: 'URL', text: 'Open', url: 'https://example.com/{{1}}' }] }] };
  assert.equal(T.recordOf(button), null);
  const plainButton = { ...button, components: [{ type: 'BODY', text: 'Hi' }, { type: 'BUTTONS', buttons: [{ type: 'QUICK_REPLY', text: 'Yes' }] }] };
  assert.equal(T.recordOf(plainButton).params, 0);
  for (const bad of [null, {}, { name: 'x' }, { name: 'has space', language: 'en', status: 'APPROVED', category: 'UTILITY', components: [] }, { name: 'x', language: 'en', status: 'APPROVED', category: 'OTHER', components: [] }]) {
    assert.equal(T.recordOf(bad), null, JSON.stringify(bad));
  }
});
