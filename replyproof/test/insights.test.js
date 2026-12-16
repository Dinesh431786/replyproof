import { test } from 'node:test';
import assert from 'node:assert/strict';
import { contradictedArticles, taskFor, isFindingTaskTitle } from '../src/core/article-findings.js';
import { buildDashboard } from '../src/core/dashboard.js';
import { canSeeCard } from '../src/core/visibility.js';

const now = new Date('2026-12-20T12:00:00.000Z');
const g = (ticketKey, agentId, citeId, daysAgo, outcome = 'flag', title = 'Refund policy') => ({
  ticketKey, agentId, sampleAgent: null, citeKind: 'article', citeId, outcome,
  gradedAt: new Date(now.getTime() - daysAgo * 86400000).toISOString(), card: { sourceTitle: title },
});

test('contradictedArticles: 3 distinct agents in 14 days are worth looking into', () => {
  const res = contradictedArticles([g('SD-1', 'a', '501', 1), g('SD-2', 'b', '501', 2), g('SD-3', 'c', '501', 3)], { now });
  assert.deepEqual(res.map((r) => [r.pageId, r.title, r.flags.map((f) => f.ticketKey)]), [['501', 'Refund policy', ['SD-1', 'SD-2', 'SD-3']]]);
});

test('contradictedArticles: one agent repeating, old grades, passes and bug cites are ignored', () => {
  const grades = [
    g('SD-1', 'a', '501', 1), g('SD-2', 'a', '501', 2), g('SD-3', 'a', '501', 3), // same agent
    g('SD-4', 'b', '502', 20), g('SD-5', 'c', '502', 21), g('SD-6', 'd', '502', 22), // outside window
    g('SD-7', 'e', '503', 1, 'pass'), g('SD-8', 'f', '503', 1, 'pass'), g('SD-9', 'h', '503', 1, 'pass'),
    { ...g('SD-10', 'x', 'BUG-1', 1), citeKind: 'bug' }, { ...g('SD-11', 'y', 'BUG-1', 1), citeKind: 'bug' }, { ...g('SD-12', 'z', 'BUG-1', 1), citeKind: 'bug' },
  ];
  assert.deepEqual(contradictedArticles(grades, { now }), []);
});

test('taskFor: says what to do about the article, with the tickets as evidence', () => {
  const evidence = [g('SD-1', 'a', '501', 1), g('SD-2', 'b', '501', 2), g('SD-3', 'c', '501', 3)];
  const changed = taskFor('changed', 'Refund policy', evidence);
  assert.equal(changed.summary, 'Tell the team: Refund policy has changed');
  assert.match(changed.description, /3 different agents still give the answer from an earlier version/);
  assert.match(changed.description, /Tickets: SD-1, SD-2, SD-3/);
  const disputed = taskFor('disputed', 'Refund policy', evidence);
  assert.equal(disputed.summary, 'Review KB article: Refund policy');
  assert.match(disputed.description, /may be wrong or unclear/);
  assert.equal(isFindingTaskTitle('Tell the team: [Sample] Refund policy has changed', '[Sample]'), true);
  assert.equal(isFindingTaskTitle('Tell the team: Refund policy has changed', '[Sample]'), false);
});

// Totals come from SQL aggregates (correct at any desk size); only the short lists are rows.
test('buildDashboard: totals from SQL counts, newest-first lists, top articles, no per-agent ranking', () => {
  const d = buildDashboard({
    counts: { flag: 2, review: 1, pass: 1, manual_review: 1, no_evidence: 4, deferred: 2, error: 1 },
    topArticles: [{ pageId: '501', title: 'Refund policy', contradictions: 2, distinctAgents: 2 }],
    flags: [g('SD-2', 'b', '501', 2), g('SD-1', 'a', '501', 1)],
    reviews: [g('SD-3', 'c', '502', 3, 'review', 'Exports')],
    calibration: { agree: 9, disagree: 1, rate: 0.9 },
  });
  assert.deepEqual(d.counts, { graded: 4, flag: 2, review: 1, pass: 1, noEvidence: 4, deferred: 2, error: 1, manualReview: 1, skipped: 0 });
  assert.deepEqual(d.recentFlags.map((x) => x.ticketKey), ['SD-1', 'SD-2']);
  assert.deepEqual(d.reviewQueue.map((x) => x.ticketKey), ['SD-3']);
  assert.deepEqual(d.topArticles[0], { pageId: '501', title: 'Refund policy', contradictions: 2, distinctAgents: 2 });
  assert.equal(d.calibration.rate, 0.9);
  assert.ok(!('agents' in d) && !('leaderboard' in d));
});

test('canSeeCard: own agent, admins and QA leads; sample tickets are demo data visible to all', () => {
  const grade = { agentId: 'agent-7', sampleAgent: null };
  assert.equal(canSeeCard('agent-7', grade, {}), true);
  assert.equal(canSeeCard('agent-8', grade, {}), false);
  assert.equal(canSeeCard('agent-8', grade, { isAdmin: true }), true);
  assert.equal(canSeeCard('agent-8', grade, { isQaLead: true }), true);
  assert.equal(canSeeCard('anyone', { agentId: 'sample:Priya (sample agent)', sampleAgent: 'Priya (sample agent)' }, {}), true);
  assert.equal(canSeeCard(null, grade, {}), false);
});

test('buildDashboard: totals stay team-wide; ticket lists show only what the viewer may see', () => {
  const flags = [
    { ticketKey: 'SD-1', outcome: 'flag', agentId: 'a1', gradedAt: '2026-12-09T10:00:00Z', card: { headline: 'h1' } },
    { ticketKey: 'SD-2', outcome: 'flag', agentId: 'a2', gradedAt: '2026-12-09T11:00:00Z', card: { headline: 'h2' } },
  ];
  const reviews = [{ ticketKey: 'SD-3', outcome: 'review', agentId: 'a2', gradedAt: '2026-12-09T12:00:00Z', card: { headline: 'h3' } }];
  const input = { counts: { flag: 2, review: 1 }, topArticles: [], flags, reviews, calibration: { agree: 0, disagree: 0, rate: null } };
  const d = buildDashboard({ ...input, canSee: (x) => canSeeCard('a1', x, {}) });
  assert.equal(d.counts.flag, 2);
  assert.equal(d.counts.review, 1);
  assert.deepEqual(d.recentFlags.map((x) => x.ticketKey), ['SD-1']);
  assert.deepEqual(d.reviewQueue, []);
  assert.deepEqual(buildDashboard(input).recentFlags.map((x) => x.ticketKey), ['SD-2', 'SD-1']);
});

// Every screen shares one resolver, so a user could call an admin function from another screen via devtools.
// context.moduleKey is set by the platform, so admin functions require the settings page AND a Jira admin.
test('adminCallBlocked: only from the settings page, only for Jira admins', async () => {
  const { adminCallBlocked } = await import('../src/core/visibility.js');
  assert.equal(adminCallBlocked({ moduleKey: 'replyproof-admin' }, true), null);
  assert.match(adminCallBlocked({ moduleKey: 'replyproof-panel' }, true), /settings page/);
  assert.match(adminCallBlocked({ moduleKey: 'replyproof-admin' }, false), /Jira admins/);
  assert.match(adminCallBlocked(undefined, true), /settings page/);
});

