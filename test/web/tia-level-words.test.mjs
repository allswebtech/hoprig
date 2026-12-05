// Tia's third level is named "On her own" wherever a person reads it (the key stays handsoff): on her settings, the
// line under her title, the Settings list and her Activity. "Hands off" then names only the Hands-off page, which
// answers the questions a coding tool marks as recommended; the walk holds that for web/, docs/ and the README.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { texts } from '../chat/fakedom.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
globalThis.localStorage = { getItem: () => null, setItem() {}, removeItem() {} };
globalThis.location ??= { hash: '', pathname: '/', search: '' };
globalThis.fetch = async () => ({ ok: true, status: 200, headers: { get: () => 'application/json' }, json: async () => ({ settings: { enabled: true, level: 'handsoff' } }) });
const tia = await import('../../web/tia.js');
const { activityWords } = await import('../../web/tiaactivity.js');
const { registeredSettingsPages } = await import('../../web/registry.js');

test('her three levels are Ask me, Do the work and On her own; the key handsoff stays', () => {
  assert.deepEqual(tia.LEVEL_NAMES, { ask: 'Ask me', work: 'Do the work', handsoff: 'On her own' });
  const src = fs.readFileSync(path.join(ROOT, 'web/tia.js'), 'utf8');
  assert.match(src, /handsoff: \['On her own', v\.help\.levelHandsoff\]/, 'the level buttons say the same name');
});

test('the line under her title, the Settings list and her Activity say On her own', async () => {
  const words = texts(tia.kindLine({ ok: true, level: 'handsoff', cap: 2, spent: 0 })).join('').replace(/\s+/g, ' ').trim();
  assert.equal(words, 'AI agent On her own · $0 of $2.00 paid use today');
  assert.equal(await registeredSettingsPages().find((p) => p.id === 'tia').summary(), 'On · on her own');
  const p = { provider: (n) => n, computer: (n) => n };
  assert.equal(activityWords({ tool: 'tia_settings', input: { level: 'handsoff' } }, p).detail, 'how far she may go: On her own');
  assert.match(tia.SUBTITLE, /unless you chose On her own with a daily limit for it/);
});

const files = (dir) => fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true }).flatMap((d) => (d.isDirectory()
  ? (d.name === 'vendor' ? [] : files(`${dir}/${d.name}`)) : /\.(js|md|html)$/.test(d.name) ? [`${dir}/${d.name}`] : []));

test('"Hands off" names nothing but the Hands-off page in web/, docs/ and the README', () => {
  const found = [];
  for (const f of [...files('web'), ...files('docs'), 'README.md']) {
    const lines = fs.readFileSync(path.join(ROOT, f), 'utf8').split('\n');
    lines.forEach((l, i) => {
      // A name split over two lines ("**Hands" and "off**") counts as well.
      const two = `${l} ${(lines[i + 1] || '').trimStart()}`;
      if (/\bHands off\b/i.test(l) || (/\bHands\s*$/.test(l) && /^\s*off\b/.test(lines[i + 1] || '')) || /\bHands\*\*\s*$/.test(two)) found.push(`${f}:${i + 1}`);
    });
  }
  assert.deepEqual(found, []);
});

test('the product never names her level "Hands off" in words a person reads (src/, comments aside)', () => {
  const walk = (dir) => fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true }).flatMap((d) => (d.isDirectory() ? walk(`${dir}/${d.name}`) : /\.mjs$/.test(d.name) ? [`${dir}/${d.name}`] : []));
  const found = [];
  for (const f of walk('src')) {
    fs.readFileSync(path.join(ROOT, f), 'utf8').split('\n').forEach((l, i) => {
      if (/^\s*(\/\/|\*|\/\*)/.test(l)) return;
      if (/"Hands off"|\bHands off \(/.test(l)) found.push(`${f}:${i + 1}`);
    });
  }
  assert.deepEqual(found, []);
});
