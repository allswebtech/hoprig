// The vendor publisher: AllsWeb Social's REST API (https://www.allsweb.com/social-api.md), with the owner's own key.
// The vendor keeps the time, so a scheduled post goes out while this computer is off. A public post needs a dry run
// first, whose confirm token the real call carries. One Inbox account is one social account there; its key is in
// accountDir(number)/key, mode 600. Only node: imports and Desk's own modules.
import fs from 'node:fs';
import path from 'node:path';
import { accountDir } from '../paths.mjs';
import { PublishError } from './publisher.mjs';

export const BASE = 'https://www.allsweb.com/api/social/v1';
const TIMEOUT_MS = 30_000;
/** The vendor looks at an uploaded file once a minute. */
const MEDIA_WAIT_MS = 70_000;

export const keyFile = (number) => path.join(accountDir(number), 'key');
export function writeKey(number, key) {
  fs.mkdirSync(accountDir(number), { recursive: true, mode: 0o700 });
  fs.writeFileSync(keyFile(number), key, { mode: 0o600 });
}
const readKey = (number) => {
  try {
    return fs.readFileSync(keyFile(number), 'utf8').trim();
  } catch {
    throw new PublishError('This account has no key on this computer. Connect it again.');
  }
};

export function makeAllsWeb({ fetch: send = (...a) => fetch(...a), base = BASE } = {}) {
  // The key travels only to the vendor's own address; an upload address gets none.
  const call = async (key, method, route, { body, idem } = {}) => {
    let res;
    try {
      res = await send(`${base}/${route}`, {
        method, redirect: 'error', signal: AbortSignal.timeout(TIMEOUT_MS),
        headers: { authorization: `Bearer ${key}`, ...(body ? { 'content-type': 'application/json' } : {}), ...(idem ? { 'idempotency-key': idem } : {}) },
        ...(body ? { body: JSON.stringify(body) } : {}),
      });
    } catch {
      // Every call that makes something carries an idempotency key, so asking again never makes a second one.
      throw new PublishError('AllsWeb Social did not answer.', { retry: true });
    }
    const data = await res.json().catch(() => null);
    if (res.ok && data) return data;
    const e = data?.error;
    const words = [e?.message, e?.next].filter((x) => typeof x === 'string').join(' ').slice(0, 400);
    throw new PublishError(words || `AllsWeb Social answered ${res.status}.`, { retry: res.status === 429 || res.status >= 500 });
  };
  const ws = (job) => job.setting('workspace');
  const query = (job) => (ws(job) ? `?workspace=${encodeURIComponent(ws(job))}` : '');
  const inWs = (job) => (ws(job) ? { workspace: ws(job) } : {});

  /** Upload what is not there yet. → the media ids, or null while the vendor still looks at one (`resume` keeps them). */
  const upload = async (key, job, resume) => {
    for (const [i, m] of job.media.entries()) {
      if (resume.media[i]?.ready) continue;
      if (!resume.media[i]) {
        const made = await call(key, 'POST', 'media', { body: { filename: m.name.slice(0, 200), content_type: m.type, bytes: m.size, ...inWs(job) }, idem: `${job.key}:m${i}` });
        if (made.upload) {
          let put;
          try {
            put = await send(made.upload.url, { method: 'PUT', redirect: 'error', signal: AbortSignal.timeout(TIMEOUT_MS * 4), headers: made.upload.headers, body: fs.readFileSync(m.path) });
          } catch {
            throw new PublishError('The picture could not be uploaded.', { retry: true });
          }
          if (!put.ok) throw new PublishError('The picture could not be uploaded.', { retry: true });
          await call(key, 'POST', `media/${encodeURIComponent(made.media_id)}/complete`, { body: inWs(job) });
        }
        resume.media[i] = { id: made.media_id };
      }
      const seen = await call(key, 'GET', `media/${encodeURIComponent(resume.media[i].id)}${query(job)}`);
      if (seen.status === 'refused') throw new PublishError(String(seen.summary || 'AllsWeb Social refused the picture.').slice(0, 400));
      if (seen.status !== 'ready') return null;
      resume.media[i].ready = true;
    }
    return resume.media.map((m) => m.id);
  };

  return {
    limits: (account) => {
      let l = null;
      try {
        l = JSON.parse(account.setting('limits'));
      } catch {
        l = null;
      }
      return { network: account.setting('network') || 'social', textMax: l?.textMax ?? 3000, mediaMax: l?.mediaMax ?? 4, types: l?.types ?? ['image/jpeg', 'image/png', 'image/webp', 'image/gif'], maxBytes: 25 * 1024 * 1024 };
    },
    schedules: true,
    async publish(job) {
      const key = readKey(job.number);
      const resume = { media: [...(job.resume?.media ?? [])] };
      const media = await upload(key, job, resume);
      if (!media) return { state: 'wait', afterMs: MEDIA_WAIT_MS, resume };
      const body = { text: job.text, account_ids: [job.setting('external')], ...(media.length ? { media_ids: media } : {}), when: job.at ? new Date(job.at).toISOString() : 'now', ...inWs(job) };
      const dry = await call(key, 'POST', 'posts', { body: { ...body, dry_run: true } });
      if (!dry.confirm_token) {
        const issue = dry.accounts?.flatMap((a) => a.issues ?? []).map((i) => i.message ?? i.key)[0];
        throw new PublishError(String(issue || dry.note || dry.summary || 'AllsWeb Social refused the post.').slice(0, 400));
      }
      const made = await call(key, 'POST', 'posts', { body: { ...body, confirm_token: dry.confirm_token }, idem: job.key });
      return { state: 'scheduled', ref: made.post_id, url: made.view_url ?? null };
    },
    async check(job) {
      const post = await call(readKey(job.number), 'GET', `posts/${encodeURIComponent(job.ref)}${query(job)}`);
      const target = post.targets?.[0] ?? null;
      const s = target?.status ?? post.status;
      if (s === 'published') return { state: 'posted', url: target?.url ?? post.view_url ?? null };
      if (s === 'failed' || s === 'cancelled') return { state: 'failed', error: String(target?.message || target?.reason?.message || post.summary || 'AllsWeb Social did not post it.').slice(0, 400) };
      return { state: 'scheduled', url: post.view_url ?? null };
    },
    async cancel(job) {
      const done = await call(readKey(job.number), 'POST', `posts/${encodeURIComponent(job.ref)}/cancel`, { body: inWs(job) });
      return !(done.targets ?? []).some((t) => t.status === 'published' || t.status === 'publishing');
    },
    /** The accounts a key can post to, over its workspaces. */
    async accounts(key) {
      const me = await call(key, 'GET', 'me');
      const out = [];
      for (const w of me.workspaces ?? []) {
        const got = await call(key, 'GET', `accounts?workspace=${encodeURIComponent(w.id)}`);
        for (const a of got.accounts ?? []) {
          const c = a.capabilities ?? {};
          out.push({
            external: a.id, workspace: w.id, network: a.network, handle: a.handle || a.name || a.network,
            limits: { textMax: c.text_max, mediaMax: c.images_max, types: c.image_types },
          });
        }
      }
      return out;
    },
  };
}

export default makeAllsWeb();
