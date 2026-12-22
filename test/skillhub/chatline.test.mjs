// S2 and S3: one quiet line in a chat the owner started himself, once per project and set of names, when a skill
// that fits the project is not installed (src/skillhub/chatline.mjs); once per chat when it started below its project
// where the project's skills are not read. It installs and fetches nothing.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { sandbox, skillMd, writeTree } from './helpers.mjs';

const box = sandbox('chatline');
test.after(() => box.cleanup());
const cfgFile = path.join(box.config, 'config.json');
fs.writeFileSync(cfgFile, `${JSON.stringify({ ...JSON.parse(fs.readFileSync(cfgFile, 'utf8')), server: { roots: [box.home] } })}\n`);
const { BELOW_TOPIC, TOPIC, belowLine, fitLine, skillLine, sayFittingSkills } = await import('../../src/skillhub/chatline.mjs');

// Claude Code's own skills and the ones every project is offered (scope "user") are in the session's own list here,
// so a test names only what it means to.
const ALWAYS = ['hoprig', 'plan-work', 'adopt-projects', 'ui-ux-design'];
let n = 0;
const project = (files = {}) => {
  const dir = path.join(box.home, `p${++n}`);
  writeTree(dir, { 'README.md': '# p\n', ...files });
  return dir;
};
const NEXT = { 'package.json': JSON.stringify({ dependencies: { next: '16.0.1', react: '19.0.0' } }) };
const chat = (cwd, o = {}) => {
  const said = [];
  const c = { id: `c${++n}`, cwd, engine: { id: 'claude' }, o: { owner: true, ...(o.o || {}) }, info: { skills: [...ALWAYS, ...(o.skills || [])] }, byTia: false, hers: false, ...o.c, said, push: (ev) => said.push(ev) };
  return c;
};
const enc = encodeURIComponent;
// sayFittingSkills says its line from a setImmediate of its own: `heard` waits for that line itself, `settled` for
// one immediate queued after it (immediates run in the order they were queued), never for a length of time.
const heard = (c) => new Promise((r) => {
  const push = c.push;
  c.push = (ev) => {
    push(ev);
    r(ev);
  };
});
const settled = () => new Promise((r) => setImmediate(r));

test('S2: one suggestion: the line names it and the catalog\'s reason, with a Review link to the Suggested page', () => {
  const dir = project({ Dockerfile: 'FROM scratch\n' });
  const { names, mine, project: folder, ...ev } = fitLine(chat(dir));
  assert.deepEqual(mine, []);
  assert.deepEqual(names, ['docker-build-strategies']);
  assert.equal(folder, fs.realpathSync(dir));
  assert.deepEqual(ev, {
    kind: 'notice', level: 'info', topic: TOPIC,
    text: 'A skill fits this project and is not installed: docker-build-strategies (Dockerfile found). Review it under Skills → Suggested.',
    link: { text: 'Review', href: `#/skills/suggested/${enc(dir)}` },
  });
});

test('S2: several suggestions: the count and up to five names, then how many more', () => {
  const dir = project(NEXT);
  const ev = fitLine(chat(dir));
  assert.match(ev.text, /^(\d+) skills fit this project and are not installed: [^.]+\. Review them under Skills → Suggested\.$/);
  assert.match(ev.text, /vercel-react-best-practices/);
  assert.equal(ev.link.text, 'Review');
  const many = fitLine(chat(project({ ...NEXT, Dockerfile: 'FROM scratch\n', 'index.html': '<html></html>\n' })));
  const m = /^(\d+) skills fit this project and are not installed: (.+) and (\d+) more\. Review them/.exec(many.text);
  assert.ok(m, many.text);
  assert.equal(m[2].split(', ').length, 5, 'five named');
  assert.equal(Number(m[1]), 5 + Number(m[3]));
});

test('S2: none fits: nothing is said', () => {
  assert.equal(fitLine(chat(project())), null);
});

test('S2: a skill installed for you or for the project counts as installed', () => {
  const dir = project({ Dockerfile: 'FROM scratch\n' });
  writeTree(path.join(box.claude, 'skills'), { 'docker-build-strategies/SKILL.md': skillMd('docker-build-strategies') });
  try {
    assert.equal(fitLine(chat(dir)), null, 'for you');
  } finally {
    fs.rmSync(path.join(box.claude, 'skills', 'docker-build-strategies'), { recursive: true });
  }
  writeTree(dir, { '.claude/skills/docker-build-strategies/SKILL.md': skillMd('docker-build-strategies') });
  assert.equal(fitLine(chat(dir)), null, 'for the project');
});

test('S2: a skill already in the session\'s own list is not named', () => {
  assert.equal(fitLine(chat(project({ Dockerfile: 'FROM scratch\n' }), { skills: ['docker-build-strategies'] })), null);
});

test('S2: said once per project and set of names, in no chat twice; a new name is said once', () => {
  const dir = project({ Dockerfile: 'FROM scratch\n' });
  assert.ok(skillLine(chat(dir)).length === 1, 'the first chat says it');
  assert.deepEqual(skillLine(chat(dir)), [], 'a second chat in that folder does not');
  fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ dependencies: { next: '16.0.1' } }));
  const again = skillLine(chat(dir));
  assert.equal(again.length, 1);
  assert.doesNotMatch(again[0].text, /docker-build-strategies/, 'the name said before is not said again');
  assert.match(again[0].text, /next-/);
  assert.deepEqual(skillLine(chat(dir)), []);
  const kept = JSON.parse(fs.readFileSync(path.join(box.state, 'skillhub', 'chat-said.json'), 'utf8'));
  assert.ok(kept.said[fs.realpathSync(dir)].includes('docker-build-strategies'));
});

test('S2: Tia\'s chat, a part, a Work run and another coding tool get no line', () => {
  const dir = project({ Dockerfile: 'FROM scratch\n' });
  assert.equal(fitLine(chat(dir, { c: { byTia: true } })), null, 'Tia started it');
  assert.equal(fitLine(chat(dir, { c: { hers: true } })), null, 'opened through her door');
  assert.equal(fitLine(chat(dir, { o: { owner: false } })), null, 'Hoprig started it: a part, a Work run, a schedule');
  assert.equal(fitLine(chat(dir, { c: { paidBudget: true } })), null, 'a part with a budget');
  assert.equal(fitLine(chat(dir, { c: { engine: { id: 'opencode' } } })), null, 'another coding tool');
  assert.ok(fitLine(chat(dir)), 'the owner\'s own chat there does');
});

test('S2: a folder outside the dashboard\'s allowed folders gets no line', () => {
  const out = path.join(box.root, 'outside');
  writeTree(out, { Dockerfile: 'FROM scratch\n' });
  assert.equal(fitLine(chat(out)), null);
});

test('S2: an unreadable project says nothing and breaks nothing', { skip: process.platform === 'win32' || process.getuid?.() === 0 }, () => {
  const dir = project({ Dockerfile: 'FROM scratch\n' });
  fs.chmodSync(dir, 0o000);
  try {
    assert.deepEqual(skillLine(chat(dir)), []);
  } finally {
    fs.chmodSync(dir, 0o755);
  }
  assert.deepEqual(skillLine(chat(path.join(box.home, 'not-there'))), [], 'a folder that is gone');
  assert.deepEqual(skillLine({ push() { throw new Error('x'); } }), [], 'a chat with nothing in it');
});

test('S2: the line is said after the event, never in it, and once per chat', async () => {
  const dir = project({ Dockerfile: 'FROM scratch\n' });
  const c = chat(dir);
  const line = heard(c);
  sayFittingSkills(c);
  assert.equal(c.said.length, 0, 'nothing in the event itself');
  assert.equal((await line).topic, TOPIC);
  assert.equal(c.said.length, 1);
  sayFittingSkills(c);
  await settled();
  assert.equal(c.said.length, 1, 'a later turn of the same chat looks no more');
  const thrower = { ...chat(dir), push() { throw new Error('a page went away'); } };
  sayFittingSkills(thrower);
  await settled();
});

test('S2: hear() calls it when a turn has ended (W2-7: at the foot of the first answer, not before it)', () => {
  const src = fs.readFileSync(new URL('../../src/chat/hear.mjs', import.meta.url), 'utf8');
  const at = src.indexOf("case 'turn-end':");
  assert.ok(at > 0);
  assert.match(src.slice(at, at + 200), /\n\s+sayFittingSkills\(chat\);/);
});

// S3, seen with the real Claude Code 2.1.333 (4 Dec 2026): started in a code folder below the project that is a git
// repository of its own, its list lacks the project's skills; in a plain folder below, the list has them.
const withSkill = () => {
  const dir = project({ '.claude/skills/x/SKILL.md': skillMd('x'), '.claude/skills/.hoprig-skills.json': JSON.stringify({ version: 1, skills: { x: { source: 'local' } } }), 'code/README.md': '# code\n' });
  return { dir, code: path.join(dir, 'code') };
};

test('S3: a chat below its project whose list lacks the project\'s skills says so, with the folder', () => {
  const { code } = withSkill();
  const ev = belowLine(chat(code));
  assert.equal(ev.topic, BELOW_TOPIC);
  assert.equal(ev.kind, 'notice');
  assert.equal(ev.level, 'info');
  assert.match(ev.text, /^This chat started in .+code, where the project's skills \(x\) are not read\. Start it in the project's folder to use them\.$/);
});

test('S3: no line where the list holds the skill, in the project folder itself, or with no record of the project', () => {
  const { dir, code } = withSkill();
  assert.equal(belowLine(chat(code, { skills: ['x'] })), null, 'the list has it (a plain folder below)');
  assert.equal(belowLine(chat(dir)), null, 'the project folder itself');
  const bare = project({ '.claude/skills/y/SKILL.md': skillMd('y'), 'code/README.md': '# code\n' });
  assert.equal(belowLine(chat(path.join(bare, 'code'))), null, 'no record of Hoprig\'s: not installed through it');
});

test('S3: Tia\'s chat, a part and a folder outside the allowed folders get no line; said once per chat', async () => {
  const { code } = withSkill();
  assert.equal(belowLine(chat(code, { c: { byTia: true } })), null);
  assert.equal(belowLine(chat(code, { o: { owner: false } })), null);
  const out = path.join(box.root, 'outside2');
  writeTree(out, { '.claude/skills/x/SKILL.md': skillMd('x'), '.claude/skills/.hoprig-skills.json': JSON.stringify({ version: 1, skills: { x: {} } }), 'code/a.txt': 'a\n' });
  assert.equal(belowLine(chat(path.join(out, 'code'))), null);
  const c = chat(code);
  const line = heard(c);
  sayFittingSkills(c);
  sayFittingSkills(c);
  await line;
  await settled();
  assert.deepEqual(c.said.map((e) => e.topic), [BELOW_TOPIC]);
  assert.deepEqual(skillLine({ ...chat(path.join(box.home, 'gone', 'code')) }), [], 'a folder that is gone');
});

test('S3: said once per chat, also after a restart of the dashboard; another chat still gets it', async () => {
  const { code } = withSkill();
  const first = chat(code);
  assert.deepEqual(skillLine(first).map((e) => e.topic), [BELOW_TOPIC], 'shown once');
  assert.equal(belowLine(first), null, 'not again in this run');
  // A restart: the module afresh (nothing of this run in its memory), the same state folder, the chat by its own id.
  const fresh = await import(`../../src/skillhub/chatline.mjs?restart=${Date.now()}`);
  const again = { ...chat(code), id: first.id, said: [] };
  again.push = (ev) => again.said.push(ev);
  fresh.sayFittingSkills(again);
  await settled();
  assert.deepEqual(again.said, [], 'the same chat does not see it again');
  assert.equal(fresh.belowLine(again), null);
  const other = chat(code);
  const line = heard(other);
  fresh.sayFittingSkills(other);
  assert.equal((await line).topic, BELOW_TOPIC, 'a different chat still gets it');
  const kept = JSON.parse(fs.readFileSync(path.join(box.state, 'skillhub', 'chat-said.json'), 'utf8'));
  assert.ok(kept.below.includes(first.id) && kept.below.includes(other.id), 'kept by chat id');
});

test('W1-7: a skill offered only because it comes with Hoprig is never said in a chat: nothing in the project chose it', () => {
  const lead = (dir) => chat(dir, { c: { info: { skills: [] } } });
  assert.deepEqual(skillLine(lead(project())), [], 'an empty project: no line before the first answer');
  const docker = fitLine(lead(project({ Dockerfile: 'FROM scratch\n' })));
  assert.ok(docker, 'a skill read from the project is still said');
  assert.match(docker.text, /^A skill fits this project and is not installed: docker-build-strategies \(Dockerfile found\)/);
  for (const name of ALWAYS) assert.doesNotMatch(docker.text, new RegExp(`\\b${name}\\b`), name);
  assert.deepEqual(docker.mine, []);
});

// F10 of the live check (21 Dec 2026): a chat in a plain folder under the home was told that the project's skills
// (adopt-projects, plan-work) are not read, though both were the owner's own skills: ~/.claude/skills was a link into
// his brain repository, so the folder of his own skills was not seen as his and the home counted as a project.
test('F10: the own skills folder is a link: the home is no project and no line is said', () => {
  const was = process.env.CLAUDE_CONFIG_DIR;
  const own = path.join(box.home, '.claude');
  const brain = path.join(box.root, 'brain', 'skills');
  writeTree(brain, { 'mine1/SKILL.md': skillMd('mine1'), '.hoprig-skills.json': JSON.stringify({ version: 1, skills: { mine1: { source: 'local' } } }) });
  fs.mkdirSync(own, { recursive: true });
  fs.symlinkSync(brain, path.join(own, 'skills'), 'junction');
  process.env.CLAUDE_CONFIG_DIR = own;
  try {
    const scratch = path.join(box.home, 'scratch', 'chat');
    fs.mkdirSync(scratch, { recursive: true });
    assert.equal(belowLine(chat(scratch)), null, 'the own skills are read in every folder');
    const { code } = withSkill();
    assert.match(belowLine(chat(code)).text, /the project's skills \(x\) are not read/, 'a real project below still gets its line');
  } finally {
    if (was === undefined) delete process.env.CLAUDE_CONFIG_DIR;
    else process.env.CLAUDE_CONFIG_DIR = was;
    fs.rmSync(path.join(own, 'skills'), { force: true, recursive: true });
  }
});
