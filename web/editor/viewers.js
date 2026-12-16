// What the editor shows for a file that is not text to edit, with what the browser does by itself: a picture as an
// <img>, a PDF in the browser's own viewer (a frame), a Markdown file's preview with the page's own renderer
// (mdtext.js, every piece set as text). Their bytes come from the editor's raw route (src/editor/raw.mjs), streamed, and
// shown only when the server finds the bytes are a picture or a PDF. Loaded the first time such a file is opened.
import { at, h, url } from '../lib.js';
import { icon } from '../icons.js';
import { mdView, webUrl } from '../mdtext.js';
import { PICTURE_NAME } from './tabs.js';

/** The address of a file's bytes in the opened folder: shown in place, or (download) as an attachment. */
export const rawUrl = (m, root, rel, download = false) =>
  url(at(m, `/api/code/raw?${new URLSearchParams({ root, path: rel, ...(download ? { download: '1' } : {}) })}`));

const base = (p) => p.split('/').pop();

/** A Download button for `rel`. */
export const downloadButton = (m, root, rel) =>
  h('a.btn.secondary.small', { href: rawUrl(m, root, rel, true), download: base(rel) }, icon('download', { size: 16 }), h('span', 'Download'));

/**
 * The view of a picture or a PDF: [the view, a line with its name and Download]. `onFail()`: the browser could not show
 * it (the bytes are no picture after all): the tab says it cannot be shown here.
 */
export function mediaView(kind, { machine, root, path, onFail }) {
  const src = rawUrl(machine, root, path);
  const view = kind === 'image'
    ? h('img.ed-img', { src, alt: base(path), decoding: 'async', onerror: () => onFail && onFail() })
    : h('iframe.ed-pdf', { src, title: base(path) });
  return [h('div.ed-view', { 'data-kind': kind }, view), h('div.ed-view-tools', h('span.muted', base(path)), downloadButton(machine, root, path))];
}

/** A path relative to the Markdown file's folder `dir`, inside the opened folder; null when it goes out of it. */
export function inFolder(dir, rel) {
  const parts = dir ? dir.split('/') : [];
  for (const s of String(rel).split(/[?#]/)[0].split('/')) {
    if (!s || s === '.') continue;
    if (s === '..') {
      if (!parts.length) return null;
      parts.pop();
    } else parts.push(s);
  }
  return parts.length ? parts.join('/') : null;
}

/**
 * The preview of Markdown `text` of the file `path`: headings, lists, tables, code, web links (a new tab), pictures of
 * the opened folder, and links to its files as buttons that open them (`openFile(rel)`).
 */
export function markdownView(text, { machine, root, path, openFile }) {
  const dir = path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '';
  const onImage = (src, words) => {
    // A picture from the web is not loaded (a link with its words instead); a link to a file that is no picture is
    // onLink's.
    if (webUrl(src) || !PICTURE_NAME.test(String(src).split(/[?#]/)[0])) return null;
    const rel = inFolder(dir, src);
    return rel ? h('img.ed-mdimg', { src: rawUrl(machine, root, rel), alt: words || base(rel), loading: 'lazy' }) : null;
  };
  const onLink = (href, words) => {
    const rel = inFolder(dir, href);
    return rel ? h('button.ed-mdlink', { type: 'button', title: rel, onclick: () => openFile(rel) }, words) : null;
  };
  return h('div.ed-mdview', mdView(text, { rich: true, onImage, onLink }));
}
