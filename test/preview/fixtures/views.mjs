// The frozen answers of the Preview routes (P0 of the preview lane): what GET /api/preview/candidates, GET /api/preview
// and GET /api/previews answer, made up. Builder B paints from them; the tests of builders A and C hold their keys.
// Every name is made up (shop, shop-web, shop-admin, shop-app, example.com).
//
// A view keeps every key GET /api/preview had (TODAY_KEYS) and adds: at, name, label, rel, phase, needs, public,
// branch, commit, moved, envKeys, data, signin, standing, hint, idleMinutes, lastVisit.
// public: true for an address on a quick tunnel (anyone who has the link opens it; only the app answers there);
// false on this computer and on his own domain (that one keeps its sign-in).

export const TODAY_KEYS = Object.freeze(['project', 'id', 'state', 'port', 'appKind', 'command', 'guess', 'needCommand', 'asked', 'reason', 'tail', 'again', 'reload', 'restart', 'exit', 'address', 'open', 'need', 'note', 'making', 'kinds', 'checking', 'check', 'frame']);
export const NEW_KEYS = Object.freeze(['at', 'name', 'label', 'rel', 'phase', 'needs', 'public', 'branch', 'commit', 'moved', 'envKeys', 'data', 'signin', 'standing', 'hint', 'idleMinutes', 'lastVisit']);
export const PHASES = Object.freeze(['setup', 'address', 'app', 'answer']);
export const NEED_KINDS = Object.freeze(['setup', 'data', 'stray', 'small']);
export const ROW_KEYS = Object.freeze(['id', 'at', 'name', 'project', 'rel', 'label', 'state', 'address', 'public', 'startedAt', 'lastVisit', 'chat', 'chatTitle', 'reason', 'tail']);

const AT = { web: 'a1b2c3d4e5f6', admin: 'b2c3d4e5f6a1', app: 'c3d4e5f6a1b2' };
export const IDS = Object.freeze(AT);
const T0 = Date.UTC(2026, 11, 4, 10, 0, 0);

/** GET /api/preview/candidates?chat= of a chat in the project shop with three repositories. */
export const CANDIDATES = Object.freeze({
  show: true, project: 'shop', picked: null, standing: false,
  list: [
    { id: AT.web, name: 'shop-web', rel: 'code/shop-web', kind: 'next', label: 'Next.js', mobile: false, state: 'none', branch: 'main' },
    { id: AT.admin, name: 'shop-admin', rel: 'code/shop-admin', kind: 'vite', label: 'Vite', mobile: false, state: 'running', branch: 'feature-orders' },
    { id: AT.app, name: 'shop-app', rel: 'code/shop-app', kind: 'flutter', label: 'Flutter app', mobile: true, state: 'stopped', branch: 'main' },
  ],
});
/** The same with nothing that can be previewed: the button is hidden. */
export const CANDIDATES_NONE = Object.freeze({ show: false, project: 'shop', picked: null, standing: false, list: [] });

const today = {
  project: 'shop-web', id: AT.web, state: 'none', port: null, appKind: null, command: null, guess: 'npm run dev -- -p {port} -H 127.0.0.1',
  needCommand: false, asked: null, reason: null, tail: [], again: false, reload: null, restart: null, exit: null,
  address: null, open: null, need: null, note: null, making: false, kinds: [], checking: 0, check: null, frame: null,
};
const more = {
  at: AT.web, name: 'shop-web', label: 'Next.js', rel: 'code/shop-web', phase: null, needs: [], public: false,
  branch: 'main', commit: '3f2a1bc', moved: null, envKeys: ['SITE_URL'], data: { kind: 'none', name: null, say: 'DATA_NONE' },
  signin: null, standing: false, hint: null, idleMinutes: 120, lastVisit: null,
};
const base = { ...today, ...more };
const starting = (phase, seconds) => ({ ...base, state: 'starting', port: 7440, appKind: 'next', command: 'npm run dev -- -p 7440 -H 127.0.0.1', phase, seconds, about: null });
const LINK = 'https://quiet-fox-example.trycloudflare.com';

/** GET /api/preview: one view per state and phase. No view before `live` has an address, open or code. */
export const VIEWS = Object.freeze({
  none: base,
  setup: { ...starting('setup', 4), tail: ['added 212 packages in 9s'] },
  address: starting('address', 11),
  app: starting('app', 19),
  answer: starting('answer', 27),
  live: { ...base, state: 'running', port: 7440, appKind: 'next', command: 'npm run dev -- -p 7440 -H 127.0.0.1', phase: null, address: `${LINK}/`, open: `${LINK}/`, public: true, lastVisit: T0 + 60_000 },
  liveHere: { ...base, state: 'running', port: 7440, appKind: 'next', command: 'npm run dev -- -p 7440 -H 127.0.0.1', address: 'http://127.0.0.1:7441/', open: `/preview/go/${AT.web}-l`, public: false, envKeys: [] , idleMinutes: 0 },
  liveDomain: { ...base, state: 'running', port: 7440, appKind: 'next', command: 'npm run dev -- -p 7440 -H 127.0.0.1', address: 'https://shop-web.preview.example.com/', open: `/preview/go/${AT.web}`, public: false , idleMinutes: 0 },
  failed: { ...base, state: 'failed', port: 7440, appKind: 'next', reason: 'The address did not answer within 90 s.', tail: ['2026-12-04T10:01:30Z ERR failed to connect to the edge', 'ready - started server on 127.0.0.1:7440'] },
  stopped: { ...base, state: 'stopped', reason: 'Stopped after 2 hours without a visit.' },
  moved: { ...base, state: 'running', port: 7440, address: `${LINK}/`, open: `${LINK}/`, public: true, moved: { was: 'main', now: 'feature-orders' } },
  hint: { ...base, state: 'running', port: 7440, address: `${LINK}/`, open: `${LINK}/`, public: true, hint: { to: 'http://localhost:3000/account' } },
});

/** A start that asks first: the view's `needs`, one per kind; answered by `ok: [kinds]` on the next press. */
export const NEEDS = Object.freeze({
  setup: { kind: 'setup', rel: 'code/shop-web', steps: ['npm ci'] },
  data: { kind: 'data', say: 'DATA_OWN', name: 'shop_preview', steps: ['npm run db:seed'] },
  stray: { kind: 'stray', name: 'node', pid: 4242, port: 3000 },
  small: { kind: 'small', cpus: 4, other: 'shop-admin' },
});
export const NEED_VIEWS = Object.freeze(Object.fromEntries(Object.entries(NEEDS).map(([k, n]) => [k, { ...base, needs: [n] }])));

/** POST /api/preview/phone: what the QR code opens (a public unit: the link itself). */
export const PHONE = Object.freeze({ url: `${LINK}/`, until: null });

/** GET /api/previews: every unit of this computer, whatever chat started it (also a chat that is gone). */
export const ALL = Object.freeze({
  list: [
    { id: AT.web, at: AT.web, name: 'shop-web', project: 'shop', rel: 'code/shop-web', label: 'Next.js', state: 'running', address: `${LINK}/`, public: true, startedAt: T0, lastVisit: T0 + 60_000, chat: 'c_made_up_1', chatTitle: 'Orders page', reason: null, tail: [] },
    { id: AT.admin, at: AT.admin, name: 'shop-admin', project: 'shop', rel: 'code/shop-admin', label: 'Vite', state: 'starting', address: null, public: false, startedAt: T0 + 120_000, lastVisit: null, chat: null, chatTitle: null, reason: null, tail: [] },
    { id: AT.app, at: AT.app, name: 'shop-app', project: 'shop', rel: 'code/shop-app', label: 'Flutter app', state: 'failed', address: null, public: false, startedAt: T0 - 3_600_000, lastVisit: null, chat: 'c_made_up_2', chatTitle: 'Sign-in screen', reason: 'Nothing answered on port 7442 within 3 minutes.', tail: ['Launching lib/main.dart on Web Server in debug mode...'] },
  ],
});
export const ALL_NONE = Object.freeze({ list: [] });
