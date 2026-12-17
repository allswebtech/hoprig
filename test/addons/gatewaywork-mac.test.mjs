// The CPU sign of a gateway at work on macOS (gatewaywork.mjs treeCpuMs): there is no /proc, so the process and its
// descendants are read from one `ps` list (pid, parent, CPU time as [[dd-]hh:]mm:ss.cc). The list is a stand-in here;
// on Windows there is still no CPU sign (the files and the log are the signs).
import assert from 'node:assert/strict';
import test from 'node:test';

const { treeCpuMs, cpuOfPs } = await import('../../src/addons/gatewaywork.mjs');

const LIST = [
  '    1     0   12:01.50',
  '  500     1    0:01.25', // the gateway
  '  501   500    0:02.50', // its child
  '  502   501 1-02:03:04.00', // its grandchild, a day and more
  '  600     1    9:59.99', // another program
].join('\n');

test('macOS: the CPU time of the process and of its descendants, from one ps list', () => {
  const want = 1250 + 2500 + ((((24 + 2) * 60 + 3) * 60 + 4) * 1000);
  assert.equal(cpuOfPs(500, LIST), want);
  assert.equal(treeCpuMs(500, { platform: 'darwin', ps: () => LIST }), want);
  assert.equal(treeCpuMs(501, { platform: 'darwin', ps: () => LIST }), 2500 + 93784000);
});

test('macOS: a process not in the list, or no list, is null; Windows has no CPU sign', () => {
  assert.equal(treeCpuMs(777, { platform: 'darwin', ps: () => LIST }), null);
  assert.equal(treeCpuMs(500, { platform: 'darwin', ps: () => '' }), null);
  assert.equal(treeCpuMs(500, { platform: 'darwin', ps: () => null }), null);
  assert.equal(treeCpuMs(500, { platform: 'win32', ps: () => LIST }), null);
});

test('a loop in the list (a pid reused as its own ancestor) ends', () => {
  assert.equal(cpuOfPs(10, '10 11 0:01.00\n11 10 0:01.00'), 2000);
});
