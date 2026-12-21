// The places backups go: SigV4 against AWS's own examples, a stand-in S3 bucket in this process (put, list, get,
// remove, the signature checked against what was sent), the folder, and GitHub through a stand-in gh (a public
// repository refused before any upload).
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { authorization } from '../../src/backup/s3sign.mjs';
import { folderTarget, githubTarget, s3Fault, s3Target, setUpGithub } from '../../src/backup/targets.mjs';

const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'hoprig-bktg-')));
test.after(() => fs.rmSync(root, { recursive: true, force: true }));
// AWS's documented example key, written in two parts.
const AK = 'AKIA' + 'IOSFODNN7EXAMPLE';
const SK = 'wJalrXUtnFEMI/K7MDENG' + '/bPxRfiCYEXAMPLEKEY';
const E = 'e3b0c44298fc1c149afbf4c8996fb924' + '27ae41e4649b934ca495991b7852b855';
const SIG1 = 'f0e8bdb87c964420e857bd35b5d6ed31' + '0bd44f0170aba48dd91039c6036bdb41';
const SIG2 = '34b48302e7b5fa45bde8084f4b7868a8' + '6f0a534bc59db6670ed5711ef69dc6f7';

test('SigV4: the GET Object and the list examples of the S3 documentation', () => {
  const a = authorization({ method: 'GET', path: '/test.txt', headers: { host: 'examplebucket.s3.amazonaws.com', range: 'bytes=0-9', 'x-amz-content-sha256': E, 'x-amz-date': '20130524T000000Z' }, payload: E, region: 'us-east-1', accessKey: AK, secretKey: SK });
  assert.ok(a.endsWith(`Signature=${SIG1}`), a);
  assert.match(a, /SignedHeaders=host;range;x-amz-content-sha256;x-amz-date,/);
  const l = authorization({ method: 'GET', path: '/', query: { 'max-keys': '2', prefix: 'J' }, headers: { host: 'examplebucket.s3.amazonaws.com', 'x-amz-content-sha256': E, 'x-amz-date': '20130524T000000Z' }, payload: E, region: 'us-east-1', accessKey: AK, secretKey: SK });
  assert.ok(l.endsWith(`Signature=${SIG2}`), l);
});

const NAME = (i) => `hoprig-2026122${i}-033000-ab12.hoprigbackup`;
function sealedFile(i, text = `sealed ${i}`) {
  const d = path.join(root, `f${i}-${crypto.randomBytes(2).toString('hex')}`);
  fs.mkdirSync(d);
  const f = path.join(d, NAME(i));
  fs.writeFileSync(f, text);
  return f;
}

/** A bucket in this process: it checks each request's signature against what it received. */
function standInBucket(key) {
  const objects = new Map();
  const bad = [];
  const s = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      const body = Buffer.concat(chunks);
      const u = new URL(req.url, 'http://x');
      const auth = String(req.headers.authorization || '');
      const signed = /SignedHeaders=([^,]+)/.exec(auth)[1].split(';');
      const plainPath = decodeURIComponent(u.pathname);
      const query = Object.fromEntries(u.searchParams);
      const want = authorization({ method: req.method, path: plainPath, query, headers: Object.fromEntries(signed.map((h) => [h, req.headers[h]])), payload: req.headers['x-amz-content-sha256'], region: 'us-east-1', accessKey: key.id, secretKey: key.secret });
      if (want !== auth) bad.push(req.method);
      if (req.method === 'PUT' && crypto.createHash('sha256').update(body).digest('hex') !== req.headers['x-amz-content-sha256']) bad.push('payload');
      const [, bucket, ...rest] = plainPath.split('/');
      const k = rest.join('/');
      if (bucket !== 'my-backups') return res.writeHead(404).end('<Error><Code>NoSuchBucket</Code></Error>');
      if (req.method === 'PUT') {
        objects.set(k, body);
        return res.writeHead(200).end();
      }
      if (req.method === 'DELETE') {
        objects.delete(k);
        return res.writeHead(204).end();
      }
      if (req.method === 'GET' && !k) {
        const list = [...objects].filter(([n]) => n.startsWith(query.prefix || '')).map(([n, b]) => `<Contents><Key>${n}</Key><Size>${b.length}</Size></Contents>`).join('');
        return res.writeHead(200).end(`<ListBucketResult><IsTruncated>false</IsTruncated>${list}</ListBucketResult>`);
      }
      if (req.method === 'GET' && objects.has(k)) return res.writeHead(200).end(objects.get(k));
      res.writeHead(404).end('<Error><Code>NoSuchKey</Code></Error>');
    });
  });
  return new Promise((resolve) => s.listen(0, '127.0.0.1', () => resolve({ port: s.address().port, objects, bad, close: () => new Promise((r) => s.close(r)) })));
}

test('an S3 bucket: put, list newest first, get, remove; every request signed for what it sent', async () => {
  const key = { id: 'stand-in-id', secret: 'stand-in-secret' };
  const b = await standInBucket(key);
  try {
    const t = s3Target({ endpoint: `http://127.0.0.1:${b.port}`, bucket: 'my-backups', prefix: 'hoprig/', region: 'us-east-1' }, { key });
    await t.put(sealedFile(1));
    await t.put(sealedFile(3));
    await t.put(sealedFile(2));
    assert.deepEqual((await t.list()).map((x) => x.name), [NAME(3), NAME(2), NAME(1)]);
    assert.ok(b.objects.has(`hoprig/${NAME(1)}`));
    const dest = path.join(root, 'back.bin');
    await t.get(NAME(2), dest);
    assert.equal(fs.readFileSync(dest, 'utf8'), 'sealed 2');
    await t.remove(NAME(1));
    assert.deepEqual((await t.list()).map((x) => x.name), [NAME(3), NAME(2)]);
    assert.deepEqual(b.bad, [], 'every signature and payload hash matched');
    const wrong = s3Target({ endpoint: `http://127.0.0.1:${b.port}`, bucket: 'not-mine', region: 'us-east-1' }, { key });
    await assert.rejects(wrong.list(), /could not be listed \(404 NoSuchBucket\)/);
  } finally {
    await b.close();
  }
});

test('an S3 target refuses plain http to another computer, a path in the endpoint and a key that is not there', () => {
  assert.equal(s3Fault({ endpoint: 'http://s3.example.test', bucket: 'abc' }), 'the endpoint must be https');
  assert.equal(s3Fault({ endpoint: 'https://s3.example.test/x', bucket: 'abc' }), 'the endpoint is only the address of the service, without a path');
  assert.equal(s3Fault({ endpoint: 'https://s3.example.test', bucket: 'A_B' }), 'a bucket name is 3 to 63 lower-case letters, digits, dots and dashes');
  assert.equal(s3Fault({ endpoint: 'https://s3.example.test', bucket: 'abc', prefix: 'x/' }), null);
  assert.throws(() => s3Target({ endpoint: 'https://s3.example.test', bucket: 'abc' }, { key: null }), /key is not on this computer/);
});

test('a folder: put, list newest first, only backups named, get and remove', async () => {
  const dir = path.join(root, 'backups');
  const t = folderTarget({ path: dir });
  await t.put(sealedFile(1));
  await t.put(sealedFile(4));
  fs.writeFileSync(path.join(dir, 'notes.txt'), 'mine');
  assert.deepEqual((await t.list()).map((x) => x.name), [NAME(4), NAME(1)]);
  await t.remove(NAME(4));
  assert.deepEqual((await t.list()).map((x) => x.name), [NAME(1)]);
  assert.ok(fs.existsSync(path.join(dir, 'notes.txt')), 'what is not a backup is never touched');
  await assert.rejects(t.remove('notes.txt'), /not the name of a backup/);
});

/** A stand-in gh: answers by the command, keeps every call. */
function standInGh(visibility, { exists = true } = {}) {
  const calls = [];
  const run = async (argv) => {
    calls.push(argv.slice(1).join(' '));
    const a = argv.slice(1);
    const ok = (stdout = '') => ({ ok: true, code: 0, stdout, stderr: '' });
    if (a[0] === 'api') return ok('owner1\n');
    if (a[0] === 'repo' && a[1] === 'view') return exists || calls.some((c) => c.startsWith('repo create')) ? ok(JSON.stringify({ visibility, isPrivate: visibility === 'PRIVATE' })) : { ok: false, code: 1, stdout: '', stderr: 'GraphQL: Could not resolve to a Repository' };
    if (a[0] === 'repo' && a[1] === 'create') return ok();
    if (a[0] === 'release' && a[1] === 'view' && a.includes('assets')) return ok(JSON.stringify({ assets: [{ name: NAME(1), size: 9 }, { name: 'other.zip', size: 1 }, { name: NAME(2), size: 9 }] }));
    if (a[0] === 'release' && a[1] === 'view') return { ok: false, code: 1, stdout: '', stderr: 'release not found' };
    return ok();
  };
  return { run, calls };
}

test('GitHub: the private repository is made when missing, its release too; a public one is refused before any upload', async () => {
  const g = standInGh('PRIVATE', { exists: false });
  assert.deepEqual(await setUpGithub({}, { run: g.run }), { repo: 'owner1/hoprig-backups' });
  assert.ok(g.calls.some((c) => c.startsWith('repo create owner1/hoprig-backups --private')));
  assert.ok(g.calls.some((c) => c.startsWith('release create hoprig-backups --repo owner1/hoprig-backups')));
  const t = githubTarget({ repo: 'owner1/hoprig-backups' }, { run: g.run });
  await t.put(sealedFile(5));
  assert.ok(g.calls.at(-1).startsWith('release upload hoprig-backups '));
  assert.deepEqual((await t.list()).map((x) => x.name), [NAME(2), NAME(1)]);

  const p = standInGh('PUBLIC');
  await assert.rejects(setUpGithub({ repo: 'owner1/open' }, { run: p.run }), (e) => e.code === 'public');
  const pt = githubTarget({ repo: 'owner1/open' }, { run: p.run });
  await assert.rejects(pt.put(sealedFile(6)), (e) => e.code === 'public' && /only to a private repository/.test(e.message));
  assert.ok(!p.calls.some((c) => c.startsWith('release upload')), 'nothing was uploaded');
});
