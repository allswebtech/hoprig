// Drafts by themselves: on the owner's own schedule a feed (RSS or Atom, a project's releases page as Atom) is read,
// and each new entry becomes a draft post that waits for his Approve as a card. Nothing here posts. What a feed says is
// data: it is only ever the words of a draft he reads. Only node: imports and Desk's own modules.
import { lastSlot, nextSlot } from '../../automation/schedules.mjs';
import { outsideUrl } from '../social/http.mjs';
import { SYSTEM } from '../store.mjs';
import { accounts, json, save, told } from './posts.mjs';

const SOURCES_KEY = 'posts-sources';
const JOB = 'posts:feed';
const MAX_BYTES = 1024 * 1024;
const NEW_MAX = 3;
const SEEN_MAX = 200;

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
const decode = (s) => s.replace(/&(#x?[0-9a-f]{1,6}|[a-z]{2,6});/gi, (all, e) => {
  if (e[0] !== '#') return ENTITIES[e.toLowerCase()] ?? all;
  const n = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : Number(e.slice(1));
  return n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : all;
});
const plain = (s) => decode(decode(String(s ?? '').replace(/^<!\[CDATA\[|\]\]>$/g, '')).replace(/<[^>]{0,2000}>/g, ' ')).replace(/[\u0000-\u001f\u007f\s]+/g, ' ').trim();
const tag = (block, name) => {
  const open = block.search(new RegExp(`<${name}[\\s>]`, 'i'));
  if (open < 0) return '';
  const from = block.indexOf('>', open) + 1;
  const to = block.toLowerCase().indexOf(`</${name}>`, from);
  return to < 0 ? '' : block.slice(from, to).trim();
};

/** The entries of an RSS or Atom document, as it lists them: [{ id, title, text, url }]. */
export function entries(xml) {
  const kind = /<entry[\s>]/i.test(xml) ? 'entry' : 'item';
  return String(xml).split(new RegExp(`<${kind}[\\s>]`, 'i')).slice(1, 51).map((block) => {
    const link = plain(tag(block, 'link')) || decode(/<link\b[^>]{0,500}?href="([^"]{1,2000})"/i.exec(block)?.[1] ?? '');
    const url = /^https?:\/\/\S+$/.test(link) ? link : '';
    const title = plain(tag(block, 'title'));
    return { id: plain(tag(block, 'guid') || tag(block, 'id')) || url || title, title, text: plain(tag(block, 'description') || tag(block, 'summary') || tag(block, 'content')), url };
  }).filter((e) => e.id && (e.title || e.text));
}

/** A draft's words from an entry, inside `max` characters: the title, as much of the text as fits, the link. */
export function draftText(entry, max) {
  const url = entry.url && [...entry.url].length + 2 < max ? entry.url : '';
  const room = max - (url ? [...url].length + 2 : 0);
  let body = [entry.title, entry.text.startsWith(entry.title) ? entry.text.slice(entry.title.length).trim() : entry.text].filter(Boolean).join('\n\n');
  const chars = [...body];
  const cap = Math.min(room, 600);
  if (chars.length > cap) body = `${chars.slice(0, Math.max(0, cap - 1)).join('').trimEnd()}…`;
  return [body, url].filter(Boolean).join('\n\n');
}

export // The owner names the first address; where it redirects is the other side's word, so each step must be an outside https
// address: never this computer, a private name or plain http.
const REDIRECT_MAX = 5;
export async function readFeed(url) {
  const options = { redirect: 'manual', signal: AbortSignal.timeout(15_000), headers: { accept: 'application/atom+xml, application/rss+xml, application/xml, text/xml' } };
  let res = await fetch(url, options);
  for (let hop = 0; res.status >= 300 && res.status < 400; hop += 1) {
    const to = res.headers.get('location');
    url = to && hop < REDIRECT_MAX ? outsideUrl(new URL(to, url).href)?.href : null;
    if (!url) throw new Error('not a feed');
    res = await fetch(url, options);
  }
  if (!res.ok) throw new Error('not a feed');
  const chunks = [];
  let size = 0;
  for await (const chunk of res.body) {
    size += chunk.length;
    if (size > MAX_BYTES) break;
    chunks.push(chunk);
  }
  return entries(Buffer.concat(chunks).toString('utf8'));
}

export const readSources = (desk) => json(desk.store.view(SYSTEM).get('SELECT value FROM setting WHERE key = ?', SOURCES_KEY)?.value, []);
export function writeSources(desk, sources) {
  desk.store.view(SYSTEM).run('INSERT INTO setting (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value', SOURCES_KEY, JSON.stringify(sources));
}

export function makeFeed(desk) {
  let running = null;

  /** Read one source: drafts for what is new (the first time, the newest entry only). → how many drafts */
  const readOne = async (source) => {
    const found = await (desk.parts.readFeed ?? readFeed)(source.url);
    const list = (await accounts(desk)).filter((a) => source.accounts.includes(a.id));
    if (!list.length) return 0;
    const seen = new Set(source.seen ?? []);
    const unseen = found.filter((e) => !seen.has(e.id));
    const fresh = unseen.slice(0, source.seen ? NEW_MAX : 1).reverse();
    const max = Math.min(...list.map((a) => a.textMax));
    for (const e of fresh) await save(desk, { body: draftText(e, max), targets: list.map((a) => ({ account: a.id })), source: source.name });
    source.seen = [...found.map((e) => e.id), ...(source.seen ?? []).filter((id) => !found.some((e) => e.id === id))].slice(0, SEEN_MAX);
    return fresh.length;
  };

  /** Read every source that is due (`all`: every one now), then set the timer. → how many drafts were made */
  const pass = async (all) => {
    let made = 0;
    let failed = 0;
    for (const s of readSources(desk)) {
      const slot = lastSlot(s.when, desk.now());
      if (!all && (slot === null || slot <= (s.ran ?? 0))) continue;
      try {
        made += await readOne(s);
        s.error = null;
      } catch {
        failed += 1;
        s.error = 'The feed could not be read.';
      }
      // Read again: he may have changed the list while the feed was read.
      writeSources(desk, readSources(desk).map((x) => (x.id === s.id && x.url === s.url ? { ...x, seen: s.seen, ran: desk.now(), error: s.error } : x)));
    }
    if (made || failed) told(desk);
    arm();
    return made;
  };

  function arm() {
    let next = Infinity;
    for (const s of readSources(desk)) {
      const last = lastSlot(s.when, desk.now());
      // One slot missed while the computer was off runs at once: a draft late is still only a draft.
      const at = last !== null && last > (s.ran ?? 0) ? desk.now() : nextSlot(s.when, desk.now());
      if (at !== null) next = Math.min(next, at);
    }
    if (next === Infinity) desk.scheduler.remove(JOB);
    else desk.scheduler.once(JOB, next, () => run());
  }

  function run(all = false) {
    running = (running ?? Promise.resolve()).then(() => pass(all)).catch(() => {
      desk.log('desk: a feed draft failed');
      return 0;
    });
    return running;
  }
  return { run, arm };
}
