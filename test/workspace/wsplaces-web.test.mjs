// The Workspace page's sheets and panels (web/wsplaces.js), drawn with just enough of a browser: what the owner reads
// must say what the terminal says (the files of the work question) and what is so (which computer has what).
import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';

class FakeNode {}
class FakeText extends FakeNode {
  constructor(t) {
    super();
    this.text = t;
  }
}
class FakeElement extends FakeNode {
  constructor(tag) {
    super();
    Object.assign(this, { tag, className: '', dataset: {}, style: {}, attrs: {}, children: [], classList: { add() {}, remove() {}, toggle() {} } });
  }
  setAttribute(k, v) {
    this.attrs[k] = v;
  }
  addEventListener() {}
  append(...nodes) {
    for (const n of nodes) this.children.push(n instanceof FakeNode ? n : new FakeText(String(n)));
  }
  replaceChildren(...nodes) {
    this.children = [];
    this.append(...nodes);
  }
  querySelector() {
    return null;
  }
}
globalThis.Node = FakeNode;
globalThis.document ??= {
  createElement: (t) => new FakeElement(t),
  createElementNS: (ns, t) => new FakeElement(t),
  createTextNode: (t) => new FakeText(t),
  getElementById: () => null,
  addEventListener: () => {},
  visibilityState: 'visible',
};
const texts = (n) => (n == null ? [] : n instanceof FakeText ? [n.text] : n.children.flatMap(texts));
const text = (n) => texts(n).join('');

const W = await import('../../web/wsplaces.js');

test('the work question names every file that goes to the wip/ branch, the first 20 and then how many more', () => {
  const q = { ask: 'work', words: 'Commit this work…', repos: [{ repo: 'projects/shop/code/shop-api', files: ['README.md', 'notes-only-here.txt'] }, { repo: 'projects/shop', files: Array.from({ length: 23 }, (_, i) => `f${i}.txt`) }] };
  const t = text(W.workQuestion(q, () => {}));
  assert.match(t, /README\.md/);
  assert.match(t, /notes-only-here\.txt/);
  assert.match(t, /f19\.txt/);
  assert.doesNotMatch(t, /f20\.txt/);
  assert.match(t, /… and 3 more/);
});

test('a drop card for another computer names that computer, never "this computer"', async () => {
  const { activityWords } = await import('../../web/tiaactivity.js');
  const p = { computer: (n) => (n === 'box2' ? 'Build box' : n), provider: (n) => n, chat: (n) => n, tools: 1 };
  for (const action of ['drop', 'drop_check']) {
    const there = activityWords({ tool: 'manage_project', input: { action, project: 'blog', computer: 'box2' } }, p).what;
    assert.match(there, /Build box/, there);
    assert.doesNotMatch(there, /this computer/, there);
    const here = activityWords({ tool: 'manage_project', input: { action, project: 'blog' } }, p).what;
    assert.match(here, /this computer/, here);
  }
});

test('this computer\'s row says "now" only when it is what its disk has', () => {
  assert.match(W.asOfWords({ mine: true, fromDisk: true, written: 0 }), /now/);
  const file = W.asOfWords({ mine: true, fromDisk: false, written: Date.parse('2026-11-02T08:00:00Z') });
  assert.doesNotMatch(file, /now/);
  assert.match(file, /as of/);
});

test('Your computers: a refused file and a label conflict are shown; a group\'s member stays, a group is named as one', () => {
  const who = {
    label: 'desk',
    computers: [{ label: 'desk', mine: true, fromDisk: true, here: ['blog', 'kits', 'kits/packs/tool', 'kits/packs/tool/code/tool-core', 'shop', 'shop/code/shop-api'], written: 0, old: false }],
    unknown: [],
    refused: [{ name: 'box4.json', why: 'it is not valid JSON' }],
    conflicts: [{ label: 'box3', why: 'ai_brain/computers/box3.json holds another computer\'s id' }],
    entries: [{ kind: 'project', name: 'blog' }, { kind: 'group', name: 'kits' }, { kind: 'project', name: 'kits/packs/tool' }, { kind: 'project', name: 'shop' }],
  };
  const t = text(W.computersPanel(who));
  assert.match(t, /box4/);
  assert.match(t, /refused \(it is not valid JSON\)/);
  assert.match(t, /box3/);
  assert.match(t, /kits\/packs\/tool/);
  assert.match(t, /kits \(group\)/);
  assert.doesNotMatch(t, /shop-api|tool-core/);
});

test('another project needs it: the sheet asks the terminal\'s question, unticked; only his press sends needed: true', async () => {
  const fs = await import('node:fs');
  const q = { ask: 'needed', by: ['blog'], words: 'Drop shop all the same?', why: 'blog needs shop: it names it in "needs" and its sessions read it.', later: 'Without it here, a session there cannot read it until  hoprig get shop  brings it back.' };
  let said = null;
  const el = W.neededQuestion(q, (e) => (said = e.target.checked));
  const t = text(el);
  assert.match(t, /blog needs shop: it names it in "needs" and its sessions read it\./);
  assert.match(t, /until {2}hoprig get shop {2}brings it back/);
  assert.match(t, /Drop shop all the same\?/);
  const find = (n, tag) => (n instanceof FakeElement ? (n.tag === tag ? n : n.children.map((c) => find(c, tag)).find(Boolean)) : null);
  const box = find(el, 'input');
  assert.equal(box.attrs.type || box.type, 'checkbox');
  assert.notEqual(box.checked, true, 'nothing is answered for him');
  assert.equal(said, null);
  // The sheet draws it as its own question (never as the typed-name one) and sends needed only from that answer.
  const src = fs.readFileSync(new URL('../../web/wsplaces.js', import.meta.url), 'utf8');
  assert.match(src, /q\.ask === 'needed'\) \{\s*qs\.push\(neededQuestion\(q, \(e\) => \(\(answers\.needed = e\.target\.checked\), update\(\)\)\)\)/);
  assert.match(src, /needed: false, work: false/);
  assert.match(src, /\.\.\.\(answers\.needed \? \{ needed: true \} : \{\}\)/);
});

test('the drop sheet opened for another computer names it in its title', () => {
  assert.equal(W.dropTitle('blog', 'Build box'), 'Drop blog from Build box');
  assert.equal(W.dropTitle('shop'), 'Drop shop from this computer');
});

test('a sheet opened from the address clears its query when it closes and gives focus to the heading', async () => {
  const fs = await import('node:fs');
  const src = fs.readFileSync(new URL('../../web/projects.js', import.meta.url), 'utf8');
  assert.match(src, /dropSheet\(query\.get\('drop'\)[^\n]*\.then\(closed\)/);
  assert.match(src, /groupSheet\(\{ group: query\.get\('group'\)[^\n]*\.then\(closed\)/);
  assert.match(src, /history\.replaceState\(null, '', path\)/);
});

test('plain words on the sheets: no "it asks:" twice, no "(above)" with nothing above, a group in sentences', () => {
  const c = { lines: ['shop  ~/Workspace/projects/shop', '! it asks: commit the work not committed in projects/shop (1 file)', '✗ something of it exists only here (above)'], questions: [{ ask: 'work' }] };
  const t = text(W.checkView(c));
  assert.doesNotMatch(t, /it asks:/);
  assert.doesNotMatch(t, /\(above\)/);
  const g = W.groupWords({ dir: 'kits', url: 'https://example.com/kits.git', holds: [{ dir: 'packs', parent: 'group' }, { dir: 'builds' }] }).join(' ');
  assert.match(g, /The group kits/);
  assert.match(g, /packs, whose projects come with the group's repository/);
  assert.doesNotMatch(g, /[{}"]/);
});

test('a project on no computer that wrote its file: an unknown one may have it', async () => {
  const { missingCard } = await import('../../web/workspace.js');
  const t = text(missingCard({ label: 'notes', url: 'https://example.com/notes.git' }, [], { unknown: ['lab'] }));
  assert.match(t, /lab has written no file, so it may have it/);
});

test('the group sheet names what the scan adds in the group\'s folder and elsewhere, never the second as the folder\'s', () => {
  const t = W.mapAddedParts({ added: true, mapAdded: ['labs2/tool2', 'notes-app'], mapAddedHere: ['labs2/tool2'], mapAddedElsewhere: ['notes-app'] }).map(text);
  assert.match(t[0], /in its folder now/);
  assert.match(t[0], /labs2\/tool2/);
  assert.doesNotMatch(t[0], /notes-app/);
  assert.match(t[1], /elsewhere in your workspace/);
  assert.match(t[1], /notes-app/);
  // An older computer's answer, the whole list only: named as the scan's, not as the folder's.
  const old = W.mapAddedParts({ added: true, mapAdded: ['notes-app'] }).map(text).join(' ');
  assert.doesNotMatch(old, /in its folder/);
  assert.match(old, /scan of your workspace/);
});

test('PROJECTS-51: Add a group on a map in the old form says why in a full sentence and offers the upgrade right there', () => {
  let pressed = 0;
  const box = W.oldMapBox(() => pressed++);
  const t = text(box);
  assert.match(t, /^Your workspace map is in the old form, which has no groups\. Upgrade it first: nothing on disk changes, and you can undo it on this computer\./);
  assert.match(t, /See what the upgrade changes/);
  assert.doesNotMatch(t, /hoprig workspace/, 'no terminal command on the page');
});

test('PROJECTS-37: a refused drop lists what to do, without the terminal\'s small "nothing was dropped" under it', () => {
  const c = { lines: ['shop  ~/Workspace/projects/shop', '✗ shop: it has no git server yet, so it is only on this computer and could not be got back: put it on a git server first, then drop it', '✗ nothing was dropped'], refusals: [{ repo: 'shop', what: 'it has no git server yet' }], questions: [] };
  const t = text(W.checkView(c));
  assert.match(t, /put it on a git server first, then drop it/);
  assert.doesNotMatch(t, /nothing was dropped/);
});

test('PROJECTSREST-9 a refused check: each refusal in plain words, its git command under a fold, one App button', () => {
  const c = {
    lines: ['app1  ~/Workspace/projects/app1', '✗ projects/app1: a stash with 1 entry (work set aside, in no branch): see it with git stash list', '      git -C ~/Workspace/projects/app1 stash list', '✗ nothing was dropped'],
    refusals: [{ repo: 'projects/app1', what: 'a stash with 1 entry (work set aside, in no branch): see it with git stash list', command: 'git -C ~/Workspace/projects/app1 stash list', says: 'You set aside some work in app1 (a git stash) and it is on no git server: take it back and commit it, or remove it when it is not needed.' }],
    questions: [], folder: '/w/projects/app1',
  };
  const t = text(W.checkView(c));
  assert.match(t, /You set aside some work in app1 \(a git stash\)/);
  assert.doesNotMatch(t, /a stash with 1 entry/, 'the terminal line is not said twice');
  const fold = (n) => (n instanceof FakeElement ? (n.tag === 'details' ? [n] : n.children.flatMap(fold)) : []);
  const folds = fold(W.checkView(c));
  assert.equal(folds.length, 1, 'the command under its own fold');
  assert.match(text(folds[0]), /stash list/);
  assert.match(W.refusedPrompt('app1', c.refusals), /^Before app1 can be taken off this computer/);
  assert.match(W.refusedPrompt('app1', c.refusals), /ask me before you commit, push, merge or delete anything/);
  assert.equal(W.REFUSED_APP, 'Sort it out in the App');
});

test('DARKTABLET-4 a computer with no file in the brain: its label, and a badge that says what is missing', () => {
  const t = text(W.computersPanel({ computers: [], unknown: ['studio'], labels: { studio: 'Studio PC' }, entries: [] }));
  assert.match(t, /Studio PC/);
  assert.doesNotMatch(t, /studio(?! PC)/, 'never its short name as a second name');
  assert.match(t, /no file yet/);
  assert.doesNotMatch(t, /unknown/);
  assert.match(t, /has written no file in the AI brain yet/);
});

test('DARKTABLET-4 the terminal says the same', async () => {
  const { printComputers } = await import('../../src/workspace/cli.mjs');
  let out = '';
  const ui = { out: (s) => (out += `${s}\n`), line: (k, s) => (out += `${s}\n`), note: (s) => (out += `${s}\n`) };
  printComputers(ui, { computers: [], unknown: ['studio'], labels: { studio: 'Studio PC' }, refused: [] });
  assert.match(out, /Studio PC  no file yet: it has written no file in the brain yet/);
  assert.doesNotMatch(out, /unknown/);
});

test('PROJECTSREST-4 Drop it waits for every answer, and says which question waits, by the project name', () => {
  const def = { ask: 'default branch', repo: 'projects/dropme', branch: 'main', commits: 2 };
  const qs = [def, { ask: 'confirm', name: 'dropme', items: 1 }];
  assert.equal(W.waitingWords(qs, { defaults: {} }, ''), 'Choose what happens to the 2 commits on main first.');
  assert.equal(W.waitingWords(qs, { defaults: { 'projects/dropme': 'wip' } }, ''), 'Type dropme to confirm the list first.');
  assert.equal(W.waitingWords(qs, { defaults: { 'projects/dropme': 'wip' } }, 'dropme'), '');
  assert.match(W.waitingWords([{ ask: 'work', repos: [] }], { work: false, defaults: {} }, ''), /^Tick the box about the work that is not committed first/);
  assert.match(W.waitingWords([{ ask: 'needed', by: ['blog'] }], { needed: false, defaults: {} }, ''), /^Tick the box to drop it all the same first/);
  const src = fs.readFileSync(new URL('../../web/wsplaces.js', import.meta.url), 'utf8');
  assert.match(src, /go\.disabled = Boolean\(waiting\)/, 'Drop it is off while a question waits');
  assert.doesNotMatch(src, /Stopped: \$\{stoppedWords/, 'never "Stopped: stopped at …"');
});

test('PROJECTSREST-4 a stopped drop is said once, with the project by its name', () => {
  assert.equal(W.stoppedLine('dropme', { defaults: { 'projects/dropme': 'stop' } }), 'Nothing was dropped: you chose to stop, so dropme stays here.');
  assert.equal(W.stoppedLine('dropme', { defaults: {} }), 'Nothing was dropped: dropme stays here.');
});
