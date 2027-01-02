// Download and convert media (src/tools/media). The address and the file are a stranger's: what is refused, the proxy
// the downloader goes through, its arguments, and a real convert where this computer has ffmpeg. No network.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import path from 'node:path';
import test from 'node:test';
import { sandbox } from '../server/helpers.mjs';

const box = sandbox('media');
const M = await import('../../src/tools/media/index.mjs');
const { ownAddresses, publicAddress, publicProxy } = await import('../../src/tools/media/proxy.mjs');
const { exec } = await import('../../src/tools/job.mjs');
const { onPath } = await import('../../src/tools/store.mjs');
test.after(() => box.cleanup());

const none = { mode: 'download', kind: 'video', height: '720' };

test('only a public http or https address is taken', () => {
  assert.equal(M.checkLink(' https://example.com/watch?v=1 '), 'https://example.com/watch?v=1');
  for (const url of ['file:///etc/passwd', 'ftp://example.com/a', 'rtmp://example.com/a', 'https://u:p@example.com/', 'https://example.com:8443/',
    'http://localhost/', 'http://router/', 'http://printer.local/', 'http://x.localhost./', 'http://127.0.0.1/', 'http://2130706433/',
    'http://0x7f.1/', 'http://10.1.2.3/', 'http://169.254.169.254/latest/', 'http://100.100.1.1/', 'http://[::1]/', 'http://[::ffff:127.0.0.1]/',
    'http://[fd00::1]/', '--exec=x', '', 7, `https://example.com/${'a'.repeat(2000)}`]) {
    assert.throws(() => M.checkLink(url), (e) => e.status === 400, String(url));
  }
});

test('an address is public only when it is not private, not tunnelled and not this computer', () => {
  const own = new net.BlockList();
  own.addAddress('8.8.4.4');
  assert.equal(publicAddress('8.8.8.8', own), true);
  assert.equal(publicAddress('2606:4700::1111', own), true);
  for (const ip of ['8.8.4.4', '192.168.1.1', '127.0.0.1', '::1', '::ffff:7f00:1', '::ffff:10.0.0.1', '::7f00:1', '2002:7f00:1::', '2001::1', '64:ff9b::a00:1', 'fec0::1', 'fe80::1', 'example.com']) {
    assert.equal(publicAddress(ip, own), false, ip);
  }
});

test('the computer\'s own addresses and its IPv6 network, and no more', () => {
  const own = ownAddresses({
    lo: [{ address: '127.0.0.1', internal: true }, { address: '::1', internal: true }],
    eth0: [{ address: '8.8.4.4', internal: false }, { address: '2606:4700:1:2::9', internal: false }],
  });
  assert.equal(publicAddress('8.8.8.8', own), true);
  assert.equal(publicAddress('2606:4700::1111', own), true);
  assert.equal(publicAddress('8.8.4.4', own), false);
  assert.equal(publicAddress('2606:4700:1:2::1', own), false);
  assert.equal(publicAddress('8.8.8.8'), true, 'with this computer\'s real interfaces');
});

test('the choices are closed lists', async () => {
  const ok = await M.check({ options: { ...none, url: 'https://example.com/v', extra: '--exec' }, input: null });
  assert.deepEqual(ok, { mode: 'download', url: 'https://example.com/v', kind: 'video', height: '720' });
  for (const [options, input] of [[{ ...none, url: 'https://example.com/v', height: '9999' }, null], [{ ...none, url: 'https://example.com/v' }, '/f'],
    [{ mode: 'download', kind: 'audio', to: 'wav', url: 'https://example.com/v' }, null], [{ mode: 'convert', to: 'mp4', quality: 'best' }, null],
    [{ mode: 'convert', to: 'sh', quality: 'best' }, '/f'], [{ mode: 'convert', to: 'mp4', quality: '-y' }, '/f'], [{ mode: 'x' }, '/f']]) {
    await assert.rejects(M.check({ options, input }), (e) => e.status === 400, JSON.stringify(options));
  }
});

test('the downloader gets the proxy, no ffmpeg, no config of this computer, and the address last', () => {
  const url = 'https://example.com/$(x);`y`';
  const argv = M.downloadArgs({ ...none, url }, { bin: 'yt-dlp', proxy: 'http://127.0.0.1:1', work: box.root, most: 100 });
  assert.deepEqual(argv.slice(-2), ['--', url]);
  for (const flag of ['--ignore-config', '--no-plugin-dirs', '--no-playlist', '--no-remote-components']) assert.ok(argv.includes(flag), flag);
  const after = (flag) => argv[argv.indexOf(flag) + 1];
  assert.equal(after('--proxy'), 'http://127.0.0.1:1');
  assert.equal(after('--downloader'), 'native');
  assert.equal(fs.existsSync(after('--ffmpeg-location')), false);
  assert.equal(after('--max-filesize'), '100');
});

test('a file name has no folder, no control character and no leading dot', () => {
  assert.equal(M.cleanName('../..\\a/b\u0000: c?.'), 'a b c');
  assert.equal(M.cleanName('...'), 'media');
  assert.equal(M.cleanName('गाना'), 'गाना');
  assert.ok(Buffer.byteLength(M.cleanName('ग'.repeat(300))) <= 100);
});

/** One request through a proxy, as a program that uses it does. */
const through = (proxy, url) => new Promise((resolve, reject) => {
  const p = new URL(proxy.url);
  http.get({ host: p.hostname, port: p.port, path: url, agent: false }, (res) => {
    let body = '';
    res.on('data', (c) => (body += c)).on('end', () => resolve({ status: res.statusCode, body })).on('error', reject);
    res.on('aborted', () => reject(new Error('cut')));
  }).on('error', reject);
});
const tunnel = (proxy, target) => new Promise((resolve, reject) => {
  const p = new URL(proxy.url);
  const req = http.request({ host: p.hostname, port: p.port, method: 'CONNECT', path: target, agent: false });
  req.on('connect', (res, socket) => {
    socket.destroy();
    resolve(res.statusCode);
  });
  req.on('error', reject);
  req.end();
});

test('the proxy refuses a private address, also behind a name, and any other port', async (t) => {
  let asked = 0;
  const proxy = await publicProxy({ maxBytes: 1e6, lookup: async () => [{ address: '93.184.215.14' }, { address: '127.0.0.1' }], connect: () => { asked++; throw new Error('no'); } });
  t.after(() => proxy.close());
  assert.equal((await through(proxy, 'http://rebind.example/')).status, 403);
  assert.equal(await tunnel(proxy, 'rebind.example:443'), 403);
  assert.equal(await tunnel(proxy, '[::1]:443'), 403);
  assert.equal(await tunnel(proxy, 'example.com:22'), 403);
  assert.equal(proxy.state.refused, true);
  assert.equal(asked, 0, 'nothing was connected');
});

test('the proxy carries a public address to the checked number, and cuts at the ceiling', async (t) => {
  const site = http.createServer((req, res) => res.writeHead(200, { 'content-type': 'text/plain' }).end(req.url === '/big' ? 'x'.repeat(4e6) : `${req.headers.host} ${req.url}`));
  await new Promise((r) => site.listen(0, '127.0.0.1', r));
  const dialled = [];
  const make = (maxBytes) => publicProxy({ maxBytes, lookup: async () => [{ address: '93.184.215.14' }], connect: (o) => { dialled.push(`${o.host}:${o.port}`); return net.connect(site.address().port, '127.0.0.1'); } });
  const proxy = await make(1e6);
  const small = await make(100_000);
  t.after(() => { proxy.close(); small.close(); site.close(); });
  assert.deepEqual(await through(proxy, 'http://video.example/a?b=1'), { status: 200, body: 'video.example /a?b=1' });
  assert.equal(await tunnel(proxy, 'video.example:443'), 200);
  assert.deepEqual(dialled, ['93.184.215.14:80', '93.184.215.14:443']);
  await assert.rejects(through(small, 'http://video.example/big'));
  assert.equal(small.state.tooBig, true);
});

/** A job's io, with its own folders. */
function io(name) {
  const outDir = path.join(box.root, name);
  fs.mkdirSync(outDir, { recursive: true });
  const said = [];
  return { outDir, said, toolDir: box.root, input: null, signal: new AbortController().signal, exec, progress: (p) => said.push(p) };
}
const noProxy = { proxyFor: async () => ({ url: 'http://127.0.0.1:1', state: { refused: false, tooBig: false }, close() {} }) };
const skip = !(onPath('ffmpeg') && onPath('ffprobe')) && 'no ffmpeg on this computer';
const make = (file, ...args) => execFileSync('ffmpeg', ['-v', 'error', '-y', ...args, file]);

test('convert makes each format, and does not open a list of other files', { skip }, async () => {
  const input = path.join(box.root, '20270102-101010-abcd-clip one.mkv');
  make(input, '-f', 'lavfi', '-i', 'testsrc=size=321x241:rate=5:duration=1', '-f', 'lavfi', '-i', 'sine=duration=1', '-c:v', 'mpeg4', '-c:a', 'aac');
  for (const to of ['mp4', 'mp3', 'm4a', 'wav']) {
    const job = io(`to-${to}`);
    const out = await M.run({ ...job, input, options: { mode: 'convert', to, quality: 'small' } });
    assert.deepEqual(out.files, [`clip one.${to}`]);
    assert.equal((await M.probe(path.join(job.outDir, out.files[0]), exec)).audio, true);
    assert.deepEqual(fs.readdirSync(job.outDir), out.files);
  }
  // A playlist that names a file of this computer, sent as a video.
  const list = path.join(box.root, 'list.mp4');
  fs.writeFileSync(list, `#EXTM3U\n#EXT-X-TARGETDURATION:1\n#EXTINF:1,\nfile://${input}\n#EXT-X-ENDLIST\n`);
  const concat = path.join(box.root, 'concat.mp4');
  fs.writeFileSync(concat, `ffconcat version 1.0\nfile '${input}'\n`);
  for (const bad of [list, concat]) await assert.rejects(M.run({ ...io('bad'), input: bad, options: { mode: 'convert', to: 'mp3', quality: 'best' } }), /not an audio or video/);
});

test('a download is put together from what the downloader left, and its work folder goes', { skip }, async () => {
  const job = io('down');
  // Stands for yt-dlp: it leaves the picture and the sound in two files, as it does without ffmpeg, and the title.
  const downloader = async (argv, o) => {
    if (argv[0] !== path.join(box.root, process.platform === 'win32' ? 'yt-dlp.exe' : 'yt-dlp')) return exec(argv, o);
    assert.equal(o.env.TMPDIR, o.cwd);
    o.onLine('HOPRIG  50.0%');
    make(path.join(o.cwd, 'media.f1.mp4'), '-f', 'lavfi', '-i', 'testsrc=size=64x64:rate=5:duration=1', '-c:v', 'mpeg4');
    make(path.join(o.cwd, 'media.f2.m4a'), '-f', 'lavfi', '-i', 'sine=duration=1');
    fs.writeFileSync(path.join(o.cwd, 'title.txt'), '../A: title\n');
    return { stdout: '', stderr: '' };
  };
  const url = 'https://example.com/v';
  const out = await M.run({ ...job, exec: downloader, options: { ...none, url } }, noProxy);
  assert.deepEqual(out.files, ['A title.mp4']);
  assert.deepEqual(fs.readdirSync(job.outDir), out.files);
  const got = await M.probe(path.join(job.outDir, out.files[0]), exec);
  assert.deepEqual([got.video, got.audio], [true, true]);
  assert.ok(job.said.includes('Downloading 50%'));

  const audio = io('sound');
  assert.deepEqual((await M.run({ ...audio, exec: downloader, options: { mode: 'download', kind: 'audio', to: 'mp3', url } }, noProxy)).files, ['A title.mp3']);
});

test('a download that leaves nothing says why', async () => {
  const quiet = async () => ({ stdout: '', stderr: '' });
  const options = { ...none, url: 'https://example.com/v' };
  await assert.rejects(M.run({ ...io('empty'), exec: quiet, options }, noProxy), /Nothing was downloaded/);
  const refused = { proxyFor: async () => ({ url: 'x', state: { refused: true, tooBig: false }, close() {} }) };
  await assert.rejects(M.run({ ...io('private'), exec: async () => { throw new Error('ERROR: 403'); }, options }, refused), /private network/);
});
