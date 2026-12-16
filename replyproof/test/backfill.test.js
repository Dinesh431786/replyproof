import { test } from 'node:test';
import assert from 'node:assert/strict';
import { backfillJql, findUnchecked, BACKFILL_MAX } from '../src/pipeline/backfill.js';

test('backfillJql: resolved (or Done without a resolution) in the last N days, newest first', () => {
  assert.equal(backfillJql(['SD', 'HELP'], 7),
    'project in ("SD","HELP") AND (resolved >= -7d OR (statusCategory = Done AND statusCategoryChangedDate >= -7d)) ORDER BY statusCategoryChangedDate DESC');
  assert.match(backfillJql(['SD'], 9999), /-90d/);
  assert.match(backfillJql(['SD'], 0), /-7d/);
});

/** A desk of n resolved tickets, SD-n the newest, served 100 per page like Jira does. */
function desk(n, graded = new Set()) {
  const keys = Array.from({ length: n }, (_, i) => `SD-${n - i}`);
  const calls = [];
  return {
    calls,
    jiraGet: async (path) => {
      calls.push(path);
      const from = Number(/nextPageToken=(\d+)/.exec(path)?.[1] ?? 0);
      const next = from + 100;
      return { ok: true, status: 200, json: async () => ({ issues: keys.slice(from, next).map((key) => ({ key, fields: { resolutiondate: 'R' } })), isLast: next >= n, nextPageToken: String(next) }) };
    },
    resolutionsFor: async (ks) => new Map(ks.filter((k) => graded.has(k)).map((k) => [k, new Set(['R'])])),
  };
}

// Found in the audit: it read the oldest 300 tickets only, so a busy desk never got to its recent ones.
test('findUnchecked: takes the newest tickets first and stops as soon as it has enough', async () => {
  const d = desk(1000);
  const out = await findUnchecked({ projects: ['SD'], days: 30, budgetLeft: 5 }, d);
  assert.deepEqual(out, { keys: ['SD-1000', 'SD-999', 'SD-998', 'SD-997', 'SD-996'], alreadyChecked: 0, more: true });
  assert.equal(d.calls.length, 1);
});

test('findUnchecked: a second run gets past everything already checked', async () => {
  const graded = new Set(Array.from({ length: 400 }, (_, i) => `SD-${1000 - i}`));
  const out = await findUnchecked({ projects: ['SD'], days: 30, budgetLeft: 3 }, desk(1000, graded));
  assert.deepEqual(out, { keys: ['SD-600', 'SD-599', 'SD-598'], alreadyChecked: 400, more: true });
});

test('findUnchecked: knows when the whole window is done; bounded by the budget and BACKFILL_MAX', async () => {
  assert.deepEqual(await findUnchecked({ projects: ['SD'], days: 7, budgetLeft: 50 }, desk(2)), { keys: ['SD-2', 'SD-1'], alreadyChecked: 0, more: false });
  assert.equal((await findUnchecked({ projects: ['SD'], days: 7, budgetLeft: 9999 }, desk(900))).keys.length, BACKFILL_MAX);
  assert.deepEqual(await findUnchecked({ projects: ['SD'], days: 7, budgetLeft: -4 }, desk(2)), { keys: [], alreadyChecked: 0, more: true });
});

test('findUnchecked: Done without a resolution counts; a ticket with neither date does not', async () => {
  const fields = { status: { statusCategory: { key: 'done' } }, statuscategorychangedate: 'S' };
  const jiraGet = async () => ({ ok: true, status: 200, json: async () => ({ isLast: true, issues: [{ key: 'SD-1', fields }, { key: 'SD-2', fields: {} }] }) });
  assert.deepEqual((await findUnchecked({ projects: ['SD'], days: 7, budgetLeft: 9 }, { jiraGet, resolutionsFor: async () => new Map() })).keys, ['SD-1']);
});
