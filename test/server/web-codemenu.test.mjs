// Code in the menu and the phone's bar of four (web/registry.js barPages, morePages; web/shell.js paintNav; web/app.js
// viewMore): Home · Code · Work · More on a phone, and More lists the other main pages before the second group.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';

const R = await import('../../web/registry.js');

test('C2 the bar holds the main pages PHONE_BAR names, in the main order; More the other main pages, then the second group', () => {
  assert.deepEqual(R.PHONE_BAR, ['chat', 'work']);
  assert.ok(Object.isFrozen(R.PHONE_BAR));
  const page = (id, group, order, o = {}) => R.registerPage({ id, title: id, icon: 'info', group, order, render: () => {}, ...o });
  page('computers', 'main', 30);
  page('work', 'main', 5);
  page('providers', 'main', 20, { badge: () => 2 });
  page('chat', 'main', 2);
  page('workspace', 'main', 10);
  page('hidden-main', 'main', 15, { visible: () => false });
  page('settings', 'more', 40);
  page('operator', 'more', 5, { badge: () => 1 });
  page('hidden-more', 'more', 7, { visible: () => false });
  page('computer', null, 100, { navAs: 'computers' });
  assert.deepEqual(R.barPages().map((p) => p.id), ['chat', 'work']);
  assert.deepEqual(R.morePages().map((p) => [p.id, p.count]), [['workspace', 0], ['providers', 2], ['computers', 0], ['operator', 1], ['settings', 0]],
    'the counts carried; a hidden page in neither; a page without a group in neither');
  assert.deepEqual(R.navPages('main').map((p) => p.id), ['chat', 'work', 'workspace', 'providers', 'computers'], 'the wide menu keeps every main page');
});

const src = (f) => fs.readFileSync(new URL(`../../web/${f}`, import.meta.url), 'utf8');

test('W3-7 More lists the Desktop right after Computers, with its line; the wide menu does not', () => {
  assert.deepEqual(R.ALSO_IN_MORE, { desktop: { after: 'computers', sub: 'Files, terminal and logs of the computer' } });
  assert.ok(Object.isFrozen(R.ALSO_IN_MORE) && Object.isFrozen(R.ALSO_IN_MORE.desktop));
  R.registerPage({ id: 'desktop', title: 'Desktop', icon: 'monitor', perComputer: true, render: () => {} });
  const more = R.morePages();
  assert.deepEqual(more.map((p) => p.id), ['workspace', 'providers', 'computers', 'desktop', 'operator', 'settings']);
  assert.equal(more[3].sub, 'Files, terminal and logs of the computer');
  assert.equal(more[3].perComputer, true, 'its row keeps the open computer');
  assert.ok(!R.navPages('more').some((p) => p.id === 'desktop') && !R.navPages('main').some((p) => p.id === 'desktop'), 'the wide menu stays as it is: the page head has Desktop mode there');
  assert.match(src('desktop/index.js'), /^registerPage\(\{ id: 'desktop', title: 'Desktop', icon: 'monitor', perComputer: true, render: viewDesktop \}\);$/m, 'the page registers as before');
  assert.match(src('app.js'), /listRow\(\{ href: p\.perComputer \? link\(`#\/\$\{p\.id\}`\) : `#\/\$\{p\.id\}`, icon: p\.icon, title: p\.title, sub: p\.sub \|\| null,/);
});

test('C3 the chat page is Code in the main menu, second, under Home', () => {
  assert.match(src('chat/page.js'), /^registerPage\(\{ id: 'chat', title: 'Code', icon: 'code', group: 'main', order: 2, render: viewChat \}\);$/m);
  assert.doesNotMatch(src('chat/page.js'), /title: 'App', icon: 'text'/, 'the old line is gone');
});

test('C3 the phone bar is Home, the bar pages and More; More is lit and counted over the pages it lists', () => {
  const shell = src('shell.js');
  const nav = /function paintNav\(side, bottom, pageId\) \{([\s\S]*?)\n\}/.exec(shell)[1];
  assert.match(nav, /const main = \[HOME, \.\.\.navPages\('main'\)\];/, 'the wide menu: every main page');
  assert.match(nav, /const more = navPages\('more'\);/, 'the wide menu: the second group as before');
  assert.match(nav, /const rest = morePages\(\);/);
  assert.match(nav, /const inMore = current === 'more' \|\| rest\.some\(\(p\) => p\.id === current\);/);
  assert.match(nav, /const waiting = rest\.reduce\(\(n, p\) => n \+ p\.count, 0\);/);
  assert.match(nav, /fill\(bottom,\n\s+\[HOME, \.\.\.barPages\(\)\]\.map\(\(p\) => navItem\(p, current, 'tab'\)\),/);
  assert.match(shell, /^\/\/ {3}bottombar {4}phone: Home · Code · Work · More \(More lists the other pages\)$/m);
});

test('C3 More lists the other main pages, then the second group, with its new intro; #/chat is a page address', () => {
  const app = src('app.js');
  const more = /function viewMore\(\) \{([\s\S]*?)\n\}/.exec(app)[1];
  assert.match(more, /intro: 'Everything else: your projects, providers, computers and their desktop, then the Operator, skills, connectors, the AI brain, the assistant and the settings\.',/); // follows on purpose: Connectors joined More
  assert.match(more, /h\('div\.rows', morePages\(\)\.map\(/);
  const list = /export const PAGE_ADDRESSES = \[([\s\S]*?)\];/.exec(app)[1];
  assert.ok(list.includes("'#/chat'"), '#/chat is in PAGE_ADDRESSES');
  assert.match(app, /^\/\/ Routes: #\/ {2}#\/new {2}#\/s\/<session> {2}#\/more {2}#\/chat \(Code\) {2}#\/<page>/m);
});

test('C4 the README menu part and docs/WORK.md name Code and the phone bar of four', () => {
  const doc = (f) => fs.readFileSync(new URL(`../../${f}`, import.meta.url), 'utf8').replace(/\n(?!\n)/g, ' ');
  const readme = doc('README.md');
  assert.ok(readme.includes('**Home** (every chat and session, the ones that need you first), **Code** (the chat you had open last), **Work**, **Workspace**, **Providers**, **Computers**, then under **More**: Operator, Skills, Connectors, AI brain, Tia and Settings. On a phone the bar holds Home, Code, Work and More, and More lists the other pages too.'));
  const work = doc('docs/WORK.md');
  assert.ok(work.includes("**Work** is in the sidebar under Home and Code, and in the phone's bar."));
  assert.doesNotMatch(work, /right under Home/);
});
