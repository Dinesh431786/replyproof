import { test } from 'node:test';
import assert from 'node:assert/strict';
import { reviewArticles } from '../src/pipeline/article-reviews.js';
import { selectMissed } from '../src/pipeline/sweep.js';
import { syncAccounts } from '../src/core/accounts.js';

const now = new Date('2026-12-20T12:00:00.000Z');
const flag = (ticketKey, agentId, day, over = {}) => ({
  ticketKey, agentId, sampleAgent: null, citeKind: 'article', citeId: '501', outcome: 'flag', cause: null,
  gradedAt: `2026-12-${day}T10:00:00.000Z`, card: { sourceTitle: 'Refund policy', said: `says ${ticketKey}` }, ...over,
});
const THREE = [flag('SD-1', 'a', '10'), flag('SD-2', 'b', '11'), flag('SD-3', 'c', '12')];

function articleDeps({ flags = THREE, known = null, doneAt, same = (list) => list } = {}) {
  const created = [];
  const saved = [];
  return {
    created, saved, now: () => now,
    flags: async () => flags,
    known: async () => (known ? [{ pageId: '501', ...known }] : []),
    taskDoneAt: async () => doneAt,
    sameAnswer: async (statements) => same(statements),
    createTask: async (projectKey, a) => { created.push([a.finding, a.evidence.map((f) => f.ticketKey)]); return 'SD-90'; },
    save: async (r) => { saved.push(r); },
  };
}

// The roast: three agents with three unrelated mistakes used to open "Review KB article" on a correct article.
test('reviewArticles: unrelated mistakes are coaching, not a task about the article', async () => {
  const d = articleDeps({ same: (list) => list.slice(0, 1) });
  assert.deepEqual(await reviewArticles('SD', d), { flagged: 0, created: 0 });
  assert.deepEqual(d.created, []);
  assert.equal(d.saved[0].finding, null);
  assert.equal(d.saved[0].distinctAgents, 3);
});

test('reviewArticles: three agents still quoting the old version -> tell the team it changed', async () => {
  const old = { cause: 'outdated' };
  const d = articleDeps({ flags: [flag('SD-1', 'a', '10', old), flag('SD-2', 'b', '11', old), flag('SD-3', 'c', '12', old), flag('SD-4', 'd', '13')], same: () => assert.fail('not needed') });
  assert.deepEqual(await reviewArticles('SD', d), { flagged: 1, created: 1 });
  assert.deepEqual(d.created, [['changed', ['SD-1', 'SD-2', 'SD-3']]]);
  assert.deepEqual([d.saved[0].finding, d.saved[0].taskKey, d.saved[0].projectKey], ['changed', 'SD-90', 'SD']);
});

test('reviewArticles: three agents giving the same other answer -> the article may be wrong; one task while it is open', async () => {
  const d = articleDeps();
  assert.deepEqual(await reviewArticles('SD', d), { flagged: 1, created: 1 });
  assert.deepEqual(d.created, [['disputed', ['SD-1', 'SD-2', 'SD-3']]]);
  const open = articleDeps({ known: { taskKey: 'SD-80', finding: 'disputed' }, doneAt: null, same: () => assert.fail('already being worked on') });
  assert.deepEqual(await reviewArticles('SD', open), { flagged: 1, created: 0 });
  assert.deepEqual([open.saved[0].taskKey, open.saved[0].finding], [null, 'disputed']); // the stored task key stays
});

// Found in the audit: after its first task, an article could go stale again and nobody was told.
test('reviewArticles: after the task is done, only newer answers count towards a new one', async () => {
  const known = { taskKey: 'SD-80', finding: 'disputed' };
  const doneAt = '2026-12-13T00:00:00.000Z';
  assert.deepEqual(await reviewArticles('SD', articleDeps({ known, doneAt })), { flagged: 0, created: 0 });
  const again = articleDeps({ known, doneAt, flags: [...THREE, flag('SD-4', 'a', '15'), flag('SD-5', 'b', '16'), flag('SD-6', 'd', '17')] });
  assert.deepEqual(await reviewArticles('SD', again), { flagged: 1, created: 1 });
  assert.deepEqual(again.created, [['disputed', ['SD-4', 'SD-5', 'SD-6']]]);
  assert.equal((await reviewArticles('SD', articleDeps({ known, doneAt: undefined }))).created, 1);
});

test('sameAnswer: the largest group of different agents who say the same; texts are redacted', async () => {
  const { sameAnswer } = await import('../src/pipeline/why-wrong.js');
  const s = (ticketKey, agent, said) => ({ ticketKey, agent, said });
  const list = [s('1', 'a', '30 days'), s('2', 'b', 'a month, mail x@y.com'), s('3', 'c', '14 days'), s('4', 'd', 'one month'), s('5', 'a', '14 days')];
  let sent;
  const yes = new Set(['same_0_1', 'same_0_3', 'same_1_3', 'same_2_4']);
  const snap = async (req) => { sent = req; return { answers: Object.fromEntries(Object.keys(req.questions).map((k) => [k, { noul: yes.has(k) ? 0.9 : 0.1 }])) }; };
  assert.deepEqual((await sameAnswer(list, { snap })).map((x) => x.ticketKey), ['1', '2', '4']);
  assert.equal(Object.keys(sent.questions).length, 10);
  assert.ok(!JSON.stringify(sent).includes('x@y.com'));
  assert.deepEqual(await sameAnswer([list[0]], { snap: async () => assert.fail('nothing to compare') }), [list[0]]);
});

test('matchesOlderVersion: names the version the agent was quoting, or null', async () => {
  const { matchesOlderVersion } = await import('../src/pipeline/why-wrong.js');
  const older = [{ number: 2, until: '2026-11-03', text: '14 days' }, { number: 1, until: '2026-01-05', text: '7 days' }];
  const ask = (choice) => matchesOlderVersion({ said: 'Within 14 days.', pageId: '9' }, { olderVersions: async () => older, snap: async () => ({ answers: { matching_version: { choice } } }) });
  assert.deepEqual(await ask('v2'), { version: 2, until: '2026-11-03' });
  assert.equal(await ask('none'), null);
  assert.equal(await matchesOlderVersion({ said: 'x', pageId: '9' }, { olderVersions: async () => [], snap: async () => assert.fail('no older version, no question') }), null);
});

test('olderVersions: earlier texts that differ, with the day each was replaced', async () => {
  const { olderVersions } = await import('../src/confluence/versions.js');
  const texts = { 4: '30 days', 3: '14 days', 2: '14 days', 1: '7 days' };
  const get = async (path) => ({
    ok: true, status: 200,
    json: async () => (path.includes('/versions?')
      ? { results: [4, 3, 2, 1].map((number) => ({ number, createdAt: `2026-1${number - 1 > 2 ? 2 : number - 1}-0${number}T00:00:00Z` })) }
      : { body: { storage: { value: `<p>${texts[/version=(\d)/.exec(path)[1]]}</p>` } } }),
  });
  assert.deepEqual((await olderVersions('9', get)).map((v) => [v.number, v.text]), [[3, '14 days'], [1, '7 days']]);
  assert.equal((await olderVersions('9', get))[0].until, '2026-12-04');
  assert.deepEqual(await olderVersions('9', async () => ({ ok: false, status: 404 })), []);
});

test('selectMissed: skips fresh resolutions (still queued) and the ones already stored', () => {
  const at = (minutesAgo) => new Date(now.getTime() - minutesAgo * 60000).toISOString();
  const resolved = [{ key: 'SD-1', resolvedAt: at(3) }, { key: 'SD-2', resolvedAt: at(30) }, { key: 'SD-3', resolvedAt: at(40) }, { key: 'SD-4', resolvedAt: null }];
  assert.deepEqual(selectMissed(resolved, new Map([['SD-3', new Set([at(40)])]]), now), ['SD-2']);
});

test('syncAccounts: reports every stored id and the QA leads; closed accounts are erased everywhere', async () => {
  const calls = { reported: null, erased: [], leads: null };
  const d = {
    now: () => now,
    stored: async () => [{ accountId: 'agent-7', updatedAt: 'T' }],
    getQaLeads: async () => ['lead-1', 'lead-2'],
    report: async (accounts) => { calls.reported = accounts; return [{ accountId: 'lead-1', status: 'closed' }, { accountId: 'agent-7', status: 'updated' }]; },
    erase: async (id) => { calls.erased.push(id); },
    saveQaLeads: async (ids) => { calls.leads = ids; },
  };
  assert.deepEqual(await syncAccounts(d), { reported: 3, erased: 1 });
  assert.deepEqual(calls.reported[0], { accountId: 'agent-7', updatedAt: 'T' });
  assert.deepEqual(calls.erased, ['lead-1']);
  assert.deepEqual(calls.leads, ['lead-2']);
  const none = { ...d, stored: async () => [], getQaLeads: async () => [], report: async () => assert.fail('nothing to report') };
  assert.deepEqual(await syncAccounts(none), { reported: 0, erased: 0 });
});
