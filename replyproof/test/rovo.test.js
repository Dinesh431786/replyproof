import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createActions, callerOf } from '../src/rovo/actions.js';

const grade = {
  ticketKey: 'SD-12', projectKey: 'SD', agentId: 'agent-7', sampleAgent: null, outcome: 'flag', pContradicts: 0.99, pFalseFix: 0.01,
  citeKind: 'article', citeId: '501', gradedAt: '2026-12-20T10:00:00.000Z',
  card: { headline: 'Contradicts "Refund policy" (updated 2026-11-03)', said: 'Refunds within 14 days.', correct: 'Annual plans: 30 days.', link: 'https://s/wiki/501', sourceTitle: 'Refund policy' },
};

function deps(over = {}) {
  return {
    getGrade: async (k) => (k === 'SD-12' ? grade : null),
    listGrades: async () => [grade],
    calibration: async () => ({ agree: 9, disagree: 1, rate: 0.9 }),
    listArticleReviews: async (projectKey) => projectKey !== 'SD' ? [] : [{ pageId: '501', title: 'Refund policy', contradictions: 4, distinctAgents: 3, taskKey: 'KB-7', finding: 'changed' }],
    checkBeforeSending: async () => ({ ok: false, error: 'not used' }),
    outcomeCounts: async () => ({ flag: 1 }),
    topArticles: async () => [{ pageId: '501', title: 'Refund policy', contradictions: 1, distinctAgents: 1 }],
    // Roles are per project: admin-1 administers SD only; 'outsider' cannot browse SD.
    roles: async (accountId, projectKey) => ({ isAdmin: accountId === 'admin-1' && projectKey === 'SD', isQaLead: false, canBrowse: accountId !== 'outsider' }),
    ...over,
  };
}

test('getTicketGrade: the agent sees their own coaching, with the citation', async () => {
  const a = createActions(deps());
  const out = await a.getTicketGrade({ ticketKey: 'SD-12' }, { accountId: 'agent-7' });
  assert.equal(out.outcome, 'flag');
  assert.equal(out.coaching.headline, grade.card.headline);
  assert.equal(out.coaching.source, 'https://s/wiki/501');
  assert.equal(out.coaching.youWrote, grade.card.said);
});

test('getTicketGrade: other agents are refused based on context.accountId, never on inputs', async () => {
  const a = createActions(deps());
  const out = await a.getTicketGrade({ ticketKey: 'SD-12', accountId: 'agent-7' }, { accountId: 'agent-8' });
  assert.equal(out.error, 'QA results are private to the agent and QA leads.');
  assert.ok(!('coaching' in out));
});

test('getTicketGrade: unknown ticket', async () => {
  const a = createActions(deps());
  assert.deepEqual(await a.getTicketGrade({ ticketKey: 'SD-404' }, { accountId: 'admin-1' }), { error: 'SD-404 has no QA result you can see.' });
});

// Found in the audit: QA leads (and anyone, for sample tickets) could read cards of projects they cannot open.
test('getTicketGrade: a QA lead still needs access to the ticket\'s project', async () => {
  const lead = deps({ roles: async () => ({ isAdmin: false, isQaLead: true, canBrowse: false }) });
  assert.deepEqual(await createActions(lead).getTicketGrade({ ticketKey: 'SD-12' }, { accountId: 'lead' }), { error: 'SD-12 has no QA result you can see.' });
});

test('listFlags: admin gets flagged tickets; non-privileged user only their own', async () => {
  const a = createActions(deps({ listGrades: async () => [grade, { ...grade, ticketKey: 'SD-13', agentId: 'agent-9' }] }));
  assert.equal((await a.listFlags({ projectKey: 'SD' }, { accountId: 'admin-1' })).flags.length, 2);
  assert.deepEqual((await a.listFlags({ projectKey: 'SD' }, { accountId: 'agent-7' })).flags.map((f) => f.ticketKey), ['SD-12']);
});

test('staleArticles and teamTrends return aggregate data only', async () => {
  const a = createActions(deps());
  const stale = await a.staleArticles({ projectKey: 'SD' }, { accountId: 'agent-7' });
  assert.equal(stale.articles[0].title, 'Refund policy');
  assert.equal(stale.articles[0].meaning, 'Article changed: tell the team');
  const trends = await a.teamTrends({ projectKey: 'SD' }, { accountId: 'agent-7' });
  assert.equal(trends.counts.flag, 1);
  assert.equal(trends.calibration.rate, 0.9);
  assert.ok(!JSON.stringify(trends).includes('agent-7'));
});

test('roles are checked for the ticket\'s own project: an admin of another project is not an admin here', async () => {
  const seen = [];
  const a = createActions(deps({ roles: async (accountId, projectKey) => { seen.push(projectKey); return { isAdmin: accountId === 'admin-x' && projectKey === 'OTHER', isQaLead: false, canBrowse: true }; } }));
  const out = await a.getTicketGrade({ ticketKey: 'SD-12' }, { accountId: 'admin-x' });
  assert.equal(out.error, 'QA results are private to the agent and QA leads.');
  assert.deepEqual(seen, ['SD']);
});

test('project-level actions need access to the project', async () => {
  const a = createActions(deps());
  const outsider = { accountId: 'outsider' };
  for (const out of [await a.listFlags({ projectKey: 'SD' }, outsider), await a.teamTrends({ projectKey: 'SD' }, outsider), await a.staleArticles({ projectKey: 'SD' }, outsider)]) {
    assert.deepEqual(out, { error: "You don't have access to this project." });
  }
  assert.deepEqual(await a.teamTrends({ projectKey: undefined }, { accountId: 'agent-7' }), { error: 'No service project is set up in ReplyProof yet.' });
});

test('teamTrends: a time window in days (default 30, at most 365) for SQL totals', async () => {
  const seen = [];
  const a = createActions(deps({ outcomeCounts: async (p, since) => { seen.push(since); return { flag: 3, pass: 5 }; } }));
  const now = Date.now();
  const t30 = await a.teamTrends({ projectKey: 'SD' }, { accountId: 'agent-7' });
  assert.equal(t30.counts.graded, 8);
  assert.equal(t30.days, 30);
  await a.teamTrends({ projectKey: 'SD', days: 7 }, { accountId: 'agent-7' });
  assert.equal((await a.teamTrends({ projectKey: 'SD', days: 9999 }, { accountId: 'agent-7' })).days, 365);
  const ago = (iso) => Math.round((now - Date.parse(iso)) / 86400000);
  assert.deepEqual(seen.map(ago), [30, 7, 365]);
});

test('callerOf: the platform-signed principal wins over anything in the payload', () => {
  // An MCP client controls the tool arguments, so a payload "context" must never override the principal.
  const forged = { ticketKey: 'SD-12', context: { accountId: 'admin-1' } };
  assert.deepEqual(callerOf(forged, { principal: { accountId: 'agent-7' } }), { accountId: 'agent-7' });
});

test('callerOf: without a principal it uses the Rovo payload context, then the invocation context', () => {
  assert.deepEqual(callerOf({ context: { accountId: 'agent-7' } }, {}), { accountId: 'agent-7' });
  assert.deepEqual(callerOf({}, { accountId: 'agent-8' }), { accountId: 'agent-8' });
});

test('callerOf: no identity at all means no access, never a default user', () => {
  assert.deepEqual(callerOf(undefined, undefined), { accountId: null });
  assert.deepEqual(callerOf({ context: {} }, { principal: {} }), { accountId: null });
});

test('checkReply: clear advice with the source; the caller comes from the platform', async () => {
  const seen = [];
  const card = { headline: 'Contradicts "Refund policy"', said: '14 days', correct: '30 days', link: 'https://s/wiki/501', outdated: { version: 1, until: '2026-11-03' } };
  const a = createActions(deps({ checkBeforeSending: async (input, accountId) => { seen.push([input, accountId]); return { ok: true, outcome: 'flag', confidence: 0.99, card }; } }));
  assert.deepEqual(await a.checkReply({ ticketKey: 'SD-12', reply: '14 days' }, { accountId: 'agent-7' }), {
    advice: 'Do not send this yet: it contradicts a source.', confidence: 0.99,
    problem: card.headline, youWrote: '14 days', sourceSays: '30 days', source: card.link, wasTrueUntil: '2026-11-03',
  });
  assert.deepEqual(seen, [[{ ticketKey: 'SD-12', reply: '14 days' }, 'agent-7']]);
  const proof = { headline: 'Backed by "Refund policy"', said: '30 days', correct: 'within 30 days', link: card.link };
  const ask = (outcome, c) => createActions(deps({ checkBeforeSending: async () => ({ ok: true, outcome, confidence: 0, card: c }) })).checkReply({ ticketKey: 'SD-12', reply: 'x' }, { accountId: 'agent-7' });
  assert.deepEqual(await ask('pass', proof), { advice: 'Good to send: the source below confirms it.', confidence: 0, youWrote: '30 days', sourceSays: 'within 30 days', source: card.link });
  const unproven = await ask('no_evidence', { headline: 'No source says this', said: 'Students get 50% off.', note: 'Nothing contradicts it…', backedBy: { title: 'Refund policy', link: 'https://s/wiki/501' } });
  assert.match(unproven.advice, /^No proof found/);
  assert.deepEqual({ ...unproven, advice: undefined, confidence: undefined }, {
    advice: undefined, confidence: undefined, noSourceFor: 'Students get 50% off.', note: 'Nothing contradicts it…', restBackedBy: { title: 'Refund policy', link: 'https://s/wiki/501' },
  });
  assert.deepEqual(await createActions(deps()).checkReply({}, { accountId: null }), { error: 'not used' });
});

// Found live: given "/browse/TD-63", Rovo completed it with a made-up site address.
test('links stored without the site address are completed with the real one', async () => {
  const card = { headline: 'Claimed "fixed", but TD-63 is still To Do', said: 'It is fixed.', correct: 'TD-63 is To Do.', link: '/browse/TD-63', source: 'bug', sourceTitle: 'TD-63' };
  const a = createActions(deps({ siteUrl: async () => 'https://acme.atlassian.net', checkBeforeSending: async () => ({ ok: true, outcome: 'flag', confidence: 0.99, card }) }));
  assert.equal((await a.checkReply({ ticketKey: 'SD-12', reply: 'x' }, { accountId: 'agent-7' })).source, 'https://acme.atlassian.net/browse/TD-63');
});
