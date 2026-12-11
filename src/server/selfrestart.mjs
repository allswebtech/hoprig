// A restart the dashboard asks for itself (an update on its own Updates page, which a person with no terminal must be
// able to finish): the dashboard cannot run `service restart` in its own process, because that would end the very
// process doing the restart before the new one starts (takeover.mjs refuses it from inside the dashboard's own
// terminal for the same reason). So the restart is handed to a DETACHED helper that outlives the dashboard: it waits
// until this dashboard has exited, then runs `<app> service restart`. By then the helper is no longer inside the
// dashboard's process tree and the dashboard's record is gone (removed on a clean exit, or its pid dead after an
// unconditional stop on Windows), so that restart is not refused and ends nothing of this dashboard — the service
// manager starts it fresh. Nothing here reaches a real program in a test: spawn and the service run are injected.
//
// After a staged update of Hoprig (src/setup/selfupdate.mjs stageUpdate, the keeper's record says `staged`), the helper
// also makes the switch while nothing of the dashboard runs: service stop, the running folder renamed aside, the staged
// one renamed in (src/keeper/keep.mjs switchStaged), service start, then the start check, which puts the old folder back
// when the new version does not answer as itself within a minute. The helper loads everything it needs before the
// switch: it runs from the old folder, and a module loaded after the switch would come from the new one.
import { spawn } from 'node:child_process';
import path from 'node:path';
import { binFile, stateDir } from '../paths.mjs';
import { createActivityLog } from '../automation/store.mjs';
import { service } from './service/index.mjs';
import { DAY, clearStopped, dropStaged, readUpdate, startCheck, switchStaged } from '../keeper/keep.mjs';

/** Spawn the detached helper (`<app> __service-restart <pid>`); returns its pid. It outlives this process (unref). */
export function spawnServiceRestart({ node = process.execPath, bin = binFile(), pid = process.pid, spawnImpl = spawn, env = process.env } = {}) {
  const child = spawnImpl(node, [bin, '__service-restart', String(pid)], { detached: true, stdio: 'ignore', windowsHide: true, env });
  if (child && typeof child.unref === 'function') child.unref();
  return child ? child.pid : null;
}

const defaultAlive = (p) => {
  try {
    process.kill(p, 0);
    return true;
  } catch (e) {
    return e.code === 'EPERM'; // it exists, owned by another user (not our case, but not "gone")
  }
};
const defaultSleep = (ms) => new Promise((r) => setTimeout(r, ms));
/** Work → Activity on the dashboard (the automation log). */
const activityLog = () => createActivityLog(path.join(stateDir(), 'automation.log'));

/**
 * The helper's work: wait until `pid` (the dashboard that asked for the restart) is gone, up to `tries` × the sleep,
 * then `service('restart')`. Returns that command's exit code. `alive`, `sleep` and `runService` are injected in tests.
 */
export async function restartAfterExit(pid, { alive = defaultAlive, sleep = defaultSleep, runService = service, tries = 300, log = activityLog(), check = startCheck, state = stateDir(), switchNow = switchStaged, preload = preloadAll } = {}) {
  const p = Number(pid);
  if (Number.isInteger(p) && p > 0) {
    for (let i = 0; i < tries && alive(p); i++) await sleep(100);
  }
  const u = readUpdate(state);
  if (u && u.staged && !u.switched && !u.rolledBack) {
    // Only a switch staged for this restart, within a day: by the dashboard that asked for it (`pid`), or by this
    // process (the command's own switch). One left by a dashboard that ended before its restart (a crash) goes, so a
    // later restart, such as the Restart button, never switches to it.
    const forThis = Date.now() - u.at < DAY && (!Number.isInteger(u.pid) || u.pid === p || u.pid === process.pid);
    if (forThis) return switchAndStart({ runService, log, check, state, switchNow, preload, u });
    dropStaged({ state });
  }
  // This helper's output goes nowhere (it was started with its stdio ignored), so what the restart said is kept and its
  // outcome written to the activity log, where the next dashboard shows it (Work → Activity).
  const { log: out, error } = console;
  const said = [];
  console.log = console.error = (...m) => said.push(m.join(' '));
  let code;
  try {
    code = await runService('restart');
  } catch (e) {
    said.push(e?.message || String(e));
    code = 1;
  } finally {
    Object.assign(console, { log: out, error });
  }
  // After an update the new dashboard must answer within a minute, or the kept version is put back (keeper/keep.mjs).
  let checked = { did: 'none' };
  if (code === 0) {
    try {
      checked = await check({ restart: () => runService('restart') });
    } catch {
      /* the check never turns a restart into a failure */
    }
  }
  const words = said.join('\n').trim();
  if (words) (code === 0 ? out : error)(words);
  log.add({
    automation: 'updates',
    did: code === 0 ? 'started the dashboard again after the update' : 'could not start the dashboard again after the update',
    outcome: code === 0 ? 'ok' : `failed (exit ${code}): ${words.split('\n').slice(0, 3).join(' ') || 'no words'}`,
  });
  if (checked.did === 'rolledback') log.add({ automation: 'updates', did: 'went back to the version before the update', outcome: checked.text });
  return code;
}

/** What the helper may still load after the switch, loaded before it (the push of the start check). */
async function preloadAll() {
  await Promise.all([import('../config.mjs'), import('./notify.mjs')]);
}

/** Say what the service manager said, quietly: the helper's output goes nowhere. → { code, words }. */
async function quietService(runService, sub) {
  const { log: out, error } = console;
  const said = [];
  console.log = console.error = (...m) => said.push(m.join(' '));
  let code;
  try {
    code = await runService(sub);
  } catch (e) {
    said.push(e?.message || String(e));
    code = 1;
  } finally {
    Object.assign(console, { log: out, error });
  }
  return { code, words: said.join(' ').trim() };
}

/** The staged switch (see the head of this file). → the exit code of the start. */
async function switchAndStart({ runService, log, check, state, switchNow, preload, u }) {
  const add = (did, outcome) => log.add({ automation: 'updates', did, outcome });
  try {
    await preload();
  } catch {
    /* a push that cannot load is only a push less */
  }
  const stop = await quietService(runService, 'stop');
  // A service that did not stop may still run from the folder: nothing is renamed under it. The old one starts again.
  if (stop.code !== 0) {
    add(`could not switch to Hoprig ${u.to}`, `failed: the dashboard's service did not stop (exit ${stop.code}${stop.words ? `: ${stop.words.slice(0, 200)}` : ''}); ${u.from} goes on`);
    dropStaged({ state, why: 'the service did not stop' });
    const again = await quietService(runService, 'start');
    if (again.code !== 0) {
      clearStopped(state);
      add('could not start the dashboard again after the update', `failed (exit ${again.code}): ${again.words.slice(0, 200) || 'no words'}`);
    }
    return again.code;
  }
  const sw = switchNow({ state });
  if (!sw.ok) {
    add(`could not switch to Hoprig ${u.to}`, `failed: ${sw.error}; ${u.from} goes on`);
    dropStaged({ state, why: sw.error }); // not tried again by a later restart
  }
  const start = await quietService(runService, 'start');
  if (start.code !== 0) {
    // The stop left the owner's stop mark: without it the keeper may start the dashboard again by itself.
    clearStopped(state);
    add('could not start the dashboard again after the update', `failed (exit ${start.code}): ${start.words.slice(0, 200) || stop.words.slice(0, 200) || 'no words'}`);
  }
  let checked = { did: 'none' };
  if (sw.ok) {
    try {
      checked = await check({ state, restart: () => runService('restart') });
    } catch {
      /* the check never turns a restart into a failure */
    }
  }
  if (start.code === 0) add(sw.ok ? `switched to Hoprig ${u.to} and started the dashboard again` : 'started the dashboard again after the update', checked.did === 'rolledback' ? 'failed: the new version did not start' : 'ok');
  if (checked.did === 'rolledback') add('went back to the version before the update', checked.text);
  return start.code;
}
