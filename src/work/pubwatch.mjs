// Work's watch of the runs published another way (pulse.mjs keepPublished): a run ready to publish whose work reached
// its remote main (a chat that published it, a release made by hand) is kept as published and leaves Waits for you.
// It looks only when the projects' look (src/workspace/instep.mjs, every 30 minutes by the upkeep and before a session
// starts) wrote its file again, that is after a fetch, and once after a start: never a network loop of its own. Between
// two such looks a tick reads one file's time.
import fs from 'node:fs';

export const WATCH_MS = 60_000;

/** o: { file () → the projects' look file, check () → a promise (the keep), log, everyMs }. → { tick, begin, close } */
export function publishWatch(o) {
  let last;
  let timer = null;
  let busy = null;
  const stamp = () => {
    try {
      return fs.statSync(o.file()).mtimeMs;
    } catch {
      return null;
    }
  };
  async function tickOnce() {
    const now = stamp();
    if (now === last) return false;
    last = now;
    try {
      await o.check();
    } catch (e) {
      o.log(`the look for runs published another way failed: ${e.message}`);
    }
    return true;
  }
  const tick = () => (busy ||= tickOnce().finally(() => (busy = null)));
  return {
    tick,
    begin() {
      if (timer) return;
      timer = setInterval(() => tick(), o.everyMs || WATCH_MS);
      timer.unref?.();
    },
    close() {
      if (timer) clearInterval(timer);
      timer = null;
      return busy || Promise.resolve();
    },
  };
}
