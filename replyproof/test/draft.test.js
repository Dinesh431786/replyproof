import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkBeforeSending } from '../src/pipeline/draft-check.js';
import { SubqError } from '../src/subq/client.js';
import { TicketGoneError } from '../src/jira/tickets.js';

const convo = {
  turns: [{ from: 'customer', text: 'Is the Okta login loop fixed?' }, { from: 'support_agent', text: 'Let me check.', agentId: 'agent-9' }],
  summary: 'Okta login loop', projectKey: 'SD', issueLinks: [], resolvedAt: null, sample: null,
};
const bug = { key: 'ENG-3', summary: 'SAML login loop for Okta users', status: 'To Do', fixVersion: null };

function deps(over = {}) {
  const sent = [];
  const counted = [];
  return {
    sent, counted,
    settings: async () => ({ projects: ['SD'], spaces: ['KB'], flagAt: 0.8, reviewAt: 0.2, externalAi: true }),
    roles: async (accountId) => ({ canBrowse: accountId === 'agent-7' }),
    fetchConversation: async () => convo,
    fetchLinkedBugs: async () => [bug],
    searchKb: async () => [],
    budget: async () => ({ allowed: true }),
    count: async (...args) => { counted.push(args); },
    snap: async (req) => { sent.push(req); return { answers: { false_fix_claim: { noul: 0.98 }, cited_bug: { choice: 'ENG-3' } } }; },
    ...over,
  };
}
const ask = (d, input = {}) => checkBeforeSending({ ticketKey: 'SD-12', reply: 'Good news, the SAML loop is fixed!', ...input }, 'agent-7', d);

test('a false "it is fixed" is caught before the customer reads it', async () => {
  const d = deps();
  const r = await ask(d);
  assert.equal(r.ok, true);
  assert.equal(r.outcome, 'flag');
  assert.equal(r.card.headline, 'Claimed "fixed", but ENG-3 is still To Do');
  assert.equal(r.card.said, 'Good news, the SAML loop is fixed!');
  assert.deepEqual(d.counted, [['SD', 'flag']]); // a number, not the text or the person
  assert.equal((await ask(deps({ count: async () => { throw new Error('storage'); } }))).ok, true);
  // Earlier messages are context; only the draft is judged.
  assert.deepEqual(d.sent[0].state.conversation.map((m) => m.from), ['customer', 'earlier_message_from_support', 'support_agent']);
});

test('refuses without access, outside the checked projects, with AI off, over budget', async () => {
  assert.match((await checkBeforeSending({ ticketKey: 'SD-12', reply: 'x' }, 'stranger', deps())).error, /don't have access to SD-12/);
  assert.match((await ask(deps({ fetchConversation: async () => ({ ...convo, projectKey: 'HR' }) }))).error, /does not check HR/);
  assert.match((await ask(deps({ settings: async () => ({ projects: ['SD'], externalAi: false }) }))).error, /switched off/);
  assert.match((await ask(deps({ budget: async () => ({ allowed: false }) }))).error, /budget is used up/);
});

test('bad input is refused before anything is read', async () => {
  const none = deps({ settings: async () => assert.fail('nothing should be read') });
  assert.match((await ask(none, { ticketKey: 'DROP TABLE' })).error, /ticket key/);
  assert.match((await ask(none, { reply: '  ' })).error, /Write the reply/);
  assert.match((await ask(none, { reply: 'x'.repeat(4001) })).error, /4000/);
});

test('an AI outage or a missing ticket is a clear message; a bug is not hidden', async () => {
  assert.match((await ask(deps({ snap: async () => { throw new SubqError('down', 503); } }))).error, /did not answer/);
  assert.match((await ask(deps({ fetchConversation: async () => { throw new TicketGoneError('x'); } }))).error, /does not exist/);
  await assert.rejects(ask(deps({ searchKb: async () => { throw new TypeError('boom'); } })), /boom/);
});
