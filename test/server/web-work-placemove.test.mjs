// Today keeps one line for the open tasks without a date (PROJECTS-28); a new place for the list says first that the
// tasks stay where they are, and the page is drawn again from the new place (PROJECTS-50).
import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import '../chat/fakedom.mjs';

globalThis.location ||= { hash: '#/work', pathname: '/', protocol: 'http:', hostname: 'localhost', origin: 'http://localhost', href: '' };
globalThis.localStorage ||= { getItem: () => null, setItem() {}, removeItem() {} };
globalThis.matchMedia ||= () => ({ matches: false, addEventListener() {} });
const { noDateLine, placeChangeWords } = await import('../../web/work.js');
const src = fs.readFileSync(new URL('../../web/work.js', import.meta.url), 'utf8');

test('PROJECTS-28: the open tasks without a date are counted for Today; done, dropped and dated ones are not', () => {
  assert.equal(noDateLine([{ status: 'open', date: null }]), '1 task without a date');
  assert.equal(noDateLine([{ status: 'open', date: null }, { status: 'open' }, { status: 'open', date: '2026-12-09' }, { status: 'done', date: null }, { status: 'dropped' }]), '2 tasks without a date');
  assert.equal(noDateLine([{ status: 'done', date: null }]), null);
  assert.equal(noDateLine([]), null);
});

test('PROJECTS-28: Today draws that line, as a way to Tasks', () => {
  const today = src.slice(src.indexOf('function paintToday'), src.indexOf('const plansToLook'));
  assert.match(today, /noDateLine\(data\.items\)/);
  assert.match(today, /href: '#\/work\/tasks'/);
  assert.match(today, /'It is under No date in Tasks\.' : 'They are under No date in Tasks\.'/, 'one task: it is, not they are');
});

const brain = { settings: { place: 'brain', project: '', path: 'docs/plans' }, place: { kind: 'brain', label: 'ai_brain/work' }, items: [{ id: 'a' }, { id: 'b' }, { id: 'c' }, { id: 'd' }] };

test('PROJECTS-50: a move to a project says that the tasks stay in the old place, and how to see them again', () => {
  const w = placeChangeWords(brain, { place: 'project', project: 'acme', path: 'docs/plans' });
  assert.match(w, /^Your 4 tasks stay in ai_brain\/work\./);
  assert.match(w, /acme\/docs\/plans/);
  assert.match(w, /The AI brain/);
});

test('PROJECTS-50: one task is it, not them; a folder not typed yet is not named', () => {
  const one = placeChangeWords({ ...brain, items: [{ id: 'a' }] }, { place: 'project', project: 'acme', path: '' });
  assert.match(one, /^Your 1 task stays in ai_brain\/work\. Nothing is moved: acme keeps a list of its own\. To see it again, choose The AI brain here\.$/);
});

test('PROJECTS-50: nothing to say when the place does not change or the list is empty', () => {
  assert.equal(placeChangeWords(brain, { place: 'brain', project: '', path: 'docs/plans' }), null);
  assert.equal(placeChangeWords({ ...brain, items: [] }, { place: 'project', project: 'acme', path: 'docs/plans' }), null);
  const inAcme = { settings: { place: 'project', project: 'acme', path: 'docs/plans' }, place: { kind: 'project', project: 'acme', label: 'acme/docs/plans' }, items: [{ id: 'a' }] };
  assert.equal(placeChangeWords(inAcme, { place: 'project', project: 'acme', path: 'docs/plans' }), null);
  assert.match(placeChangeWords(inAcme, { place: 'brain', project: 'acme', path: 'docs/plans' }), /^Your 1 task stays in acme\/docs\/plans\./);
});

test('PROJECTS-50: after the place is saved the page is drawn again from the new place', () => {
  const part = src.slice(src.indexOf('export function workSettingsPart'));
  assert.match(part, /placeChangeWords\(w, s\)/);
  assert.match(part, /onSaved\(\)/);
  assert.match(src, /workSettingsPart\(data, \{ onSaved: /);
});
