// The Go live page as it paints (web/ship.js paintShip, on the page tests' stand-in DOM): the look again every 2.5 s
// while a step runs keeps what the owner picked, typed and opened, and the focus where it was; after a press the focus
// goes to what that press changed.
import assert from 'node:assert/strict';
import test from 'node:test';
import { texts } from '../chat/fakedom.mjs';

const { paintShip } = await import('../../web/ship.js');
const ID = 'a'.repeat(20);
const view = (over = {}) => ({
  project: 'shop', folder: '~/Workspace/projects/shop', base: 'main', cut: null, tap: null, limiter: null, last: null,
  branches: [{ name: 'work/cart', title: null, commits: 1, subject: 'Cart' }, { name: 'work/next', title: null, commits: 1, subject: 'Next' }],
  togethers: [{ id: ID, name: 'alpha', branch: 'work/alpha-all', base: 'main', branches: ['work/cart'], titles: {}, done: ['work/cart'], finished: true, problem: null, conflict: null, tree: 'b'.repeat(40), check: { state: 'ready', passed: 1, failed: 0, notCounted: null, last: { at: new Date().toISOString(), ok: true, commands: [] } } }],
  check: { shown: { commands: ['node -e 0  (up to 10 min)'], hash: 'h1' }, problem: null, confirmed: true },
  live: { shown: { update: ['node deploy.mjs {commit}  (up to 2 min)'], verify: ['http://127.0.0.1:8080/ answers 200 within 4 s'], back: ['node deploy.mjs {before}  (up to 2 min)'], keep: ['data'], restarts: false, turnSeconds: 300, waitSeconds: 120, hash: 'h2' }, problem: null, confirmed: true, restarts: false },
  switches: { auto: false, from: '09:00', to: '18:00', autoBack: false },
  step: { id: '1'.repeat(16), name: 'alpha', part: 'update', runningElsewhere: false },
  ...over,
});
let served = view();
globalThis.fetch = async (u, o = {}) => ({ status: 200, ok: true, json: async () => (o.method === 'POST' ? { ok: true } : u === '/api/ship' ? { projects: ['shop'] } : served) });
const settle = () => new Promise((res) => setTimeout(res, 20));
const sp = (slot, key) => slot.querySelector(`[data-sp=${JSON.stringify(key)}]`);

async function open() {
  const slot = document.createElement('div');
  document.body.append(slot);
  const ui = paintShip(slot);
  for (let i = 0; i < 50 && !sp(slot, 'pick-name'); i++) await settle();
  return { slot, ui };
}

test('the look again during a step keeps the picks, the typed words, the open card and the focus', async () => {
  served = view();
  const { slot, ui } = await open();
  try {
    const box = sp(slot, 'pick:work/next');
    box.checked = true;
    box.listeners.change();
    const name = sp(slot, 'pick-name');
    name.value = 'beta';
    name.listeners.input();
    const card = slot.querySelector('.sp-auto');
    card.open = true;
    card.listeners.toggle();
    const typed = sp(slot, 'auto-typed');
    typed.value = 'sh';
    typed.listeners.input();
    name.focus();
    await ui.refresh(); // what the 2.5 s poll runs
    assert.notEqual(sp(slot, 'pick-name'), name, 'the page was drawn again');
    assert.ok('checked' in sp(slot, 'pick:work/next').attrs, 'work/next is still picked');
    assert.equal('checked' in sp(slot, 'pick:work/cart').attrs, false);
    assert.equal(sp(slot, 'pick-name').value, 'beta');
    assert.ok('open' in slot.querySelector('.sp-auto').attrs, 'the card is still open');
    assert.equal(sp(slot, 'auto-typed').value, 'sh');
    assert.equal(document.activeElement, sp(slot, 'pick-name'), 'the focus is back in the name field');
  } finally {
    ui.stop();
    slot.remove();
  }
});

test('after a press the focus goes to what it changed: the confirmed block, not the check above it', async () => {
  served = view({ step: null, live: { ...view().live, confirmed: false } });
  const { slot, ui } = await open();
  try {
    const block = slot.querySelectorAll('.sp-block').find((b) => texts(b).join('').includes('Going live'));
    const confirm = block.querySelectorAll('button').find((b) => texts(b).join('').includes('I have read them: confirm'));
    served = view({ step: null });
    await confirm.listeners.click();
    await settle();
    const head = document.activeElement;
    assert.equal(head.getAttribute('data-sp'), 'block:live');
    assert.match(texts(head).join(''), /Going live.*Confirmed on this computer/);
  } finally {
    ui.stop();
    slot.remove();
  }
});

test('the limiter sits at the foot of Go live and the look again does not draw it again', async () => {
  served = view({ run: null });
  const { slot, ui } = await open();
  try {
    const field = slot.querySelector('[id="sp-limiter"]');
    assert.ok(field, 'the limiter field is on the Go live page');
    assert.match(texts(slot).join(' '), /The limiter/);
    await ui.refresh();
    assert.equal(slot.querySelector('[id="sp-limiter"]'), field, 'the poll leaves it alone');
    const last = slot.children[slot.children.length - 1];
    assert.ok(last.querySelector('[id="sp-limiter"]'), 'it is the last thing on the page');
  } finally {
    ui.stop();
    slot.remove();
  }
});

test('the cards are numbered in the order they show: with no put-together, Go live is the second', async () => {
  served = view({ step: null, togethers: [] });
  const { slot, ui } = await open();
  try {
    const titles = slot.querySelectorAll('.sp-title').map((t) => texts(t).join(''));
    assert.deepEqual(titles.filter((t) => /^\d\. /.test(t)), ['1. Pick the finished tasks', '2. Go live']);
  } finally {
    ui.stop();
    slot.remove();
  }
});

test('GOLIVE-3 GOLIVE-8: every open put-together has a card with its own check commands, its own confirm, its check and Drop', async () => {
  const one = view().togethers[0];
  const blocks = (cmd, confirmed) => ({ check: { shown: { commands: [`${cmd}  (up to 2 min)`], hash: `h-${cmd}` }, problem: null, confirmed }, live: { ...view().live } });
  const beta = { ...one, id: 'b'.repeat(20), name: 'beta', branch: 'work/beta-all', check: { state: 'none', passed: 0, failed: 0, notCounted: null, last: null }, blocks: blocks('sh scripts/beta.sh', false), tap: null };
  const alpha = { ...one, blocks: blocks('sh scripts/alpha.sh', true), tap: null };
  served = view({ step: null, togethers: [beta, alpha] });
  const { slot, ui } = await open();
  try {
    const all = texts(slot).join(' ');
    assert.match(all, /2\. Put together: beta/, 'the newest one is shown in full');
    const fold = slot.querySelectorAll('.fold').find((f) => texts(f).join('').includes('alpha'));
    assert.ok(fold, 'the older one has a card of its own, folded');
    const summary = texts(fold.querySelector('summary')).join('');
    assert.match(summary, /alpha: Ready: the check passed · not live/, 'folded to one line: name, check result, live or not');
    const inside = texts(fold).join(' ');
    assert.match(inside, /sh scripts\/alpha\.sh/, 'its own check commands');
    assert.doesNotMatch(inside, /sh scripts\/beta\.sh/);
    assert.match(inside, /Run the check again/);
    assert.match(inside, /Drop this put-together/, 'a finished one can be dropped too');
    const main = slot.querySelectorAll('.sp-block').filter((b) => !fold.querySelectorAll('.sp-block').includes(b));
    assert.match(main.map((b) => texts(b).join('')).join(' '), /sh scripts\/beta\.sh.*Not confirmed|Not confirmed.*sh scripts\/beta\.sh/, 'the card shown has the commands of the one shown');
  } finally {
    ui.stop();
    slot.remove();
  }
});

test('GOLIVE-12: the Go live card speaks of the put-together shown: one at a conflict says to resolve it first', async () => {
  const one = view().togethers[0];
  const clash = { ...one, id: 'c'.repeat(20), name: 'clash', finished: false, done: ['work/cart'], branches: ['work/cart', 'work/conflict'], check: { state: 'none', passed: 0, failed: 0, notCounted: null, last: null }, conflict: { branch: 'work/conflict', files: ['cart.txt'], meets: [{ branch: 'work/cart' }], more: 0, session: null }, tap: null };
  const fail3 = { ...one, check: { state: 'failed', passed: 0, failed: 3, notCounted: null, last: null } };
  served = view({ step: null, togethers: [clash, fail3] });
  const { slot, ui } = await open();
  try {
    const card = slot.querySelectorAll('.sp-card').find((c) => /Go live$/.test(texts(c.querySelector('.sp-title')).join('')));
    const words = texts(card).join(' ');
    assert.match(words, /clash stops at a conflict in cart\.txt: resolve it first\./);
    assert.doesNotMatch(words, /It can go live once its check passed/);
  } finally {
    ui.stop();
    slot.remove();
  }
});

test('GOLIVE-4: a yes for other go-live words says before the press whose yes it replaces', async () => {
  const one = view().togethers[0];
  const live = { ...view().live, confirmed: false, replaces: ['lots1'] };
  served = view({ step: null, togethers: [{ ...one, blocks: { check: view().check, live } }] });
  const { slot, ui } = await open();
  try {
    assert.match(texts(slot).join(' '), /This replaces your yes for the go-live commands of lots1/);
  } finally {
    ui.stop();
    slot.remove();
  }
});

/** A put-together not checked yet whose check is `sh scripts/slow.sh`, and a fetch whose POST /check answers when `answer` says. */
function checkCase() {
  const one = view().togethers[0];
  const check = { shown: { commands: ['sh scripts/slow.sh  (up to 2 min)'], runs: ['sh scripts/slow.sh'], minutes: 2, hash: 'hs' }, problem: null, confirmed: true };
  const t = { ...one, check: { state: 'none', passed: 0, failed: 0, notCounted: null, last: null }, blocks: { check, live: view().live }, tap: null };
  served = view({ step: null, togethers: [t] });
  let answer;
  const answered = new Promise((res) => (answer = res));
  const was = globalThis.fetch;
  globalThis.fetch = async (u, o = {}) => (o.method === 'POST' && u.endsWith('/check') ? answered : was(u, o));
  return { t, answer, restore: () => (globalThis.fetch = was) };
}
const pressRun = (slot) => slot.querySelectorAll('button').find((b) => /Run the check/.test(texts(b).join(''))).listeners.click();

test('GOLIVE-6: right after the press the card says what is being checked and how long it may take', async () => {
  const c = checkCase();
  const { slot, ui } = await open();
  try {
    const pressed = pressRun(slot);
    await settle();
    assert.match(texts(slot).join(' '), /Checking… sh scripts\/slow\.sh \(can take up to 2 min\)/);
    assert.doesNotMatch(texts(slot).join(' '), /Not checked yet/);
    served = view({ step: null, togethers: [{ ...c.t, check: { state: 'ready', passed: 1, failed: 0, notCounted: null, last: null } }] });
    c.answer({ status: 200, ok: true, json: async () => ({ check: { state: 'ready' } }) });
    await pressed;
    await settle();
    assert.match(texts(slot).join(' '), /Ready: the check passed/);
  } finally {
    c.restore();
    ui.stop();
    slot.remove();
  }
});

test('GOLIVE-1 GOLIVE-9: a check that did not start says why on its card; the limiter is on this page, so no link to it', async () => {
  for (const [code, error, said] of [
    ['overloaded', 'not started: the computer is busy (load 58.7 on 16 CPUs, the check starts below 24). Start it again later', /Not started: the computer is busy \(load 58\.7 on 16 CPUs, the check starts below 24\)\. Start it again later/],
    ['limiter-changed', 'the words before each check command in Work → Go live changed after you confirmed them: confirm them again there first', /Not started: the limiter changed after you confirmed it\. Confirm it at the foot of this page first\./],
  ]) {
    const c = checkCase();
    const { slot, ui } = await open();
    try {
      c.answer({ status: 409, ok: false, json: async () => ({ code, error }) });
      await pressRun(slot);
      await settle();
      assert.match(texts(slot).join(' '), said, code);
      assert.doesNotMatch(texts(document.body).join(' '), /Open Go live/, 'no link to the page it is on');
    } finally {
      c.restore();
      ui.stop();
      slot.remove();
    }
  }
});

test('LOOK-GOLIVE-5-WORDS: a check that waits for another says so once, on its card, in one sentence', async () => {
  const c = checkCase();
  const { slot, ui } = await open();
  try {
    c.answer({ status: 409, ok: false, json: async () => ({ code: 'busy', error: 'one check runs at a time on this computer: slow3 (store) is being checked now. Start it again when it has ended' }) });
    await pressRun(slot);
    await settle();
    assert.match(texts(slot).join(' '), /Not started: one check runs at a time on this computer: slow3 \(store\) is being checked now\. Start it again when it has ended\./);
    const all = texts(document.body).join(' ');
    assert.equal(all.split('check runs at a time').length - 1, 1, 'said once: on the card, not again as a toast');
  } finally {
    c.restore();
    ui.stop();
    slot.remove();
  }
});

test('LOOK-GOLIVE-SHARED: two put-togethers of the same files say on the card that one check counts for both', async () => {
  const one = view().togethers[0];
  const same = 'c'.repeat(40);
  served = view({ step: null, togethers: [{ ...one, id: '9'.repeat(20), name: 'slow2', tree: same }, { ...one, id: '8'.repeat(20), name: 'slow1', tree: same }, { ...one, id: '7'.repeat(20), name: 'wed1', tree: 'd'.repeat(40) }] });
  let { slot, ui } = await open();
  try {
    const all = texts(slot).join(' ');
    assert.match(all, /slow2 has the same files as slow1: one check counts for both/);
    assert.match(all, /slow1 has the same files as slow2: one check counts for both/);
    assert.doesNotMatch(all, /wed1 has the same files/);
    ui.stop();
    slot.remove();
    served = view({ step: null, togethers: [{ ...one, id: '9'.repeat(20), name: 'slow3', tree: same }, { ...one, id: '8'.repeat(20), name: 'slow2', tree: same }, { ...one, id: '7'.repeat(20), name: 'slow1', tree: same }] });
    ({ slot, ui } = await open());
    assert.match(texts(slot).join(' '), /slow3 has the same files as slow2 and slow1: one check counts for all of them/);
  } finally {
    ui.stop();
    slot.remove();
    served = view();
  }
});

test('GOLIVE-10: after the yes the page says at once "Going live with" this one; Take it back sends the id of its card', async () => {
  const one = view().togethers[0];
  const lastWed = { id: '2'.repeat(16), name: 'wed1', outcome: 'live', liveSince: new Date().toISOString(), together: 'w'.repeat(20), back: ['git checkout --detach 0fa5539850c0'], parts: [] };
  served = view({ step: null, last: lastWed, togethers: [{ ...one, name: 'bad1', blocks: { check: view().check, live: view().live }, tap: null }] });
  const posts = [];
  let answer;
  const answered = new Promise((res) => (answer = res));
  const was = globalThis.fetch;
  globalThis.fetch = async (u, o = {}) => {
    if (o.method === 'POST') posts.push([u, JSON.parse(o.body)]);
    return o.method === 'POST' && u.endsWith('/live') ? answered : was(u, o);
  };
  // The page tests' stand-in has no dialog: a sheet opens and closes here as a browser's dialog does.
  const { FakeElement } = await import('../chat/fakedom.mjs');
  const P = FakeElement.prototype;
  const had = { showModal: P.showModal, close: P.close };
  P.showModal = function () { this.open = true; };
  P.close = function () { this.open = false; if (this.listeners.close) this.listeners.close(); };
  const lib = await import('../../web/lib.js');
  const { slot, ui } = await open();
  try {
    // The sheet's own buttons: Go live, then (for the earlier card) Take it back.
    const sheetYes = async (label) => {
      for (let i = 0; i < 20; i++) {
        const b = document.body.querySelectorAll('button').find((x) => texts(x).join('').trim() === label && x !== null && x.closest && x.closest('dialog'));
        if (b) return b.listeners.click();
        await settle();
      }
      throw new Error(`no ${label} on a sheet`);
    };
    const back = slot.querySelectorAll('button').find((b) => /Take it back/.test(texts(b).join('')));
    const backPressed = back.listeners.click();
    await sheetYes('Take it back');
    await backPressed;
    await settle();
    assert.deepEqual(posts.find(([u]) => u.endsWith('/back'))[1], { id: '2'.repeat(16) }, 'the id of the go-live on its card');
    const go = slot.querySelectorAll('button').find((b) => /Go live with bad1/.test(texts(b).join('')));
    const tapped = go.listeners.click();
    await sheetYes('Go live');
    await settle();
    const now = texts(slot).join(' ');
    assert.match(now, /Going live with bad1/, 'at once, before the answer');
    assert.doesNotMatch(now, /Live since .*: wed1/, 'never the outcome of the one before');
    answer({ status: 200, ok: true, json: async () => ({ id: '3'.repeat(16) }) });
    await tapped;
    void lib;
  } finally {
    globalThis.fetch = was;
    Object.assign(P, had);
    ui.stop();
    slot.remove();
  }
});

test('GOLIVE-6: while its check runs, the put-together is not offered to go live', async () => {
  const one = view().togethers[0];
  served = view({ step: null, last: null, togethers: [{ ...one, check: { state: 'running', passed: 1, failed: 0, notCounted: null, last: null }, blocks: { check: view().check, live: view().live }, tap: null }] });
  const { slot, ui } = await open();
  try {
    const all = texts(slot).join(' ');
    assert.doesNotMatch(all, /Go live with alpha/);
    assert.match(all, /alpha is being checked: it can go live when its check has passed\./);
  } finally {
    ui.stop();
    slot.remove();
  }
});

test('GOLIVE-7: a check this dashboard runs has Stop the check on its card, which sends its id; one run elsewhere says how to stop it', async () => {
  const one = view().togethers[0];
  const running = (here) => ({ ...one, check: { state: 'running', here, passed: 0, failed: 0, notCounted: null, last: null }, blocks: { check: view().check, live: view().live }, tap: null });
  const posts = [];
  const was = globalThis.fetch;
  globalThis.fetch = async (u, o = {}) => {
    if (o.method === 'POST') posts.push([u, JSON.parse(o.body)]);
    return was(u, o);
  };
  served = view({ step: null, togethers: [running(true)] });
  let { slot, ui } = await open();
  try {
    const stop = slot.querySelectorAll('button').find((b) => texts(b).join('') === 'Stop the check');
    assert.ok(stop, 'a Stop on the running check');
    await stop.listeners.click();
    await settle();
    assert.deepEqual(posts, [[`/api/ship/p/shop/stopcheck`, { id: one.id }]], 'it asks nothing and sends the id of its card');
  } finally {
    ui.stop();
    slot.remove();
  }
  served = view({ step: null, togethers: [running(false)] });
  ({ slot, ui } = await open());
  try {
    assert.equal(slot.querySelectorAll('button').some((b) => texts(b).join('') === 'Stop the check'), false);
    assert.match(texts(slot).join(' '), /Another Hoprig on this computer runs this check \(such as hoprig ship check in a terminal\): Ctrl\+C there stops it\./);
  } finally {
    globalThis.fetch = was;
    ui.stop();
    slot.remove();
  }
});

// The first project's page is slow to come (a big repository); he picks another one at the top meanwhile. The slow
// answer came last and was drawn over the one he picked: its branches and put-togethers under the other name, and a
// press there sent them to the project he picked.
test('a project left while its page was on the way is not drawn over the project picked after it', async () => {
  const ok = (body) => ({ status: 200, ok: true, json: async () => body });
  const shop = view({ step: null });
  const alpha = view({ project: 'alpha', folder: '~/Workspace/projects/alpha', step: null, togethers: [], branches: [{ name: 'work/blog', title: null, commits: 1, subject: 'Blog' }] });
  let release;
  const late = new Promise((r) => (release = r));
  const was = globalThis.fetch;
  globalThis.fetch = async (u, o = {}) => {
    if (u === '/api/ship') return ok({ projects: ['shop', 'alpha'] });
    if (u === '/api/ship/p/shop') return late.then(() => ok(shop));
    if (u === '/api/ship/p/alpha') return ok(alpha);
    return was(u, o);
  };
  const slot = document.createElement('div');
  document.body.append(slot);
  const ui = paintShip(slot);
  try {
    for (let i = 0; i < 50 && !slot.querySelector('select'); i++) await settle();
    const sel = slot.querySelector('select');
    assert.ok(sel, 'the project list is at the top');
    sel.value = 'alpha';
    sel.listeners.change();
    for (let i = 0; i < 50 && !sp(slot, 'pick:work/blog'); i++) await settle();
    assert.ok(sp(slot, 'pick:work/blog'), 'alpha is drawn');
    release();
    await settle();
    await settle();
    assert.ok(sp(slot, 'pick:work/blog'), 'alpha stays drawn');
    assert.equal(sp(slot, 'pick:work/cart'), null, 'nothing of shop under alpha');
  } finally {
    release();
    globalThis.fetch = was;
    ui.stop();
    slot.remove();
  }
});
