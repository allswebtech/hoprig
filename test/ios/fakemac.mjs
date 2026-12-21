// A made-up Mac for the iPhone tests: the object src/ios/macexec.mjs gives (`run(argv, o)`), answering like xcrun simctl,
// idb, xcodebuild, security, flutter and git do, from a state the test sets. Nothing real runs; every call is recorded.
//
//   const m = fakeMac({ runtimes, devices, idb, screen, fail, slowShots })
//   m.mac        the object to hand to the product (remote, name, label, run)
//   m.calls      every argv with its cwd and time limit, in order (as one line each: m.lines())
//   m.state      { devices: [{ name, udid, state, runtime }], booted: Set, installed, launched, keychains, defaultKc,
//                  files: Map(path → text), stdin: [] }
//   fail: { '<first words>': { code, err, timedOut } }   a call that starts with those words fails so (timedOut: it ran
//         into its time limit, as spawnRun says it)
//   slowShots: n   the first n pictures run into their time limit (a first boot's first pictures on a slow Mac)
// A picture is Xcode 27's: `simctl io <udid> screenshot --type=png <file>` writes the file and nothing to standard output;
// `-` is a file of that name too (state.files). The product's one shell line around it answers with the picture.
import fs from 'node:fs';
import { DRAWN, png } from '../preview/fakeandroid.mjs';

export const UDID = '0A1B2C3D-4E5F-4A6B-8C7D-9E0F1A2B3C4D';
export const RUNTIMES = {
  runtimes: [
    { identifier: 'com.apple.CoreSimulator.SimRuntime.iOS-26-4', version: '26.4', platform: 'iOS', isAvailable: true, supportedDeviceTypes: [{ name: 'iPhone 17', identifier: 'com.apple.CoreSimulator.SimDeviceType.iPhone-17' }] },
    { identifier: 'com.apple.CoreSimulator.SimRuntime.iOS-27-2', version: '27.2', platform: 'iOS', isAvailable: true, supportedDeviceTypes: [
      { name: 'iPhone 18 Pro', identifier: 'com.apple.CoreSimulator.SimDeviceType.iPhone-18-Pro' },
      { name: 'iPhone 18', identifier: 'com.apple.CoreSimulator.SimDeviceType.iPhone-18' },
      { name: 'iPad Pro 13-inch', identifier: 'com.apple.CoreSimulator.SimDeviceType.iPad-Pro-13' },
    ] },
    { identifier: 'com.apple.CoreSimulator.SimRuntime.watchOS-12-0', version: '12.0', platform: 'watchOS', isAvailable: true },
  ],
};
/** A picture of a phone's screen: 1179 x 2556 pixels would be real; a small drawn one with the same shape is enough. */
export const SCREEN = png(118, 256, (x, y) => (y > 40 && y < 200 && x > 10 && x < 108 ? [20, 110, 230] : [248, 248, 248]));

const ok = (out = '') => ({ ok: true, code: 0, out: Buffer.isBuffer(out) ? out : Buffer.from(String(out)), err: '', timedOut: false });
const no = (code, err, timedOut = false) => ({ ok: false, code, out: Buffer.alloc(0), err, timedOut });

export function fakeMac({ runtimes = RUNTIMES, devices = [], idb = true, screen = SCREEN, fail = {}, remote = false, xcode = 'Xcode 27.2\nBuild version 27C52', onRun = null, slowShots = 0 } = {}) {
  const calls = [];
  const state = { devices: devices.map((d) => ({ ...d })), booted: new Set(devices.filter((d) => d.state === 'Booted').map((d) => d.udid)), installed: [], launched: [], keychains: [], searchList: ['login.keychain-db'], defaultKc: 'login.keychain-db', files: new Map(), stdin: [], screen, archives: [], exports: [], shots: 0 };
  const answer = (argv, o) => {
    const line = argv.join(' ');
    for (const [start, r] of Object.entries(fail)) if (line.startsWith(start)) return r.timedOut ? no(-1, '', true) : no(r.code ?? 1, r.err || 'failed');
    if (o && o.input) state.stdin.push(Buffer.isBuffer(o.input) ? o.input : Buffer.from(String(o.input)));
    const [a0, a1, a2, ...rest] = argv;
    if (a0 === 'xcodebuild' && a1 === '-version') return xcode ? ok(`${xcode}\n`) : no(1, 'xcode-select: error: tool \'xcodebuild\' requires Xcode');
    if (a0 === 'xcrun' && a1 === 'simctl') {
      if (a2 === 'list' && rest[0] === 'devices') {
        const byRt = {};
        for (const d of state.devices) (byRt[d.runtime] ||= []).push({ name: d.name, udid: d.udid, state: state.booted.has(d.udid) ? 'Booted' : 'Shutdown', isAvailable: true });
        return ok(JSON.stringify({ devices: byRt }));
      }
      if (a2 === 'list' && rest[0] === 'runtimes') return ok(JSON.stringify(runtimes));
      if (a2 === 'list' && rest[0] === 'devicetypes') return ok(JSON.stringify({ devicetypes: [] }));
      if (a2 === 'create') {
        state.devices.push({ name: rest[0], udid: UDID, state: 'Shutdown', runtime: rest[2], type: rest[1] });
        return ok(`${UDID}\n`);
      }
      if (a2 === 'boot') {
        if (state.booted.has(rest[0])) return no(149, 'An error was encountered processing the command (domain=com.apple.CoreSimulator.SimError, code=405):\nUnable to boot device in current state: Booted');
        state.booted.add(rest[0]);
        return ok();
      }
      if (a2 === 'bootstatus') return state.booted.has(rest[0]) ? ok('Device already booted, nothing to do.') : no(1, 'not booted');
      if (a2 === 'shutdown') {
        state.booted.delete(rest[0]);
        return ok();
      }
      if (a2 === 'io' && rest[1] === 'screenshot') {
        if (!state.booted.has(rest[0])) return no(1, 'device not booted');
        state.files.set(rest[rest.length - 1], state.screen); // `-` too: Xcode 27.1 writes a file named so
        return ok();
      }
      if (a2 === 'install') {
        state.installed.push(rest[1]);
        return ok();
      }
      if (a2 === 'launch') {
        state.launched.push(rest[1]);
        return ok(`${rest[1]}: 4242\n`);
      }
      if (a2 === 'delete') return ok();
    }
    if (a0 === 'idb') {
      if (!idb) return no(127, 'zsh: command not found: idb');
      if (a1 === '--help') return ok('usage: idb');
      if (a1 === 'describe') return ok(JSON.stringify({ udid: UDID, screen_dimensions: { width: 1206, height: 2622, density: 3, width_points: 402, height_points: 874 } }));
      if (a1 === 'ui') return ok();
    }
    if (a0 === 'security') {
      const [cmd, ...args] = argv.slice(1);
      const kc = args[args.length - 1];
      if (cmd === 'create-keychain') state.keychains.push(kc);
      if (cmd === 'delete-keychain') state.keychains = state.keychains.filter((k) => k !== kc);
      if (cmd === 'list-keychains' && args[0] === '-d' && args.includes('-s')) state.searchList = args.slice(args.indexOf('-s') + 1);
      if (cmd === 'list-keychains' && !args.includes('-s')) return ok(state.searchList.map((k) => `    "${k}"`).join('\n'));
      if (cmd === 'default-keychain' && args.includes('-s')) state.defaultKc = args[args.indexOf('-s') + 1];
      if (cmd === 'default-keychain' && !args.includes('-s')) return ok(`    "${state.defaultKc}"`);
      return ok();
    }
    if (a0 === 'xcodebuild' && argv.includes('archive')) {
      state.archives.push(argv);
      return ok('** ARCHIVE SUCCEEDED **');
    }
    if (a0 === 'xcodebuild' && argv.includes('-exportArchive')) {
      state.exports.push(argv);
      return ok('** EXPORT SUCCEEDED **');
    }
    if (a0 === 'xcodebuild') return ok('** BUILD SUCCEEDED **');
    if (a0 === 'flutter') return ok('✓ Built');
    if (a0 === 'git') return ok();
    if (a0 === 'sh' && a1 === '-c' && /simctl io "\$1" screenshot/.test(a2)) {
      // The picture through a file of the Mac: the line writes it, prints it and removes it.
      if (state.shots++ < slowShots) return no(-1, '', true);
      return state.booted.has(rest[1]) ? ok(state.screen) : no(1, 'device not booted');
    }
    if (a0 === 'sh' && a1 === '-c') {
      // The few lines of plain shell the product sends (a folder made, a file written from its input, a listing).
      if (/cat > /.test(a2)) state.files.set(/cat > '?([^' ]+)'?/.exec(a2)[1], Buffer.concat(state.stdin.slice(-1)).toString());
      if (/^ls /.test(a2) || / ls /.test(a2)) return ok(state.ls || '');
      return ok(state.sh || '');
    }
    if (a0 === 'mkdir' || a0 === 'rm' || a0 === 'true') return ok();
    if (a0 === 'cat') return ok(state.cat || '');
    if (a0 === 'plutil') return ok(state.bundleId || 'com.example.shop');
    return no(127, `not a program of this made-up Mac: ${a0}`);
  };
  const mac = {
    remote, name: remote ? 'macbook' : null, label: remote ? 'MacBook' : 'this Mac', target: remote ? 'me@mac.local' : null,
    async run(argv, o = {}) {
      calls.push({ argv, cwd: o.cwd || null, timeoutMs: o.timeoutMs ?? null });
      if (onRun) onRun(argv, o);
      // A streamed input (a git bundle from its file) is read whole, as the program would read it.
      if (o.input && typeof o.input.pipe === 'function') {
        const parts = [];
        for await (const c of o.input) parts.push(c);
        o = { ...o, input: Buffer.concat(parts) };
      }
      let r = answer(argv, o);
      if (o.toFile && r.ok) {
        fs.writeFileSync(o.toFile, r.out);
        r = { ...r, out: Buffer.alloc(0) };
      }
      if (o.onLine) for (const l of r.out.toString('utf8').split('\n').filter(Boolean)) if (!Buffer.isBuffer(state.screen) || r.out !== state.screen) o.onLine(l);
      return r;
    },
    reach: async () => true,
  };
  return { mac, calls, state, lines: () => calls.map((c) => c.argv.join(' ')) };
}

export { DRAWN };
