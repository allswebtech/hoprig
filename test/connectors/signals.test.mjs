// K8 of Connectors: the signals of a project, nothing run. The remote host from .git/config (the project and its
// code/* repositories, read as text), a file at those roots, the folder's name, and the skills' own signals through
// detectProject and signalEvidence as they are. Each answer says why. Every example is made up.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { sandbox } from '../server/helpers.mjs';

const box = sandbox('connectors-signals');
test.after(() => box.cleanup());
const S = await import('../../src/connectors/signals.mjs');

const dir = path.join(box.home, 'acme');
const put = (rel, text) => {
  const f = path.join(dir, ...rel.split('/'));
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, text);
};
put('.git/config', '[core]\n\tbare = false\n[remote "origin"]\n\turl = git@github.com:example/acme.git\n');
put('code/web/.git/config', '[remote "origin"]\n\turl = https://git.example.com/acme/web.git\n');
put('code/web/package.json', JSON.stringify({ dependencies: { '@sentry/nextjs': '9.1.0', next: '16.0.1' } }));
put('code/web/vercel.json', '{}');
put('supabase/config.toml', 'project_id = "acme"\n');

test('K8: the remote host, by the scp form and the https form, at the project and its code repositories', () => {
  const p = S.readProject(dir);
  assert.equal(S.connectorEvidence(p, 'remote:github.com'), '.git/config names a repository on github.com');
  assert.equal(S.connectorEvidence(p, 'remote:example.com'), 'code/web/.git/config names a repository on example.com');
  assert.equal(S.connectorEvidence(p, 'remote:gitlab.com'), null);
  for (const [u, h] of [['git@github.com:a/b.git', 'github.com'], ['ssh://git@github.com/a/b', 'github.com'], ['https://GitHub.com/a/b', 'github.com'], ['/local/path', null]]) assert.equal(S.remoteHost(u), h, u);
});

test('K8: a file at a root, the folder\'s name, the skills\' signals with their why', () => {
  const p = S.readProject(dir);
  assert.equal(S.connectorEvidence(p, 'has:supabase/config.toml'), 'supabase/config.toml found');
  assert.equal(S.connectorEvidence(p, 'has:vercel.json'), 'code/web/vercel.json found');
  assert.equal(S.connectorEvidence(p, 'has:wrangler.toml'), null);
  assert.equal(S.connectorEvidence(p, 'project:acme'), 'the project is named acme');
  assert.equal(S.connectorEvidence(p, 'project:other'), null);
  assert.equal(S.connectorEvidence(p, 'npm:@sentry/nextjs'), 'code/web/package.json has @sentry/nextjs 9.1.0');
  assert.match(S.connectorEvidence(p, 'stack:web-ui'), /^it has web pages/);
  assert.equal(S.connectorEvidence(p, 'always'), null, 'every project: listed as such, not as a fit');
});
