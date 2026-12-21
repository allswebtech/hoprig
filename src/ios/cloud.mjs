// The cloud route of `hoprig ios`: the workflow of workflow.mjs started on GitHub's Mac through HIS own `gh` sign-in
// (Hoprig keeps no GitHub token), watched, and its files fetched back to this computer. Every call is `gh` with an
// array of words (never a shell line); a secret goes to gh on its standard input, never on its command line.
//
//   ghRunner()                         the real gh: (args, { cwd, input, timeoutMs }) → { code, stdout, stderr }
//   ghFacts(dir, { gh })               { installed, signedIn, repo: { name, visibility, defaultBranch } | null,
//                                        onGitHub (the workflow is on GitHub), detail }
//   startRun(dir, o, { gh, sleep })    → { id, url }
//   waitRun(dir, id, { gh, sleep })    → { status, conclusion, url, step }   (onStep is told each step as it goes)
//   fetchRun(dir, id, into, { gh })    → { files: [names] }
//   dropArtifacts(dir, id, { gh })     the run's artifacts deleted on GitHub (a signed build, once fetched)
//   setSecrets(dir, values, { gh })    the signed job's secrets, each value on gh's standard input
//
// gh's own words are outside text: kept as `detail` (one line, at most 200 characters), never Hoprig's sentence.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { JOBS, RUNNER, WORKFLOW_NAME, artifactName } from './workflow.mjs';
import { NAME_RE, TEAM_RE } from './project.mjs';

const OUT_MAX = 2 * 1024 * 1024;
const FACT_MS = 15_000; // each question of ghFacts: a slow network says "not known" instead of holding the sheet
export const REPO_RE = /^[A-Za-z0-9-]{1,39}\/[A-Za-z0-9._-]{1,100}$/;
export const REF_RE = /^(?!-)(?!.*\.\.)[A-Za-z0-9._/-]{1,200}$/;
export const LABEL_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,59}$/;
export const FILE_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/;
const KEEP = /\.(png|mp4|json|log|zip|ipa|plist)$/;
const FILES_MAX = 50;

export class CloudError extends Error {
  constructor(message, { code = 'gh', detail = null, question = null } = {}) {
    super(message);
    this.code = code;
    this.detail = detail;
    this.question = question; // what a terminal asks for this yes, when the words depend on the repository
  }
}
/** gh's own words: the first line that says something, at most 200 characters. */
export const detailOf = (r) => (String((r && (r.stderr || r.stdout)) || '').split(/\r?\n/).map((l) => l.trim()).find(Boolean) || '').slice(0, 200) || null;

/** The real gh, by its name on PATH; asks nothing on a terminal, prints no colour and no update notice. */
export function ghRunner({ env = process.env } = {}) {
  return (args, { cwd, input = null, timeoutMs = 60_000 } = {}) => new Promise((resolve) => {
    let out = '';
    let err = '';
    let child;
    try {
      child = spawn('gh', args, { cwd, env: { ...env, GH_PROMPT_DISABLED: '1', NO_COLOR: '1', GH_NO_UPDATE_NOTIFIER: '1' }, stdio: [input === null ? 'ignore' : 'pipe', 'pipe', 'pipe'], windowsHide: true });
    } catch (e) {
      resolve({ code: 127, stdout: '', stderr: String((e && e.message) || e) });
      return;
    }
    const timer = setTimeout(() => child.kill(), timeoutMs);
    child.stdout.on('data', (d) => { if (out.length < OUT_MAX) out += d; });
    child.stderr.on('data', (d) => { if (err.length < OUT_MAX) err += d; });
    child.on('error', (e) => {
      clearTimeout(timer);
      resolve({ code: e && e.code === 'ENOENT' ? 127 : 1, stdout: out, stderr: err || String((e && e.message) || e) });
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      resolve({ code: code ?? 1, stdout: out, stderr: err });
    });
    if (input !== null) child.stdin.end(input);
  });
}

const json = (s) => {
  try {
    return JSON.parse(s);
  } catch {
    return null;
  }
};

/** What gh says about this folder's repository, with no word of his account (gh auth status is read for its exit code only). */
export async function ghFacts(dir, { gh }) {
  const t = { cwd: dir, timeoutMs: FACT_MS };
  const v = await gh(['--version'], t);
  if (v.code === 127) return { installed: false, signedIn: false, repo: null, onGitHub: false, detail: null };
  const a = await gh(['auth', 'status', '--hostname', 'github.com'], t);
  if (a.code !== 0) return { installed: true, signedIn: false, repo: null, onGitHub: false, detail: null };
  const r = await gh(['repo', 'view', '--json', 'nameWithOwner,visibility,defaultBranchRef'], t);
  const j = r.code === 0 ? json(r.stdout) : null;
  if (!j || !REPO_RE.test(j.nameWithOwner || '')) return { installed: true, signedIn: true, repo: null, onGitHub: false, detail: detailOf(r) };
  const repo = { name: j.nameWithOwner, visibility: String(j.visibility || '').toLowerCase() || 'unknown', defaultBranch: (j.defaultBranchRef && j.defaultBranchRef.name) || null };
  const w = await gh(['api', `repos/${repo.name}/actions/workflows/${WORKFLOW_NAME}`], t);
  const wj = w.code === 0 ? json(w.stdout) : null;
  return { installed: true, signedIn: true, repo, onGitHub: !!(wj && wj.state === 'active'), detail: null };
}

/** The words of a start, each checked: a value never begins with "-", never holds a line end. */
export function runFields({ job, runner = RUNNER, kind = 'flutter', container = '', scheme = '', team = '' }) {
  if (!JOBS.includes(job)) throw new CloudError('That is not a job of the workflow.', { code: 'bad-input' });
  const labels = String(runner).startsWith('[') ? json(runner) : [runner];
  if (!Array.isArray(labels) || !labels.length || !labels.every((l) => typeof l === 'string' && LABEL_RE.test(l))) throw new CloudError('That is not a runner label.', { code: 'bad-input' });
  if (!['flutter', 'xcode'].includes(kind)) throw new CloudError('That is not a kind of app the workflow builds.', { code: 'bad-input' });
  if (kind === 'xcode' && (!NAME_RE.test(container) || !/\.(xcworkspace|xcodeproj)$/.test(container) || !NAME_RE.test(scheme))) throw new CloudError('A plain Xcode project needs its .xcworkspace or .xcodeproj and a shared scheme.', { code: 'bad-input' });
  if (team && !TEAM_RE.test(team)) throw new CloudError('An Apple team id is 10 capital letters and digits.', { code: 'bad-input' });
  const f = { job, runner: String(runner), kind, ...(kind === 'xcode' ? { container, scheme } : {}), ...(team ? { team } : {}) };
  return Object.entries(f).flatMap(([k, v]) => ['-f', `${k}=${v}`]);
}

const LIST = (repo) => ['run', 'list', '-R', repo, '--workflow', WORKFLOW_NAME, '--event', 'workflow_dispatch', '--json', 'databaseId,url,createdAt', '--limit', '20'];
const idsOf = (r) => (r.code === 0 && Array.isArray(json(r.stdout)) ? json(r.stdout).filter((x) => x && Number.isSafeInteger(x.databaseId)) : []);

/** Start the workflow on `ref` and find its run: the address gh prints, else the one new run of the list. */
export async function startRun(dir, o, { gh, sleep = (ms) => new Promise((r) => setTimeout(r, ms)), every = 3000, tries = 20 }) {
  if (!REPO_RE.test(o.repo || '')) throw new CloudError('This folder has no GitHub repository gh can see.', { code: 'no-repo' });
  if (!REF_RE.test(o.ref || '')) throw new CloudError('That is not a branch name.', { code: 'bad-input' });
  const fields = runFields(o);
  const before = new Set(idsOf(await gh(LIST(o.repo), { cwd: dir })).map((x) => x.databaseId));
  const s = await gh(['workflow', 'run', WORKFLOW_NAME, '-R', o.repo, '--ref', o.ref, ...fields], { cwd: dir });
  if (s.code !== 0) throw new CloudError('GitHub did not start the run.', { code: 'not-started', detail: detailOf(s) });
  const m = /https:\/\/github\.com\/[^\s]+\/actions\/runs\/(\d+)/.exec(`${s.stdout}\n${s.stderr}`);
  if (m) return { id: Number(m[1]), url: m[0] };
  for (let i = 0; i < tries; i += 1) {
    await sleep(every);
    const hit = idsOf(await gh(LIST(o.repo), { cwd: dir })).find((x) => !before.has(x.databaseId));
    if (hit) return { id: hit.databaseId, url: typeof hit.url === 'string' && hit.url.startsWith('https://github.com/') ? hit.url : null };
  }
  throw new CloudError('GitHub took the start, but its run did not show within a minute: look in the Actions tab.', { code: 'not-found' });
}

/** Watch run `id` until it ends (or `until` ms pass): its status, conclusion and the step it is on. */
export async function waitRun(dir, id, { gh, repo, sleep = (ms) => new Promise((r) => setTimeout(r, ms)), every = 15_000, until = 60 * 60_000, onStep = () => {}, now = Date.now }) {
  const end = now() + until;
  let misses = 0;
  for (;;) {
    const r = await gh(['run', 'view', String(id), '-R', repo, '--json', 'status,conclusion,url,jobs'], { cwd: dir });
    const j = r.code === 0 ? json(r.stdout) : null;
    if (!j) {
      misses += 1;
      if (misses >= 5) throw new CloudError('GitHub did not answer about the run five times in a row.', { code: 'no-answer', detail: detailOf(r) });
    } else {
      misses = 0;
      const steps = Array.isArray(j.jobs) && j.jobs[0] && Array.isArray(j.jobs[0].steps) ? j.jobs[0].steps : [];
      const on = steps.find((x) => x && x.status === 'in_progress');
      const step = on && typeof on.name === 'string' ? on.name.slice(0, 80) : null;
      const v = { status: String(j.status || ''), conclusion: j.conclusion ? String(j.conclusion) : null, url: typeof j.url === 'string' && j.url.startsWith('https://github.com/') ? j.url : null, step };
      onStep(v);
      if (v.status === 'completed') return v;
    }
    if (now() > end) throw new CloudError('The run did not end within the time Hoprig waits; it goes on on GitHub.', { code: 'too-long' });
    await sleep(every);
  }
}

/** The files a run's artifact brought back, under `into`: plain names of the kinds Preview shows, at most FILES_MAX. */
export function filesIn(into) {
  const out = [];
  const walk = (d, depth) => {
    let names = [];
    try {
      names = fs.readdirSync(d, { withFileTypes: true });
    } catch {
      return;
    }
    for (const n of names) {
      if (out.length >= FILES_MAX) return;
      if (n.isDirectory() && depth < 3) walk(path.join(d, n.name), depth + 1);
      else if (n.isFile() && FILE_RE.test(n.name) && KEEP.test(n.name)) out.push(path.relative(into, path.join(d, n.name)).split(path.sep).join('/'));
    }
  };
  walk(into, 0);
  return out.sort();
}

/** Fetch the run's artifact of `job` into `into` (a folder of Hoprig's state). */
export async function fetchRun(dir, id, into, { gh, repo, job }) {
  fs.mkdirSync(into, { recursive: true });
  const r = await gh(['run', 'download', String(id), '-R', repo, '--name', artifactName(job), '--dir', into], { cwd: dir, timeoutMs: 15 * 60_000 });
  if (r.code !== 0) throw new CloudError('The run\'s files could not be fetched from GitHub.', { code: 'not-fetched', detail: detailOf(r) });
  return { files: filesIn(into) };
}

/** Delete the run's artifacts on GitHub (a signed build: it is on this computer now). → how many went. */
export async function dropArtifacts(dir, id, { gh, repo }) {
  const r = await gh(['api', `repos/${repo}/actions/runs/${Number(id)}/artifacts`], { cwd: dir });
  const j = r.code === 0 ? json(r.stdout) : null;
  const ids = j && Array.isArray(j.artifacts) ? j.artifacts.map((a) => a && a.id).filter(Number.isSafeInteger) : [];
  let gone = 0;
  for (const a of ids) if ((await gh(['api', '-X', 'DELETE', `repos/${repo}/actions/artifacts/${a}`], { cwd: dir })).code === 0) gone += 1;
  return gone;
}

/** Set the repository's secrets: { NAME: value }. The value goes on gh's standard input, never on its command line. */
export async function setSecrets(dir, values, { gh, repo }) {
  for (const [name, value] of Object.entries(values)) {
    if (!/^[A-Z][A-Z0-9_]{0,99}$/.test(name)) throw new CloudError('That is not a secret name.', { code: 'bad-input' });
    const r = await gh(['secret', 'set', name, '-R', repo], { cwd: dir, input: String(value) });
    if (r.code !== 0) throw new CloudError(`GitHub did not take the secret ${name}.`, { code: 'secret', detail: detailOf(r) });
  }
}
