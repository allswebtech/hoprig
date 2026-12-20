// The pin of Set up's browser kit (browserkit.mjs): Chrome's headless shell of Chrome for Testing's Stable release,
// one zip per platform on Google's own storage. Google publishes no sha256 for these zips, so at each release
// tools/headless-shell-pin.mjs downloads the six once, checks each against the md5 Google's storage sends with it, and
// writes version, address, size, unpacked size and sha256 into headless-shell.json beside this file. Pure data and
// pure checks: nothing here downloads, starts or writes anything.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const PIN_FILE = fileURLToPath(new URL('./headless-shell.json', import.meta.url));

/** Where the shell comes from. ONLY this data names an address: no environment variable or request field changes it. */
export const SHELL = Object.freeze({
  list: 'https://googlechromelabs.github.io/chrome-for-testing/last-known-good-versions-with-downloads.json',
  listHost: 'googlechromelabs.github.io',
  host: 'storage.googleapis.com',
  prefix: '/chrome-for-testing-public/', // every address and every redirect stays under this folder of the host
  ceiling: 400_000_000, // the most one zip may be (linux64 of 159.0.8154.59: 131,910,365 bytes)
  unpackCeiling: 1_500_000_000, // the most one zip may unpack to
});

/** Chrome for Testing's names of the six platforms it builds the shell for. */
export const SHELL_PLATFORMS = Object.freeze(['linux64', 'linux-arm64', 'mac-arm64', 'mac-x64', 'win32', 'win64']);

const VERSION_RE = /^\d{1,4}\.\d{1,4}\.\d{1,6}\.\d{1,6}$/;
export const isShellVersion = (v) => typeof v === 'string' && VERSION_RE.test(v);

/** The program's name in the zip of `p`. */
export const shellName = (p) => `chrome-headless-shell${String(p).startsWith('win') ? '.exe' : ''}`;
/** The one top folder of the zip of `p`. */
export const shellTop = (p) => `chrome-headless-shell-${p}`;
/** The program inside the zip of `p`, as the pin and the mark file name it (with /). */
export const shellBin = (p) => `${shellTop(p)}/${shellName(p)}`;
/** Google's own address of the zip of `version` for `p`. */
export const shellUrl = (version, p) => `https://${SHELL.host}${SHELL.prefix}${version}/${p}/chrome-headless-shell-${p}.zip`;

/** Chrome for Testing's platform for this computer, or null where it builds no shell (Linux on 32-bit ARM, Windows on ARM). */
export function shellPlatform(platform, arch) {
  if (platform === 'linux') return { x64: 'linux64', arm64: 'linux-arm64' }[arch] || null;
  if (platform === 'darwin') return { arm64: 'mac-arm64', x64: 'mac-x64' }[arch] || null;
  if (platform === 'win32') return { x64: 'win64', ia32: 'win32' }[arch] || null;
  return null;
}

/** The folder of the kit's shells in Hoprig's own state folder, and the place of one version in it. */
export const browsersDir = (state) => path.join(state, 'browsers');
export const shellPlace = (state, version) => path.join(browsersDir(state), `chrome-headless-shell-${version}`);

const int = (n, lo, hi) => Number.isSafeInteger(n) && n >= lo && n <= hi;

/**
 * What is wrong with a pin: [] when nothing is. The six platforms and no other, each with Google's own address for
 * the version (https, Google's storage host, its folder), 64 hex digits of sha256, a size under the ceiling, an
 * unpacked size and the program's place in the zip.
 */
export function checkPin(pin) {
  if (!pin || typeof pin !== 'object' || Array.isArray(pin)) return ['the pin is not an object'];
  const errors = [];
  if (!isShellVersion(pin.version)) errors.push('its version is not four numbers');
  const ps = pin.platforms && typeof pin.platforms === 'object' && !Array.isArray(pin.platforms) ? Object.keys(pin.platforms) : [];
  if (ps.length !== SHELL_PLATFORMS.length || !SHELL_PLATFORMS.every((p) => ps.includes(p))) errors.push(`its platforms must be exactly ${SHELL_PLATFORMS.join(', ')}`);
  for (const p of SHELL_PLATFORMS) {
    const e = pin.platforms && pin.platforms[p];
    if (!e || typeof e !== 'object') continue;
    let u = null;
    try {
      u = new URL(e.url);
    } catch {
      /* said below */
    }
    if (!u || u.protocol !== 'https:' || u.hostname !== SHELL.host || u.port || u.username || u.password || !u.pathname.startsWith(SHELL.prefix) || e.url !== shellUrl(pin.version, p)) errors.push(`${p}: its address is not Google's own for this version (${SHELL.host}${SHELL.prefix})`);
    if (typeof e.sha256 !== 'string' || !/^[0-9a-f]{64}$/.test(e.sha256)) errors.push(`${p}: its sha256 is not 64 hex digits`);
    if (!int(e.size, 1, SHELL.ceiling)) errors.push(`${p}: its size is not a number of bytes up to ${SHELL.ceiling}`);
    if (!int(e.unpacked, 1, SHELL.unpackCeiling)) errors.push(`${p}: its unpacked size is not a number of bytes up to ${SHELL.unpackCeiling}`);
    if (e.bin !== shellBin(p)) errors.push(`${p}: the program in it must be ${shellBin(p)}`);
  }
  return errors;
}

/** The most days a release may ship a pin while Chrome for Testing's Stable is another version: Chrome's stable
 * updates, most of them security fixes, come about once a week, so two of them at most. */
export const PIN_MAX_DAYS = 14;
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Why a release must not ship `pin` (the release check, tools/release-notes.mjs), or null when it may: Google's Stable
 * is `stable` and the pin is of another version and was made (`pinned`, the day tools/headless-shell-pin.mjs wrote it)
 * more than `maxDays` days before `today`, or carries no such day. A pin of the current Stable may be any age. Pure.
 */
export function pinAgeError(pin, stable, today, maxDays = PIN_MAX_DAYS) {
  const fix = 'run node tools/headless-shell-pin.mjs (RELEASING.md step 2)';
  if (!isShellVersion(stable)) return `Chrome for Testing's list names no Stable version, so the age of the headless shell's pin is not known`;
  if (pin.version === stable) return null;
  const made = DAY_RE.test(String(pin.pinned || '')) ? Date.parse(`${pin.pinned}T00:00:00Z`) : NaN;
  if (!Number.isFinite(made)) return `the headless shell's pin (${pin.version}) has no date and Chrome for Testing's Stable is ${stable}: ${fix}`;
  const days = Math.floor((today.getTime() - made) / 86_400_000);
  if (days <= maxDays) return null;
  return `the headless shell's pin (${pin.version}) is ${days} days old and Chrome for Testing's Stable is ${stable}; a release ships a pin at most ${maxDays} days old while Stable is newer: ${fix}`;
}

let cached;
/** The pin this Hoprig ships, checked; null when it cannot be read or is not right (the kit then installs nothing). */
export function loadPin(file = PIN_FILE) {
  if (file === PIN_FILE && cached !== undefined) return cached;
  let pin = null;
  try {
    const p = JSON.parse(fs.readFileSync(file, 'utf8'));
    pin = checkPin(p).length ? null : p;
  } catch {
    pin = null;
  }
  if (file === PIN_FILE) cached = pin;
  return pin;
}
