// What the memory watch knows (src/server/memwatch.mjs), in plain words: the notice of a session whose program the
// computer ended for lack of memory, and Home's line while memory is short or after such an end. Nothing here stops
// anything: a line says what happened and opens the session.
import { icon } from './icons.js';
import { bytes, fill, h, link } from './lib.js';

const at = (ms) => new Date(ms).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

/** The notice on a session (its card's `oom`: { name, size, at }). */
const WHY = {
  session: 'this session used all the memory Hoprig lets one session use, so that the others keep theirs',
  all: 'the sessions together used all the memory Hoprig gives them, so that the dashboard and the gateway keep theirs',
};
export const noticeWords = (n) => `A program of this session was ended${WHY[n.limit] ? `: ${WHY[n.limit]}` : ' by the computer: it ran out of memory'}. ${n.name}, ${bytes(n.size)}, at ${at(n.at)}.`;

/** The notice as a banner, or null. `cls`: the page's own banner class. */
export function oomNotice(s, cls = 'div.banner.warn.oom-notice') {
  return s && s.oom && s.oom.name ? h(cls, { role: 'status' }, icon('alert', { size: 18 }), h('span', noticeWords(s.oom))) : null;
}

const cardOf = (m, name) => (m.sessions || []).find((s) => s.name === name) || null;
const nameOf = (m, name) => {
  const c = cardOf(m, name);
  return (c && (c.display || c.name)) || name;
};
/** Where Open leads for session `name` of computer `m`: its chat, or its terminal. */
const openOf = (m, name) => {
  const c = cardOf(m, name);
  if (!c) return null;
  return c.kind === 'chat' && c.chatId ? link(`#/chat/${c.chatId}`, m.machine) : link(`#/s/${encodeURIComponent(c.name)}`, m.machine);
};

/** Home's sentences for one computer's `memory` → { lines: [text], open: href or null }, or null. */
export function memoryWords(m, multi = false) {
  const v = m && m.memory;
  if (!v) return null;
  const lines = [];
  let open = null;
  const ended = Array.isArray(v.ended) ? v.ended[v.ended.length - 1] : null;
  if (ended) {
    const what = ended.name ? `${ended.name} (${bytes(ended.size)})` : 'a program';
    const whose = ended.session ? ` of the session ${nameOf(m, ended.session)}` : '';
    lines.push(`The computer ran out of memory and ended ${what}${whose} at ${at(ended.at)}. Hoprig kept running.`);
    if (ended.session) open = openOf(m, ended.session);
  }
  if (v.short) {
    lines.push(`Memory is short: ${bytes(v.available)} free of ${bytes(v.total)}.${v.largest ? ` The largest program of your sessions is ${v.largest.name} (${bytes(v.largest.size)}), in ${nameOf(m, v.largest.session)}.` : ''}`);
    if (v.largest) open = openOf(m, v.largest.session) || open;
  }
  if (multi && m.machineLabel) lines[0] = `${m.machineLabel}: ${lines[0]}`;
  return { lines, open };
}

/** Home's line for the computers shown, painted into `row` only when it changed (a poll every few seconds). */
export function paintMemory(row, machines, multi = false) {
  const said = (machines || []).map((m) => [m, memoryWords(m, multi)]).filter(([, w]) => w);
  const key = JSON.stringify(said.map(([m, w]) => [m.machine, w]));
  if (row.dataset.key === key) return;
  row.dataset.key = key;
  fill(row, said.map(([, w]) => h('div.banner.warn.memoryline', { role: 'status' }, icon('alert', { size: 18 }),
    h('span', w.lines.map((l) => h('span.memoryline-one', l))),
    w.open ? h('span.banner-actions', h('a.btn.small.secondary', { href: w.open }, 'Open')) : null)));
}
