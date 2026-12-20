// The coding kit: one bundled skill that routes a task to one use-case file, and the catalog skills each use case
// reads as companions when they are installed. The catalog's `companions` and the files' Companions tables say the
// same; a companion offered only through the kit (signal "kit") is never pushed on a project; `hoprig skills kit`
// says what is installed and how to add the rest, and installs nothing; the release tool names a moved companion.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fakeUi, sandbox, skillMd, writeTree } from './helpers.mjs';

const box = sandbox('skills-kit');
test.after(() => box.cleanup());
const { bundledDir, catalogEntry, companionOf, loadCatalog, suggestFor, validateCatalog } = await import('../../src/skillhub/catalog.mjs');
const { detectProject } = await import('../../src/skillhub/detect.mjs');
const { parseFrontMatter } = await import('../../src/skillhub/frontmatter.mjs');
const { scanSkill } = await import('../../src/skillhub/scan.mjs');
const { KIT, kitLines, kitStatus, kitUseCases } = await import('../../src/skillhub/kit.mjs');
const cli = await import('../../src/skillhub/cli.mjs');
const { rowLine, upstreamRows } = await import('../../tools/catalog-upstream.mjs');

const entry = catalogEntry(KIT);
const dir = bundledDir(entry);
const read = (rel) => fs.readFileSync(path.join(dir, rel), 'utf8');
const skill = read('SKILL.md');
const FILES = { prove: 'references/prove.md', security: 'references/security.md', rebuild: 'references/rebuild.md', stack: 'references/stack.md' };
/** The catalog ids in the first column of a file's Companions table. */
const tableIds = (text) => {
  const part = text.slice(text.lastIndexOf('## Companions'));
  return [...part.matchAll(/^\| ([a-z0-9-]+) \|/gm)].map((m) => m[1]).filter((id) => id !== 'Catalog');
};

test('it comes with Hoprig for every user, with a short description that names its use cases', () => {
  assert.equal(entry.bundled, 'skills/coding-kit');
  assert.equal(entry.scope, 'user');
  assert.deepEqual(entry.signals, ['always']);
  const fm = parseFrontMatter(skill);
  assert.ok(fm.ok);
  assert.deepEqual(Object.keys(fm.data).sort(), ['description', 'name']);
  assert.equal(fm.data.name, KIT);
  const d = fm.data.description;
  assert.ok(d.length <= 300, `${d.length} characters: it is in every session's list of skills`);
  for (const w of ['prove', 'security', 'rebuilt', 'framework', 'UI design', 'Use ']) assert.ok(d.includes(w), w);
  assert.ok(skill.split('\n').length <= 80, 'the router stays short: the use cases are read only when needed');
});

test('the use cases: one file each, every file linked, text only, nothing a review would point at', () => {
  assert.deepEqual(Object.keys(kitUseCases()).sort(), ['design', 'prove', 'rebuild', 'security', 'stack']);
  const all = fs.readdirSync(dir, { recursive: true }).filter((f) => fs.statSync(path.join(dir, f)).isFile()).map((f) => f.split(path.sep).join('/')).sort();
  assert.deepEqual(all, ['SKILL.md', ...Object.values(FILES)].sort());
  for (const f of Object.values(FILES)) assert.ok(skill.includes(`](${f})`), `${f} is linked from SKILL.md`);
  assert.match(skill, /\| design \| the skill ui-ux-design \(comes with Hoprig\) \|/);
  assert.deepEqual(scanSkill(dir).findings, [], 'the scan finds nothing');
  for (const f of all) {
    const t = read(f);
    assert.doesNotMatch(t, /\/(home|Users)\/[a-z]/i, `${f}: no machine path`);
    assert.doesNotMatch(t, /[\w.-]+@[\w-]+\.[a-z]{2,}/i, `${f}: no e-mail address`);
    assert.doesNotMatch(t, /[\u2028\u2029\u200b-\u200f\u202a-\u202e]/, `${f}: no invisible character`);
  }
});

test('the catalog and the files name the same companions for each use case, and each file points at the tool', () => {
  for (const [use, f] of Object.entries(FILES)) {
    const text = read(f);
    assert.deepEqual([...new Set(tableIds(text))].sort(), [...kitUseCases()[use]].sort(), `${f}: its table is the catalog's list`);
    assert.ok(text.includes(`Run \`hoprig skills kit ${use}\` to see which are installed here and how to add the missing ones; never install one yourself.`), f);
  }
  // design is the bundled ui-ux-design skill: its companions are named there.
  const ux = fs.readFileSync(path.join(bundledDir(catalogEntry('ui-ux-design')), 'SKILL.md'), 'utf8');
  assert.ok(ux.includes('ui-ux-pro-max') && ux.includes('A visual-design skill, when one is installed'));
  for (const [use, ids] of Object.entries(kitUseCases())) for (const id of ids) assert.ok(companionOf(id).includes(`${KIT}:${use}`), id);
  assert.deepEqual(companionOf('next-dev-loop'), ['coding-kit:prove', 'coding-kit:stack']);
});

test('the companion rules: the method is the floor, nothing installed by the session', () => {
  const t = skill.replace(/\s+/g, ' ');
  assert.match(t, /The kit is complete without any of them\./);
  assert.match(t, /Where it and the use-case file differ, the file's rules hold/);
  assert.match(t, /Never install a skill, a tool, Python or a package yourself/);
  assert.match(t, /The project's own rules win over this kit and over every companion/);
  assert.match(t, /A skip is a skip\./);
});

test('the validator: companions only on a bundled entry and only of GitHub entries; "kit" only for a companion', () => {
  const cat = structuredClone(loadCatalog());
  assert.deepEqual(validateCatalog(cat), []);
  const k = cat.entries.find((e) => e.id === KIT);
  const bad = (change) => {
    const c = structuredClone(cat);
    change(c, c.entries.find((e) => e.id === KIT));
    return validateCatalog(c).join('; ');
  };
  assert.match(bad((c, e) => { e.companions.prove.push('nope'); }), /companion "nope" is not a GitHub entry/);
  assert.match(bad((c, e) => { e.companions.prove.push('ui-ux-design'); }), /companion "ui-ux-design" is not a GitHub entry/);
  assert.match(bad((c, e) => { e.companions.prove.push('webapp-testing'); }), /each once/);
  assert.match(bad((c, e) => { e.companions = ['webapp-testing']; }), /companions is/);
  assert.match(bad((c) => { c.entries.find((e) => e.id === 'webapp-testing').companions = { x: ['mcp-builder'] }; }), /on a bundled entry/);
  assert.match(bad((c, e) => { e.companions.rebuild = e.companions.rebuild.filter((x) => x !== 'replica-brand'); }), /replica-brand: the signal "kit"/);
  assert.ok(k.companions.rebuild.length === 11);
  assert.match(bad((c) => { c.entries.find((e) => e.id === 'mcp-builder').scripts = 'yes'; }), /scripts is true or left out/);
  assert.match(bad((c, e) => { e.scripts = true; }), /scripts is true or left out, on a GitHub entry/);
});

test('a companion offered only through the kit is never suggested to a project, nor put in by the fit', () => {
  const p = writeTree(path.join(box.root, 'briefed'), { 'docs/brief.md': 'A shop.\n', 'package.json': JSON.stringify({ dependencies: { next: '16.0.1' } }) });
  const ids = suggestFor(detectProject(p)).map((s) => s.entry.id);
  assert.ok(ids.includes('coding-kit') && ids.includes('new-project'));
  assert.deepEqual(ids.filter((id) => id.startsWith('replica-')), []);
  for (const id of kitUseCases().rebuild) assert.deepEqual(catalogEntry(id).signals, ['kit'], id);
});

test('skills kit: what is installed, what the project calls for, the command for the rest; it installs nothing', async () => {
  const project = writeTree(path.join(box.root, 'web'), { 'package.json': JSON.stringify({ dependencies: { next: '16.0.1', react: '19.0.0' } }) });
  writeTree(path.join(box.claude, 'skills'), { 'webapp-testing/SKILL.md': skillMd('webapp-testing') });
  writeTree(path.join(project, '.claude', 'skills'), { 'next-dev-loop/SKILL.md': skillMd('next-dev-loop') });
  const st = kitStatus({ use: 'prove', project });
  assert.equal(st.project, fs.realpathSync(project));
  const by = Object.fromEntries(st.cases[0].companions.map((c) => [c.id, c]));
  assert.equal(by['webapp-testing'].where, 'you');
  assert.equal(by['next-dev-loop'].where, 'project');
  assert.equal(by['replica-test'].where, null);
  assert.deepEqual(by['replica-test'].fits, []);
  assert.ok(by['next-dev-loop'].fits.some((w) => /package\.json has next/.test(w)), by['next-dev-loop'].fits.join());
  assert.equal(by['flutter-widget-test'].command, `hoprig skills add flutter-widget-test --project ${st.project}`);
  const lines = kitLines(st).join('\n');
  assert.match(lines, /webapp-testing +installed for you/);
  assert.match(lines, /replica-test +not installed/);
  assert.match(lines, /A session never installs one/);
  assert.throws(() => kitStatus({ use: 'nope' }), /not a use case of the kit: prove, security, rebuild, stack, design/);
  const before = fs.readdirSync(path.join(box.claude, 'skills')).sort();
  const ui = fakeUi();
  assert.equal(await cli.main('skills', ['kit', 'security', '--project', project], { ui }), 0);
  assert.match(ui.said.join('\n'), /security:\n {2}security-audit +not installed/);
  assert.deepEqual(fs.readdirSync(path.join(box.claude, 'skills')).sort(), before, 'nothing installed');
  const ui2 = fakeUi();
  assert.equal(await cli.main('skills', ['kit', '--json', '--project', project], { ui: ui2 }), 0);
  assert.deepEqual(JSON.parse(ui2.said.join('\n')).cases.map((c) => c.use), ['prove', 'security', 'rebuild', 'stack', 'design']);
  assert.match(cli.HELP, /hoprig skills kit \[use case\]/);
  assert.throws(() => kitStatus({ use: 'constructor' }), /not a use case/);
  // Which companions ship files that can be run: the catalog's own field, said beside the add command.
  assert.equal(st.cases[0].companions.find((c) => c.id === 'webapp-testing').scripts, true);
  assert.equal(kitStatus({ use: 'stack' }).cases[0].companions.find((c) => c.id === 'react-best-practices').scripts, false);
  assert.match(kitLines(kitStatus({ use: 'stack' })).join('\n'), /mcp-builder[\s\S]*it ships scripts\): hoprig skills add mcp-builder --user/);
  const spaced = writeTree(path.join(box.root, 'my shop'), { 'README.md': 'x\n' });
  assert.equal(kitStatus({ use: 'security', project: spaced }).cases[0].companions[0].command, `hoprig skills add security-audit --project "${fs.realpathSync(spaced)}"`);
});

test('the release tool: an entry whose skill folder moved upstream is named with its compare link and its kit', async () => {
  const entries = ['next-dev-loop', 'mcp-builder', 'security-audit', 'replica-test'].map(catalogEntry);
  const fake = {
    // mcp-builder's repository has not moved; the others have.
    latest: async (repo) => (repo === catalogEntry('mcp-builder').repo ? catalogEntry('mcp-builder').commit : 'f'.repeat(40)),
    trees: async (repo, rel) => (rel === 'replica-test' ? { pinned: 'a', head: null } : rel.includes('security') ? { pinned: 'a', head: 'a' } : { pinned: 'a', head: 'b' }),
  };
  const rows = Object.fromEntries((await upstreamRows({ entries, read: fake })).map((r) => [r.id, r]));
  assert.equal(rows['mcp-builder'].state, 'same');
  assert.equal(rows['security-audit'].state, 'same', 'the repository moved, the skill folder did not');
  assert.equal(rows['replica-test'].state, 'gone');
  assert.equal(rows['next-dev-loop'].state, 'moved');
  assert.match(rowLine(rows['next-dev-loop']), /moved .*\(companion of coding-kit:prove, coding-kit:stack\) {2}https:\/\/github\.com\/vercel\/next\.js\/compare\//);
  const err = await upstreamRows({ entries: [entries[0]], read: { latest: async () => { throw new Error('no network'); }, trees: fake.trees } });
  assert.equal(err[0].state, 'error');
  assert.match(rowLine(err[0]), /ERROR {2}no network/);
});
