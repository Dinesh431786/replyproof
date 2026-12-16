import { test } from 'node:test';
import assert from 'node:assert/strict';
import { searchAll, projectsInJql } from '../src/jira/search.js';

const page = (keys, nextPageToken, isLast) => ({ ok: true, status: 200, json: async () => ({ issues: keys.map((key) => ({ key, fields: {} })), nextPageToken, isLast }) });

test('searchAll: follows nextPageToken until isLast, asks for the fields, caps pages', async () => {
  const calls = [];
  const pages = [page(['A-1', 'A-2'], 't1', false), page(['A-3'], 't2', false), page(['A-4'], null, true)];
  const jiraGet = async (path) => { calls.push(path); return pages[calls.length - 1]; };
  const issues = await searchAll('project = "A"', 'summary,status', jiraGet);
  assert.deepEqual(issues.map((i) => i.key), ['A-1', 'A-2', 'A-3', 'A-4']);
  assert.match(calls[0], /^\/rest\/api\/3\/search\/jql\?jql=project%20%3D%20%22A%22&fields=summary%2Cstatus&maxResults=100$/);
  assert.match(calls[1], /&nextPageToken=t1$/);
  const capped = [];
  await searchAll('x', 'summary', async (p) => { capped.push(p); return page(['K'], 'more', false); }, { maxPages: 2 });
  assert.equal(capped.length, 2);
});

test('searchAll: an HTTP error is thrown with the status (callers decide how to report it)', async () => {
  await assert.rejects(searchAll('x', 'summary', async () => ({ ok: false, status: 400, json: async () => ({}) })), /Jira search failed \(HTTP 400\)/);
});

test('projectsInJql: quoted keys; quotes and backslashes cannot break out of the string', () => {
  assert.equal(projectsInJql(['SD', 'HELP']), '"SD","HELP"');
  assert.equal(projectsInJql(['A"B\\C']), '"ABC"');
});
