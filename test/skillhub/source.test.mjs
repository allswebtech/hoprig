// Skills → where a skill comes from (src/skillhub/source.mjs): what a person reads when git cannot fetch it. Only local
// addresses: a dead port on this computer stands for a host that cannot be reached, a missing folder for a wrong name.
import assert from 'node:assert/strict';
import net from 'node:net';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import test from 'node:test';
import { gitRepo, sandbox, skillMd } from './helpers.mjs';

const box = sandbox('skills-source');
test.after(() => box.cleanup());
const { chooseFolder, git, latestCommit, fetchCommit, parseSpec } = await import('../../src/skillhub/source.mjs');

// A link's branch was given to git fetch as its last word: "tree/--prune/tidy" made fetch read --prune as its own
// option and review a branch nobody named. git allows no branch or tag that begins with "-".
test('a branch name in a link that begins with "-" is refused before git can read it as an option', () => {
  for (const ref of ['--prune', '-x', '--upload-pack']) assert.throws(() => parseSpec(`https://github.com/shop/skills/tree/${ref}/tidy`), /bad branch or tag name/, ref);
  assert.equal(parseSpec('https://github.com/shop/skills/tree/v1.2-x/tidy').ref, 'v1.2-x');
  assert.equal(parseSpec('https://github.com/shop/skills/tree/main/tidy').path, 'tidy');
});

// An address in the user@host:path form that began with "-" was given to "git remote add" as an option: the review
// said git's list of its options instead of a sentence.
test('an address in the user@host:path form that begins with "-" is not taken for a git address', () => {
  assert.throws(() => parseSpec('-oProxyCommand@example.invalid:shop/skills'), /is not a catalog id, owner\/repo, owner\/repo@skill or a git URL/);
  assert.equal(parseSpec('git@example.invalid:shop/skills.git').url, 'git@example.invalid:shop/skills.git');
});

// SKILLS-5: GitHub unreachable showed git's own lines ("Git fetch: fatal: unable to access 'https://github.com/…':
// Failed to connect to github.com port 443 …"). A plain sentence by cause now; git's lines are kept apart.
test('SKILLS-5: a host that cannot be reached and a repository that is not there are said in plain words', async () => {
  const dead = 'http://127.0.0.1:9/someone/some-skills.git';
  for (const go of [() => latestCommit(dead), () => fetchCommit(path.join(box.root, 'f1'), dead, 'HEAD')]) {
    await assert.rejects(go, (e) => {
      assert.equal(e.message, 'Could not reach 127.0.0.1 to fetch the skill. Check the connection and try again.');
      assert.equal(e.status, 502);
      assert.match(e.details.gitSaid, /127\.0\.0\.1/, 'git\'s own lines are kept for a fold');
      return true;
    });
  }
  const missing = pathToFileURL(path.join(box.root, 'no-such-repo')).href;
  for (const go of [() => latestCommit(missing), () => fetchCommit(path.join(box.root, 'f2'), missing, 'HEAD')]) {
    await assert.rejects(go, (e) => {
      assert.equal(e.message, `That repository was not found, or it is private: ${missing}`);
      assert.equal(e.status, 404);
      assert.doesNotMatch(e.message, /fatal|git /);
      return true;
    });
  }
});

// SKILLS-21: "#skills/nothere" got "skills/nothere has no SKILL.md in …", the same words as a real folder without one,
// so a typo was not seen as a typo.
test('SKILLS-21: a folder that is not in the repository is called missing; one without SKILL.md is said so', async () => {
  const repo = gitRepo(path.join(box.root, 'repos', 'one'), { 'skills/tidy/SKILL.md': skillMd('tidy'), 'skills/empty/README.md': 'x\n' });
  const dir = path.join(box.root, 'f3');
  const commit = await fetchCommit(dir, repo.url, 'HEAD');
  const pick = (p) => chooseFolder(dir, commit, { url: repo.url, repo: null, path: p, skill: null }, async () => null);
  assert.equal(await pick('skills/tidy'), 'skills/tidy');
  await assert.rejects(pick('skills/nothere'), (e) => e.status === 404 && e.message === `There is no folder skills/nothere in ${repo.url}`);
  await assert.rejects(pick('skills/empty'), (e) => e.status === 404 && e.message === `skills/empty has no SKILL.md in ${repo.url}`);
});

// F6 of the live check (21 Dec 2026): Skills → Suggested said "Hermes Agent: git ls-remote: exit null", git stopped at
// its time limit with nothing said. A plain sentence of what failed now.
test('a host that does not answer in time is said in plain words, not as git exit null', async () => {
  const held = [];
  const quiet = net.createServer((s) => held.push(s.on('error', () => {}))); // takes the connection and never answers
  await new Promise((r) => quiet.listen(0, '127.0.0.1', r));
  const url = `http://127.0.0.1:${quiet.address().port}/someone/some-skills.git`;
  try {
    await assert.rejects(() => git(['ls-remote', '--', url, 'HEAD'], { timeout: 2000, url }), (e) => {
      assert.equal(e.message, '127.0.0.1 did not answer within 2 s, so the skill could not be read. Try again later.');
      assert.equal(e.status, 504);
      assert.doesNotMatch(e.message, /exit|null|ls-remote/);
      return true;
    });
  } finally {
    for (const s of held) s.destroy();
    quiet.close();
  }
});
