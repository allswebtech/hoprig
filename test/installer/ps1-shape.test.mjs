// install.ps1 cannot run here (no PowerShell): its text is held to the rules of the first-run design, and the Windows
// runner walk (tools/firstrun-walk.mjs) proves the same rules by running it.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const ps = fs.readFileSync(path.join(ROOT, 'install.ps1'), 'utf8');
// What runs: the comments are not code.
const code = ps.split('\n').filter((l) => !/^\s*#/.test(l)).join('\n');
const at = (re) => code.search(re);

test('it never closes the window: no exit anywhere, the end returns', () => {
  assert.doesNotMatch(code, /(^|[\s;{(])exit\b/m, 'a top-level exit closes the PowerShell window that ran irm | iex');
  assert.match(code, /Paste the same line again to try once more\./);
  assert.match(code, /Details: \$Log/);
});

test('an administrator window is stopped before anything is installed, with one line', () => {
  assert.match(code, /HOPRIG_ALLOW_ADMIN/);
  assert.match(code, /Close this window, open PowerShell the normal way \(not as administrator\) and paste the line again\./);
  assert.ok(at(/Test-Admin\) -and/) < at(/^\s+Install-NodeZip$/m), 'the stop comes before the first install');
});

test('Node.js comes as the official zip in the person\'s own folder after a checksum, never through winget', () => {
  assert.match(code, /nodejs\.org\/dist\/latest-v24\.x/);
  assert.match(code, /SHASUMS256\.txt/);
  assert.match(code, /Get-FileHash -LiteralPath \$zip -Algorithm SHA256/);
  assert.match(code, /\$got -ne \$want/);
  assert.match(code, /\$NodeDir = Join-Path \$Home_ 'node'/);
  assert.match(code, /Join-Path \$env:LOCALAPPDATA 'hoprig'/);
  assert.match(code, /SetEnvironmentVariable\('Path'/);
  assert.doesNotMatch(code, /OpenJS\.NodeJS/, 'no winget package for Node.js');
  assert.match(code, /\$v -ge \[version\]\$MinNode/);
});

test('Git is installed before Claude Code (setup), and only when it is missing', () => {
  assert.match(code, /if \(-not \(Get-Command git -ErrorAction SilentlyContinue\)\) \{ Install-Git \}/);
  assert.match(code, /Windows asks to allow a change: click Yes\./);
  assert.ok(at(/Install-Git \}/) < at(/& \$bin setup/), 'Git before setup, which installs Claude Code');
});

test('npm runs by its .cmd name, and the .ps1 shims are taken away', () => {
  assert.doesNotMatch(code, /&\s+npm\s/, 'never npm.ps1: the default policy refuses it');
  assert.match(code, /npm\.cmd/);
  assert.match(code, /'hoprig\.ps1', 'hop\.ps1'/);
  assert.match(code, /'npm\.ps1', 'npx\.ps1'/);
  assert.match(code, /& \$bin setup/);
  assert.match(code, /\$bin = Join-Path \$prefix 'hoprig\.cmd'/);
});

test('one tick line per part, a red cross with the reason on failure, a log', () => {
  for (const part of ['Node.js', 'Git', 'Hoprig']) assert.match(code, new RegExp(`Tick '${part}'`));
  assert.match(code, /\$verb = 'did not install'/);
  assert.match(code, /\$what \$\{verb\}: \$why/);
  assert.match(code, /install\.log/);
  assert.match(code, /Out-File -LiteralPath \$Log -Append -Encoding utf8/, 'the log is text, not the UTF-16 that *>> writes in Windows PowerShell 5.1');
});

test('a Start menu entry opens the page signed in', () => {
  assert.match(code, /Start Menu\\Programs/);
  assert.match(code, /Hoprig\.lnk/);
  assert.match(code, /link --open/);
});

test('it asks nothing', () => {
  assert.doesNotMatch(code, /Read-Host|\$Host\.UI\.Prompt|Confirm-|PromptForChoice/);
});

test('an older Node.js for all users never wins over the one unpacked for the person', () => {
  // Windows reads the all-users PATH before the person's own: after the PATH is read again, and for npm itself, the
  // unpacked folder is put first, and hoprig is installed beside that node.exe.
  assert.match(code, /if \(\$script:NodeUnpacked\) \{ \$env:Path = "\$NodeDir;\$env:Path" \}/);
  assert.match(code, /@\('--prefix', \$NodeDir\)/);
});

test('the Start menu entry still starts when the profile folder holds an apostrophe (C:\\Users\\O\'Brien)', () => {
  // The command is single-quoted for PowerShell: a quote in the path is doubled, or the shortcut does nothing.
  // PowerShell also takes U+2018, U+2019, U+201A and U+201B for a single quote: each is doubled as itself. The pattern and
  // its replacement are read from the file and used here as they are (the same in .NET's and in JavaScript's regex).
  const [, pattern, by] = /\$quoted = \$bin -replace "([^"]+)", '([^']+)'/.exec(code) || [];
  assert.ok(pattern, 'the path is quoted by one -replace');
  for (const q of ["'", '\u2018', '\u2019', '\u201A', '\u201B']) {
    assert.equal(`C:\\Users\\O${q}Brien\\hoprig.cmd`.replace(new RegExp(pattern, 'g'), by), `C:\\Users\\O${q}${q}Brien\\hoprig.cmd`, `U+${q.codePointAt(0).toString(16)}`);
  }
  assert.match(code, /-Command `"& '\$quoted' link --open`"/);
  assert.doesNotMatch(code, /& '\$bin'/);
});
