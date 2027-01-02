// Add a tool: its files downloaded over https from the address the catalog pins, held to its size and sha256
// (pcsetup/fetchkit.mjs), unpacked where the catalog says so, then the tool's own setup step. All of it happens in
// <dir>.new, which takes the tool's place only when every step worked: a failed or stopped Add leaves what was there.
import fs from 'node:fs';
import path from 'node:path';
import { download } from '../pcsetup/fetchkit.mjs';
import { freeBytes, unpackChecked } from '../pcsetup/unpack.mjs';
import { filesFor, sizeOf, toolDir } from './store.mjs';

/**
 * @param {object} tool              a catalog entry
 * @param {object} o
 * @param {Function} [o.get]         a stand-in getter for download() (tests)
 * @param {Function} [o.setup]       the tool module's install({ dir, signal, exec }), when the entry has setup: true
 * @param {Function} o.exec          job.mjs exec, for setup
 * @param {AbortSignal} o.signal
 * @param {(done: number, total: number) => void} [o.onProgress]
 * @returns {Promise<{version: string, bytes: number}>}
 */
export async function addTool(tool, { get, setup, exec, signal, onProgress = () => {} }) {
  const dir = toolDir(tool.id);
  const stage = `${dir}.new`;
  fs.rmSync(stage, { recursive: true, force: true });
  fs.mkdirSync(stage, { recursive: true, mode: 0o700 });
  try {
    const files = filesFor(tool);
    const total = files.reduce((n, f) => n + f.size, 0);
    const need = total + files.reduce((n, f) => n + (f.unpack?.most || 0), 0);
    const free = freeBytes(stage);
    if (free !== null && need > free) throw new Error(`There is not enough room on the disk: it needs ${Math.ceil(need / 1e6)} MB.`);
    let before = 0;
    for (const f of files) {
      const file = path.join(stage, f.name);
      const { hostname } = new URL(f.url);
      await download(f.url, { host: hostname, redirectHosts: f.redirectHosts || [], ceiling: f.size, size: f.size, checksum: { type: 'sha256', hex: f.sha256 }, file, signal, ...(get ? { get } : {}), onProgress: (bytes) => onProgress(before + bytes, total) });
      before += f.size;
      if (f.unpack) {
        const into = path.join(stage, `${f.name}.unpacking`);
        fs.mkdirSync(into);
        const top = await unpackChecked(file, f.unpack.kind === 'zip' ? 'zip' : 'tar.xz', into, f.unpack.top, { signal, most: f.unpack.most });
        fs.renameSync(top, path.join(stage, f.unpack.top));
        fs.rmSync(into, { recursive: true, force: true });
        fs.rmSync(file);
      } else if (f.executable) fs.chmodSync(file, 0o700);
    }
    if (setup) await setup({ dir: stage, signal, exec });
    signal?.throwIfAborted();
    const done = { version: tool.version, bytes: sizeOf(stage) };
    fs.writeFileSync(path.join(stage, 'installed.json'), `${JSON.stringify(done)}\n`, { mode: 0o600 });
    fs.rmSync(dir, { recursive: true, force: true });
    fs.renameSync(stage, dir);
    return done;
  } finally {
    fs.rmSync(stage, { recursive: true, force: true });
  }
}
