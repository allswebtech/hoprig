// Desk's store: one SQLite file (`<state>/desk/desk.sqlite`, src/desk/paths.mjs storeFile) through Node's built-in
// node:sqlite, so Desk needs no native addon. A schema version (PRAGMA user_version) with forward migrations only:
// a file of a newer schema is refused, never changed. WAL when the build has it. Search through FTS5 (trigram: any
// language, Hinglish and Devanagari alike, case-blind) when the build has it, else LIKE.
//
// The person filter: the raw database never leaves this module. Every read and write of Desk's data goes
// through a view of one viewer (store.view(viewer)), and the view's one query function puts the numbers that viewer may
// see in front of the statement as the table `seen`. A statement that touches a table bound to a number and does not
// use `seen` is refused, so a new route cannot forget the filter (a name check: a statement that names `seen` and
// does not use it is not caught; the server's walk of every route as a person who sees nothing is the proof of use). A
// member never reaches the owner's tables (rules, settings, the audit) and never writes the people.
//
// The sign-ins (one-use links, the owner's tickets, the devices) live in a second file in Desk's key folder
// (openSignins, paths.mjs signinFile), so a backup of the store never carries a sign-in.
//
// Only node: imports, so Desk's process loads it under its permissions.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import * as sqlite from 'node:sqlite';
import { channelOf } from './channels/registry.mjs';
import { checkEvent } from './transport.mjs';

export const SCHEMA_VERSION = 2;
export const SIGNIN_VERSION = 1;

/** Desk's own ids: `<prefix>_` and 16 characters of base64url (96 random bits). */
export const newId = (prefix) => `${prefix}_${crypto.randomBytes(12).toString('base64url')}`;
export const ID_PREFIX = Object.freeze({ number: 'n', contact: 'c', identity: 'i', chat: 'h', message: 'm', rule: 'r', card: 'k', outbox: 'o', device: 'd', label: 'l', reply: 's', followup: 'f', segment: 'g', campaign: 'p', post: 'q', media: 'a', draft: 'w' });

/** The kinds of audit rows: each a send, an assignment, an approval, a merge, a sign-in, a deletion or a link change. */
export const EVENT_KINDS = Object.freeze([
  'send', 'send-failed', 'assign', 'hold', 'handback', 'stage', 'approve', 'rule-edit', 'rule-switch', 'merge', 'unmerge',
  'signin', 'signout', 'device-end', 'delete-contact', 'delete-data', 'export', 'number-add', 'number-share', 'linked', 'ended',
  'unlink', 'template', 'opt-out', 'person-add', 'person-remove', 'tia', 'history', 'account', 'organise', 'consent', 'followup', 'campaign', 'post',
]);

// Schema v1. A later version adds a migration at the end of MIGRATIONS; it never edits one that shipped.
const V1 = `
CREATE TABLE number (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL CHECK (kind IN ('qr','api')),
  label TEXT NOT NULL,
  phone TEXT,
  external_id TEXT,
  seen_by TEXT NOT NULL DEFAULT 'owner' CHECK (seen_by IN ('owner','team')),
  state TEXT NOT NULL DEFAULT 'new' CHECK (state IN ('new','linking','open','retrying','ended','relink','token')),
  state_at INTEGER NOT NULL,
  route_to TEXT,
  created_at INTEGER NOT NULL,
  removed_at INTEGER
);
CREATE UNIQUE INDEX number_phone ON number(phone) WHERE phone IS NOT NULL AND removed_at IS NULL;
CREATE UNIQUE INDEX number_external ON number(kind, external_id) WHERE external_id IS NOT NULL AND removed_at IS NULL;

CREATE TABLE contact (
  id TEXT PRIMARY KEY,
  name TEXT,
  stage TEXT NOT NULL DEFAULT 'new' CHECK (stage IN ('new','talking','won','lost')),
  note TEXT NOT NULL DEFAULT '',
  assignee TEXT,
  holder TEXT,
  hold_until INTEGER,
  opted_out INTEGER NOT NULL DEFAULT 0 CHECK (opted_out IN (0,1)),
  merged_into TEXT REFERENCES contact(id) ON DELETE SET NULL,
  last_in INTEGER,
  created_at INTEGER NOT NULL
);

CREATE TABLE identity (
  id TEXT PRIMARY KEY,
  number_id TEXT NOT NULL REFERENCES number(id) ON DELETE CASCADE,
  external_id TEXT NOT NULL,
  contact_id TEXT REFERENCES contact(id) ON DELETE SET NULL,
  phone TEXT,
  name TEXT,
  UNIQUE (number_id, external_id)
);
CREATE INDEX identity_contact ON identity(contact_id);
CREATE INDEX identity_phone ON identity(phone) WHERE phone IS NOT NULL;

CREATE TABLE chat (
  id TEXT PRIMARY KEY,
  number_id TEXT NOT NULL REFERENCES number(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('direct','group')),
  thread TEXT NOT NULL,
  contact_id TEXT REFERENCES contact(id) ON DELETE CASCADE,
  title TEXT,
  last_in INTEGER,
  last_at INTEGER,
  unread INTEGER NOT NULL DEFAULT 0,
  hidden INTEGER NOT NULL DEFAULT 0 CHECK (hidden IN (0,1)),
  left_at INTEGER,
  UNIQUE (number_id, thread),
  CHECK ((kind = 'group' AND contact_id IS NULL) OR (kind = 'direct' AND contact_id IS NOT NULL))
);
CREATE INDEX chat_contact ON chat(contact_id);
CREATE INDEX chat_last ON chat(last_at);

CREATE TABLE group_member (
  chat_id TEXT NOT NULL REFERENCES chat(id) ON DELETE CASCADE,
  identity_id TEXT NOT NULL REFERENCES identity(id) ON DELETE CASCADE,
  PRIMARY KEY (chat_id, identity_id)
);

CREATE TABLE message (
  id TEXT PRIMARY KEY,
  chat_id TEXT NOT NULL REFERENCES chat(id) ON DELETE CASCADE,
  direction TEXT NOT NULL CHECK (direction IN ('in','out')),
  sender_id TEXT REFERENCES identity(id) ON DELETE SET NULL,
  author TEXT NOT NULL CHECK (author IN ('contact','person','rule','phone','system')),
  author_id TEXT,
  external_id TEXT NOT NULL,
  kind TEXT NOT NULL,
  body TEXT,
  media TEXT,
  extra TEXT,
  reply_to TEXT,
  status TEXT CHECK (status IS NULL OR status IN ('sent','delivered','read','failed')),
  history INTEGER NOT NULL DEFAULT 0 CHECK (history IN (0,1)),
  at INTEGER NOT NULL,
  UNIQUE (chat_id, external_id)
);
CREATE INDEX message_chat_at ON message(chat_id, at);

CREATE TABLE rule (
  id TEXT PRIMARY KEY,
  version INTEGER NOT NULL DEFAULT 1,
  state TEXT NOT NULL DEFAULT 'draft' CHECK (state IN ('draft','approved')),
  is_on INTEGER NOT NULL DEFAULT 0 CHECK (is_on IN (0,1)),
  name TEXT NOT NULL DEFAULT '',
  when_json TEXT NOT NULL,
  to_whom TEXT NOT NULL DEFAULT 'new' CHECK (to_whom IN ('new','everyone')),
  numbers_json TEXT NOT NULL DEFAULT '[]',
  then_text TEXT,
  then_file TEXT,
  then_assign TEXT,
  then_stage TEXT CHECK (then_stage IS NULL OR then_stage IN ('new','talking','won','lost')),
  mode TEXT NOT NULL DEFAULT 'ask' CHECK (mode IN ('ask','auto')),
  picks_unchanged INTEGER NOT NULL DEFAULT 0,
  proposed INTEGER NOT NULL DEFAULT 0 CHECK (proposed IN (0,1)),
  approved_by TEXT,
  approved_at INTEGER,
  text_hash TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  deleted_at INTEGER,
  CHECK (state = 'draft' OR (approved_by IS NOT NULL AND approved_at IS NOT NULL AND text_hash IS NOT NULL))
);

CREATE TABLE card (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL CHECK (kind IN ('draft','pick','proposal','template')),
  chat_id TEXT REFERENCES chat(id) ON DELETE CASCADE,
  rule_id TEXT REFERENCES rule(id) ON DELETE CASCADE,
  body TEXT,
  answer_id TEXT,
  before_id TEXT,
  made_by TEXT NOT NULL,
  state TEXT NOT NULL DEFAULT 'pending' CHECK (state IN ('pending','sent','discarded','expired')),
  created_at INTEGER NOT NULL,
  expires_at INTEGER,
  used_at INTEGER,
  used_by TEXT
);
CREATE INDEX card_chat ON card(chat_id, state);

CREATE TABLE outbox (
  id TEXT PRIMARY KEY,
  key TEXT NOT NULL UNIQUE,
  chat_id TEXT NOT NULL REFERENCES chat(id) ON DELETE CASCADE,
  number_id TEXT NOT NULL REFERENCES number(id) ON DELETE CASCADE,
  author TEXT NOT NULL CHECK (author IN ('person','rule')),
  author_id TEXT NOT NULL,
  body TEXT,
  media TEXT,
  reply_to TEXT,
  template TEXT,
  text_hash TEXT NOT NULL,
  state TEXT NOT NULL DEFAULT 'queued' CHECK (state IN ('queued','sending','sent','failed')),
  tries INTEGER NOT NULL DEFAULT 0,
  next_at INTEGER NOT NULL,
  error TEXT,
  external_id TEXT,
  message_id TEXT REFERENCES message(id) ON DELETE SET NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX outbox_due ON outbox(state, next_at);

CREATE TABLE person (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('owner','member')),
  available INTEGER NOT NULL DEFAULT 1 CHECK (available IN (0,1)),
  tell INTEGER NOT NULL DEFAULT 0 CHECK (tell IN (0,1)),
  added_at INTEGER NOT NULL,
  removed_at INTEGER
);

CREATE TABLE setting (key TEXT PRIMARY KEY, value TEXT NOT NULL);

CREATE TABLE event (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  at INTEGER NOT NULL,
  kind TEXT NOT NULL,
  actor TEXT NOT NULL,
  number_id TEXT,
  chat_id TEXT,
  contact_id TEXT,
  detail TEXT
);
CREATE INDEX event_at ON event(at);
`;

// Schema v2: accounts of every channel (number.kind is checked by channels/registry.mjs, no longer by the file),
// comment threads, mail's subject and HTML, and the tables of the inbox tools, mail, growth and posting. `data` columns
// hold a feature's own JSON. No foreign key may be broken by the rebuilds (migrate checks before it commits).
const V2 = `
CREATE TABLE number_v2 (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL,
  label TEXT NOT NULL,
  phone TEXT,
  external_id TEXT,
  seen_by TEXT NOT NULL DEFAULT 'owner' CHECK (seen_by IN ('owner','team')),
  state TEXT NOT NULL DEFAULT 'new' CHECK (state IN ('new','linking','open','retrying','ended','relink','token')),
  state_at INTEGER NOT NULL,
  route_to TEXT,
  created_at INTEGER NOT NULL,
  removed_at INTEGER
);
INSERT INTO number_v2 SELECT id, kind, label, phone, external_id, seen_by, state, state_at, route_to, created_at, removed_at FROM number;
DROP TABLE number;
ALTER TABLE number_v2 RENAME TO number;
CREATE UNIQUE INDEX number_phone ON number(phone) WHERE phone IS NOT NULL AND removed_at IS NULL;
CREATE UNIQUE INDEX number_external ON number(kind, external_id) WHERE external_id IS NOT NULL AND removed_at IS NULL;

CREATE TABLE chat_v2 (
  id TEXT PRIMARY KEY,
  number_id TEXT NOT NULL REFERENCES number(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('direct','group','public')),
  thread TEXT NOT NULL,
  contact_id TEXT REFERENCES contact(id) ON DELETE CASCADE,
  title TEXT,
  last_in INTEGER,
  last_at INTEGER,
  unread INTEGER NOT NULL DEFAULT 0,
  hidden INTEGER NOT NULL DEFAULT 0 CHECK (hidden IN (0,1)),
  left_at INTEGER,
  post_ref TEXT,
  url TEXT,
  UNIQUE (number_id, thread),
  CHECK (kind = 'public' OR (kind = 'group' AND contact_id IS NULL) OR (kind = 'direct' AND contact_id IS NOT NULL))
);
INSERT INTO chat_v2 (id, number_id, kind, thread, contact_id, title, last_in, last_at, unread, hidden, left_at)
  SELECT id, number_id, kind, thread, contact_id, title, last_in, last_at, unread, hidden, left_at FROM chat;
DROP TABLE chat;
ALTER TABLE chat_v2 RENAME TO chat;
CREATE INDEX chat_contact ON chat(contact_id);
CREATE INDEX chat_last ON chat(last_at);

ALTER TABLE message ADD COLUMN subject TEXT;
ALTER TABLE message ADD COLUMN html TEXT;

CREATE TABLE outbox_v2 (
  id TEXT PRIMARY KEY,
  key TEXT NOT NULL UNIQUE,
  chat_id TEXT NOT NULL REFERENCES chat(id) ON DELETE CASCADE,
  number_id TEXT NOT NULL REFERENCES number(id) ON DELETE CASCADE,
  author TEXT NOT NULL CHECK (author IN ('person','rule','followup','campaign')),
  author_id TEXT NOT NULL,
  body TEXT,
  media TEXT,
  reply_to TEXT,
  template TEXT,
  subject TEXT,
  text_hash TEXT NOT NULL,
  state TEXT NOT NULL DEFAULT 'queued' CHECK (state IN ('queued','sending','sent','failed')),
  tries INTEGER NOT NULL DEFAULT 0,
  next_at INTEGER NOT NULL,
  error TEXT,
  external_id TEXT,
  message_id TEXT REFERENCES message(id) ON DELETE SET NULL,
  created_at INTEGER NOT NULL
);
INSERT INTO outbox_v2 (id, key, chat_id, number_id, author, author_id, body, media, reply_to, template, text_hash, state, tries, next_at, error, external_id, message_id, created_at)
  SELECT id, key, chat_id, number_id, author, author_id, body, media, reply_to, template, text_hash, state, tries, next_at, error, external_id, message_id, created_at FROM outbox;
DROP TABLE outbox;
ALTER TABLE outbox_v2 RENAME TO outbox;
CREATE INDEX outbox_due ON outbox(state, next_at);

CREATE TABLE account_state (
  number_id TEXT NOT NULL REFERENCES number(id) ON DELETE CASCADE,
  key TEXT NOT NULL,
  value TEXT NOT NULL,
  PRIMARY KEY (number_id, key)
);

CREATE TABLE chat_mark (
  chat_id TEXT PRIMARY KEY REFERENCES chat(id) ON DELETE CASCADE,
  done_at INTEGER,
  snoozed_until INTEGER,
  starred INTEGER NOT NULL DEFAULT 0 CHECK (starred IN (0,1)),
  pinned INTEGER NOT NULL DEFAULT 0 CHECK (pinned IN (0,1))
);
CREATE TABLE label (id TEXT PRIMARY KEY, name TEXT NOT NULL UNIQUE, color TEXT, created_at INTEGER NOT NULL);
CREATE TABLE chat_label (
  chat_id TEXT NOT NULL REFERENCES chat(id) ON DELETE CASCADE,
  label_id TEXT NOT NULL REFERENCES label(id) ON DELETE CASCADE,
  PRIMARY KEY (chat_id, label_id)
);
CREATE TABLE saved_reply (id TEXT PRIMARY KEY, title TEXT NOT NULL, body TEXT NOT NULL, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);

CREATE TABLE chat_assist (
  chat_id TEXT NOT NULL REFERENCES chat(id) ON DELETE CASCADE,
  kind TEXT NOT NULL,
  body TEXT NOT NULL,
  data TEXT,
  at INTEGER NOT NULL,
  PRIMARY KEY (chat_id, kind)
);
CREATE TABLE mail_draft (
  id TEXT PRIMARY KEY,
  number_id TEXT NOT NULL REFERENCES number(id) ON DELETE CASCADE,
  chat_id TEXT REFERENCES chat(id) ON DELETE CASCADE,
  recipients TEXT NOT NULL DEFAULT '',
  subject TEXT NOT NULL DEFAULT '',
  body TEXT NOT NULL DEFAULT '',
  data TEXT,
  send_at INTEGER,
  updated_at INTEGER NOT NULL
);

CREATE TABLE followup (
  id TEXT PRIMARY KEY,
  chat_id TEXT NOT NULL REFERENCES chat(id) ON DELETE CASCADE,
  body TEXT NOT NULL,
  text_hash TEXT NOT NULL,
  due_at INTEGER NOT NULL,
  state TEXT NOT NULL DEFAULT 'waiting' CHECK (state IN ('waiting','queued','sent','stopped')),
  approved_by TEXT NOT NULL,
  data TEXT,
  created_at INTEGER NOT NULL
);
CREATE INDEX followup_due ON followup(state, due_at);
CREATE TABLE consent (
  contact_id TEXT NOT NULL REFERENCES contact(id) ON DELETE CASCADE,
  channel TEXT NOT NULL,
  proof TEXT NOT NULL,
  given_at INTEGER NOT NULL,
  ended_at INTEGER,
  PRIMARY KEY (contact_id, channel)
);
CREATE TABLE segment (id TEXT PRIMARY KEY, name TEXT NOT NULL, data TEXT NOT NULL, created_at INTEGER NOT NULL);
CREATE TABLE campaign (
  id TEXT PRIMARY KEY,
  number_id TEXT NOT NULL REFERENCES number(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  state TEXT NOT NULL DEFAULT 'draft',
  data TEXT NOT NULL,
  text_hash TEXT,
  approved_at INTEGER,
  created_at INTEGER NOT NULL
);
CREATE TABLE campaign_recipient (
  campaign_id TEXT NOT NULL REFERENCES campaign(id) ON DELETE CASCADE,
  contact_id TEXT NOT NULL REFERENCES contact(id) ON DELETE CASCADE,
  state TEXT NOT NULL DEFAULT 'waiting',
  data TEXT,
  at INTEGER,
  PRIMARY KEY (campaign_id, contact_id)
);

CREATE TABLE post (
  id TEXT PRIMARY KEY,
  body TEXT NOT NULL DEFAULT '',
  state TEXT NOT NULL DEFAULT 'draft' CHECK (state IN ('draft','approved','done')),
  due_at INTEGER,
  text_hash TEXT,
  approved_at INTEGER,
  data TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE TABLE post_target (
  post_id TEXT NOT NULL REFERENCES post(id) ON DELETE CASCADE,
  number_id TEXT NOT NULL REFERENCES number(id) ON DELETE CASCADE,
  body TEXT,
  state TEXT NOT NULL DEFAULT 'waiting' CHECK (state IN ('waiting','sending','posted','failed','missed')),
  external_id TEXT,
  url TEXT,
  error TEXT,
  tries INTEGER NOT NULL DEFAULT 0,
  data TEXT,
  PRIMARY KEY (post_id, number_id)
);
CREATE TABLE post_media (
  id TEXT PRIMARY KEY,
  post_id TEXT NOT NULL REFERENCES post(id) ON DELETE CASCADE,
  position INTEGER NOT NULL DEFAULT 0,
  type TEXT NOT NULL,
  name TEXT,
  size INTEGER NOT NULL,
  sha256 TEXT NOT NULL
);
`;

/**
 * The migrations, in order: MIGRATIONS[i] takes a file from version i to i+1. Forward only. `rebuild`: the step makes a
 * table anew, so foreign keys are off while it runs (a DROP would otherwise delete the rows that point at the table)
 * and checked before it is committed.
 */
export const MIGRATIONS = Object.freeze([{ to: 1, sql: V1 }, { to: 2, sql: V2, rebuild: true }]);

const SIGNIN_V1 = `
CREATE TABLE signin (
  hash TEXT PRIMARY KEY,
  kind TEXT NOT NULL CHECK (kind IN ('link','ticket')),
  person_id TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  used_at INTEGER,
  tries INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE person_device (
  id TEXT PRIMARY KEY,
  person_id TEXT NOT NULL,
  hash TEXT NOT NULL UNIQUE,
  label TEXT,
  created_at INTEGER NOT NULL,
  last_used INTEGER NOT NULL,
  ended_at INTEGER
);
CREATE INDEX person_device_person ON person_device(person_id);
`;
export const SIGNIN_MIGRATIONS = Object.freeze([{ to: 1, sql: SIGNIN_V1 }]);

// The tables whose rows belong to a number: a statement of a view that names one must use `seen`.
export const NUMBER_TABLES = Object.freeze(['number', 'contact', 'identity', 'chat', 'group_member', 'message', 'message_fts', 'card', 'outbox',
  'account_state', 'chat_mark', 'chat_label', 'chat_assist', 'mail_draft', 'followup', 'consent', 'campaign', 'campaign_recipient', 'post_target']);
/** The chats of the numbers a view sees, for a statement of one of their tables. */
export const SEEN_CHAT = 'SELECT id FROM chat WHERE number_id IN (SELECT id FROM seen)';
// The owner's own tables: a member's view refuses any statement that names one. (label and saved_reply are everyone's.)
export const OWNER_TABLES = Object.freeze(['rule', 'setting', 'event', 'account_state', 'segment', 'campaign', 'campaign_recipient', 'post', 'post_target', 'post_media']);

/** The copy made before a file of version `from` was migrated, beside the store. */
export const migrationCopy = (file, from) => `${file}.v${from}.bak`;

/** Before a migration changes a store that holds data, a whole copy of it, so an older Hoprig can be gone back to. */
function copyBeforeMigrating(db, file) {
  const have = Number(db.prepare('PRAGMA user_version').get().user_version);
  if (file === ':memory:' || have < 1 || have >= MIGRATIONS.length) return;
  const to = migrationCopy(file, have);
  // A copy left by a migration that failed is of the same version: made again.
  fs.rmSync(to, { force: true });
  db.prepare('VACUUM INTO ?').run(to);
  if (process.platform !== 'win32') fs.chmodSync(to, 0o600);
}

const mkdirFor = (file) => fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });

/** Open a SQLite file with Desk's settings: foreign keys, a 5 s busy wait, WAL when it can. → { db, wal } */
function openFile(file, { readOnly = false } = {}) {
  if (file !== ':memory:') mkdirFor(file);
  const db = new sqlite.DatabaseSync(file, { enableForeignKeyConstraints: true, timeout: 5000, readOnly });
  let wal = false;
  if (!readOnly && file !== ':memory:') {
    try {
      wal = String(db.prepare('PRAGMA journal_mode=WAL').get()?.journal_mode).toLowerCase() === 'wal';
    } catch {
      wal = false;
    }
    db.exec('PRAGMA synchronous=NORMAL');
    for (const f of [file, `${file}-wal`, `${file}-shm`]) {
      try {
        if (process.platform !== 'win32') fs.chmodSync(f, 0o600);
      } catch {
        /* the -wal and -shm files come and go */
      }
    }
  }
  return { db, wal };
}

/** Bring `db` to the newest version of `migrations`; a newer file is refused. → the version. */
export function migrate(db, migrations, what = 'store') {
  const have = Number(db.prepare('PRAGMA user_version').get().user_version);
  const newest = migrations.length;
  if (have > newest) throw new Error(`Inbox's ${what} was made by a newer Hoprig (schema ${have}, this one knows ${newest}): update Hoprig`);
  for (let v = have; v < newest; v += 1) {
    const m = migrations[v];
    if (m.to !== v + 1) throw new Error(`migration ${v} of the ${what} goes to ${m.to}`);
    // The pragma is ignored inside a transaction, so it goes around it.
    if (m.rebuild) db.exec('PRAGMA foreign_keys=OFF');
    try {
      db.exec('BEGIN IMMEDIATE');
      try {
        db.exec(m.sql);
        if (m.rebuild && db.prepare('PRAGMA foreign_key_check').get()) throw new Error(`migration to ${m.to} of the ${what} would break a reference`);
        db.exec(`PRAGMA user_version = ${m.to}`);
        db.exec('COMMIT');
      } catch (e) {
        db.exec('ROLLBACK');
        throw e;
      }
    } finally {
      if (m.rebuild) db.exec('PRAGMA foreign_keys=ON');
    }
  }
  return newest;
}

/** Can this build of SQLite make an FTS5 trigram table? */
export function ftsAvailable(db) {
  try {
    db.exec("CREATE VIRTUAL TABLE temp.desk_fts_probe USING fts5(b, tokenize='trigram'); DROP TABLE temp.desk_fts_probe;");
    return true;
  } catch {
    return false;
  }
}

const FTS_TRIGGERS = ['message_fts_ai', 'message_fts_ad', 'message_fts_au'];
/**
 * The search index, outside the numbered migrations because it depends on the build: made (and filled) when FTS5 is
 * there and the table is not; when the build lost FTS5, its triggers are dropped (writes would fail) and search uses LIKE.
 * → true when search uses the index.
 */
function ensureSearch(db, want) {
  const has = !!db.prepare("SELECT 1 FROM sqlite_schema WHERE name = 'message_fts'").get();
  if (want && ftsAvailable(db)) {
    if (!has) {
      db.exec(`CREATE VIRTUAL TABLE message_fts USING fts5(body, content='message', content_rowid='rowid', tokenize='trigram');
        CREATE TRIGGER message_fts_ai AFTER INSERT ON message BEGIN INSERT INTO message_fts(rowid, body) VALUES (new.rowid, new.body); END;
        CREATE TRIGGER message_fts_ad AFTER DELETE ON message BEGIN INSERT INTO message_fts(message_fts, rowid, body) VALUES ('delete', old.rowid, old.body); END;
        CREATE TRIGGER message_fts_au AFTER UPDATE OF body ON message BEGIN
          INSERT INTO message_fts(message_fts, rowid, body) VALUES ('delete', old.rowid, old.body);
          INSERT INTO message_fts(rowid, body) VALUES (new.rowid, new.body);
        END;
        INSERT INTO message_fts(message_fts) VALUES ('rebuild');`);
    }
    return true;
  }
  for (const t of FTS_TRIGGERS) db.exec(`DROP TRIGGER IF EXISTS ${t}`);
  return false;
}

/** Who looks: the owner, one member of the team (his person id), or Desk itself (the transports, the rules, the dashboard's calls). */
export const SYSTEM = Object.freeze({ role: 'system', id: 'system' });
export const ownerViewer = (id) => Object.freeze({ role: 'owner', id: String(id) });
export const memberViewer = (id) => Object.freeze({ role: 'member', id: String(id) });

const word = (t) => new RegExp(`(^|[^A-Za-z0-9_])${t}([^A-Za-z0-9_]|$)`, 'i');
const NAMES = Object.fromEntries([...NUMBER_TABLES, ...OWNER_TABLES, 'person', 'seen'].map((t) => [t, word(t)]));
const WRITES = /^\s*(?:WITH\b[\s\S]*?\)\s*)?(INSERT|UPDATE|DELETE|REPLACE)\b/i;
const NOT_DATA = /\b(ATTACH|DETACH|PRAGMA|VACUUM|CREATE|DROP|ALTER)\b/i;

/** The numbers a viewer may see, as the body of the `seen` table. */
function seenSql(viewer) {
  if (viewer.role === 'system' || viewer.role === 'owner') return { sql: 'SELECT id FROM number', params: [] };
  return {
    sql: "SELECT number.id FROM number WHERE number.seen_by = 'team' AND number.removed_at IS NULL AND EXISTS (SELECT 1 FROM person WHERE person.id = ? AND person.role = 'member' AND person.removed_at IS NULL)",
    params: [viewer.id],
  };
}

/**
 * The view's one query function: `sql` checked (one data statement, the filter used where a number's rows are named,
 * nothing of the owner's for a member), then run with the numbers the viewer may see as `seen`.
 */
function scoped(db, viewer, sql, params, cache) {
  if (typeof sql !== 'string' || !sql.trim()) throw new Error('no statement');
  if (sql.includes(';')) throw new Error('one statement at a time');
  if (NOT_DATA.test(sql)) throw new Error('a view runs data statements only');
  const named = (t) => NAMES[t].test(sql);
  if (NUMBER_TABLES.some(named) && !named('seen')) throw new Error('a statement on a number\'s rows must use the table seen (the person filter)');
  if (viewer.role === 'member') {
    if (OWNER_TABLES.some(named)) throw new Error('not for a member of the team');
    if (named('person') && WRITES.test(sql)) throw new Error('not for a member of the team');
  }
  const seen = seenSql(viewer);
  const head = `WITH seen(id) AS (${seen.sql})`;
  const body = sql.trim();
  const full = /^WITH\b/i.test(body) ? `${head}, ${body.slice(4).trimStart()}` : `${head} ${body}`;
  let stmt = cache.get(full);
  if (!stmt) {
    if (cache.size >= 500) cache.clear();
    stmt = db.prepare(full);
    cache.set(full, stmt);
  }
  // A missing optional field is NULL: Node 24's node:sqlite refuses to bind undefined (26 takes it as NULL).
  return { stmt, params: [...seen.params, ...params.map((v) => (v === undefined ? null : v))] };
}

/** LIKE's own characters, escaped with a backslash. */
const likeText = (q) => `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;

/**
 * Open (and migrate) the store. `file`: storeFile() by default, ':memory:' for a test. `fts: false` uses LIKE even
 * where FTS5 is there (the tests of that path). → the store:
 *   version, wal, fts        the schema version; WAL on; search through the index
 *   view(viewer)             the only way to its data (see the header)
 *   tx(fn)                   fn() inside one transaction (BEGIN IMMEDIATE): all of it or nothing
 *   ingest(event)            a transport's event into the store (below)
 *   audit(row)               one audit row (EVENT_KINDS); never a customer's text (a hash of it instead)
 *   addNumber({ kind, label, phone }) a new number, seen by the owner only (the one write that cannot use `seen`)
 *   dropOldCopies()          delete the copies made before a migration (data was deleted: they still hold it)
 *   backup(to)               a copy of the whole store while it runs (node:sqlite backup), for the backup group `desk`
 *   close()
 */
export function openStore(file, { fts = true, now = Date.now } = {}) {
  const { db, wal } = openFile(file);
  let closed = false;
  try {
    copyBeforeMigrating(db, file);
    migrate(db, MIGRATIONS, 'store');
  } catch (e) {
    db.close();
    throw e;
  }
  const withFts = ensureSearch(db, fts);
  const cache = new Map();
  let depth = 0;
  const tx = (fn) => {
    if (depth > 0) return fn();
    db.exec('BEGIN IMMEDIATE');
    depth += 1;
    try {
      const out = fn();
      if (out && typeof out.then === 'function') throw new Error('a transaction is synchronous');
      db.exec('COMMIT');
      return out;
    } catch (e) {
      db.exec('ROLLBACK');
      throw e;
    } finally {
      depth -= 1;
    }
  };

  const view = (viewer) => {
    if (!viewer || !['system', 'owner', 'member'].includes(viewer.role) || typeof viewer.id !== 'string' || !viewer.id) throw new Error('a view needs its viewer');
    const run = (how) => (sql, ...params) => {
      if (closed) throw new Error('the store is closed');
      const { stmt, params: p } = scoped(db, viewer, sql, params, cache);
      return stmt[how](...p);
    };
    const all = run('all');
    return Object.freeze({
      viewer,
      all,
      get: run('get'),
      run: run('run'),
      /** Messages whose text holds `q`, newest first, only of chats the viewer sees: [{ id, chat_id, at, body }]. */
      search(q, { limit = 50 } = {}) {
        const text = String(q ?? '').trim().slice(0, 200);
        if (!text) return [];
        const lim = Math.max(1, Math.min(200, Number(limit) || 50));
        const base = 'SELECT message.id, message.chat_id, message.at, message.body FROM message JOIN chat ON chat.id = message.chat_id WHERE chat.number_id IN (SELECT id FROM seen)';
        if (withFts && [...text].length >= 3) {
          return all(`${base} AND message.rowid IN (SELECT rowid FROM message_fts WHERE message_fts MATCH ?) ORDER BY message.at DESC LIMIT ?`, `"${text.replace(/"/g, '""')}"`, lim);
        }
        return all(`${base} AND message.body LIKE ? ESCAPE '\\' ORDER BY message.at DESC LIMIT ?`, likeText(text), lim);
      },
    });
  };

  const sys = view(SYSTEM);
  const audit = ({ kind, actor, number = null, chat = null, contact = null, detail = null, at = now() }) => {
    if (!EVENT_KINDS.includes(kind)) throw new Error(`not an audit kind: ${kind}`);
    if (typeof actor !== 'string' || !actor) throw new Error('an audit row names its actor');
    db.prepare('INSERT INTO event (at, kind, actor, number_id, chat_id, contact_id, detail) VALUES (?, ?, ?, ?, ?, ?, ?)').run(at, kind, actor, number, chat, contact, detail == null ? null : JSON.stringify(detail));
  };

  return Object.freeze({
    version: SCHEMA_VERSION,
    wal,
    fts: withFts,
    view,
    tx,
    audit,
    ingest: (ev) => tx(() => ingest(sys, audit, checkEvent(ev))),
    /** A new account of a channel (the owner's Link or Connect): seen by the owner only until he shares it (it may be his personal number). → its id */
    addNumber({ kind, label, phone = null, at = now() }) {
      if (!channelOf(kind)) throw new Error('not a channel Inbox knows');
      if (typeof label !== 'string' || !label.trim() || label.length > 60) throw new Error('a number has a short label');
      if (phone !== null && !/^[1-9][0-9]{5,14}$/.test(phone)) throw new Error('not a phone number');
      const id = newId(ID_PREFIX.number);
      db.prepare('INSERT INTO number (id, kind, label, phone, seen_by, state, state_at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)').run(id, kind, label.trim(), phone, 'owner', 'new', at, at);
      return id;
    },
    dropOldCopies() {
      if (file === ':memory:') return;
      for (let v = 1; v < SCHEMA_VERSION; v += 1) fs.rmSync(migrationCopy(file, v), { force: true });
    },
    async backup(to) {
      mkdirFor(to);
      await sqlite.backup(db, to);
      if (process.platform !== 'win32') fs.chmodSync(to, 0o600);
      return to;
    },
    close() {
      if (!closed) db.close();
      closed = true;
    },
  });
}

/** Open (and migrate) the sign-ins' file (paths.mjs signinFile). signin.mjs owns what it holds; nothing else opens it. → { db, version, close } */
export function openSignins(file) {
  const { db } = openFile(file);
  try {
    migrate(db, SIGNIN_MIGRATIONS, 'sign-ins');
  } catch (e) {
    db.close();
    throw e;
  }
  return { db, version: SIGNIN_VERSION, close: () => db.close() };
}

// ---- ingest: a transport's event into the store (both transports hand every event to it) ----

const STATUS_RANK = { sent: 1, delivered: 2, read: 3 };
const json = (v) => (v == null ? null : JSON.stringify(v));

function number(sys, id) {
  const n = sys.get('SELECT id, kind, state FROM number WHERE id = ? AND id IN (SELECT id FROM seen) AND removed_at IS NULL', id);
  if (!n) throw new Error(`no such number in Inbox: ${id}`);
  return n;
}

/** The identity of `who` on number `n` (made or brought up to date: a phone or a name never turns back to unknown). */
function identity(sys, n, who) {
  const row = sys.get('SELECT id, contact_id FROM identity WHERE number_id = ? AND external_id = ? AND number_id IN (SELECT id FROM seen)', n, who.externalId);
  if (row) {
    sys.run('UPDATE identity SET phone = coalesce(?, phone), name = coalesce(?, name) WHERE id = ? AND number_id IN (SELECT id FROM seen)', who.phone, who.name, row.id);
    return row;
  }
  const id = newId(ID_PREFIX.identity);
  sys.run('INSERT INTO identity (id, number_id, external_id, phone, name) SELECT ?, ?, ?, ?, ? WHERE ? IN (SELECT id FROM seen)', id, n, who.externalId, who.phone, who.name, n);
  return { id, contact_id: null };
}

/** The chat of `ref` on number `n`, made when new; a direct chat's contact is its peer's, made when he has none. */
function chat(sys, n, ref, at) {
  const row = sys.get('SELECT id, kind, contact_id FROM chat WHERE number_id = ? AND thread = ? AND number_id IN (SELECT id FROM seen)', n, ref.thread);
  if (row) {
    if (ref.kind !== 'direct' && ref.title) sys.run('UPDATE chat SET title = ? WHERE id = ? AND number_id IN (SELECT id FROM seen)', ref.title, row.id);
    return row;
  }
  let contact = null;
  if (ref.kind === 'direct' || (ref.kind === 'public' && ref.peer)) {
    const peer = identity(sys, n, ref.peer);
    contact = peer.contact_id;
    if (!contact) {
      contact = newId(ID_PREFIX.contact);
      sys.run('INSERT INTO contact (id, name, created_at) SELECT ?, ?, ? WHERE EXISTS (SELECT 1 FROM seen)', contact, ref.peer.name, at);
      sys.run('UPDATE identity SET contact_id = ? WHERE id = ? AND number_id IN (SELECT id FROM seen)', contact, peer.id);
    }
  }
  const id = newId(ID_PREFIX.chat);
  sys.run('INSERT INTO chat (id, number_id, kind, thread, contact_id, title, post_ref, url) SELECT ?, ?, ?, ?, ?, ?, ?, ? WHERE ? IN (SELECT id FROM seen)', id, n, ref.kind, ref.thread, contact, ref.kind === 'direct' ? null : ref.title, ref.postRef, ref.url, n);
  return { id, kind: ref.kind, contact_id: contact };
}

/** One message: stored once (unique per chat and external id). → { stored, chatId, messageId, contactId, kind, history } */
function message(sys, n, ref, m, history) {
  const c = chat(sys, n, ref, m.at);
  const sender = m.from ? identity(sys, n, m.from).id : null;
  const author = m.direction === 'in' ? 'contact' : 'phone';
  const id = newId(ID_PREFIX.message);
  const r = sys.run(
    `INSERT INTO message (id, chat_id, direction, sender_id, author, external_id, kind, body, media, extra, reply_to, status, history, at, subject, html)
     SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ? WHERE ? IN (SELECT id FROM seen)
     ON CONFLICT (chat_id, external_id) DO NOTHING`,
    id, c.id, m.direction, sender, author, m.externalId, m.kind, m.body, json(m.media), json(m.extra), m.replyTo, m.direction === 'out' ? 'sent' : null, history ? 1 : 0, m.at, m.subject, m.html, n,
  );
  const stored = Number(r.changes) === 1;
  if (stored) {
    const live = !history && m.direction === 'in';
    sys.run(
      `UPDATE chat SET last_at = max(coalesce(last_at, 0), ?), last_in = CASE WHEN ? THEN max(coalesce(last_in, 0), ?) ELSE last_in END,
       unread = unread + ? WHERE id = ? AND number_id IN (SELECT id FROM seen)`,
      m.at, live ? 1 : 0, m.at, live ? 1 : 0, c.id,
    );
    if (live && c.contact_id) sys.run('UPDATE contact SET last_in = max(coalesce(last_in, 0), ?) WHERE id = ? AND id IN (SELECT contact_id FROM chat WHERE number_id IN (SELECT id FROM seen))', m.at, c.contact_id);
  }
  const messageId = stored ? id : sys.get('SELECT id FROM message WHERE chat_id = ? AND external_id = ? AND chat_id IN (SELECT id FROM chat WHERE number_id IN (SELECT id FROM seen))', c.id, m.externalId).id;
  return { stored, chatId: c.id, messageId, contactId: c.contact_id, kind: c.kind, history };
}

const NUMBER_STATE = { connecting: 'linking', qr: 'linking', code: 'linking', retrying: 'retrying' };

/**
 * A checked transport event into the store. Returns what a caller needs next (the rules, the live page):
 *   message  { type, stored, chatId, messageId, contactId, kind, history: false }  (stored false: a duplicate, dropped)
 *   history  { type, stored: <count>, items: [same as message] }
 *   status   { type, updated }       a mark never goes back (read stays read); failed only before delivered
 *   group    { type, chatId }
 *   link, linked, ended  { type, state }  the number's state; the QR and the code are never stored. A linked
 *            whose phone another number of Desk already has: { type, state: 'ended', taken: <that number> }; a QR
 *            number linked again by another phone than its own: { type, state: 'ended', otherPhone: true } (either
 *            way the transport then logs the link out and hands nothing more on: one phone is one number in Desk)
 */
function ingest(sys, audit, ev) {
  const n = number(sys, ev.number).id;
  switch (ev.type) {
    case 'message':
      return { type: 'message', ...message(sys, n, ev.chat, ev.message, false) };
    case 'history': {
      const items = ev.items.map((i) => message(sys, n, i.chat, i.message, true));
      const stored = items.filter((i) => i.stored).length;
      if (ev.batch.done) audit({ kind: 'history', actor: 'system', number: n, detail: { batches: ev.batch.index + 1 } });
      return { type: 'history', stored, items };
    }
    case 'status': {
      const row = sys.get(
        'SELECT message.id, message.status FROM message JOIN chat ON chat.id = message.chat_id WHERE chat.number_id = ? AND chat.thread = ? AND message.external_id = ? AND chat.number_id IN (SELECT id FROM seen)',
        n, ev.thread, ev.externalId,
      );
      if (!row) return { type: 'status', updated: false };
      const was = row.status;
      const ok = ev.status === 'failed' ? was !== 'delivered' && was !== 'read' : (STATUS_RANK[ev.status] || 0) > (STATUS_RANK[was] || 0);
      if (ok) sys.run('UPDATE message SET status = ? WHERE id = ? AND chat_id IN (SELECT id FROM chat WHERE number_id IN (SELECT id FROM seen))', ev.status, row.id);
      return { type: 'status', updated: ok };
    }
    case 'group': {
      const c = chat(sys, n, { thread: ev.thread, kind: 'group', title: ev.title }, ev.at);
      if (c.kind !== 'group') throw new Error('a group event for a direct chat');
      sys.run('UPDATE chat SET left_at = ? WHERE id = ? AND number_id IN (SELECT id FROM seen)', ev.left ? ev.at : null, c.id);
      if (ev.members.length || ev.left) {
        sys.run('DELETE FROM group_member WHERE chat_id = ? AND chat_id IN (SELECT id FROM chat WHERE number_id IN (SELECT id FROM seen))', c.id);
        for (const m of ev.members) sys.run('INSERT OR IGNORE INTO group_member (chat_id, identity_id) SELECT ?, ? WHERE ? IN (SELECT id FROM seen)', c.id, identity(sys, n, m).id, n);
      }
      return { type: 'group', chatId: c.id };
    }
    case 'link': {
      const state = NUMBER_STATE[ev.state];
      sys.run('UPDATE number SET state = ?, state_at = ? WHERE id = ? AND id IN (SELECT id FROM seen)', state, ev.at, n);
      return { type: 'link', state };
    }
    case 'linked': {
      // Link WhatsApp again links a QR number with its own phone only: another phone (or one WhatsApp did not name)
      // would bring its chats into a number the team may see, and send from a phone the customers never wrote to.
      const own = sys.get('SELECT kind, phone FROM number WHERE id = ? AND id IN (SELECT id FROM seen)', n);
      if (own && own.kind === 'qr' && own.phone && ev.phone !== own.phone) {
        sys.run("UPDATE number SET state = 'ended', state_at = ? WHERE id = ? AND id IN (SELECT id FROM seen)", ev.at, n);
        audit({ kind: 'ended', actor: 'system', number: n, at: ev.at, detail: { reason: 'other-phone' } });
        return { type: 'linked', state: 'ended', otherPhone: true };
      }
      // A phone Desk already has on another number (by the other kind): this link is refused, not merged.
      const taken = ev.phone ? sys.get('SELECT id FROM number WHERE phone = ? AND id <> ? AND removed_at IS NULL AND id IN (SELECT id FROM seen)', ev.phone, n) : null;
      if (taken) {
        sys.run("UPDATE number SET state = 'ended', state_at = ? WHERE id = ? AND id IN (SELECT id FROM seen)", ev.at, n);
        audit({ kind: 'ended', actor: 'system', number: n, at: ev.at, detail: { reason: 'phone-taken', by: taken.id } });
        return { type: 'linked', state: 'ended', taken: taken.id };
      }
      sys.run('UPDATE number SET state = ?, state_at = ?, phone = coalesce(?, phone), external_id = ? WHERE id = ? AND id IN (SELECT id FROM seen)', 'open', ev.at, ev.phone, ev.self.externalId, n);
      audit({ kind: 'linked', actor: 'system', number: n, at: ev.at });
      return { type: 'linked', state: 'open' };
    }
    case 'ended': {
      const state = ev.reason === 'token' ? 'token' : ev.relink ? 'relink' : 'ended';
      sys.run('UPDATE number SET state = ?, state_at = ? WHERE id = ? AND id IN (SELECT id FROM seen)', state, ev.at, n);
      audit({ kind: 'ended', actor: 'system', number: n, at: ev.at, detail: { reason: ev.reason, code: ev.code } });
      return { type: 'ended', state };
    }
    default:
      throw new Error(`not an event: ${ev.type}`);
  }
}
