// Posts: compose once for several accounts, approve, the queue by day and a month calendar, queue times, and drafts made
// from a feed. The owner's only. Loaded when opened.
import { addCalls, addHook, api, callUrl, closeSheet, dayWord, fill, h, icon, iconBtn, S, sheet, dateOf, timeOf, toast, val, WORDS } from '../desk.js';

const CHUNK = 360_000;
const MAX_BYTES = 25 * 1024 * 1024;
/** A weekday's name, 0 = Sunday (3 Jan 2027 was one), in the pages' one date form. */
const dayName = (d) => dateOf(new Date(2027, 0, 3 + d).getTime()).split(' ')[0];
const STATE = { waiting: 'Waiting', sending: 'Sending', posted: 'Posted', failed: 'Failed', missed: 'Missed' };
const ERRORS = {
  'post-account': 'Choose at least one account that is connected.', 'post-empty': 'Write the text first.',
  'post-long': 'The text is too long for one of the accounts.', 'post-media-need': 'One of the accounts needs a picture or a video.',
  'post-media-count': 'Too many files for one of the accounts.', 'post-media-type': 'One of the accounts does not take this kind or size of file.',
  'post-changed': 'The post changed. Read it again, then approve.', 'post-sent': 'It has gone out already.',
  'post-sending': 'It is being sent right now. Try again in a moment.', 'post-held-there': 'The posting service still holds it and did not stop it. Cancel it there first.',
  'post-time': 'That time has passed or is not a time.', 'post-upload': 'The file did not arrive whole. Add it again.',
  'post-feed': 'Give the https address of an RSS or Atom feed.', 'post-key': 'AllsWeb Social did not take that key.',
  'post-vendor': 'AllsWeb Social did not answer. Try again.', 'too-big': 'A file may be up to 25 MB.',
};

let data = { posts: [], accounts: [], slots: [], sources: [] };
let tab = 'queue';
let month = null;
let day = null;
/** The folds he opened: a repaint keeps them open. */
const opened = new Set();

export function setup() {
  addCalls({
    posts: ['GET', '/api/posts'], 'posts-save': ['POST', '/api/posts/save'], 'posts-approve': ['POST', '/api/posts/:post/approve'],
    'posts-delete': ['POST', '/api/posts/:post/delete'], 'posts-media-add': ['POST', '/api/posts/:post/media'],
    'posts-media-remove': ['POST', '/api/posts/:post/media/:media/remove'], 'posts-media': ['GET', '/api/posts/media/:media'],
    'posts-slots': ['POST', '/api/posts/slots'], 'posts-sources': ['POST', '/api/posts/sources'],
    'posts-sources-run': ['POST', '/api/posts/sources/run'], 'posts-connect': ['POST', '/api/posts/connect'],
  }, ERRORS);
  addHook('change', (change) => {
    // Not while a sheet is open: his words in it stay.
    if (change.id?.startsWith('q_') && location.hash === '#/posts' && !S.root.querySelector?.('.sheet-back')) paint(S.panes.pagePane).catch(() => {});
  });
}

const when = (ms) => `${dayWord(ms)}, ${timeOf(ms)}`;
const account = (id) => data.accounts.find((a) => a.id === id);
const accountName = (id) => account(id)?.label ?? 'A removed account';
const length = (text) => [...text].length;
/** A time as a datetime-local field takes it: this computer's clock, YYYY-MM-DDTHH:MM. */
const localValue = (ms) => (ms ? new Date(ms - new Date(ms).getTimezoneOffset() * 60_000).toISOString().slice(0, 16) : '');
const dayKey = (ms) => localValue(ms).slice(0, 10);

/** The first queue time after now that no post has. */
export function nextFree(slots, posts, now = Date.now()) {
  const taken = new Set(posts.filter((p) => p.due && p.state !== 'done').map((p) => localValue(p.due)));
  const today = new Date(now);
  for (let i = 0; i < 60; i += 1) {
    for (const slot of slots) {
      const [hh, mm] = slot.split(':').map(Number);
      const t = new Date(today.getFullYear(), today.getMonth(), today.getDate() + i, hh, mm).getTime();
      if (t > now + 60_000 && !taken.has(localValue(t))) return t;
    }
  }
  return null;
}

// ---------- the page ----------
export async function paint(pane) {
  data = await api('posts');
  draw(pane);
}

function draw(pane) {
  const seg = (id, label) => h('button.seg', { type: 'button', 'aria-pressed': String(tab === id), onclick: () => ((tab = id), draw(pane)) }, label);
  const fold = (title, ...kids) => h('details.fold.panel', { open: opened.has(title), ontoggle: (e) => (e.target.open ? opened.add(title) : opened.delete(title)) }, h('summary.fold-head', title), h('div.fold-body.stack', ...kids));
  fill(pane,
    h('header.top', h('a.btn.icon.back', { href: '#/', 'aria-label': WORDS.app, title: WORDS.app }, icon('back')), h('h1.top-title', 'Posts'),
      data.accounts.length ? h('div.top-right', h('button.btn.primary.small', { type: 'button', onclick: () => editor(null) }, 'New post')) : null),
    h('div.page-body',
      data.accounts.length ? null : h('div.panel.post-empty',
        h('p.sheet-text', 'Connect a social account, then write one post and send it to several networks at the time you choose.'),
        h('button.btn.primary', { type: 'button', onclick: connectSheet }, 'Connect AllsWeb Social')),
      data.accounts.length || data.posts.length ? h('div.segs', { role: 'group', 'aria-label': 'View' }, seg('queue', 'Queue'), seg('calendar', 'Calendar'), seg('done', 'Posted')) : null,
      tab === 'calendar' ? calendar(pane) : tab === 'done' ? list(data.posts.filter((p) => p.state === 'done'), 'Nothing posted yet.') : queue(),
      data.accounts.length ? fold('Accounts',
        data.accounts.map((a) => h('div.num-head', h('span.row-name', a.label), h('span.tag', a.via))),
        h('p.muted', 'Remove one under Settings, Numbers. Cancel its scheduled posts first.'),
        h('button.btn', { type: 'button', onclick: connectSheet }, 'Add from AllsWeb Social')) : null,
      data.accounts.length ? fold('Queue times', slotsForm(pane)) : null,
      data.accounts.length ? fold('Drafts from a feed', sources(pane)) : null));
}

const needsHim = (p) => p.targets.some((t) => t.state === 'failed' || t.state === 'missed');
function queue() {
  const open = data.posts.filter((p) => p.state !== 'done');
  const attention = open.filter((p) => p.state === 'approved' && needsHim(p));
  const drafts = open.filter((p) => p.state === 'draft');
  const ahead = open.filter((p) => p.state === 'approved' && !needsHim(p)).sort((a, b) => a.due - b.due);
  if (!open.length) return h('p.muted', data.accounts.length ? 'Nothing waits. Write a new post.' : '');
  const group = (title, posts) => (posts.length ? [h('h2.post-group', title), posts.map(card)] : null);
  const days = [...new Set(ahead.map((p) => dayWord(p.due)))];
  return h('div.stack', group('Needs you', attention), group('Waiting for your approval', drafts), days.map((d) => group(d, ahead.filter((p) => dayWord(p.due) === d))));
}
const list = (posts, none) => (posts.length ? h('div.stack', posts.map(card)) : h('p.muted', none));

function thumbs(post, ids = null) {
  const media = post.media.filter((m) => !ids || ids.includes(m.id));
  return media.length ? h('div.post-thumbs', media.map((m) => (m.type.startsWith('image/')
    ? h('img.post-thumb', { src: callUrl('posts-media', { media: m.id }), alt: m.name })
    : h('a.tag', { href: callUrl('posts-media', { media: m.id }), download: m.name }, m.name)))) : null;
}

/** One post as it will go out: every account's own words and time, and what he can do with it. */
function card(post) {
  const own = post.targets.filter((t) => t.body !== null || t.media !== null);
  const shared = post.targets.filter((t) => t.body === null && t.media === null);
  const sent = post.targets.some((t) => t.state === 'posted' || t.state === 'sending');
  const again = post.targets.some((t) => t.state === 'failed' || t.state === 'missed');
  const past = post.due && post.due < Date.now();
  const status = (t) => [
    h('span.row-name', accountName(t.account)),
    post.state === 'draft' ? null : h(`span.st.st-${t.state === 'posted' ? 'ok' : t.state === 'failed' || t.state === 'missed' ? 'bad' : 'wait'}`, t.atVendor ? 'Scheduled' : STATE[t.state]),
    t.url ? h('a.muted', { href: t.url, target: '_blank', rel: 'noopener noreferrer' }, 'Open') : null,
  ];
  const error = (t) => (t.error ? h('p.sheet-text.warn-box', t.error) : null);
  return h('article.panel.post-card',
    h('div.post-head', h('span.post-when', post.due ? when(post.due) : 'When you approve'), post.source ? h('span.tag', `From ${post.source}`) : null),
    shared.length ? h('div.post-part', shared.map((t) => h('div.num-head', status(t))), h('p.post-text', post.body), thumbs(post), shared.map(error)) : null,
    own.map((t) => h('div.post-part', h('div.num-head', status(t)), h('p.post-text', t.body ?? post.body), thumbs(post, t.media), error(t))),
    post.targets.length ? null : h('p.muted', 'No account chosen.'),
    h('div.post-acts',
      post.state === 'draft' && post.targets.length ? h('button.btn.primary.small', { type: 'button', onclick: () => approve(post, !post.due || past) }, !post.due || past ? 'Approve and post now' : 'Approve') : null,
      post.state === 'draft' && post.due && !past ? h('button.btn.small', { type: 'button', onclick: () => approve(post, true) }, 'Post now') : null,
      post.state === 'approved' && again ? h('button.btn.primary.small', { type: 'button', onclick: () => approve(post, true) }, 'Post now') : null,
      sent ? null : h('button.btn.small', { type: 'button', onclick: () => editor(post) }, 'Edit'),
      h('button.btn.small.ghost', { type: 'button', onclick: () => editor(post, { copy: true }) }, 'Copy'),
      h('button.btn.small.ghost.danger-text', { type: 'button', onclick: () => removeSheet(post) }, 'Delete')));
}

async function approve(post, now) {
  await api('posts-approve', { params: { post: post.id }, body: { hash: post.hash, now } });
  closeSheet();
  toast(now ? 'Approved. It goes out now.' : `Approved for ${when(post.due)}.`);
  await paint(S.panes.pagePane);
}

function removeSheet(post) {
  sheet('Delete this post', h('p.sheet-text', post.state === 'done' || post.targets.some((t) => t.state === 'posted') ? 'It is removed from this list only. What was posted stays on the network.' : 'It is removed and will not be posted.'),
    h('button.btn.danger', { type: 'button', onclick: async () => {
      await api('posts-delete', { params: { post: post.id }, body: {} });
      closeSheet();
      await paint(S.panes.pagePane);
    } }, 'Delete'));
}

// ---------- the composer ----------
const base64 = (bytes) => {
  let s = '';
  for (let i = 0; i < bytes.length; i += 32_768) s += String.fromCharCode(...bytes.subarray(i, i + 32_768));
  return btoa(s);
};
async function upload(postId, file) {
  const bytes = new Uint8Array(await file.arrayBuffer());
  let media = null;
  for (let offset = 0; offset < bytes.length; offset += CHUNK) {
    const part = bytes.subarray(offset, offset + CHUNK);
    media = (await api('posts-media-add', { params: { post: postId }, body: { media, name: file.name.slice(0, 200), type: file.type, data: base64(part), offset, last: offset + part.length >= bytes.length } })).media;
  }
}

function editor(post, { copy = false } = {}) {
  let id = post && !copy ? post.id : null;
  const chosen = new Map((post?.targets ?? []).filter((t) => account(t.account)).map((t) => [t.account, { body: t.body, media: copy ? null : t.media }]));
  if (!post && data.accounts.length === 1) chosen.set(data.accounts[0].id, { body: null, media: null });
  let media = copy ? [] : post?.media ?? [];
  const text = h('textarea.field', { rows: 5, 'aria-label': 'Text', placeholder: 'What do you want to say?', value: post?.body ?? '', oninput: () => counts() });
  const time = h('input.field', { type: 'datetime-local', 'aria-label': 'When', value: localValue(copy ? null : post?.due) });
  const files = h('input.field', { type: 'file', multiple: true, accept: 'image/png,image/jpeg,image/gif,image/webp,video/mp4,video/webm', 'aria-label': 'Add pictures or video' });
  const rows = h('div.stack');
  const have = h('div.post-thumbs');
  let counters = [];
  const counts = () => {
    for (const { el, a, own } of counters) {
      const n = length(own() ?? val(text));
      el.textContent = `${n} / ${a.textMax}`;
      el.className = n > a.textMax ? 'post-count over' : 'post-count';
    }
  };
  const paintMedia = () => fill(have, media.map((m) => h('div.post-media', m.type.startsWith('image/') ? h('img.post-thumb', { src: callUrl('posts-media', { media: m.id }), alt: m.name }) : h('span.tag', m.name),
    iconBtn('x', `Remove ${m.name}`, async () => {
      await api('posts-media-remove', { params: { post: id, media: m.id } });
      media = media.filter((x) => x.id !== m.id);
      paintMedia();
      paintRows();
    }))));
  const paintRows = () => {
    counters = [];
    fill(rows, data.accounts.map((a) => {
      const target = chosen.get(a.id);
      const box = h('input', { type: 'checkbox', checked: !!target, onchange: (e) => {
        if (e.target.checked) chosen.set(a.id, { body: null, media: null });
        else chosen.delete(a.id);
        paintRows();
      } });
      const count = h('span.post-count');
      if (target) counters.push({ el: count, a, own: () => chosen.get(a.id).body });
      const mine = target && target.body !== null
        ? h('textarea.field', { rows: 3, 'aria-label': `Text for ${a.label}`, value: target.body, oninput: (e) => ((target.body = e.target.value), counts()) }) : null;
      const pick = target && media.length > 1 ? h('div.post-pick', media.map((m) => h('label.toggle', h('input', { type: 'checkbox', checked: !target.media || target.media.includes(m.id), onchange: (e) => {
        const next = new Set(target.media ?? media.map((x) => x.id));
        if (e.target.checked) next.add(m.id);
        else next.delete(m.id);
        target.media = next.size === media.length || !next.size ? null : [...next];
        paintRows();
      } }), h('span', m.name)))) : null;
      return h('div.post-account',
        h('div.num-head', h('label.toggle', box, h('span.row-name', a.label)), target ? count : null,
          target ? h('button.btn.small.ghost', { type: 'button', onclick: () => ((target.body = target.body === null ? val(text) : null), paintRows()) }, target.body === null ? 'Own text' : 'Use the same text') : null),
        mine, pick);
    }));
    counts();
  };
  const save = async (then) => {
    const picked = [...(files.files ?? [])];
    if (picked.some((f) => f.size > MAX_BYTES)) return toast(ERRORS['too-big']);
    const at = val(time) ? new Date(val(time)).getTime() : null;
    const targets = [...chosen].map(([a, t]) => ({ account: a, body: t.body, media: t.media ?? [] }));
    const saved = (await api('posts-save', { body: { id, body: val(text), due: at, targets } })).post;
    // Kept, so a second Save after a failed file does not make a second post.
    id = saved.id;
    for (const f of picked) await upload(id, f);
    closeSheet();
    await paint(S.panes.pagePane);
    const fresh = data.posts.find((p) => p.id === id);
    if (then === 'look' && fresh) review(fresh);
    else toast(WORDS.saved);
  };
  paintMedia();
  paintRows();
  sheet(id ? 'Edit post' : 'New post', h('div.stack.post-compose',
    text, have,
    h('label.field-row', h('span.field-label', 'Pictures or video'), files),
    h('fieldset.field-row', h('legend.field-label', 'Accounts'), rows),
    h('label.field-row', h('span.field-label', 'When'), h('div.copy-row', time,
      data.slots.length ? h('button.btn.small', { type: 'button', onclick: () => (time.value = localValue(nextFree(data.slots, data.posts))) }, 'Next free time') : null)),
    h('p.muted', 'Leave the time empty to post as soon as you approve.'),
    h('div.sheet-acts', h('button.btn.primary', { type: 'button', onclick: () => save('look') }, 'Review'),
      h('button.btn', { type: 'button', onclick: () => save('draft') }, 'Save draft'))));
}

/** The whole post as it will go out, with Approve. */
function review(post) {
  sheet('Review and approve', card(post));
}

// ---------- the calendar ----------
function calendar(pane) {
  const now = new Date();
  month ??= new Date(now.getFullYear(), now.getMonth(), 1);
  const start = (month.getDay() + 6) % 7;
  const total = new Date(month.getFullYear(), month.getMonth() + 1, 0).getDate();
  const byDay = new Map();
  for (const p of data.posts.filter((x) => x.due)) byDay.set(dayKey(p.due), [...(byDay.get(dayKey(p.due)) ?? []), p]);
  const move = (by) => () => ((month = new Date(month.getFullYear(), month.getMonth() + by, 1)), (day = null), draw(pane));
  const cell = (n) => {
    const key = dayKey(new Date(month.getFullYear(), month.getMonth(), n).getTime());
    const posts = byDay.get(key) ?? [];
    return h(`button.post-day${key === dayKey(Date.now()) ? '.today' : ''}`, { type: 'button', 'aria-pressed': String(day === key), 'aria-label': `${n}: ${posts.length} posts`, onclick: () => ((day = key), draw(pane)) },
      h('span', n), posts.length ? h(`span.post-dot${posts.some(needsHim) ? '.bad' : ''}`, posts.length) : null);
  };
  return h('div.stack',
    h('div.post-month', h('button.btn.small', { type: 'button', onclick: move(-1) }, 'Earlier'), h('strong', `${dateOf(month.getTime(), month.getTime(), { weekday: false }).split(' ')[1]} ${month.getFullYear()}`), h('button.btn.small', { type: 'button', onclick: move(1) }, 'Later')),
    h('div.post-cal', [1, 2, 3, 4, 5, 6, 0].map((d) => h('span.post-dow', dayName(d))), Array.from({ length: start }, () => h('span')), Array.from({ length: total }, (_, i) => cell(i + 1))),
    day ? list(byDay.get(day) ?? [], 'Nothing on this day.') : null);
}

// ---------- queue times and feeds ----------
function slotsForm(pane) {
  const input = h('input.field', { type: 'text', value: data.slots.join(', '), placeholder: '10:00, 18:00', 'aria-label': 'Queue times' });
  return h('form.stack', { onsubmit: async () => {
    const slots = val(input).split(/[,\s]+/).filter(Boolean).map((s) => s.padStart(5, '0'));
    await api('posts-slots', { body: { slots } });
    toast(WORDS.saved);
    await paint(pane);
  } }, h('p.muted', 'The times of day "Next free time" fills, on this computer\'s clock.'), input, h('button.btn', { type: 'submit' }, 'Save times'));
}

const plain = ({ id, name, url, accounts, when: at }) => ({ id, name, url, accounts, when: at });
function sources(pane) {
  const keep = async (next) => {
    await api('posts-sources', { body: { sources: next } });
    closeSheet();
    await paint(pane);
  };
  return [
    h('p.muted', 'New entries of a feed, such as a releases page (…/releases.atom), become drafts for you to approve. Nothing is posted by itself.'),
    data.sources.map((s) => h('div.post-account',
      h('div.num-head', h('span.row-name', s.name), h('span.muted', `${s.when.kind === 'daily' ? 'Daily' : s.when.days.map(dayName).join(', ')} at ${s.when.time}`),
        h('button.btn.small.ghost.danger-text', { type: 'button', onclick: () => keep(data.sources.filter((x) => x.id !== s.id).map(plain)) }, 'Remove')),
      s.error ? h('p.sheet-text.warn-box', s.error) : null)),
    h('div.acts',
      h('button.btn', { type: 'button', onclick: () => sourceSheet(keep) }, 'Add a feed'),
      data.sources.length ? h('button.btn', { type: 'button', onclick: async () => {
        const { made } = await api('posts-sources-run', { body: {} });
        toast(made ? `${made} new ${made === 1 ? 'draft' : 'drafts'}.` : 'Nothing new.');
        await paint(pane);
      } }, 'Check now') : null),
  ];
}
function sourceSheet(keep) {
  const url = h('input.field', { type: 'url', required: true, placeholder: 'https://', 'aria-label': 'Feed address' });
  const name = h('input.field', { type: 'text', maxLength: 60, 'aria-label': 'Name' });
  const time = h('input.field', { type: 'time', value: '10:00', required: true, 'aria-label': 'Time' });
  const days = new Set();
  const to = new Set(data.accounts.map((a) => a.id));
  const check = (set, value, label) => h('label.toggle', h('input', { type: 'checkbox', checked: set.has(value), onchange: (e) => (e.target.checked ? set.add(value) : set.delete(value)) }), h('span', label));
  sheet('Add a feed', h('form.stack', { onsubmit: () => keep([...data.sources.map(plain), {
    id: null, name: val(name), url: val(url).trim(), accounts: [...to], when: { kind: days.size ? 'weekly' : 'daily', time: val(time), days: [...days] },
  }]) },
  h('label.field-row', h('span.field-label', 'Feed address'), url), h('label.field-row', h('span.field-label', 'Name'), name),
  h('label.field-row', h('span.field-label', 'Read it at'), time),
  h('fieldset.field-row', h('legend.field-label', 'Only on these days (none: every day)'), h('div.post-pick', [1, 2, 3, 4, 5, 6, 0].map((d) => check(days, d, dayName(d))))),
  h('fieldset.field-row', h('legend.field-label', 'Drafts for'), data.accounts.map((a) => check(to, a.id, a.label))),
  h('button.btn.primary', { type: 'submit' }, 'Add feed')));
}

// ---------- connect ----------
function connectSheet() {
  const key = h('input.field', { type: 'password', autocomplete: 'off', required: true, 'aria-label': 'AllsWeb Social key' });
  const found = h('div.stack');
  const add = new Set();
  const send = async () => api('posts-connect', { body: { key: val(key).trim(), add: [...add] } });
  sheet('Connect AllsWeb Social', h('form.stack', { onsubmit: async () => {
    const { accounts } = await send();
    for (const a of accounts) add.add(a.external);
    fill(found,
      accounts.length ? accounts.map((a) => h('label.toggle', h('input', { type: 'checkbox', checked: true, onchange: (e) => (e.target.checked ? add.add(a.external) : add.delete(a.external)) }), h('span', `${a.network}: ${a.handle}`)))
        : h('p.sheet-text', 'This key reaches no account yet. Connect one on allsweb.com first.'),
      accounts.length ? h('button.btn.primary', { type: 'button', onclick: async () => {
        await send();
        closeSheet();
        toast('Added.');
        await paint(S.panes.pagePane);
      } }, 'Add these accounts') : null);
  } },
  h('p.sheet-text', 'Make a key with social.read, social.write and social.publish at allsweb.com/dashboard/api-tokens. It is kept on this computer only.'),
  h('label.field-row', h('span.field-label', 'Key'), key),
  h('button.btn', { type: 'submit' }, 'Show accounts'), found));
}
