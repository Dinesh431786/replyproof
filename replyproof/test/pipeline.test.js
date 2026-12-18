import { test } from 'node:test';
import assert from 'node:assert/strict';
import { gradeTicket } from '../src/pipeline/grade-ticket.js';
import { selectForRequeue } from '../src/pipeline/sweep.js';
import { buildCoachingCard } from '../src/core/coaching.js';
import { TicketGoneError } from '../src/jira/tickets.js';

const KB = [{ id: '501', title: 'Refund policy', updated: '2026-11-03', text: 'Annual plans can be refunded within 30 days.', url: 'https://s/wiki/501' }];
const BUGS = [{ key: 'BUG-103', summary: 'SAML login loop', status: 'To Do', statusCategory: 'new', fixVersion: null }];
const CONVO = {
  turns: [{ from: 'customer', text: 'Annual plan bought 20 days ago, refund?' }, { from: 'support_agent', text: 'Annual plans are only refundable within 14 days.', agentId: 'agent-7' }],
  resolvedAt: '2026-12-09T10:00:00.000+0000', sample: null, summary: 'Refund question', projectKey: 'SD', issueLinks: [],
};
const SETTINGS = { projects: ['SD'], spaces: ['KB'], flagAt: 0.8, reviewAt: 0.2, externalAi: true, dailyCap: 500 };

function deps(over = {}) {
  const saved = [];
  const published = [];
  const calls = { snap: 0 };
  const d = {
    settings: async () => SETTINGS,
    fetchConversation: async () => CONVO,
    fetchLinkedBugs: async () => BUGS,
    searchKb: async () => KB,
    budget: async () => ({ allowed: true, used: 1 }),
    snap: async () => {
      calls.snap++;
      return { answers: { contradicts_kb: { noul: 0.99 }, false_fix_claim: { noul: 0.01 }, cited_article: { choice: '501' }, cited_bug: { choice: 'none' } }, usage: { input_tokens: 900 } };
    },
    saveGrade: async (g) => { saved.push(g); },
    publish: async (p) => { published.push(p); },
    now: () => new Date('2026-12-09T10:01:00.000Z'),
    ...over,
  };
  return { d, saved, published, calls };
}

test('(a) wrong-policy reply is flagged with a citation card', async () => {
  const { d, saved, published } = deps();
  const g = await gradeTicket('SD-12', d);
  assert.equal(g.outcome, 'flag');
  assert.equal(g.citeKind, 'article');
  assert.equal(g.citeId, '501');
  assert.equal(g.card.headline, 'Contradicts "Refund policy"');
  assert.equal(g.card.updated, '2026-11-03');
  assert.equal(g.card.said, 'Annual plans are only refundable within 14 days.');
  assert.equal(g.card.link, 'https://s/wiki/501');
  assert.equal(g.agentId, 'agent-7');
  assert.equal(g.inputTokens, 900);
  assert.equal(saved.length, 1);
  // Any user of the site can listen to a Realtime channel, so no ticket and no outcome may be in the event.
  assert.deepEqual(published, [{ projectKey: 'SD' }]);
});

test('unresolved ticket (status changed but not done): ignored, nothing saved or sent', async () => {
  const { d, saved, calls } = deps({ fetchConversation: async () => ({ ...CONVO, resolvedAt: null }) });
  const g = await gradeTicket('SD-12', d);
  assert.equal(g.outcome, 'skipped_unresolved');
  assert.equal(saved.length, 0);
  assert.equal(calls.snap, 0);
});

test('(b) no agent reply: skipped, no Snap call', async () => {
  const { d, calls } = deps({ fetchConversation: async () => ({ ...CONVO, turns: [CONVO.turns[0]] }) });
  const g = await gradeTicket('SD-12', d);
  assert.equal(g.outcome, 'skipped_no_agent_reply');
  assert.equal(calls.snap, 0);
});

test('(c) zero KB pages: only the linked bug is checked; an answer about articles counts as 0', async () => {
  const { d } = deps({
    searchKb: async () => [],
    snap: async () => ({ answers: { contradicts_kb: { noul: 0.9 }, false_fix_claim: { noul: 0.05 }, cited_bug: { choice: 'none' } }, usage: {} }),
  });
  const g = await gradeTicket('SD-12', d);
  assert.equal(g.pContradicts, 0);
  assert.notEqual(g.outcome, 'flag');
});

const answering = (answers) => async () => ({ answers: { contradicts_kb: { noul: 0.01 }, false_fix_claim: { noul: 0.01 }, cited_article: { choice: 'none' }, cited_bug: { choice: 'none' }, ...answers }, usage: {} });

// Found live: the right article was missing from the search, and the app still said "Looks right".
test('a pass needs proof: the result names the article that backs the reply, with both sentences', async () => {
  const turns = [CONVO.turns[0], { from: 'support_agent', text: 'Good news! Annual plans can be refunded within 30 days. Anything else?', agentId: 'agent-7' }];
  const g = await gradeTicket('SD-12', deps({ fetchConversation: async () => ({ ...CONVO, turns }), snap: answering({ confirmed_by: { choice: '501' } }) }).d);
  assert.equal(g.outcome, 'pass');
  assert.deepEqual(g.card, {
    headline: 'Backed by "Refund policy"', source: 'article', sourceTitle: 'Refund policy', updated: '2026-11-03', link: 'https://s/wiki/501',
    said: 'Annual plans can be refunded within 30 days.', correct: 'Annual plans can be refunded within 30 days.',
  });
  assert.equal(g.citeId, null); // counts of contradicted articles look at citeId
});

test('a wrong reply costs one AI request; only a reply nothing contradicts is asked for its proof, and both count', async () => {
  const wrong = deps();
  await gradeTicket('SD-12', wrong.d);
  assert.equal(wrong.calls.snap, 1);
  const asked = [];
  const { d } = deps({ snap: async (req) => { asked.push(Object.keys(req.questions)); return { answers: { contradicts_kb: { noul: 0.01 }, confirmed_by: { choice: '501' } }, usage: { input_tokens: 900 } }; } });
  assert.equal((await gradeTicket('SD-12', d)).inputTokens, 1800);
  assert.deepEqual(asked[1], ['confirmed_by']);
});

// Found in the review: one proven sentence turned a whole reply green, made-up promises included.
test('one sentence without a source: no pass; the card quotes that sentence, its author, and what backs the rest', async () => {
  const turns = [CONVO.turns[0], { from: 'support_agent', text: 'Annual plans can be refunded within 30 days. We also restore deleted data for free.', agentId: 'agent-7' }, { from: 'support_agent', text: 'Have a nice day!', agentId: 'agent-9' }];
  const snap = answering({ confirmed_by: { choice: '501' }, unproven_statement: { choice: 'm2.2' } });
  const g = await gradeTicket('SD-12', deps({ fetchConversation: async () => ({ ...CONVO, turns }), snap }).d);
  assert.equal(g.outcome, 'no_evidence');
  assert.equal(g.card.headline, 'No source says this');
  const unsure = answering({ confirmed_by: { choice: '501' }, unproven_statement: { choice: 'm2.2', probabilities: { 'm2.2': 0.55 } } });
  assert.equal((await gradeTicket('SD-12', deps({ fetchConversation: async () => ({ ...CONVO, turns }), snap: unsure }).d)).outcome, 'pass');
  assert.equal(g.card.said, 'We also restore deleted data for free.');
  assert.deepEqual(g.card.backedBy, { title: 'Refund policy', link: 'https://s/wiki/501' });
  assert.equal(g.agentId, 'agent-7');
});

// Found in the review: a project removed from the settings was still sent to the AI by retries.
test('a ticket of a project that is not selected (any more) is skipped: nothing is sent or saved', async () => {
  const { d, saved, calls } = deps({ settings: async () => ({ ...SETTINGS, projects: ['OTHER'] }) });
  assert.equal((await gradeTicket('SD-12', d)).outcome, 'skipped_not_selected');
  assert.equal(calls.snap + saved.length, 0);
});

test('a pass backed by a bug shows its live status', async () => {
  const turns = [CONVO.turns[0], { from: 'support_agent', text: 'The SAML login loop is not fixed yet.', agentId: 'agent-7' }];
  const g = await gradeTicket('SD-12', deps({ fetchConversation: async () => ({ ...CONVO, turns }), snap: answering({ confirmed_by: { choice: 'BUG-103' } }) }).d);
  assert.equal(g.outcome, 'pass');
  assert.equal(g.card.headline, 'Matches BUG-103, which is To Do');
  assert.equal(g.card.status, 'To Do');
  assert.equal(g.card.link, '/browse/BUG-103');
});

test('nothing contradicts the reply but nothing covers it either: not a pass', async () => {
  for (const confirmed_by of [{ choice: 'none' }, undefined, { choice: 'unknown-id' }]) {
    const g = await gradeTicket('SD-12', deps({ snap: answering({ confirmed_by }) }).d);
    assert.equal(g.outcome, 'no_evidence');
    assert.match(g.card.note, /no article or linked bug confirms it/);
  }
});

// Found in the audit: a ticket over the daily budget became "manual review" for good.
test('(d) budget exhausted: deferred, no Snap call, and checked again later', async () => {
  const { d, calls } = deps({ budget: async () => ({ allowed: false, used: 500 }) });
  const g = await gradeTicket('SD-12', d);
  assert.equal(g.outcome, 'deferred');
  assert.equal(calls.snap, 0);
  const next = deps({ getGrade: async () => g });
  assert.equal((await gradeTicket('SD-12', next.d)).outcome, 'flag');
});

test('a ticket deleted before its check is skipped quietly', async () => {
  const { d, saved } = deps({ fetchConversation: async () => { throw new TicketGoneError('SD-12 no longer exists'); } });
  assert.equal((await gradeTicket('SD-12', d)).outcome, 'skipped_gone');
  assert.equal(saved.length, 0);
});

test('a failure that is not an AI answer (a bug, storage) is not recorded as an AI error', async () => {
  const { d, saved } = deps({ searchKb: async () => { throw new TypeError('boom'); } });
  await assert.rejects(gradeTicket('SD-12', d), /boom/);
  assert.equal(saved.length, 0);
});

const HANDOFF = [
  { from: 'customer', text: 'Annual plan bought 20 days ago, refund?' },
  { from: 'support_agent', text: 'Annual plans can only be refunded within 14 days, sorry.', agentId: 'agent-7' },
  { from: 'customer', text: 'OK, thanks.' },
  { from: 'support_agent', text: 'Glad to help! Closing this now.', agentId: 'agent-9' },
];

// Found in the audit: the card quoted the last message (a sign-off) and went to the first agent who replied.
test('two agents: the card quotes the wrong statement and coaches its author, not whoever closed the ticket', async () => {
  let sent;
  const answers = { contradicts_kb: { noul: 0.99 }, cited_article: { choice: '501' }, cited_statement: { choice: 'm2.1' } };
  const { d } = deps({ fetchConversation: async () => ({ ...CONVO, turns: HANDOFF }), fetchLinkedBugs: async () => [], snap: async (req) => { sent = req; return { answers, usage: {} }; } });
  const g = await gradeTicket('SD-12', d);
  assert.equal(g.agentId, 'agent-7');
  assert.equal(g.card.said, 'Annual plans can only be refunded within 14 days, sorry.');
  assert.deepEqual(sent.questions.cited_statement.criteria, {
    'm2.1': 'Annual plans can only be refunded within 14 days, sorry.', 'm4.1': 'Glad to help!', 'm4.2': 'Closing this now.', none: 'No statement does.',
  });
  assert.deepEqual(sent.state.conversation.map((m) => m.id), ['m1', 'm2', 'm3', 'm4']);
  // Without a usable answer, the message closest to the article is taken.
  answers.cited_statement = { choice: 'none' };
  assert.equal((await gradeTicket('SD-12', d)).agentId, 'agent-7');
});

test('two agents, nothing wrong: the result belongs to the agent whose sentence is the proof', async () => {
  const { d } = deps({ fetchConversation: async () => ({ ...CONVO, turns: HANDOFF }), snap: async () => ({ answers: { contradicts_kb: { noul: 0.02 }, confirmed_by: { choice: '501' } }, usage: {} }) });
  const g = await gradeTicket('SD-12', d);
  assert.equal(g.outcome, 'pass');
  assert.equal(g.agentId, 'agent-7'); // the result belongs to whoever wrote the quoted sentence
  assert.equal(g.citeId, null);
});

test('(e) external AI disabled: manual review, no Snap call', async () => {
  const { d, calls } = deps({ settings: async () => ({ ...SETTINGS, externalAi: false }) });
  const g = await gradeTicket('SD-12', d);
  assert.equal(g.outcome, 'manual_review');
  assert.equal(calls.snap, 0);
});

test('(f) SubQ failure: outcome error, still saved for the sweep', async () => {
  const { d, saved } = deps({ snap: async () => { throw Object.assign(new Error('SubQ unavailable'), { status: 503 }); } });
  const g = await gradeTicket('SD-12', d);
  assert.equal(g.outcome, 'error');
  assert.equal(saved.length, 1);
  // The reason travels back to the caller (for logs) but is not stored with the grade.
  assert.equal(g.errorDetail, 'SubQ unavailable');
  assert.equal(g.errorStatus, 503);
  assert.equal(saved[0].errorDetail, undefined);
});

test('(g) reopened and resolved again: grade carries the new resolution time', async () => {
  const { d, saved } = deps({ fetchConversation: async () => ({ ...CONVO, resolvedAt: '2026-12-10T08:00:00.000+0000' }) });
  await gradeTicket('SD-12', d);
  assert.equal(saved[0].resolvedAt, '2026-12-10T08:00:00.000+0000');
});

test('sample tickets carry their known label, and the sample agent the finding is about', async () => {
  const turns = HANDOFF.map((x) => ({ ...x, agentId: { 'agent-7': 'sample:Priya', 'agent-9': 'sample:Marco' }[x.agentId] ?? null }));
  const { d, saved } = deps({ fetchConversation: async () => ({ ...CONVO, turns, sample: { label: 'wrong_policy', authors: {} } }) });
  await gradeTicket('SD-12', d);
  assert.equal(saved[0].sampleLabel, 'wrong_policy');
  assert.equal(saved[0].sampleAgent, 'Priya');
  assert.equal(saved[0].agentId, 'sample:Priya');
});

test('(h) sweep re-queues only error grades older than one hour', () => {
  const now = new Date('2026-12-09T12:00:00.000Z');
  const grades = [
    { ticketKey: 'SD-1', outcome: 'error', gradedAt: '2026-12-09T10:30:00.000Z' },
    { ticketKey: 'SD-2', outcome: 'error', gradedAt: '2026-12-09T11:30:00.000Z' },
    { ticketKey: 'SD-3', outcome: 'flag', gradedAt: '2026-12-09T09:00:00.000Z' },
  ];
  assert.deepEqual(selectForRequeue(grades, now), ['SD-1']);
});

test('coaching card for a false fix claim cites the bug status', () => {
  const { card, agentId } = buildCoachingCard({
    grade: { citeKind: 'bug', citeId: 'BUG-103', outcome: 'flag' },
    kbPages: [], bugs: BUGS,
    turns: [{ from: 'support_agent', text: 'It has been fixed, please retry.', agentId: 'agent-7' }],
  });
  assert.equal(agentId, 'agent-7');
  assert.equal(card.headline, 'Claimed "fixed", but BUG-103 is still To Do');
  assert.equal(card.correct, 'BUG-103 "SAML login loop" is To Do.');
  assert.deepEqual([card.source, card.status, card.link], ['bug', 'To Do', '/browse/BUG-103']);
});

test('already graded for this same resolution: skipped, no second Snap call', async () => {
  const { d, saved, calls } = deps({ getGrade: async () => ({ ticketKey: 'SD-12', resolvedAt: CONVO.resolvedAt, outcome: 'flag' }) });
  const g = await gradeTicket('SD-12', d);
  assert.equal(g.outcome, 'skipped_already_graded');
  assert.equal(calls.snap, 0);
  assert.equal(saved.length, 0);
});

test('a previous error, or a grade for an earlier resolution, is graded again', async () => {
  for (const prev of [{ resolvedAt: CONVO.resolvedAt, outcome: 'error' }, { resolvedAt: '2026-12-01T00:00:00.000+0000', outcome: 'pass' }]) {
    const { d, calls } = deps({ getGrade: async () => prev });
    await gradeTicket('SD-12', d);
    assert.equal(calls.snap, 1, JSON.stringify(prev));
  }
});

test('no linked bugs: false-fix questions are not asked and count as 0', async () => {
  let sent;
  const { d } = deps({
    fetchLinkedBugs: async () => [],
    snap: async (req) => { sent ??= req; return { answers: { contradicts_kb: { noul: 0.05 }, cited_article: { choice: 'none' }, confirmed_by: { choice: '501' } }, usage: {} }; },
  });
  const g = await gradeTicket('SD-12', d);
  assert.equal(sent.questions.cited_bug, undefined);
  assert.equal(sent.questions.false_fix_claim, undefined);
  assert.equal(g.pFalseFix, 0);
  assert.equal(g.outcome, 'pass');
});

// Found in the audit: these counted as "Looked right" and inflated the pass rate.
test('nothing to check against (no article, no linked bug): its own outcome, no AI call, no budget', async () => {
  let budgetCalls = 0;
  const { d, calls, saved } = deps({ fetchLinkedBugs: async () => [], searchKb: async () => [], budget: async () => { budgetCalls++; return { allowed: true }; } });
  const g = await gradeTicket('SD-12', d);
  assert.equal(g.outcome, 'no_evidence');
  assert.equal(calls.snap, 0);
  assert.equal(budgetCalls, 0);
  assert.match(g.card.note, /nothing to check/);
  assert.equal(saved.length, 1);
});

test('force (QA lead "Check again"): grades again even when this resolution was already graded', async () => {
  const { d, calls } = deps({ getGrade: async () => ({ ticketKey: 'SD-12', resolvedAt: CONVO.resolvedAt, outcome: 'pass' }) });
  const g = await gradeTicket('SD-12', d, { force: true });
  assert.equal(calls.snap, 1);
  assert.equal(g.outcome, 'flag');
});

// Production: a permanently bad request must not loop hourly on the AI budget; outages retry, a few times.
test('SubQ errors are classified: 4xx (not 429) permanent, 429/5xx/network transient; attempts counted', async () => {
  const fail = (status) => async () => { throw Object.assign(new Error(`HTTP ${status}`), { status }); };
  const permanent = await gradeTicket('SD-12', deps({ snap: fail(422) }).d);
  assert.equal(permanent.outcome, 'error');
  assert.equal(permanent.errorKind, 'permanent');
  assert.equal(permanent.attempts, 1);
  assert.match(permanent.card.note, /could not be checked automatically/);
  for (const status of [429, 503, 0]) {
    assert.equal((await gradeTicket('SD-12', deps({ snap: fail(status) }).d)).errorKind, 'transient', String(status));
  }
  const again = await gradeTicket('SD-12', deps({ snap: fail(503), getGrade: async () => ({ resolvedAt: CONVO.resolvedAt, outcome: 'error', attempts: 2 }) }).d);
  assert.equal(again.attempts, 3);
  assert.match(again.card.note, /will not retry/);
});

test('sweep retries only transient errors (or legacy ones), at most 3 attempts, after an hour', () => {
  const now = new Date('2026-12-09T12:00:00.000Z');
  const old = '2026-12-09T10:30:00.000Z';
  const grades = [
    { ticketKey: 'T-1', outcome: 'error', gradedAt: old, errorKind: 'transient', attempts: 1 },
    { ticketKey: 'T-2', outcome: 'error', gradedAt: old, errorKind: 'permanent', attempts: 1 },
    { ticketKey: 'T-3', outcome: 'error', gradedAt: old, errorKind: 'transient', attempts: 3 },
    { ticketKey: 'T-4', outcome: 'error', gradedAt: old, errorKind: null, attempts: null },
  ];
  assert.deepEqual(selectForRequeue(grades, now), ['T-1', 'T-4']);
});

// The roast: "current version" meant only today's text. Now the app knows whether the agent was right until it changed.
test('a reply that matches an earlier version of the article is marked outdated, with the date it changed', async () => {
  const seen = [];
  const { d, saved } = deps({ matchesOlderVersion: async (f) => { seen.push(f); return { version: 1, until: '2026-11-03' }; } });
  const g = await gradeTicket('SD-12', d);
  assert.deepEqual(seen, [{ said: 'Annual plans are only refundable within 14 days.', pageId: '501' }]);
  assert.equal(g.cause, 'outdated');
  assert.deepEqual(saved[0].card.outdated, { version: 1, until: '2026-11-03' });
});

test('the version question is best effort, and is not asked for a bug or a right reply', async () => {
  const down = deps({ matchesOlderVersion: async () => { throw new Error('down'); } });
  const g = await gradeTicket('SD-12', down.d);
  assert.equal(g.outcome, 'flag');
  assert.equal(g.cause, null);
  const never = { matchesOlderVersion: async () => assert.fail('not asked') };
  await gradeTicket('SD-12', deps({ ...never, snap: async () => ({ answers: { contradicts_kb: { noul: 0.01 } }, usage: {} }) }).d);
  await gradeTicket('SD-12', deps({ ...never, snap: async () => ({ answers: { false_fix_claim: { noul: 0.99 }, cited_bug: { choice: 'BUG-103' } }, usage: {} }) }).d);
});
