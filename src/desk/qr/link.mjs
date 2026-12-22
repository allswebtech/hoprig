// Linking a QR number: the QR string Baileys gives on connection.update, or the 8-character pairing code instead (on a
// phone the code comes first: a QR shown on the same phone cannot be scanned), and the time a link may take.
//
// The QR and the code go out only in a `link` event (to the owner's page); they are never stored or logged
// at all. WhatsApp rotates the QR and closes the socket when its QRs run out (408); the transport then opens a new
// one, until LINK_TIMEOUT_MS have passed since the owner started: then the link ends and he presses Link again. The
// transport ends it at that time by its own timer, not at WhatsApp's next close (which came 87 s late in a
// real look: a QR that could still be scanned after the 4 minutes the page said).
import { SendError } from '../transport.mjs';

export const LINK_TIMEOUT_MS = 4 * 60 * 1000;
/** How long pair() waits for the socket to be ready to ask for a code (its first QR). */
export const PAIR_READY_MS = 20_000;

/** The phone number for a pairing code: digits with the country code (spaces, dashes, a leading + or 00 allowed). */
export function pairPhone(phone) {
  const digits = String(phone ?? '').replace(/[\s()-]/g, '').replace(/^(\+|00)/, '');
  if (!/^[1-9][0-9]{5,14}$/.test(digits)) throw new SendError('rejected', 'a phone number with its country code, digits only');
  return digits;
}

/** A pairing code as WhatsApp's own field takes it: 8 letters or digits; anything else is not one. */
export function cleanCode(code) {
  const c = String(code ?? '').replace(/[\s-]/g, '').toUpperCase();
  if (!/^[A-Z0-9]{8}$/.test(c)) throw new SendError('rejected', 'WhatsApp gave no pairing code');
  return c;
}

/** The time of one linking: started at `now()`, expired after `timeoutMs`; restart() for a new press (Link, a code). */
export function linkClock({ now = Date.now, timeoutMs = LINK_TIMEOUT_MS } = {}) {
  let from = now();
  return {
    restart() {
      from = now();
    },
    expired: () => now() - from > timeoutMs,
    /** How long the link may still take (ms, 0 when its time is up). */
    left: () => Math.max(0, timeoutMs - (now() - from)),
  };
}

/** A promise that settles when `ready()` is called, or rejects after `ms`; settle again with reset(). */
export function readyGate(setTimer = setTimeout, clearTimer = clearTimeout) {
  let ready = false;
  let waiters = [];
  return {
    ready() {
      ready = true;
      for (const w of waiters) w();
      waiters = [];
    },
    reset() {
      ready = false;
    },
    wait(ms) {
      if (ready) return Promise.resolve();
      return new Promise((resolve, reject) => {
        const t = setTimer(() => {
          waiters = waiters.filter((w) => w !== go);
          reject(new SendError('not-linked', 'WhatsApp did not answer in time'));
        }, ms);
        const go = () => {
          clearTimer(t);
          resolve();
        };
        waiters.push(go);
      });
    },
  };
}
