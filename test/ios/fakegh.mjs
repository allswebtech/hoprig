// A made-up GitHub as `gh` answers it, for the tests of the iPhone cloud route (src/ios/cloud.mjs, job.mjs, cli.mjs).
// Nothing reaches GitHub: the function answers each call from its own world and records it (the words, the cwd and
// what came on its standard input). A run goes queued → in_progress (its steps) → completed; its artifact is made-up
// files written into the folder `gh run download --dir` names.
import fs from 'node:fs';
import path from 'node:path';

// The first bytes of a PNG and of an MP4 (ftyp box): enough for a file that says what it is; not a picture.
export const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0x0d, 0x49, 0x48, 0x44, 0x52]);
export const MP4 = Buffer.from([0, 0, 0, 0x18, 0x66, 0x74, 0x79, 0x70, 0x6d, 0x70, 0x34, 0x32]);

const ok = (stdout = '') => ({ code: 0, stdout, stderr: '' });
const bad = (stderr, code = 1) => ({ code, stdout: '', stderr });

/**
 * w: { installed, signedIn, repo ({ nameWithOwner, visibility, defaultBranchRef }) | null, onGitHub, printUrl,
 *      conclusion, steps, files ({ name: Buffer|string }), startFails }
 */
export function fakeGh(over = {}) {
  const w = {
    installed: true,
    signedIn: true,
    repo: { nameWithOwner: 'shop-owner/shop-app', visibility: 'PUBLIC', defaultBranchRef: { name: 'main' } },
    onGitHub: true,
    printUrl: true,
    conclusion: 'success',
    steps: ['Simulator', 'Tests', 'Pictures and a video'],
    files: { 'screen-1.png': PNG, 'screen-2.png': PNG, 'video.mp4': MP4, 'result.json': '{"job":"test","tests":"0"}\n', 'test.log': 'All tests passed!\n' },
    startFails: null,
    ...over,
  };
  const calls = [];
  const runs = []; // { id, polls }
  let next = 9100001;
  const gh = async (args, o = {}) => {
    calls.push({ args: [...args], cwd: o.cwd, input: o.input ?? null });
    if (!w.installed) return { code: 127, stdout: '', stderr: 'spawn gh ENOENT' };
    const [a, b] = args;
    if (a === '--version') return ok('gh version 2.83.0 (2026-12-01)\n');
    if (a === 'auth') return w.signedIn ? ok('') : bad('You are not logged into any GitHub hosts. To log in, run: gh auth login');
    if (!w.signedIn) return bad('To get started with GitHub CLI, please run:  gh auth login', 4);
    if (a === 'repo' && b === 'view') return w.repo ? ok(JSON.stringify(w.repo)) : bad('no git remotes found');
    if (a === 'api' && args.length === 2 && /\/actions\/workflows\/hoprig-ios\.yml$/.test(b)) return w.onGitHub ? ok(JSON.stringify({ id: 77, state: 'active', path: '.github/workflows/hoprig-ios.yml' })) : bad('HTTP 404: Not Found');
    if (a === 'run' && b === 'list') return ok(JSON.stringify(runs.map((r) => ({ databaseId: r.id, url: `https://github.com/${w.repo.nameWithOwner}/actions/runs/${r.id}`, createdAt: '2026-12-20T09:00:00Z' }))));
    if (a === 'workflow' && b === 'run') {
      if (w.startFails) return bad(w.startFails);
      const id = next++;
      runs.push({ id, polls: 0, fields: args });
      return w.printUrl ? ok(`✓ Created workflow_dispatch event for hoprig-ios.yml at main\n\nhttps://github.com/${w.repo.nameWithOwner}/actions/runs/${id}\n`) : ok('✓ Created workflow_dispatch event for hoprig-ios.yml at main\n');
    }
    if (a === 'run' && b === 'view') {
      const r = runs.find((x) => String(x.id) === args[2]);
      if (!r) return bad('HTTP 404');
      r.polls += 1;
      const i = r.polls - 1;
      const done = i >= w.steps.length;
      const steps = w.steps.map((name, k) => ({ name, status: done || k < i ? 'completed' : k === i ? 'in_progress' : 'queued' }));
      return ok(JSON.stringify({ status: done ? 'completed' : 'in_progress', conclusion: done ? w.conclusion : '', url: `https://github.com/${w.repo.nameWithOwner}/actions/runs/${r.id}`, jobs: [{ name: 'ios', steps }] }));
    }
    if (a === 'run' && b === 'download') {
      const into = args[args.indexOf('--dir') + 1];
      fs.mkdirSync(into, { recursive: true });
      for (const [name, body] of Object.entries(w.files)) fs.writeFileSync(path.join(into, name), body);
      return ok('');
    }
    if (a === 'api' && /\/actions\/runs\/\d+\/artifacts$/.test(b)) return ok(JSON.stringify({ artifacts: [{ id: 501, name: 'hoprig-ios-signed' }] }));
    if (a === 'api' && b === '-X' && args[2] === 'DELETE') return ok('');
    if (a === 'secret' && b === 'set') return ok('');
    return bad(`the made-up gh does not know: ${args.join(' ')}`);
  };
  return { gh, calls, runs, w };
}
