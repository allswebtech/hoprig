// The editor page's own logic, without a browser: its addresses, the leave guard's reading of an address, quick open's
// matching, the search highlight, the worker per language, git's letters, and what it registers (the page, Settings →
// Editor, a session's "Open code"). The page itself is proven in a real browser on an isolated dashboard.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const WEB = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'web');

// Just enough of a DOM for the modules to load.
class FakeNode {}
class FakeElement extends FakeNode {
  constructor(tag) {
    super();
    Object.assign(this, { tag, className: '', dataset: {}, style: {}, children: [] });
  }
  setAttribute() {}
  addEventListener() {}
  append(...n) {
    this.children.push(...n);
  }
}
globalThis.Node ??= FakeNode;
globalThis.document ??= {
  createElement: (t) => new FakeElement(t),
  createElementNS: (ns, t) => new FakeElement(t),
  createTextNode: (t) => t,
  getElementById: () => null,
  addEventListener: () => {},
  visibilityState: 'visible',
};

const { badgeOf, codeHash, cursorText, indentText } = await import('../../web/editor/workbench.js');
const { folderName } = await import('../../web/editor/places.js');
const { _codeTarget, editorButton, editorPanel } = await import('../../web/editor/index.js');
const { fuzzy, matchSpan } = await import('../../web/editor/search.js');
const { workerFor } = await import('../../web/editor/monaco.js');
const { changeCount, inside, markClass, marksOf } = await import('../../web/editor/scm.js');
const { pageById, registeredSessionActions, registeredSettingsPages } = await import('../../web/registry.js');

test('addresses: #/code?dir=…&file=…&line=…&view=…, for this computer or another', () => {
  assert.equal(codeHash('/home/a/shop', {}, null), '#/code?dir=%2Fhome%2Fa%2Fshop');
  assert.equal(codeHash('/p', { file: 'src/a b.ts', line: 3, view: 'changes' }, null), '#/code?dir=%2Fp&file=src%2Fa+b.ts&line=3&view=changes');
  assert.equal(codeHash('/p', {}, 'laptop'), '#/m/laptop/code?dir=%2Fp');
  // The guard reads them back: which computer, which folder.
  const t = _codeTarget(codeHash('/p', { file: 'x.md' }, 'laptop'));
  assert.deepEqual([t.machine, t.query.get('dir'), t.query.get('file')], ['laptop', '/p', 'x.md']);
  assert.equal(_codeTarget('#/code').machine, null);
  for (const other of ['#/workspace', '#/codex?dir=%2Fp', '#/m/laptop/workspace', '#/s/code']) assert.equal(_codeTarget(other), null, other);
});

test('quick open: the name before the folders, every letter in order, nothing that does not fit', () => {
  const files = ['src/lib/cart.ts', 'src/cart/index.ts', 'docs/carton.md', 'README.md'];
  const best = (q) => files.map((p) => [fuzzy(q, p), p]).filter((x) => x[0] >= 0).sort((a, b) => b[0] - a[0]).map((x) => x[1]);
  assert.equal(best('cart.ts')[0], 'src/lib/cart.ts');
  assert.equal(best('cart')[0], 'src/lib/cart.ts', 'a name that starts with it first');
  assert.ok(best('cart').includes('src/cart/index.ts'), 'a folder that holds it still fits');
  assert.deepEqual(best('rdme'), ['README.md'], 'letters in order');
  assert.deepEqual(best('zzz'), []);
  assert.equal(fuzzy('', 'a'), 0);
});

test('search: the match is found again in the line for its highlight, with the same switches as the search', () => {
  assert.deepEqual(matchSpan('const Needle = 1;', 7, { q: 'needle' }), [6, 12]);
  assert.equal(matchSpan('const Needle = 1;', 7, { q: 'needle', caseSensitive: true }), null);
  assert.deepEqual(matchSpan('needles and needle', 1, { q: 'needle', word: true }), [12, 18], 'a whole word');
  assert.deepEqual(matchSpan('return total(prices);', 8, { q: 'tot[a-z]l\\(', regex: true }), [7, 13]);
  assert.deepEqual(matchSpan('a.b axb', 1, { q: 'a.b' }), [0, 3], 'a plain search takes the dot literally');
  assert.equal(matchSpan('x', 1, { q: '(', regex: true }), null, 'a bad expression marks nothing');
});

test('workers: each language gets the worker file Monaco ships for it', () => {
  assert.deepEqual(['typescript', 'javascript', 'json', 'css', 'scss', 'less', 'html', 'handlebars', 'razor', 'markdown', 'python'].map(workerFor),
    ['ts', 'ts', 'json', 'css', 'css', 'css', 'html', 'html', 'html', 'editor', 'editor']);
});

test('git\'s letters for the Explorer and the lists: conflicts first, then not staged, then staged; new files are U', () => {
  const m = marksOf({ repo: true, staged: [{ path: 'a', x: 'A' }, { path: 'b', x: 'M' }], changes: [{ path: 'b', y: 'D' }], untracked: [{ path: 'c' }], conflicts: [{ path: 'd' }] });
  assert.deepEqual([...m], [['a', 'A'], ['b', 'D'], ['c', 'U'], ['d', '!']]);
  assert.deepEqual(['M', 'A', 'U', 'D', '!', 'R'].map(markClass), ['mod', 'new', 'new', 'del', 'conflict', 'mod']);
  assert.equal(marksOf({ repo: false }).size, 0);
  assert.equal(marksOf(null).size, 0);
  // The badge counts files, as Workspace does: staged and changed again (MM) is one, a staged rename is one.
  assert.equal(marksOf({ repo: true, staged: [{ path: 'a', x: 'M' }, { path: 'n', from: 'o', x: 'R' }], changes: [{ path: 'a', y: 'M' }], untracked: [], conflicts: [] }).size, 2);
});

test('what it registers: the page (not in the navigation), the editor card of Settings → Appearance, "Open code" for a session', async () => {
  const p = pageById('code');
  assert.ok(p && p.group === null && p.navAs === 'workspace' && p.perComputer);
  const ids = registeredSettingsPages().map((x) => x.id);
  assert.ok(!ids.includes('editor'), 'no page of its own: its choices are the Editor card of Appearance');
  assert.equal(typeof editorPanel, 'function');
  const a = registeredSessionActions().find((x) => x.id === 'editor');
  assert.ok(a && a.label === 'Open code');
  assert.equal(await a.describe({ name: 'nope', machine: null }), null, 'a session whose folder is not known: no row');
  assert.equal(editorButton(''), null);
  const app = fs.readFileSync(path.join(WEB, 'app.js'), 'utf8');
  assert.match(app, /'\/settings\/vscode': '\/settings\/editor'/, 'the old Settings → VS Code address lands on Settings → Editor (settings.js sends it on to Appearance)');
  assert.match(app, /page\.render\(\{ frame, connectionBanner, sub: p\[2\] \|\| '', query \}\)/, 'the router hands the page its query');
  assert.match(fs.readFileSync(path.join(WEB, 'index.html'), 'utf8'), /href="editor\/editor\.css"/);
});

test('the page loads Monaco only from this dashboard, and sets its workers after editor.main (which sets blob: ones)', () => {
  const src = fs.readFileSync(path.join(WEB, 'editor', 'monaco.js'), 'utf8');
  assert.match(src, /api\('~\/vendor\/monaco\.json'\)/, 'never through another computer');
  const load = src.indexOf("window.require(['vs/editor/editor.main']");
  const env = src.indexOf('self.MonacoEnvironment =');
  assert.ok(load > 0 && env > load, 'the environment is set after editor.main loaded');
  assert.doesNotMatch(src.replace(/^\s*\/\/.*$/gm, ''), /blob:|eval\(/, 'no blob: worker and no eval in the code');
});

test('folder names and folders inside one, on POSIX and Windows alike', () => {
  assert.equal(folderName('/home/a/shop/'), 'shop');
  assert.equal(folderName('C:\\work\\shop'), 'shop');
  assert.equal(folderName('/'), '/');
  assert.equal(inside('/home/a/shop', 'code/web'), '/home/a/shop/code/web');
  assert.equal(inside('C:\\work\\shop\\', 'code/web'), 'C:\\work\\shop\\code\\web');
});

test('the status bar says "Tab Size" for a file indented with tabs and "Spaces" otherwise, as VS Code does', () => {
  assert.equal(indentText({ insertSpaces: false, tabSize: 2 }), 'Tab Size: 2');
  assert.equal(indentText({ insertSpaces: true, tabSize: 4 }), 'Spaces: 4');
});

test('the Explorer\'s icon counts the files with unsaved changes, Source Control\'s its changes, Search nothing', () => {
  const counts = { changes: 4, dirty: 2 };
  assert.deepEqual(['explorer', 'search', 'changes'].map((id) => badgeOf(id, counts)), [2, 0, 4]);
  assert.equal(badgeOf('explorer', { changes: 4, dirty: 0 }), 0, 'no badge without an unsaved file');
});

test('the status bar names the place and the selection as VS Code does, several cursors without a line', () => {
  assert.equal(cursorText({ line: 2, col: 10 }), 'Ln 2, Col 10');
  assert.equal(cursorText({ line: 1, col: 7, selected: 6 }), 'Ln 1, Col 7 (6 selected)');
  assert.equal(cursorText({ line: 2, col: 10, selected: 6, cursors: 2 }), '2 selections (6 characters selected)');
  assert.equal(cursorText({ line: 2, col: 10, cursors: 3 }), '3 selections');
});

test('the terminal panel hides the session page\'s controls by their one marker, never by their class names', async () => {
  const { CHROME, chrome } = await import('../../web/sessionchrome.js');
  assert.deepEqual(chrome(), { [CHROME]: 'bar' });
  assert.deepEqual(chrome('keys'), { [CHROME]: 'keys' });
  const css = fs.readFileSync(path.join(WEB, 'editor', 'editor.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  const panel = css.split('\n').filter((l) => l.includes('ed-term-panel')).join('\n');
  // Nothing of the session page's own class names: they change with that page (some were renamed before).
  assert.doesNotMatch(panel, /\.(sessbar|quick-row|keybar|composer|limitbox)\b/);
  const always = css.split(/@media[^{]*\{[^{}]*(\{[^{}]*\}[^{}]*)*\}/).join('');
  assert.match(always, /html\.ed-term-panel \[data-chrome="bar"\] \{ display: none/, 'the bar, quick keys, message box and limit box go');
  assert.doesNotMatch(always, /data-chrome="keys"/, 'the key bar is not hidden for every pointer');
  assert.match(css, /@media \(pointer: fine\) \{ html\.ed-term-panel \[data-chrome="keys"\] \{ display: none/, 'a touch screen keeps Esc, Tab, Ctrl and arrows');
  // The session page marks its controls where it makes them.
  const session = fs.readFileSync(path.join(WEB, 'session.js'), 'utf8');
  for (const spec of ["h('header.sessbar', chrome()", "h('div.quick-row', chrome()", "h('div.composer', chrome()", "'aria-label': 'Keys', ...chrome('keys')"]) assert.ok(session.includes(spec), spec);
  assert.ok(fs.readFileSync(path.join(WEB, 'lib.js'), 'utf8').includes("h('div.limitbox', { role: 'alert', ...chrome() }"), 'the limit box');
});

test('on a touch screen Search\'s Replace All, the Replace toggle and the three switches have the kit\'s tap size', () => {
  const css = fs.readFileSync(path.join(WEB, 'editor', 'editor.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  const coarse = [...css.matchAll(/@media \(pointer: coarse\) \{([\s\S]*?)\n?\}\n/g)].map((m) => m[1]).join('\n');
  for (const sel of ['.ed-replace-toggle', '.ed-search-replace .btn.icon', '.ed-flags .ed-flag']) {
    const rule = coarse.split('\n').find((l) => l.includes(sel) && l.includes('{'));
    assert.ok(rule && /min-width: var\(--tap\)/.test(rule) && /min-height: var\(--tap\)/.test(rule), sel);
  }
});

test('Source Control\'s badge counts as VS Code\'s git: a file staged and changed again counts twice', () => {
  const e = (path) => ({ path });
  const st = { repo: true, staged: [e('a.js'), e('b.js')], changes: [e('a.js')], untracked: [e('new.txt')], conflicts: [e('c.js')] };
  assert.equal(changeCount(st), 5);
  assert.equal(marksOf(st).size, 4, 'the Explorer still marks each file once');
  assert.equal(changeCount(null), 0);
  assert.equal(changeCount({ repo: false }), 0);
});

test('a theme change before the code editor has loaded throws nothing (it only tells the page)', async () => {
  const { followTheme } = await import('../../web/editor/monaco.js');
  let changed = null;
  const keep = { mo: globalThis.MutationObserver, root: document.documentElement };
  globalThis.MutationObserver = class {
    constructor(cb) {
      changed = cb;
    }
    observe() {}
    disconnect() {}
  };
  document.documentElement = { dataset: { theme: 'dark' } };
  const seen = [];
  try {
    const stop = followTheme((dark) => seen.push(dark));
    changed();
    stop();
  } finally {
    globalThis.MutationObserver = keep.mo;
    document.documentElement = keep.root;
  }
  assert.deepEqual(seen, [true]);
});

test('DESKTOP-13: on a touch screen a tap on a change row never shows its hidden Stage button over the Actions button', () => {
  // A tap gives the row :hover and :focus-within. The rules that show the row's tools then must lose to the phone's
  // rule, or the Stage button lands over Actions before the click and the tap stages the file.
  const css = fs.readFileSync(path.join(WEB, 'editor', 'editor.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  const at = css.indexOf('@media (pointer: coarse)', css.indexOf('.ed-change-tools'));
  assert.ok(at > 0, 'the phone rule for the change rows');
  const coarse = /@media \(pointer: coarse\) \{([\s\S]*?)\n\}\n/.exec(css.slice(at))[1];
  const shown = [...css.slice(0, at).matchAll(/([^{}\n]+)\{[^}]*display: flex[^}]*\}/g)].map((m) => m[1])
    .flatMap((s) => s.split(',').map((x) => x.trim())).filter((s) => s.endsWith('.ed-change-tools'));
  assert.ok(shown.length >= 2, `the rules that show the tools: ${shown}`);
  const hidden = [...coarse.matchAll(/([^{}\n]+)\{[^}]*display: none[^}]*\}/g)].map((m) => m[1])
    .flatMap((s) => s.split(',').map((x) => x.trim()));
  for (const sel of shown) assert.ok(hidden.includes(sel), `the phone rule hides "${sel}" with the same weight, after it`);
});

test('DESKTOP-10 and DESKTOP-11: a tab that cannot show its file says why and offers what can be done', async () => {
  const { downloadUrl, tabNote } = await import('../../web/editor/tabs.js');
  const large = tabNote('large', { path: 'logs/big.log', size: 17 * 1024 * 1024 });
  assert.equal(large.text, 'This file is too large to open here (more than 5 MB).');
  assert.equal(large.sub, 'big.log · 17 MB');
  assert.deepEqual(large.actions, ['download']);
  const binary = tabNote('binary', { path: 'blob.bin', size: 1024 });
  assert.equal(binary.text, 'This file cannot be shown here.');
  assert.deepEqual(binary.actions, ['download']);
  const missing = tabNote('missing', { path: 'docs/nothere.txt', label: 'shop' });
  assert.equal(missing.text, 'nothere.txt is not in shop: it was deleted or moved, or the address is old.');
  assert.deepEqual(missing.actions, ['make', 'close']);
  // The download is the editor's own raw route (sent as an attachment, never shown as a page), so a folder outside
  // the setting's folders downloads too.
  assert.equal(downloadUrl('/home/a/shop', 'logs/big.log'), '/api/code/raw?root=%2Fhome%2Fa%2Fshop&path=logs%2Fbig.log&download=1');
  assert.equal(downloadUrl('C:\\p', 'a/b.bin'), '/api/code/raw?root=C%3A%5Cp&path=a%2Fb.bin&download=1');
});

test('DESKTOP-22 and DESKTOP-6: a name that is there already is said in the sheet, which keeps what was typed', async () => {
  const { clash } = await import('../../web/editor/explorer.js');
  const entries = [{ name: 'README.md', kind: 'file' }, { name: 'src', kind: 'dir' }];
  assert.equal(clash(entries, 'README.md'), 'README.md is already there: choose another name.');
  assert.equal(clash(entries, ' src '), 'src is already there: choose another name.');
  assert.equal(clash(entries, 'new.txt'), '');
  assert.equal(clash(undefined, 'README.md'), '', 'a folder not read yet: the server still refuses it');
  const src = fs.readFileSync(path.join(WEB, 'editor', 'explorer.js'), 'utf8');
  assert.equal((src.match(/check: \(v\) => checkName\(v\) \|\|[^\n]*clash\(kids\.get\(dir\), v/g) || []).length, 2, 'New file or folder, and Rename');
});

test('DESKTOP-21: the editor deletes into the same trash as Files, with Undo; for good only where the trash cannot take it', () => {
  const src = fs.readFileSync(path.join(WEB, 'editor', 'explorer.js'), 'utf8');
  assert.match(src, /api\('\/api\/files\/trash', \{ paths: \[full\] \}\)/);
  assert.match(src, /api\('\/api\/files\/trash\/restore', \{ id \}\)/);
  assert.match(src, /action: \{ label: 'Undo'/);
  assert.match(src, /x\.code === 'other-disk'/, 'too big for the trash from another disk: for good, asked first');
  assert.match(src, /ok: 'Delete for good'/);
  assert.doesNotMatch(src, /is deleted from the disk|'From the disk'/, 'the old words');
});

test('DESKTOP-18: the editor says where its choices are kept in the words of the other settings, and links to no page it is on', () => {
  const index = fs.readFileSync(path.join(WEB, 'editor', 'index.js'), 'utf8');
  const sentence = 'Saved on this device only.';
  for (const f of ['settings.js', 'voice.js']) assert.ok(fs.readFileSync(path.join(WEB, f), 'utf8').includes(sentence), f);
  assert.ok(index.includes(`desc: ['${sentence}`), 'the Editor card');
  assert.doesNotMatch(index, /in this browser|In this browser/i);
  assert.doesNotMatch(fs.readFileSync(path.join(WEB, 'editor', 'workbench.js'), 'utf8'), /in this browser/);
  const card = index.slice(index.indexOf('export function editorPanel'));
  assert.doesNotMatch(card, /#\/settings\/appearance/, 'the card is on Settings → Appearance itself');
});

test('DESKREST-5: a merge that is going on is said above its conflicts, with what to do next', async () => {
  const { mergeLine } = await import('../../web/editor/scm.js');
  const st = (conflicts, branch = 'other') => ({ repo: true, branch: 'main', merging: { branch, message: '' }, conflicts: conflicts.map((p) => ({ path: p })), staged: [], changes: [], untracked: [] });
  assert.equal(mergeLine({ repo: true, merging: null, conflicts: [] }), '');
  assert.equal(mergeLine(st(['README.md'])), 'Merging other into main. In each file under Merge conflicts, keep what should stay between the <<<<<<< and >>>>>>> lines and delete the marker lines; then Mark as resolved and Commit.');
  assert.equal(mergeLine(st([])), 'Merging other into main: every conflict is resolved. Commit to finish the merge.');
  assert.match(mergeLine(st(['a'], null)), /^Merging into main\. /, 'a merge whose branch git does not name');
  const scm = fs.readFileSync(path.join(WEB, 'editor', 'scm.js'), 'utf8');
  assert.match(scm, /'Stop the merge'/);
  assert.match(scm, /git\/merge-abort/);
});

test('DESKREST-3: Amend the last commit by the Commit button and in the palette', async () => {
  const { COMMANDS } = await import('../../web/editor/commands.js');
  const c = COMMANDS.find((x) => x.id === 'amend');
  assert.ok(c && /^Git: Commit \(Amend\)$/.test(c.label) && c.keys.length, 'the palette finds it by "commit" and by "amend"');
  const scm = fs.readFileSync(path.join(WEB, 'editor', 'scm.js'), 'utf8');
  assert.match(scm, /'Amend the last commit'/);
  assert.match(scm, /wb\.post\('git\/commit', \{ message: text, amend \}\)/);
  const wbs = fs.readFileSync(path.join(WEB, 'editor', 'workbench.js'), 'utf8');
  assert.match(wbs, /amend: \(\) => \{/);
});

test('DESKREST-4: a branch that is not published says how to publish it, in the Terminal, naming the remote', async () => {
  const { publishWords } = await import('../../web/editor/scm.js');
  const st = (remotes, o = {}) => ({ repo: true, branch: 'main', upstream: null, remotes, ...o });
  assert.equal(publishWords(st(['origin'], { upstream: 'origin/main' })), null, 'published: nothing to say');
  assert.deepEqual(publishWords(st(['origin'])), { title: 'Publish main', text: 'main is not on origin yet. To publish it, run git push -u origin main in the Terminal.' });
  assert.equal(publishWords(st([])).text, 'This repository has no remote yet. In the Terminal, add one (git remote add origin followed by its address), then run git push -u origin main.');
  assert.equal(publishWords(st(['origin', 'fork'])).text, 'main is not on origin or fork yet. To publish it, run git push -u origin main in the Terminal (or fork for the other remote).');
  assert.equal(publishWords(st(['origin'], { branch: null, detached: true })), null, 'a detached head has no branch to publish');
  const scm = fs.readFileSync(path.join(WEB, 'editor', 'scm.js'), 'utf8');
  assert.match(scm, /ok: 'Open the Terminal'/);
  assert.match(scm, /wb\.showTerminal\(\)/);
  assert.match(fs.readFileSync(path.join(WEB, 'editor', 'workbench.js'), 'utf8'), /wb\.showTerminal = \(\) => \{/);
});

test('DESKREST-2: the discard sheet says what happens to the file, and names files only when there are several', async () => {
  const { discardWords } = await import('../../web/editor/scm.js');
  const t = (p) => ({ path: p, x: '.', y: 'M' });
  const n = (p) => ({ path: p, x: '?', y: '?' });
  assert.deepEqual(discardWords([t('src/a.js')]), { title: 'Discard the changes to a.js?', text: 'a.js goes back to its staged or committed version; your changes to it are lost.' });
  assert.deepEqual(discardWords([n('new.txt')]), { title: 'Discard the changes to new.txt?', text: 'new.txt is a new file, not in git: it is deleted.' });
  assert.deepEqual(discardWords([t('a.js'), t('b.js')]), { title: 'Discard 2 changes?', text: 'a.js, b.js. The files go back to their staged or committed version; your changes to them are lost.' });
  assert.equal(discardWords([t('a.js'), n('new.txt')]).text, 'a.js, new.txt. 1 new file is deleted; the others go back to their staged or committed version, and your changes to them are lost.');
  assert.equal(discardWords([n('x'), n('y')]).text, 'x, y. These new files are deleted.');
  assert.match(discardWords(Array.from({ length: 8 }, (_, i) => t(`f${i}`))).text, /^f0, f1, f2, f3, f4, f5 and 2 more\. /);
});

test('DESKREST-6: the page title names the open file after the folder, so two Editor windows read apart', async () => {
  const { titleOf } = await import('../../web/editor/workbench.js');
  assert.equal(titleOf('shop', null), 'shop');
  assert.equal(titleOf('shop', { path: 'src/a.js' }), 'shop · a.js');
  assert.equal(titleOf('shop', { path: 'long.txt', kind: 'diff' }), 'shop · long.txt');
  const src = fs.readFileSync(path.join(WEB, 'editor', 'workbench.js'), 'utf8');
  assert.match(src, /pageNotify\.setTitleBase\(titleOf\(label, t\)\)/, 'said again when another tab comes forward');
});

// "Two files side by side": the Editor has one tab group, so Open to the Side is a second Editor window beside this one,
// the two as halves of the desktop. Only in a window of the desktop (a wide screen): a phone or a page outside the
// desktop has no second window, so there the command and the menu row are not offered.
test('DESKREST-7: Open to the Side opens a second Editor window and snaps the two to halves, on the desktop only', async () => {
  const { COMMANDS, commandsHere, createKeyReader, strokeOf } = await import('../../web/editor/commands.js');
  const c = COMMANDS.find((x) => x.id === 'openToSide');
  assert.ok(c, 'the palette entry');
  assert.match(c.label, /Split Editor/);
  assert.match(c.label, /Open to the Side/);
  assert.deepEqual(c.keys, ['Ctrl+\\'], "VS Code's key");
  assert.equal(strokeOf({ code: 'Backslash', key: '\\', ctrlKey: true }), 'Ctrl+\\');
  assert.ok(!commandsHere(false).some((x) => x.id === 'openToSide'), 'not offered outside a desktop window');
  assert.ok(commandsHere(true).some((x) => x.id === 'openToSide'));
  assert.equal(commandsHere(false).length, COMMANDS.length - 1);
  assert.deepEqual(createKeyReader(commandsHere(true)).read('Ctrl+\\'), { id: 'openToSide' });
  assert.equal(createKeyReader(commandsHere(false)).read('Ctrl+\\'), null);
  const wbs = fs.readFileSync(path.join(WEB, 'editor', 'workbench.js'), 'utf8');
  assert.match(wbs, /commandsHere\(BARE\)/, 'the palette, the keys and the shortcuts sheet of this page');
  assert.match(wbs, /openToSide: \(\) => /);
  assert.match(wbs, /tellDesktop\(\{ type: 'hoprig:side', hash: codeHash\(root, \{ file: p \}, here\) \}\)/);
  const ex = fs.readFileSync(path.join(WEB, 'editor', 'explorer.js'), 'utf8');
  assert.match(ex, /!isDir && wb\.openToSide \? \{ value: 'side', label: 'Open to the Side'/, "a file's menu, on the desktop only");
  assert.match(ex, /what === 'side'\) wb\.openToSide\(p\)/);
  const wm = fs.readFileSync(path.join(WEB, 'desktop', 'wm.js'), 'utf8');
  assert.match(wm, /e\.data\.type === 'hoprig:side' && \/\^#\\\/\[\^\\s<>"'\]\{0,2000\}\$\/\.test\(e\.data\.hash \|\| ''\)\) beside\(v\.id, e\.data\.hash\)/);
  assert.match(fs.readFileSync(path.join(WEB, 'desktop', 'index.js'), 'utf8'), /beside: \(fromId, hash\) => openBeside\(desk\.wm, area, fromId, hash\)/);
  // The desktop's side: the asking window to the left half, a second window of its app to the right one.
  globalThis.document.querySelector ??= () => null;
  const { openBeside } = await import('../../web/desktop/beside.js');
  const calls = [];
  const wmOf = (open = true) => ({
    list: () => [{ id: 'w1', app: 'editor' }],
    canOpen: () => open,
    setSnap: (id, snap) => calls.push(['snap', id, snap]),
    open: (app, hash, o) => (calls.push(['open', app, hash, o.snap]), 'w2'),
  });
  assert.equal(openBeside(wmOf(), { clientWidth: 1280 }, 'w1', '#/code?dir=%2Fp&file=b.js'), 'w2');
  assert.deepEqual(calls, [['snap', 'w1', 'l'], ['open', 'editor', '#/code?dir=%2Fp&file=b.js', 'r']]);
  calls.length = 0;
  assert.equal(openBeside(wmOf(false), { clientWidth: 1280 }, 'w1', '#/code?dir=%2Fp'), null, 'past the window limit');
  assert.equal(openBeside(wmOf(), { clientWidth: 1280 }, 'nope', '#/code?dir=%2Fp'), null, 'a window that is gone');
  assert.deepEqual(calls, [], 'nothing snapped where nothing opens');
});
