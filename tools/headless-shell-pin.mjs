#!/usr/bin/env node
// The pin of Set up's browser kit (src/pcsetup/shellpin.mjs; RELEASING.md step 1): Chrome for Testing's Stable
// headless shell, one zip per platform.
//
//   node tools/headless-shell-pin.mjs [--out <file>] [--tmp <folder>]
//       Reads Google's own list of Chrome for Testing's releases and takes Stable's version and its six headless-shell
//       zips. Downloads each once from Google's storage into a new folder of its own (in --tmp, else the system's
//       temporary folder; removed at the end, after a failure too), checks it against the md5 and the size Google's
//       storage sends with it, reads its entries (one top folder, nothing outside it, no link, the program there), and
//       writes version, the day (pinned), address, size, unpacked size and sha256 into src/pcsetup/headless-shell.json (or
//       --out). The release check refuses a pin that is too old (shellpin.mjs pinAgeError).
//       About 800 MB come in, one zip at a time; each is removed once it is read.
//   node tools/headless-shell-pin.mjs --check [<file>]
//       The pin as the kit takes it (shellpin.mjs checkPin): the six platforms, 64 hex digits each, Google's own https
//       addresses only. Exit 0 when it is right; else 1, with what is wrong.
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkAddress, httpsGet, readList } from '../src/pcsetup/fetchkit.mjs';
import { PIN_FILE, SHELL, SHELL_PLATFORMS, checkPin, isShellVersion, shellBin, shellTop, shellUrl } from '../src/pcsetup/shellpin.mjs';
import { checkZip, runTool } from '../src/pcsetup/unpack.mjs';

/** Stable's version and its six zips from Google's list: { version, urls: { platform: url } }; anything else refused. */
export function chooseStable(text) {
  let list;
  try {
    list = JSON.parse(text);
  } catch {
    throw new Error('Chrome for Testing\'s list is not valid JSON');
  }
  const s = list && list.channels && list.channels.Stable;
  if (!s || !isShellVersion(s.version)) throw new Error('Chrome for Testing\'s list names no Stable version');
  const all = (s.downloads && s.downloads['chrome-headless-shell']) || [];
  const urls = {};
  for (const p of SHELL_PLATFORMS) {
    const e = all.find((x) => x && x.platform === p);
    if (!e) throw new Error(`Chrome for Testing's list has no headless shell for ${p}`);
    if (e.url !== shellUrl(s.version, p)) throw new Error(`Chrome for Testing's list names ${String(e.url).slice(0, 200)} for ${p}, not ${shellUrl(s.version, p)}`);
    urls[p] = e.url;
  }
  return { version: s.version, urls };
}

/** The md5 in Google's storage header (x-goog-hash: crc32c=…, md5=<base64>) as hex, or null. */
export function googMd5(headers) {
  const v = [].concat((headers && headers['x-goog-hash']) || []).join(',');
  const m = /(?:^|[\s,])md5=([A-Za-z0-9+/]{22}==)/.exec(v);
  return m ? Buffer.from(m[1], 'base64').toString('hex') : null;
}

/** One zip into `file`: no redirect followed, the size and the md5 of Google's storage held. → { size, sha256 } */
async function fetchZip(url, file, get = httpsGet) {
  checkAddress(url, SHELL.host);
  const res = await get(url, {});
  if (res.status !== 200) {
    if (res.body && res.body.resume) res.body.resume();
    throw new Error(`${url}: Google's storage answered ${res.status}`);
  }
  const told = Number(res.headers['content-length']);
  const md5 = googMd5(res.headers);
  if (!Number.isSafeInteger(told) || told < 1 || told > SHELL.ceiling) throw new Error(`${url}: no size, or one over ${SHELL.ceiling} bytes`);
  if (!md5) throw new Error(`${url}: Google's storage sent no md5`);
  const h5 = crypto.createHash('md5');
  const h256 = crypto.createHash('sha256');
  const out = fs.openSync(file, 'wx', 0o600);
  let size = 0;
  try {
    for await (const chunk of res.body) {
      size += chunk.length;
      if (size > told) throw new Error(`${url}: more than the ${told} bytes it said arrived`);
      h5.update(chunk);
      h256.update(chunk);
      fs.writeSync(out, chunk);
    }
  } finally {
    fs.closeSync(out);
  }
  if (size !== told) throw new Error(`${url}: ${size} bytes arrived, ${told} were due`);
  if (h5.digest('hex') !== md5) throw new Error(`${url}: its md5 is not the one Google's storage gives`);
  return { size, sha256: h256.digest('hex') };
}

/** Stable's version and its six zips, read from Google's list now (chooseStable). */
export async function readStable({ get = httpsGet } = {}) {
  return chooseStable(await readList(SHELL.list, { host: SHELL.listHost, prefix: '/chrome-for-testing/', ceiling: 4_000_000, get }));
}

/** Make the pin: every zip downloaded, checked and read in a folder of its own under `tmp`, which goes at the end. */
export async function makePin({ tmp = os.tmpdir(), get = httpsGet, say = () => {}, today = new Date() } = {}) {
  const { version, urls } = await readStable({ get });
  const work = fs.mkdtempSync(path.join(tmp, 'headless-shell-pin-'));
  const platforms = {};
  try {
    for (const p of SHELL_PLATFORMS) {
      const file = path.join(work, `${p}.zip`);
      const t = Date.now();
      const { size, sha256 } = await fetchZip(urls[p], file, get);
      // One top folder, nothing outside it and no link at all (unpack.mjs, as the kit reads it), the program there.
      const { bytes } = await checkZip(file, shellTop(p), runTool, { links: false });
      const names = await runTool(['unzip', '-Z1', file]);
      if (!names.ok || !names.stdout.split(/\r?\n/).includes(shellBin(p))) throw new Error(`${p}: the zip holds no ${shellBin(p)}`);
      fs.rmSync(file);
      platforms[p] = { url: urls[p], size, unpacked: bytes, sha256, bin: shellBin(p) };
      say(`${p}: ${size} bytes, unpacks to ${bytes}, md5 as Google's storage gives it, sha256 ${sha256} (${((Date.now() - t) / 1000).toFixed(1)} s)`);
    }
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
  const pin = { what: 'Chrome for Testing, Stable: chrome-headless-shell', list: SHELL.list, version, pinned: today.toISOString().slice(0, 10), platforms };
  const errors = checkPin(pin);
  if (errors.length) throw new Error(`the pin made is not right: ${errors.join('; ')}`);
  return pin;
}

async function main(args) {
  const at = (flag) => (args.includes(flag) ? args[args.indexOf(flag) + 1] : undefined);
  if (args[0] === '--check') {
    const file = args[1] || PIN_FILE;
    let errors;
    try {
      errors = checkPin(JSON.parse(fs.readFileSync(file, 'utf8')));
    } catch (e) {
      errors = [`it cannot be read (${e.message})`];
    }
    if (errors.length) {
      process.stdout.write(`${file} is not right:\n${errors.map((e) => `  ${e}`).join('\n')}\n`);
      return 1;
    }
    process.stdout.write(`${path.basename(file)}: six platforms, Google's own addresses, a sha256 each\n`);
    return 0;
  }
  const out = at('--out') || PIN_FILE;
  const pin = await makePin({ tmp: at('--tmp') || os.tmpdir(), say: (l) => process.stdout.write(`${l}\n`) });
  fs.writeFileSync(out, `${JSON.stringify(pin, null, 2)}\n`);
  process.stdout.write(`PINNED: Chrome's headless shell ${pin.version} in ${out}\n`);
  return 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).then((c) => process.exit(c), (e) => {
    process.stderr.write(`headless-shell-pin: ${e.message}\n`);
    process.exit(1);
  });
}
