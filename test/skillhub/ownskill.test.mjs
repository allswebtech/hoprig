// Hoprig's own skill is a line of the doctor with a repair. A skills folder that is a link into a folder shared
// between computers holds the bundle another computer's Hoprig put there, under this computer's record of an older
// one: the doctor said "the copy here differs", folded the line away and said everything works, and nothing ever
// refreshed the skill. A copy equal to any bundle an earlier Hoprig shipped is not edited: the doctor brings it to
// this version by itself, through the link. An edited copy, or one the owner went back to with Undo on this computer
// (also under an earlier Hoprig), asks once; the old copy is kept for Undo; a newer Hoprig's copy is left alone.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { gitRepo, sandbox } from './helpers.mjs';

const box = sandbox('ownskill');
test.after(() => box.cleanup());
const hub = await import('../../src/skillhub/hub.mjs');
const store = await import('../../src/skillhub/store.mjs');
const B = await import('../../src/skillhub/bundles.mjs');
const O = await import('../../src/setup/overview.mjs');
const F = await import('../../src/setup/fixes.mjs');
const { PACKAGE_ROOT, packageVersion } = await import('../../src/skillhub/catalog.mjs');

const BUNDLED = path.join(PACKAGE_ROOT, 'templates/skills/hoprig');
const version = packageVersion();
const current = fs.readFileSync(path.join(BUNDLED, 'SKILL.md'), 'utf8');
// An earlier Hoprig's bundle: this one's files, its SKILL.md saying an older version (as every release's does).
const olderMd = current.replace(`version: "${version}"`, 'version: "0.0.9"');
assert.notEqual(olderMd, current);

// The skills folder is a link into a shared folder (the AI brain's skills).
const shared = path.join(box.root, 'brain', 'skills');
const skills = path.join(box.claude, 'skills');
fs.mkdirSync(shared, { recursive: true });
fs.symlinkSync(shared, skills, process.platform === 'win32' ? 'junction' : 'dir');
const installed = path.join(skills, 'hoprig');
const skillText = () => fs.readFileSync(path.join(installed, 'SKILL.md'), 'utf8');

function put(md) {
  fs.rmSync(installed, { recursive: true, force: true });
  fs.cpSync(BUNDLED, installed, { recursive: true });
  fs.writeFileSync(path.join(installed, 'SKILL.md'), md);
  return store.hashFolder(installed);
}
const olderFiles = put(olderMd);
const LIST = { hoprig: { [B.bundleDigest(olderFiles)]: '0.0.9' } };
B.useBundlesForTest(LIST);

// The record an older computer left next to the skills: another bundle's hashes.
const rec = (files) => ({ version: 1, skills: { hoprig: { source: { type: 'bundled', catalogId: 'hoprig', path: 'templates/skills/hoprig', version: '0.0.1' }, license: 'same as Hoprig (bundled)', files, installedAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-02T00:00:00.000Z' } } });
const OLD_RECORD = rec({ 'SKILL.md': 'a'.repeat(64), 'references/commands.md': 'b'.repeat(64) });
const sharedRecord = path.join(shared, '.hoprig-skills.json');

/** A computer whose state folder knows nothing yet (no record, no Undo), the shared folder with `record` and `md`. */
function reset({ md = olderMd, record = OLD_RECORD } = {}) {
  fs.rmSync(store.hubDir(), { recursive: true, force: true });
  fs.rmSync(sharedRecord, { force: true });
  if (record) fs.writeFileSync(sharedRecord, JSON.stringify(record));
  put(md);
}
// The doctor's skills lines as the overview makes them (group, product and repair), without the network.
const lines = async () => F.withRepairs(O.skillChecks(await hub.skillsStatus({ check: false })).map((c) => ({ ...c, group: 'Skills' })));
const ownLine = async () => (await lines()).find((c) => c.id === 'skill-update:hoprig');
const fix = (results, yes = false) => F.runFixes(['skill-hoprig'], { yes, results, ops: {}, sys: {} });

test('a copy equal to an earlier bundle, under an older computer\'s record: not edited, a line of Hoprig\'s, fixed by itself through the link', async () => {
  reset();
  const recordBefore = fs.readFileSync(sharedRecord);
  const [c] = await hub.checkUpdates({}, { only: 'hoprig' });
  assert.equal(c.state, 'update');
  assert.deepEqual(c.edited, [], 'not "the copy here differs"');
  assert.deepEqual(store.listInstalled(store.scopeOf({})).find((s) => s.name === 'hoprig').edited, [], 'nor "edited here" on the Skills page');

  const all = await lines();
  const line = all.find((x) => x.id === 'skill-update:hoprig');
  assert.ok(line, 'the doctor has a line for it, also without the network');
  assert.equal(line.product, 'hoprig');
  assert.equal(F.folded(line), false, 'never folded away');
  assert.match(line.detail, /^the copy here is 0\.0\.9's; this Hoprig brings \d+\.\d+\.\d+'s/);
  assert.deepEqual(F.fixPlan(all).self.map((x) => x.repair.id), ['skill-hoprig'], 'a fix by itself (the doctor, Health, the dashboard\'s own look)');

  const [r] = await fix(all);
  assert.equal(r.ok, true, r.said);
  assert.match(r.said, /from 0\.0\.9 to .*hop skills undo hoprig/);
  assert.equal(fs.readFileSync(path.join(shared, 'hoprig', 'SKILL.md'), 'utf8'), current, 'written through the link into the shared folder');
  assert.ok(fs.lstatSync(skills).isSymbolicLink(), 'the link stays a link');
  assert.deepEqual(fs.readFileSync(sharedRecord), recordBefore, 'the older record in the shared folder is left alone');
  assert.equal(await ownLine(), undefined, 'up to date: no line');
  assert.equal((await hub.checkUpdates({}, { only: 'hoprig' }))[0].state, 'current');

  // Undo brings the older copy back. The owner chose it: asked from now on on this computer, also by a later Hoprig.
  // Another computer that shares the folder has no Undo of its own for it and brings it up to date by itself.
  hub.undo('hoprig');
  assert.equal(skillText(), olderMd);
  const back = await ownLine();
  assert.equal(back.repair.class, 'ask');
  assert.match(back.detail, /which you went back to with Undo/);
  assert.deepEqual(F.fixPlan([back]).self, []);
  const [left] = await fix([back]);
  assert.equal(left.skipped, true);
  assert.equal(skillText(), olderMd);
  const [again] = await fix([back], ['skill-hoprig']);
  assert.equal(again.ok, true, again.said);
  assert.equal(skillText(), current);
});

test('an edited older copy asks once; without the yes nothing changes, with it the edit is kept for Undo', async () => {
  reset({ md: `${olderMd}\nMy own line.\n`, record: rec(olderFiles) });
  const edited = skillText();
  const line = await ownLine();
  assert.equal(line.repair.class, 'ask');
  assert.match(line.detail, /0\.0\.9's, edited here \(changed SKILL\.md\)/);
  assert.match(line.fix, /hoprig skills update hoprig --overwrite-local$/);
  assert.deepEqual(F.fixPlan([line]).self, [], 'not by itself');
  const [no] = await fix([line]);
  assert.equal(no.skipped, true);
  assert.equal(skillText(), edited);
  assert.match((await hub.refreshOwnSkill()).said, /waits for your yes/);
  assert.equal(skillText(), edited);
  const [yes] = await fix([line], ['skill-hoprig']);
  assert.equal(yes.ok, true, yes.said);
  assert.equal(skillText(), current);
  hub.undo('hoprig');
  assert.equal(skillText(), edited, 'the edited copy came back');
});

test('the copy kept for Undo with the owner\'s changes is never replaced by itself: a later Hoprig asks first', async () => {
  reset({ md: `${olderMd}\nMy own line.\n`, record: rec(olderFiles) });
  const edited = skillText();
  const [yes] = await fix([await ownLine()], ['skill-hoprig']);
  assert.equal(yes.ok, true, yes.said);
  // The next Hoprig: the copy here is an earlier Hoprig's bundle now, while Undo keeps the edited copy.
  put(olderMd);
  const line = await ownLine();
  assert.equal(line.repair.class, 'ask', 'a refresh by itself would put this copy in the place of the edited one');
  assert.match(line.detail, /^the copy here is 0\.0\.9's; this Hoprig brings .*\(Undo keeps a copy with your changes now; after this it brings back this copy instead\)$/);
  assert.deepEqual(F.fixPlan([line]).self, [], 'not by itself');
  const [no] = await fix([line]);
  assert.equal(no.skipped, true);
  assert.match((await hub.refreshOwnSkill()).said, /waits for your yes/);
  assert.equal(skillText(), olderMd);
  hub.undo('hoprig');
  assert.equal(skillText(), edited, 'Undo still brings the edited copy back');
  hub.undo('hoprig');
  assert.equal(skillText(), olderMd);
  // With the yes: brought up to date; Undo keeps the copy that was here, a shipped one, so nothing more is asked.
  const [again] = await fix([await ownLine()], ['skill-hoprig']);
  assert.equal(again.ok, true, again.said);
  assert.equal(skillText(), current);
  assert.equal(hub.ownSkill().keptOwn, false);
  put(olderMd);
  assert.equal((await ownLine()).repair.class, 'self');
});

// Undo under an earlier Hoprig took the copy back from that Hoprig's bundle to an older one: a later Hoprig asks too.
// Before, only a kept copy equal to this Hoprig's own bundle counted, so the next Hoprig replaced his choice by itself.
test('a copy the owner went back to with Undo under an earlier Hoprig is asked about by a later Hoprig too', async () => {
  const md10 = current.replace(`version: "${version}"`, 'version: "0.0.10"');
  const src = path.join(box.root, 'bundle-0.0.10');
  fs.rmSync(src, { recursive: true, force: true });
  fs.cpSync(BUNDLED, src, { recursive: true });
  fs.writeFileSync(path.join(src, 'SKILL.md'), md10);
  const files10 = store.hashFolder(src);
  B.useBundlesForTest({ hoprig: { ...LIST.hoprig, [B.bundleDigest(files10)]: '0.0.10' } });
  try {
    reset({ record: rec(olderFiles) });
    // Hoprig 0.0.10 brings its copy: Undo keeps 0.0.9, the older one, and a later Hoprig asks nothing.
    store.placeSkill(store.scopeOf({}), 'hoprig', src, Object.keys(files10).map((p) => ({ path: p })), { source: { type: 'bundled', catalogId: 'hoprig', path: 'templates/skills/hoprig', version: '0.0.10' }, license: 'same as Hoprig (bundled)' });
    assert.equal(skillText(), md10);
    assert.equal(hub.ownSkill().wentBack, false);
    assert.equal((await ownLine()).repair.class, 'self');
    // The owner goes back to 0.0.9 with Undo: Undo keeps 0.0.10, and this Hoprig, a later one, has neither bundle.
    hub.undo('hoprig');
    assert.equal(skillText(), olderMd);
    const o = hub.ownSkill();
    assert.deepEqual([o.state, o.from, o.wentBack, o.keptOwn], ['stale', '0.0.9', true, false]);
    const line = await ownLine();
    assert.equal(line.repair.class, 'ask');
    assert.match(line.detail, /^the copy here is 0\.0\.9's, which you went back to with Undo; this Hoprig brings /);
    assert.equal(line.fix, 'hoprig skills update hoprig', 'recorded: the skills update knows it');
    assert.deepEqual(F.fixPlan([line]).self, [], 'not by itself');
    const [no] = await fix([line]);
    assert.equal(no.skipped, true);
    assert.match((await hub.refreshOwnSkill()).said, /waits for your yes/);
    assert.equal(skillText(), olderMd);
  } finally {
    B.useBundlesForTest(LIST);
  }
});

test('a newer Hoprig\'s copy (another computer\'s, through the shared folder) is left as it is', async () => {
  const newer = current.replace(`version: "${version}"`, 'version: "99.0.0"');
  reset({ md: newer, record: rec(olderFiles) });
  assert.equal(hub.ownSkill().state, 'newer');
  assert.equal(await ownLine(), undefined);
  assert.equal((await hub.checkUpdates({}, { only: 'hoprig' }))[0].state, 'current');
  assert.equal((await hub.refreshOwnSkill()).ok, true);
  assert.equal(skillText(), newer, 'never taken back');
});

test('a shipped bundle with no record anywhere is Hoprig\'s: brought up to date with a true record; an unknown folder is not touched', async () => {
  reset({ record: null });
  const o = hub.ownSkill();
  assert.equal(o.state, 'stale');
  assert.equal(o.recorded, false);
  // No record: the skills update and the Skills page do not know it, only the doctor's own repair (it makes the record).
  const line = await ownLine();
  assert.equal(line.fix, 'hop doctor --fix');
  const { healthChecks } = await import('../../src/machines/health.mjs');
  assert.deepEqual(healthChecks([line]).map((c) => [c.where, c.fix]), [[null, 'hop doctor --fix']], 'Health shows that line, not "Set it under Skills"');
  const [r] = await fix(await lines());
  assert.equal(r.ok, true, r.said);
  assert.equal(skillText(), current);
  const m = store.readManifest(skills).skills.hoprig;
  assert.equal(m.source.version, version);
  assert.deepEqual(m.files, store.hashFolder(installed));
  // Undo goes back to the copy that was there, with the record made for it.
  hub.undo('hoprig');
  assert.equal(skillText(), olderMd);
  assert.equal(store.readManifest(skills).skills.hoprig.source.version, '0.0.9');

  const mine = '---\nname: hoprig\ndescription: My own skill of this name.\n---\n\n# Mine\n';
  reset({ md: mine, record: null });
  assert.equal(hub.ownSkill(), null);
  assert.equal(await ownLine(), undefined);
  assert.equal((await hub.refreshOwnSkill()).ok, true);
  assert.equal(skillText(), mine);
});

test('the list in the package holds the 0.4.23 bundle, and the tool hashes as a copy is read', async () => {
  B.useBundlesForTest(null);
  try {
    // sha256 of SKILL.md and references/commands.md of a 0.4.23 copy.
    assert.equal(B.knownVersion('hoprig', {
      'SKILL.md': '6aadbce9d454241c3debb873c17f2d5d94d25dcdf7a392afd3b818bd7ff64d37',
      'references/commands.md': '942a13cbe6ccd9c22cf37ab9c1fc04f448f510209b43e46d3f0735acbb56a45e',
    }), '0.4.23');
    const list = B.knownBundles('hoprig');
    for (const [d, v] of Object.entries(list)) {
      assert.match(d, /^[0-9a-f]{64}$/);
      assert.match(v, /^\d+\.\d+\.\d+$/);
    }
    const tool = await import('../../tools/skill-bundles.mjs');
    assert.equal(tool.currentBundle().digest, B.bundleDigest(store.hashFolder(BUNDLED)), 'one digest for the tool and for a copy');
    assert.equal(tool.currentBundle().version, version);
    // Entries are only added; a digest seen twice keeps the lower version; the file reads back as written.
    const l = { x: '0.4.2' };
    assert.equal(tool.addTo(l, [{ digest: 'x', version: '0.4.10' }, { digest: 'y', version: '0.4.1' }, { digest: 'x', version: '0.3.9' }]), 1);
    assert.deepEqual(l, { x: '0.3.9', y: '0.4.1' });
    assert.deepEqual(JSON.parse(tool.listText(list)).hoprig, list);
  } finally {
    B.useBundlesForTest(LIST);
  }
});

test('the tool finds every bundle of the history, also one only a merge that kept the other side leads to', async () => {
  const tool = await import('../../tools/skill-bundles.mjs');
  const SK = 'templates/skills/hoprig/SKILL.md';
  const md = (v, more = '') => `---\nname: hoprig\ndescription: A test.\nmetadata:\n  version: "${v}"\n---\n\n# Hoprig\n${more}`;
  const r = gitRepo(path.join(box.root, 'history'), { 'package.json': '{ "version": "0.1.0" }\n', [SK]: md('0.1.0') });
  r.git('checkout', '-q', '-b', 'side');
  r.commit({ [SK]: md('0.1.1', 'A build of a side branch.\n') });
  r.git('checkout', '-q', 'main');
  r.commit({ [SK]: md('0.1.2') });
  // The merge keeps main's skill, and the side branch is gone: only the merge leads to its commit.
  r.git('merge', '-q', '-s', 'ours', '-m', 'merge side', 'side');
  r.git('branch', '-q', '-D', 'side');
  const digest = (text) => B.bundleDigest({ 'SKILL.md': store.sha256(text) });
  const found = Object.fromEntries(tool.historyBundles(r.dir).map((b) => [b.digest, b.version]));
  assert.deepEqual(found, { [digest(md('0.1.0'))]: '0.1.0', [digest(md('0.1.1', 'A build of a side branch.\n'))]: '0.1.1', [digest(md('0.1.2'))]: '0.1.2' });
});
