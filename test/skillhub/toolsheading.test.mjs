// `hoprig skills tools` names its list: the heading "Tools:" after an empty line (the skills ui says one line per
// call; a call with the two printed only the empty line).
import assert from 'node:assert/strict';
import test from 'node:test';
import { fakeUi, sandbox } from './helpers.mjs';

const box = sandbox('skills-tools-heading');
test.after(() => box.cleanup());
const cli = await import('../../src/skillhub/cli.mjs');

test('the tools list comes under its heading', async () => {
  const toolRun = async (argv) => ({ ok: true, code: 0, stdout: argv.includes('view') ? '9.9.9\n' : '0.0.1\n', stderr: '' });
  const ui = fakeUi();
  assert.equal(await cli.main('skills', ['tools'], { ui, toolRun }), 0);
  const at = ui.said.indexOf('Tools:');
  assert.ok(at > 0, ui.said.join('\n'));
  assert.equal(ui.said[at - 1], '');
  assert.match(ui.said[at + 1], /^ {2}\S+ \(npm /);
});
