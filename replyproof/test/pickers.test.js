import { test } from 'node:test';
import assert from 'node:assert/strict';
import { listProjects, listSpaces } from '../src/jira/pickers.js';

const ok = (body) => ({ ok: true, status: 200, json: async () => body });

// Found in the audit: only the first 100 projects and spaces could be chosen.
test('listProjects: reads every page', async () => {
  const calls = [];
  const out = await listProjects(async (path) => {
    calls.push(path);
    return calls.length === 1
      ? ok({ isLast: false, values: [{ key: 'A', name: 'Alpha', projectTypeKey: 'service_desk' }] })
      : ok({ isLast: true, values: [{ key: 'B', name: 'Beta', projectTypeKey: 'software' }] });
  });
  assert.deepEqual(out, [{ key: 'A', name: 'Alpha', type: 'service_desk' }, { key: 'B', name: 'Beta', type: 'software' }]);
  assert.match(calls[1], /startAt=100/);
});

test('listSpaces: every kind of space but personal ones; follows the next link; a failing page keeps what was read', async () => {
  let n = 0;
  const out = await listSpaces(async (path) => {
    n += 1;
    if (n === 1) return ok({ results: [{ key: 'KB', name: 'Help', type: 'knowledge_base' }, { key: '~1', name: 'Me', type: 'personal' }], _links: { next: '/wiki/api/v2/spaces?cursor=x' } });
    assert.equal(path, '/wiki/api/v2/spaces?cursor=x');
    return { ok: false, status: 500 };
  });
  assert.deepEqual(out, { spaces: [{ key: 'KB', name: 'Help' }], reachable: true });
});

// Found on 18 Dec 2026: the install dialog leaves Confluence unticked, and then every Confluence call fails.
test('listSpaces: Confluence not connected (refused or throwing) is reported, not hidden as "no spaces"', async () => {
  assert.deepEqual(await listSpaces(async () => ({ ok: false, status: 401 })), { spaces: [], reachable: false });
  assert.deepEqual(await listSpaces(async () => { throw new Error('not installed in Confluence'); }), { spaces: [], reachable: false });
});
