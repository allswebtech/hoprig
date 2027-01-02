// The numbered list of a chat's events (src/chat/events.mjs), as the page reads it: numbered from 0, the newest
// EVENTS_MAX kept, and an `epoch` that changes whenever the numbering starts over (the transcript was read again,
// or the dashboard started again), so a page that saw another numbering starts over instead of mixing two.
import crypto from 'node:crypto';
import { EventEmitter } from 'node:events';
import v8 from 'node:v8';
import vm from 'node:vm';
import { deflateRawSync, inflateRawSync } from 'node:zlib';

export const EVENTS_MAX = 5000; // kept in memory; the page asks for the last few hundred at a time
export const WINDOW_MAX = 400; // the most events one answer to the page carries without starting over

let gc = null;
/** Give the memory of lists just packed back now: an idle process would not collect it for a long time. */
export function collectGarbage() {
  if (!gc) {
    v8.setFlagsFromString('--expose-gc');
    gc = vm.runInNewContext('gc');
  }
  gc();
}

export class Timeline extends EventEmitter {
  // The list, or while nobody reads it (cool) the same list packed: a tenth of the memory, and back as it was, with its
  // numbers, at the next read of `events`.
  #list = [];
  #cold = null; // { packed, count, words }

  constructor() {
    super();
    this.usedAt = 0; // when `events` was last read
    this.base = 0; // the number of the first event in `events`
    // Random at the start, so a restart of the dashboard never reuses the numbering a page saw before.
    this.epoch = crypto.randomInt(1, 2 ** 40);
    // Goes up with every change, so a page that waits for news (a long poll) knows when to ask again.
    this.version = 0;
    const bump = () => this.version++;
    this.on('change', bump);
    this.on('status', bump);
    this.on('state', bump);
  }

  /** Is anyone told of changes beside the list itself (a page's stream)? */
  followed() {
    return this.listenerCount('change') > 1; // one is its own (the constructor's)
  }

  get events() {
    this.usedAt = Date.now();
    if (this.#cold) {
      this.#list = JSON.parse(inflateRawSync(this.#cold.packed));
      this.#cold = null;
    }
    return this.#list;
  }

  set events(list) {
    this.#cold = null;
    this.#list = list;
  }

  /** Pack the list. The words of the conversation stay as they are, for the search. → true when it was packed now. */
  cool() {
    if (this.#cold || !this.#list.length) return false;
    const words = this.#list.filter((e) => !e.agent && (e.kind === 'user' || e.kind === 'text')).map(({ kind, text, messageId, at }) => ({ kind, text, messageId, at }));
    this.#cold = { packed: deflateRawSync(JSON.stringify(this.#list), { level: 1 }), count: this.#list.length, words };
    this.#list = null;
    return true;
  }

  /** What the search reads (search.mjs), without unpacking. */
  searchable() {
    return this.#cold ? this.#cold.words : this.#list;
  }

  /**
   * Start over with `events` (a new epoch). base: the number of the first; a conversation read from its last part
   * starts at EVENTS_MAX, so its earlier part can be put before it (prepend) with numbers that stay above 0.
   */
  reset(events, base = 0) {
    const kept = events.slice(-EVENTS_MAX);
    this.base = base;
    this.events = kept.map(({ full, ...e }, i) => ({ ...e, i: base + i }));
    this.epoch++;
  }

  push(ev) {
    const e = { agent: null, ...ev, i: this.base + this.events.length, at: ev.at || Date.now() };
    this.events.push(e);
    if (this.events.length > EVENTS_MAX) {
      const drop = this.events.length - EVENTS_MAX + 500;
      this.events.splice(0, drop);
      this.base += drop;
    }
    this.emit('change');
    return e;
  }

  /** Earlier events before the kept ones (the conversation's earlier part, read when the page asked): as many as fit. */
  prepend(events) {
    const room = Math.min(this.base, Math.max(0, EVENTS_MAX - this.events.length));
    const kept = room ? events.slice(-room) : [];
    this.base -= kept.length;
    this.events = [...kept.map(({ full, ...e }, i) => ({ ...e, i: this.base + i })), ...this.events];
  }

  get next() {
    return this.base + (this.#cold ? this.#cold.count : this.#list.length);
  }

  /** Events numbered from `from` on, at most `max` of the newest when `from` is older than what is kept. */
  since(from, max = 400) {
    const at = Math.max(0, from - this.base);
    const out = this.events.slice(at);
    return out.length > max ? out.slice(-max) : out;
  }

  /**
   * What a page that has events up to `from` (in numbering `epoch`) gets next: { reset, events }. It starts over
   * (the newest 300) when the numbering changed, when `from` is not in the kept events (before them, or after the
   * newest: a numbering of an earlier process), or when more is new than one answer carries.
   */
  window(from, epoch) {
    const reset = epoch !== this.epoch || from < this.base || from > this.next || this.next - from > WINDOW_MAX;
    return { reset, events: reset ? this.since(0, 300) : this.since(from, WINDOW_MAX) };
  }

  /** Up to `n` events before number `before`. */
  before(before, n = 300) {
    const end = Math.max(0, before - this.base);
    return this.events.slice(Math.max(0, end - n), end);
  }
}
