// The dry run of a move (POST /api/move/look): what would move and what would stay, as groups, names, counts and sizes.
// Never a value, a hash or the name of a file inside the credentials folder: it is read on a screen. It reads the same
// list the pack uses (bundle.mjs gather), so the page and the bundle can never differ.
import crypto from 'node:crypto';
import { DEFAULT_OPTIONS, gather, totalOf } from './bundle.mjs';
import { MAX_TOTAL } from './parts.mjs';

/** What does NOT move, and why (the second heading of the dry run). Plain words, one line each. */
export const STAYS = Object.freeze([
  { what: 'This computer\'s id, name and Work writer id', why: 'They are this computer\'s own: a copy would make two of one.' },
  { what: 'Transfer keys and the keys you trusted', why: 'Each computer has its own; the new one makes its own.' },
  { what: 'The browsers signed in here', why: 'Each computer has its own sign-ins.' },
  { what: 'Tokens and join secrets of your other computers', why: 'The links are made fresh: the computers follow the new hub by themselves.' },
  { what: 'Tia\'s and the command tokens', why: 'They belong to this computer.' },
  { what: 'The running service, process and run files', why: 'The new computer starts its own.' },
  { what: 'The public address', why: 'It stays bound to this computer\'s tunnel: set it up again on the new one.' },
  { what: 'Project files', why: 'Git and the Workspace page bring them: use Workspace, Get on the new computer.' },
  { what: 'The gateway\'s logs, backups and command token', why: 'They are history; the command token is made again.' },
]);

const sumSize = (files, g) => files.filter((f) => f.g === g).reduce((a, f) => a + f.size, 0);

/**
 * The dry run. `gw`: the gateway adapter (look() → { accounts, combos, keys }); `linkState(label)` → 'online' | 'offline' | null.
 * → the view; `plan` (not for the page): the gathered files.
 */
export async function lookNow({ dir, projects, options = {}, gw = {}, run, linkState = () => null } = {}) {
  const o = { ...DEFAULT_OPTIONS, ...options };
  let gwNow = null;
  if (gw.look) {
    try {
      gwNow = await gw.look();
    } catch {
      gwNow = null;
    }
  }
  const g = await gather({ dir, projects, options: o, gw, run, gwLook: gwNow });
  const f = g.facts;
  if (!f.gateway) gwNow = null;
  const groups = [
    { id: 'settings', title: 'Settings', rows: [{ name: 'Settings', count: f.settings }] },
    { id: 'providers', title: 'Providers', rows: f.providers.map((p) => ({ name: p.name, kind: p.kind })) },
  ];
  if (f.gateway) {
    groups.push({
      id: 'gateway', title: 'Gateway',
      rows: [
        ...(gwNow ? [{ name: 'Accounts', count: gwNow.accounts }, { name: 'Combos', count: gwNow.combos }, { name: 'Keys', count: gwNow.keys }] : []),
        { name: 'Data', count: f.gateway.files, size: f.gateway.size },
      ],
    });
  }
  groups.push(
    { id: 'links', title: 'Links', rows: f.links.map((l) => ({ name: l.label, how: l.via, state: linkState(l.name) || 'unknown', own: l.own })) },
    {
      id: 'records', title: 'Records',
      rows: [
        { name: 'Chats', count: f.chats },
        ...(o.conversations ? [{ name: 'Claude Code conversations', count: f.conversations.count, size: f.conversations.size }] : []),
        { name: 'Schedules', count: f.schedules },
        { name: 'Work history', count: f.work.count, size: f.work.size },
      ],
    },
    { id: 'map', title: 'Workspace map', rows: [{ name: 'Workspace map', count: f.map ? 1 : 0 }] },
  );
  if (o.credentials) groups.push({ id: 'credentials', title: 'Workspace credentials', rows: [{ name: 'Files', count: f.credentials.count }] });
  const total = totalOf(g.files);
  const keys = gwNow ? gwNow.keys : 0;
  const notes = [];
  if (keys > 0) notes.push(`${keys === 1 ? 'A gateway key is' : `${keys} gateway keys are`} used by address by anything that is not linked: it must change the address.`);
  if (f.links.some((l) => l.own === false)) notes.push('A computer marked not yours is linked by a code again; it is not taken along.');
  const view = {
    ok: true,
    groups,
    stays: STAYS,
    signIn: { on: o.signIn, files: f.signin.length, words: 'Also move the Claude sign-in (this computer signs out)' },
    advanced: {
      gatewayLogs: { on: o.gatewayLogs, size: f.gateway ? f.gateway.logsSize : 0 },
      conversations: { on: o.conversations, count: f.conversations.count },
      credentials: { on: o.credentials, count: f.credentials.count },
    },
    total,
    limit: MAX_TOTAL,
    tooBig: total > MAX_TOTAL,
    ...(total > MAX_TOTAL ? { tooBigWords: 'This is more than a move carries (2 GB): leave the conversations or the gateway logs out.' } : {}),
    notes,
    skipped: g.skipped,
    // A link or a special file was left out of a folder: counted, never named.
  };
  const seen = crypto.createHash('sha256').update(JSON.stringify({ groups: view.groups, o, total })).digest('hex').slice(0, 16);
  return { view: { ...view, seen }, plan: g, gwNow };
}
