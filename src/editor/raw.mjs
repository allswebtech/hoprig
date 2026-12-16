// GET /api/code/raw?root&path&download: a file's bytes for the editor, streamed (never read whole). A picture or a PDF
// is shown in place when its first bytes are one (kinds.mjs), so the page shows it with the browser's own <img> or
// PDF viewer; anything else, and anything with download=1, is an attachment. Never a page of this site: no type
// guessing (nosniff), and a picture in a sandbox with nothing allowed. Every path is checked by paths.mjs.
import fs from 'node:fs';
import path from 'node:path';
import { fsError } from './files.mjs';
import { HEAD_BYTES, kindOf } from './kinds.mjs';
import { disposition } from './manage.mjs';
import { fail, resolveIn } from './paths.mjs';

/** Send the file `rel` of the opened folder `root` into `res`. Resolves when it is sent. */
export async function sendRaw(root, rel, roots, res, { download = false } = {}) {
  const at = resolveIn(root, rel, roots);
  let fh;
  try {
    fh = await fs.promises.open(at.abs, 'r');
  } catch (e) {
    throw fsError(e);
  }
  let st;
  let kind = null;
  try {
    st = await fh.stat();
    if (!st.isFile()) throw fail(400, 'that is not a file');
    if (!download) {
      const head = Buffer.alloc(HEAD_BYTES);
      const { bytesRead } = await fh.read(head, 0, HEAD_BYTES, 0);
      kind = kindOf(head.subarray(0, bytesRead));
    }
  } catch (e) {
    await fh.close().catch(() => {});
    throw fsError(e);
  }
  const headers = {
    'Content-Type': kind ? kind.type : 'application/octet-stream',
    'Content-Length': String(st.size),
    'Content-Disposition': disposition(path.basename(at.abs), !!kind),
    'X-Content-Type-Options': 'nosniff',
    'Cache-Control': 'no-store',
  };
  // A picture: nothing in it may run. A PDF opens in the browser's own viewer, which a sandbox would block; with
  // nosniff and its type it is never read as a page of this site.
  if (!kind || kind.view === 'image') headers['Content-Security-Policy'] = "sandbox; default-src 'none'";
  else headers['Content-Security-Policy'] = "default-src 'none'; object-src 'self'";
  res.writeHead(200, headers);
  const stream = fh.createReadStream({ start: 0 });
  await new Promise((resolve) => {
    stream.on('error', () => res.destroy());
    res.on('close', () => {
      stream.destroy();
      resolve();
    });
    stream.pipe(res);
  });
}
