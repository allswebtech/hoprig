// The commands that ask the running dashboard ask it on the address it listens on (takeover.mjs portBase), as the
// keeper does. Before, `hoprig update` (localDashboard), the move to a user (localFacts) asked 127.0.0.1, and the facts
// of set-up and doctor (runningFacts) asked 127.0.0.1 for one on every IPv6 address: a dashboard started with
// `--host <one address>` (or `server.host`) never answered, so `hoprig update` ran the update itself beside the running
// dashboard instead of handing it over, and the move's trial said the user's dashboard "did not answer".
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { scratch } from './helpers.mjs';

const s = scratch();
test.after(s.cleanup);
const { localDashboard } = await import('../../src/setup/selfupdate.mjs');
const { localFacts } = await import('../../src/setup/moveswitch.mjs');
const { runningFacts } = await import('../../src/setup/running.mjs');
const D = await import('../../src/server/dashboardfile.mjs');

const CASES = [['dash.example', 'dash.example'], ['0.0.0.0', '127.0.0.1'], ['::', '[::1]'], ['fd00::5', '[fd00::5]']];
// A dashboard that answers on `asked` only, with its key; anything else is refused.
const answersOn = (asked, key, urls) => async (url, o = {}) => {
  urls.push(url);
  if (new URL(url).host !== `${asked}:4711`) throw Object.assign(new TypeError('fetch failed'), { cause: { code: 'ECONNREFUSED' } });
  assert.equal(o.headers['x-hoprig-local-key'], key);
  return { ok: true, status: 200, json: async () => ({ version: '9.9.9', state: 'its-state', lines: [] }) };
};
const stateWith = (name, host) => {
  const dir = path.join(s.tmp, name);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'dashboard.json'), JSON.stringify({ pid: 1, port: 4711, host, key: 'local-key' }));
  return dir;
};

test('hoprig update hands the update to a dashboard on its own address', async () => {
  for (const [host, asked] of CASES) {
    const urls = [];
    const local = await localDashboard({ state: stateWith(`update-${host.replace(/:/g, '_')}`, host), fetchImpl: answersOn(asked, 'local-key', urls) });
    assert.ok(local, `${host}: the running dashboard is found (asked ${urls.join(', ')})`);
  }
});

test('the move to a user asks the trial and the new service on their own address', async () => {
  for (const [host, asked] of CASES) {
    const urls = [];
    const facts = await localFacts(stateWith(`move-${host.replace(/:/g, '_')}`, host), 4711, { fetch: answersOn(asked, 'local-key', urls) });
    assert.equal(facts?.state, 'its-state', `${host}: it answered (asked ${urls.join(', ')})`);
  }
});

test('set-up and doctor ask the running dashboard on its own address', async () => {
  const real = globalThis.fetch;
  try {
    for (const [host, asked] of CASES) {
      const urls = [];
      D.writeDashboardFile({ host, port: 4711 });
      globalThis.fetch = answersOn(asked, D.localKey(), urls);
      assert.equal((await runningFacts())?.version, '9.9.9', `${host}: its facts (asked ${urls.join(', ')})`);
    }
  } finally {
    globalThis.fetch = real;
    fs.rmSync(D.dashboardFile(), { force: true });
  }
});
