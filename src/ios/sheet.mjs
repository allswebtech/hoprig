// Preview's iPhone block (web/chat/preview.js), its server half: for an app built for iPhone, the cloud route's state
// in one line, the one press it offers (write the workflow on his yes, or run the Simulator test on GitHub's Mac),
// the cost line, and the last run with its pictures and its video once fetched. The iPhone look is a device row of
// the sheet (devices.mjs); this block is the rest. A run started here is followed in this process; a run left
// running by a restart of the dashboard is followed again when the block is read.
//
// A Mac of his own comes first (route.mjs, the order `hoprig ios` uses): this Mac with Xcode, or a linked Mac that
// answers; then the one press runs the Simulator test there (macbuild.mjs) and the block says where. A linked Mac
// that sleeps is named with its line; the press then wakes it first. GitHub's Mac is the route when none holds.
//
//   makeIosSheet({ gh, now, io, macs }) → { view(dir), write(dir), run(dir), file(dir, id, name) }
//     macs: route.mjs realMacs (tests give their own: { facts(), mac(route), send, reach, wait, now })
import { CloudError, ghFacts, ghRunner } from './cloud.mjs';
import { costLine, iosDoctor } from './doctor.mjs';
import { begin, follow } from './job.mjs';
import { iosProject } from './project.mjs';
import { lastRun, runFile, saveRun } from './runs.mjs';
import { keyFacts } from './signing.mjs';
import { RUNNER, workflowState, writeWorkflow } from './workflow.mjs';
import { macRun } from './macbuild.mjs';
import { realMacs, resolveRoute } from './route.mjs';

export const FACTS_MS = 60_000; // gh is asked again after a minute (four calls of its own)
const fail = (status, message, code, detail) => Object.assign(new Error(message), { status, details: { code, ...(detail ? { detail } : {}) } });

/** The run as the page shows it: pictures and video by their route, never a path of this computer. */
export function runView(r) {
  if (!r) return null;
  const files = Array.isArray(r.files) ? r.files : [];
  const url = (n) => `/api/preview/ios/file/${r.id}/${n}`;
  return {
    id: r.id, job: r.job, state: r.state, conclusion: r.conclusion || null, step: r.step || null, url: r.url || null,
    startedAt: r.startedAt || null, endedAt: r.endedAt || null, why: r.why || null, detail: r.detail || null,
    pictures: files.filter((f) => /^[^/]+\.png$/.test(f)).map(url),
    video: files.filter((f) => /^[^/]+\.mp4$/.test(f)).map(url)[0] || null,
    ...(r.repo ? {} : { where: r.runner || 'a Mac' }), // a run on a Mac of his: which one
  };
}

export function makeIosSheet({ gh = ghRunner(), now = Date.now, io = {}, macs = realMacs({ cacheMs: FACTS_MS }) } = {}) {
  const facts = new Map(); // dir → { at, g }
  const following = new Map(); // run id → its promise
  const macRuns = new Map(); // run id → the promise of a run on a Mac of his
  const ghOf = async (dir, fresh = false) => {
    const k = facts.get(dir);
    if (!fresh && k && now() - k.at < FACTS_MS) return k.g;
    const g = await ghFacts(dir, { gh });
    facts.set(dir, { at: now(), g });
    return g;
  };
  const followIn = (dir, id) => {
    if (following.has(id)) return;
    const p = follow(dir, id, { gh, ...io }).catch(() => {}).finally(() => following.delete(id));
    following.set(id, p);
  };

  async function view(dir) {
    const p = iosProject(dir);
    if (!p.kind) return { show: false };
    const [g, mf] = await Promise.all([ghOf(dir), macs.facts()]);
    const flow = workflowState(dir);
    const d = iosDoctor({ os: mf.os, project: p, flutter: true, gh: g, workflow: flow, key: keyFacts(), runner: RUNNER, xcode: mf.xcode, macs: mf.macs });
    const c = d.rows.find((r) => r.id === 'cloud');
    const last = lastRun(dir);
    // A run on a Mac of his has no repository on GitHub (macbuild.mjs). One that a restart of the dashboard cut is not
    // followed again: it is said.
    if (last && last.state === 'running' && !last.repo && !macRuns.has(last.id)) {
      saveRun(dir, { id: last.id, state: 'done', conclusion: 'cancelled', why: 'The dashboard restarted while it ran.', endedAt: now() });
    } else if (last && (last.state === 'running' || last.state === 'fetching') && last.repo && !following.has(last.id)) followIn(dir, last.id);
    const cur = lastRun(dir);
    const busy = !!cur && (cur.state === 'running' || cur.state === 'fetching');
    const onMac = d.route && ['here', 'linked', 'wake'].includes(d.route.id) ? d.route : null;
    // The one press: run the test on his Mac, or write the workflow (his yes), or run it on GitHub's Mac; none while
    // a run goes or a step is his own.
    const press = busy ? null : onMac ? 'run' : c.state === 'ready' ? 'run' : flow === 'none' && g.repo ? 'write' : null;
    const mac = onMac ? { route: onMac.id, line: onMac.line, name: onMac.id === 'here' ? 'this Mac' : (mf.macs.find((m) => m.name === onMac.mac) || {}).label || onMac.mac } : null;
    return { show: true, kind: p.kind, mac, cloud: { state: c.state, line: c.line, next: c.next || null }, press, cost: costLine(g.repo ? g.repo.visibility : null, RUNNER, { source: false }), run: runView(cur) };
  }

  return {
    view,
    async write(dir) {
      const p = iosProject(dir);
      if (!p.kind) throw fail(409, p.why, 'no-app');
      const w = writeWorkflow(dir);
      if (w.error) throw fail(409, w.error, 'workflow');
      facts.delete(dir);
      return view(dir);
    },
    async run(dir) {
      const last = lastRun(dir);
      if (last && (last.state === 'running' || last.state === 'fetching')) throw fail(409, last.repo ? 'A run of this app is still going on GitHub\'s Mac.' : 'A run of this app is still going on a Mac.', 'busy');
      // A Mac of his own first: the run goes on behind this answer, the block follows it from its record (written
      // before macRun's first wait). A Mac that sleeps is woken first: this answer then waits up to a minute.
      const r = await resolveRoute({ ...(await macs.facts()), cloud: 'ready', look: null }, { need: 'test' }, { send: macs.send, reach: macs.reach, sleep: macs.wait, now: macs.now });
      if (r.id === 'here' || r.id === 'linked') {
        const p = macRun(dir, { job: 'test', mac: macs.mac(r) }, { asc: io.asc, wait: io.wait }).catch(() => {});
        const id = lastRun(dir) && lastRun(dir).id;
        if (id) {
          macRuns.set(id, p);
          p.finally(() => macRuns.delete(id));
        }
        return view(dir);
      }
      let rec;
      try {
        // Fresh facts: the workflow may have been pushed a moment ago.
        await ghOf(dir, true);
        rec = await begin(dir, { job: 'test' }, { gh, ...io });
      } catch (e) {
        if (e instanceof CloudError) throw fail(409, e.message, e.code, e.detail);
        throw e;
      }
      followIn(dir, rec.id);
      return view(dir);
    },
    file: (dir, id, name) => runFile(dir, id, name),
    /** For tests: the runs followed now. */
    settled: () => Promise.all([...following.values(), ...macRuns.values()]),
  };
}
