#!/usr/bin/env node
// Stands in for ssh in the tests of a computer added by a name ssh knows (no key file): no network login.
//   ssh -G -- TARGET       prints how ssh would reach it: hostname 127.0.0.1, port $FAKE_G_PORT, user $FAKE_G_USER,
//                          userknownhostsfile $FAKE_KNOWN_HOSTS (hashknownhosts $FAKE_G_HASH), as the real `ssh -G` does
//   anything else          first the host key check of the real ssh with StrictHostKeyChecking=yes: the known-hosts
//                          file must hold $FAKE_HOSTKEY for "[127.0.0.1]:<port>" (plain or hashed), else ssh's own words
//                          for an unknown or a changed key and exit 255; then it is the stand-in ssh of fake-ssh.mjs.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const args = process.argv.slice(2);
const port = process.env.FAKE_G_PORT || '2222';
const name = `[127.0.0.1]:${port}`;
const file = process.env.FAKE_KNOWN_HOSTS;
if (args[0] === '-G') {
  if (process.env.FAKE_SSH_LOG) fs.appendFileSync(process.env.FAKE_SSH_LOG, JSON.stringify(['ssh', ...args]) + '\n');
  process.stdout.write(`user ${process.env.FAKE_G_USER || 'alex'}\nhostname 127.0.0.1\nport ${port}\nhashknownhosts ${process.env.FAKE_G_HASH || 'no'}\nuserknownhostsfile ${file} ${file}2\n`);
  process.exit(0);
}
const names = (field) => {
  const h = /^\|1\|([^|]+)\|([^|]+)$/.exec(field);
  if (h) return crypto.createHmac('sha1', Buffer.from(h[1], 'base64')).update(name).digest('base64') === h[2];
  return field.split(',').includes(name);
};
const lines = fs.existsSync(file) ? fs.readFileSync(file, 'utf8').split('\n').map((l) => l.trim().split(/\s+/)).filter((p) => p.length >= 3 && names(p[0])) : [];
const want = String(process.env.FAKE_HOSTKEY || '').trim();
if (!lines.some((p) => `${p[1]} ${p[2]}` === want)) {
  if (process.env.FAKE_SSH_LOG) fs.appendFileSync(process.env.FAKE_SSH_LOG, JSON.stringify(['ssh', ...args]) + '\n');
  process.stderr.write(lines.length ? '@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@\n@    WARNING: REMOTE HOST IDENTIFICATION HAS CHANGED!     @\n@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@\nHost key verification failed.\n' : 'Host key verification failed.\n');
  process.exit(255);
}
await import(path.join(import.meta.dirname, 'fake-ssh.mjs'));
