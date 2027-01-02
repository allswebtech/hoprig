// The one poll scheduler of Desk: every network that must be asked shares one timer, set to the next job that is due,
// and none at all while there is no job. A job that found something is asked again after `activeMs`; a quiet or failing
// one waits twice as long each time, up to `idleMs`. `once` runs a job at a time (the next due post) and forgets it.
// Only node: imports, so Desk's process loads it under its permissions.

export const ACTIVE_MS = 30_000;
export const IDLE_MS = 5 * 60_000;
const TIMER_MAX = 2 ** 31 - 1;

export function makeScheduler({ now = Date.now, log = () => {}, set = setTimeout, clear = clearTimeout } = {}) {
  const jobs = new Map();
  let timer = null;
  let stopped = false;

  const arm = () => {
    if (timer !== null) clear(timer);
    timer = null;
    if (stopped) return;
    let next = Infinity;
    for (const j of jobs.values()) if (!j.running && j.at < next) next = j.at;
    if (next === Infinity) return;
    timer = set(tick, Math.min(TIMER_MAX, Math.max(0, next - now())));
    timer?.unref?.();
  };

  const run = async (id, job) => {
    job.running = true;
    job.again = false;
    let found = false;
    try {
      found = !!(await job.run());
    } catch {
      log('desk: a scheduled job failed');
    }
    job.running = false;
    // Removed or replaced while it ran: nothing of it is set again.
    if (jobs.get(id) !== job) return;
    if (job.once) jobs.delete(id);
    else {
      job.wait = found ? job.activeMs : Math.min(job.idleMs, job.wait * 2);
      job.at = job.again ? now() : now() + job.wait;
    }
    arm();
  };

  function tick() {
    timer = null;
    const at = now();
    for (const [id, job] of jobs) if (!job.running && job.at <= at) void run(id, job);
    arm();
  }

  return Object.freeze({
    /** Ask `run` from now on (it answers truthy when it found something). The same id again replaces the job. */
    every(id, run_, { activeMs = ACTIVE_MS, idleMs = IDLE_MS } = {}) {
      jobs.set(id, { run: run_, activeMs, idleMs, wait: activeMs, at: now(), running: false, once: false });
      arm();
    },
    /** Run `run` once at `at` (ms). The same id again replaces it. */
    once(id, at, run_) {
      jobs.set(id, { run: run_, at, running: false, once: true });
      arm();
    },
    /** Ask now (a person waits); a job that is running runs once more after it. */
    kick(id) {
      const job = jobs.get(id);
      if (!job) return;
      if (job.running) job.again = true;
      else job.at = now();
      arm();
    },
    remove(id) {
      if (jobs.delete(id)) arm();
    },
    stop() {
      stopped = true;
      jobs.clear();
      arm();
    },
    size: () => jobs.size,
  });
}
