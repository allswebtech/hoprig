// `hoprig ios doctor`: the routes to an iPhone app this computer has, what each is missing, the one next step, and
// what GitHub's Mac costs. One pure function of the facts (the CLI and Preview read them): no program, no clock.
//
// Routes: this computer when it is a Mac with Xcode, a linked Mac (Computers, by SSH; one that sleeps is woken), GitHub's
// Mac (gh signed in, the app on GitHub, the workflow there) and the iPhone look (any computer with Flutter, a Flutter
// app with a web version). The route line says which one a build takes now and why (route.mjs, the same order the
// run uses). No route ever asks for an Apple ID.
//
// facts: { os, project (project.mjs iosProject), flutter (Flutter is on this computer), gh (cloud.mjs ghFacts),
//          workflow (workflow.mjs workflowState), key (signing.mjs keyFacts), runner (the label a run would use),
//          xcode (Xcode's version on this Mac, or null), macs (route.mjs routeFacts: the linked Macs and their answer) }
import { chooseRoute } from './route.mjs';
import { RUNNER, WORKFLOW_REL } from './workflow.mjs';

/** GitHub's prices, from its own page (read 20 Dec 2026). A larger runner is billed in public repositories too. */
export const PRICES = Object.freeze({
  source: 'https://docs.github.com/en/billing/reference/actions-runner-pricing',
  read: '20 Dec 2026',
  standard: 0.062, // macOS 3-core or 4-core (M1 or Intel), per minute
  larger: 0.102, // macOS 5-core (M2 Pro), per minute
  included: 12, // GitHub Free: the monthly usage included, in US dollars (docs.github.com, GitHub Actions billing)
});
/** How long such runs take: public Flutter apps' iPhone jobs on GitHub's Mac, 7 to 21 minutes (round research, 19 Dec 2026). */
export const MINUTES = Object.freeze([10, 20]);
const usd = (n) => `$${n.toFixed(2)}`;
export const isLarger = (label) => /-(x?large)$/.test(String(label || ''));

/** The cost line for a run on `runner` in a repository of `visibility` ('public', 'private', 'internal', or unknown);
 *  source: false leaves out the price page's address (the page's block, where it is one press away in the docs). */
export function costLine(visibility, runner = RUNNER, { source = true } = {}) {
  const larger = isLarger(runner);
  const per = larger ? PRICES.larger : PRICES.standard;
  const run = `a run of ${MINUTES[0]} to ${MINUTES[1]} minutes is about ${usd(per * MINUTES[0])} to ${usd(per * MINUTES[1])}`;
  const src = source ? ` (GitHub's price page, read ${PRICES.read}: ${PRICES.source})` : '';
  if (visibility === 'public' && !larger) return `Cost: free. GitHub's standard Mac runner costs nothing in a public repository${src}.`;
  const paid = `GitHub's ${larger ? 'larger' : 'standard'} Mac runner costs $${per} a minute`;
  const after = larger ? '' : ` after the usage your plan includes (GitHub Free includes $${PRICES.included} a month)`;
  if (visibility === 'public') return `Cost: ${paid}, also in a public repository; ${run}${src}.`;
  if (visibility === 'private' || visibility === 'internal') return `Cost: ${paid} in a private repository${after}; ${run}${src}.`;
  return `Cost: free in a public repository; in a private one ${paid}${after}; ${run}${src}.`;
}

/** The rows, the next step and the cost line. */
export function iosDoctor(f) {
  const p = f.project || { kind: null, why: 'Hoprig found no iPhone app in this folder.' };
  const rows = [];
  // The iPhone look.
  if (p.kind !== 'flutter') rows.push({ id: 'look', name: 'iPhone look', state: 'not-for-this', line: 'only for a Flutter app' });
  else if (!p.web) rows.push({ id: 'look', name: 'iPhone look', state: 'missing', line: 'the app has no web version yet (flutter create --platforms web .)' });
  else if (!f.flutter) rows.push({ id: 'look', name: 'iPhone look', state: 'missing', line: 'needs Flutter on this computer (PC setup has it)' });
  else rows.push({ id: 'look', name: 'iPhone look', state: 'ready', line: 'the web version with iPhone widgets and scrolling, not a real iPhone: Preview, iPhone look' });
  // GitHub's Mac.
  const g = f.gh || {};
  const cloud = (state, line, next) => rows.push({ id: 'cloud', name: 'GitHub\'s Mac', state, line, next });
  if (!p.kind) cloud('missing', p.why, null);
  else if (p.kind === 'xcode' && !p.schemes.length) cloud('missing', 'the Xcode project has no shared scheme, which a fresh checkout needs', 'In Xcode: Product, Scheme, Manage Schemes, tick Shared; then commit the xcshareddata folder.');
  else if (!g.installed) cloud('missing', 'needs GitHub\'s gh on this computer', 'Install gh from PC setup (the GitHub CLI kit).');
  else if (!g.signedIn) cloud('missing', 'gh is not signed in to GitHub', 'Sign gh in once, in a terminal: gh auth login');
  else if (!g.repo) cloud('missing', 'this folder has no GitHub repository gh can see', 'Put this project on GitHub, then run this again.');
  else if (f.workflow === 'none') cloud('missing', `the workflow is not in the app yet (${WORKFLOW_REL})`, 'hoprig ios test: it asks before it writes the workflow.');
  else if (f.workflow === 'changed' && !g.onGitHub) cloud('missing', `${WORKFLOW_REL} is there with another text, and not on GitHub`, `Commit and push ${WORKFLOW_REL} to ${g.repo.defaultBranch || 'the default branch'}.`);
  else if (!g.onGitHub) cloud('missing', `the workflow is in the app, not yet on GitHub's ${g.repo.defaultBranch || 'default branch'}`, `Commit and push ${WORKFLOW_REL} to ${g.repo.defaultBranch || 'the default branch'}; GitHub starts a workflow only from there.`);
  else cloud('ready', `${g.repo.name}, runner ${f.runner || RUNNER}: an unsigned build, the Simulator tests with pictures and a video`, null);
  // A Mac of his own: this one, and the linked ones.
  if (f.os === 'darwin') {
    rows.push(f.xcode
      ? { id: 'mac', name: 'This Mac', state: 'ready', line: `Xcode ${f.xcode}: builds, tests and publishes here; the iPhone simulator opens in Preview` }
      : { id: 'mac', name: 'This Mac', state: 'missing', line: 'no Xcode yet', next: 'Set up this computer, its iPhone kit: hoprig pc setup --kits ios' });
  }
  for (const m of f.macs || []) {
    const id = `linked:${m.name}`;
    if (m.reach === true) rows.push({ id, name: m.label, state: 'ready', line: 'linked, it answers: builds, tests and publishes there' });
    else if ((m.wake || []).length) rows.push({ id, name: m.label, state: 'asleep', line: 'linked, it does not answer now: a run sends one wake packet first (a Mac that sleeps wakes; one that is shut down does not)' });
    else rows.push({ id, name: m.label, state: 'missing', line: 'linked, it does not answer now, and Hoprig kept no address to wake it (add it again by SSH while it is on)' });
  }
  // The key, for publish only.
  const k = f.key || {};
  rows.push({ id: 'key', name: 'Signing key', state: k.given ? 'ready' : 'missing', line: k.given ? 'an App Store Connect API key is given (for hoprig ios publish)' : 'not given; needed only to publish: hoprig ios key <AuthKey_<key id>.p8> --issuer <issuer id>' });

  const c = rows.find((r) => r.id === 'cloud');
  const look = rows.find((r) => r.id === 'look');
  const mac = rows.find((r) => r.id === 'mac');
  const route = p.kind ? chooseRoute({ os: f.os, xcode: f.xcode || null, macs: f.macs || [], cloud: c.state, look: look.state }, { need: 'build' }) : null;
  let next;
  if (route && (route.id === 'here' || route.id === 'linked' || route.id === 'wake')) next = `hoprig ios test: the iPhone simulator tests on ${route.id === 'here' ? 'this Mac' : (f.macs.find((m) => m.name === route.mac) || {}).label}, with two pictures in Preview.`;
  else if (mac && mac.next && c.state !== 'ready') next = mac.next;
  else if (c.state === 'ready') next = 'hoprig ios test: an unsigned build and the Simulator tests on GitHub\'s Mac; the pictures and the video show in Preview.';
  else if (c.next) next = c.next;
  else if (look.state === 'ready') next = 'Open the iPhone look in Preview.';
  else next = p.why || 'Open a folder with a Flutter app or an Xcode project.';
  const visibility = g.repo ? g.repo.visibility : null;
  return { rows, next, route: route && route.id ? { id: route.id, mac: route.mac, line: route.line } : null, cost: costLine(visibility, f.runner || RUNNER) };
}

const MARK = { ready: 'ready', missing: 'missing', asleep: 'asleep', 'not-for-this': 'not for this app' };
/** The doctor as lines of text. */
export function doctorText(d, name) {
  const w = Math.max(...d.rows.map((r) => r.name.length));
  return [
    `iPhone, for ${name}:`,
    ...d.rows.map((r) => `  ${r.name.padEnd(w)}  ${MARK[r.state]}: ${r.line}`),
    // The route line when a Mac is in it: with no Mac at all, GitHub's Mac row says it already.
    ...(d.route && (d.route.id !== 'cloud' || d.rows.some((r) => r.id.startsWith('linked:'))) ? [`Route now: ${d.route.line}`] : []),
    `Next step: ${d.next}`,
    d.cost,
    'No step asks for an Apple ID.',
  ].join('\n');
}
