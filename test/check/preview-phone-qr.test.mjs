// On my phone: POST /api/preview/phone answers the link AND the rows of its QR code (the sheet draws the code from
// them), only for an address a phone can reach (https), never for one of this computer.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { sandbox } from '../server/helpers.mjs';

const box = sandbox('preview-phone-qr');
test.after(() => box.cleanup());
const { checkFeature } = await import('../../src/check/feature.mjs');
const V = await import('../preview/fixtures/views.mjs');
const shop = path.join(box.root, 'shop');
fs.mkdirSync(shop);
fs.writeFileSync(path.join(shop, 'package.json'), JSON.stringify({ scripts: { dev: 'node server.js' } }));
let url = V.PHONE.url;
const units = { view: () => V.VIEWS.live, phone: async () => ({ url, until: null }), list: () => [], portOf: () => null };
const f = checkFeature({ caller: () => 'page', authed: () => true, readJson: async (req) => req.body }, { chat: { recordOf: () => ({ cwd: shop }) }, units, dir: () => path.join(box.state, 'checks') });
const phone = () => f.routes.find(([m, re]) => m === 'POST' && re.test('/api/preview/phone'))[2]({ url: '/api/preview/phone', headers: { host: 'localhost:7433' }, body: { chat: 'c1' } });

test('the phone answer carries the QR rows of a public link, and none for a local one', async () => {
  const a = await phone();
  assert.equal(a.url, V.PHONE.url);
  assert.ok(Array.isArray(a.qr) && a.qr.length > 20 && a.qr.every((r) => typeof r === 'string' && r.length === a.qr.length), 'square rows');
  url = 'http://127.0.0.1:7441/';
  assert.equal((await phone()).qr, null);
});
