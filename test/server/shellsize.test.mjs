// LBL-6 (DESKTOP-23): the editor's terminal panel doubled its first prompt line at 393 px: POST /api/shells made the
// shell at the backend's default 80 x 24, and the phone's 45 columns then wrapped the prompt already drawn. The route
// takes the panel's cols and rows and makes the shell at that size.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { sandbox } from './helpers.mjs';

const box = sandbox('shellsize');
test.after(() => box.cleanup());
const work = path.join(box.root, 'work');
fs.mkdirSync(work);

const { saveConfig } = await import('../../src/config.mjs');
const { hashPassword } = await import('../../src/server/auth.mjs');
const { createServer } = await import('../../src/server/server.mjs');
saveConfig({ server: { roots: [box.root], passwordHash: await hashPassword('right-password') } });

const made = [];
const backend = {
  kind: 'pty', capabilities: {},
  list: async () => [],
  capture: async () => '',
  create: async (o) => {
    made.push(o);
    return { name: o.name, id: `pty-${made.length}` };
  },
};

test('LBL-6: a shell is made at the size the page sends; no size or a bad one leaves the default', async () => {
  const app = createServer({ backend, watch: false });
  const { port } = await app.listen(0, '127.0.0.1');
  const base = `http://127.0.0.1:${port}`;
  try {
    const login = await fetch(`${base}/api/login`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: base }, body: JSON.stringify({ password: 'right-password' }) });
    const cookie = login.headers.get('set-cookie').split(';')[0];
    const shell = async (body) => {
      const r = await fetch(`${base}/api/shells`, { method: 'POST', headers: { Origin: base, Cookie: cookie, 'Content-Type': 'application/json' }, body: JSON.stringify({ dir: work, ...body }) });
      return { status: r.status, made: made.at(-1) };
    };
    let r = await shell({ cols: 45, rows: 30 });
    assert.equal(r.status, 200);
    assert.equal(r.made.cols, 45);
    assert.equal(r.made.rows, 30);
    r = await shell({});
    assert.equal(r.status, 200);
    assert.equal(r.made.cols, undefined, 'the backend default');
    assert.equal(r.made.rows, undefined);
    for (const bad of [{ cols: 0, rows: 30 }, { cols: 45.5, rows: 30 }, { cols: '45', rows: 30 }, { cols: 9999, rows: 30 }, { cols: 45 }]) {
      assert.equal((await shell(bad)).status, 400, JSON.stringify(bad));
    }
  } finally {
    await app.close();
  }
});

// The editor's panel sends the size its terminal will have (web/editor/terminal.js panelSize): 393 px wide at the
// phone's 13 px font is about 45 columns, as the session page's terminal fits it.
test('LBL-6: the editor panel works out its terminal size from its box; no box size, no size', async () => {
  globalThis.innerWidth = 393;
  globalThis.localStorage = { getItem: () => null, setItem: () => {}, removeItem: () => {} };
  globalThis.sessionStorage = globalThis.localStorage;
  globalThis.document = globalThis.document || { createElement: () => ({ getContext: () => null, setAttribute() {}, append() {}, classList: { add() {}, remove() {}, toggle() {} }, style: {}, dataset: {} }), createElementNS: () => ({ setAttribute() {} }), createTextNode: (t) => ({ t }), addEventListener: () => {}, getElementById: () => null, documentElement: { classList: { add() {}, toggle() {} } } };
  globalThis.matchMedia = globalThis.matchMedia || (() => ({ matches: false, addEventListener() {} }));
  globalThis.addEventListener = globalThis.addEventListener || (() => {});
  globalThis.location = globalThis.location || { hash: '', pathname: '/', origin: 'http://x' };
  const { panelSize } = await import('../../web/editor/terminal.js');
  const box = (width, height) => ({ getBoundingClientRect: () => ({ width, height }) });
  assert.deepEqual(panelSize(box(393, 300), { font: 13, measure: () => 7.8 }), { cols: 48, rows: 20 });
  assert.equal(panelSize(box(0, 0), { font: 13, measure: () => 7.8 }), null, 'a hidden panel has no size yet');
  assert.deepEqual(panelSize(box(99999, 99999), { font: 13, measure: () => 7.8 }), { cols: 500, rows: 200 });
});
