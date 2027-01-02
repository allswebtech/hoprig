// The queue: one timer, set to the next thing due (a post to send, or the vendor's copy to look at), none while there is
// nothing. A post that is more than LATE_MS past its time (this computer was off or asleep) is not sent: it is "missed"
// and waits for him. A send that may have gone out is never repeated by itself. Before each send the approval is
// checked again against the stored text, the time, the account and the media's bytes on disk.
// Only node: imports and Desk's own modules.
import fs from 'node:fs';
import { SYSTEM } from '../store.mjs';
import { contentHash, isHeld, json, load, mediaOf, mediaPath, publisherFor, settingsOf, sha256, textOf, told } from './posts.mjs';
import { answerOf, asPublishError } from './publisher.mjs';

export const LATE_MS = 15 * 60_000;
export const RETRY_MS = [60_000, 5 * 60_000, 15 * 60_000];
/** A vendor's post is looked at this long after its time, then this often, and given up after a day. */
export const CHECK_MS = 2 * 60_000;
export const RECHECK_MS = 5 * 60_000;
const CHECK_GIVE_UP_MS = 24 * 3600_000;
/** A file the network keeps processing longer than this fails. */
const WAIT_GIVE_UP_MS = 3600_000;
const JOB = 'posts:due';
const MAYBE = 'It may have gone out. Look at the account before you post it again.';
const LOOK = 'Hoprig could not learn whether it went out. Look at the account before you post it again.';

const WAITING = `SELECT post_target.post_id, post_target.number_id, post_target.external_id, post_target.url, post_target.tries, post_target.data, post.due_at, number.kind, number.removed_at
  FROM post_target JOIN post ON post.id = post_target.post_id JOIN number ON number.id = post_target.number_id
  WHERE post_target.state = 'waiting' AND post.state = 'approved' AND post_target.number_id IN (SELECT id FROM seen)`;

export function makeQueue(desk) {
  const view = desk.store.view(SYSTEM);
  let running = null;
  let again = false;

  const write = (row, state, { data = null, ref = row.external_id, url = row.url, error = null, tries = row.tries } = {}) => {
    view.run('UPDATE post_target SET state = ?, data = ?, external_id = ?, url = ?, error = ?, tries = ? WHERE post_id = ? AND number_id = ? AND number_id IN (SELECT id FROM seen)',
      state, data && JSON.stringify(data), ref ?? null, url ?? null, error && String(error).slice(0, 400), tries, row.post_id, row.number_id);
    if (state === 'posted') view.run("UPDATE post SET state = 'done' WHERE id = ? AND NOT EXISTS (SELECT 1 FROM post_target WHERE post_id = post.id AND state <> 'posted' AND number_id IN (SELECT id FROM seen))", row.post_id);
    if (state === 'posted' || state === 'failed' || state === 'missed') desk.store.audit({ kind: 'post', actor: 'system', number: row.number_id, at: desk.now(), detail: { post: row.post_id, state } });
    told(desk, row.post_id);
  };

  /** When a waiting row is next to be looked at. */
  const readyAt = (row, publisher) => {
    // Being taken back at the vendor (posts.mjs): looked at again shortly.
    if (isHeld(desk, row.post_id)) return desk.now() + 5000;
    const d = json(row.data);
    if (d.scheduled) return d.check;
    // A vendor that keeps the time takes it at once; ours waits for the time.
    return d.next ?? (publisher?.schedules ? 0 : row.due_at);
  };

  const jobOf = (row, d, post, target, media) => ({
    number: row.number_id, kind: row.kind, text: textOf(post, target),
    media: media.map((m) => ({ path: mediaPath(m.id), type: m.type, name: m.name || m.id, size: m.size, sha256: m.sha256 })),
    at: post.due_at > desk.now() + 60_000 ? post.due_at : null,
    key: d.key, resume: d.resume ?? null, ref: row.external_id,
    setting: settingsOf(desk, row.number_id),
    setSetting: (k, v) => view.run('INSERT INTO account_state (number_id, key, value) SELECT ?, ?, ? WHERE ? IN (SELECT id FROM seen) ON CONFLICT (number_id, key) DO UPDATE SET value = excluded.value', row.number_id, k, String(v), row.number_id),
    now: desk.now,
  });

  const checkThere = async (row, publisher) => {
    const d = json(row.data);
    const kept = d.media ? { media: d.media } : null;
    let got = null;
    try {
      got = await publisher.check({ number: row.number_id, kind: row.kind, ref: row.external_id, key: d.key, setting: settingsOf(desk, row.number_id), now: desk.now });
    } catch {
      got = null;
    }
    if (got?.state === 'posted') return write(row, 'posted', { data: kept, url: got.url ?? row.url });
    if (got?.state === 'failed') return write(row, 'failed', { data: kept, error: got.error });
    if (desk.now() - row.due_at > CHECK_GIVE_UP_MS) return write(row, 'failed', { data: kept, error: LOOK });
    d.check = desk.now() + RECHECK_MS;
    write(row, 'waiting', { data: d, url: got?.url ?? row.url });
  };

  const sendOne = async (row, publisher) => {
    const d = json(row.data);
    const kept = d.media ? { media: d.media } : null;
    if (row.removed_at || !publisher) return write(row, 'failed', { data: kept, error: d.scheduled ? 'This account was removed from Inbox. The service may still hold the post: look there.' : 'This account was removed from Inbox.' });
    if (d.scheduled) return checkThere(row, publisher);
    const now = desk.now();
    if (now - Math.max(row.due_at, d.next ?? 0) > LATE_MS) return write(row, 'missed', { data: kept });
    const { post, targets, media } = load(view, row.post_id);
    const target = targets.find((t) => t.number_id === row.number_id);
    const own = mediaOf(target, media);
    const intact = post.text_hash === contentHash(post, targets, media) && own.every((m) => {
      try {
        return sha256(fs.readFileSync(mediaPath(m.id))) === m.sha256;
      } catch {
        return false;
      }
    });
    if (!intact) return write(row, 'failed', { data: kept, error: 'It changed after you approved it. Look at it and approve it again.' });
    d.key ??= `hoprig:${row.post_id}:${row.number_id}:${post.approved_at}`;
    write(row, 'sending', { data: d });
    try {
      const got = answerOf(await publisher.publish(jobOf(row, d, post, target, own)));
      if (got?.state === 'posted') return write(row, 'posted', { data: kept, ref: got.ref, url: got.url });
      if (got?.state === 'scheduled' && publisher.schedules) {
        return write(row, 'waiting', { data: { ...kept, key: d.key, scheduled: true, check: Math.max(post.due_at, desk.now()) + CHECK_MS }, ref: got.ref, url: got.url });
      }
      const since = d.since ?? now;
      if (got?.state === 'wait' && desk.now() - since < WAIT_GIVE_UP_MS) {
        return write(row, 'waiting', { data: { ...kept, key: d.key, resume: got.resume, since, next: desk.now() + Math.max(5000, Number(got.afterMs) || 0) } });
      }
      write(row, 'failed', { data: kept, error: got?.state === 'wait' ? 'The network did not finish reading the file.' : MAYBE });
    } catch (e) {
      const err = asPublishError(e);
      if (err.sent === 'no' && err.retry && row.tries < RETRY_MS.length) {
        return write(row, 'waiting', { data: { ...d, next: desk.now() + RETRY_MS[row.tries] }, error: err.message, tries: row.tries + 1 });
      }
      write(row, 'failed', { data: kept, error: err.sent === 'no' ? err.message : `${err.message} ${MAYBE}` });
    }
  };

  /** Set the one timer to the next row that is due; none when nothing waits. */
  const arm = async () => {
    let next = Infinity;
    for (const row of view.all(WAITING)) next = Math.min(next, readyAt(row, await publisherFor(desk, row.kind)) ?? 0);
    if (next === Infinity) desk.scheduler.remove(JOB);
    else desk.scheduler.once(JOB, Math.max(next, desk.now()), () => run());
  };

  const pass = async () => {
    for (const row of view.all(WAITING)) {
      const publisher = await publisherFor(desk, row.kind);
      if ((readyAt(row, publisher) ?? 0) > desk.now()) continue;
      // Read again: an edit or a delete may have come while an earlier one was sent.
      const fresh = view.get(`${WAITING} AND post_target.post_id = ? AND post_target.number_id = ?`, row.post_id, row.number_id);
      if (fresh) await sendOne(fresh, publisher);
    }
  };

  /** Send what is due, then set the timer. One pass at a time. */
  function run() {
    if (running) {
      again = true;
      return running;
    }
    running = (async () => {
      do {
        again = false;
        await pass();
      } while (again);
      await arm();
    })().catch(() => desk.log('desk: the post queue failed')).finally(() => {
      running = null;
    });
    return running;
  }

  return {
    run,
    /** After a start: a send that was under way when Desk stopped may have gone out. */
    recover() {
      for (const row of view.all("SELECT post_id, number_id, external_id, url, tries, data FROM post_target WHERE state = 'sending' AND number_id IN (SELECT id FROM seen)")) {
        const d = json(row.data);
        write(row, 'failed', { data: d.media ? { media: d.media } : null, error: MAYBE });
      }
    },
  };
}
