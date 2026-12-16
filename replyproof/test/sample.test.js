import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SAMPLE_KB, SAMPLE_BUGS, SAMPLE_TICKETS, SAMPLE_OPEN_TICKETS, SAMPLE_PREFIX, SAMPLE_AGENTS } from '../src/sample/sample-data.js';
import {
  createSampleDesk, removeSampleDesk, sampleAccuracy, isSampleSummary, createBlockedReason, removeBlockedReason,
  settingsForSample, settingsAfterSample, createTryTicket, TRY_AGENT,
} from '../src/sample/sample-mode.js';

test('sample data: 60 resolved tickets, mostly right like on a real desk, 3 open ones, 6 KB pages, 5 bugs, all prefixed', () => {
  assert.equal(SAMPLE_PREFIX, '[Sample]');
  assert.equal(SAMPLE_TICKETS.length, 60);
  assert.equal(SAMPLE_TICKETS.filter((t) => t.label !== 'correct').length, 21);
  assert.equal(SAMPLE_OPEN_TICKETS.length, 3);
  assert.ok(SAMPLE_TICKETS.filter((t) => t.turns.length > 2).length >= 10);
  assert.equal(SAMPLE_KB.length, 6);
  assert.equal(SAMPLE_BUGS.length, 5);
  for (const x of [...SAMPLE_KB, ...SAMPLE_BUGS, ...SAMPLE_TICKETS, ...SAMPLE_OPEN_TICKETS]) assert.ok(x.title.startsWith('[Sample] '), x.title);
  for (const t of SAMPLE_TICKETS) {
    assert.ok(t.turns.length >= 2 && t.turns[0].from === 'customer' && t.turns.some((u) => u.from === 'support_agent'));
    for (const u of t.turns) assert.equal(u.from === 'support_agent', SAMPLE_AGENTS.includes(u.agent), t.id);
  }
});

test('sample data: every false-fix ticket links the bug it cites; article cites map to sample pages', () => {
  const bugKeys = SAMPLE_BUGS.map((b) => b.ref);
  for (const t of SAMPLE_TICKETS.filter((x) => x.label === 'false_fix')) {
    assert.ok(t.bugRefs.includes(t.cite), `${t.id} links ${t.bugRefs} but cites ${t.cite}`);
  }
  for (const t of SAMPLE_TICKETS.filter((x) => x.label === 'wrong_policy' && x.cite)) {
    assert.ok(SAMPLE_KB.some((p) => p.ref === t.cite), `${t.id} cites unknown ${t.cite}`);
  }
  for (const t of SAMPLE_TICKETS) for (const r of t.bugRefs) assert.ok(bugKeys.includes(r));
});

function fakeApis() {
  const log = [];
  let n = 0;
  return {
    log,
    createPage: async ({ title }) => { log.push(['page', title]); return { id: String(900 + n++) }; },
    updatePage: async ({ id, html }) => { log.push(['update-page', id, html]); },
    createIssue: async ({ projectKey, summary }) => { log.push(['issue', projectKey, summary]); n += 1; return { id: String(10000 + n), key: `${projectKey}-${n}` }; },
    addComment: async (key) => { log.push(['comment', key]); return { id: String(5000 + n++) }; },
    addSampleItem: async (item) => { log.push(['record', item.kind, item.key ?? item.id, item.details]); },
    linkIssues: async (a, b) => { log.push(['link', a, b]); },
    moveToStatus: async (key, category) => { log.push(['status', key, category]); },
    deleteIssue: async (key) => { log.push(['delete-issue', key]); },
    deletePage: async (id) => { log.push(['delete-page', id]); },
  };
}

test('createSampleDesk: creates pages, bugs, tickets, comments, links, records them, resolves tickets', async () => {
  const apis = fakeApis();
  const res = await createSampleDesk({ jsmProjectKey: 'SD', bugProjectKey: 'ENG', spaceKey: 'KB' }, apis, apis);
  assert.deepEqual({ ...res, openTickets: res.openTickets.length }, { pages: 6, bugs: 5, tickets: 60, openTickets: 3 });
  assert.match(res.openTickets[0].key, /^SD-\d+$/);
  assert.ok(res.openTickets[0].title.startsWith('Our whole team is stuck'));
  const count = (kind) => apis.log.filter((l) => l[0] === kind).length;
  assert.equal(count('page'), 6);
  assert.equal(count('issue'), 68);
  assert.deepEqual(['page', 'bug', 'ticket'].map((kind) => apis.log.filter((l) => l[0] === 'record' && l[1] === kind).length), [6, 5, 126]);
  // The policy that changed is created with its old text and then updated: a real second version.
  assert.deepEqual(apis.log.filter((l) => l[0] === 'update-page').map((l) => l[2].includes('within 30 days of purchase')), [true]);
  const turnsAfterFirst = [...SAMPLE_TICKETS, ...SAMPLE_OPEN_TICKETS].reduce((s, t) => s + t.turns.length - 1, 0);
  assert.equal(count('comment'), turnsAfterFirst);
  // Who wrote what, and the label, are recorded before the ticket is resolved, so the trigger always finds them.
  const firstKey = apis.log.find((l) => l[0] === 'record' && l[1] === 'ticket')[2];
  const first = apis.log.filter((l) => l[2] === firstKey || l[1] === firstKey);
  const details = first.filter((l) => l[0] === 'record').at(-1)[3];
  const authors = Object.values(details.authors);
  assert.ok(details.label && authors.length > 0 && authors.every((a) => a.from === 'customer' || (a.from === 'support_agent' && a.agent)));
  assert.equal(first.at(-1)[0], 'status');
  assert.equal(apis.log.filter((l) => l[0] === 'status' && l[1].startsWith('SD-')).length, 60);
});

const ITEMS = [
  { kind: 'page', id: '901', key: null }, { kind: 'bug', id: '10001', key: 'ENG-1' },
  { kind: 'ticket', id: '10002', key: 'SD-1' }, { kind: 'ticket', id: '10003', key: 'SD-2' }, { kind: 'task', id: '10004', key: 'SD-3' },
];
function fakeRemoval(titles) {
  const log = [];
  let items = [...ITEMS];
  return {
    log,
    left: () => items.map((i) => i.id),
    titleOf: async ({ id }) => (id in titles ? titles[id] : '[Sample] x'),
    deleteIssue: async (id) => { log.push(['delete-issue', id]); },
    deletePage: async (id) => { log.push(['delete-page', id]); },
    listSampleItems: async () => items,
    forgetSampleItem: async (item) => { items = items.filter((i) => i.id !== item.id); },
  };
}

// Found in the audit: removal used to delete everything whose title starts with [Sample], real tickets included.
test('removeSampleDesk: deletes only recorded items; a renamed one is kept, a missing one is skipped', async () => {
  const f = fakeRemoval({ 10002: 'Real customer ticket now', 10003: null, 10004: 'Review KB article: [Sample] Refund policy' });
  const res = await removeSampleDesk(f, f, { purge: async () => { f.log.push(['purge']); } });
  assert.deepEqual(f.log, [['delete-page', '901'], ['delete-issue', '10001'], ['delete-issue', '10004'], ['purge']]);
  assert.deepEqual(res, { issues: 2, pages: 1, kept: ['SD-1'] });
  assert.deepEqual(f.left(), []);
});

test('removeSampleDesk: a removal that fails halfway continues where it stopped', async () => {
  const f = fakeRemoval({});
  const { deleteIssue } = f;
  f.deleteIssue = async (id) => { if (id === '10002') throw new Error('HTTP 500'); return deleteIssue(id); };
  await assert.rejects(removeSampleDesk(f, f, { purge: async () => { f.log.push(['purge']); } }), /HTTP 500/);
  assert.deepEqual(f.left(), ['10002', '10003', '10004']);
  f.deleteIssue = deleteIssue;
  assert.deepEqual(await removeSampleDesk(f, f), { issues: 3, pages: 0, kept: [] });
});

test('isSampleSummary: sample items and their "Review KB article" tasks, nothing else', () => {
  assert.equal(isSampleSummary('[Sample] Refund for annual plan'), true);
  assert.equal(isSampleSummary('Review KB article: [Sample] Refund policy'), true);
  assert.equal(isSampleSummary('Review KB article: Refund policy'), false);
  assert.equal(isSampleSummary('Customer wants a [Sample] pack'), false);
  assert.equal(isSampleSummary(undefined), false);
});

test('sample guards: one run at a time, create again only after removal, stuck runs can be cleaned up', () => {
  const now = Date.parse('2026-12-09T15:00:00Z');
  const ago = (min) => new Date(now - min * 60000).toISOString();
  const target = { jsmProjectKey: 'SD', bugProjectKey: 'ENG', spaceKey: 'KB' };
  assert.equal(createBlockedReason(null, now), null);
  assert.equal(createBlockedReason({ state: 'none' }, now), null);
  assert.equal(createBlockedReason({ state: 'removed', at: ago(1) }, now), null);
  assert.match(createBlockedReason({ state: 'creating', target, at: ago(2) }, now), /already being created/);
  assert.match(createBlockedReason({ state: 'removing', target, at: ago(2) }, now), /being removed/);
  for (const state of ['created', 'failed', 'remove_failed']) {
    assert.match(createBlockedReason({ state, target, at: ago(60) }, now), /Remove sample data first/, state);
  }
  assert.match(createBlockedReason({ state: 'creating', target, at: ago(45) }, now), /Remove sample data first/);

  assert.equal(removeBlockedReason(null, now), 'No sample desk to remove.');
  assert.equal(removeBlockedReason({ state: 'removed', at: ago(1) }, now), 'No sample desk to remove.');
  assert.match(removeBlockedReason({ state: 'creating', target, at: ago(2) }, now), /still being created/);
  assert.match(removeBlockedReason({ state: 'removing', target, at: ago(2) }, now), /already being removed/);
  for (const state of ['created', 'failed', 'remove_failed']) assert.equal(removeBlockedReason({ state, target, at: ago(5) }, now), null, state);
  assert.equal(removeBlockedReason({ state: 'creating', target, at: ago(45) }, now), null);
});

test('sampleAccuracy: agreement over decisions only; errors and manual reviews reported separately', () => {
  const grades = [
    { outcome: 'flag', sampleLabel: 'wrong_policy' },
    { outcome: 'pass', sampleLabel: 'correct' },
    { outcome: 'pass', sampleLabel: 'false_fix' },
    { outcome: 'review', sampleLabel: 'correct' },
    { outcome: 'error', sampleLabel: 'correct' },
    { outcome: 'manual_review', sampleLabel: 'false_fix' },
    { outcome: 'flag', sampleLabel: null },
  ];
  const acc = sampleAccuracy(grades);
  assert.deepEqual({ ...acc, disagreements: undefined }, { recorded: 6, total: 4, agreeWithLabel: 2, rate: 0.5, reviewBand: 1, errors: 1, manual: 1, disagreements: undefined });
  assert.equal(sampleAccuracy([]).rate, null);
});

test('sampleAccuracy: lists the disagreements (ticket, expected, got) so anyone can inspect the misses', () => {
  const acc = sampleAccuracy([
    { ticketKey: 'SD-1', outcome: 'flag', sampleLabel: 'wrong_policy' },
    { ticketKey: 'SD-2', outcome: 'flag', sampleLabel: 'correct' },
    { ticketKey: 'SD-3', outcome: 'pass', sampleLabel: 'false_fix' },
    { ticketKey: 'SD-4', outcome: 'review', sampleLabel: 'correct' },
  ]);
  assert.deepEqual(acc.disagreements, [
    { ticketKey: 'SD-2', expected: 'pass', got: 'flag' },
    { ticketKey: 'SD-3', expected: 'flag', got: 'pass' },
    { ticketKey: 'SD-4', expected: 'pass', got: 'review' },
  ]);
});

// The demo has to be true: each diagnosis happens for a real reason in the sample data.
test('sample story: a changed policy, an article three agents dispute, and one person to coach', () => {
  const wrong = (ref) => SAMPLE_TICKETS.filter((t) => t.label === 'wrong_policy' && t.cite === ref);
  const replies = (ref) => wrong(ref).map((t) => t.turns.filter((u) => u.from === 'support_agent')[0]);
  const agents = (ref) => new Set(replies(ref).map((u) => u.agent)).size;
  const refund = SAMPLE_KB.find((p) => p.ref === 'KB-1');
  assert.match(refund.previousText, /within 14 days of purchase/);
  assert.match(refund.text, /within 30 days of purchase/);
  assert.equal(agents('KB-1'), 4);
  assert.ok(replies('KB-1').every((u) => /14 days|two weeks/.test(u.text)), 'everyone quotes the old version');
  assert.equal(agents('KB-3'), 3);
  assert.ok(replies('KB-3').every((u) => /30 days|a month/.test(u.text)), 'everyone gives the same other answer');
  assert.equal(agents('KB-2'), 1);
  assert.equal(wrong('KB-2').length, 3);
  for (const ref of ['KB-4', 'KB-5', 'KB-6']) assert.ok(agents(ref) < 3, ref);
});

// Found live: the first sample tickets were graded before Confluence had indexed the new articles, so the
// KB search missed the Refund policy and a wrong reply passed. Tickets now wait until search finds every page.
test('createSampleDesk: waits until Confluence search finds every new article before creating tickets', async () => {
  const apis = fakeApis();
  apis.waitUntilSearchable = async (ids) => { apis.log.push(['searchable', ids.length]); return true; };
  await createSampleDesk({ jsmProjectKey: 'SD', bugProjectKey: 'ENG', spaceKey: 'KB' }, apis, apis);
  const at = (pred) => apis.log.findIndex(pred);
  const searchable = at((l) => l[0] === 'searchable');
  assert.deepEqual(apis.log[searchable], ['searchable', 6]);
  assert.ok(searchable > at((l) => l[0] === 'page' && l[1] === SAMPLE_KB[5].title));
  assert.ok(searchable < at((l) => l[0] === 'issue' && l[1] === 'SD'));
});

test('sample settings: creating adds the project and space; removing takes back only what creating added', () => {
  const before = { projects: ['HELP'], spaces: ['KB'] };
  const target = { jsmProjectKey: 'SD', bugProjectKey: 'ENG', spaceKey: 'KB' };
  const { settings, added } = settingsForSample(before, target);
  assert.deepEqual(settings, { projects: ['HELP', 'SD'], spaces: ['KB'] });
  assert.deepEqual(added, { project: true, space: false });
  assert.deepEqual(settingsAfterSample(settings, { ...target, added }), { projects: ['HELP'], spaces: ['KB'] });
  // A desk created before this was tracked removes nothing from settings.
  assert.deepEqual(settingsAfterSample(settings, target), { projects: ['HELP', 'SD'], spaces: ['KB'] });
});

// Judges test the app themselves: "not a single hardcoded demo path". Their own reply goes through the same
// real path (a ticket is filed and resolved; the trigger grades it), and it never counts towards sample accuracy.
test('createTryTicket: files the question and the reply as a real ticket, links the bug, resolves it', async () => {
  const apis = fakeApis();
  const target = { jsmProjectKey: 'SD', bugProjectKey: 'ENG', spaceKey: 'KB' };
  const { key } = await createTryTicket(target, { question: 'Annual plan, 20 days ago: refund?', reply: 'Only within 14 days, sorry.', bugKey: 'ENG-3' }, apis, apis);
  assert.equal(key, 'SD-1');
  const kinds = apis.log.map((l) => l[0]);
  assert.deepEqual(kinds, ['issue', 'record', 'comment', 'link', 'record', 'status']);
  assert.ok(apis.log[0][2].startsWith('[Sample] Try it: Annual plan'));
  const prop = apis.log.filter((l) => l[0] === 'record').at(-1)[3];
  assert.equal(prop.label, null);
  assert.deepEqual(Object.values(prop.authors), [{ from: 'support_agent', agent: TRY_AGENT }]);
  assert.deepEqual(apis.log.at(-1), ['status', 'SD-1', 'done']);
});

test('createTryTicket: no bug link without a bug; rejects empty or oversized text', async () => {
  const target = { jsmProjectKey: 'SD', bugProjectKey: 'ENG', spaceKey: 'KB' };
  const apis = fakeApis();
  await createTryTicket(target, { question: 'Q?', reply: 'A.' }, apis, apis);
  assert.ok(!apis.log.some((l) => l[0] === 'link'));
  await assert.rejects(createTryTicket(target, { question: ' ', reply: 'A.' }, fakeApis()), /question and a reply/);
  await assert.rejects(createTryTicket(target, { question: 'Q?', reply: 'x'.repeat(4001) }, fakeApis()), /4000/);
});
