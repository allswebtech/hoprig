// The host key of a computer added with a kept key (keys.mjs): read once with ssh-keyscan, shown to the owner as its
// SHA256 print, kept only after he confirms that print, and from then on the only key ssh accepts for that computer.
//
// Its own known-hosts file beside the key (<configDir>/ssh-keys/<computer>.known_hosts), one line under one fixed
// alias: every ssh to that computer runs with HostKeyAlias=<ALIAS>, UserKnownHostsFile=<that file> and
// StrictHostKeyChecking=yes, so a changed key stops ssh itself, and the owner's own ~/.ssh/known_hosts is neither
// read nor written for it. A computer added by a name ssh already knows keeps ssh's own known-hosts, as before.
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { replaceFile } from '../replacefile.mjs';

export const ALIAS = 'hoprig-computer';
// The kinds of host key, in the order ssh prefers them; the first one the computer offers is the one shown and kept.
const KINDS = ['ssh-ed25519', 'ecdsa-sha2-nistp256', 'ecdsa-sha2-nistp384', 'ecdsa-sha2-nistp521', 'ssh-rsa'];
const B64 = /^[A-Za-z0-9+/]+={0,2}$/;

/** The SHA256 print of a key blob (base64), as ssh shows it: "SHA256:" and unpadded base64. */
export const fingerprint = (b64) => `SHA256:${crypto.createHash('sha256').update(Buffer.from(b64, 'base64')).digest('base64').replace(/=+$/, '')}`;

/** The key kind written inside the blob itself, or null (a line whose blob does not say its own kind is not taken). */
function blobKind(b64) {
  const buf = Buffer.from(b64, 'base64');
  if (buf.length < 4) return null;
  const n = buf.readUInt32BE(0);
  return n > 0 && n < 64 && buf.length >= 4 + n ? buf.subarray(4, 4 + n).toString('latin1') : null;
}

/** The host keys in ssh-keyscan's output (or a known-hosts file): [{ kind, b64, print }], best kind first. */
export function parseKeys(text) {
  const out = [];
  for (const line of String(text).split(/\r?\n/)) {
    const t = line.trim();
    if (!t || t.startsWith('#')) continue;
    const [, kind, b64] = t.split(/\s+/);
    if (!KINDS.includes(kind) || !B64.test(b64 || '') || blobKind(b64) !== kind) continue;
    if (!out.some((k) => k.b64 === b64)) out.push({ kind, b64, print: fingerprint(b64) });
  }
  return out.sort((a, b) => KINDS.indexOf(a.kind) - KINDS.indexOf(b.kind));
}

/**
 * Ask `host`:`port` for its host key with ssh-keyscan (found the way ssh is: `bin` on the given PATH). Resolves
 * { ok: true, key: { kind, b64, print } } or { ok: false, message } in plain words. Never logs in.
 */
export function scanHostKey(host, port, { bin = 'ssh-keyscan', env = process.env, spawnImpl = spawn, timeoutMs = 15_000 } = {}) {
  return new Promise((resolve) => {
    let out = '';
    let err = '';
    let child;
    try {
      child = spawnImpl(bin, ['-T', '10', '-p', String(port), '-t', KINDS.filter((k) => !k.startsWith('ecdsa-sha2-nistp3') && !k.startsWith('ecdsa-sha2-nistp5')).map((k) => (k.startsWith('ecdsa') ? 'ecdsa' : k.replace(/^ssh-/, ''))).join(','), '--', host], { stdio: ['ignore', 'pipe', 'pipe'], env, windowsHide: true });
    } catch (e) {
      return resolve({ ok: false, message: `The host key of ${host} could not be read (${e.message}).` });
    }
    const timer = setTimeout(() => child.kill('SIGKILL'), timeoutMs);
    child.stdout.on('data', (c) => (out = (out + c).slice(-64 * 1024)));
    child.stderr.on('data', (c) => (err = (err + c).slice(-8 * 1024)));
    child.on('error', (e) => (err += `\n${e.message}`));
    child.on('close', () => {
      clearTimeout(timer);
      const keys = parseKeys(out);
      if (keys.length) return resolve({ ok: true, key: keys[0], keys });
      const why = err.split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !l.startsWith('#')).pop();
      resolve({ ok: false, message: `${host} did not show a host key on port ${port}${why ? ` (${why.slice(0, 200)})` : ''}. Check the address and the port, and that the computer is on.` });
    });
  });
}

/** Keep `key` as the one host key of this computer: the file is written whole, mode 600. */
export function keepHostKey(file, key) {
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, `${ALIAS} ${key.kind} ${key.b64}\n`, { mode: 0o600 });
  fs.chmodSync(tmp, 0o600);
  replaceFile(tmp, file);
}

/** The kept host key, or null when there is none. */
export function keptHostKey(file) {
  try {
    return parseKeys(fs.readFileSync(file, 'utf8'))[0] || null;
  } catch {
    return null;
  }
}

/** ssh's options for a computer with a kept key and a kept host key. */
export const keyedOptions = ({ keyFile, knownHosts }) => [
  '-i', keyFile, '-o', 'IdentitiesOnly=yes', '-o', 'IdentityAgent=none',
  '-o', `HostKeyAlias=${ALIAS}`, '-o', `UserKnownHostsFile=${knownHosts}`, '-o', 'GlobalKnownHostsFile=/dev/null', '-o', 'StrictHostKeyChecking=yes', '-o', 'UpdateHostKeys=no',
];

/** Did ssh stop because the host key is not the kept one? */
export const hostKeyRefused = (stderr) => /Host key verification failed|REMOTE HOST IDENTIFICATION HAS CHANGED|No (ED25519|ECDSA|RSA) host key is known/i.test(String(stderr || ''));

// ---- a computer added by a name ssh knows: ssh's own known-hosts ----

/**
 * How ssh itself reaches `target`, read with `ssh -G` (it reads ~/.ssh/config and connects nowhere): { host, port, user,
 * name, files, hash, proxied }. `name` is what ssh looks up in its known-hosts files (host, [host]:port, or the
 * HostKeyAlias); `proxied`: it goes through another computer, whose view of the host key this computer cannot read.
 * Null when ssh does not say.
 */
export function sshView(target, { sshBin = 'ssh', env = process.env, spawnImpl = spawn, timeoutMs = 10_000 } = {}) {
  return new Promise((resolve) => {
    let out = '';
    let child;
    try {
      child = spawnImpl(sshBin, ['-G', '--', target], { stdio: ['ignore', 'pipe', 'ignore'], env, windowsHide: true });
    } catch {
      return resolve(null);
    }
    const timer = setTimeout(() => child.kill('SIGKILL'), timeoutMs);
    child.stdout.on('data', (c) => (out = (out + c).slice(-64 * 1024)));
    child.on('error', () => {});
    child.on('close', (code) => {
      clearTimeout(timer);
      const o = {};
      for (const l of out.split(/\r?\n/)) {
        const i = l.indexOf(' ');
        if (i > 0) o[l.slice(0, i).toLowerCase()] = l.slice(i + 1).trim();
      }
      const port = Number(o.port);
      if (code !== 0 || !o.hostname || !Number.isInteger(port)) return resolve(null);
      const alias = o.hostkeyalias && o.hostkeyalias !== 'none' ? o.hostkeyalias : null;
      resolve({
        host: o.hostname,
        port,
        user: o.user || null,
        name: alias || (port === 22 ? o.hostname : `[${o.hostname}]:${port}`),
        files: String(o.userknownhostsfile || '').split(/\s+/).filter((f) => f.startsWith('/')),
        hash: o.hashknownhosts === 'yes',
        proxied: [o.proxyjump, o.proxycommand].some((v) => v && v !== 'none'),
      });
    });
  });
}

const hmac = (salt, name) => crypto.createHmac('sha1', Buffer.from(salt, 'base64')).update(name).digest('base64');

/** Does the names field of a known-hosts line name `name` (plain, or hashed as ssh writes it with HashKnownHosts)? */
function names(field, name) {
  const h = /^\|1\|([A-Za-z0-9+/=]+)\|([A-Za-z0-9+/=]+)$/.exec(field);
  if (h) return hmac(h[1], name) === h[2];
  return field.split(',').includes(name);
}

/** The host keys ssh keeps for `name` in those files: [{ kind, b64, print }] (lines with a marker such as @revoked apart). */
export function knownKeys(files, name) {
  const out = [];
  for (const f of files) {
    let text = '';
    try {
      text = fs.readFileSync(f, 'utf8');
    } catch {
      continue;
    }
    for (const line of text.split(/\r?\n/)) {
      const [field, ...rest] = line.trim().split(/\s+/);
      if (!field || field.startsWith('#') || field.startsWith('@') || !names(field, name)) continue;
      for (const k of parseKeys(`x ${rest.join(' ')}`)) if (!out.some((o) => o.b64 === k.b64)) out.push(k);
    }
  }
  return out;
}

/**
 * Keep `key` as the host key ssh knows for `name`, in its first known-hosts file, as `ssh` itself would after a yes: the
 * lines that named `name` before go (the file as it was is kept beside it as <file>.old, as ssh-keygen -R does), one line
 * for the new key is added (hashed when ssh hashes its lines). Only after the owner compared the print and chose it.
 */
export function keepKnownKey(file, name, key, { hash = false } = {}) {
  let text = '';
  try {
    text = fs.readFileSync(file, 'utf8');
  } catch (e) {
    if (e.code !== 'ENOENT') throw e;
  }
  const lines = text.split(/\n/);
  if (lines.at(-1) === '') lines.pop();
  const keep = lines.filter((line) => {
    const [field] = line.trim().split(/\s+/);
    return !field || field.startsWith('#') || field.startsWith('@') || !names(field, name);
  });
  const salt = crypto.randomBytes(20).toString('base64');
  keep.push(`${hash ? `|1|${salt}|${hmac(salt, name)}` : name} ${key.kind} ${key.b64}`);
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  if (keep.length !== lines.length + 1) fs.writeFileSync(`${file}.old`, text, { mode: 0o600 });
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, `${keep.join('\n')}\n`, { mode: 0o600 });
  replaceFile(tmp, file);
}

/**
 * The host key of a computer ssh reaches by a name it knows: how ssh reaches it, the keys ssh keeps for it, and what it
 * shows now (ssh-keyscan): { view, kept, scan }; { view, proxied: true, kept } when it goes through another computer
 * (nothing is scanned: the key read from here would be another computer's); null when ssh does not say.
 */
export async function knownHost(target, { sshBin, env, spawnImpl, keyscanBin } = {}) {
  const view = await sshView(target, { sshBin, env, spawnImpl });
  if (!view) return null;
  const kept = knownKeys(view.files, view.name);
  if (view.proxied) return { view, proxied: true, kept };
  return { view, kept, scan: await scanHostKey(view.host, view.port, { env, spawnImpl, bin: keyscanBin }) };
}

/** Of the kept keys, the one to show beside the key it shows now (the same kind first), and whether one of them is it. */
export function keptAgainst(kept, scan) {
  const now = scan && scan.ok ? scan.keys : [];
  const same = kept.some((k) => now.some((s) => s.b64 === k.b64));
  const shown = kept.find((k) => now.some((s) => s.b64 === k.b64)) || kept.find((k) => now[0] && k.kind === now[0].kind) || kept[0] || null;
  return { same, kept: shown };
}

/**
 * The owner compared the print the page showed for `target` (a name ssh knows) and chose it: { now: <that print> }. Read
 * again; kept in ssh's own known-hosts only when the computer still shows that very key. → { ok, print } or
 * { ok: false, status, code, message } in plain words; nothing is written then.
 */
export async function acceptKnownKey(target, choice, o = {}) {
  const print = choice && typeof choice.now === 'string' ? choice.now : null;
  if (!print) return { ok: false, status: 400, code: 'print', message: 'send the print the page showed' };
  const k = await knownHost(target, o);
  if (!k) return { ok: false, status: 422, code: 'no-hostkey', message: `This computer's ssh does not say how it reaches ${target}.` };
  if (k.proxied) return { ok: false, status: 409, code: 'proxied', message: `This computer's ssh reaches ${target} through another computer, so its host key cannot be read from here. Connect once by hand to check and accept it: ssh ${target}` };
  if (!k.scan.ok) return { ok: false, status: 422, code: 'no-hostkey', message: k.scan.message };
  const key = k.scan.keys.find((x) => x.print === print);
  if (!key) return { ok: false, status: 400, code: 'print', message: `that is not the print ${target} shows now: compare again` };
  if (!k.view.files.length) return { ok: false, status: 422, code: 'no-hostkey', message: `ssh on this computer names no known-hosts file for ${target}.` };
  if (!k.kept.some((x) => x.b64 === key.b64)) keepKnownKey(k.view.files[0], k.view.name, key, { hash: k.view.hash });
  return { ok: true, print: key.print, kind: key.kind };
}
