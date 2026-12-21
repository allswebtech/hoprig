// `hoprig ios`: an iPhone app built, tested and published from the project folder you are in, on the first route that
// holds (src/ios/route.mjs): this Mac, a linked Mac (woken first when it sleeps), GitHub's Mac through your own gh
// sign-in; the iPhone look runs in Preview. No step asks for an Apple ID.
import path from 'node:path';
import readline from 'node:readline/promises';
import { CODING_TOOL_VARS } from '../addons/gatewaycli.mjs';
import { tilde } from '../paths.mjs';
import { moveOldAppleKey } from '../store/keys.mjs';
import { DONE } from '../store/words.mjs';
import { CloudError, ghFacts, ghRunner } from './cloud.mjs';
import { doctorText, iosDoctor } from './doctor.mjs';
import { begin, follow } from './job.mjs';
import { iosProject } from './project.mjs';
import { listRuns, runDir } from './runs.mjs';
import { keyFacts, saveKey } from './signing.mjs';
import { RUNNER, WORKFLOW_REL, workflowState } from './workflow.mjs';
import { macRun } from './macbuild.mjs';
import { realMacs, resolveRoute } from './route.mjs';

export const USAGE = `usage:
  hoprig ios doctor            what this computer can do for the iPhone app in this folder, which route a run takes, the cost
  hoprig ios test              the Simulator tests and two pictures of the app (on GitHub's Mac also a short video)
  hoprig ios build             an unsigned build of the app
  hoprig ios publish           an App Store build signed with your API key, then the upload
  test, build and publish run on this Mac, else on a linked Mac (woken first when it sleeps), else on GitHub's Mac
  hoprig ios key <AuthKey_<key id>.p8> --issuer <issuer id>    give the App Store Connect API key once (for publish);
                               the same key as hoprig store key apple: give it to one of them
  hoprig ios runs              the last runs of this app and where their files are
options of test, build and publish:
  --yes                        yes to writing ${WORKFLOW_REL} into the app, and (publish) to putting the key
                               into the repository's secrets on GitHub; without it Hoprig asks on a terminal
  --runner <label>             GitHub's runner (default ${RUNNER}; a larger one is billed also in a public repository)
  --ref <branch>               the branch to build (default: the branch you are on)
  --team <team id>             the Apple team id of the signed build, when the project names none
  --on <this | github | computer>   run there and nowhere else (a computer: its name under hoprig machines)`;

const JOB_OF = { test: 'test', build: 'build', publish: 'signed' };
const ASKS = {
  'ask-workflow': ['workflow', `Write ${WORKFLOW_REL} into this app? It runs only when you or hoprig ios start it. [y/N] `],
  'ask-secrets': ['secrets', 'Put your App Store Connect API key into this repository\'s secrets on GitHub? [y/N] '],
};

/** --name value pairs and the plain words. */
function options(args) {
  const o = { _: [] };
  for (let i = 0; i < args.length; i += 1) {
    const a = args[i];
    if (a === '--yes' || a === '-y') o.yes = true;
    else if (['--runner', '--ref', '--team', '--issuer', '--key-id', '--on'].includes(a)) {
      if (i + 1 >= args.length || args[i + 1].startsWith('--')) return { error: `${a} needs a value` };
      o[a.slice(2)] = args[(i += 1)];
    } else if (a.startsWith('-')) return { error: `${a} is not an option of hoprig ios` };
    else o._.push(a);
  }
  return o;
}

const ends = { success: 'Done: it went through.', failure: 'Done: it failed.', cancelled: 'Done: cancelled on GitHub.', timed_out: 'Done: GitHub stopped it at its time limit.' };

/**
 * o (tests): { cwd, env, gh, log, err, ask(question) → yes, sleep, every, asc, facts: { os, flutter },
 *   macs: { facts() → route.mjs routeFacts, mac(route) → the Mac to run on, send, reach(name), wait, now } } → an exit code.
 */
export async function main(args = [], o = {}) {
  const log = o.log || ((s) => console.log(s));
  const err = o.err || ((s) => console.error(s));
  const [sub, ...rest] = args;
  if (!sub || ['-h', '--help', 'help'].includes(sub) || rest.some((a) => a === '-h' || a === '--help' || a === 'help')) {
    (sub ? log : err)(USAGE);
    return sub ? 0 : 2;
  }
  const op = options(rest);
  if (op.error) {
    err(`hoprig ios: ${op.error}\n${USAGE}`);
    return 2;
  }
  // A publish uploads to TestFlight, seen by the testers, and on GitHub's Mac puts the App Store Connect key into the
  // repository's secrets: the owner's own terminal only, as hoprig store upload. In a shell a coding tool or Hoprig
  // started it is refused before a route is taken, whatever --yes says.
  const tool = sub === 'publish' && CODING_TOOL_VARS.find((k) => (o.env || process.env)[k]);
  if (tool) {
    err(`hoprig ios publish: this is yours alone: run it in your own terminal, not in a session or a terminal of the dashboard (${tool} is set here)`);
    return 1;
  }
  const dir = o.cwd || process.cwd();
  const gh = o.gh || ghRunner();
  const moved = moveOldAppleKey();
  if (moved) log(DONE.appleKeyMoved(moved.keyId));
  const macs = o.macs || realMacs();
  if (sub === 'doctor') {
    const flutter = o.facts && 'flutter' in o.facts ? o.facts.flutter : await flutterHere();
    const [g, mf] = await Promise.all([ghFacts(dir, { gh }), macs.facts()]);
    const d = iosDoctor({ os: (o.facts && o.facts.os) || mf.os, project: iosProject(dir), flutter, gh: g, workflow: workflowState(dir), key: keyFacts(), runner: op.runner || RUNNER, xcode: mf.xcode, macs: mf.macs });
    log(doctorText(d, path.basename(dir)));
    return 0;
  }
  if (sub === 'key') {
    if (op._.length !== 1) {
      err(USAGE);
      return 2;
    }
    const r = saveKey({ from: path.resolve(dir, op._[0]), keyId: op['key-id'] || null, issuerId: op.issuer });
    if (r.error) {
      err(`hoprig ios key: ${r.error}`);
      return 1;
    }
    log(DONE.appleKey(r.keyId));
    return 0;
  }
  if (sub === 'runs') {
    const runs = listRuns(dir);
    if (!runs.length) log('No run of this app on GitHub\'s Mac yet.');
    for (const r of runs) log(`${r.id}  ${r.job}  ${r.state}${r.conclusion ? ` (${r.conclusion})` : ''}  ${r.files && r.files.length ? tilde(runDir(dir, r.id)) : ''}`.trimEnd());
    return 0;
  }
  const job = JOB_OF[sub];
  if (!job) {
    err(`hoprig ios: ${sub} is not a command of hoprig ios\n${USAGE}`);
    return 2;
  }
  const io = { gh, sleep: o.sleep, every: o.every, asc: o.asc, onStep: stepper(log) };
  // A Mac of his own first (route.mjs); GitHub's Mac when none holds. A pinned route that cannot run is said.
  if (op.on !== 'github') {
    const r = await resolveRoute({ ...(await macs.facts()), cloud: 'ready', look: null }, { need: sub === 'test' ? 'test' : sub === 'publish' ? 'publish' : 'build', pin: op.on || null }, { send: macs.send, reach: macs.reach, sleep: macs.wait, now: macs.now });
    for (const l of r.said) log(l);
    if (!r.id) {
      err(`hoprig ios ${sub}: ${r.line}`);
      return 1;
    }
    if (r.id === 'here' || r.id === 'linked') {
      log(r.line);
      const rec = await macRun(dir, { job, mac: macs.mac(r), team: op.team || null }, { onStep: stepper(log), asc: o.asc, wait: o.macWait });
      if (rec.conclusion !== 'success') {
        err(`hoprig ios ${sub}: ${rec.why || 'it failed.'}`);
        if (rec.detail) err(rec.detail);
      } else log(`Done: it went through on ${rec.runner}.`);
      if (rec.files && rec.files.length) log(`Files in ${tilde(runDir(dir, rec.id))}: ${rec.files.join(', ')}`);
      if (job === 'test' && rec.files && rec.files.length) log('The pictures show in Preview, in the iPhone block of this project.');
      const up = listRuns(dir).find((x) => x.id === rec.id);
      if (up && up.upload) log(up.upload.line);
      return rec.conclusion === 'success' ? 0 : 1;
    }
    if (r.said.length || (await macs.facts()).macs.length) log(r.line);
  }
  const yes = { workflow: !!op.yes, secrets: !!op.yes };
  let rec;
  for (;;) {
    try {
      rec = await begin(dir, { job, runner: op.runner || RUNNER, ref: op.ref || null, team: op.team || null, yes }, io);
      break;
    } catch (e) {
      if (!(e instanceof CloudError)) throw e;
      const a = ASKS[e.code];
      const ask = o.ask || (process.stdin.isTTY ? terminalAsk : null);
      if (a && !yes[a[0]] && ask && (await ask(e.question || a[1]))) {
        yes[a[0]] = true;
        continue;
      }
      err(`hoprig ios ${sub}: ${e.message}${a ? ' (or run it again with --yes)' : ''}`);
      if (e.detail) err(`GitHub's gh said: ${e.detail}`);
      return 1;
    }
  }
  log(`Started on GitHub's Mac (${rec.runner}, branch ${rec.ref})${rec.url ? `: ${rec.url}` : '.'}`);
  const end = await follow(dir, rec.id, io);
  if (end.state === 'failed') {
    err(`hoprig ios ${sub}: ${end.why}`);
    if (end.detail) err(`GitHub's gh said: ${end.detail}`);
    return 1;
  }
  log(ends[end.conclusion] || `Done: ${end.conclusion}.`);
  if (end.files.length) log(`Files in ${tilde(runDir(dir, end.id))}: ${end.files.join(', ')}`);
  if (job === 'test' && end.files.some((f) => f.endsWith('.png'))) log('The pictures and the video show in Preview, in the iPhone block of this project.');
  if (end.upload) log(end.upload.line);
  return end.conclusion === 'success' && (!end.upload || end.upload.ok) ? 0 : 1;
}

/** Each new step of the run, once. */
function stepper(log) {
  let last = null;
  return (v) => {
    if (v.step && v.step !== last) log(`  ${v.step}`);
    last = v.step || last;
  };
}

async function terminalAsk(q) {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  try {
    return /^y(es)?$/i.test((await rl.question(q)).trim());
  } finally {
    rl.close();
  }
}

async function flutterHere() {
  try {
    const { sysFacts } = await import('../pcsetup/detect.mjs');
    const { detectFlutter } = await import('../pcsetup/devplaces.mjs');
    return (await detectFlutter(await sysFacts())).state === 'ok';
  } catch {
    return false;
  }
}
