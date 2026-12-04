// What the README and docs/COMPUTERS.md say about a page, in the words that page uses (the walks of 2 Dec 2026): a
// person who reads a sentence here finds the same words on the page. When a page's words change, the sentence does too.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');
const flat = (s) => s.replace(/\s+/g, ' ');
/** A file's part under `## heading`, up to the next `## `, on one line. */
const part = (file, heading) => {
  const t = read(file);
  const at = t.indexOf(`\n## ${heading}\n`);
  assert.ok(at >= 0, `${file} has a part "${heading}"`);
  const end = t.indexOf('\n## ', at + 4);
  return flat(t.slice(at, end < 0 ? undefined : end));
};
/** The rows of docs/COMPUTERS.md, When something does not work: [what you see, what to do]. */
const troubleRows = () => read('docs/COMPUTERS.md')
  .split('\n## When something does not work\n')[1].split('\n## ')[0].split('\n').filter((l) => /^\| [^-]/.test(l)).slice(1)
  .map((l) => l.split(' | ').map((c) => c.replace(/^\| | \|$/g, '')));

test('COMPUTERS-25: a new or changed host key has rows that quote the page and say what to do', () => {
  // The page's words. Adding by SSH: the print to compare, It matches (web/sshkey.js), and the hub's sentence for a key ssh
  // keeps another of. Already added, by a key file or an SSH name: the state, and the hub's sentences for it.
  const hub = read('src/machines/hub.mjs');
  assert.match(read('web/sshkey.js'), /`This is the host key of \$\{of\}:`/);
  assert.match(read('web/sshkey.js'), /label: `It matches: add \$\{shown\}`/);
  assert.match(read('web/sshkey.js'), /label: 'It does not match'/);
  assert.ok(hub.includes('`${target} shows another host key (${k.scan.key.print}) than the one ssh on this computer keeps for it (${kept.print}). Nothing was sent to it.'), 'the add sentence of a changed key');
  assert.ok(hub.includes('`${m.label || m.name} shows another host key than the one ssh on this computer keeps for it, so nothing is sent to it. Compare the two prints on its page, under Advanced → Its host key, and choose there.`'), 'an SSH-name computer whose key changed');
  assert.ok(hub.includes('`This computer does not know the host key of ${m.label || m.name} (any more), so nothing is sent to it. Compare its print on its page, under Advanced → Its host key, and choose there.`'), 'one whose key ssh no longer keeps');
  assert.ok(hub.includes('`${m.label || m.name} shows another host key than the one kept for it, so nothing is sent to it. Compare the two prints on its page, under Advanced → Its host key, and choose there.`'), 'a computer added with a key file');
  assert.match(read('src/machines/hostkeys.mjs'), /Host key verification failed/);
  assert.match(read('src/machines/hostkeys.mjs'), /writeFileSync\(`\$\{file\}\.old`/, 'the file as it was is kept beside it');
  assert.match(read('web/lib.js'), /hostkey: 'Its host key changed',/);
  assert.match(read('web/pc.js'), /'Its host key'/);
  assert.match(read('web/pc.js'), /label: `Use the new host key for \$\{ctx\.label\(\)\}`/);
  const rows = troubleRows();
  assert.ok(!rows.some(([seen, todo]) => /Host key verification failed|host key is not known yet/.test(seen) || /the page cannot accept/.test(todo)), 'no row for words the page no longer shows');
  const first = rows.find(([seen]) => seen.includes('"This is the host key of *name*"'));
  assert.ok(first, 'a row for the print shown when adding');
  for (const words of ['ssh-keygen -lf /etc/ssh/ssh_host_ed25519_key.pub', '**It matches: add …**', '**It does not match**', '`~/.ssh/known_hosts`']) assert.ok(flat(first[1]).includes(words), `it says ${words}`);
  const other = rows.find(([seen]) => seen.includes('than the one ssh on this computer keeps for it'));
  assert.ok(other, 'a row for a changed key when adding');
  for (const words of ['ssh-keygen -R', 'answer yes', '**Add** again']) assert.ok(flat(other[1]).includes(words), `it says ${words}`);
  const kept = rows.find(([seen]) => seen.includes('"Its host key changed"'));
  assert.ok(kept, 'a row for a computer whose key changed');
  for (const words of ['**Advanced → Its host key**', '**Use the new host key**', 'added with a key file', 'added by an SSH name', '`~/.ssh/known_hosts`', '`known_hosts.old`']) assert.ok(flat(kept[1]).includes(words), `it says ${words}`);
});

test('SETTINGS-1: the README says that five wrong passwords lock this computer too, for 15 minutes, and how to get in', async () => {
  const { RateLimiter, THIS_COMPUTER } = await import('../src/server/auth.mjs');
  const t = { at: 0 };
  const lim = new RateLimiter({ now: () => t.at });
  assert.deepEqual([lim.perIp, lim.global, lim.windowMs], [5, 30, 15 * 60 * 1000]);
  for (let i = 0; i < 5; i++) lim.fail(THIS_COMPUTER, { overall: false });
  assert.equal(lim.retryAfter(THIS_COMPUTER, { overall: false }), 15 * 60 * 1000, 'this computer waits 15 minutes after five');
  const server = read('src/server/server.mjs');
  assert.match(server, /\? \{ ip: THIS_COMPUTER, lim: \{ overall: false \} \}/, 'this computer is left out of the overall cap');
  assert.match(server, /const linkLimiter = new RateLimiter\(\);/, 'a sign-in link has a count of its own');
  assert.match(server, /error: `Too many tries\. Wait \$\{Math\.ceil\(wait \/ 60000\)\} min\.`/);
  const sec = part('README.md', 'Security');
  assert.ok(sec.includes('Five wrong passwords and a visitor waits up to 15 minutes (the page says "Too many tries"), this computer too: it counts as one visitor whatever local address it uses.'), sec);
  assert.ok(sec.includes('The limit for all wrong passwords together (30 in 15 minutes) counts only visitors from elsewhere, so guesses from elsewhere never lock this computer out.'));
  assert.ok(sec.includes('The way in while you wait is a one-time sign-in link, which has a count of its own, so wrong passwords never lock it: on the computer, `hoprig link` prints one.'));
  assert.ok(!sec.includes('never locks this computer out, and'), 'the old sentence is gone');
});

test('CHATS-14: the README names the hand-off entries as the menus do', () => {
  const header = read('web/chat/header.js');
  assert.match(header, /label: 'Continue in Terminal'/);
  assert.match(header, /label: 'Open in', sub: `Terminal, Files or Source control/);
  assert.match(read('web/chat/page.js'), /label: 'Open in the App',/);
  const chat = part('README.md', 'Code in a chat');
  assert.ok(chat.includes('**Open in** → **Continue in Terminal** in the session menu (on a phone **Continue in Terminal** is in the menu itself) takes the conversation to a real terminal, and **Open in the App** in a terminal session\'s menu brings it back.'), chat);
  assert.ok(!read('README.md').includes('**Open as chat**'));
});

test('CHATS-8: the README says what a queued message shows, as the composer draws it', () => {
  const composer = read('web/chat/composer.js');
  assert.match(composer, /const QUEUED_STATE = 'Queued · read after this step';/);
  assert.match(composer, /\}, 'Edit'\),/);
  assert.match(composer, /'aria-label': `Take back the message: /);
  const chat = part('README.md', 'Code in a chat');
  assert.ok(chat.includes('"Queued · read after this step", **Edit** (back into the box) and **×** (take it back)'), chat);
  assert.ok(!chat.includes('"Not read yet" with **Edit** and **Remove**'));
});

test('COMPUTERS-31: the row for a computer that does not answer quotes the list and its page', () => {
  assert.match(read('web/computers.js'), /'Cannot be reached · open it to see what to check'/);
  assert.match(read('web/pc.js'), /`\$\{ctx\.label\(\)\} cannot be reached`\), h\('p\.panel-desc', 'It does not answer\.'\)/);
  const rows = troubleRows();
  assert.ok(!rows.some(([seen]) => seen === '"Offline"'), 'no row for a word the list never shows');
  const row = rows.find(([seen]) => seen.includes('"Cannot be reached · open it to see what to check"'));
  assert.ok(row, 'a row in the list\'s words');
  assert.ok(row[0].includes('"*name* cannot be reached. It does not answer."'), 'and the page\'s');
});

test('CHATS-27: the README says the output of a ! line shows while it runs, the newest stays open when it ends, older ones fold', () => {
  const bang = read('web/chat/bang.js');
  assert.match(bang, /runs\.map\(\(r, i\) => h\(`details\.chat-shell-run[^\n]*\{ open: i === runs\.length - 1 \}/, 'the newest ended command is open, older ones are closed folds');
  assert.match(bang, /live \? h\('pre\.chat-shell-out\.chat-shell-live'/, 'a running one shows its output');
  const chat = part('README.md', 'Code in a chat');
  assert.ok(chat.includes('Its output shows as it comes while it runs; when it ends the newest run stays open with its output, and older ones fold into one line, the command and how it ended ("$ ls · done"), which opens with a press.'), chat);
});

test('CHATS-11: the README says Archive of a session with no message of its own closes it with no Undo, as the toast does', () => {
  const side = read('web/chat/sidebar.js');
  assert.match(side, /if \(!restore\) \{\n\s*toast\('Closed\. It had no message of its own, so there is nothing to keep under Archived\.'/, 'the toast without Undo');
  const readme = flat(read('README.md'));
  assert.ok(readme.includes('a toast says Archived and has **Undo**; a session with no message of its own has nothing to keep, so its toast says "Closed …" and has no **Undo**;'), 'the README says so');
});

test('SETTINGS-6: the README names every page of the Settings list, in its order, Phones too', () => {
  const titles = {};
  for (const f of fs.readdirSync(path.join(ROOT, 'web')).filter((n) => n.endsWith('.js'))) {
    for (const m of read(`web/${f}`).matchAll(/registerSettingsPage\(\{\s*id: '([a-z-]+)', title: (?:'([^']+)'|(NAME))/g)) titles[m[1]] = m[2] || 'Tia';
  }
  const order = Object.fromEntries([.../export const SETTINGS_ORDER = Object\.freeze\(\{([^}]*)\}/.exec(read('web/registry.js'))[1].matchAll(/'?([a-z-]+)'?: (\d+)/g)].map((m) => [m[1], Number(m[2])]));
  const sometimes = ['root', 'handsoff']; // shown only when they apply: named after the list
  const names = Object.keys(order).sort((a, b) => order[a] - order[b]).filter((id) => !sometimes.includes(id)).map((id) => titles[id]);
  assert.ok(names.every(Boolean) && names.includes('Phones'), JSON.stringify(titles));
  const menu = part('README.md', 'The menu and the settings');
  const list = /a short list of pages: (.*?); Hands-off/.exec(menu)[1].replace(/ \([^)]*\)/g, '');
  assert.equal(list, `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`, 'every page, in the order of the list');
  // ROOTUPD-2: there is no phone app; the README says what the page's own line says (web/phones.js).
  assert.ok(menu.includes('Phones (connect your phone, and sign phones out)'), menu);
  assert.doesNotMatch(menu, /Hoprig app/, 'no phone app is named');
  assert.match(read('web/phones.js'), /desc: 'Connect your phone, and sign phones out\.'/, 'the page says the same');
  assert.ok(menu.includes(`${titles.handsoff} and ${titles.root} appear only when they apply`));
});

test('SETTINGS-17: the README and docs/COMPUTERS.md say when the Temporary address changes, in one sentence', () => {
  const ONE = 'a new address each time Hoprig or this computer restarts';
  const link = part('README.md', 'From anywhere: the public link');
  assert.ok(link.includes(`**Temporary**: ${ONE} (\`https://….trycloudflare.com\`); nothing to set up.`), link);
  assert.ok(!link.includes('address each time it starts'));
  const doc = part('docs/COMPUTERS.md', 'From anywhere: the public link');
  assert.ok(doc.includes(`*Temporary* gives ${ONE}, with nothing to set up`), doc);
});
