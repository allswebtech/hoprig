// A part of the page's address with a broken percent sign (%E0%A4%A) never stops a page: decodeURIComponent throws
// URIError on it, so every top-level page file decodes an address part through lib.js decodePart (as typed when it is
// broken) or inside a try of its own. With the bare call the AI brain page stopped before it drew its frame, and Tia
// refused every message sent from such an address ("did not get your message: URI malformed").
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

globalThis.location ||= { hash: '', search: '', pathname: '/' };
await import('../chat/fakedom.mjs');
const WEB = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'web');
const BROKEN = '%E0%A4%A';

test('the AI brain page with a broken percent sign in its address draws its frame', async () => {
  const was = globalThis.fetch;
  globalThis.fetch = async () => {
    throw new TypeError('no server in this test');
  };
  try {
    await import('../../web/brain.js');
    const { allPages } = await import('../../web/registry.js');
    const page = allPages().find((p) => p.id === 'brain');
    const frames = [];
    const stop = page.render({ frame: (o) => frames.push(o), connectionBanner: null, sub: BROKEN, query: new URLSearchParams() });
    assert.equal(frames.length, 1, 'the page drew its frame');
    assert.equal(frames[0].back, '#/brain', 'as the page of one item, under its id as typed');
    stop();
  } finally {
    globalThis.fetch = was;
  }
});

test('every decode of an address part in the page files is guarded', () => {
  const bare = [];
  for (const f of fs.readdirSync(WEB).filter((x) => x.endsWith('.js'))) {
    const lines = fs.readFileSync(path.join(WEB, f), 'utf8').split('\n');
    lines.forEach((l, i) => {
      if (!/\bdecodeURIComponent\(/.test(l)) return;
      if (lines.slice(Math.max(0, i - 3), i).some((x) => /\btry \{\s*$/.test(x))) return;
      bare.push(`${f}:${i + 1}`);
    });
  }
  assert.deepEqual(bare, []);
});
