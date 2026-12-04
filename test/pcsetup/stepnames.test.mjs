// G11 (fresh-install look, 2 Dec 2026): the job card names each step of an install by its words (src/pcsetup/
// feature.mjs: a step's `why`, else "install <items>"). The steps that add GitHub's package list had no words of their
// own, so the card said "install gh" while it downloaded the signing key, set its mode or refreshed the lists. Every
// step that is not the install itself now says what it does.
import assert from 'node:assert/strict';
import test from 'node:test';
import { KITS, buildPlan } from '../../src/pcsetup/kits.mjs';

const ghMissing = { github: KITS.find((k) => k.id === 'github').items.map((i) => ({ id: i.id, state: i.id === 'gh' ? 'missing' : 'ok' })) };
const linux = (pm, over = {}) => ({ platform: 'linux', pm, root: false, user: 'dev', arch: 'arm64', tmp: '/tmp', dnf5: false, ...over });
// The label the job card shows (feature.mjs, onStep).
const label = (s) => s.why || (s.items && s.items.length ? `install ${s.items.join(', ')}` : 'install');
const installsGh = (s) => s.argv.at(-1) === 'gh' && s.argv.includes('install');

for (const [name, sys] of [['apt', linux('apt')], ['dnf5', linux('dnf', { dnf5: true })], ['dnf', linux('dnf')], ['zypper', linux('zypper')]]) {
  test(`G11 ${name}: only the step that installs gh is called install gh; the others say what they do`, () => {
    const steps = buildPlan(['github'], ghMissing, sys).steps;
    assert.ok(steps.some(installsGh), 'the plan installs gh');
    for (const s of steps) {
      if (installsGh(s)) assert.equal(label(s), 'install gh');
      else assert.doesNotMatch(label(s), /^install gh$/, `${s.argv.join(' ')} is not the install of gh`);
    }
  });
}

test('G11 apt: the words of each step of GitHub\'s package list', () => {
  const steps = buildPlan(['github'], ghMissing, linux('apt')).steps.filter((s) => s.items && s.items.includes('gh'));
  assert.deepEqual(steps.map(label), [
    'make the folder for GitHub\'s signing key',
    'download GitHub\'s package signing key',
    'let the package manager read that key',
    'add GitHub\'s package list',
    'refresh the package lists',
    'install gh',
  ]);
});
