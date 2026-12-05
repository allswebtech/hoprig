// The panel's Connectors: the MCP servers Claude Code names when a session starts (claude-parse.mjs), kept with the
// chat's state, and drawn while it runs as one row "N connected" that opens to each by name with its state; not
// known, or the coding tool not running: no row.
import assert from 'node:assert/strict';
import test from 'node:test';
import { byClass, texts } from './fakedom.mjs';
import * as P from './protocol.mjs';

test('the start line names the MCP servers: kept by name and state, nothing else of them', () => {
  const ev = P.parseLines([{ type: 'system', subtype: 'init', session_id: 's', model: 'm', tools: [], mcp_servers: [{ name: 'tickets', status: 'connected', secret: 'x' }, { name: 'docs', status: 'failed' }, { status: 'connected' }] }]);
  assert.deepEqual(ev.find((e) => e.kind === 'session').mcp, [{ name: 'tickets', status: 'connected' }, { name: 'docs', status: 'failed' }]);
  assert.deepEqual(P.parseLines([{ type: 'system', subtype: 'init', session_id: 's', tools: [] }]).find((e) => e.kind === 'session').mcp, []);
});

test('one row "N connected" while the coding tool runs, opened each by name with its state; none known: no row', async () => {
  const mm = globalThis.matchMedia;
  globalThis.matchMedia = () => ({ matches: true, addEventListener() {}, removeEventListener() {} });
  const realFetch = globalThis.fetch;
  globalThis.fetch = async () => ({ status: 200, ok: true, json: async () => ({ git: false }) });
  try {
    const R = await import('../../web/chat/rail.js');
    assert.equal(R.connectorWords([{ status: 'connected' }, { status: 'failed' }]), '1 connected');
    assert.equal(R.connectorWords([{ status: 'failed' }]), '1 not connected');
    const rail = R.createRail({ A: '/api/chats/x', view: () => 'normal', computer: () => 'This one' });
    const v = { cwd: '/w/a', status: 'waiting', engine: { id: 'claude', capabilities: {} }, usage: {} };
    rail.paint(v);
    const card = byClass(rail.el, 'chat-conn')[0];
    assert.ok(card.hidden, 'not known: no row');
    const two = [{ name: 'tickets', status: 'connected' }, { name: 'docs', status: 'failed' }];
    rail.paint({ ...v, connectors: two });
    assert.ok(card.hidden, 'the coding tool does not run: the states of its last start are old, no row');
    rail.paint({ ...v, running: true, connectors: two });
    assert.ok(!card.hidden);
    assert.equal(texts(card.children[0]).join(''), 'Connectors1 connected');
    assert.deepEqual(byClass(card, 'chat-conn-list')[0].children.map((li) => texts(li).join('|')), ['tickets|Connected', 'docs|Failed']);
    assert.ok(byClass(card, 'is-failed').length === 1, 'a failed one in red');
    // K13: each name opens its sheet on the Connectors page, with the chat named (so the sheet offers "Turn off in this chat").
    const names = byClass(card, 'chat-env-text');
    assert.deepEqual(names.map((n) => [n.tag, n.attrs.href]), [['a', '#/connectors/c/tickets?project=%2Fw%2Fa&chat=x'], ['a', '#/connectors/c/docs?project=%2Fw%2Fa&chat=x']]);
  } finally {
    globalThis.matchMedia = mm;
    globalThis.fetch = realFetch;
  }
});
