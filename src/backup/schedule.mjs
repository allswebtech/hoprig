// The daily backup, as one more automation (src/automation/index.mjs): no AI, no tokens. Its time is the computer's
// local time, read with the schedules' own slot rule (src/automation/schedules.mjs lastSlot), so a day the computer was
// off is made up once when it starts, never twice. A run that fails is said once in the activity log and as a
// notification; the next day tries again.
import { lastSlot } from '../automation/schedules.mjs';

/** { settings: backupSettings(), data: { last }, now } → { actions, data } (pure). */
export function decide({ settings, data, now }) {
  const d = { last: 0, ...(data || {}) };
  if (!settings || !settings.daily || !settings.target) return { actions: [], data: d };
  const slot = lastSlot({ kind: 'daily', time: settings.daily }, now);
  if (slot === null || slot <= d.last || slot <= (settings.since || 0)) return { actions: [], data: d };
  return { actions: [{ type: 'backup', slot }], data: { ...d, last: slot } };
}

/**
 * Starts the backup and returns at once (a backup of a large state takes minutes, and the queue and the retry must not
 * wait for it). `backupNow()` → the run's result; `record`, `notify`: the automation's own.
 */
export function apply(actions, { backupNow, record, notify }) {
  if (!actions.some((a) => a.type === 'backup')) return null;
  return backupNow().then(
    (r) => record({ automation: 'backup', did: `made the daily backup to ${r.where}${r.left && r.left.length ? ` (left out: ${r.left.join(', ')})` : ''}`, outcome: 'done' }),
    (e) => {
      if (e && e.code === 'busy') return;
      record({ automation: 'backup', did: 'tried the daily backup', outcome: `failed: ${String(e.message || e).slice(0, 200)}` });
      notify({ title: 'The daily backup failed', message: String(e.message || e).slice(0, 200) });
    },
  );
}
