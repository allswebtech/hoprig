// A message sent twice after a lost connection is taken once. The phone app puts a `clientId` on each message it sends
// (POST /api/chats/<id>/send); when the answer is lost it sends the same message with the same clientId again. Inside
// `ms` (10 minutes) the second one gets the first one's answer and adds nothing. Two at the same moment run once. A send
// that failed is forgotten at once (it added nothing, so the resend must go through). Kept in memory, a short list.
export const CLIENT_ID_RE = /^[A-Za-z0-9_-]{8,64}$/;

export class SendOnce {
  #items = new Map(); // `${chat}\n${key}` → { at, answer: Promise }
  constructor({ ms = 600_000, max = 200, now = Date.now } = {}) {
    this.ms = ms;
    this.max = max;
    this.now = now;
  }

  size() {
    return this.#items.size;
  }

  #prune() {
    const t = this.now();
    for (const [k, v] of this.#items) if (t - v.at >= this.ms) this.#items.delete(k);
    // The oldest go first (a Map keeps the order they came in).
    while (this.#items.size > this.max) this.#items.delete(this.#items.keys().next().value);
  }

  /** `run()` once per (chat, key) inside the window; no key: it just runs. */
  run(chat, key, run) {
    if (!key) return run();
    this.#prune();
    const k = `${chat}\n${key}`;
    const hit = this.#items.get(k);
    if (hit) return hit.answer;
    const answer = Promise.resolve().then(run);
    this.#items.set(k, { at: this.now(), answer });
    this.#prune();
    answer.catch(() => {
      if (this.#items.get(k)?.answer === answer) this.#items.delete(k);
    });
    return answer;
  }
}
