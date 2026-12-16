// The pages that show a terminal and can open Hoprig's editor for it: a page says so on its terminal socket
// ({ t: "hello", open: true }, web/session.js); an older page never does and is never sent anything. Kept by the
// terminal's lasting key (tmux's session id, the built-in terminal's id: a rename keeps both). The page typed into
// last is the one the person looks at: `code` in a terminal opens the editor there (src/editor/codeopen.mjs).
// A message to a page is a binary frame (the terminal's output is text), so it is never shown as output.

export function termPages() {
  const by = new Map(); // key → Map(ws → last input time)
  return {
    add(key, ws, at = Date.now()) {
      if (!by.has(key)) by.set(key, new Map());
      by.get(key).set(ws, at);
    },
    /** Something was typed on page `ws`. */
    typed(ws, at = Date.now()) {
      for (const m of by.values()) if (m.has(ws)) m.set(ws, at);
    },
    remove(ws) {
      for (const [k, m] of by) {
        m.delete(ws);
        if (!m.size) by.delete(k);
      }
    },
    /** The open page of `key` typed into last, or null. */
    latest(key) {
      const m = by.get(key);
      let best = null;
      let at = -1;
      for (const [ws, t] of m || []) if (ws.readyState === 1 && t > at) [best, at] = [ws, t];
      return best;
    },
    /** Send `msg` to that page as a binary frame: true when it went. */
    send(ws, msg) {
      try {
        ws.send(Buffer.from(JSON.stringify(msg), 'utf8'), { binary: true });
        return true;
      } catch {
        return false;
      }
    },
  };
}

/** The key a terminal is kept by, from its line of backend.list(). */
export const pageKey = (t) => String((t && (t.sid || t.session)) || '');
