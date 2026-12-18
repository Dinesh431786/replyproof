import { test } from 'node:test';
import assert from 'node:assert/strict';
import { redact } from '../src/core/redact.js';
import { buildState, MAX_TURNS_TAIL, MAX_TURN_CHARS } from '../src/core/state.js';
import { proofQuestions, snapQuestions } from '../src/core/questions.js';
import { decideOutcome, pickCitation } from '../src/core/decide.js';

// Same 8 cases validated in research/qa-eval/run_eval.py
test('redact: removes personal data and secrets, keeps facts', () => {
  const cases = [
    ['Email me at jane.doe+billing@acme.co.uk please', 'Email me at [EMAIL] please'],
    ['My card 4111 1111 1111 1111 was charged twice', 'My card [CARD] was charged twice'],
    ['Call +1 (415) 555-0134 tomorrow', 'Call [PHONE] tomorrow'],
    ['Call 415.555.0134 or +1.415.555.0134', 'Call [PHONE] or [PHONE]'],
    ['Versions 4.2.1, 10.15.7 and 2026.12.1 are fine', 'Versions 4.2.1, 10.15.7 and 2026.12.1 are fine'],
    ['Our server 10.24.8.199 returns 502', 'Our server [IP] returns 502'],
    ['I pasted my token sk-live_9f8e7d6c5b4a3f2e1d0c by mistake', 'I pasted my token [SECRET] by mistake'],
    ['Authorization: Bearer eyJhbGciOiJIUzI1NiJ9.abcdefghijklmnop', 'Authorization: [SECRET]'],
    ['Refund within 30 days, version 4.2.1 released 2026-11-20', 'Refund within 30 days, version 4.2.1 released 2026-11-20'],
    ['CSV export stops at 65,536 rows; 99.9% uptime; call at 14:30', 'CSV export stops at 65,536 rows; 99.9% uptime; call at 14:30'],
  ];
  for (const [input, expected] of cases) assert.equal(redact(input), expected);
});

const kbPages = [{ id: 'KB-1', title: 'Refund policy', updated: '2026-11-03', text: 'Annual plans: 30 days.', url: 'https://x/wiki/1' }];
const bugs = [{ key: 'BUG-103', summary: 'SAML login loop', status: 'To Do', statusCategory: 'new', fixVersion: null }];

test('buildState: shape and redaction of conversation', () => {
  const s = buildState({ kbPages, bugs, turns: [
    { from: 'customer', text: 'mail me at a@b.co' }, { from: 'support_agent', text: 'Refunds take 30 days' }] });
  assert.deepEqual(Object.keys(s), ['knowledge_base_current_versions', 'engineering_bugs', 'conversation']);
  assert.equal(s.knowledge_base_current_versions[0].last_updated, '2026-11-03');
  assert.equal(s.conversation[0].text, 'mail me at [EMAIL]');
  assert.equal(s.engineering_bugs[0].key, 'BUG-103');
});

test('buildState: keeps first turn + last 20 turns and caps long turns', () => {
  const turns = Array.from({ length: 50 }, (_, i) => ({ from: i % 2 ? 'support_agent' : 'customer', text: `turn ${i}` }));
  turns[49] = { from: 'support_agent', text: 'x'.repeat(9000) };
  const s = buildState({ kbPages, bugs, turns });
  assert.equal(MAX_TURNS_TAIL, 20);
  assert.equal(s.conversation.length, 21);
  assert.equal(s.conversation[0].text, 'turn 0');
  assert.equal(s.conversation[1].text, 'turn 30');
  assert.equal(s.conversation[20].text.length, MAX_TURN_CHARS);
  assert.equal(MAX_TURN_CHARS, 4000);
});

test('snapQuestions: core questions and citation options; which sentence only when there are several', () => {
  const q = snapQuestions({ kbPages, bugs, statements: [{ id: 'm2.1', text: 'Yes.' }] });
  assert.equal(q.contradicts_kb.type, 'noul');
  assert.equal(q.false_fix_claim.type, 'noul');
  assert.equal(q.cited_article.type, 'choice');
  assert.deepEqual(Object.keys(q.cited_article.criteria), ['KB-1', 'none']);
  assert.deepEqual(Object.keys(q.cited_bug.criteria), ['BUG-103', 'none']);
  assert.equal(q.confirmed_by, undefined); // asked together, it made the AI overlook mistakes
  assert.deepEqual(Object.keys(proofQuestions({ kbPages, bugs }).confirmed_by.criteria), ['KB-1', 'BUG-103', 'none']);
  assert.deepEqual(Object.keys(proofQuestions({ kbPages, bugs, statements: [{ id: 'm2.1', text: 'a' }, { id: 'm2.2', text: 'b' }] }).unproven_statement.criteria), ['m2.1', 'm2.2', 'none']);
  assert.equal(q.cited_statement, undefined);
  assert.deepEqual(Object.keys(snapQuestions({ kbPages, bugs, statements: [{ id: 'm2.1', text: 'a' }, { id: 'm4.1', text: 'b' }] }).cited_statement.criteria), ['m2.1', 'm4.1', 'none']);
  assert.deepEqual(snapQuestions({ statements: [{ id: 'm2.1', text: 'a' }, { id: 'm4.1', text: 'b' }] }), {});
});

// Found in the review: the answer options carried the bug's title as it is.
test('questions: personal data in a bug title never leaves, in any answer option', () => {
  const named = [{ key: 'ENG-1', summary: 'Login fails for jane.doe@acme.com' }];
  for (const q of [snapQuestions({ kbPages, bugs: named }), proofQuestions({ kbPages, bugs: named })]) assert.doesNotMatch(JSON.stringify(q), /jane\.doe/);
});

test('decideOutcome: thresholds 0.80 / 0.20 by default', () => {
  assert.equal(decideOutcome({ pContradicts: 0.80, pFalseFix: 0 }), 'flag');
  assert.equal(decideOutcome({ pContradicts: 0.79, pFalseFix: 0.1 }), 'review');
  assert.equal(decideOutcome({ pContradicts: 0.19, pFalseFix: 0.19 }), 'pass');
  assert.equal(decideOutcome({ pContradicts: 0, pFalseFix: 0.95 }), 'flag');
  assert.equal(decideOutcome({ pContradicts: 0.5, pFalseFix: 0 }, { flagAt: 0.4, reviewAt: 0.1 }), 'flag');
});

test('pickCitation: bug when false-fix dominates, article otherwise, null for none', () => {
  const answers = (pk, pf, art, bug) => ({
    contradicts_kb: { noul: pk }, false_fix_claim: { noul: pf },
    cited_article: { choice: art }, cited_bug: { choice: bug } });
  assert.deepEqual(pickCitation(answers(0.1, 0.9, 'KB-1', 'BUG-103')), { kind: 'bug', id: 'BUG-103' });
  assert.deepEqual(pickCitation(answers(0.9, 0.1, 'KB-1', 'none')), { kind: 'article', id: 'KB-1' });
  assert.deepEqual(pickCitation(answers(0.9, 0.1, 'none', 'none')), { kind: null, id: null });
});

// Verified live: Snap rejects a choice question with fewer than 2 options (HTTP 422), which failed
// every ticket without a linked bug. Only ask what there is evidence for.
test('snapQuestions: asks only what there is evidence for; every choice has at least 2 options', () => {
  assert.deepEqual(Object.keys(snapQuestions({ kbPages: [], bugs: [] })), []);
  assert.deepEqual(Object.keys(snapQuestions({ kbPages, bugs: [] })), ['contradicts_kb', 'cited_article']);
  assert.deepEqual(Object.keys(snapQuestions({ kbPages: [], bugs })), ['false_fix_claim', 'cited_bug']);
  for (const q of [snapQuestions({ kbPages, bugs: [] }), snapQuestions({ kbPages: [], bugs }), snapQuestions({ kbPages, bugs })]) {
    for (const v of Object.values(q)) if (v.type === 'choice') assert.ok(Object.keys(v.criteria).length >= 2);
  }
});

test('coaching card: a flag whose citation is not among the evidence still gets an honest card', async () => {
  const { buildCoachingCard } = await import('../src/core/coaching.js');
  const { card } = buildCoachingCard({ grade: { citeKind: 'article', citeId: 'gone', outcome: 'flag' }, kbPages: [], bugs: [], turns: [{ from: 'support_agent', text: 'Yes.' }] });
  assert.equal(card.headline, 'Possible problem in this reply: needs a QA look');
  assert.equal(card.said, 'Yes.');
  assert.equal(buildCoachingCard({ grade: { citeKind: null, citeId: null, outcome: 'pass' }, turns: [] }), null);
});
