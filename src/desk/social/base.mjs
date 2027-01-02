// The part of a transport every polled network shares: the link's state, the one scheduled job, the events, and a send
// that a second call with the same key does not repeat. A network gives:
//   self()         who the keys belong to: { externalId, name }; throws on a refused sign-in or no answer
//   pull(emit)     bring what is new; emit({ chat, message }) for each, oldest first, and move the cursor only after it
//                  → true to be asked again soon
//   send(chat, message) → { externalId }
//   media(ref, { maxBytes })
//   abort()        stop a request that is waiting (optional)
// Only node: imports and Desk's own.
import { checkEvent, checkOut, checkSendChat, SendError } from '../transport.mjs';

export function polledTransport({ number, kind, poll, activeMs, idleMs, net, now = Date.now }) {
  let onEvent = null;
  let state = { state: 'off', since: now() };
  let waitUntil = 0;
  let me = null;
  const done = new Map();

  const set = (s, extra = {}) => {
    state = { state: s, since: now(), ...extra };
  };
  const event = async (ev) => {
    if (onEvent) await onEvent({ number, at: now(), ...ev });
  };
  const emit = async ({ chat, message }) => {
    let checked;
    try {
      checked = checkEvent({ type: 'message', number, at: now(), chat, message });
    } catch {
      return; // one record the network shaped oddly is left out; it must not hold up the ones behind it
    }
    // Stopped while a look was under way: the cursor must not move past a message nobody stored.
    if (!onEvent) throw new SendError('not-linked');
    await onEvent(checked);
  };
  const linked = async () => {
    me = await net.self();
    set('open');
    await event({ type: 'linked', self: me, name: me.name });
  };
  const failed = async (e) => {
    if (e instanceof SendError && e.code === 'token') {
      set('ended', { reason: 'token' });
      poll.stop();
      await event({ type: 'ended', reason: 'token', relink: true });
      return;
    }
    if (e instanceof SendError && e.retryAt) waitUntil = e.retryAt;
    if (state.state !== 'retrying') {
      set('retrying');
      await event({ type: 'link', state: 'retrying' });
    }
  };
  const run = async () => {
    if (!onEvent || state.state === 'ended' || now() < waitUntil) return false;
    try {
      if (state.state !== 'open') await linked();
      return await net.pull(emit);
    } catch (e) {
      if (onEvent) await failed(e);
      return false;
    }
  };

  return {
    kind,
    number,
    async start(cb) {
      onEvent = cb;
      set('connecting');
      try {
        await linked();
      } catch (e) {
        await failed(e);
      }
      if (state.state !== 'ended' && onEvent) poll.every(run, { activeMs, idleMs });
    },
    async stop() {
      onEvent = null;
      poll.stop();
      net.abort?.();
      set('off');
    },
    status: () => ({ ...state }),
    async send(chat, message) {
      const c = checkSendChat(chat);
      const m = checkOut(message);
      if (state.state !== 'open') throw new SendError('not-linked');
      if (done.has(m.key)) return done.get(m.key);
      if (m.template) throw new SendError('rejected', 'no templates here');
      const sent = await net.send(c, m);
      done.set(m.key, sent);
      if (done.size > 500) done.delete(done.keys().next().value);
      poll.kick();
      return sent;
    },
    media: (ref, options) => net.media(ref, options),
  };
}
