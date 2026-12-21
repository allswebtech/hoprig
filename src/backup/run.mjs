// The backup of this computer as the owner set it up (docs/BACKUP.md): its settings (config.json "backup": where, when,
// how many to keep, which conversations), its key (backup/key.json in Hoprig's settings folder, 600: the derived key,
// never the recovery code), the record of the last run, and one run: make the sealed file, put it at the target,
// keep the newest N there.
import fs from 'node:fs';
import path from 'node:path';
import { loadConfig, saveConfig } from '../config.mjs';
import { hoprigVersion } from '../handsoff.mjs';
import { configDir, stateDir } from '../paths.mjs';
import { replaceFile } from '../replacefile.mjs';
import { projectsIn, workspaceDir } from '../workspace/layout.mjs';
import { CONVERSATIONS, KEEP_MAX, TIME_RE, backupSettings, cleanTarget } from './settings.mjs';
import { gatewaySeam } from './gateway.mjs';
import { backupName, makeBackup } from './make.mjs';
import { makeCode, makeKey, secretFault } from './seal.mjs';
import { s3Fault, setUpGithub, targetOf, targetWords, writeS3Key } from './targets.mjs';

export { backupSettings };

const fail = (status, message, code) => Object.assign(new Error(message), { status, code, details: { code } });

export const WHERE_TO_KEEP = 'Keep it where you keep your passwords, not on this computer: without it no backup opens, and Hoprig cannot show it again.';

const keyFile = () => path.join(configDir(), 'backup', 'key.json');
const lastFile = () => path.join(stateDir(), 'backup', 'last.json');
// The names of the backups this computer put at its target: the keep-N trim removes only those, so computers that
// share one place (one GitHub account's repository, a synced folder) never remove each other's backups.
const madeFile = () => path.join(stateDir(), 'backup', 'made.json');
export const outDir = () => path.join(stateDir(), 'backup', 'out');

function writeOwner(file, text) {
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  fs.chmodSync(path.dirname(file), 0o700);
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, text, { mode: 0o600 });
  replaceFile(tmp, file);
}
const readJson = (f) => {
  try {
    return JSON.parse(fs.readFileSync(f, 'utf8'));
  } catch {
    return null;
  }
};

/** The kept key, or null. */
export const readKey = () => readJson(keyFile());
const writeKey = (k) => writeOwner(keyFile(), `${JSON.stringify(k)}\n`);
/** The record of the last run: { at, ok, name?, bytes?, where, left?, gateway?, error? } or null. */
export const readLast = () => readJson(lastFile());
const writeLast = (r) => writeOwner(lastFile(), `${JSON.stringify(r)}\n`);
const readMade = () => {
  const j = readJson(madeFile());
  return j && Array.isArray(j.names) ? j.names.filter((n) => typeof n === 'string') : [];
};
const writeMade = (names) => writeOwner(madeFile(), `${JSON.stringify({ names })}\n`);

/**
 * Set the backup up, or change it. `target`: { kind: 'folder', path } | { kind: 'github', repo? } | { kind: 's3', endpoint,
 * bucket, prefix?, region? } with `s3Key` { id, secret }; `daily`: 'HH:MM' | null (off); `keep`; `conversations`;
 * `secret`: { kind: 'passphrase', text } to seal with a passphrase, or { kind: 'code' } for a new recovery code. Without
 * any key yet, a recovery code is made. → { settings, code? } (the code only here, once)
 */
export async function setUpBackup({ target, daily, keep, conversations, secret = null, s3Key = null, now = Date.now(), run } = {}) {
  const cur = backupSettings();
  const next = { ...cur };
  if (target !== undefined) {
    if (target && target.kind === 'github') next.target = { kind: 'github', repo: (await setUpGithub({ repo: target.repo || null }, run ? { run } : {})).repo };
    else if (target && target.kind === 's3') {
      const f = s3Fault(target);
      if (f) throw fail(400, f, 'target');
      if (s3Key) writeS3Key(s3Key);
      next.target = cleanTarget(target);
      await targetOf(next.target).list(); // the bucket answers with this key, or the set-up says why
    } else if (target && target.kind === 'folder') {
      if (typeof target.path !== 'string' || !path.isAbsolute(target.path)) throw fail(400, 'a backup folder is a full path', 'target');
      fs.mkdirSync(target.path, { recursive: true, mode: 0o700 });
      fs.accessSync(target.path, fs.constants.W_OK);
      next.target = { kind: 'folder', path: target.path };
    } else if (target === null) next.target = null;
    else throw fail(400, 'a backup goes to a folder, GitHub or an S3 bucket', 'target');
  }
  if (daily !== undefined) {
    if (daily !== null && !TIME_RE.test(String(daily))) throw fail(400, 'a time is HH:MM, such as 03:30', 'daily');
    next.daily = daily;
    next.since = now;
  }
  if (keep !== undefined) {
    if (!Number.isInteger(keep) || keep < 1 || keep > KEEP_MAX) throw fail(400, `a number of backups to keep, 1 to ${KEEP_MAX}`, 'keep');
    next.keep = keep;
  }
  if (conversations !== undefined) {
    if (!CONVERSATIONS.includes(conversations)) throw fail(400, 'the conversations in a backup are none, recent or all', 'conversations');
    next.conversations = conversations;
  }
  let code = null;
  if (secret && secret.kind === 'passphrase') {
    const f = secretFault('passphrase', secret.text);
    if (f) throw fail(400, f, 'secret');
    writeKey(makeKey('passphrase', secret.text));
  } else if ((secret && secret.kind === 'code') || !readKey()) {
    code = makeCode();
    writeKey(makeKey('code', code));
  }
  saveConfig({ backup: next });
  return { settings: next, ...(code ? { code } : {}) };
}

/** What a page or `hoprig backup` shows: no value, no key, no code. */
export function backupStatus(cfg = loadConfig()) {
  const s = backupSettings(cfg);
  const k = readKey();
  const last = readLast();
  return { target: s.target, where: targetWords(s.target), daily: s.daily, keep: s.keep, conversations: s.conversations, sealed: k ? k.kind : null, last, running: running !== null };
}

let running = null;

/**
 * One backup now, to the target of the settings (or `deps.target`). `deps`: { target, gateway, run } for tests.
 * → { name, bytes, where, left, gateway, removed }
 */
export function backupNow({ cfg = loadConfig(), now = Date.now(), deps = {} } = {}) {
  if (running) throw fail(409, 'a backup is being made right now', 'busy');
  running = (async () => {
    const s = backupSettings(cfg);
    const key = readKey();
    const where = deps.target ? deps.target.where : targetWords(s.target);
    const file = path.join(outDir(), backupName(now));
    try {
      if (!key) throw fail(409, 'the backup has no recovery code or passphrase yet: hoprig backup setup', 'no-key');
      const target = deps.target || targetOf(s.target, deps.run ? { run: deps.run } : {});
      fs.mkdirSync(outDir(), { recursive: true, mode: 0o700 });
      fs.chmodSync(outDir(), 0o700);
      const made = await makeBackup({ outFile: file, key, now, dir: workspaceDir(cfg), projects: projectsIn(cfg), conversations: s.conversations, gateway: deps.gateway === undefined ? gatewaySeam() : deps.gateway, version: hoprigVersion(), ...(deps.run ? { run: deps.run } : {}) });
      const name = path.basename(file);
      writeMade([...readMade().filter((n) => n !== name), name]); // before the put: a cut put is still its own
      await target.put(file);
      // the newest `keep` of this computer's own stay; an old one that cannot be removed is tried again next time
      const removed = [];
      try {
        const own = new Set(readMade());
        const mine = (await target.list()).filter((b) => own.has(b.name));
        const kept = new Set(mine.map((b) => b.name));
        for (const old of mine.slice(s.keep)) {
          await target.remove(old.name);
          removed.push(old.name);
          kept.delete(old.name);
        }
        writeMade([...own].filter((n) => kept.has(n)));
      } catch {
        /* the next run */
      }
      const r = { at: now, ok: true, name, bytes: made.bytes, where, left: made.manifest.left.map((l) => l.what), gateway: made.manifest.gateway };
      writeLast(r);
      return { ...r, removed, manifest: made.manifest };
    } catch (e) {
      writeLast({ at: now, ok: false, where, error: String(e.message || e).slice(0, 300) });
      throw e;
    } finally {
      fs.rmSync(file, { force: true });
    }
  })();
  return running.finally(() => {
    running = null;
  });
}
