// Bring into project: a chat on a branch of its own puts its commits into the project folder, on this computer and
// without GitHub (src/chat/bring.mjs does the git steps). One press asks the server what it would do, one sheet asks
// the owner, the note after it says what was brought, with Undo. When something blocks, nothing changes and one
// sentence says what; where the chat can mend it (commit its changes, settle a clash) one press sends it that message.
import { api, confirmSheet, errorWords, toast } from '../lib.js';

export const BRING_LABEL = 'Bring into project';
export const BRING_SAID = 'Put this branch\'s commits into your project folder. Nothing is pushed.';
const commits = (n) => `${n} commit${n === 1 ? '' : 's'}`;
const short = (sha) => String(sha || '').slice(0, 7);

/** The sheet's words before a bring: what goes where, and that nothing leaves the computer. */
export const bringQuestion = (s) => ({
  title: `Bring ${commits(s.commits)} into ${s.into}?`,
  text: `The work of this chat's branch ${s.branch} goes into ${s.into} in your project folder. Nothing is pushed, and Undo on the note takes it back.`,
});
/** The note after it: what was done, and the commit the project was on before (Undo goes back there). */
export const broughtWords = (r) => `Brought ${commits(r.commits)} into ${r.into}. Nothing was pushed. Before it: ${short(r.before)}.`;

/**
 * The press. o: { A (the chat's API path), send(text) (a message to the chat; null where none can go), done() (the
 * folder changed: draw it again) }.
 */
export async function bringIn({ A, send = null, done = () => {} }) {
  const blocked = async (error, ask) => {
    if (ask && send && (await confirmSheet({ title: 'Not brought in yet', text: error, ok: 'Ask the chat' }))) {
      try {
        await send(ask);
      } catch (err) {
        toast(`The message did not go: ${errorWords(err) || 'try again'}`, { kind: 'error' });
      }
    } else if (!ask || !send) toast(error, { kind: 'error', ms: 10000 });
  };
  let s;
  try {
    s = await api(`${A}/bring`);
  } catch (err) {
    return toast(`Not brought in: ${errorWords(err) || 'try again'}`, { kind: 'error', ms: 8000 });
  }
  if (!s || !s.ok) return blocked((s && s.error) || 'Not brought in.', s && s.ask);
  if (!(await confirmSheet({ ...bringQuestion(s), ok: 'Bring in' }))) return;
  let r;
  try {
    r = await api(`${A}/bring`, { confirm: true });
  } catch (err) {
    return blocked(errorWords(err) || 'Not brought in: try again', err && err.data && err.data.ask);
  }
  done();
  toast(broughtWords(r), { ms: 20000, action: { label: 'Undo', title: `Undo: put ${r.into} back on ${short(r.before)}`, run: async () => {
    try {
      await api(`${A}/bring/undo`, { confirm: true, before: r.before, after: r.after });
      toast(`Taken back: ${r.into} is as it was before.`);
    } catch (err) {
      toast(`Not taken back: ${errorWords(err) || 'try again'}`, { kind: 'error', ms: 10000 });
    }
    done();
  } } });
}
