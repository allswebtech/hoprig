// The router's log (router.log in the state folder) gets a line for every model request: on a busy computer about a
// megabyte a day, kept for ever before this. It stays under LOG_MAX now: past it, the file becomes router.log.1 (the one
// kept before goes) and a new one begins. That happens when a router is started (ensureRouter, before the child gets the
// file for its output) and while one runs (routerMain's writer). A file that cannot be renamed (Windows, while another
// program has it open) is left as it is and tried again a LOG_MAX later. The router's own output (its start line, a
// crash) goes on into the file that was router.log when it started: after a roll-over while it runs, router.log.1.
import fs from 'node:fs';

export const LOG_MAX = 8 * 1024 * 1024;

const rename = (file) => {
  try {
    fs.renameSync(file, `${file}.1`);
    return true;
  } catch {
    return false;
  }
};

/** `file` past `max` bytes becomes `<file>.1` (the old one goes). Never throws: true when it rolled over. */
export function rollLog(file, max = LOG_MAX) {
  try {
    if (fs.statSync(file).size < max) return false;
  } catch {
    return false;
  }
  return rename(file);
}

/** A writer of whole lines to `file` (appended, mode 600) that rolls the file over (rollLog) once it passes `max`. */
export function rollingLog(file, max = LOG_MAX) {
  rollLog(file, max);
  let size = 0;
  try {
    size = fs.statSync(file).size;
  } catch { /* a new file */ }
  // Opened at once (not by the stream, later): a roll-over in the same tick finds the file to rename.
  const open = () => {
    const s = fs.createWriteStream(file, { fd: fs.openSync(file, 'a', 0o600) });
    s.on('error', () => {}); // a log that cannot be written never ends the router
    return s;
  };
  let out = open();
  const write = (line) => {
    const text = `${line}\n`;
    size += Buffer.byteLength(text);
    out.write(text);
    if (size < max) return;
    size = 0; // also when it cannot roll now: tried again a LOG_MAX later
    if (!rename(file)) return; // by its own count: what is still on its way to the disk goes into the renamed file
    try {
      const old = out;
      out = open();
      old.end();
    } catch { /* goes on in the renamed file */ }
  };
  write.close = () => new Promise((resolve) => out.end(resolve));
  return write;
}

/**
 * A log another program has open to append to (the gateway's output, which its service writes: addons/<id>.log) cannot
 * be renamed away: it would go on writing into the renamed file. Past `max` its content is copied to `<file>.1` and the
 * file is emptied in place; the program's next line starts it again. Never throws: true when it was trimmed.
 */
export function trimInPlace(file, max = LOG_MAX) {
  try {
    if (fs.statSync(file).size < max) return false;
    try {
      fs.copyFileSync(file, `${file}.1`);
    } catch (e) {
      // Windows' CopyFile refuses a file another program has open for writing (EBUSY): read it through a handle of our own.
      if (process.platform !== 'win32') throw e;
      fs.writeFileSync(`${file}.1`, fs.readFileSync(file), { mode: 0o600 });
    }
    fs.truncateSync(file, 0);
    return true;
  } catch {
    return false;
  }
}
