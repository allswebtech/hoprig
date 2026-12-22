// Recorded shapes of Meta's WhatsApp Cloud API webhooks, written from Meta's documented examples (the messages and
// statuses webhook reference, business-scoped user ids). Every value is made up: the phone numbers are of the test range
// the fake transport uses (91999...), the ids only look like Meta's. Nothing here is a real number, account or token.
import crypto from 'node:crypto';

export const PHONE_NUMBER_ID = '106540352242922';
export const OTHER_NUMBER_ID = '106540352242999';
export const WABA_ID = '102290129340398';
export const DISPLAY_PHONE = '15550783881';
// A made-up app secret and verify token, written as joined strings so no scanner takes them for real keys.
export const APP_SECRET = 'made-up-app-' + 'secret-for-tests';
export const VERIFY_TOKEN = 'made-up-verify-' + 'token';
export const TOKEN = 'made-up-access-' + 'token-for-tests';

/** A made-up customer: phone (absent for a username user), business-scoped user id, name. */
export const customer = (i = 1, { username = false } = {}) => ({
  phone: username ? null : `9199900${String(i).padStart(5, '0')}`,
  userId: `IN.1349120865530274${String(1000 + i)}`,
  name: `Test Customer ${i}`,
  username: username ? `test_customer_${i}` : null,
});

const contactOf = (c) => ({
  profile: { name: c.name, ...(c.username ? { username: c.username } : {}) },
  ...(c.phone ? { wa_id: c.phone } : {}),
  user_id: c.userId,
});

/** The envelope Meta posts: one entry, one change of field `messages`. */
export function envelope(value, { numberId = PHONE_NUMBER_ID, field = 'messages' } = {}) {
  return {
    object: 'whatsapp_business_account',
    entry: [
      {
        id: WABA_ID,
        changes: [{ field, value: { messaging_product: 'whatsapp', metadata: { display_phone_number: DISPLAY_PHONE, phone_number_id: numberId }, ...value } }],
      },
    ],
  };
}

let seq = 0;
export const wamid = () => `wamid.HBgMOTE5OTkwMDAwMDAxFQIAEhggQ0FGRTEy${String((seq += 1)).padStart(6, '0')}`;
const T0 = 1766307600; // 21 Dec 2026 09:00 UTC, in seconds as Meta sends it

/** The part of a message that names its kind, as Meta documents each. */
export const PARTS = {
  text: () => ({ type: 'text', text: { body: 'Does it come in another color?' } }),
  image: () => ({ type: 'image', image: { caption: 'This one', mime_type: 'image/jpeg', sha256: 'made-up-sha256-1', id: '1003383421387256' } }),
  document: () => ({ type: 'document', document: { caption: 'Price list', filename: 'prices.pdf', mime_type: 'application/pdf', sha256: 'made-up-sha256-2', id: '1003383421387257' } }),
  audio: () => ({ type: 'audio', audio: { mime_type: 'audio/ogg; codecs=opus', sha256: 'made-up-sha256-3', id: '1003383421387258', voice: true } }),
  video: () => ({ type: 'video', video: { mime_type: 'video/mp4', sha256: 'made-up-sha256-4', id: '1003383421387259' } }),
  sticker: () => ({ type: 'sticker', sticker: { mime_type: 'image/webp', sha256: 'made-up-sha256-5', id: '1003383421387260', animated: false } }),
  location: () => ({ type: 'location', location: { latitude: 28.6139, longitude: 77.209, name: 'Test Shop', address: 'Test Road 1' } }),
  contacts: () => ({
    type: 'contacts',
    contacts: [{ name: { formatted_name: 'Test Friend', first_name: 'Test', last_name: 'Friend' }, phones: [{ phone: '+91 99900 00099', wa_id: '919990000099', type: 'MOBILE' }] }],
  }),
  reaction: (to = 'wamid.HBgMOTE5OTkwMDAwMDAxFQIAERgSREVTSzAwMDAwMDAwMDAwMDAA') => ({ type: 'reaction', reaction: { message_id: to, emoji: '\u{1F44D}' } }),
  button: () => ({ type: 'button', button: { payload: 'yes-please', text: 'Yes please' } }),
  interactive: () => ({ type: 'interactive', interactive: { type: 'button_reply', button_reply: { id: 'opt-1', title: 'Option one' } } }),
  unsupported: () => ({ type: 'unsupported', errors: [{ code: 131051, title: 'Message type unknown', message: 'Message type unknown', error_data: { details: 'Message type is currently not supported.' } }] }),
};

/** One inbound message of `kind` (a key of PARTS) from `who` (customer()), with an optional reply context. */
export function inbound(kind = 'text', { who = customer(1), id = wamid(), at = T0, context = null, numberId } = {}) {
  const message = { ...(who.phone ? { from: who.phone } : {}), from_user_id: who.userId, id, timestamp: String(at), ...PARTS[kind](), ...(context ? { context: { from: DISPLAY_PHONE, id: context } } : {}) };
  return envelope({ contacts: [contactOf(who)], messages: [message] }, { numberId });
}

/** A status of a message this number sent: sent, delivered, read or failed (with Meta's error). */
export function status(id, state = 'delivered', { who = customer(1), at = T0 + 5, numberId } = {}) {
  const s = {
    id,
    status: state,
    timestamp: String(at),
    ...(who.phone ? { recipient_id: who.phone } : {}),
    recipient_user_id: who.userId,
    ...(state === 'failed'
      ? { errors: [{ code: 131047, title: 'Re-engagement message', message: 'Re-engagement message', error_data: { details: 'Message failed to send because more than 24 hours have passed since the customer last replied to this number.' } }] }
      : { conversation: { id: 'CONVERSATION_ID', origin: { type: 'service' } }, pricing: { billable: true, pricing_model: 'PMP', category: 'service', type: 'regular' } }),
  };
  return envelope({ statuses: [s] }, { numberId });
}

/** The value of the header Meta signs a body with: sha256= and the HMAC of the raw bytes with the app secret. */
export const sign = (raw, secret = APP_SECRET) => `sha256=${crypto.createHmac('sha256', secret).update(raw).digest('hex')}`;
