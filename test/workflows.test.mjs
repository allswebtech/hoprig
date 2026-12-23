// The GitHub workflows (.github/workflows), read as text: they cannot run here. Every action they use is pinned by its
// full commit hash with its version beside it, and none is of a major that still runs on Node 20 (the runner warns at
// each such step: one test run showed 32 of those warnings).
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const DIR = fileURLToPath(new URL('../.github/workflows/', import.meta.url));
const files = fs.readdirSync(DIR).filter((f) => f.endsWith('.yml')).sort();
const read = (f) => fs.readFileSync(path.join(DIR, f), 'utf8');
// The first major of each that runs on Node 24 (`using: node24` in its action.yml).
const NODE24 = { 'actions/checkout': 5, 'actions/setup-node': 5, 'actions/upload-artifact': 6 };

test('every action of every workflow is pinned by its full hash with its version, none on Node 20', () => {
  assert.ok(files.length >= 6, files.join(' '));
  const used = new Set();
  for (const f of files) {
    for (const [, use, rest] of read(f).matchAll(/^\s*(?:- )?uses: (\S+)(.*)$/gm)) {
      const pin = /^([\w.-]+\/[\w.-]+)@[0-9a-f]{40}$/.exec(use);
      assert.ok(pin, `${f}: ${use} is pinned by its full hash`);
      const v = /^ # v(\d+)\.\d+\.\d+$/.exec(rest);
      assert.ok(v, `${f}: ${use} says its version as "# vX.Y.Z"`);
      used.add(pin[1]);
      if (NODE24[pin[1]]) assert.ok(Number(v[1]) >= NODE24[pin[1]], `${f}: ${pin[1]}${rest} still runs on Node 20`);
    }
  }
  for (const name of Object.keys(NODE24)) assert.ok(used.has(name), `${name} is used`);
});

test('every checkout leaves no token in the git settings of the folder: no step after it pushes', () => {
  for (const f of files) {
    const steps = [...read(f).matchAll(/^( *)- uses: actions\/checkout@\S+[^\n]*\n((?:\1 {2}\S[^\n]*\n|\1 {4}[^\n]*\n)*)/gm)];
    assert.ok(steps.length > 0, `${f} checks out`);
    for (const [, , body] of steps) assert.match(body, /^\s+persist-credentials: false$/m, `${f}: checkout with persist-credentials: false`);
  }
});

test('a newer push to a pull request cancels its older run; a push to main, a release and a deploy are never cut', () => {
  const group = (f) => /^concurrency:\n {2}group: ([^\n]+)\n {2}cancel-in-progress: (true|false)\n/m.exec(read(f));
  for (const f of ['test.yml', 'pack-smoke.yml']) {
    const g = group(f);
    assert.ok(g, `${f} has a concurrency group`);
    assert.equal(g[1], "${{ github.workflow }}-${{ github.event_name == 'pull_request' && github.ref || github.run_id }}", f);
    assert.equal(g[2], 'true', f);
  }
  for (const f of ['release.yml', 'site.yml']) assert.equal(group(f)?.[2], 'false', `${f}: a running release or deploy finishes`);
});

// Each job of a release checks the tag out again when it starts, while npm's provenance names the commit the run
// started for ($GITHUB_SHA). A tag moved during the 20 minutes of the tests would be released and published untested,
// with a statement that names the other commit.
test('each job of a release works on the commit the run started for: a moved tag is refused before anything else', () => {
  const CHECK = '[ "$(git rev-parse HEAD)" != "$(git rev-parse --verify --quiet "$GITHUB_SHA^{commit}")" ]';
  const jobs = read('release.yml').split(/^ {2}(?=[a-z-]+:\n)/m).filter((j) => j.includes('actions/checkout'));
  assert.equal(jobs.length, 3, 'check, release and publish check out the tag');
  for (const j of jobs) {
    const name = /^[a-z-]+/.exec(j)[0];
    const at = j.indexOf(CHECK);
    assert.ok(at > j.indexOf('actions/checkout'), `${name}: the commit is compared after the checkout`);
    for (const later of ['actions/setup-node', 'npm ci', 'gh release', 'npm publish']) {
      if (j.includes(later)) assert.ok(at < j.indexOf(later), `${name}: the commit is compared before ${later}`);
    }
  }
});

test('the test workflow says what release.yml does: a release runs the tests with --again too', () => {
  assert.match(read('release.yml'), /^ {6}- run: npm test -- --again$/m);
  assert.doesNotMatch(read('test.yml'), /runs the tests without it/);
  assert.match(read('test.yml'), /A release \(release\.yml\) runs them the same way\./);
});

test('each workflow gives its jobs only contents: read; a job that writes asks for it itself', () => {
  const writes = { 'release.yml': ['contents: write', 'id-token: write'], 'site.yml': ['pages: write', 'id-token: write'] };
  for (const f of files) {
    const wf = read(f);
    assert.match(wf, /^permissions:\n {2}contents: read\n(?! )/m, `${f}: contents: read at the top, nothing more`);
    const asked = [...wf.matchAll(/^ {6}([a-z-]+: write)\b/gm)].map((m) => m[1]).sort();
    assert.deepEqual(asked, [...(writes[f] || [])].sort(), `${f}: the rights its jobs ask for`);
  }
});

// Only spaces typed into Run workflow's files once picked the single part with no file named: the whole suite in one job,
// cut at its time limit. The parts job's own script decides, run here as it stands in the file.
test('windows.yml: files of only spaces are no files (the three parts), any file named is one part', (t) => {
  const job = /^ {2}parts:\n((?: {4}[^\n]*\n|\n)*)/m.exec(read('windows.yml'))?.[1] || '';
  const script = /^ {8}run: \|\n((?: {10}[^\n]*\n)+)/m.exec(job)?.[1].replace(/^ {10}/gm, '');
  assert.ok(script, 'the parts job has a run script');
  assert.match(job, /^ {10}FILES: \$\{\{ github\.event\.inputs\.files \}\}$/m);
  // The job runs on ubuntu-latest; Windows' bash may be WSL's, which takes no variables from here.
  if (process.platform === 'win32' || spawnSync('bash', ['-c', 'exit 0']).status !== 0) return t.skip('the parts script runs in bash, as on ubuntu-latest');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'windows-parts-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const partFor = (files, i) => {
    const out = path.join(dir, `out-${i}`);
    const r = spawnSync('bash', ['-c', script], { env: { ...process.env, FILES: files, GITHUB_OUTPUT: out }, encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
    return fs.readFileSync(out, 'utf8');
  };
  const three = 'part=["1/3","2/3","3/3"]\n';
  [['', three], ['   ', three], [' \t\n ', three], ['test/server', 'part=["1/1"]\n'], ['  test/a.test.mjs  ', 'part=["1/1"]\n']]
    .forEach(([files, want], i) => assert.equal(partFor(files, i), want, JSON.stringify(files)));
});

// A run step's script is a shell script: text of an event (an input typed in Run workflow, a branch name, a title) put
// into it with ${{ }} is run as code. Such text reaches a step only through env, as a variable.
test('no run step puts the text of an event or an input into its script', () => {
  for (const f of files) {
    const lines = read(f).split('\n');
    for (let i = 0; i < lines.length; i++) {
      const m = /^( *(?:- )?)run: ?(.*)$/.exec(lines[i]);
      if (!m) continue;
      const body = [m[2]];
      for (let j = i + 1; j < lines.length && (lines[j].trim() === '' || lines[j].search(/\S/) > m[1].length); j++) body.push(lines[j]);
      assert.doesNotMatch(body.join('\n'), /\$\{\{[^}]*\b(github\.event|github\.head_ref|inputs\.)/, `${f}:${i + 1}: an event's text goes through env`);
    }
  }
});

// A whole Windows run is longer than any one job: a third of it took 22 to 39 minutes in test.yml (23 Dec 2026).
test('windows.yml runs the whole suite in the three parts of test.yml, each with the same limit', () => {
  const wf = read('windows.yml');
  const limit = (text) => Number(/^ {4}timeout-minutes: (\d+)$/m.exec(text)?.[1]);
  const testWindows = read('test.yml').slice(read('test.yml').indexOf('\n  windows:'));
  assert.match(testWindows, /part: \['1\/3', '2\/3', '3\/3'\]/);
  assert.match(wf, /^ {8}part: \$\{\{ fromJSON\(needs\.parts\.outputs\.part\) \}\}$/m);
  assert.match(wf, /^ {4}needs: parts$/m);
  assert.equal(limit(wf.slice(wf.indexOf('\n  test:'))), limit(testWindows));
  assert.match(wf, /^ {6}- run: node tools\/test\.mjs --again "--part=\$env:PART" @\(\$env:FILES -split '\\s\+' -ne ''\)$/m);
});
