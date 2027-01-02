// The release gate for advisories (tools/advisory-check.mjs): what is pinned, how a range is read, and what it asks.
// GitHub and the registry are made up: nothing leaves the process.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { check, compareVersions, findings, githubRepo, inRange, patchedIn, pinned } from '../tools/advisory-check.mjs';

test('versions in semver order, a pre-release before its release', () => {
  assert.equal(compareVersions('7.4.0', '7.3.1'), 1);
  assert.equal(compareVersions('7.0.0-rc12', '7.0.0'), -1);
  assert.equal(compareVersions('7.0.0-rc.2', '7.0.0-rc.10'), -1);
  assert.equal(compareVersions('1.0', '1.0.0'), 0);
});

test('ranges as the database and as repositories write them', () => {
  for (const [v, range, want] of [
    ['7.3.1', '<= 7.3.1', 'bounded'],
    ['7.4.0', '<= 7.3.1', null],
    ['7.2.4', '>= 7.1.1, < 7.2.2', null],
    ['7.2.0', '>= 7.1.1, < 7.2.2', 'bounded'],
    ['6.7.0', '<7.0.0-rc12,<6.7.22', 'bounded'],
    ['3.3.1', '\u2264 3.3.1', 'bounded'],
    ['8.0.0', '==8.0.0', 'bounded'],
    ['7.6.6', '==8.0.0', null],
    ['15.1.0', '>15.0.4 and <15.2.0', 'bounded'],
    ['15.2.0', '=>15.0 <15.2.3', 'bounded'],
    ['15.4.0', '< 14.2.31, 15.0.0 - 15.4.4', 'bounded'],
    ['16.5.3', '>= 13.3, >= 14', 'open'],
    ['1.0.0', 'all of 13.x', 'open'],
  ]) assert.equal(inRange(v, range), want, `${v} in ${range}`);
});

test('patched: held against the fix of its own release line', () => {
  assert.ok(patchedIn('16.5.3', '15.5.10, 16.1.5'));
  assert.ok(!patchedIn('16.1.4', '15.5.10, 16.1.5'));
  assert.ok(patchedIn('16.5.3', '>=15.2.3'));
  assert.ok(!patchedIn('1.0.0', ''));
  assert.ok(!patchedIn('1.0.0', '16.3.?'));
});

test('what is pinned: every locked package, exact versions of a package.json, the gateway\'s pin', () => {
  const pins = pinned({
    locks: [{ packages: { '': { version: '1.0.0' }, 'node_modules/a': { version: '1.0.0' }, 'node_modules/a/node_modules/@s/b': { version: '2.0.0' }, 'node_modules/alias': { name: 'real', version: '3.0.0' }, 'node_modules/sharp': { link: true }, 'stubs/no-sharp': { version: '99.0.0' } } }],
    manifests: [{ dependencies: { c: '4.0.0', d: '^5.0.0', e: 'file:./x' }, overrides: { m: { f: '6.0.0' } }, hoprig: { pins: { trouteai: '1.3.3' } } }],
  });
  assert.deepEqual([...pins].map(([n, v]) => `${n}@${[...v]}`), ['a@1.0.0', '@s/b@2.0.0', 'real@3.0.0', 'c@4.0.0', 'f@6.0.0', 'trouteai@1.3.3']);
});

test('a repository field on GitHub, in the shapes npm has', () => {
  for (const r of [{ url: 'git+https://github.com/o/r.git' }, { url: 'git://github.com/o/r.git' }, 'git@github.com:o/r.git', 'github:o/r', 'o/r', 'https://github.com/o/r/tree/main/x']) assert.equal(githubRepo(r), 'o/r', JSON.stringify(r));
  assert.equal(githubRepo({ url: 'https://gitlab.com/o/r.git' }), null);
  assert.equal(githubRepo(undefined), null);
});

const advisory = (id, name, range, patched) => ({ ghsa_id: id, severity: 'high', summary: 's', vulnerabilities: [{ package: { ecosystem: 'npm', name }, vulnerable_version_range: range, patched_versions: patched }] });
const answer = (body, status = 200, headers = {}) => new Response(JSON.stringify(body), { status, headers });

function fakeGitHub({ database = [], repo = [], byId = [], repoStatus = 200 } = {}) {
  const asked = [];
  const fetch = async (url, { headers } = {}) => {
    asked.push({ url, auth: headers?.authorization });
    if (url.startsWith('https://registry.npmjs.org/')) return answer({ repository: { url: 'git+https://github.com/o/r.git' } });
    if (url.includes('/repos/o/r/')) return answer(repo, repoStatus);
    if (url.includes('/advisories?')) return answer(database);
    return answer({}, byId.includes(url.split('/').pop()) ? 200 : 404);
  };
  return { fetch, asked };
}
const pins = new Map([['lib', new Set(['7.2.4'])]]);

test('an advisory only the repository publishes is found; one the database holds is left to the database', async () => {
  const own = [advisory('GHSA-only-repo', 'lib', '<= 7.3.1', '7.4.0'), advisory('GHSA-reviewed', 'lib', '>= 7.0.0', '7.?'), advisory('GHSA-other-name', 'else', '<= 9.0.0')];
  const gh = fakeGitHub({ repo: own, byId: ['GHSA-reviewed'] });
  const r = await check(pins, { fetch: gh.fetch, token: 't' });
  assert.deepEqual(r.found.map((f) => f.id), ['GHSA-only-repo']);
  assert.ok(gh.asked.every((a) => (a.url.startsWith('https://api.github.com/') ? a.auth === 'Bearer t' : !a.auth)), 'the token goes to GitHub only');
  const both = fakeGitHub({ database: [advisory('GHSA-reviewed', 'lib', '< 7.3.0')], repo: own, byId: ['GHSA-reviewed'] });
  assert.deepEqual((await check(pins, { fetch: both.fetch })).found.map((f) => f.id), ['GHSA-only-repo', 'GHSA-reviewed']);
});

test('no answer is not clean; a repository GitHub does not know is named', async () => {
  await assert.rejects(check(pins, { fetch: fakeGitHub({ repoStatus: 500 }).fetch }), /answered 500/);
  assert.deepEqual((await check(pins, { fetch: fakeGitHub({ repoStatus: 404 }).fetch })).unread, ['o/r']);
});

test('a withdrawn advisory and another ecosystem are nothing', () => {
  const a = advisory('G', 'lib', '<= 7.3.1');
  assert.equal(findings([{ ...a, withdrawn_at: '2026-01-01' }], pins).length, 0);
  assert.equal(findings([{ ...a, vulnerabilities: [{ ...a.vulnerabilities[0], package: { ecosystem: 'pip', name: 'lib' } }] }], pins).length, 0);
});
