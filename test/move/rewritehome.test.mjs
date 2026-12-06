// The home path in a moved file is rewritten for the new computer, also when the file is JSON and the path is a
// Windows one (each backslash doubled in the file).
import assert from 'node:assert/strict';
import test from 'node:test';
import { rewriteHome } from '../../src/move/place.mjs';

test('a Windows home path inside JSON is rewritten, and so is the plain form', () => {
  const from = 'C:\\Users\\alpha', to = 'D:\\Users\\gamma';
  const json = JSON.stringify([{ cwd: `${from}\\Workspace\\projects\\demo` }]);
  assert.equal(JSON.parse(rewriteHome(json, from, to))[0].cwd, `${to}\\Workspace\\projects\\demo`);
  assert.equal(rewriteHome(`cd ${from}\\x`, from, to), `cd ${to}\\x`);
});

test('a POSIX home path is rewritten as before', () => {
  assert.equal(rewriteHome('{\'cwd\':\'/home/alpha/Workspace\'}', '/home/alpha', '/home/gamma'), '{\'cwd\':\'/home/gamma/Workspace\'}');
  assert.equal(rewriteHome('x', '/a', '/a'), 'x');
});
