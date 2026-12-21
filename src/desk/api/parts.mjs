// The API way's parts of Desk's server (src/desk/routes.mjs, `desk.parts`): what the routes `number-api`,
// `number-hook`, `hook-handshake` and `hook` call, and the token end date the Number record and `/local/status` show.
//   api.connect({ label, phoneNumberId, token, appSecret, desk })  the paste checked against Meta (check.mjs), a
//        number Desk already has by its phone or Meta id refused (one phone is one number in Desk), then the number
//        added, its key file written and its transport started → { number, verifyToken }
//   api.renew({ number, token, desk }) → { number }     Needs a new token: a new token for the same number, checked
//        against Meta like a paste; the app secret, the verify token and the number id stay, then the transport starts
//   api.hookInfo(number) → { verifyToken, proven }     what the owner pastes into Meta, and when the address was proven
//   api.tokenEnds(number) → ms | null                  from the key file
//   hook.handshake / hook.receive({ number, req, res }) Meta's callback, answered by hook.mjs for the running number
// A refusal is an error with `status` and a `code` word (the server answers { error: code }); nothing pasted is in it.
import { readApiKeys, writeApiKeys, makeVerifyToken } from './keys.mjs';
import { checkPaste } from './check.mjs';
import { handleHook } from './hook.mjs';
import { proven, runningHook } from './transport.mjs';
import { SYSTEM } from '../store.mjs';

class Refused extends Error {
  constructor(status, code) {
    super(code);
    this.name = 'Refused';
    this.status = status;
    this.code = code;
  }
}

const FIELD_CODES = { token: 'bad-token', appSecret: 'bad-app-secret', phoneNumberId: 'bad-number-id' };
/** A paste Meta refused (check.mjs checkPaste) → the refusal the page says in its words. */
function refusedPaste(r) {
  if (r.missingScopes?.length) return new Refused(400, 'token-scope');
  if (r.field) return new Refused(400, FIELD_CODES[r.field]);
  return new Refused(502, /reach/i.test(r.why) ? 'meta-unreached' : 'meta-refused');
}

/** The parts. `base`, `fetch`: Graph's address and fetch, for the tests (a fake Graph). */
export function makeApiParts({ base, fetch } = {}) {
  const graphOpts = { ...(base ? { base } : {}), ...(fetch ? { fetch } : {}) };
  const keysOf = (number) => {
    try {
      return readApiKeys(number);
    } catch {
      return null; // not a Desk number id
    }
  };

  const api = {
    async connect({ label, phoneNumberId, token, appSecret, desk }) {
      const r = await checkPaste({ phoneNumberId, token, appSecret }, { ...graphOpts, now: desk.now() });
      if (!r.ok) throw refusedPaste(r);
      const sys = desk.store.view(SYSTEM);
      const have = sys.get(
        "SELECT id FROM number WHERE removed_at IS NULL AND ((? IS NOT NULL AND phone = ?) OR (kind = 'api' AND external_id = ?)) AND id IN (SELECT id FROM seen)",
        r.phone, r.phone, phoneNumberId,
      );
      if (have) throw new Refused(409, 'phone-taken');
      let number;
      try {
        number = desk.store.addNumber({ kind: 'api', label, phone: r.phone, at: desk.now() });
      } catch (e) {
        throw /UNIQUE/i.test(String(e?.message)) ? new Refused(409, 'phone-taken') : new Refused(400, 'label');
      }
      const verifyToken = makeVerifyToken();
      writeApiKeys(number, { token, appSecret, verifyToken, phoneNumberId, businessId: r.businessId, tokenEnds: r.tokenEnds });
      await desk.attach(number, 'api');
      return { number, verifyToken };
    },
    async renew({ number, token, desk }) {
      const k = keysOf(number);
      if (!k) throw new Refused(404, 'not-found');
      const r = await checkPaste({ phoneNumberId: k.phoneNumberId, token, appSecret: k.appSecret }, { ...graphOpts, now: desk.now() });
      if (!r.ok) throw refusedPaste(r);
      writeApiKeys(number, { ...k, token, businessId: r.businessId ?? k.businessId, tokenEnds: r.tokenEnds ?? null });
      await desk.detach(number);
      await desk.attach(number, 'api');
      return { number };
    },
    async hookInfo(number) {
      const k = keysOf(number);
      if (!k) throw new Refused(404, 'not-found');
      return { verifyToken: k.verifyToken, proven: proven(number) };
    },
    tokenEnds: (number) => keysOf(number)?.tokenEnds ?? null,
  };

  const answer = ({ number, req, res }) => handleHook(req, res, { number, find: runningHook });
  const hook = { handshake: answer, receive: answer };
  return { api, hook };
}
