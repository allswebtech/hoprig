// Taking over a gateway's service file that Hoprig did not write (Health → Gateways → Run as a service, the update's
// switch, the doctor's mend): the file of the same name is replaced by Hoprig's, never a second unit beside it, and
// nothing the owner set is lost.
//
// - systemd, a unit without Hoprig's first line (made by hand): a copy of it is kept in Hoprig's state folder, and what
//   Hoprig's unit does not set (another variable, a memory limit, an ExecStartPre, a condition of another kind) goes
//   into a drop-in Hoprig writes beside it (<unit>.d/hoprig-kept.conf), which systemd reads after the unit. Hoprig's
//   own lines win where both set the same: what runs and from where (ExecStart, Type), its output, its description,
//   the variables it sets (PATH and the listen words). [Install] lines that differ cannot go into a drop-in: they are
//   named, and they stay in the copy.
// - systemd, a drop-in that is only the port-free condition on the gateway's port (an ExecCondition made by hand
//   before Hoprig's unit carried its own): Hoprig's unit holds the same condition, so that drop-in is moved into the
//   kept copies, and the condition is there once. Any other drop-in is left as it is.
// - launchd (macOS): one file per agent, no drop-ins. A file that was there and Hoprig did not write is kept as a copy
//   before Hoprig writes its own; nothing is carried into the new file.
// - Windows: no service is made, nothing is taken over.
import fs from 'node:fs';
import path from 'node:path';
import { APP_NAME } from '../server/brand.mjs';
import { stateDir } from '../paths.mjs';

export const MARK = `# Written by ${APP_NAME}`;
export const KEPT = `${APP_NAME}-kept.conf`;
export const dropInDir = (file) => `${file}.d`;
/** Where the copies of what Hoprig took over are kept (this user's only). */
export const keptDir = () => path.join(stateDir(), 'services', 'before');
export const writtenByUs = (text) => String(text).startsWith(MARK);

/** The settings of a unit text: [{ section, key, value }], continuation lines joined, comments left out. */
export function entries(text) {
  const out = [];
  let section = null;
  const lines = String(text).split('\n');
  for (let i = 0; i < lines.length; i++) {
    let l = lines[i].trim();
    while (l.endsWith('\\') && i + 1 < lines.length) l = `${l.slice(0, -1)} ${lines[++i].trim()}`;
    if (!l || l.startsWith('#') || l.startsWith(';')) continue;
    const s = /^\[([^\]]+)\]$/.exec(l);
    if (s) {
      section = s[1];
      continue;
    }
    const eq = l.indexOf('=');
    if (eq <= 0) continue;
    out.push({ section, key: l.slice(0, eq).trim(), value: l.slice(eq + 1).trim() });
  }
  return out;
}

/** The words of an Environment= value (quoted words kept whole, with their quotes). */
const envWords = (value) => value.match(/"(?:[^"\\]|\\.)*"|'[^']*'|\S+/g) || [];
const varOf = (word) => word.replace(/^["']/, '').split('=')[0];
const namesPort = (value, port) => Number.isInteger(port) && new RegExp(`(^|[^0-9])${port}([^0-9]|$)`).test(value);

/** Is this drop-in text, in effect, only a condition that the gateway's port is free (one or more ExecCondition naming it)? */
export function portTwin(text, port) {
  const es = entries(text);
  return es.length > 0 && es.every((e) => e.section === 'Service' && e.key === 'ExecCondition' && e.value && namesPort(e.value, port));
}

// Where Hoprig's text sets them, its value is the one that counts: what runs and from where, and its output.
const OURS = { Unit: new Set(['Description']), Service: new Set(['Type', 'ExecStart', 'StandardOutput', 'StandardError']) };

/**
 * What of the unit text `had` (not Hoprig's) Hoprig's text `want` does not carry → { dropIn: text or null, notCarried:
 * ['WantedBy=…'] }. A port-free condition on `port` is Hoprig's own and is not carried twice.
 */
export function keptOf(had, want, port) {
  const w = entries(want);
  const same = new Set(w.map((e) => `${e.section}\n${e.key}=${e.value}`));
  const vars = new Set(w.filter((e) => e.key === 'Environment').flatMap((e) => envWords(e.value).map(varOf)));
  const keep = { Unit: [], Service: [] };
  const notCarried = [];
  for (const e of entries(had)) {
    if (same.has(`${e.section}\n${e.key}=${e.value}`)) continue;
    if (!keep[e.section]) {
      notCarried.push(`${e.section ? `[${e.section}] ` : ''}${e.key}=${e.value}`);
      continue;
    }
    if (OURS[e.section].has(e.key)) continue;
    if (e.key === 'ExecCondition' && namesPort(e.value, port)) continue;
    if (e.key === 'Environment') {
      const words = envWords(e.value).filter((x) => !vars.has(varOf(x)));
      if (words.length) keep.Service.push(`Environment=${words.join(' ')}`);
      continue;
    }
    keep[e.section].push(`${e.key}=${e.value}`);
  }
  const parts = Object.entries(keep).filter(([, l]) => l.length).map(([s, l]) => [`[${s}]`, ...l].join('\n'));
  return { dropIn: parts.length ? `${parts.join('\n\n')}\n` : null, notCarried };
}

/** The drop-ins of the unit file that are only the port-free condition on `port`: [path]. */
export function portTwins(file, port) {
  let names = [];
  try {
    names = fs.readdirSync(dropInDir(file));
  } catch {
    return [];
  }
  return names.filter((n) => n.endsWith('.conf') && n !== KEPT).map((n) => path.join(dropInDir(file), n)).filter((f) => {
    try {
      return portTwin(fs.readFileSync(f, 'utf8'), port);
    } catch {
      return false;
    }
  });
}

/** Keep a copy of `file` as `name` in keptDir, once: a copy kept earlier (the first one taken over) is never replaced. */
function keepCopy(file, name) {
  const dir = keptDir();
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const to = path.join(dir, name);
  if (!fs.existsSync(to)) fs.copyFileSync(file, to);
  fs.chmodSync(to, 0o600);
  return to;
}

/**
 * Before Hoprig writes `plan.text` into `plan.file`: take over what was there (see the head of this file). `had`: the
 * file's text now, or null. → lines that say what was done (empty when there was nothing to take over).
 */
export function takeOver(plan, had) {
  const lines = [];
  if (plan.kind === 'launchd') {
    // A plist has no first line to mark it: Hoprig's own (an older version folder) begins as its text does, up to what runs.
    const at = plan.text.indexOf('    <key>ProgramArguments</key>');
    const ours = had !== null && at > 0 && had.startsWith(plan.text.slice(0, at));
    if (had !== null && had !== plan.text && !ours) lines.push(`A copy of the file that was there is kept at ${keepCopy(plan.file, path.basename(plan.file))}`);
    return lines;
  }
  if (plan.kind !== 'systemd') return lines;
  if (had !== null && !writtenByUs(had)) {
    const copy = keepCopy(plan.file, path.basename(plan.file));
    lines.push(`Took over ${plan.file}, which ${APP_NAME} did not write: a copy is kept at ${copy}`);
    const { dropIn, notCarried } = keptOf(had, plan.text, plan.port);
    if (dropIn) {
      const to = path.join(dropInDir(plan.file), KEPT);
      fs.mkdirSync(dropInDir(plan.file), { recursive: true });
      fs.writeFileSync(to, `# Written by ${APP_NAME}: the settings of the unit that was here before ${APP_NAME} took it over (its copy: ${copy}). Yours to change.\n${dropIn}`, { mode: 0o600 }); // it may hold a variable of the owner's: this user's only
      lines.push(`Its settings that ${APP_NAME}'s unit does not set are kept in ${to}`);
    }
    if (notCarried.length) lines.push(`Not carried (a drop-in cannot hold them; they are in the copy): ${notCarried.join(', ')}`);
  }
  for (const f of portTwins(plan.file, plan.port)) {
    const copy = keepCopy(f, `${path.basename(plan.file)}.d-${path.basename(f)}`);
    fs.rmSync(f, { force: true });
    lines.push(`Took over ${f}: ${APP_NAME}'s unit holds the same port-free condition (a copy is kept at ${copy})`);
  }
  return lines;
}

/** Taking the service away: the drop-in Hoprig wrote goes too, and its folder when nothing else is in it. */
export function removeOwnDropIn(file) {
  fs.rmSync(path.join(dropInDir(file), KEPT), { force: true });
  try {
    fs.rmdirSync(dropInDir(file));
  } catch {
    /* not there, or the owner's own drop-ins are in it */
  }
}
