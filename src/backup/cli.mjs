// `hoprig backup`: Hoprig's own state in one sealed file, its place and schedule, and bringing it back (docs/BACKUP.md).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { CODING_TOOL_VARS } from '../addons/gatewaycli.mjs';
import { loadConfig } from '../config.mjs';
import { projectsIn, workspaceDir } from '../workspace/layout.mjs';

export const USAGE = `usage:
  hoprig backup [--json]                      where backups go, when, and the last one
  hoprig backup setup [where] [when] [what]   set it up or change it; without a key yet a recovery code is made and
                                              shown once
      where:  --folder <path> | --github [<owner/name>] | --s3 <endpoint> --bucket <name> [--prefix <p/>] [--region <r>]
              (a private GitHub repository only; the bucket's key is asked for, or read from HOPRIG_S3_KEY_ID and
              HOPRIG_S3_SECRET)
      when:   --daily <HH:MM> | --off         (every day at 03:30 if not said) [--keep <n>] the newest n stay (7)
      what:   --conversations none|recent|all (recent: the last 7 days)
      seal:   --passphrase (asked twice) | --new-code
  hoprig backup now                           one backup now, to the place set up
  hoprig backup list [--json]                 the backups there, newest first
  hoprig backup export [-o <file>]            one sealed backup into a file
  hoprig backup export --only tasks|connectors|providers|skills|settings [--project <name>] [-o <file>]
                                              one kind of thing as plain JSON, without any key
  hoprig backup import <file | name | latest | github:<owner/name>> [--dry-run] [--yes] [--secret-stdin]
                                              what it brings back, always first; then, on your yes, the restore
                                              (hoprig backup restore is the same)
Backups: docs/BACKUP.md`;

const fmtBytes = (n) => (n === null || n === undefined ? '' : n < 1024 ? `${n} B` : n < 1024 ** 2 ? `${(n / 1024).toFixed(0)} KB` : n < 1024 ** 3 ? `${(n / 1024 ** 2).toFixed(1)} MB` : `${(n / 1024 ** 3).toFixed(2)} GB`);
const when = (t) => new Date(t).toLocaleString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });

/** --name value pairs and plain words. */
function parse(args, valued) {
  const o = { _: [], flags: {}, errors: [] };
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (valued.includes(a)) {
      const v = args[i + 1];
      if (v === undefined || (v.startsWith('-') && v !== '-')) o.errors.push(`${a} needs its value`);
      else o.flags[a.replace(/^-+/, '')] = v;
      i++;
    } else if (a.startsWith('-')) o.flags[a.replace(/^-+/, '')] = true;
    else o._.push(a);
  }
  return o;
}

/** A line typed without being shown (the terminal's echo off). */
function askHidden(prompt, { input = process.stdin, output = process.stdout } = {}) {
  return new Promise((resolve, reject) => {
    output.write(prompt);
    let value = '';
    input.setRawMode(true);
    input.setEncoding('utf8');
    input.resume();
    const done = (fn) => {
      input.setRawMode(false);
      input.pause();
      input.off('data', onData);
      output.write('\n');
      fn();
    };
    function onData(chunk) {
      for (const ch of chunk) {
        if (ch === '\r' || ch === '\n') return done(() => resolve(value));
        if (ch === '\u0003') return done(() => reject(new Error('cancelled')));
        if (ch === '\u007f' || ch === '\b') value = value.slice(0, -1);
        else if (ch >= ' ') value += ch;
      }
    }
    input.on('data', onData);
  });
}

const readStdin = async () => {
  const parts = [];
  for await (const c of process.stdin) parts.push(c);
  return Buffer.concat(parts).toString('utf8').replace(/\r?\n$/, '');
};

/** The lines of a dry run (restore.mjs lookBackup). */
export function lookLines(v) {
  const out = [`A backup made ${when(v.made)}${v.from ? ` on ${v.from}` : ''}.`, '', 'Comes back:'];
  for (const g of v.groups) out.push(`  ${g.title.padEnd(26)} ${String(g.count).padStart(5)}${g.size ? `  ${fmtBytes(g.size)}` : ''}${g.replaces ? `  (replaces ${g.replaces} here; kept for seven days)` : ''}`);
  if (v.left.length) {
    out.push('', 'Left out when it was made:');
    for (const l of v.left) out.push(`  ${l.what}${l.count ? `: ${l.count}${l.size ? `, ${fmtBytes(l.size)}` : ''}` : ''} (${l.why})`);
  }
  const brain = v.pointers.find((p) => p.what === 'brain');
  const projects = v.pointers.filter((p) => p.what === 'project');
  const creds = v.pointers.find((p) => p.what === 'credentials');
  if (brain || projects.length || creds) {
    out.push('', 'In git, so not in the backup (git brings them back):');
    if (brain) out.push(`  Your AI brain: ${brain.remote}${brain.commit ? ` at ${brain.commit.slice(0, 7)}` : ''}`);
    if (creds) out.push(`  Your credentials: ${creds.remote}`);
    if (projects.length) out.push(`  ${projects.length} ${projects.length === 1 ? 'project' : 'projects'}: ${projects.slice(0, 6).map((p) => p.name).join(', ')}${projects.length > 6 ? ', …' : ''}`);
  }
  out.push('', 'Never in a backup:');
  for (const s of v.stays) out.push(`  ${s.what}: ${s.why.charAt(0).toLowerCase()}${s.why.slice(1)}`);
  if (v.bot) out.push('', 'The team bot comes back and reads its chats here, and only one computer reads a bot: stop Hoprig on the computer that runs it now, or remove the bot there (Settings, Team chat).');
  return out;
}

/** The lines after a restore: what came back and the steps that are the owner's. */
export function restoredLines(r) {
  const out = ['Restored.'];
  if (r.kept) out.push(`What it replaced here is kept for seven days (move-kept/${r.kept} in Hoprig's state folder).`);
  if (r.gateway && r.gateway.imported) out.push(r.gateway.secrets === 'restored' ? 'The gateway took its settings back, with its accounts and keys.' : 'The gateway took its settings back.');
  const next = [];
  const brain = r.pointers.find((p) => p.what === 'brain');
  if (brain) next.push(`Bring your AI brain and projects from git: hoprig workspace restore ${brain.remote}`);
  if (r.gatewayExport) next.push(`The gateway's settings wait in ${r.gatewayExport}${r.gateway && r.gateway.why ? ` (${r.gateway.why})` : ''}: once the gateway runs (1.3.0 or later), restore this backup again and the gateway takes them, with their accounts and keys`);
  next.push('Sign in to Claude Code again (claude, then its own sign-in)');
  next.push('Link your other computers again with a code (Computers, Add a computer)');
  out.push('', 'Your steps now:', ...next.map((l) => `  - ${l}`));
  return out;
}

export async function main(args = [], deps = {}) {
  const write = deps.write || ((s) => process.stdout.write(s));
  const error = deps.error || ((s) => process.stderr.write(s));
  const say = (s = '') => write(`${s}\n`);
  const tty = deps.interactive ?? (!!process.stdin.isTTY && !!process.stdout.isTTY);
  const hidden = deps.askHidden || askHidden;
  const run = deps.run;
  if (args.includes('--help') || args.includes('-h')) return (say(USAGE), 0);
  const [sub, ...rest] = args;
  const fail = (msg, code = 1) => (error(`hoprig backup: ${msg}\n`), code);
  const R = await import('./run.mjs');
  // In a shell a coding tool or Hoprig started, what shows a recovery code or brings a backup back is refused before
  // anything is fetched, opened or printed: the set-up, an export that would make a code, an import or restore (its dry
  // run only reads). A session's context goes to its provider; the dashboard's presses and the owner's terminal stay.
  const tool = CODING_TOOL_VARS.find((k) => (deps.env || process.env)[k]);
  if (tool && (sub === 'setup' || (sub === 'export' && !rest.includes('--only') && !R.readKey()) || ((sub === 'import' || sub === 'restore') && !rest.includes('--dry-run')))) {
    return fail(`this is yours alone: run it in your own terminal, not in a session or a terminal of the dashboard (${tool} is set here)`);
  }
  const T = await import('./targets.mjs');
  try {
    if (sub === undefined || sub === '--json') {
      const s = R.backupStatus();
      if (args.includes('--json')) return (say(JSON.stringify(s, null, 2)), 0);
      if (!s.target) {
        say('No backup is set up yet. One command sets it up: hoprig backup setup --github (or --folder <path>, or --s3 …)');
        return 0;
      }
      say(`Backups go to ${s.where}${s.daily ? `, every day at ${s.daily}` : ', only when you say (hoprig backup now)'}; the newest ${s.keep} stay.`);
      say(`Sealed with ${s.sealed === 'passphrase' ? 'your passphrase' : s.sealed === 'code' ? 'your recovery code' : 'nothing yet: hoprig backup setup'}.`);
      if (s.last) say(s.last.ok ? `Last backup: ${when(s.last.at)}, ${fmtBytes(s.last.bytes)}.${s.last.left && s.last.left.length ? ` Left out: ${s.last.left.join(', ')}.` : ''}` : `The last backup failed ${when(s.last.at)}: ${s.last.error}`);
      return 0;
    }

    if (sub === 'setup') {
      const o = parse(rest, ['--folder', '--s3', '--bucket', '--prefix', '--region', '--daily', '--keep', '--conversations']);
      if (o.errors.length) return fail(o.errors.join('; '), 2);
      const f = o.flags;
      let target;
      let s3Key = null;
      if (f.folder) target = { kind: 'folder', path: path.resolve(String(f.folder)) };
      else if (f.github) target = { kind: 'github', repo: o._[0] || null };
      else if (f.s3) {
        target = { kind: 's3', endpoint: f.s3, bucket: f.bucket, ...(f.prefix ? { prefix: f.prefix } : {}), ...(f.region ? { region: f.region } : {}) };
        const env = deps.env || process.env;
        if (env.HOPRIG_S3_KEY_ID && env.HOPRIG_S3_SECRET) s3Key = { id: env.HOPRIG_S3_KEY_ID, secret: env.HOPRIG_S3_SECRET };
        else if (tty) s3Key = { id: (await hidden('The bucket\'s key id: ')).trim(), secret: (await hidden('The bucket\'s secret key: ')).trim() };
        else return fail('the bucket\'s key: set HOPRIG_S3_KEY_ID and HOPRIG_S3_SECRET, or run this in a terminal', 2);
      }
      let secret = null;
      if (f.passphrase) {
        if (!tty) return fail('a passphrase is typed in a terminal', 2);
        const a = await hidden('Passphrase (12 characters or more): ');
        if ((await hidden('The same passphrase again: ')) !== a) return fail('the two passphrases are not the same', 2);
        secret = { kind: 'passphrase', text: a };
      } else if (f['new-code']) secret = { kind: 'code' };
      const keep = f.keep === undefined ? undefined : Number(f.keep);
      const r = await R.setUpBackup({ ...(target ? { target } : {}), ...(f.daily ? { daily: f.daily } : f.off ? { daily: null } : target && !R.backupSettings().daily ? { daily: '03:30' } : {}), ...(keep !== undefined ? { keep } : {}), ...(f.conversations ? { conversations: f.conversations } : {}), secret, s3Key, ...(run ? { run } : {}) });
      if (r.code) {
        say('Your recovery code (it opens every backup of this computer; Hoprig shows it only now):');
        say('');
        say(`    ${r.code}`);
        say('');
        say(R.WHERE_TO_KEEP);
        say('');
      }
      const s = r.settings;
      say(`Backups go to ${T.targetWords(s.target)}${s.daily ? `, every day at ${s.daily}` : ''}; the newest ${s.keep} stay. Make one now: hoprig backup now`);
      return 0;
    }

    if (sub === 'now') {
      say('Making a backup…');
      const r = await R.backupNow(deps.backupDeps ? { deps: deps.backupDeps } : {});
      say(`Backed up to ${r.where}: ${r.name}, ${fmtBytes(r.bytes)}.`);
      if (r.left.length) say(`Left out: ${r.left.join('; ')}. hoprig backup import ${r.name} --dry-run says why for each.`);
      return 0;
    }

    if (sub === 'list') {
      const list = await T.targetOf(R.backupSettings().target, run ? { run } : {}).list();
      if (rest.includes('--json')) return (say(JSON.stringify(list, null, 2)), 0);
      if (!list.length) return (say('No backups there yet.'), 0);
      for (const b of list) say(`${when(b.at)}  ${fmtBytes(b.size).padStart(9)}  ${b.name}`);
      return 0;
    }

    if (sub === 'export') {
      const o = parse(rest, ['-o', '--out', '--only', '--project']);
      if (o.errors.length || o._.length) return fail(`${o.errors.join('; ') || 'unknown words'}\n${USAGE}`, 2);
      const out = o.flags.o || o.flags.out || null;
      if (o.flags.only) {
        const S = await import('./single.mjs');
        const doc = await S.exportOne(String(o.flags.only), { project: o.flags.project || null });
        const text = `${JSON.stringify(doc, null, 2)}\n`;
        if (!out || out === '-') write(text);
        else {
          fs.writeFileSync(path.resolve(out), text, { mode: 0o600 });
          say(`${doc.items.length} ${o.flags.only} in ${path.resolve(out)} (no key in it).`);
        }
        return 0;
      }
      const { backupName, makeBackup } = await import('./make.mjs');
      let key = R.readKey();
      if (!key) {
        const s = await R.setUpBackup({});
        say('Your recovery code (it opens every backup of this computer; Hoprig shows it only now):');
        say('');
        say(`    ${s.code}`);
        say('');
        say(R.WHERE_TO_KEEP);
        key = R.readKey();
      }
      const cfg = loadConfig();
      const file = path.resolve(out || backupName());
      const { gatewaySeam } = await import('./gateway.mjs');
      const made = await makeBackup({ outFile: file, key, dir: workspaceDir(cfg), projects: projectsIn(cfg), conversations: R.backupSettings(cfg).conversations, gateway: deps.gateway === undefined ? gatewaySeam() : deps.gateway, home: os.homedir(), ...(run ? { run } : {}) });
      say(`One sealed backup: ${file}, ${fmtBytes(made.bytes)}.`);
      if (made.manifest.left.length) say(`Left out: ${made.manifest.left.map((l) => l.what).join('; ')}.`);
      return 0;
    }

    if (sub === 'import' || sub === 'restore') {
      const o = parse(rest, []);
      if (o._.length !== 1) return fail(USAGE, 2);
      const what = o._[0];
      const dry = o.flags['dry-run'] === true;
      // a plain export of one kind
      const local = path.resolve(what);
      const { readHeader } = await import('./seal.mjs');
      const sealedFile = (f) => {
        try {
          return Boolean(readHeader(f));
        } catch (e) {
          if (e.code === 'version') throw e;
          return false;
        }
      };
      if (fs.existsSync(local) && fs.statSync(local).isFile() && !sealedFile(local)) {
        const S = await import('./single.mjs');
        const doc = S.readExport(fs.readFileSync(local, 'utf8'));
        const v = await S.lookImport(doc);
        const word = { new: 'new', here: 'already here, stays', changes: 'here, different' };
        say(`An export of ${doc.kind}:`);
        for (const r of v.rows) say(`  ${r.name}: ${word[r.state]} (${r.what})`);
        if (dry) return 0;
        if (!o.flags.yes && !(tty && /^y(es)?$/i.test(String(await (deps.ask || defaultAsk)('Import it? (y/N) '))))) return (say('Nothing was changed.'), 0);
        const r = await S.applyImport(doc);
        say(`Imported: ${r.added.length ? r.added.join(', ') : 'nothing new'}.${r.kept.length ? ` Kept as they were: ${r.kept.join(', ')}.` : ''}`);
        for (const c of r.commands) say(`  ${c}`);
        return 0;
      }
      // a sealed backup: a file here, or one at the place set up
      let file = local;
      let fetched = null;
      if (!fs.existsSync(local)) {
        let target;
        if (what.startsWith('github:')) target = T.githubTarget({ repo: what.slice(7) }, run ? { run } : {});
        else target = T.targetOf(R.backupSettings().target, run ? { run } : {});
        const list = await target.list();
        const pick = what === 'latest' || what.startsWith('github:') ? list[0] : list.find((b) => b.name === what);
        if (!pick) return fail(`no such backup at ${target.where}${list.length ? '' : ' (there are none)'}`);
        fs.mkdirSync(R.outDir(), { recursive: true, mode: 0o700 });
        fetched = path.join(R.outDir(), pick.name);
        say(`Fetching ${pick.name} from ${target.where}…`);
        await target.get(pick.name, fetched);
        file = fetched;
      }
      try {
        const { header } = readHeader(file);
        const kept = R.readKey();
        const useKept = kept && kept.salt === header.kdf.salt;
        let secret = null;
        if (!useKept) {
          if (o.flags['secret-stdin']) secret = await readStdin();
          else if (tty) secret = await hidden(header.secret === 'code' ? 'The recovery code: ' : 'The passphrase: ');
          else return fail(header.secret === 'code' ? 'the recovery code is typed in a terminal, or given with --secret-stdin' : 'the passphrase is typed in a terminal, or given with --secret-stdin', 2);
        }
        const { keyOf } = await import('./seal.mjs');
        const opts = { file, key: useKept ? kept : keyOf(file, secret), dir: workspaceDir(loadConfig()), home: os.homedir(), ...(deps.gatewayImport !== undefined ? { gateway: deps.gatewayImport } : {}) };
        const X = await import('./restore.mjs');
        const v = await X.lookBackup(opts);
        for (const l of lookLines(v)) say(l);
        say('');
        if (dry) return (say('A dry run: nothing was changed.'), 0);
        if (!o.flags.yes && !(tty && /^y(es)?$/i.test(String(await (deps.ask || defaultAsk)('Restore it on this computer? (y/N) '))))) return (say('Nothing was changed.'), 0);
        const r = await X.restoreBackup(opts);
        for (const l of restoredLines(r)) say(l);
        return 0;
      } finally {
        if (fetched) fs.rmSync(fetched, { force: true });
      }
    }
    return fail(`there is no "${sub}" here\n${USAGE}`, 2);
  } catch (e) {
    return fail(String(e.message || e));
  }
}

async function defaultAsk(q) {
  const rl = (await import('node:readline/promises')).createInterface({ input: process.stdin, output: process.stdout });
  try {
    return await rl.question(q);
  } finally {
    rl.close();
  }
}
