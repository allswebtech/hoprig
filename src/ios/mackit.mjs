// What PC setup's iPhone kit (src/pcsetup/kits.mjs, id 'ios') finds on a Mac. Each detect reads the Mac's own answers
// (sys.run: capture() of src/setup/system.mjs; sys.exists) and changes nothing. A part that needs Xcode first is held
// back with that reason while Xcode is missing, so the one yes never runs a step that cannot work yet.
//
//   detectXcode(sys)       Xcode in Applications (any Xcode*.app), or the one xcode-select names: its version
//   detectXcodeReady(sys)  xcode-select names Xcode's own folder, the licence is accepted, the first start is done
//   detectIosRuntime(sys)  an iOS simulator runtime simctl lists as available
//   detectIdb(sys)         idb on PATH
const XCODE_APP = '/Applications/Xcode.app';
const NEEDS_XCODE = 'Install Xcode first (Hoprig does not download it).';
const versionIn = (text) => (/Xcode\s+(\d+(?:\.\d+)*)/.exec(String(text || '')) || [])[1] || null;

/** An Xcode*.app name's rank: a release before a beta, then the higher version in the name ("Xcode-27.2.app" → 27.2). */
const rankOf = (n) => [/beta/i.test(n) ? 0 : 1, ...((/(\d+(?:\.\d+)*)/.exec(n) || [])[1] || '').split('.').filter(Boolean).map(Number)];
const higher = (a, b) => {
  for (let i = 0; i < Math.max(a.length, b.length); i += 1) if ((a[i] ?? -1) !== (b[i] ?? -1)) return (a[i] ?? -1) > (b[i] ?? -1);
  return false;
};

/**
 * The Xcode in Applications: Xcode.app, else of the other Xcode*.app there (Xcode-27.2.app, Xcode-beta.app) the highest
 * version in the name, a beta last, or null. sys.list(dir): the names in a folder ([] when it cannot be read).
 */
export function xcodeAppOf(sys) {
  if (sys.exists(XCODE_APP)) return XCODE_APP;
  const names = (sys.list ? sys.list('/Applications') : []).filter((n) => /^Xcode[^/]*\.app$/.test(n)).sort();
  const best = names.reduce((a, b) => (a === null || higher(rankOf(b), rankOf(a)) ? b : a), null);
  return best ? `/Applications/${best}` : null;
}

async function xcodeVersion(sys) {
  const r = await sys.run(['xcodebuild', '-version']);
  return r.ok ? versionIn(r.stdout) : null;
}

export async function detectXcode(sys) {
  const v = await xcodeVersion(sys);
  if (v) return { state: 'ok', version: v, detail: 'Xcode' };
  const app = xcodeAppOf(sys);
  if (app) return { state: 'ok', version: null, detail: `in Applications${app === XCODE_APP ? '' : ` as ${app.slice('/Applications/'.length)}`}; its command line tools are not chosen yet` };
  return { state: 'missing', version: null, detail: 'not found: Hoprig does not download it' };
}

export async function detectXcodeReady(sys) {
  const v = await xcodeVersion(sys);
  if (!v && !xcodeAppOf(sys)) return { state: 'missing', version: null, detail: '', hold: NEEDS_XCODE };
  const sel = await sys.run(['xcode-select', '-p']);
  if (!sel.ok || !/\.app\/Contents\/Developer\s*$/.test(sel.stdout)) return { state: 'missing', version: null, detail: 'the command line tools in use are not Xcode\'s' };
  // Both answer with exit 0 only when it is done (Xcode 9 and later).
  const lic = await sys.run(['xcodebuild', '-license', 'check']);
  if (!lic.ok) return { state: 'missing', version: null, detail: 'Xcode\'s licence is not accepted yet' };
  const first = await sys.run(['xcodebuild', '-checkFirstLaunchStatus']);
  if (!first.ok) return { state: 'missing', version: null, detail: 'Xcode\'s first start is not done yet' };
  return { state: 'ok', version: v, detail: 'ready' };
}

export async function detectIosRuntime(sys) {
  if (!(await xcodeVersion(sys)) && !xcodeAppOf(sys)) return { state: 'missing', version: null, detail: '', hold: NEEDS_XCODE };
  const r = await sys.run(['xcrun', 'simctl', 'list', 'runtimes', '--json']);
  let list = [];
  try {
    list = r.ok ? JSON.parse(r.stdout).runtimes || [] : [];
  } catch {
    list = [];
  }
  const ios = list.filter((x) => x && x.platform === 'iOS' && x.isAvailable !== false).map((x) => String(x.version || '')).filter(Boolean);
  if (!ios.length) return { state: 'missing', version: null, detail: 'no iOS simulator yet' };
  return { state: 'ok', version: ios.sort((a, b) => a.localeCompare(b, 'en', { numeric: true })).pop(), detail: 'iOS simulator' };
}

export async function detectIdb(sys) {
  return sys.has('idb') ? { state: 'ok', version: null, detail: 'idb' } : { state: 'missing', version: null, detail: 'not found' };
}
