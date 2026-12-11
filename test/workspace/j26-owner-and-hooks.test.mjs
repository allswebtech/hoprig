// Two small mends of the workspace: the page's two reads of this computer's workspace (which computer has what, and the
// owner's brains on GitHub) are the owner's only, as every other workspace route is (Tia's token is refused there); and
// on Windows the empty hooks folder of the in-step look (instep.mjs noHooks) is removed when its process ends, so the
// temporary folder does not gain one per process.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { sandbox } from '../server/helpers.mjs';

const box = sandbox('j26');
test.after(() => box.cleanup());
const { workspaceFeature } = await import('../../src/workspace/feature.mjs');

test('the computers and the brains on GitHub are read for the owner only: Tia\'s token is refused', async () => {
  fs.mkdirSync(path.join(box.workspace, 'ai_brain'), { recursive: true });
  const f = workspaceFeature({ config: () => ({}), readJson: async (req) => req.body, caller: () => 'page' }, { dir: box.workspace, projectsDir: () => path.join(box.workspace, 'projects'), gitState: async () => ({ gh: { signedIn: false } }) });
  const call = async (url, headers) => {
    const route = f.routes.find(([m, re]) => m === 'GET' && re.test(url));
    assert.ok(route, url);
    try {
      return { status: 200, json: await route[2]({ headers }, null, new URLSearchParams()) };
    } catch (e) {
      return { status: e.status || 500, message: e.message };
    }
  };
  for (const url of ['/api/workspace/computers', '/api/workspace/git/brains']) {
    const tia = await call(url, { authorization: 'Bearer tia_0123456789abcdef' });
    assert.equal(tia.status, 403, `${url}: ${tia.message || JSON.stringify(tia.json)}`);
    assert.match(tia.message, /owner's only/);
    assert.equal((await call(url, {})).status, 200, `${url} for the owner's page`);
  }
});

test('Windows: the empty hooks folder of the look is gone when its process ends', () => {
  const tmp = path.join(box.root, 'tmp');
  fs.mkdirSync(tmp);
  const mod = new URL('../../src/workspace/instep.mjs', import.meta.url).href;
  // Windows' answer to process.platform in a process of its own; os.tmpdir() reads TMPDIR (TEMP and TMP on Windows itself).
  const code = `Object.defineProperty(process, 'platform', { value: 'win32' });
const { noHooks } = await import(${JSON.stringify(mod)});
const a = noHooks(), b = noHooks();
const dir = a[1].slice('core.hooksPath='.length);
if (a[1] !== b[1] || !(await import('node:fs')).existsSync(dir)) process.exit(3);
process.stdout.write(dir);`;
  const dir = execFileSync(process.execPath, ['--input-type=module', '-e', code], { env: { ...process.env, TMPDIR: tmp, TEMP: tmp, TMP: tmp }, encoding: 'utf8' });
  assert.ok(dir.includes('hoprig-nohooks-'), dir);
  assert.deepEqual(fs.readdirSync(tmp), [], 'nothing left in the temporary folder');
});
