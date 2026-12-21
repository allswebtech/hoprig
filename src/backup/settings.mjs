// The settings of the backup (config.json "backup"), read without loading the rest of it: the automations read them
// at every tick. No secret is ever in them: the bucket's key and the backup's key are files of their own (run.mjs).
import path from 'node:path';
import { loadConfig } from '../config.mjs';

/** How many conversations of the coding tool go in: none, those of the last seven days (the default), all. */
export const CONVERSATIONS = Object.freeze(['none', 'recent', 'all']);
export const KEEP_DEFAULT = 7;
export const KEEP_MAX = 100;
export const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
const BUCKET_RE = /^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/;
const PREFIX_RE = /^([A-Za-z0-9._-]+\/)*$/;

/** What is wrong with an S3 target's settings, or null. Plain http only to this computer itself. */
export function s3Fault({ endpoint, bucket, prefix = '', region = '' }) {
  let u;
  try {
    u = new URL(String(endpoint));
  } catch {
    return 'the endpoint is an address such as https://s3.example.com';
  }
  if (u.protocol !== 'https:' && !(u.protocol === 'http:' && ['127.0.0.1', 'localhost', '[::1]'].includes(u.hostname))) return 'the endpoint must be https';
  if (u.username || u.password || u.search || u.hash || (u.pathname && u.pathname !== '/')) return 'the endpoint is only the address of the service, without a path';
  if (!BUCKET_RE.test(String(bucket || ''))) return 'a bucket name is 3 to 63 lower-case letters, digits, dots and dashes';
  if (!PREFIX_RE.test(String(prefix))) return 'a prefix is folder names ending with /, such as hoprig/';
  if (region && !/^[a-z0-9-]{1,40}$/.test(region)) return 'a region is a word such as us-east-1 or auto';
  return null;
}

/** The target of the settings, cleaned (no secret is ever in it), or null. */
export function cleanTarget(t) {
  if (!t || typeof t !== 'object') return null;
  if (t.kind === 'folder' && typeof t.path === 'string' && path.isAbsolute(t.path)) return { kind: 'folder', path: t.path };
  if (t.kind === 'github' && typeof t.repo === 'string' && /^[A-Za-z0-9-]{1,39}\/[A-Za-z0-9._-]{1,100}$/.test(t.repo)) return { kind: 'github', repo: t.repo };
  if (t.kind === 's3' && !s3Fault(t)) return { kind: 's3', endpoint: t.endpoint, bucket: t.bucket, ...(t.prefix ? { prefix: t.prefix } : {}), ...(t.region ? { region: t.region } : {}) };
  return null;
}

/** The backup's settings: { target, daily ('HH:MM' or null), since, keep, conversations }. */
export function backupSettings(cfg = loadConfig()) {
  const b = cfg && cfg.backup && typeof cfg.backup === 'object' ? cfg.backup : {};
  return {
    target: cleanTarget(b.target),
    daily: typeof b.daily === 'string' && TIME_RE.test(b.daily) ? b.daily : null,
    since: Number(b.since) || 0,
    keep: Number.isInteger(b.keep) && b.keep >= 1 && b.keep <= KEEP_MAX ? b.keep : KEEP_DEFAULT,
    conversations: CONVERSATIONS.includes(b.conversations) ? b.conversations : 'recent',
  };
}

