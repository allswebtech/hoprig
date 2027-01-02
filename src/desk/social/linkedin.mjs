// Posts on the owner's own LinkedIn profile (Posts API, permission w_member_social). LinkedIn gives an own app no inbox
// and no comments, so this channel only publishes. The token comes from LinkedIn's token generator and lasts 60 days.
import fs from 'node:fs';
import { SendError } from '../transport.mjs';
import { readKeys } from './account.mjs';
import { netFailure, outsideUrl, refusal, request } from './http.mjs';

const API = 'https://api.linkedin.com';
/** LinkedIn keeps a version for about a year: move this up with the releases (learn.microsoft.com versioning). */
export const VERSION = '202611';
export const TEXT_MAX = 3000;
const IMAGE_MAX = 10 * 1024 * 1024;

async function call(keys, url, { method = 'GET', json, body, headers = {}, safe = method === 'GET', publishing = false, timeoutMs } = {}) {
  if (!keys) throw new SendError('token', 'Sign in to LinkedIn again.');
  let res;
  try {
    res = await request(url, { method, json, body, timeoutMs, headers: { authorization: `Bearer ${keys.token}`, 'linkedin-version': VERSION, 'x-restli-protocol-version': '2.0.0', ...headers } });
  } catch (e) {
    throw netFailure(e, { safe, publishing });
  }
  if (res.status !== 200 && res.status !== 201) throw refusal(res, 'LinkedIn', res.data?.message);
  return res;
}

/** The post's words in LinkedIn's "little" format, where these characters mean something unless escaped. */
export const little = (text) => text.replace(/[\\|{}@[\]()<>*_~]|#(?![\p{L}\p{N}])/gu, '\\$&');

async function upload(keys, owner, media) {
  const bytes = fs.readFileSync(media.path);
  if (bytes.length > IMAGE_MAX) throw new SendError('too-big', 'A LinkedIn picture here is at most 10 MB.');
  const init = (await call(keys, `${API}/rest/images?action=initializeUpload`, { method: 'POST', json: { initializeUploadRequest: { owner } }, safe: true })).data.value;
  const to = outsideUrl(init.uploadUrl);
  // The token goes with the file, so the address must be LinkedIn's.
  if (!to || !/(^|\.)linkedin\.com$/.test(to.hostname)) throw new SendError('rejected', 'LinkedIn gave an upload address that is not its own.');
  await call(keys, to.href, { method: 'PUT', body: bytes, headers: { 'content-type': media.type }, safe: true, timeoutMs: 120_000 });
  return init.image;
}

/** The check of a token → { externalId, name, keys }. It needs the permissions openid, profile and w_member_social. */
export async function connect({ token }) {
  if (!/^[\x21-\x7e]{20,4000}$/.test(token ?? '')) throw new SendError('rejected', 'Give the access token.');
  const me = (await call({ token }, `${API}/v2/userinfo`)).data;
  return { externalId: String(me.sub), name: String(me.name || 'LinkedIn').slice(0, 200), keys: { token, sub: String(me.sub) } };
}

export default {
  limits: { network: 'linkedin', textMax: TEXT_MAX, mediaMax: 9, types: ['image/jpeg', 'image/png', 'image/gif'], maxBytes: IMAGE_MAX, textRequired: true },
  schedules: false,
  async publish(job) {
    const keys = readKeys(job.number);
    const author = `urn:li:person:${keys?.sub}`;
    const images = [];
    for (const m of job.media ?? []) images.push({ id: await upload(keys, author, m) });
    const res = await call(keys, `${API}/rest/posts`, {
      method: 'POST',
      publishing: true,
      json: {
        author,
        commentary: little(job.text),
        visibility: 'PUBLIC',
        distribution: { feedDistribution: 'MAIN_FEED', targetEntities: [], thirdPartyDistributionChannels: [] },
        lifecycleState: 'PUBLISHED',
        isReshareDisabledByAuthor: false,
        ...(images.length === 1 ? { content: { media: images[0] } } : images.length ? { content: { multiImage: { images } } } : {}),
      },
    });
    const id = res.headers.get('x-restli-id');
    return { externalId: id || job.key, url: id ? `https://www.linkedin.com/feed/update/${encodeURIComponent(id)}/` : null };
  },
};
