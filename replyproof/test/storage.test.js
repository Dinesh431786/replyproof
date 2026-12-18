import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createDb, MIGRATIONS } from '../src/storage/db.js';
import { ensureSchema, migrate } from '../src/storage/migrate.js';
import { createSettingsStore, DEFAULT_SETTINGS, validateSettings } from '../src/storage/settings.js';

function fakeSql(rowsByPrefix = {}) {
  const statements = [];
  return {
    statements,
    async run(query, params = []) {
      statements.push({ query: query.replace(/\s+/g, ' ').trim(), params });
      for (const [prefix, rows] of Object.entries(rowsByPrefix)) if (query.replace(/\s+/g, ' ').trim().startsWith(prefix)) return rows;
      return [];
    },
  };
}

const grade = {
  ticketKey: 'SD-12', projectKey: 'SD', agentId: 'agent-7', sampleAgent: null, resolvedAt: '2026-12-09T10:00:00.000+0000',
  pContradicts: 0.99, pFalseFix: 0.01, citeKind: 'article', citeId: 'KB-1', cause: 'outdated',
  outcome: 'flag', gradedAt: '2026-12-09T10:01:00.000Z', model: 'subq-snap-1.3', inputTokens: 900,
  card: { headline: 'Contradicts "Refund policy"' }, sampleLabel: 'wrong_policy',
};

test('migrations create the tables with the grade primary key', () => {
  const all = MIGRATIONS.join('\n');
  assert.match(all, /CREATE TABLE IF NOT EXISTS grades/);
  assert.match(all, /PRIMARY KEY \(ticket_key, resolved_at\)/);
  assert.match(all, /sample_label VARCHAR\(32\)/);
  assert.match(all, /CREATE TABLE IF NOT EXISTS reviews/);
  assert.match(all, /CREATE TABLE IF NOT EXISTS article_reviews/);
  assert.match(all, /CREATE TABLE IF NOT EXISTS sample_items/);
  for (const index of ['project_key, graded_at', 'outcome, graded_at', 'graded_at', 'agent_id']) assert.ok(all.includes(`(${index})`), index);
});

test('saveGrade issues one upsert keyed by ticket and resolution time', async () => {
  const sql = fakeSql();
  await createDb(sql).saveGrade(grade);
  assert.equal(sql.statements.length, 1);
  const { query, params } = sql.statements[0];
  assert.match(query, /^INSERT INTO grades/);
  assert.match(query, /ON DUPLICATE KEY UPDATE/);
  assert.equal(params[0], 'SD-12');
  assert.ok(params.includes('2026-12-09T10:00:00.000+0000'));
  assert.ok(params.includes('outdated'));
  assert.ok(params.includes('wrong_policy'));
});

test('calibration: agreement rate, null without reviews', async () => {
  const db1 = createDb(fakeSql({ 'SELECT verdict, COUNT(*)': [{ verdict: 'agree', n: 9 }, { verdict: 'disagree', n: 1 }] }));
  assert.deepEqual(await db1.calibration('SD'), { agree: 9, disagree: 1, rate: 0.9 });
  const db2 = createDb(fakeSql());
  assert.deepEqual(await db2.calibration('SD'), { agree: 0, disagree: 0, rate: null });
});

test('listGrades inlines a clamped integer LIMIT (Forge SQL rejects LIMIT ?)', async () => {
  const sql = fakeSql();
  const db = createDb(sql);
  await db.listGrades({ projectKey: 'SD', limit: 500 });
  await db.listGrades({ projectKey: 'SD', limit: '7; DROP TABLE grades' });
  await db.listGrades({ projectKey: 'SD', limit: 99999 });
  assert.match(sql.statements[0].query, /LIMIT 500$/);
  assert.match(sql.statements[1].query, /LIMIT 200$/);
  assert.match(sql.statements[2].query, /LIMIT 1000$/);
  assert.ok(sql.statements.every((s) => !s.query.includes('LIMIT ?')));
  assert.deepEqual(sql.statements[0].params, ['SD']);
});

test('listGrades maps rows back to Grade objects', async () => {
  const row = { ticket_key: 'SD-12', project_key: 'SD', agent_id: 'agent-7', sample_agent: null, resolved_at: '2026-12-09T10:00:00.000+0000',
    p_contradicts: 0.99, p_false_fix: 0.01, cite_kind: 'article', cite_id: 'KB-1', cause: 'outdated', outcome: 'flag',
    graded_at: '2026-12-09T10:01:00.000Z', model: 'subq-snap-1.3', input_tokens: 900, card_json: '{"headline":"x"}' };
  const db = createDb(fakeSql({ 'SELECT * FROM grades': [row] }));
  const [g] = await db.listGrades({ projectKey: 'SD' });
  assert.equal(g.ticketKey, 'SD-12');
  assert.equal(g.cause, 'outdated');
  assert.deepEqual(g.card, { headline: 'x' });
});

test('settings: defaults, merge over stored values', async () => {
  const mem = new Map();
  const store = createSettingsStore({ get: async (k) => mem.get(k), set: async (k, v) => mem.set(k, v) });
  assert.deepEqual(await store.get(), DEFAULT_SETTINGS);
  assert.equal(DEFAULT_SETTINGS.flagAt, 0.8);
  assert.equal(DEFAULT_SETTINGS.reviewAt, 0.2);
  assert.equal(DEFAULT_SETTINGS.dailyCap, 500);
  assert.equal(DEFAULT_SETTINGS.externalAi, true);
  await store.save({ spaces: ['KB'], dailyCap: 100 });
  const s = await store.get();
  assert.deepEqual(s.spaces, ['KB']);
  assert.equal(s.dailyCap, 100);
  assert.equal(s.flagAt, 0.8);
});

test('validateSettings: thresholds ordered and cap a non-negative integer', () => {
  assert.deepEqual(validateSettings({ ...DEFAULT_SETTINGS }), []);
  assert.ok(validateSettings({ ...DEFAULT_SETTINGS, reviewAt: 0.9, flagAt: 0.8 }).length > 0);
  assert.ok(validateSettings({ ...DEFAULT_SETTINGS, flagAt: 1.2 }).length > 0);
  assert.ok(validateSettings({ ...DEFAULT_SETTINGS, dailyCap: -1 }).length > 0);
  assert.ok(validateSettings({ ...DEFAULT_SETTINGS, dailyCap: 2.5 }).length > 0);
  assert.ok(validateSettings({ ...DEFAULT_SETTINGS, qaLeads: [{ id: 'x' }] }).length > 0);
  assert.ok(validateSettings({ ...DEFAULT_SETTINGS, projects: [''] }).length > 0);
  assert.ok(validateSettings({ ...DEFAULT_SETTINGS, externalAi: 'yes' }).length > 0);
});

test('deleteSampleData removes sample reviews, sample grades and sample article reviews only', async () => {
  const sql = fakeSql();
  await createDb(sql).deleteSampleData('SD');
  const q = sql.statements.map((s) => s.query);
  assert.equal(q.length, 3);
  // Sample tickets and "Try your own reply" tickets both carry the sample agent; only the former have a label.
  assert.equal(q[0], 'DELETE FROM reviews WHERE project_key = ? AND ticket_key IN (SELECT ticket_key FROM grades WHERE project_key = ? AND (sample_label IS NOT NULL OR sample_agent IS NOT NULL))');
  assert.equal(q[1], 'DELETE FROM grades WHERE project_key = ? AND (sample_label IS NOT NULL OR sample_agent IS NOT NULL)');
  assert.equal(q[2], 'DELETE FROM article_reviews WHERE project_key = ? AND title LIKE ?');
  assert.deepEqual(sql.statements.map((s) => s.params), [['SD', 'SD'], ['SD'], ['SD', '[Sample]%']]);
});

test('grades record attempts and the error kind', async () => {
  const all = MIGRATIONS.join('\n');
  assert.match(all, /attempts INT DEFAULT 0/);
  assert.match(all, /error_kind VARCHAR\(16\)/);
  const sql = fakeSql();
  await createDb(sql).saveGrade({ ...grade, outcome: 'error', attempts: 2, errorKind: 'transient' });
  const { query, params } = sql.statements[0];
  assert.match(query, /attempts/);
  assert.match(query, /error_kind/);
  assert.ok(params.includes(2) && params.includes('transient'));
  const db = createDb(fakeSql({ 'SELECT * FROM grades WHERE ticket_key': [{ ticket_key: 'SD-1', outcome: 'error', attempts: 2, error_kind: 'transient', scores_json: '{}' }] }));
  const g = await db.getGrade('SD-1');
  assert.equal(g.attempts, 2);
  assert.equal(g.errorKind, 'transient');
});

// The Rovo agent must tell "article problem" (many agents) from "coaching topic" (one agent): a count only, no names.
test('outcomeCounts and topArticles aggregate in SQL over a time window (correct at any desk size)', async () => {
  const since = '2026-11-09T00:00:00.000Z';
  const sql = fakeSql({
    'SELECT outcome, COUNT(*)': [{ outcome: 'flag', n: 7 }, { outcome: 'pass', n: '12' }],
    'SELECT cite_id': [{ cite_id: 'reset', n: 4, agents: 1, card_json: JSON.stringify({ sourceTitle: 'Password reset' }) }, { cite_id: 'refunds', n: '3', agents: '3', card_json: null }],
  });
  const db = createDb(sql);
  assert.deepEqual(await db.outcomeCounts('SD', since), { flag: 7, pass: 12 });
  assert.deepEqual(await db.topArticles('SD', since), [
    { pageId: 'reset', title: 'Password reset', contradictions: 4, distinctAgents: 1 },
    { pageId: 'refunds', title: 'refunds', contradictions: 3, distinctAgents: 3 },
  ]);
  const q = sql.statements.map((x) => x.query);
  assert.match(q[0], /WHERE project_key = \? AND graded_at >= \? GROUP BY outcome/);
  assert.match(q[1], /COUNT\(DISTINCT COALESCE\(sample_agent, agent_id\)\) AS agents/);
  assert.match(q[1], /outcome = 'flag' AND cite_kind = 'article' AND graded_at >= \?/);
  assert.deepEqual(sql.statements[1].params, ['SD', since]);
  assert.ok(!JSON.stringify(await db.topArticles('SD', since)).includes('agent_id'));
});

test('listGrades can filter by time; listSampleGrades reads only the sample rows', async () => {
  const sql = fakeSql();
  const db = createDb(sql);
  await db.listGrades({ projectKey: 'SD', outcome: 'flag', since: '2026-11-25T00:00:00.000Z', limit: 1000 });
  assert.match(sql.statements[0].query, /WHERE project_key = \? AND outcome = \? AND graded_at >= \? ORDER BY graded_at DESC LIMIT 1000$/);
  assert.deepEqual(sql.statements[0].params, ['SD', 'flag', '2026-11-25T00:00:00.000Z']);
  await db.listSampleGrades('SD');
  assert.match(sql.statements[1].query, /WHERE project_key = \? AND sample_label IS NOT NULL/);
});

// Production: QA results are personal-adjacent data (agent IDs, their replies); keep them only as long as needed.
test('retention: default 365 days, must be 30-3650; deleteOlderThan removes old grades, reviews and flags', async () => {
  assert.equal(DEFAULT_SETTINGS.retentionDays, 365);
  const ok = { ...DEFAULT_SETTINGS };
  assert.deepEqual(validateSettings(ok), []);
  for (const bad of [0, 29, 3651, 12.5, '90']) assert.ok(validateSettings({ ...ok, retentionDays: bad }).length, String(bad));
  // Forge SQL stops a DELETE after 10 s, so old rows go in batches until none is left.
  let left = 2;
  const ran = [];
  await createDb({ run: async (q, p) => { ran.push(q); assert.equal(p[0], '2025-12-09T00:00:00.000Z'); return q.startsWith('SELECT 1 AS found FROM grades') && left-- > 0 ? [{ found: 1 }] : []; } })
    .deleteOlderThan('2025-12-09T00:00:00.000Z');
  assert.equal(ran.filter((q) => q === 'DELETE FROM grades WHERE graded_at < ? LIMIT 1000').length, 2);
  assert.ok(ran.some((q) => q.includes('FROM reviews WHERE created_at < ?')));
  assert.ok(ran.some((q) => q.includes('FROM article_reviews WHERE updated_at < ?')));
});

test('retentionCutoff: exactly retentionDays back, never capped (a 10-year setting must not delete after 1 year)', async () => {
  const { retentionCutoff } = await import('../src/storage/settings.js');
  const now = Date.parse('2026-12-09T00:00:00.000Z');
  assert.equal(retentionCutoff(365, now), '2025-12-09T00:00:00.000Z');
  assert.equal(retentionCutoff(3650, now), new Date(now - 3650 * 86400000).toISOString());
  assert.equal(retentionCutoff(undefined, now), '2025-12-09T00:00:00.000Z');
});

test('resolutionsFor: one IN query per 100 keys -> Map(ticket key -> graded resolution)', async () => {
  const sql = fakeSql({ 'SELECT ticket_key, resolved_at': [{ ticket_key: 'SD-1', resolved_at: 'R1' }] });
  const keys = Array.from({ length: 150 }, (_, i) => `SD-${i}`);
  const map = await createDb(sql).resolutionsFor(keys);
  assert.ok(map.get('SD-1').has('R1'));
  assert.equal(sql.statements.length, 2);
  assert.match(sql.statements[0].query, /^SELECT ticket_key, resolved_at FROM grades WHERE ticket_key IN \(\?(, \?){99}\)$/);
  assert.equal(sql.statements[1].params.length, 50);
  assert.equal((await createDb(fakeSql()).resolutionsFor([])).size, 0);
});

test('saveReview: only agree or disagree; note capped; one row per ticket and reviewer', async () => {
  const sql = fakeSql();
  const db = createDb(sql);
  await db.saveReview({ ticketKey: 'SD-1', projectKey: 'SD', reviewerId: 'qa-1', verdict: 'agree', note: 'x'.repeat(3000) });
  const { query, params } = sql.statements[0];
  assert.match(query, /^INSERT INTO reviews .* ON DUPLICATE KEY UPDATE verdict = VALUES\(verdict\)/);
  assert.equal(params[3], 'agree');
  assert.equal(params[4].length, 2000);
  await assert.rejects(db.saveReview({ ticketKey: 'SD-1', projectKey: 'SD', reviewerId: 'qa-1', verdict: 'maybe' }), /agree or disagree/);
  assert.equal(sql.statements.length, 1);
});

test('article reviews are per project; a known task is kept unless a new one is opened', async () => {
  const sql = fakeSql({ 'SELECT * FROM article_reviews': [{ page_id: '9', title: 'Refund policy', contradictions_14d: 6, distinct_agents: 4, task_key: 'SD-9', finding: 'changed', updated_at: 'T' }] });
  const db = createDb(sql);
  await db.saveArticleReview({ projectKey: 'SD', pageId: '9', title: 'Refund policy', contradictions: 6, distinctAgents: 4 });
  assert.match(sql.statements[0].query, /task_key = COALESCE\(VALUES\(task_key\), task_key\)/);
  assert.deepEqual(sql.statements[0].params.slice(0, 6), ['SD', '9', 'Refund policy', 6, 4, null]);
  assert.deepEqual(await db.listArticleReviews('SD'), [{ pageId: '9', title: 'Refund policy', contradictions: 6, distinctAgents: 4, taskKey: 'SD-9', finding: 'changed', updatedAt: 'T' }]);
  assert.match(sql.statements[1].query, /WHERE project_key = \?/);
  assert.deepEqual(sql.statements[1].params, ['SD']);
});

test('sample items: only tickets the app created are samples', async () => {
  const sql = fakeSql({ 'SELECT details_json': [{ details_json: '{"agent":"Priya","roles":{"1":"support_agent"},"label":"correct"}' }] });
  const db = createDb(sql);
  await db.addSampleItem({ kind: 'ticket', id: 10042, key: 'SD-1', details: { agent: 'Priya' } });
  assert.deepEqual(sql.statements[0].params.slice(0, 4), ['ticket', '10042', 'SD-1', '{"agent":"Priya"}']);
  assert.equal((await db.getSampleTicket('SD-1')).agent, 'Priya');
  assert.equal(await createDb(fakeSql()).getSampleTicket('SD-2'), null);
  assert.equal(await createDb(fakeSql()).isSamplePage('9'), false);
});

test('draft checks: daily counts only; removed with a project that was added for the sample desk', async () => {
  const sql = fakeSql({ 'SELECT outcome, SUM(n)': [{ outcome: 'flag', n: '3' }, { outcome: 'pass', n: 5 }] });
  const db = createDb(sql);
  await db.countDraftCheck('SD', 'flag');
  assert.match(sql.statements[0].query, /ON DUPLICATE KEY UPDATE n = n \+ 1$/);
  assert.equal(sql.statements[0].params.length, 3);
  assert.deepEqual(await db.draftCheckCounts('SD', '2026-12-01T00:00:00.000Z'), { checked: 8, caught: 3 });
  await db.deleteSampleData('SD', { onlySamples: false });
  assert.equal(sql.statements.at(-1).query, 'DELETE FROM draft_checks WHERE project_key = ?');
});

test('flagReasons: what the wrong replies contradicted', async () => {
  const db = createDb(fakeSql({ 'SELECT cite_kind, cause': [{ cite_kind: 'article', cause: 'outdated', n: '4' }] }));
  assert.deepEqual(await db.flagReasons('SD', 'x'), [{ kind: 'article', cause: 'outdated', n: 4 }]);
});

test('deleteTicket: nothing about a deleted ticket is kept', async () => {
  const sql = fakeSql();
  await createDb(sql).deleteTicket('SD-12');
  assert.deepEqual(sql.statements.map((s) => s.query.split(' WHERE')[0]), ['DELETE FROM grades', 'DELETE FROM reviews', 'DELETE FROM sample_items']);
  assert.ok(sql.statements.every((s) => s.params[0] === 'SD-12'));
});

test('listDeferred: oldest first, bounded by what the budget allows', async () => {
  const sql = fakeSql({ "SELECT ticket_key FROM grades WHERE outcome = 'deferred'": [{ ticket_key: 'SD-1' }] });
  const db = createDb(sql);
  assert.deepEqual(await db.listDeferred(['SD', 'HELP'], 25), ['SD-1']);
  assert.match(sql.statements[0].query, /project_key IN \(\?, \?\)/);
  assert.deepEqual(sql.statements[0].params, ['SD', 'HELP']);
  assert.match(sql.statements[0].query, /ORDER BY graded_at ASC LIMIT 25$/);
  assert.deepEqual(await db.listDeferred(['SD'], 0), []);
  assert.deepEqual(await db.listDeferred(['SD'], 'x; DROP'), []);
  assert.deepEqual(await db.listDeferred([], 25), []);
  assert.equal(sql.statements.length, 1);
});

test('aiUsage: checks and input tokens in a window', async () => {
  const db = createDb(fakeSql({ 'SELECT COUNT(*) AS n, SUM(input_tokens)': [{ n: '60', tokens: '54000' }] }));
  assert.deepEqual(await db.aiUsage('2026-12-01T00:00:00.000Z'), { checks: 60, inputTokens: 54000 });
  assert.deepEqual(await createDb(fakeSql()).aiUsage('x'), { checks: 0, inputTokens: 0 });
});

test('personal data: stored accounts are listed without sample agents; a closed account is erased', async () => {
  const sql = fakeSql({ 'SELECT account_id': [{ account_id: 'agent-7', used_at: 'T' }] });
  const db = createDb(sql);
  assert.deepEqual(await db.storedAccounts(), [{ accountId: 'agent-7', updatedAt: 'T' }]);
  assert.match(sql.statements[0].query, /sample_agent IS NULL/);
  await db.eraseAccount('agent-7');
  assert.deepEqual(sql.statements.slice(1).map((s) => s.query), [
    'UPDATE grades SET agent_id = NULL, card_json = NULL WHERE agent_id = ?',
    'DELETE FROM reviews WHERE reviewer_id = ?',
  ]);
});

test('listErrorGrades: failed checks older than the cutoff, at most 200', async () => {
  const sql = fakeSql({ 'SELECT * FROM grades WHERE outcome': [{ ticket_key: 'SD-1', outcome: 'error', attempts: 1, error_kind: 'transient', scores_json: null }] });
  const rows = await createDb(sql).listErrorGrades('2026-12-09T10:00:00.000Z');
  assert.match(sql.statements[0].query, /outcome = 'error' AND graded_at < \? LIMIT 200$/);
  assert.equal(rows[0].errorKind, 'transient');
});

test('reviewedDecisions: each review joined to the latest grade of its ticket, for one project', async () => {
  const sql = fakeSql({ 'SELECT g.outcome': [{ outcome: 'flag', p_contradicts: 0.97, p_false_fix: 0.01, verdict: 'agree' }] });
  const rows = await createDb(sql).reviewedDecisions('SD');
  assert.deepEqual(rows, [{ outcome: 'flag', pContradicts: 0.97, pFalseFix: 0.01, verdict: 'agree' }]);
  const { query, params } = sql.statements[0];
  assert.match(query, /FROM reviews r JOIN grades g ON g\.ticket_key = r\.ticket_key/);
  assert.match(query, /g\.graded_at = \(SELECT MAX\(g2\.graded_at\) FROM grades g2 WHERE g2\.ticket_key = r\.ticket_key\)/);
  assert.deepEqual(params, ['SD']);
});

// Found live: opening the settings page makes several calls at once; each applied the same migration and failed.
test('migrations: every statement is safe to repeat, so servers can apply them at the same moment', () => {
  for (const ddl of MIGRATIONS) assert.match(ddl, /IF (NOT )?EXISTS/, ddl.slice(0, 60));
});

// Found live: Forge allows 25 table changes a minute per site. A fresh install used 16 plus 2 for bookkeeping, so two
// pages opening together went over the limit.
test('migrations: a fresh install stays far below the limit, even when three servers start at once', () => {
  const BOOKKEEPING = 2; // Forge's runner creates and reads its own table on every run
  assert.ok((MIGRATIONS.length + BOOKKEEPING) * 3 <= 25, `${MIGRATIONS.length} statements`);
});

const noSleep = { sleep: async () => {} };

test('migrate: tries again when another server was faster; gives up after the last attempt', async () => {
  const names = [];
  let runs = 0;
  const runner = { enqueue: (name) => { names.push(name); }, run: async () => { runs += 1; if (runs < 3) throw new Error('busy'); return names; } };
  assert.deepEqual(await migrate(['A', 'B'], runner, noSleep), ['b001', 'b002']);
  assert.equal(runs, 3);
  await assert.rejects(migrate(['A'], { enqueue() {}, run: async () => { throw new Error('down'); } }, noSleep), /down/);
});

test('migrate: waits longer when the limit on table changes was hit', async () => {
  const waits = [];
  const failing = (message) => ({ enqueue() {}, run: async () => { throw new Error(message); } });
  const sleep = async (ms) => { waits.push(ms); };
  await assert.rejects(migrate(['A'], failing('Limits for the current installation have been exceeded'), { sleep }));
  await assert.rejects(migrate(['A'], failing('busy'), { sleep }));
  assert.deepEqual(waits, [3000, 6000, 9000, 500, 1000, 1500]);
});

test('ensureSchema: a site that is up to date costs no table changes', async () => {
  const stored = new Map();
  const store = { get: async (k) => stored.get(k), set: async (k, v) => { stored.set(k, v); } };
  let runs = 0;
  const runner = { enqueue() {}, run: async () => { runs += 1; return []; } };
  await ensureSchema(['A'], runner, store, 'site-1', noSleep);
  await ensureSchema(['A'], runner, store, 'site-1', noSleep);
  assert.equal(runs, 1);
  await ensureSchema(['A', 'B'], runner, store, 'site-1', noSleep); // a new app version with one more table
  assert.equal(runs, 2);
  await ensureSchema(['A', 'B'], runner, store, 'site-2', noSleep); // another installation
  assert.equal(runs, 3);
});

test('ensureSchema: unknown installation or unreadable record means check the tables; a failed run is not recorded', async () => {
  let runs = 0;
  const runner = { enqueue() {}, run: async () => { runs += 1; return []; } };
  const broken = { get: async () => { throw new Error('storage down'); }, set: async () => { throw new Error('storage down'); } };
  await ensureSchema(['A'], runner, broken, 'site-1', noSleep);
  await ensureSchema(['A'], runner, broken, null, noSleep);
  assert.equal(runs, 2);
  const written = [];
  const store = { get: async () => undefined, set: async (k) => { written.push(k); } };
  await assert.rejects(ensureSchema(['A'], { enqueue() {}, run: async () => { throw new Error('down'); } }, store, 'site-1', noSleep));
  assert.deepEqual(written, []);
});
