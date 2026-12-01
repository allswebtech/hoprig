// The terminal menus: choose a profile, continue a session elsewhere, add a profile.
import { spawnSync } from 'node:child_process';
import readline from 'node:readline';
import { getAutoSwitch, limitedProfiles, unavailableProfiles, usableOrder } from './autoswitch.mjs';
import { isOffered } from './codetools/offered.mjs';
import { loadConfig } from './config.mjs';
import { chooseDefault, lastProviderIn } from './defaultprovider.mjs';
import { providerFacts, speedVerdicts } from './routerstate.mjs';
import { tilde } from './paths.mjs';
import { isSubscriptionToken, SUBSCRIPTION_TOKEN_SENTENCE, withoutSecrets } from './secretenv.mjs';
import { presetProfile, presetRows } from './providers/presets.mjs';
import { listProfiles, publicProfile, readProfile, servesTools, validName, writeProfile } from './profiles.mjs';
import { sessionsIn } from './sessions.mjs';

const out = (s = '') => process.stdout.write(s + '\n');
const dim = (s) => (process.stdout.isTTY ? `\x1b[2m${s}\x1b[0m` : s);
const bold = (s) => (process.stdout.isTTY ? `\x1b[1m${s}\x1b[0m` : s);

/** Ask for one line. Resolves to null on Ctrl+C or Ctrl+D. */
export function ask(question) {
  return new Promise((resolve) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
    let answered = false;
    const finish = (v) => {
      if (answered) return;
      answered = true;
      rl.close();
      resolve(v);
    };
    rl.on('SIGINT', () => { out(); finish(null); });
    rl.on('close', () => finish(null));
    rl.question(question, (a) => finish(a.trim()));
  });
}

/** Ask for a secret: nothing is echoed. Resolves to null on Ctrl+C. */
export function askHidden(question) {
  const { stdin, stdout } = process;
  if (!stdin.isTTY) return ask(question);
  return new Promise((resolve) => {
    stdout.write(question);
    let buf = '';
    stdin.setRawMode(true);
    stdin.resume();
    stdin.setEncoding('utf8');
    const finish = (v) => {
      stdin.off('data', onData);
      stdin.setRawMode(false);
      stdin.pause();
      stdout.write('\n');
      resolve(v);
    };
    const onData = (chunk) => {
      // A paste may arrive wrapped in terminal escape sequences; they are not part of the secret.
      for (const ch of chunk.replace(/\x1b\[[0-9;]*[~A-Za-z]/g, '')) {
        if (ch === '\r' || ch === '\n') return finish(buf.trim());
        if (ch === '\u0003' || ch === '\u0004') return finish(null);
        if (ch === '\u007f' || ch === '\b') buf = buf.slice(0, -1);
        else if (ch >= ' ') buf += ch;
      }
    };
    stdin.on('data', onData);
  });
}

export function ago(ms) {
  const s = Math.max(0, Math.round((Date.now() - ms) / 1000));
  if (s < 90) return 'just now';
  const m = Math.round(s / 60);
  if (m < 90) return `${m} min ago`;
  const h = Math.round(m / 60);
  if (h < 36) return `${h} h ago`;
  return `${Math.round(h / 24)} days ago`;
}

/** "5:10 pm", or "Nov 18, 9:00 am" when it is not today. */
export function clock(ms, now = Date.now()) {
  const d = new Date(ms);
  const time = d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  return new Date(now).toDateString() === d.toDateString() ? time : `${d.toLocaleDateString([], { month: 'short', day: 'numeric' })}, ${time}`;
}

// "limit reached · until about 5:10 pm" for a profile that is at its limit, else ''.
function limitNote(name, limited) {
  const l = limited[name];
  return l ? `limit reached · until ${l.exact ? '' : 'about '}${clock(l.until)}` : '';
}

function table(profiles, mark) {
  const w = Math.max(...profiles.map((p) => p.name.length));
  profiles.forEach((p, i) => {
    const note = mark(p);
    out(`  ${bold(String(i + 1).padStart(2))}  ${p.name.padEnd(w)}  ${dim(p.label)}${note ? `  ${note}` : ''}`);
  });
}

/**
 * Read "2", "api", "2c", "apic": a profile by number or name, with an optional c (continue) or r (pick) suffix.
 * An exact profile name always wins, so a profile called "abc" is not read as "ab" + c.
 */
export function parseChoice(answer, profiles) {
  const a = answer.toLowerCase();
  const byName = (n) => profiles.find((p) => p.name === n);
  const byRef = (ref) => (/^\d+$/.test(ref) ? profiles[Number(ref) - 1] : byName(ref));
  if (byName(a)) return { profile: byName(a), mode: 'new' };
  const m = /^(.+?)([cr])?$/.exec(a);
  if (!m) return null;
  const whole = byRef(a);
  if (whole) return { profile: whole, mode: 'new' };
  if (m[2]) {
    const p = byRef(m[1]);
    if (p) return { profile: p, mode: m[2] === 'c' ? 'continue' : 'pick' };
  }
  return null;
}

/**
 * What the menus offer: the profiles that serve Claude Code (the menus start Claude Code; an OpenAI key or another
 * coding tool's sign-in is not one to pick, nor the Enter default) and, when an order is set, "auto" on top: Claude
 * Code talks to the router, which moves to the next account at a limit without the session stopping.
 * `all`: every profile instead (`hoprig profiles`, which wrapper scripts of any coding tool read).
 */
export function menuProfiles({ all = false } = {}) {
  const real = all ? listProfiles() : listProfiles().filter((p) => servesTools(p).includes('claude'));
  const as = getAutoSwitch();
  const names = usableOrder();
  if (!names.length) return real;
  // The line says what is true now: with Auto mode off nothing starts under "auto" by itself, but a session that
  // is started under it by name still goes through the router and moves on at a limit.
  const what = as.enabled ? 'moves on at a limit, without stopping' : 'Auto mode is off: only a session started as "auto" by name moves on at a limit';
  return [{ name: 'auto', label: `${names.join(' → ')}  (${what})`, kind: 'auto' }, ...real];
}

/**
 * With no profile for Claude Code (none at all, or only providers of other coding tools), start with one for the
 * account Claude Code is already logged in with, unless its name is taken.
 */
export function ensureFirstProfile({ quiet = false } = {}) {
  const all = listProfiles();
  if (all.some((p) => servesTools(p).includes('claude')) || all.some((p) => p.name === 'sub')) return false;
  writeProfile('sub', { label: 'Claude account' });
  // `quiet`: the caller says it in its own words (set-up, whose sign-in line comes before).
  if (!quiet) out(dim('Created the profile "sub": the Claude account this machine is logged in with (claude /login).'));
  return true;
}

/**
 * The profile Enter takes in the start menu: the default a dashboard gives a new session in `cwd`
 * (defaultprovider.mjs). Each profile goes in as the dashboard sees it (publicProfile), so the same facts decide in
 * both places, among them which coding tools a provider serves. "auto" while Auto mode is on; Auto mode on without
 * an order to run has no "auto" in the menu, so then the choice is made as with it off. null: none can start here.
 */
export function enterDefault(profiles = menuProfiles(), limited = limitedProfiles(), cwd = process.cwd()) {
  const speed = speedVerdicts();
  const states = profiles.map((p) => (p.kind === 'auto' ? { name: p.name, kind: 'auto', virtual: true } : { ...publicProfile(p), ...providerFacts(p), limited: p.name in limited, speed: speed[p.name] || null }));
  const as = getAutoSwitch();
  const last = lastProviderIn(cwd);
  let pick = chooseDefault({ profiles: states, auto: as, last });
  if (!profiles.some((p) => p.name === pick)) pick = chooseDefault({ profiles: states, auto: { ...as, enabled: false }, last });
  return profiles.find((p) => p.name === pick) || null;
}

/**
 * The start menu. `sessionChosen` is true when the caller already passed -c / --resume.
 * Resolves to { name, extraArgs } or null (quit).
 */
export async function chooseProfile({ sessionChosen = false } = {}) {
  ensureFirstProfile();
  for (;;) {
    const profiles = menuProfiles();
    const limited = limitedProfiles();
    const as = getAutoSwitch();
    const def = enterDefault(profiles, unavailableProfiles()) || profiles[0] || null;
    const sessions = sessionChosen ? [] : sessionsIn(process.cwd());
    out();
    out(`${bold('Hoprig')} ${dim('·')} ${tilde(process.cwd())}`);
    out();
    if (profiles.length) table(profiles, (p) => [limitNote(p.name, limited), p.name === def.name ? dim('← Enter') : ''].filter(Boolean).join('  '));
    else out(dim('  No provider here serves Claude Code yet. Add one with a.'));
    out();
    out(`  ${bold(' a')}  add a profile      ${bold('q')}  quit`);
    out(dim(as.enabled
      ? '  Auto mode is on: Enter starts under "auto".'
      : '  Auto mode is off (turn it on: hoprig auto on). At a limit you choose the next profile yourself.'));
    if (sessions.length) {
      out(dim(`  Last session here: ${ago(sessions[0].mtimeMs)}. Add c to continue it (1c), r to choose one (1r).`));
    }
    const answer = await ask('> ');
    if (answer === null || answer.toLowerCase() === 'q') return null;
    if (answer.toLowerCase() === 'a') {
      await addProfile();
      continue;
    }
    if (answer === '' && !def) {
      out('There is nothing to start on yet: type a to add a provider, or q to quit.');
      continue;
    }
    const choice = answer === '' ? { profile: def, mode: 'new' } : parseChoice(answer, profiles);
    if (!choice) {
      out(`"${answer}" is not on the list.`);
      continue;
    }
    if (choice.mode !== 'new' && !sessions.length) {
      out(sessionChosen ? 'The session is already chosen by the flags you passed.' : 'There is no earlier session in this folder; starting a new one.');
      choice.mode = 'new';
    }
    const extraArgs = choice.mode === 'continue' ? ['-c'] : choice.mode === 'pick' ? ['--resume'] : [];
    return { name: choice.profile.name, extraArgs };
  }
}

/**
 * After Claude exits: carry the same session on under another profile? Resolves to a profile name or null.
 * `saved` false: nothing was said in it, so there is no conversation to continue, only a session to start again.
 */
export async function askNext({ current, sessionId, saved = true }) {
  const profiles = menuProfiles();
  if (profiles.length < 2) return null;
  out();
  out(saved
    ? `Session ${bold(sessionId.slice(0, 8))} is saved. Continue it on another profile?`
    : `Nothing was said in session ${bold(sessionId.slice(0, 8))} yet. Start it on another profile?`);
  out();
  const limited = limitedProfiles();
  table(profiles, (p) => [p.name === current ? dim('(it ran here)') : '', limitNote(p.name, limited)].filter(Boolean).join('  '));
  out();
  out(`  ${bold('Enter')}  quit`);
  for (;;) {
    const answer = await ask('> ');
    if (answer === null || answer === '' || answer.toLowerCase() === 'q') return null;
    const choice = parseChoice(answer, profiles);
    if (choice) return choice.profile.name;
    out(`"${answer}" is not on the list.`);
  }
}

/** `hoprig add [name]`: create a profile by asking a few questions. Returns the profile name or null. */
export async function addProfile(nameArg) {
  out();
  out(bold('New profile'));
  let name = nameArg;
  for (;;) {
    if (name === undefined) name = await ask('Name (short, like sub2 or work): ');
    if (name === null || name === '') return null;
    name = name.toLowerCase();
    if (!validName(name)) {
      out('Use letters, digits, - or _ (not a command word such as "add" or "run").');
      name = undefined;
      continue;
    }
    if (readProfile(name)) {
      const yes = await ask(`"${name}" exists. Replace it? (y/N) `);
      if (yes === null) return null;
      if (!/^y/i.test(yes)) {
        name = undefined;
        continue;
      }
    }
    break;
  }
  out();
  out('What is it?');
  out(`  ${bold('1')}  another Claude subscription account`);
  out(`  ${bold('2')}  an Anthropic API key`);
  out(`  ${bold('3')}  an API through a proxy or gateway (base URL + token)`);
  out(`  ${bold('4')}  the Claude account this machine is logged in with (claude /login)`);
  // 6: Codex's own sign-in, only while Codex is offered (src/codetools/offered.mjs).
  const codex = isOffered('codex');
  out(`  ${bold('5')}  an OpenAI API key, or a service that speaks OpenAI's API (for ${codex ? 'Codex and ' : ''}OpenCode)`);
  if (codex) out(`  ${bold('6')}  the ChatGPT account Codex signs in to on this computer (for Codex)`);
  for (const { n, preset } of presetRows()) out(`  ${bold(n)}  ${preset.label}${preset.address ? ` (a key from ${new URL(preset.keyPage).hostname.replace(/^www\./, '')})` : ': GPT models for Claude Code, through the gateway'}`);
  const kind = await ask('> ');
  if (kind === null || kind === '') return null;

  const env = {};
  let prerun = '';
  let defaultLabel = '';
  let models = '';
  let signin = '';
  let billing = '';
  const row = presetRows().find((r) => r.n === kind);
  if (row && !row.preset.address) {
    out(`${row.preset.label} for Claude Code goes through the gateway. Add it from the Providers page (Add provider, ${row.preset.label}), or see: hoprig gateways`);
    return null;
  }
  if (row) {
    const key = await askHidden(`${row.preset.label} key (it is not shown): `);
    if (!key) return null;
    if (isSubscriptionToken(key)) {
      out(`${SUBSCRIPTION_TOKEN_SENTENCE} Nothing was saved.`);
      return null;
    }
    let said;
    if (row.preset.billing === 'choose') {
      const w = await ask('Is it a coding plan (p) or billed per use (u)? ');
      if (w === null) return null;
      said = /^p/i.test(w) ? 'plan' : /^u/i.test(w) ? 'metered' : undefined;
      if (!said) {
        out('Say p for a coding plan or u for billed per use. Nothing was saved.');
        return null;
      }
    }
    const made = presetProfile(row.preset, key, said);
    Object.assign(env, made.env);
    models = made.models || '';
    billing = made.billing;
    defaultLabel = made.label;
  } else if (kind === '1') {
    out();
    out('A browser sign-in starts now. Sign in with THE ACCOUNT FOR THIS PROFILE (check which account the');
    out('browser is logged in with first). At the end Claude Code shows a long-lived token: copy it.');
    const go = await ask('Press Enter to start (or type s if you already have a token) ');
    if (go === null) return null;
    if (go.toLowerCase() !== 's') {
      const r = spawnSync(loadConfig().claudeBin, ['setup-token'], { stdio: 'inherit', env: withoutSecrets(process.env) });
      if (r.error) {
        out(`Could not run "claude setup-token": ${r.error.message}`);
        return null;
      }
    }
    const token = await askHidden('Paste the token (it is not shown): ');
    if (!token) return null;
    if (/\s/.test(token)) {
      out('That has spaces or line breaks in it, so it is not one token. Nothing was saved.');
      return null;
    }
    if (!token.startsWith('sk-ant-oat')) out(dim('Note: this does not look like a setup-token value (they start with sk-ant-oat). Saved as given.'));
    env.CLAUDE_CODE_OAUTH_TOKEN = token;
    defaultLabel = 'Claude subscription';
  } else if (kind === '2') {
    const key = await askHidden('API key (it is not shown): ');
    if (!key) return null;
    if (isSubscriptionToken(key)) {
      out(`${SUBSCRIPTION_TOKEN_SENTENCE} Nothing was saved.`);
      return null;
    }
    env.ANTHROPIC_API_KEY = key;
    defaultLabel = 'Anthropic API';
  } else if (kind === '3') {
    const url = await ask('Base URL (for example http://localhost:8080): ');
    if (!url) return null;
    if (!/^https?:\/\/\S+$/.test(url)) {
      out('That is not an http(s) URL. Nothing was saved.');
      return null;
    }
    const token = await askHidden('Token for it (it is not shown; Enter if it needs none): ');
    if (token === null) return null;
    if (isSubscriptionToken(token)) {
      out(`${SUBSCRIPTION_TOKEN_SENTENCE} Nothing was saved.`);
      return null;
    }
    env.ANTHROPIC_BASE_URL = url;
    if (token) env.ANTHROPIC_AUTH_TOKEN = token;
    const pre = await ask('Command to run before Claude starts, e.g. to start the proxy (Enter for none): ');
    if (pre === null) return null;
    prerun = pre;
    defaultLabel = `API via ${url.replace(/^https?:\/\//, '')}`;
  } else if (kind === '4') {
    defaultLabel = 'Claude account';
  } else if (kind === '5') {
    const key = await askHidden('API key (it is not shown): ');
    if (!key) return null;
    if (isSubscriptionToken(key)) {
      out(`${SUBSCRIPTION_TOKEN_SENTENCE} Nothing was saved.`);
      return null;
    }
    const url = await ask('Base URL (Enter for https://api.openai.com): ');
    if (url === null) return null;
    if (url && !/^https?:\/\/\S+$/.test(url)) {
      out('That is not an http(s) URL. Nothing was saved.');
      return null;
    }
    const model = await ask('Model (Enter for the coding tool\'s own default): ');
    if (model === null) return null;
    if (model && !/^[A-Za-z0-9][A-Za-z0-9._:/@+\-[\]]{0,119}$/.test(model)) {
      out('That is not a model id. Nothing was saved.');
      return null;
    }
    env.OPENAI_API_KEY = key;
    if (url && !/^https:\/\/api\.openai\.com\/?(v1\/?)?$/.test(url)) env.OPENAI_BASE_URL = url.replace(/\/+$/, '').replace(/\/v1$/, '');
    if (model) models = `*=${model}`;
    defaultLabel = env.OPENAI_BASE_URL ? `OpenAI API via ${env.OPENAI_BASE_URL.replace(/^https?:\/\//, '')}` : 'OpenAI API';
  } else if (kind === '6' && codex) {
    signin = 'codex';
    defaultLabel = 'Codex sign-in';
  } else {
    out('Nothing was saved.');
    return null;
  }
  const label = await ask(`Label shown in menus [${defaultLabel}]: `);
  if (label === null) return null;
  const saved = writeProfile(name, { label: label || defaultLabel, prerun, models, billing, signin, env });
  if (kind === '5') {
    out(`Saved. Start ${codex ? `Codex with: hoprig codex ${name}  (or OpenCode: hoprig opencode ${name})` : `OpenCode with: hoprig opencode ${name}`}. The dashboard's Test on the provider finds out whether Claude Code can use it too.`);
  }
  else if (row) out(`Saved. Press Test on its page to prove the address and the model (they were not tried live). Start it with: hoprig ${name}${billing === 'metered' ? '. It is billed for every use: Auto mode uses it only after you allow pay-per-use providers.' : ''}`);
  else if (kind === '6') out(`Saved. Sign Codex in first: hoprig codex login --device-auth  Then start it with: hoprig codex ${name}`);
  else out(`Saved. Start it with: hoprig ${name}`);
  return saved ? name : null;
}
