// Connecting a WhatsApp Cloud API number: the owner pastes the phone number id, the token and the app secret, and
// each is checked at once against Meta. Read from Graph:
//   debug_token            the token: valid, its end date (Meta proposes 60 days), its scopes, and the WhatsApp
//                          business account it may reach (its templates live there)
//   /<phone number id>     the number's display phone, its name and the name's review, whether it is registered
// Every call carries appsecret_proof (graph.mjs), so a wrong app secret shows at the first call.
// Also here: error 190 read as "needs a new token", and the reminder 7 days before the token ends. Writing the key
// file after a passed check is parts.mjs's (api.connect).
import { graphClient, GraphError } from './graph.mjs';

export const REMIND_DAYS = 7;
const DAY = 24 * 60 * 60 * 1000;
const SCOPES = ['whatsapp_business_messaging', 'whatsapp_business_management'];
const META_ID = /^[0-9]{1,40}$/;
const VALUE = /^[\x21-\x7e]{1,2048}$/;

/** Does this Graph error mean the token ended or was refused (Meta's code 190, or 0 for an auth failure)? */
export const needsNewToken = (e) => Boolean(e) && (e.code === 190 || e.code === 0);

/** The token's reminder: never (no end date), ok, soon (7 days or fewer left: a Needs-you row), ended. */
export function tokenNotice(endsAt, now = Date.now()) {
  if (endsAt == null) return { state: 'never', daysLeft: null };
  if (endsAt <= now) return { state: 'ended', daysLeft: 0 };
  const daysLeft = Math.ceil((endsAt - now) / DAY);
  return { state: daysLeft <= REMIND_DAYS ? 'soon' : 'ok', daysLeft };
}

const fail = (field, why, extra = {}) => ({ ok: false, field, why, ...extra });

/** A Graph error of the paste check, said for the field it is about. */
function said(e, step) {
  if (!(e instanceof GraphError)) return fail(null, 'The check failed');
  if (e.status === 0) return fail(null, 'Meta could not be reached: try again in a minute');
  if (needsNewToken(e)) return fail('token', 'Meta does not take this token: make a new one in Meta and paste it', { needsNewToken: true });
  if (e.code === 100 && /appsecret_proof/i.test(e.message)) return fail('appSecret', 'This app secret is not the one of the app that made the token');
  if (step === 'number' && (e.code === 100 || e.status === 404)) return fail('phoneNumberId', 'Meta knows no number with this id for this token');
  if (e.code === 10 || e.code === 200) return fail('token', 'This token may not reach this number: give its system user the WhatsApp account');
  return fail(null, `Meta refused the check (${e.code ?? e.status})`);
}

/**
 * Check pasted values against Meta. `base`, `fetch`: for the tests.
 * → { ok: true, phone, name, nameStatus, registered, businessId, tokenEnds, missingScopes: [] }
 *   | { ok: false, field: 'phoneNumberId' | 'token' | 'appSecret' | null, why, needsNewToken?, missingScopes? }
 * Nothing pasted comes back in it.
 */
export async function checkPaste({ phoneNumberId, token, appSecret }, { base, fetch, now = Date.now() } = {}) {
  if (typeof phoneNumberId !== 'string' || !META_ID.test(phoneNumberId)) return fail('phoneNumberId', 'The phone number id is a row of digits, from Meta API Setup page');
  if (typeof token !== 'string' || !VALUE.test(token)) return fail('token', 'Paste the whole token, with no space in it');
  if (typeof appSecret !== 'string' || !VALUE.test(appSecret)) return fail('appSecret', 'Paste the app secret, with no space in it');
  const g = graphClient({ token, appSecret, ...(base ? { base } : {}), ...(fetch ? { fetch } : {}) });

  let info;
  try {
    info = (await g.get('/debug_token', { input_token: token })).data || {};
  } catch (e) {
    return said(e, 'token');
  }
  if (info.is_valid === false) return fail('token', 'Meta says this token is no longer valid: make a new one and paste it', { needsNewToken: true });
  const ends = Number.isSafeInteger(info.expires_at) && info.expires_at > 0 ? info.expires_at * 1000 : null;
  if (ends !== null && ends <= now) return fail('token', 'This token has ended: make a new one and paste it', { needsNewToken: true });
  const scopes = Array.isArray(info.scopes) ? info.scopes : [];
  const missingScopes = SCOPES.filter((s) => !scopes.includes(s));
  if (missingScopes.length) return fail('token', 'The token lacks a permission WhatsApp needs', { missingScopes });
  const targets = new Set();
  for (const gs of Array.isArray(info.granular_scopes) ? info.granular_scopes : []) {
    if (gs && SCOPES.includes(gs.scope) && Array.isArray(gs.target_ids)) for (const t of gs.target_ids) if (typeof t === 'string' && META_ID.test(t)) targets.add(t);
  }

  let n;
  try {
    n = await g.get(`/${phoneNumberId}`, { fields: 'display_phone_number,verified_name,name_status,quality_rating,code_verification_status,platform_type,status' });
  } catch (e) {
    return said(e, 'number');
  }
  const phone = typeof n.display_phone_number === 'string' ? n.display_phone_number.replace(/[^0-9]/g, '') : '';

  // The business account the number is under: the one of the token's targets that lists it (its templates live there).
  let businessId = null;
  for (const t of [...targets].slice(0, 10)) {
    try {
      const list = await g.get(`/${t}/phone_numbers`, { fields: 'id' });
      if (Array.isArray(list.data) && list.data.some((x) => x && String(x.id) === phoneNumberId)) {
        businessId = t;
        break;
      }
    } catch {
      // a target this token may not list: try the next
    }
  }

  return {
    ok: true,
    phone: /^[1-9][0-9]{5,14}$/.test(phone) ? phone : null,
    name: typeof n.verified_name === 'string' ? n.verified_name.slice(0, 200) : null,
    nameStatus: typeof n.name_status === 'string' ? n.name_status.slice(0, 40) : null,
    registered: typeof n.platform_type === 'string' ? n.platform_type === 'CLOUD_API' : null,
    businessId,
    tokenEnds: ends,
    missingScopes: [],
  };
}
