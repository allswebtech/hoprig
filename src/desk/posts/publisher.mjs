// The publisher interface: how a post reaches one account. A channel that can publish says so with
// `capabilities.publish: true` and names its publisher in its channel file, relative to src/desk/channels/:
//
//   publisher: '../meta/publish.mjs'
//
// The publisher module's default export:
//
//   limits            an object, or (account) → object (no network; account = { id, kind, label, setting(key) }):
//                     { network, textMax, mediaMax, types: [mime], maxBytes, textRequired, mediaRequired,
//                       length(text) → how the network counts it, captionMax: the most text beside a file }
//                     (all optional but network and textMax)
//   schedules         true when the other side keeps the time, so the post goes out while this computer is off
//   publish(job)      → { state: 'posted', ref, url? }, or the short form { externalId, url? } (posted)
//                     → { state: 'scheduled', ref, url? }       only with `schedules` and a `job.at`
//                     → { state: 'wait', afterMs, resume }      not done yet (a file still processed): called again
//   check(job)        for a scheduled one, after its time: → { state: 'posted'|'scheduled'|'failed', url?, error? }
//   cancel(job)       for a scheduled one: → true when the other side stopped it
//
//   job = { number, kind, text, media: [{ path, type, name, size, sha256 }], at: ms | null, key, resume, ref,
//           setting(key), setSetting(key, value), now() }
//
// `key` is the same for every call of one approved target: send it as the network's idempotency key. A publisher
// reads its own secrets from accountDir(job.number); they are never in the store, a log or an error's words.
// It sets no timer. On a failure it throws PublishError, or the transports' SendError (transport.mjs: its `retry` is
// kept; `network` means it may have gone out, unless it has `sent: 'no'`). Anything else thrown counts as `sent: 'maybe'`.
// Only node: imports, so Desk's process loads it under its permissions.
import { channelOf } from '../channels/registry.mjs';
import { SendError } from '../transport.mjs';

/**
 * `retry`: trying again may work. `sent`: 'no' when nothing can have gone out, 'maybe' when it might have (a timeout
 * after the request left): a 'maybe' is never sent again by itself. The message is shown to the owner.
 */
export class PublishError extends Error {
  constructor(message, { retry = false, sent = 'no' } = {}) {
    super(message);
    this.name = 'PublishError';
    this.retry = retry;
    this.sent = sent;
  }
}

const CHANNELS = new URL('../channels/', import.meta.url);

/** The publisher of a channel kind, or null (the kind cannot publish, or names no publisher). */
export async function publisherOf(kind) {
  const c = channelOf(kind);
  if (!c?.capabilities.publish || typeof c.publisher !== 'string') return null;
  return (await import(new URL(c.publisher, CHANNELS).href)).default;
}

/** A thrown value as a PublishError (the header's rules). */
export function asPublishError(e) {
  if (e instanceof PublishError) return e;
  if (e instanceof SendError) return new PublishError(e.message, { retry: e.retry, sent: e.code === 'network' && e.sent !== 'no' ? 'maybe' : 'no' });
  return new PublishError('The network did not answer as expected.', { sent: 'maybe' });
}

/** What publish() answered, in the long form; null when it is neither form. */
export function answerOf(a) {
  if (a && typeof a.externalId === 'string' && a.externalId && a.state === undefined) return { state: 'posted', ref: a.externalId, url: a.url ?? null };
  return a && ['posted', 'scheduled', 'wait'].includes(a.state) ? a : null;
}

/** A publisher's limits for one account, whichever form it gives them in. */
export const limitsOf = (publisher, account) => (typeof publisher.limits === 'function' ? publisher.limits(account) : publisher.limits);
