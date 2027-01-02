// What a tool's screen needs to use the server: send a file, start a job, follow it, link its result files.
import { api, url } from '../lib.js';

/** Send `file` to tool `id`. → the name to give as `file` when the job is started. `onProgress(0..1)`. */
export function uploadInput(id, file, onProgress = () => {}) {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest(); // not fetch: it reports how far the upload is
    xhr.open('POST', url(`/api/tools/${encodeURIComponent(id)}/upload`));
    xhr.setRequestHeader('Content-Type', 'application/octet-stream');
    xhr.setRequestHeader('X-File-Name', encodeURIComponent(file.name || 'upload'));
    xhr.upload.onprogress = (e) => e.lengthComputable && onProgress(e.loaded / e.total);
    xhr.onload = () => {
      let body = {};
      try {
        body = JSON.parse(xhr.responseText);
      } catch {
        /* not Hoprig's answer: the status says it */
      }
      if (xhr.status === 200 && body.file) resolve(body.file);
      else reject(new Error(body.error || `The file could not be sent (${xhr.status}).`));
    };
    xhr.onerror = () => reject(new Error('The file could not be sent. Check the connection.'));
    xhr.send(file);
  });
}

export const startJob = (id, options, file) => api(`/api/tools/${id}/run`, { options, ...(file ? { file } : {}) });
export const stopJob = (job) => api(`/api/tools/jobs/${job}/stop`, {});

/**
 * Ask about a job every second until it ends; `onState(job)` at each answer. → the job as it ended, or null when
 * `isAlive()` turned false (the screen was left; the job goes on).
 */
export async function followJob(job, { onState = () => {}, isAlive = () => true, wait = 1000 } = {}) {
  for (;;) {
    const j = await api(`/api/tools/jobs/${job}`);
    if (!isAlive()) return null;
    onState(j);
    if (j.state !== 'waiting' && j.state !== 'running') return j;
    await new Promise((r) => setTimeout(r, wait));
  }
}

/** The address of a result file of a job, and of an added tool's own file (`serve: true` in the catalog). */
export const resultUrl = (job, name) => url(`/api/tools/jobs/${job}/files/${encodeURIComponent(name)}`);
export const toolFileUrl = (tool, name) => url(`/api/tools/${tool.id}/files/${encodeURIComponent(name)}?v=${encodeURIComponent(tool.installed?.version || '')}`);
