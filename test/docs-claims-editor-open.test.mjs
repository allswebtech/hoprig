// README sentences on what the editor opens (lane editor, 16 Dec 2026), each asked of the code it describes: Open folder
// and Open file anywhere the user can open, pictures, PDF, Markdown's Preview, text up to 5 MB, Download for the rest,
// and who may reach outside the folders of the setting.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';

const read = (f) => fs.readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');
const flat = (f) => read(f).replace(/\s+/g, ' ');

test('README: Open folder and Open file, and how each kind of file is shown', () => {
  const doc = flat('README.md');
  assert.ok(doc.includes('**Open folder** and **Open file** (on the editor\'s page and in its menu) open any folder or file your user can open on that computer, also outside the projects, from a path box that completes names.'));
  assert.ok(doc.includes('A picture shows as a picture, a PDF in the browser\'s own viewer, a Markdown file has **Preview**, any other text file opens as text up to 5 MB; another file says it cannot be shown here and offers **Download**.'));
  assert.match(read('web/editor/index.js'), /label: 'Open folder'[\s\S]*label: 'Open file'/);
  assert.match(read('web/editor/workbench.js'), /label: 'Open folder'[\s\S]*label: 'Open file'/);
  assert.match(read('web/editor/viewers.js'), /h\('img\.ed-img'[\s\S]*h\('iframe\.ed-pdf'/);
  assert.match(read('web/editor/tabs.js'), /h\('span', t\.mdPreview \? 'Edit' : 'Preview'\)/);
  assert.match(read('web/editor/tabs.js'), /'This file cannot be shown here\.'/);
  assert.match(read('src/editor/files.mjs'), /export const MAX_BYTES = 5 \* 1024 \* 1024;/);
});

test('README: the editor reaches outside the folders only for the owner\'s own page', () => {
  assert.ok(flat('README.md').includes('The editor opens any folder your user can open, only for you: your signed-in page, or a main computer of yours that relays its own page; Tia and another dashboard\'s token keep to those folders.'));
  const reach = read('src/editor/reach.mjs');
  assert.match(reach, /ownerPageOnly\(req, sctx,/);
  assert.match(reach, /\? diskRoots\(\) : reachRoots\(sctx\.config\(\)\.server\)/);
});
