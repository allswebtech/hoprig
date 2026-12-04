// What README's Lead part and docs/PROVIDERS.md say of "Helpers run on", held to the code that does it. Each claim reads
// the docs and the code as text: a sentence changed alone fails, and so does the code.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');
const flat = (s) => s.replace(/\s+/g, ' ');
const README = flat(read('README.md'));
const DOC = flat(read('docs/PROVIDERS.md'));
const HELPERS = read('src/models/helpers.mjs');
const RUN = read('src/chat/run.mjs');

test('the route file: in the state folder, 600, a new random id at every start, gone with the process and at the start', () => {
  assert.ok(DOC.includes('Hoprig writes a route file, `routes/<id>.json` in its state folder (mode 600, a new random id at every start, removed when the process ends, and at the dashboard\'s start for an earlier run).'));
  assert.match(HELPERS, /routesDir = \(\) => path\.join\(stateDir\(\), 'routes'\)/);
  assert.match(HELPERS, /crypto\.randomBytes\(16\)\.toString\('hex'\)/);
  assert.match(HELPERS, /writeFileSync\(file, `\$\{JSON\.stringify\(route\)\}\\n`, \{ mode: 0o600 \}\)/);
  assert.match(RUN, /function release\(session\) \{\n  dropRouteOf\(session\);/);
  assert.match(read('src/chat/feature.mjs'), /\n    start\(\) \{\n      removeSettingsLeftovers\(\);\n(?:      \/\/[^\n]*\n)*      sweepRoutes\(\);\n/);
});

test('names only, the fall empty while Carry on is off, and /via/<id> in front of /as/<provider>', () => {
  assert.ok(DOC.includes('It holds names only, never a key or an address'));
  assert.ok(DOC.includes('(empty while Carry on with the next provider is off)'));
  assert.match(HELPERS, /if \(getAutoSwitch\(\)\.enabled\) \{\n    for \(const n of usableOrder\(\)\)/);
  assert.match(HELPERS, /const route = \{ v: 1, chat: chat\.id, lead: [^\n]*, helpers: \{ provider: plan\.helpers\.provider, models: kindOf \}, fall \};/);
  assert.ok(DOC.includes('The process\'s `ANTHROPIC_BASE_URL` is the router\'s address with `/via/<id>` in front of `/as/<provider>`.'));
  assert.match(HELPERS, /`\$\{m\[1\]\}\/via\/\$\{routeId\}\/as\/\$\{m\[2\]\}` : `\$\{url\}\/via\/\$\{routeId\}\/as\/\$\{identity\}`/);
});

test('only an API key or a gateway takes helpers; a sign-in is refused in the words the docs quote', () => {
  assert.match(HELPERS, /export const takesHelpers = \(p\) => !!p && !p\.hub && p\.kind === 'api' && serves\(p\) && !isSubscriptionToken/);
  assert.ok(DOC.includes('"Helpers cannot run on <provider> inside this chat: a Claude sign-in is used only by Claude Code signed in as it."'));
  assert.ok(HELPERS.includes('`Helpers cannot run on ${label} inside this chat: a Claude sign-in is used only by Claude Code signed in as it.'));
  assert.ok(README.includes('Hoprig never attaches a subscription\'s key, so a Claude sign-in cannot run helpers of another chat: it is listed with why'));
});

test('README: the fall by tier and billing, the line at a move, and the two cases where helpers stay', () => {
  assert.ok(README.includes('one billed by use only while Also use pay-per-use providers is on, each with a model of at least the kind\'s tier'));
  assert.match(HELPERS, /if \(s && rank\(s\.tier\) >= rank\(tier\)\) return id;/);
  assert.ok(README.includes('The chat says it in one line when the helpers move or stop, and Who did what names the provider each part ran on.'));
  assert.match(read('src/chat/feature.mjs'), /noteHelpers\(c\); \/\/ helpers on another provider/);
  assert.ok(README.includes('Where this computer sets CLAUDE_CODE_SUBAGENT_MODEL, or the helpers\' provider has no model list that fits, the helpers stay on the chat\'s provider and the chat says why.'));
  assert.match(RUN, /else if \(oneModel\) chat\.push\(\{ kind: 'notice', level: 'warning', text: SUBAGENT_MODEL_LINE \}\);/);
  assert.match(RUN, /else if \(plan\.helpersWhy\) chat\.push/);
  assert.ok(README.includes('- **Helpers on another provider**: proven with the real Claude Code and stand-in providers, the lead signed in with a key.'));
});
