// PROJECTSREST-15: the refusals of Credentials → A repository I made myself, in words a person reads: a sentence that
// starts with words (never with the address, which the page would start with a capital), what the git settings do,
// a full stop; a folder or file:// address said whole, with what an address must look like.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';

const { mapUrl } = await import('../../src/workspace/mapcheck.mjs');
const { githubOf } = await import('../../src/workspace/credrepo.mjs');
const src = fs.readFileSync(new URL('../../src/workspace/credrepo.mjs', import.meta.url), 'utf8');
const noAlias = async (argv) => (argv[0] === 'ssh' ? { ok: true, stdout: `hostname ${argv[2]}\n` } : { ok: false, stdout: '' });

test('PROJECTSREST-15: an insteadOf rule is said as what the git settings do, the refusal starts with words and ends with a full stop', async () => {
  const url = 'https://git.example.test/demo/credentials.git';
  const g = await githubOf(url, noAlias, { reached: ['/srv/remotes/credentials.git'] });
  assert.equal(g.why, 'your git settings send it somewhere else (a url.<base>.insteadOf rule), so Hoprig cannot be sure the repository is private');
  assert.doesNotMatch(src, /throw fail\(409, `\$\{url\} is refused/, 'never the address first');
  assert.equal((src.match(/`This address is refused: \$\{(g|v)\.why\}\. Hoprig pushes credentials only to a private repository\. Nothing was done\.`/g) || []).length, 3);
});

test('PROJECTSREST-15: a folder or a file address is said whole, with what an address must look like', () => {
  const long = '/home/someone/.cache/a-very-long-folder-name/projectsrest/remotes/credentials-of-the-team.git';
  assert.throws(() => mapUrl(long), (e) => e.message === `"${long}" cannot be used: the address must start with https:// or be an SSH address (git@host:…).`);
  assert.throws(() => mapUrl('file:///srv/rem'), (e) => /^"file:\/\/\/srv\/rem" cannot be used: .*\(git@host:…\)\.$/.test(e.message));
});

test('PROJECTSREST-15: an address that is refused and holds something secret is never said back', () => {
  const token = 'ghp_' + 'abcdefghijklmnopqrstuvwxyz0123456789'; // split so no key shape is written in the repository
  assert.throws(() => mapUrl(`/srv/${token}/credentials.git`), (e) => !e.message.includes(token) && /something secret/.test(e.message));
});
