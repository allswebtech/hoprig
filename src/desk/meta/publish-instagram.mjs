// Publishing on Instagram: a container per file, then the publish call (Instagram Content Publishing). A video is
// processed on Meta's side, so publish() answers `wait` until the containers are finished.
import fs from 'node:fs';
import { SendError } from '../transport.mjs';
import { client, readKeys, sendError } from './client.mjs';
import { publicUrl } from './tickets.mjs';

const IMAGE_MAX = 8 * 1024 * 1024;
const WAIT_MS = 60_000;
const ROUNDS_MAX = 15;

const isVideo = (m) => m.type.startsWith('video/');

async function create(graph, self, media, caption) {
  const many = media.length > 1;
  const children = [];
  for (const m of media) {
    if (!isVideo(m) && fs.statSync(m.path).size > IMAGE_MAX) throw new SendError('too-big', 'Instagram takes a photo of at most 8 MB.');
    const url = await publicUrl(m);
    if (!url) throw new SendError('rejected', 'Instagram fetches the file itself: set up the public link first (Settings, Public link).');
    const body = isVideo(m) ? { video_url: url, media_type: many ? 'VIDEO' : 'REELS' } : { image_url: url };
    const made = await graph.post(`/${self}/media`, { ...body, ...(many ? { is_carousel_item: true } : { caption }) });
    children.push(made.id);
  }
  return many ? { children, parent: null, rounds: 0 } : { children: [], parent: children[0], rounds: 0 };
}

/** Are all of `ids` finished? A failed one throws. */
async function finished(graph, ids) {
  for (const id of ids) {
    const { status_code: status } = await graph.get(`/${id}`, { fields: 'status_code' });
    if (status === 'ERROR' || status === 'EXPIRED') throw new SendError('rejected', 'Instagram could not take the file.');
    if (status !== 'FINISHED') return false;
  }
  return true;
}

export default {
  limits: { network: 'Instagram', textMax: 2200, mediaMax: 10, types: ['image/jpeg', 'video/mp4'], maxBytes: 100 * 1024 * 1024, mediaRequired: true },
  schedules: false,
  async publish(job) {
    const keys = readKeys(job.number);
    if (!keys) throw new SendError('token', 'Instagram is not connected: paste a new token.');
    if (!job.media.length) throw new SendError('rejected', 'Instagram needs a photo or a video.');
    const graph = client(keys);
    let s;
    let id;
    try {
      s = job.resume ? JSON.parse(job.resume) : await create(graph, keys.selfId, job.media, job.text);
      const wait = () => {
        if ((s.rounds += 1) > ROUNDS_MAX) throw new SendError('rejected', 'Instagram did not finish the file in time.');
        return { state: 'wait', afterMs: WAIT_MS, resume: JSON.stringify(s) };
      };
      if (!s.parent) {
        if (!(await finished(graph, s.children))) return wait();
        s.parent = (await graph.post(`/${keys.selfId}/media`, { media_type: 'CAROUSEL', children: s.children.join(','), caption: job.text })).id;
      }
      if (!(await finished(graph, [s.parent]))) return wait();
    } catch (e) {
      // Nothing a person sees has happened yet.
      throw sendError(e, { sent: 'no' });
    }
    try {
      id = (await graph.post(`/${keys.selfId}/media_publish`, { creation_id: s.parent })).id;
    } catch (e) {
      throw sendError(e);
    }
    const url = await graph.get(`/${id}`, { fields: 'permalink' }).then((r) => r.permalink ?? null, () => null);
    return { state: 'posted', ref: id, url };
  },
};
