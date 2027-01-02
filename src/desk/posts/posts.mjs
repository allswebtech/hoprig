// The posts themselves: what the owner writes (one text, a text and media of its own per account when he wants), the
// hash his approval binds (the text, the media's bytes, the account and the time: any change voids it) and the checks of
// each network's limits. Only the owner reaches any of it. The queue (queue.mjs) sends what is approved.
// Only node: imports and Desk's own modules.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { channelOf } from '../channels/registry.mjs';
import { mediaDir } from '../paths.mjs';
import { DeskError } from '../routes.mjs';
import { ID_PREFIX, newId, SYSTEM } from '../store.mjs';
import { limitsOf, publisherOf } from './publisher.mjs';

export const MEDIA_MAX = 25 * 1024 * 1024;
export const MEDIA_PER_POST = 10;
const TYPES = /^(image\/(png|jpeg|gif|webp)|video\/(mp4|webm))$/;

/** Under Desk's media folder, so Delete Desk's data takes it. */
export const postsDir = () => path.join(mediaDir(), 'posts');
export const mediaPath = (id) => path.join(postsDir(), id);
export const sha256 = (data) => crypto.createHash('sha256').update(data).digest('hex');
export const json = (v, fallback = {}) => {
  try {
    return JSON.parse(v) ?? fallback;
  } catch {
    return fallback;
  }
};
const no = (code, status = 409) => {
  throw new DeskError(status, code);
};

const TARGETS = 'SELECT post_id, number_id, body, state, external_id, url, error, tries, data FROM post_target WHERE post_id = ? AND number_id IN (SELECT id FROM seen) ORDER BY number_id';
const MEDIA = 'SELECT id, post_id, position, type, name, size, sha256 FROM post_media WHERE post_id = ? ORDER BY position, id';

export const publisherFor = (desk, kind) => (desk.parts.publisherOf ?? publisherOf)(kind);
export const settingsOf = (desk, number) => (key) => desk.store.view(SYSTEM).get('SELECT value FROM account_state WHERE number_id = ? AND key = ? AND number_id IN (SELECT id FROM seen)', number, key)?.value ?? null;

/**
 * Tell the owner's open pages. The live socket's kinds are the core's list (routes.list.mjs Change), so a post's change
 * goes as `status` with the post's id (`q_…`), which the Posts page takes.
 */
export const told = (desk, id = 'q_all') => desk.changed({ kind: 'status', id }, null, { ownerOnly: true });

/** The media a target takes: its own choice, else all of the post's. */
export function mediaOf(target, media) {
  const own = json(target.data).media;
  return Array.isArray(own) ? media.filter((m) => own.includes(m.id)) : media;
}
export const textOf = (post, target) => target.body ?? post.body;

/** What an approval binds: the time, and per account its text and the bytes of its media. */
export function contentHash(post, targets, media) {
  return sha256(JSON.stringify([post.due_at ?? null, targets.map((t) => [t.number_id, textOf(post, t), mediaOf(t, media).map((m) => m.sha256)])]));
}

export function load(view, id) {
  const post = view.get('SELECT * FROM post WHERE id = ?', id);
  if (!post) no('not-found', 404);
  return { post, targets: view.all(TARGETS, id), media: view.all(MEDIA, id) };
}

export function record({ post, targets, media }) {
  return {
    id: post.id, body: post.body, due: post.due_at ?? null, state: post.state, hash: contentHash(post, targets, media),
    createdAt: post.created_at, source: json(post.data).source ?? null,
    media: media.map((m) => ({ id: m.id, name: m.name ?? '', type: m.type, size: m.size })),
    targets: targets.map((t) => {
      const d = json(t.data);
      return { account: t.number_id, body: t.body ?? null, media: d.media ?? null, state: t.state, url: t.url ?? null, error: t.error ?? null, atVendor: !!d.scheduled };
    }),
  };
}

/** The accounts that can publish, each with its network's limits. */
export async function accounts(desk) {
  const rows = desk.store.view(SYSTEM).all('SELECT id, kind, label FROM number WHERE removed_at IS NULL AND id IN (SELECT id FROM seen) ORDER BY created_at');
  const out = [];
  for (const n of rows) {
    const publisher = await publisherFor(desk, n.kind);
    if (!publisher) continue;
    const l = limitsOf(publisher, { id: n.id, kind: n.kind, label: n.label, setting: settingsOf(desk, n.id) });
    out.push({
      id: n.id, label: n.label, via: channelOf(n.kind)?.name ?? n.kind, network: l.network, textMax: l.textMax,
      mediaMax: l.mediaMax ?? MEDIA_PER_POST, types: l.types ?? [], maxBytes: l.maxBytes ?? MEDIA_MAX,
      textRequired: !!l.textRequired, mediaRequired: !!l.mediaRequired, keepsTime: !!publisher.schedules,
      length: l.length, captionMax: l.captionMax,
    });
  }
  return out;
}

/** Why a post cannot go to one of its accounts, as a code the page has words for; null when it can. */
export function refusal(account, text, media) {
  if (!account) return 'post-account';
  if (!text.trim() && (account.textRequired || !media.length)) return 'post-empty';
  const max = media.length && account.captionMax ? Math.min(account.captionMax, account.textMax) : account.textMax;
  if ((account.length?.(text) ?? [...text].length) > max) return 'post-long';
  if (account.mediaRequired && !media.length) return 'post-media-need';
  if (media.length > account.mediaMax) return 'post-media-count';
  if (media.some((m) => (account.types.length && !account.types.includes(m.type)) || m.size > account.maxBytes)) return 'post-media-type';
  return null;
}

const toDraft = (view, id, now) => view.run("UPDATE post SET state = 'draft', text_hash = NULL, approved_at = NULL, updated_at = ? WHERE id = ?", now, id);
const started = (targets) => targets.some((t) => t.state === 'posted' || t.state === 'sending');

// Posts whose vendor copies are being taken back: the queue sends and looks at nothing of them meanwhile (a target
// that posted then would be reset by the change and posted again at the next Approve).
const held = new WeakMap();
export const isHeld = (desk, id) => !!held.get(desk)?.get(id);
const hold = (desk, id, by) => {
  if (!held.has(desk)) held.set(desk, new Map());
  held.get(desk).set(id, (held.get(desk).get(id) ?? 0) + by);
};

/** Ask the vendor to stop the copy it holds for one target. → did it */
async function cancelThere(desk, target, n) {
  const publisher = await publisherFor(desk, n.kind);
  try {
    return !!(await publisher?.cancel({ number: target.number_id, kind: n.kind, ref: target.external_id, key: json(target.data).key, setting: settingsOf(desk, target.number_id), now: desk.now }));
  } catch {
    return false;
  }
}

/**
 * Take the post's scheduled copies back from the vendor before it changes or goes. A copy the vendor no longer can stop
 * refuses the change: he would think it was changed while the old words go out.
 */
export async function takeBack(desk, id) {
  const view = desk.store.view(SYSTEM);
  const { post, targets } = load(view, id);
  if (targets.some((t) => t.state === 'sending')) no('post-sending');
  hold(desk, id, 1);
  try {
    for (const t of targets) {
      const d = json(t.data);
      if (t.state !== 'waiting' || !d.scheduled) continue;
      const n = view.get('SELECT id, kind, removed_at FROM number WHERE id = ? AND id IN (SELECT id FROM seen)', t.number_id);
      // A removed account's key is gone, so nothing can be asked: his change is not held up for good (the queue says so).
      if (n.removed_at) continue;
      if (!(await cancelThere(desk, t, n))) no('post-held-there');
      const kept = d.media ? JSON.stringify({ media: d.media }) : null;
      view.run('UPDATE post_target SET external_id = NULL, url = NULL, data = ? WHERE post_id = ? AND number_id = ? AND number_id IN (SELECT id FROM seen)', kept, post.id, t.number_id);
    }
  } finally {
    hold(desk, id, -1);
  }
}

/**
 * Before an account is unlinked (its key goes with it): what the vendor holds for it is taken back, else the unlink is
 * refused and the account stays.
 */
export async function takeBackAccount(desk, n) {
  const view = desk.store.view(SYSTEM);
  const rows = view.all("SELECT post_id, number_id, state, external_id, data FROM post_target WHERE number_id = ? AND state IN ('waiting', 'sending') AND number_id IN (SELECT id FROM seen)", n.id);
  if (rows.some((t) => t.state === 'sending')) no('post-sending');
  for (const t of rows) {
    const d = json(t.data);
    if (!d.scheduled) continue;
    hold(desk, t.post_id, 1);
    try {
      if (!(await cancelThere(desk, t, n))) no('post-held-there');
      view.run("UPDATE post_target SET state = 'failed', error = ?, external_id = NULL, url = NULL, data = ? WHERE post_id = ? AND number_id = ? AND number_id IN (SELECT id FROM seen)",
        'Taken back from the service: this account was removed from Inbox.', d.media ? JSON.stringify({ media: d.media }) : null, t.post_id, n.id);
    } finally {
      hold(desk, t.post_id, -1);
    }
    told(desk, t.post_id);
  }
}

/** Write or change a draft. A change voids the approval. → its id */
export async function save(desk, { id = null, body, due = null, targets, source = null }) {
  const view = desk.store.view(SYSTEM);
  const now = desk.now();
  const known = new Set((await accounts(desk)).map((a) => a.id));
  if (new Set(targets.map((t) => t.account)).size !== targets.length || targets.some((t) => !known.has(t.account))) no('post-account');
  if (id) {
    if (started(load(view, id).targets)) no('post-sent');
    await takeBack(desk, id);
  }
  return desk.store.tx(() => {
    const postId = id ?? newId(ID_PREFIX.post);
    if (id) {
      view.run('UPDATE post SET body = ?, due_at = ? WHERE id = ?', body, due, id);
      toDraft(view, id, now);
      view.run('DELETE FROM post_target WHERE post_id = ? AND number_id IN (SELECT id FROM seen)', id);
    } else {
      view.run('INSERT INTO post (id, body, due_at, data, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)', postId, body, due, source ? JSON.stringify({ source }) : null, now, now);
    }
    for (const t of targets) {
      view.run('INSERT INTO post_target (post_id, number_id, body, data) SELECT ?, ?, ?, ? WHERE ? IN (SELECT id FROM seen)', postId, t.account, t.body ?? null, t.media ? JSON.stringify({ media: t.media }) : null, t.account);
    }
    return postId;
  });
}

export async function remove(desk, id) {
  const view = desk.store.view(SYSTEM);
  await takeBack(desk, id);
  const { media } = load(view, id);
  view.run('DELETE FROM post WHERE id = ?', id);
  for (const m of media) fs.rmSync(mediaPath(m.id), { force: true });
  desk.store.audit({ kind: 'post', actor: 'owner', at: desk.now(), detail: { post: id, deleted: true } });
}

/**
 * One piece of a file for a post (the page cannot send raw bytes): pieces in order, each at the size received so far.
 * With `last` the file is checked and becomes the post's media. → { media, done }
 */
export async function addMedia(desk, postId, { media = null, name, type, data, offset, last }) {
  const view = desk.store.view(SYSTEM);
  const was = load(view, postId);
  if (started(was.targets)) no('post-sent');
  if (!TYPES.test(type)) no('post-media-type', 400);
  if (was.media.length >= MEDIA_PER_POST) no('post-media-count');
  const id = media ?? newId(ID_PREFIX.media);
  // An id that is a file of a post already (this one's or another's) takes no more bytes.
  if (!/^a_[A-Za-z0-9_-]{16}$/.test(id) || view.get('SELECT id FROM post_media WHERE id = ?', id)) no('post-upload', 400);
  fs.mkdirSync(postsDir(), { recursive: true, mode: 0o700 });
  // Written at its own name: it is a post's media only once its row is there.
  const file = mediaPath(id);
  const have = media && fs.existsSync(file) ? fs.statSync(file).size : 0;
  const bytes = Buffer.from(data, 'base64');
  if (offset !== have || !bytes.length) no('post-upload', 400);
  if (have + bytes.length > MEDIA_MAX) {
    fs.rmSync(file, { force: true });
    no('too-big', 413);
  }
  fs.writeFileSync(file, bytes, { mode: 0o600, flag: offset ? 'a' : 'w' });
  if (!last) return { media: id, done: false };
  await takeBack(desk, postId);
  const whole = fs.readFileSync(file);
  desk.store.tx(() => {
    view.run('INSERT INTO post_media (id, post_id, position, type, name, size, sha256) VALUES (?, ?, ?, ?, ?, ?, ?)', id, postId, was.media.length, type, name, whole.length, sha256(whole));
    toDraft(view, postId, desk.now());
  });
  return { media: id, done: true };
}

export async function removeMedia(desk, postId, id) {
  const view = desk.store.view(SYSTEM);
  const was = load(view, postId);
  if (!was.media.some((m) => m.id === id)) no('not-found', 404);
  if (started(was.targets)) no('post-sent');
  await takeBack(desk, postId);
  desk.store.tx(() => {
    view.run('DELETE FROM post_media WHERE id = ?', id);
    toDraft(view, postId, desk.now());
  });
  fs.rmSync(mediaPath(id), { force: true });
}

/** Files no post names (an upload that never finished), removed when Desk starts. */
export function dropStrays(desk) {
  let names = [];
  try {
    names = fs.readdirSync(postsDir());
  } catch {
    return;
  }
  const view = desk.store.view(SYSTEM);
  for (const name of names) if (!view.get('SELECT id FROM post_media WHERE id = ?', name)) fs.rmSync(mediaPath(name), { force: true });
}

/**
 * The owner's Approve of what he saw (`hash`). `now`: post it at once (also a missed or failed one again). Targets that
 * posted stay; those the vendor already holds stay; the others wait for the time.
 */
export async function approve(desk, id, { hash, now: atOnce }) {
  const view = desk.store.view(SYSTEM);
  const list = await accounts(desk);
  const at = desk.now();
  desk.store.tx(() => {
    const p = load(view, id);
    if (hash !== contentHash(p.post, p.targets, p.media)) no('post-changed');
    if (!p.targets.length) no('post-account');
    if (p.targets.some((t) => t.state === 'sending')) no('post-sending');
    const open = p.targets.filter((t) => t.state !== 'posted' && !json(t.data).scheduled);
    if (!open.length) no('post-sent');
    for (const t of open) {
      const why = refusal(list.find((a) => a.id === t.number_id), textOf(p.post, t), mediaOf(t, p.media));
      if (why) no(why);
    }
    // A time that has passed is not silently "now": he picks a new one or presses Post now.
    if (!atOnce && p.post.due_at && p.post.due_at < at - 60_000) no('post-time');
    const due = atOnce || !p.post.due_at ? at : p.post.due_at;
    for (const t of open) {
      const own = json(t.data).media;
      view.run("UPDATE post_target SET state = 'waiting', error = NULL, external_id = NULL, url = NULL, tries = 0, data = ? WHERE post_id = ? AND number_id = ? AND number_id IN (SELECT id FROM seen)", own ? JSON.stringify({ media: own }) : null, id, t.number_id);
    }
    const bound = contentHash({ ...p.post, due_at: due }, p.targets, p.media);
    view.run("UPDATE post SET state = 'approved', due_at = ?, text_hash = ?, approved_at = ?, updated_at = ? WHERE id = ?", due, bound, at, at, id);
    desk.store.audit({ kind: 'post', actor: 'owner', at, detail: { post: id, hash: bound, accounts: open.length } });
  });
}
