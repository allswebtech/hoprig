// Publishing on a Facebook Page (Pages API). Meta keeps the time for a text or photo post 10 minutes to 30 days ahead,
// so it goes out while this computer is off; a video is sent at its time.
import fs from 'node:fs';
import path from 'node:path';
import { SendError } from '../transport.mjs';
import { client, readKeys, sendError } from './client.mjs';
import { GraphError } from '../api/graph.mjs';

const MIN_AHEAD_MS = 11 * 60_000;
const MAX_AHEAD_MS = 29 * 24 * 3_600_000;
const UPLOAD_MS = 5 * 60_000;

function keysOf(job) {
  const keys = readKeys(job.number);
  if (!keys) throw new SendError('token', 'The Page is not connected: paste a new token.');
  return keys;
}

async function formOf(m, fields) {
  const form = new FormData();
  for (const [k, v] of Object.entries(fields)) form.set(k, v);
  form.set('source', await fs.openAsBlob(m.path, { type: m.type }), m.name ?? path.basename(m.path));
  return form;
}

export default {
  limits: { network: 'Facebook Page', textMax: 63_206, mediaMax: 10, types: ['image/jpeg', 'image/png', 'video/mp4'], maxBytes: 100 * 1024 * 1024 },
  schedules: true,
  async publish(job) {
    const keys = keysOf(job);
    const video = job.media.find((m) => m.type.startsWith('video/'));
    if (video && job.media.length > 1) throw new SendError('rejected', 'A Page post takes one video, or photos.');
    const ahead = job.at ? job.at - job.now() : 0;
    // A video waits for its time in one step: the queue gives up on a second wait an hour after the first.
    if (!video && ahead > MAX_AHEAD_MS) return { state: 'wait', afterMs: ahead - MAX_AHEAD_MS + 3_600_000, resume: null };
    const later = !video && ahead >= MIN_AHEAD_MS;
    if (ahead > 0 && !later) return { state: 'wait', afterMs: ahead, resume: null };
    const graph = client(keys);
    const uploads = client(keys, { timeoutMs: UPLOAD_MS });
    const when = later ? { published: false, scheduled_publish_time: Math.floor(job.at / 1000) } : {};
    const photos = [];
    try {
      if (!video) {
        for (const m of job.media) {
          const form = await formOf(m, { published: 'false', ...(later ? { temporary: 'true' } : {}) });
          photos.push({ media_fbid: (await uploads.upload(`/${keys.pageId}/photos`, form)).id });
        }
      }
    } catch (e) {
      throw sendError(e, { sent: 'no' });
    }
    let id;
    try {
      id = video
        ? (await uploads.upload(`/${keys.pageId}/videos`, await formOf(video, { description: job.text }))).id
        : (await graph.post(`/${keys.pageId}/feed`, { message: job.text, ...(photos.length ? { attached_media: photos } : {}), ...when })).id;
    } catch (e) {
      throw sendError(e);
    }
    if (later) return { state: 'scheduled', ref: id };
    const url = await graph.get(`/${id}`, { fields: 'permalink_url' }).then((r) => (r.permalink_url ? new URL(r.permalink_url, 'https://www.facebook.com').href : null), () => null);
    return { state: 'posted', ref: id, url };
  },
  async check(job) {
    try {
      const r = await client(keysOf(job)).get(`/${job.ref}`, { fields: 'is_published,permalink_url' });
      return { state: r.is_published ? 'posted' : 'scheduled', url: r.permalink_url ?? null };
    } catch (e) {
      // Code 100: the post is gone (deleted on Facebook).
      if (e instanceof GraphError && e.code === 100) return { state: 'failed', error: 'The scheduled post is not on the Page any more.' };
      throw sendError(e, { sent: 'no' });
    }
  },
  async cancel(job) {
    try {
      await client(keysOf(job)).del(`/${job.ref}`);
      return true;
    } catch {
      return false;
    }
  },
};
