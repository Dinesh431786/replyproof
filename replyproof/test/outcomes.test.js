import { test } from 'node:test';
import assert from 'node:assert/strict';
import { confidenceOf, day, notCheckedText, outcomeOf, reasonRows, storageText, usageText } from '../src/core/outcomes.js';

test('outcomeOf: known outcomes have a label; an unknown one shows its key', () => {
  assert.equal(outcomeOf('no_evidence').label, 'Nothing to check against');
  assert.deepEqual(outcomeOf('x'), { appearance: 'default', label: 'x' });
  assert.equal(confidenceOf({ pContradicts: 0.987, pFalseFix: null }), 99);
});

test('notCheckedText: explains every resolved ticket that has no verdict, or says nothing', () => {
  assert.equal(notCheckedText({ flag: 3 }), null);
  assert.equal(notCheckedText({ noEvidence: 4, error: 1 }), 'Not in these numbers: 4 had no article or bug to check against, 1 could not be checked yet.');
});

test('usageText: replies, tokens and the cost at list price', () => {
  assert.match(usageText({ checks: 0 }), /No replies checked/);
  assert.equal(usageText({ checks: 60, inputTokens: 92000 }), "60 replies checked by AI this month · 92k input tokens · less than $0.01 at SubQ's list price");
  assert.equal(usageText({ checks: 12000, inputTokens: 18000000 }), "12,000 replies checked by AI this month · 18.0M input tokens · about $0.72 at SubQ's list price");
});

test('storageText: how full the storage is, with advice only when it matters', () => {
  assert.equal(storageText(60), '60 results stored, less than 1% of the space');
  assert.equal(storageText(560000), '560,000 results stored, about 80% of the space. Keep results for fewer days to free space');
});

test('day: one readable date format everywhere; nothing for a missing date', () => {
  assert.equal(day('2026-11-03T10:00:00.000Z'), '3 Nov 2026');
  assert.equal(day(null), '');
});

test('reasonRows: groups the reasons for the chart, largest first', () => {
  const rows = reasonRows([{ kind: 'article', cause: 'outdated', n: 4 }, { kind: 'bug', cause: null, n: '6' }, { kind: 'article', cause: null, n: 10 }, { kind: null, cause: null, n: 1 }]);
  assert.deepEqual(rows, [{ reason: 'Contradicted an article', replies: 11 }, { reason: 'Said a bug was fixed', replies: 6 }, { reason: 'Used an old version of an article', replies: 4 }]);
  assert.deepEqual(reasonRows(undefined), []);
});
