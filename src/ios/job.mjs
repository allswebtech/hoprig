// One run of the iPhone workflow on GitHub's Mac, from start to the files on this computer: what `hoprig ios build`,
// `test` and `publish` and Preview's iPhone block do. begin() checks and starts (it returns as soon as GitHub has the
// run); follow() watches it, fetches its files, and for a signed build deletes its artifact on GitHub and hands the
// .ipa to the upload (upload.mjs). Each step is saved in runs.mjs, so Preview shows the run whoever started it.
//
//   begin(dir, { job, runner, ref, team, yes }, io) → the run's record
//     yes: { workflow } (write the workflow into the app), { secrets } (send the key to the repository's secrets)
//     Refused with CloudError code 'ask-workflow' / 'ask-secrets' when his yes is needed and not given.
//   follow(dir, id, io) → the run's record when it ended
//   io: { gh, sleep, now, onStep, asc, every }
import fs from 'node:fs';
import path from 'node:path';
import { CloudError, dropArtifacts, fetchRun, ghFacts, startRun, waitRun, setSecrets } from './cloud.mjs';
import { iosProject } from './project.mjs';
import { listRuns, projectRoot, runDir, saveRun } from './runs.mjs';
import { readKey, secretsMark, secretsOf } from './signing.mjs';
import { uploadIpa } from './upload.mjs';
import { RUNNER, WORKFLOW_REL, workflowState, writeWorkflow } from './workflow.mjs';
import { gitHead } from '../preview/runner.mjs';

const sentFile = (dir) => path.join(projectRoot(dir), 'secrets.json');
const readSent = (dir) => {
  try {
    return JSON.parse(fs.readFileSync(sentFile(dir), 'utf8'));
  } catch {
    return {};
  }
};
const writeSent = (dir, v) => {
  fs.mkdirSync(projectRoot(dir), { recursive: true, mode: 0o700 });
  fs.writeFileSync(sentFile(dir), `${JSON.stringify(v)}\n`, { mode: 0o600 });
};

/** A repository's visibility as the question says it ("a public repository"): the owner reads where his key goes. */
const VISIBLE = { public: 'a public repository', private: 'a private repository', internal: 'an internal repository' };
export const visibilityWords = (v) => VISIBLE[v] || 'a repository gh did not say is public or private';

/** Check, then start one run. Nothing is written or sent without its yes. */
export async function begin(dir, { job, runner = RUNNER, ref = null, team = null, yes = {} }, io) {
  const now = io.now || Date.now;
  const p = iosProject(dir);
  if (!p.kind) throw new CloudError(p.why, { code: 'no-app' });
  if (p.kind === 'xcode' && !p.schemes.length) throw new CloudError('The Xcode project has no shared scheme, which a fresh checkout on GitHub\'s Mac needs.', { code: 'no-scheme' });
  const g = await ghFacts(dir, io);
  if (!g.installed) throw new CloudError('GitHub\'s gh is not on this computer (PC setup has it).', { code: 'no-gh' });
  if (!g.signedIn) throw new CloudError('GitHub\'s gh is not signed in: sign it in once, in a terminal, with gh auth login.', { code: 'gh-signin' });
  if (!g.repo) throw new CloudError('This folder has no GitHub repository gh can see.', { code: 'no-repo', detail: g.detail });
  const flow = workflowState(dir);
  if (flow === 'none') {
    if (!yes.workflow) throw new CloudError(`Hoprig would write ${WORKFLOW_REL} into the app; say yes first.`, { code: 'ask-workflow' });
    const w = writeWorkflow(dir);
    if (w.error) throw new CloudError(w.error, { code: 'workflow' });
  }
  if (!g.onGitHub) throw new CloudError(`${WORKFLOW_REL} is in the app, not yet on GitHub's ${g.repo.defaultBranch || 'default branch'}: commit and push it, then start again.`, { code: 'push-workflow' });
  let key = null;
  if (job === 'signed') {
    key = readKey();
    if (!key) throw new CloudError('No App Store Connect API key is given: hoprig ios key <AuthKey_<key id>.p8> --issuer <issuer id>.', { code: 'no-key' });
    const mark = secretsMark(key, g.repo.name);
    if (readSent(dir).mark !== mark) {
      const where = `${g.repo.name} on GitHub, ${visibilityWords(g.repo.visibility)}`;
      if (!yes.secrets) throw new CloudError(`Hoprig would put the API key into the secrets of ${where}, for the signed build; say yes first.`, { code: 'ask-secrets', question: `Put your App Store Connect API key into the secrets of ${where}? [y/N] ` });
      await setSecrets(dir, secretsOf(key), { gh: io.gh, repo: g.repo.name });
      writeSent(dir, { repo: g.repo.name, mark });
    }
  }
  const branch = ref || gitHead(dir).branch || g.repo.defaultBranch;
  const fields = { job, runner, kind: p.kind, ...(p.kind === 'xcode' ? { container: p.container, scheme: p.schemes[0] } : {}), team: team || p.team || '' };
  const started = await startRun(dir, { ...fields, repo: g.repo.name, ref: branch }, io);
  return saveRun(dir, { id: started.id, job, runner, ref: branch, state: 'running', conclusion: null, step: null, url: started.url, startedAt: now(), endedAt: null, files: [], why: null, detail: null, repo: g.repo.name });
}

/** Watch run `id` to its end, fetch its files; a signed build: its artifact deleted on GitHub, the .ipa uploaded. */
export async function follow(dir, id, io) {
  const now = io.now || Date.now;
  const rec = listRuns(dir).find((r) => r.id === id);
  if (!rec) throw new CloudError('Hoprig knows no such run.', { code: 'no-run' });
  const g = await ghFacts(dir, io);
  if (!g.repo) return saveRun(dir, { id, state: 'failed', why: 'GitHub\'s gh cannot see the repository any more.', endedAt: now() });
  const repo = g.repo.name;
  let end;
  try {
    end = await waitRun(dir, id, { ...io, repo, onStep: (v) => { saveRun(dir, { id, step: v.step, url: v.url || rec.url }); if (io.onStep) io.onStep(v); } });
  } catch (e) {
    return saveRun(dir, { id, state: 'failed', why: e.message, detail: e.detail || null, endedAt: now() });
  }
  saveRun(dir, { id, state: 'fetching', step: null, conclusion: end.conclusion });
  let files = [];
  try {
    files = (await fetchRun(dir, id, runDir(dir, id), { gh: io.gh, repo, job: rec.job })).files;
  } catch (e) {
    return saveRun(dir, { id, state: 'failed', conclusion: end.conclusion, why: e.message, detail: e.detail || null, endedAt: now() });
  }
  if (rec.job === 'signed') await dropArtifacts(dir, id, { gh: io.gh, repo });
  let done = saveRun(dir, { id, state: 'done', conclusion: end.conclusion, files, endedAt: now() });
  const ipa = files.find((f) => f.endsWith('.ipa'));
  const key = readKey();
  if (rec.job === 'signed' && end.conclusion === 'success' && ipa && key) {
    const u = await uploadIpa({ ipa: path.join(runDir(dir, id), ...ipa.split('/')), key, root: dir }, { asc: io.asc });
    done = saveRun(dir, { id, upload: u });
  }
  return done;
}
