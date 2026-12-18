import { test } from 'node:test';
import assert from 'node:assert/strict';
import { closestSentences, pickPassages } from '../src/core/passages.js';
import { htmlToParagraphs, searchKb } from '../src/confluence/kb.js';
import { buildCoachingCard } from '../src/core/coaching.js';

const filler = (i) => `Section ${i}: general account settings, notification preferences and workspace themes are described here in detail.`;

test('pickPassages: short text is returned whole, unchanged', () => {
  assert.deepEqual(pickPassages(['Refunds take 5-7 days.', 'Monthly: 7 days.'], 'refund', 500), ['Refunds take 5-7 days.', 'Monthly: 7 days.']);
});

test('pickPassages: in a long article, keeps the passages about the question, in reading order', () => {
  const passages = [...Array.from({ length: 40 }, (_, i) => filler(i)), 'Annual plans can be refunded within 30 days of purchase.', filler(41), 'Refunds take 5-7 business days to reach your card.'];
  const out = pickPassages(passages, 'annual plan refund 24 hours card', 400);
  assert.ok(out.join(' ').length <= 400);
  assert.deepEqual(out.slice(0, 2), ['Annual plans can be refunded within 30 days of purchase.', 'Refunds take 5-7 business days to reach your card.']);
});

test('pickPassages: nothing matches -> the beginning of the article', () => {
  const passages = Array.from({ length: 30 }, (_, i) => filler(i));
  assert.equal(pickPassages(passages, 'zebra', 300)[0], filler(0));
});

test('htmlToParagraphs: block elements become paragraphs; entities decoded', () => {
  assert.deepEqual(htmlToParagraphs('<h2>Refunds</h2><p>Annual &amp; monthly</p><ul><li>30 days</li><li>7 days</li></ul>'), ['Refunds', 'Annual & monthly', '30 days', '7 days']);
});

test('searchKb: a long page is excerpted around the ticket and the reply, not cut at the start', async () => {
  const body = `${Array.from({ length: 80 }, (_, i) => `<p>${filler(i)}</p>`).join('')}<p>Annual plans can be refunded within 30 days of purchase.</p>`;
  const confluenceGet = async () => ({ ok: true, status: 200, json: async () => ({ _links: { base: 'https://s/wiki' }, results: [{ id: '9', title: 'Refund policy', version: { when: '2026-11-03T00:00:00Z' }, body: { storage: { value: body } }, _links: { webui: '/x' } }] }) });
  const [page] = await searchKb({ spaces: ['KB'], text: 'refund annual plan', focus: 'Annual plans are refundable within 14 days' }, confluenceGet);
  assert.match(page.text, /refunded within 30 days/);
  assert.ok(page.text.length <= 6000);
});

test('coaching card: for a long article, quotes the sentences about what the agent said', () => {
  const text = `${Array.from({ length: 20 }, (_, i) => filler(i)).join(' ')} Annual plans can be refunded within 30 days of purchase. Refunds take 5-7 business days.`;
  const { card } = buildCoachingCard({
    grade: { citeKind: 'article', citeId: '9', outcome: 'flag' },
    kbPages: [{ id: '9', title: 'Refund policy', updated: '2026-11-03', text, url: 'https://s/wiki/9' }],
    turns: [{ from: 'support_agent', text: 'Annual plans are refundable within 14 days and the money is back in 24 hours.' }],
  });
  assert.match(card.correct, /^Annual plans can be refunded within 30 days of purchase\./);
  assert.ok(card.correct.length <= 401);
});

// Found live: the card showed the whole article next to the whole reply.
test('closestSentences: quotes the sentence about the claim, not the whole article', () => {
  const policy = 'Annual plans can be refunded in full within 30 days of purchase. Monthly plans can be refunded within 7 days of the charge. Refunds go back to the original payment method and take 5-7 business days.';
  assert.equal(closestSentences(policy, 'Annual plans can only be refunded within 14 days of purchase.', 400), 'Annual plans can be refunded in full within 30 days of purchase.');
  assert.equal(closestSentences(policy, 'Your refund takes one business day to go back to your card', 400), 'Refunds go back to the original payment method and take 5-7 business days.');
  assert.equal(closestSentences('First. Second.', 'zebra', 400), 'First. Second.');
  assert.equal(closestSentences('This page explains billing. '.repeat(30), 'zebra', 400), ''); // a guess is not a quote
});

test('coaching card: quotes exactly the sentence the AI named, and its author', () => {
  const turns = [{ from: 'support_agent', text: 'Annual plans are refundable within 30 days of purchase. The money is back tomorrow.', agentId: 'a' }];
  const { card, agentId } = buildCoachingCard({
    grade: { citeKind: 'article', citeId: '9', outcome: 'flag' }, turns, statement: { sentence: 'The money is back tomorrow.', turnIndex: 0 },
    kbPages: [{ id: '9', title: 'Refund policy', updated: '2026-11-03', text: 'Annual plans can be refunded within 30 days of purchase. Refunded money takes 5-7 business days.', url: 'u' }],
  });
  assert.equal(card.said, 'The money is back tomorrow.');
  assert.equal(card.correct, 'Refunded money takes 5-7 business days.');
  assert.equal(agentId, 'a');
});
