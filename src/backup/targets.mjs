// Where backups go (docs/BACKUP.md): a folder, the owner's own private GitHub repository, or any S3-compatible bucket.
// Each target has one small shape, so the rest never knows which one it is:
//   put(file)          the sealed file, under its own name (make.mjs backupName)
//   list()             the backups there, newest first: [{ name, size, at }] (only names a backup has)
//   get(name, dest)    one of them to the file `dest`
//   remove(name)       one of them
// What leaves the computer is always the sealed file: no target ever gets a value in clear. A GitHub repository is
// asked for its visibility through gh right before every upload, and a public one (or an answer gh cannot give) is
// refused. An S3 key lives in Hoprig's settings folder (backup/s3.env, 600), never in config.json or a page.
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import path from 'node:path';
import { configDir } from '../paths.mjs';
import { parseEnv } from '../profiles.mjs';
import { replaceFile } from '../replacefile.mjs';
import { capture } from '../setup/system.mjs';
import { askVisibility } from '../workspace/credrepo.mjs';
import { NAME_RE, timeOfName } from './make.mjs';
import { EMPTY_SHA, amzDate, authorization, encode } from './s3sign.mjs';
import { s3Fault } from './settings.mjs';

export { s3Fault };

const fail = (status, message, code) => Object.assign(new Error(message), { status, code, details: { code } });
const newestFirst = (list) => list.filter((x) => NAME_RE.test(x.name)).map((x) => ({ ...x, at: timeOfName(x.name) })).sort((a, b) => b.at - a.at || (a.name < b.name ? 1 : -1));
const nameOk = (name) => {
  if (!NAME_RE.test(String(name))) throw fail(400, 'that is not the name of a backup', 'name');
  return name;
};

// ---------- a folder ----------

export function folderTarget({ path: dir }) {
  if (typeof dir !== 'string' || !path.isAbsolute(dir)) throw fail(400, 'a backup folder is a full path', 'target');
  return {
    kind: 'folder',
    where: dir,
    async put(file) {
      fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
      const name = nameOk(path.basename(file));
      const tmp = path.join(dir, `.${name}.${crypto.randomBytes(3).toString('hex')}.part`);
      await fs.promises.copyFile(file, tmp);
      fs.chmodSync(tmp, 0o600);
      replaceFile(tmp, path.join(dir, name));
    },
    async list() {
      let names = [];
      try {
        names = fs.readdirSync(dir);
      } catch {
        return [];
      }
      return newestFirst(names.map((name) => {
        try {
          return { name, size: fs.statSync(path.join(dir, name)).size };
        } catch {
          return { name: '' };
        }
      }));
    },
    async get(name, dest) {
      fs.copyFileSync(path.join(dir, nameOk(name)), dest);
    },
    async remove(name) {
      fs.rmSync(path.join(dir, nameOk(name)), { force: true });
    },
  };
}

// ---------- the owner's private GitHub repository: release assets of one release ----------

export const GH_TAG = 'hoprig-backups';
export const GH_REPO = 'hoprig-backups';
const REPO_RE = /^[A-Za-z0-9-]{1,39}\/[A-Za-z0-9._-]{1,100}$/;
const lastLine = (r) => String(r.stderr || r.stdout || r.error || 'gh failed').trim().split('\n').pop().slice(0, 200);

/** `repo`: owner/name. `run`: capture (tests hand in a stand-in gh). */
export function githubTarget({ repo }, { run = capture } = {}) {
  if (!REPO_RE.test(String(repo || ''))) throw fail(400, 'a GitHub repository is named owner/name', 'target');
  const gh = (args, timeout = 60_000) => run(['gh', ...args], { timeout });
  const mustBePrivate = async () => {
    const v = await askVisibility(repo, run);
    if (!v.private) throw fail(409, `no backup goes to ${repo}: ${v.why}. Backups go only to a private repository.`, 'public');
  };
  return {
    kind: 'github',
    where: repo,
    async put(file) {
      nameOk(path.basename(file));
      await mustBePrivate();
      const r = await gh(['release', 'upload', GH_TAG, file, '--repo', repo], 60 * 60_000);
      if (!r.ok) throw fail(502, `GitHub did not take the backup: ${lastLine(r)}`, 'upload');
    },
    async list() {
      const r = await gh(['release', 'view', GH_TAG, '--repo', repo, '--json', 'assets']);
      if (!r.ok) throw fail(502, `the backups on GitHub could not be listed: ${lastLine(r)}`, 'list');
      let j;
      try {
        j = JSON.parse(r.stdout);
      } catch {
        throw fail(502, 'gh answered something unexpected', 'list');
      }
      return newestFirst((Array.isArray(j.assets) ? j.assets : []).map((a) => ({ name: String(a.name || ''), size: Number(a.size) || 0 })));
    },
    async get(name, dest) {
      nameOk(name);
      const tmp = fs.mkdtempSync(path.join(path.dirname(dest), '.gh-'));
      try {
        const r = await gh(['release', 'download', GH_TAG, '--repo', repo, '--pattern', name, '--dir', tmp], 60 * 60_000);
        if (!r.ok) throw fail(502, `the backup could not be fetched from GitHub: ${lastLine(r)}`, 'get');
        replaceFile(path.join(tmp, name), dest);
      } finally {
        fs.rmSync(tmp, { recursive: true, force: true });
      }
    },
    async remove(name) {
      const r = await gh(['release', 'delete-asset', GH_TAG, nameOk(name), '--repo', repo, '--yes']);
      if (!r.ok) throw fail(502, `an old backup could not be removed from GitHub: ${lastLine(r)}`, 'remove');
    },
  };
}

/**
 * Set-up of the GitHub target: the signed-in account's repository `name` (default hoprig-backups), made PRIVATE when
 * it does not exist, and its one release. A public repository is refused. → { repo }
 */
export async function setUpGithub({ repo = null } = {}, { run = capture } = {}) {
  let full = repo;
  if (!full || !full.includes('/')) {
    const who = await run(['gh', 'api', 'user', '--jq', '.login'], { timeout: 20_000 });
    const login = String(who.stdout || '').trim();
    if (!who.ok || !/^[A-Za-z0-9-]{1,39}$/.test(login)) throw fail(409, 'GitHub is not signed in on this computer: sign in first (Workspace, GitHub), then set up the backup again', 'signin');
    full = `${login}/${repo || GH_REPO}`;
  }
  if (!REPO_RE.test(full)) throw fail(400, 'a GitHub repository is named owner/name', 'target');
  const view = await run(['gh', 'repo', 'view', full, '--json', 'visibility,isPrivate'], { timeout: 20_000 });
  if (!view.ok) {
    if (!/not find|not found|could not resolve/i.test(`${view.stderr}`)) throw fail(502, `GitHub could not be asked about ${full}: ${lastLine(view)}`, 'gh');
    const made = await run(['gh', 'repo', 'create', full, '--private', '--add-readme', '--description', 'Sealed backups of Hoprig. Only the recovery code opens them.'], { timeout: 60_000 });
    if (!made.ok) throw fail(502, `the private repository ${full} could not be made: ${lastLine(made)}`, 'gh');
  }
  const v = await askVisibility(full, run);
  if (!v.private) throw fail(409, `${full} cannot hold backups: ${v.why}. Backups go only to a private repository.`, 'public');
  const rel = await run(['gh', 'release', 'view', GH_TAG, '--repo', full, '--json', 'tagName'], { timeout: 20_000 });
  if (!rel.ok) {
    const made = await run(['gh', 'release', 'create', GH_TAG, '--repo', full, '--title', 'Hoprig backups', '--notes', 'Sealed backups of Hoprig. Only the recovery code or passphrase opens them.'], { timeout: 60_000 });
    if (!made.ok) throw fail(502, `the release that holds the backups could not be made in ${full}: ${lastLine(made)}`, 'gh');
  }
  return { repo: full };
}

// ---------- any S3-compatible bucket ----------

export const s3KeyFile = () => path.join(configDir(), 'backup', 's3.env');

/** The bucket's key: { id, secret } from the key file, or null. */
export function readS3Key() {
  try {
    const e = parseEnv(fs.readFileSync(s3KeyFile(), 'utf8'));
    return e.S3_ACCESS_KEY_ID && e.S3_SECRET_ACCESS_KEY ? { id: e.S3_ACCESS_KEY_ID, secret: e.S3_SECRET_ACCESS_KEY } : null;
  } catch {
    return null;
  }
}
/** Keep the bucket's key (600 in 700). */
export function writeS3Key({ id, secret }) {
  for (const v of [id, secret]) if (typeof v !== 'string' || !v || v.length > 256 || /[\s"'\\$`]/.test(v)) throw fail(400, 'the bucket\'s key id and secret are one word each', 'key');
  const dir = path.dirname(s3KeyFile());
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  fs.chmodSync(dir, 0o700);
  const tmp = `${s3KeyFile()}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, `S3_ACCESS_KEY_ID="${id}"\nS3_SECRET_ACCESS_KEY="${secret}"\n`, { mode: 0o600 });
  replaceFile(tmp, s3KeyFile());
}

export function s3Target(t, { key = readS3Key(), now = Date.now } = {}) {
  const fault = s3Fault(t);
  if (fault) throw fail(400, fault, 'target');
  if (!key) throw fail(409, 'the bucket\'s key is not on this computer: set the backup up again with the key', 'key');
  const u = new URL(t.endpoint);
  const region = t.region || (/\.r2\.cloudflarestorage\.com$/.test(u.hostname) ? 'auto' : 'us-east-1');
  const prefix = t.prefix || '';
  const lib = u.protocol === 'https:' ? https : http;
  const call = (method, objectKey, { query = {}, file = null, dest = null, payload = EMPTY_SHA, size = 0 } = {}) => new Promise((resolve, reject) => {
    const p = `/${t.bucket}${objectKey === null ? '/' : `/${objectKey}`}`;
    const headers = { host: u.host, 'x-amz-date': amzDate(now()), 'x-amz-content-sha256': payload, ...(file ? { 'content-length': String(size) } : {}) };
    headers.authorization = authorization({ method, path: p, query, headers, payload, region, accessKey: key.id, secretKey: key.secret });
    const qs = Object.entries(query).map(([k, v]) => `${encode(k)}=${encode(v)}`).join('&');
    const req = lib.request({ protocol: u.protocol, hostname: u.hostname.replace(/^\[|\]$/g, ''), port: u.port || undefined, method, path: `${encode(p, true)}${qs ? `?${qs}` : ''}`, headers, timeout: 120_000 }, (res) => {
      if (dest && res.statusCode === 200) {
        const out = fs.createWriteStream(dest, { mode: 0o600 });
        res.pipe(out);
        out.on('finish', () => resolve({ status: 200, body: '' }));
        out.on('error', reject);
        return;
      }
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => resolve({ status: res.statusCode, body: Buffer.concat(chunks).toString('utf8') }));
    });
    req.on('timeout', () => req.destroy(new Error('the bucket did not answer in time')));
    req.on('error', (e) => reject(fail(502, `the bucket could not be reached: ${String(e.message).slice(0, 120)}`, 'unreachable')));
    if (file) fs.createReadStream(file).on('error', (e) => req.destroy(e)).pipe(req);
    else req.end();
  });
  const said = (r) => {
    const m = /<Code>([^<]{1,80})<\/Code>/.exec(r.body || '');
    return m ? `${r.status} ${m[1]}` : String(r.status);
  };
  return {
    kind: 's3',
    where: `${t.bucket}/${prefix}`,
    async put(file) {
      const name = nameOk(path.basename(file));
      const h = crypto.createHash('sha256');
      for await (const c of fs.createReadStream(file)) h.update(c);
      const r = await call('PUT', `${prefix}${name}`, { file, payload: h.digest('hex'), size: fs.statSync(file).size });
      if (r.status !== 200) throw fail(502, `the bucket did not take the backup (${said(r)})`, 'upload');
    },
    async list() {
      const out = [];
      let token = null;
      for (let page = 0; page < 100; page++) {
        const r = await call('GET', null, { query: { 'list-type': '2', prefix, ...(token ? { 'continuation-token': token } : {}) } });
        if (r.status !== 200) throw fail(502, `the bucket could not be listed (${said(r)})`, 'list');
        const unxml = (s) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');
        for (const m of r.body.matchAll(/<Contents>([\s\S]*?)<\/Contents>/g)) {
          const k = /<Key>([\s\S]*?)<\/Key>/.exec(m[1]);
          const s = /<Size>(\d+)<\/Size>/.exec(m[1]);
          if (!k) continue;
          const full = unxml(k[1]);
          if (full.startsWith(prefix) && !full.slice(prefix.length).includes('/')) out.push({ name: full.slice(prefix.length), size: s ? Number(s[1]) : 0 });
        }
        const t2 = /<NextContinuationToken>([\s\S]*?)<\/NextContinuationToken>/.exec(r.body);
        if (!/<IsTruncated>true<\/IsTruncated>/.test(r.body) || !t2) break;
        token = unxml(t2[1]);
      }
      return newestFirst(out);
    },
    async get(name, dest) {
      const r = await call('GET', `${prefix}${nameOk(name)}`, { dest });
      if (r.status !== 200) throw fail(502, `the backup could not be fetched from the bucket (${said(r)})`, 'get');
    },
    async remove(name) {
      const r = await call('DELETE', `${prefix}${nameOk(name)}`);
      if (r.status !== 204 && r.status !== 200) throw fail(502, `an old backup could not be removed from the bucket (${said(r)})`, 'remove');
    },
  };
}

/** The target of a backup's settings `t` ({ kind, ... }). */
export function targetOf(t, deps = {}) {
  if (!t || typeof t !== 'object') throw fail(409, 'no place for backups is set up yet: hoprig backup setup', 'no-target');
  if (t.kind === 'folder') return folderTarget(t);
  if (t.kind === 'github') return githubTarget(t, deps);
  if (t.kind === 's3') return s3Target(t, deps);
  throw fail(400, 'a backup goes to a folder, GitHub or an S3 bucket', 'target');
}

/** The target in plain words: "the folder …", "GitHub (owner/name)", "the bucket …". */
export const targetWords = (t) => (!t ? 'nowhere yet' : t.kind === 'folder' ? `the folder ${t.path}` : t.kind === 'github' ? `GitHub (${t.repo})` : t.kind === 's3' ? `the bucket ${t.bucket}` : 'an unknown place');
