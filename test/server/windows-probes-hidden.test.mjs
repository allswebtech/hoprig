// The dashboard's PowerShell probes on Windows (the system snapshot of Home and of the Task manager, and each part of
// the Task manager: processes, disks, ports, network, services) start powershell.exe with windowsHide: true, so the
// dashboard that runs hidden as a Scheduled Task never shows a console window for them. The real start is recorded
// (node:child_process replaced for this file, no program is run), so the options are the ones the product passes,
// through its own run of src/server/platform/common.mjs. The same on every system: nothing here runs PowerShell.
import assert from 'node:assert/strict';
import childProcess from 'node:child_process';
import { syncBuiltinESMExports } from 'node:module';
import test from 'node:test';
import { run } from '../../src/server/platform/common.mjs';
import { POWERSHELL, SNAPSHOT_SCRIPT, psArgs, snapshot } from '../../src/server/platform/win32.mjs';
import * as sys from '../../src/server/platform/win32-system.mjs';

const started = [];
const orig = { execFile: childProcess.execFile, execFileSync: childProcess.execFileSync };

test.before(() => {
  childProcess.execFile = (file, args, opts, cb) => {
    started.push({ file, args, opts });
    setImmediate(() => cb(null, '[]', ''));
    return { pid: 1 };
  };
  childProcess.execFileSync = (file, args, opts) => {
    started.push({ file, args, opts });
    return '';
  };
  syncBuiltinESMExports();
});

test.after(() => {
  Object.assign(childProcess, orig);
  syncBuiltinESMExports();
});

const last = () => started[started.length - 1];
const plain = ({ env, ...o }) => o; // the environment is the process's own, not compared

test('each part of the Task manager starts PowerShell hidden, with its own script and its time limit', async () => {
  const io = { run };
  const parts = [
    ['processes', () => sys.processes(io), sys.PROCESSES_SCRIPT],
    ['disks', () => sys.disks(io), sys.DISKS_SCRIPT],
    ['ports', () => sys.ports(io), sys.PORTS_SCRIPT],
    ['network', () => sys.net(io), sys.NET_SCRIPT],
    ['services', () => sys.services.list(io), sys.SERVICES_SCRIPT],
  ];
  for (const [name, call, script] of parts) {
    const before = started.length;
    await call();
    assert.equal(started.length, before + 1, `${name}: one start`);
    const s = last();
    assert.equal(s.file, POWERSHELL, name);
    assert.deepEqual(s.args, psArgs(script), `${name}: the arguments are the script as -EncodedCommand, unchanged`);
    assert.deepEqual(plain(s.opts), { timeout: 30_000, maxBuffer: 8 << 20, windowsHide: true }, `${name}: hidden, 30 s, 8 MB`);
    assert.equal(s.opts.env, process.env, `${name}: the process environment`);
  }
});

test('the system snapshot starts PowerShell hidden, and so does its one question of who runs the dashboard', async () => {
  const before = started.length;
  const snap = await snapshot();
  assert.ok(snap && Array.isArray(snap.errors), 'a snapshot came back');
  const ps = started.slice(before).filter((s) => s.file === POWERSHELL);
  assert.ok(ps.length >= 1, 'PowerShell was started');
  const shot = ps.find((s) => s.args.join(' ') === psArgs(SNAPSHOT_SCRIPT).join(' '));
  assert.ok(shot, 'the snapshot script');
  assert.deepEqual(plain(shot.opts), { timeout: 30_000, maxBuffer: 8 << 20, windowsHide: true });
  for (const s of started.slice(before)) assert.equal(s.opts.windowsHide, true, `${s.file} ${s.args[0]}: hidden`);
});
