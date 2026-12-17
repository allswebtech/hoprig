// A picture named in the chat opens in a popup inside Hoprig, over the chat: a Markdown image or a link to a picture
// file in a reply, a `path` of one, a picture path in a tool card, a picture sent with a message. The popup is the
// product's sheet (lib.js openSheet: Escape, a tap outside and Close end it, the focus goes back to the press), the
// picture fitted to the screen, its name, Open in new tab; several pictures of one message step with Previous and Next
// (and the arrow keys).
// A picture a chat names is asked of the chat's own route (GET /api/chats/<id>/picture, src/chat/picture.mjs): behind the
// sign-in, inside what Files may reach or named by the chat itself (a file name only is looked for where the chat read
// or wrote it), a real picture by its content, never as a page. A button outside a chat's timeline asks Files' own
// route (GET /api/files/raw, src/desktop/files.mjs). Both are addresses of this page's site, so they work the same
// through a public link or a domain of the owner's. A picture that cannot be shown says its path and why.
// A picture on the internet is not shown here: the page's policy (src/server/security.mjs) shows pictures of this
// dashboard only, so such a link stays a link that opens in a new tab.
import { api, fill, h, openSheet, toast, url } from '../lib.js';
import { icon } from '../icons.js';
import { withMenu } from '../desktop/menu.js';
import { pathItems, pathSpec } from './pathmenu.js';
import { inFolder } from './words.js';

// The kinds Files sends as a picture (src/editor/manage.mjs PICTURES); any other file is a download there.
export const PICTURE = /\.(png|jpe?g|gif|webp)$/i;

/**
 * The picture file `text` names, { abs, name }, or null: a png, jpeg, gif or webp path, absolute (also C:\ and
 * file://) or relative to the folder `cwd`. An address of a site, a data: text, a way up (..), a path of ~ and a
 * relative path with no folder known are not.
 */
export function imagePath(text, cwd) {
  let t = String(text || '').trim();
  if (/^file:\/\//i.test(t)) {
    try {
      t = decodeURIComponent(new URL(t).pathname).replace(/^\/([A-Za-z]:\/)/, '$1');
    } catch {
      return null;
    }
  } else if (/^[A-Za-z][\w+.-]*:/.test(t) && !/^[A-Za-z]:[\\/]/.test(t)) return null; // an address (https:, data:, …), not C:\
  if (!t || /[\n\r\0]/.test(t) || !PICTURE.test(t) || t.startsWith('~') || /(^|[\\/])\.\.([\\/]|$)/.test(t)) return null;
  const absolute = t.startsWith('/') || /^[A-Za-z]:[\\/]/.test(t);
  let abs = t;
  if (!absolute) {
    const base = String(cwd || '').replace(/[\\/]+$/, '');
    if (!base) return null;
    abs = `${base}/${t.replace(/^\.[\\/]/, '')}`;
  }
  return { abs, name: abs.split(/[\\/]/).pop() };
}

/** The address of a picture file's bytes: Files' route on this page's computer, shown as a picture. */
export const imageSrc = (abs) => url(`/api/files/raw?${new URLSearchParams({ path: abs })}`);

/**
 * The address of the picture `text` names in the chat `chat` (its API path, /api/chats/<id>): the path as the chat said it
 * (relative to its folder, or whole), so the server can look for a file name where the chat read or wrote it.
 */
export function chatImageSrc(chat, text, at) {
  const t = String(text || '').trim();
  const said = /^file:\/\//i.test(t) || t.startsWith('/') || /^[A-Za-z]:[\\/]/.test(t) ? at.abs : t.replace(/^\.[\\/]/, '');
  return url(`${chat}/picture?${new URLSearchParams({ path: said })}`);
}

/**
 * A button that shows the picture `text` names, or null when it names none. `cwd`: the folder, or a function that says
 * it (a reply is drawn before the chat knows its folder: a relative path is read against it when pressed). `shown`:
 * what it says (a text or a node; default `alt`, else the path as typed); `alt`: the picture's words (a Markdown
 * image's), its popup's title. The desktop's file menu (right-click, a long press) is there for a file of the folder.
 */
export function imageButton(text, { cwd = '', alt = '', shown = null } = {}) {
  const asked = () => String((typeof cwd === 'function' ? cwd() : cwd) || '');
  if (!imagePath(text, asked() || '/folder')) return null; // the shape of a picture path, the folder known or not
  const words = String(alt || '').trim();
  const typed = String(text).trim();
  const name = typed.split(/[\\/]/).pop();
  const now = imagePath(text, asked());
  const b = h('button.chat-imgbtn', { type: 'button', title: `Show ${name}`, 'aria-label': `Show the picture ${words || name}`,
    dataset: { imgpath: now ? now.abs : typed, cwd: asked() },
    onclick: () => {
      if (b.picture) void showFrom(b);
      else toast('The folder of this chat is not known yet: try again in a moment');
    } }, icon('image', { size: 14 }), h('span', shown ?? (words || typed)));
  // The folder when it is pressed: the chat's now, or the one tools.js rePaths said later (a card drawn before it).
  const folder = () => asked() || b.dataset.cwd || '';
  Object.defineProperty(b, 'picture', { get: () => {
    const at = imagePath(text, folder());
    // The chat whose timeline holds the button: its own route finds the picture where the chat named it.
    const line = typeof b.closest === 'function' ? b.closest('.chat-timeline') : null;
    const chat = line && line.dataset ? line.dataset.chat : '';
    return at ? { src: chat ? chatImageSrc(chat, text, at) : imageSrc(at.abs), path: at.abs, title: words || at.name, sub: inFolder(at.abs, folder()), alt: words || at.name } : null;
  } });
  withMenu(b, () => {
    const f = folder();
    const spec = pathSpec(text, f);
    return spec ? pathItems(f, spec) : null;
  }, `File ${name}`);
  return b;
}

/** Open the popup at `el` (a picture button or a sent picture's link), with the other pictures of its message. */
export function showFrom(el) {
  const box = typeof el.closest === 'function' ? el.closest('.chat-item') : null;
  const all = box ? [...box.querySelectorAll('.chat-imgbtn, .chat-thumb-link')].filter((x) => x.picture) : [];
  const list = all.includes(el) ? all : [el];
  return openImage(list.map((x) => x.picture), list.indexOf(el));
}

/**
 * The popup of the pictures `pics` ([{ src, title, sub?, alt }]) at `i`. Previous and Next go round; each step is the
 * same sheet said again (openSheet takes its place, the focus still goes back to the first press).
 */
export function openImage(pics, i = 0) {
  const n = pics.length;
  const p = pics[i];
  return openSheet({ title: p.title, subtitle: p.sub || null, wide: true }, (close) => {
    const step = (d) => void openImage(pics, (i + d + n) % n);
    const view = h('div.dfiles-viewer.chat-imgview-box');
    // A picture that cannot be shown has no new tab to open: the popup says why instead.
    const tab = h('a.btn.primary', { href: p.src, target: '_blank', rel: 'noopener noreferrer' }, icon('external', { size: 16 }), h('span', 'Open in new tab'));
    fill(view, h('img.chat-imgview-img', { src: p.src, alt: p.alt || p.title, onerror: () => void whyNot(p, view).then(() => tab.remove()) }));
    const nav = n > 1 ? h('div.chat-imgview-nav',
      h('button.btn.secondary.chat-imgview-step', { type: 'button', 'aria-label': 'Previous picture', title: 'Previous picture', onclick: () => step(-1) }, icon('back', { size: 16 })),
      h('span.chat-imgview-count', `${i + 1} of ${n}`),
      h('button.btn.secondary.chat-imgview-step', { type: 'button', 'aria-label': 'Next picture', title: 'Next picture', autofocus: true, onclick: () => step(1) }, icon('chevronRight', { size: 16 }))) : null;
    return h('div.chat-imgview', {
      onkeydown: (e) => {
        if (n < 2 || (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight')) return;
        e.preventDefault();
        step(e.key === 'ArrowLeft' ? -1 : 1);
      },
    }, view, nav,
    h('div.sheet-actions',
      h('button.btn.secondary', { type: 'button', autofocus: n < 2, onclick: () => close(null) }, 'Close'),
      tab));
  });
}

/**
 * A picture that did not load: the server is asked once more for its answer, and the popup says the path and why
 * (gone, a folder of keys, outside what Files may open and never named by the chat, not a picture, signed out).
 */
export async function whyNot(p, view) {
  let why = '';
  let at = p.path || '';
  try {
    await api(p.src); // answered this time: nothing to say why
  } catch (e) {
    const j = e && e.data;
    why = !e || !e.status ? 'the dashboard did not answer' : j && typeof j.error === 'string' ? j.error : `the server answered ${e.status}`;
    if (j && typeof j.path === 'string' && j.path) at = j.path; // where the server looked
  }
  const where = at && !why.includes(at) ? at : '';
  fill(view, h('div.chat-imgview-why',
    h('p.dapp-note', why ? `This picture could not be shown: ${why}` : 'This picture could not be shown.'),
    where ? h('p.dapp-note.chat-imgview-path', where) : null));
}
