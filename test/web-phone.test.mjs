// Phone looks that no picture test pins (the phone walk of 4 Dec, record w3): what a person at 393 px meets.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';

const src = (p) => fs.readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

test('w3-1 an earlier conversation on Workspace shows its whole title, as on a project page', () => {
  const css = src('web/page-projects.css');
  assert.match(css, /\.ws-pastrows \.row \{[^}]*flex-wrap: wrap/, 'the row wraps: Continue goes under the title');
  assert.match(css, /\.ws-pastrows \.row-main \{[^}]*flex: 1 1 200px/, 'the title keeps a width a person can read');
  assert.match(css, /\.ws-pastrows \.row-title \{[^}]*white-space: normal/, 'the title wraps instead of being cut');
});

// One block for a finger, in the shared styles, instead of a rule per page: a pressed thing is 44 px on a touch screen.
test('w3-3 on a touch screen the shared controls are 44 px, a finger and not a mouse', () => {
  const css = src('web/style.css');
  const block = /\/\* w3-3[^*]*\*\/\s*@media \(pointer: coarse\) \{([\s\S]*?)\n\}/.exec(css);
  assert.ok(block, 'one pointer: coarse block in web/style.css');
  const b = block[1];
  assert.match(b, /:root \{ --tap: 44px; \}/, 'the tap size of the kit is 44 px');
  for (const sel of ['.btn.small', '.seg', '.chip', '.switch-pill', '.fold-summary', '.check']) {
    const rule = new RegExp(`[,{\\s]${sel.replace(/[.]/g, '\\.')}[\\s,][^{]*\\{[^}]*min-height: 44px`);
    assert.match(b, rule, `${sel} is 44 px tall`);
  }
  assert.match(b, /\.btn\.icon\.small \{ min-width: 44px; \}/, 'a small square button is 44 px wide too');
  // The head's buttons keep their size (a bigger one squeezed "Work" off its DEMO badge) and answer 44 px around them.
  assert.match(b, /\.icon-btn::after, \.pagehead-back::after \{ content: ''; position: absolute; inset: -6px; \}/);
  assert.match(b, /\.pagehead-primary\.head-always::after \{ content: ''; position: absolute; inset: -6px 0; \}/);
  assert.match(b, /\.head-icons \{ gap: var\(--sp-5\); \}/, 'two head icons never share a finger area');
});

test('w3-3 on a touch screen Work\'s Mark done, a task title, a day item and the ended fold take a finger', () => {
  const css = src('web/page-work.css');
  const block = /@media \(pointer: coarse\) \{([\s\S]*?)\n\}/.exec(css)[1];
  assert.match(block, /\.wk-check::after \{[^}]*inset: -11px/, 'the 26 px circle answers a 44 px finger');
  assert.match(block, /\.wk-title, \.wk-plan-link \{[^}]*padding-block: 13px; margin-block: -13px/, 'a title answers 45 px around its line');
  assert.match(block, /\.wk-day-item, \.wk-pulse-ended > summary \{[^}]*min-height: 44px/);
});

test('w3-3 on a touch screen the Earlier conversations fold on Workspace is 44 px', () => {
  assert.match(src('web/page-projects.css'), /@media \(pointer: coarse\) \{ \.ws-pastslot \.fold-summary \{ min-height: 44px; \} \}/);
});

// An app added to a phone's home screen took the manifest's "Sessions" (and "Claude Code sessions" in the system)
// while every page says Hoprig; an iPhone takes the page's title, and that was "Sessions" until the script ran.
test('w3-6 the installed app is called Hoprig and speaks of coding sessions, not of one coding tool', async () => {
  const { APP_NAME } = await import('../web/brand.js');
  const m = JSON.parse(src('web/manifest.webmanifest'));
  assert.equal(m.name, APP_NAME);
  assert.equal(m.short_name, APP_NAME);
  assert.doesNotMatch(m.description, /Claude/, 'every coding tool, not one');
  assert.match(m.description, /coding sessions/);
  const html = src('web/index.html');
  assert.match(html, new RegExp(`<meta name="apple-mobile-web-app-title" content="${APP_NAME}">`));
  assert.match(html, new RegExp(`<title>${APP_NAME}</title>`));
});

// "Set up · all 3 done" beside "Later (3)" read as the same three: the folded card has one name and one count, and
// its later steps a button without a number.
test('w3-5 the folded Get started card says N of M done once, and its later steps have no bare number', () => {
  const gs = src('web/getstarted.js');
  // The count of the one list (H4), the same as the open card's.
  assert.match(gs, /h\('strong', 'Get started'\), ` · \$\{p\.done\} of \$\{p\.total\} done`\)/);
  assert.match(gs, /onclick: opts\.onToggle \}, 'Not needed now'\)/);
  assert.doesNotMatch(gs, /`Later \(\$\{laterOpen\}\)`|more step|'Set up'/);
});

// The count on the Ask Tia button was white on --warn-solid (3.19 : 1 at 10.5 px); small text needs 4.5 : 1. It takes
// the footer badge's colour (--warn-badge, white 11 px bold on it reads at 4.5 : 1 or more in both themes).
test('w3-10 the count on the Ask Tia button has the footer badge\'s colour', () => {
  const css = src('web/page-automations.css');
  const rule = /\.tia-launch-n \{([^}]*)\}/.exec(css)[1];
  assert.match(rule, /background: var\(--warn-badge\)/);
  assert.doesNotMatch(rule, /--warn-solid/);
  assert.match(src('web/style.css'), /--warn-badge: #b45309;/);
});

// Providers: the gateway's row said "Not set up · a free gateway for OpenAI, Gemini, OpenRouter or a local…" at 393 px,
// the end of what it is for lost. Its line wraps (the row is the shared listRow: the class is on its list).
test('w3-1 the gateway row on Providers shows its whole line on a phone', () => {
  assert.match(src('web/accounts.js'), /h\('div\.rows\.acct-gwrow', listRow\(\{ href: link\('#\/providers\/trouteai'\)/);
  assert.match(src('web/page-providers.css'), /\.acct-gwrow \.row-sub \{ white-space: normal; overflow-wrap: anywhere; \}/);
});
