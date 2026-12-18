import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fetchConversation, resolvedAtOf, TicketGoneError } from '../src/jira/tickets.js';
import { agentsAmong } from '../src/jira/agents.js';
import { fetchLinkedBugs } from '../src/jira/links.js';
import { searchKb, buildCql, buildCqlAny, extractTerms, htmlToText } from '../src/confluence/kb.js';

const res = (body, status = 200) => ({ ok: status >= 200 && status < 300, status, json: async () => body });

function router(routes) {
  const calls = [];
  const fn = async (path) => {
    calls.push(path);
    for (const [prefix, body] of routes) if (path.startsWith(prefix)) return res(body);
    return res({ errorMessages: ['not found'] }, 404);
  };
  fn.calls = calls;
  return fn;
}

const issue = {
  key: 'SD-12',
  fields: {
    summary: 'Refund for annual plan',
    description: 'I bought the annual plan 20 days ago, can I get a refund?',
    reporter: { accountId: 'cust-1', accountType: 'customer' },
    resolutiondate: '2026-12-09T10:00:00.000+0000',
    comment: {
      comments: [
        { id: '1', author: { accountId: 'cust-1', accountType: 'customer', displayName: 'Sam' }, body: 'Any update?', jsdPublic: true, created: '2026-12-09T09:00:00.000+0000' },
        { id: '2', author: { accountId: 'agent-7', accountType: 'atlassian', displayName: 'Priya' }, body: 'Internal: check billing', jsdPublic: false, created: '2026-12-09T09:10:00.000+0000' },
        { id: '3', author: { accountId: 'agent-7', accountType: 'atlassian', displayName: 'Priya' }, body: 'Annual plans are refundable within 14 days.', jsdPublic: true, created: '2026-12-09T09:20:00.000+0000' },
      ],
    },
  },
  properties: {},
};

test('fetchConversation: description first, internal notes excluded, roles by account type', async () => {
  const jira = router([['/rest/api/2/issue/SD-12', issue]]);
  const c = await fetchConversation('SD-12', jira);
  assert.deepEqual(c.turns.map((t) => t.from), ['customer', 'customer', 'support_agent']);
  assert.equal(c.turns[0].text, issue.fields.description);
  assert.equal(c.turns[2].text, 'Annual plans are refundable within 14 days.');
  assert.equal(c.turns[2].agentId, 'agent-7');
  assert.equal(c.resolvedAt, '2026-12-09T10:00:00.000+0000');
  assert.equal(c.sample, null);
});

// Found in the audit: anyone who can edit an issue can set its properties, so a property could make a real
// ticket a "sample" (hide a reply, expose a colleague's card). Only the app's own record counts now.
test('fetchConversation: an issue property cannot turn a real ticket into a sample', async () => {
  const forged = { ...structuredClone(issue), properties: { 'replyproof.sample': { agent: 'Nobody', roles: { 3: 'customer' }, label: 'correct' } } };
  const c = await fetchConversation('SD-12', router([['/rest/api/2/issue/SD-12', forged]]));
  assert.equal(c.sample, null);
  assert.equal(c.turns[2].from, 'support_agent');
  assert.equal(c.turns[2].agentId, 'agent-7');
});

test('fetchConversation: a ticket the app created uses its recorded roles, even for comments stored as internal', async () => {
  const s = structuredClone(issue);
  s.fields.comment.comments = [
    { id: '11', author: { accountId: 'app-1', accountType: 'app' }, body: 'Hi, any update?', jsdPublic: false },
    { id: '12', author: { accountId: 'app-1', accountType: 'app' }, body: 'It has been fixed now.', jsdPublic: false },
    { id: '13', author: { accountId: 'admin-1', accountType: 'atlassian' }, body: 'real internal note', jsdPublic: false },
  ];
  const sample = { authors: { 11: { from: 'customer' }, 12: { from: 'support_agent', agent: 'Tom (sample agent)' } }, label: 'false_fix' };
  const c = await fetchConversation('SD-12', router([['/rest/api/2/issue/SD-12', s]]), { sample });
  assert.deepEqual(c.turns.map((t) => t.text), [issue.fields.description, 'Hi, any update?', 'It has been fixed now.']);
  assert.deepEqual(c.turns.map((t) => t.from), ['customer', 'customer', 'support_agent']);
  assert.equal(c.turns[2].agentId, 'sample:Tom (sample agent)');
  assert.equal(c.sample.label, 'false_fix');
});

// Found in the audit: automation replies and colleagues added to a ticket were graded as agents.
test('fetchConversation: automation is nobody\'s reply; a licensed colleague who is not an agent is a customer', async () => {
  const s = structuredClone(issue);
  s.fields.project = { id: '10001', key: 'SD' };
  // Dana is a service agent elsewhere, but was added to this request as a participant: a customer here.
  s.schema = { customfield_10027: { custom: 'com.atlassian.servicedesk:sd-request-participants' } };
  s.fields.customfield_10027 = [{ accountId: 'dana' }];
  s.fields.comment.comments = [
    { id: '1', author: { accountId: 'bot', accountType: 'app' }, body: 'We received your request.', jsdPublic: true },
    { id: '2', author: { accountId: 'colleague', accountType: 'atlassian' }, body: 'I need this too.', jsdPublic: true },
    { id: '3', author: { accountId: 'agent-7', accountType: 'atlassian' }, body: 'Within 14 days.', jsdPublic: true },
    { id: '4', author: { accountId: 'dana', accountType: 'atlassian' }, body: 'Great, thanks.', jsdPublic: true },
  ];
  const asked = [];
  const among = async (ids, projectKey) => { asked.push([ids, projectKey]); return new Set(['agent-7']); };
  const c = await fetchConversation('SD-12', router([['/rest/api/2/issue/SD-12', s]]), { agentsAmong: among });
  assert.deepEqual(c.turns.slice(1).map((t) => [t.from, t.agentId]), [['customer', null], ['support_agent', 'agent-7'], ['customer', null]]);
  assert.deepEqual(asked, [[['colleague', 'agent-7'], 'SD']]);
  // Jira cannot tell: fall back to the account type (bots are still left out).
  const d = await fetchConversation('SD-12', router([['/rest/api/2/issue/SD-12', s]]), { agentsAmong: async () => null });
  assert.deepEqual(d.turns.slice(1).map((t) => t.from), ['support_agent', 'support_agent', 'customer']);
});

test('fetchConversation: a deleted ticket is its own error', async () => {
  await assert.rejects(fetchConversation('SD-404', router([])), TicketGoneError);
});

test('agentsAmong: asks Jira who holds the service-agent permission; null when it cannot tell', async () => {
  const paths = [];
  const get = async (path) => { paths.push(path); return res(path.includes('accountId=agent-7') ? [{ accountId: 'agent-7' }] : []); };
  assert.deepEqual(await agentsAmong(['agent-7', 'colleague'], 'SD', get), new Set(['agent-7']));
  assert.equal(paths[0], '/rest/api/3/user/permission/search?permissions=SERVICEDESK_AGENT&projectKey=SD&accountId=agent-7');
  assert.equal(await agentsAmong(['agent-7'], 'SD', async () => res({}, 403)), null);
});

test('fetchLinkedBugs: returns non-service-desk linked issues with status and fix version', async () => {
  const withLinks = structuredClone(issue);
  withLinks.fields.issuelinks = [
    { outwardIssue: { key: 'BUG-103' } },
    { inwardIssue: { key: 'SD-99' } },
    { inwardIssue: { key: 'TALLY-5' } },
  ];
  const jira = router([
    ['/rest/api/2/issue/SD-12', withLinks],
    ['/rest/api/2/issue/BUG-103', { key: 'BUG-103', fields: { summary: 'SAML login loop', status: { name: 'To Do', statusCategory: { key: 'new' } }, fixVersions: [], project: { projectTypeKey: 'software' } } }],
    ['/rest/api/2/issue/SD-99', { key: 'SD-99', fields: { summary: 'Other ticket', status: { name: 'Done', statusCategory: { key: 'done' } }, fixVersions: [], project: { projectTypeKey: 'service_desk' } } }],
    ['/rest/api/2/issue/TALLY-5', { key: 'TALLY-5', fields: { summary: 'Customer ticket', status: { name: 'Open', statusCategory: { key: 'new' } }, fixVersions: [], project: { projectTypeKey: 'customer_service' } } }],
  ]);
  const bugs = await fetchLinkedBugs('SD-12', jira);
  assert.deepEqual(bugs, [{ key: 'BUG-103', summary: 'SAML login loop', status: 'To Do', statusCategory: 'new', fixVersion: null }]);
});

test('extractTerms / buildCql: stopwords dropped, max 8 terms, quotes escaped', () => {
  assert.deepEqual(extractTerms('Refund for annual plan bought 20 days ago'), ['refund', 'annual', 'plan', 'bought', '20', 'days']);
  assert.equal(
    buildCql(['SUP', 'KB'], 'Refund for annual plan bought 20 days ago'),
    'type=page AND space in ("SUP","KB") AND text ~ "refund annual plan bought 20 days"',
  );
  assert.equal(extractTerms('one two three four five six seven eight nine ten eleven').length, 8);
  assert.ok(!buildCql(['S'], 'say "hello" now').includes('""'));
});

test('htmlToText: strips tags and entities', () => {
  assert.equal(htmlToText('<p>Refunds <strong>30</strong> days &amp; more</p>'), 'Refunds 30 days & more');
});

test('searchKb: limit 15, maps pages with update date and url, caps text', async () => {
  const results = Array.from({ length: 15 }, (_, i) => ({
    id: String(100 + i), title: `Page ${i}`,
    body: { storage: { value: `<p>${'word '.repeat(i === 0 ? 3000 : 3)}</p>` } },
    version: { when: '2026-11-03T08:00:00.000Z' },
    _links: { webui: `/spaces/KB/pages/${100 + i}` },
  }));
  const conf = router([['/wiki/rest/api/content/search', { results, _links: { base: 'https://site.atlassian.net/wiki' } }]]);
  const pages = await searchKb({ spaces: ['KB'], text: 'refund annual plan' }, conf);
  assert.ok(conf.calls[0].includes('limit=15'));
  assert.ok(conf.calls[0].includes('expand=body.storage,version'));
  assert.equal(pages.length, 15);
  assert.deepEqual({ ...pages[1], text: undefined }, { id: '101', title: 'Page 1', updated: '2026-11-03', text: undefined, url: 'https://site.atlassian.net/wiki/spaces/KB/pages/101' });
  assert.equal(pages[0].text.length, 6000);
});

test('buildCqlAny: any-term fallback query', () => {
  assert.equal(
    buildCqlAny(['KB'], 'Refund for annual plan'),
    'type=page AND space in ("KB") AND (text ~ "refund" OR text ~ "annual" OR text ~ "plan")',
  );
});

test('searchKb: falls back to any-term search when the all-terms search finds fewer than 3 pages', async () => {
  const page = (id) => ({ id, title: `P${id}`, body: { storage: { value: '<p>x</p>' } }, version: { when: '2026-11-03T00:00:00Z' }, _links: { webui: `/p/${id}` } });
  const calls = [];
  const conf = async (path) => {
    calls.push(decodeURIComponent(path));
    const any = decodeURIComponent(path).includes(' OR ');
    return res({ results: any ? [page('1'), page('2'), page('3')] : [page('1')], _links: { base: 'https://s/wiki' } });
  };
  const pages = await searchKb({ spaces: ['KB'], text: 'refund annual plan' }, conf);
  assert.equal(calls.filter((c) => c.includes('cql=')).length, 2);
  assert.deepEqual(pages.map((p) => p.id), ['1', '2', '3']);
});

// Found live: Confluence's search did not know new articles for over five minutes, so wrong replies passed.
test('searchKb: an article changed today is read directly, before the search index knows it, and its new text wins', async () => {
  const NOW = new Date('2026-12-16T16:00:00Z');
  const found = (id, text) => ({ id, title: `P${id}`, body: { storage: { value: `<p>${text}</p>` } }, version: { when: '2026-11-03T00:00:00Z' }, _links: { webui: `/p/${id}` } });
  const changed = (id, title, text, at) => ({ id, title, version: { createdAt: at }, body: { storage: { value: `<p>${text}</p>` } }, _links: { webui: `/spaces/KB/pages/${id}` } });
  const conf = router([
    ['/wiki/rest/api/content/search', { results: [found('1', 'old refund text'), found('2', 'x'), found('3', 'y')], _links: { base: 'https://s/wiki' } }],
    ['/wiki/api/v2/spaces', { results: [{ id: '77' }] }],
    ['/wiki/api/v2/pages', { _links: { base: 'https://s/wiki' }, results: [
      changed('9', 'Refund policy', 'Annual plans: refund within 30 days.', '2026-12-16T15:59:00Z'),
      changed('1', 'P1', 'new refund text for the annual plan', '2026-12-16T15:00:00Z'),
      changed('8', 'Office plants', 'Water them weekly.', '2026-12-16T14:00:00Z'),
      changed('7', 'Old refund notes', 'annual plan refund', '2026-12-01T14:00:00Z'),
    ] }],
  ]);
  const pages = await searchKb({ spaces: ['KB'], text: 'refund annual plan' }, conf, NOW);
  assert.deepEqual(pages.map((p) => p.id), ['9', '1', '2', '3']); // not 8 (another topic), not 7 (long known to the search)
  assert.deepEqual(pages[0], { id: '9', title: 'Refund policy', updated: '2026-12-16', text: 'Annual plans: refund within 30 days.', url: 'https://s/wiki/spaces/KB/pages/9' });
  assert.equal(pages[1].text, 'new refund text for the annual plan');
  const list = conf.calls.find((c) => c.startsWith('/wiki/api/v2/pages'));
  assert.match(list, /space-id=77&sort=-modified-date/);
});

const wiki = ({ search, recent, next }) => async (path) => {
  const url = decodeURIComponent(path);
  const page = (p) => ({ id: p.id, title: p.title ?? `P${p.id}`, body: { storage: { value: `<p>${p.text}</p>` } }, version: { when: '2026-11-03T00:00:00Z', createdAt: p.at ?? '2026-12-16T15:00:00Z' }, _links: { webui: `/p/${p.id}` } });
  if (url.includes('/content/search')) return res({ results: search(url).map(page), _links: { base: 'https://s/wiki' } });
  if (url.startsWith('/wiki/api/v2/spaces')) return res({ results: [{ id: '77' }] });
  return url.includes('cursor=2') ? res({ results: next.map(page), _links: {} }) : res({ results: recent.map(page), _links: next ? { next: '/wiki/api/v2/pages?cursor=2' } : {} });
};
const TODAY = new Date('2026-12-16T16:00:00Z');
const many = (n, prefix, text) => Array.from({ length: n }, (_, i) => ({ id: `${prefix}${i}`, text }));

// Found in the review: on a day with many edits there was no place left for the article about the agent's claim.
test('searchKb: many pages edited today never push out the article about what the agent claimed', async () => {
  const conf = wiki({
    recent: many(8, 'r', 'billing invoice payment'),
    search: (url) => (url.includes('warranty') ? [{ id: 'WARRANTY', text: 'warranty one year' }] : many(12, 'a', 'billing invoice')),
  });
  const ids = (await searchKb({ spaces: ['KB'], text: 'billing invoice payment', focus: 'The warranty lasts two years' }, conf, TODAY)).map((p) => p.id);
  assert.ok(ids.includes('WARRANTY'), ids.join());
  assert.equal(ids.length, 15); // never above the limit
});

test('searchKb: a small knowledge base is still read whole when only today\'s edits match; the direct copy wins', async () => {
  const conf = wiki({
    recent: [...many(3, 'r', 'login account help'), { id: 'REFUND', text: 'Refund within 30 days' }],
    search: (url) => (url.includes('text ~') ? [] : [{ id: 'REFUND', text: 'Refund within 14 days' }, { id: 'OTHER', text: 'x' }]),
  });
  const pages = await searchKb({ spaces: ['KB'], text: 'login account Geld zurück' }, conf, TODAY);
  assert.deepEqual(new Set(pages.map((p) => p.id)), new Set(['r0', 'r1', 'r2', 'REFUND', 'OTHER']));
  assert.equal(pages.find((p) => p.id === 'REFUND').text, 'Refund within 30 days');
});

test('searchKb: on a busy wiki it keeps reading today\'s edits until they are older than a day', async () => {
  const conf = wiki({
    recent: many(50, 'r', 'office plants'), next: [{ id: 'REFUND', text: 'annual plan refund 30 days' }, { id: 'OLD', text: 'annual plan refund', at: '2026-12-01T00:00:00Z' }],
    search: () => many(3, 'a', 'x'),
  });
  assert.equal((await searchKb({ spaces: ['KB'], text: 'refund annual plan' }, conf, TODAY))[0].id, 'REFUND');
});

test('searchKb: when the search finds next to nothing, every article changed today is read', async () => {
  const conf = router([
    ['/wiki/rest/api/content/search', { results: [], _links: { base: 'https://s/wiki' } }],
    ['/wiki/api/v2/spaces', { results: [{ id: '77' }] }],
    ['/wiki/api/v2/pages', { results: [{ id: '9', title: 'Refund policy', version: { createdAt: '2026-12-16T15:59:00Z' }, body: { storage: { value: '<p>Refund within 30 days.</p>' } }, _links: { webui: '/x' } }] }],
  ]);
  const pages = await searchKb({ spaces: ['KB'], text: 'Kann ich mein Geld zurück haben?' }, conf, new Date('2026-12-16T16:00:00Z'));
  assert.deepEqual(pages.map((p) => p.id), ['9']);
});

test('searchKb: no spaces configured -> no request, empty list', async () => {
  const conf = router([]);
  assert.deepEqual(await searchKb({ spaces: [], text: 'x' }, conf), []);
  assert.equal(conf.calls.length, 0);
});

// Some workflows move tickets to a Done-category status without setting a resolution.
test('resolvedAtOf: resolution date first, else when the ticket entered a Done status, else null', () => {
  const done = { statusCategory: { key: 'done' } };
  assert.equal(resolvedAtOf({ resolutiondate: 'R', status: done, statuscategorychangedate: 'S' }), 'R');
  assert.equal(resolvedAtOf({ resolutiondate: null, status: done, statuscategorychangedate: 'S' }), 'S');
  assert.equal(resolvedAtOf({ resolutiondate: null, status: { statusCategory: { key: 'indeterminate' } }, statuscategorychangedate: 'S' }), null);
  assert.equal(resolvedAtOf({}), null);
  assert.equal(resolvedAtOf(undefined), null);
});

test('fetchConversation reads status and its change time so Done-without-resolution counts', async () => {
  const jira = router([['/rest/api/2/issue/SD-12', { ...issue, fields: { ...issue.fields, resolutiondate: null, status: { statusCategory: { key: 'done' } }, statuscategorychangedate: '2026-12-09T11:00:00.000+0000' } }]]);
  const c = await fetchConversation('SD-12', jira);
  assert.ok(jira.calls[0].includes('fields=*all')); // includes the status and its change time
  assert.equal(c.resolvedAt, '2026-12-09T11:00:00.000+0000');
});

// Long tickets: the issue response carries only the first page of comments; the final reply may be on a later page.
test('fetchConversation: reads every comment page when the ticket has more comments than the first page', async () => {
  const c = (id, author, body) => ({ id, author: { accountId: author, accountType: author === 'cust-1' ? 'customer' : 'atlassian' }, body, jsdPublic: true, created: '2026-12-09T09:00:00.000+0000' });
  const first = { ...issue, fields: { ...issue.fields, comment: { comments: [c('1', 'cust-1', 'Hello?')], startAt: 0, maxResults: 1, total: 3 } } };
  const jira = router([
    ['/rest/api/2/issue/SD-12/comment?startAt=1', { comments: [c('2', 'agent-7', 'Looking into it.'), c('3', 'agent-7', 'Annual plans: 14 days only.')], startAt: 1, maxResults: 100, total: 3 }],
    ['/rest/api/2/issue/SD-12', first],
  ]);
  const conv = await fetchConversation('SD-12', jira);
  assert.deepEqual(conv.turns.map((t) => t.text), [issue.fields.description, 'Hello?', 'Looking into it.', 'Annual plans: 14 days only.']);
  assert.ok(jira.calls.some((x) => x.startsWith('/rest/api/2/issue/SD-12/comment?startAt=1')));
});
