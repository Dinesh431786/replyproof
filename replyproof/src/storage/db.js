// Storage over a tiny executor interface so logic is unit-testable:
//   sql.run(query: string, params: any[]) -> Promise<object[]>
// Production executor: ../forge/platform.js (Forge SQL is MySQL-compatible).
// Forge SQL stops a SELECT after 5 s and a DELETE after 10 s, so every query here is indexed or bounded.

/**
 * Applied in order, each once per site (see migrate.js). Several servers can apply the same one at the same moment
 * (a page makes several calls at once), so every statement must be safe to repeat: IF NOT EXISTS everywhere.
 */
export const MIGRATIONS = [
  `CREATE TABLE IF NOT EXISTS grades (
     ticket_key VARCHAR(64) NOT NULL,
     project_key VARCHAR(32) NOT NULL,
     agent_id VARCHAR(160),
     sample_agent VARCHAR(160),
     resolved_at VARCHAR(40) NOT NULL,
     p_contradicts DOUBLE,
     p_false_fix DOUBLE,
     cite_kind VARCHAR(16),
     cite_id VARCHAR(64),
     scores_json TEXT,
     outcome VARCHAR(32) NOT NULL,
     graded_at VARCHAR(40) NOT NULL,
     model VARCHAR(48),
     input_tokens INT,
     card_json TEXT,
     sample_label VARCHAR(32),
     PRIMARY KEY (ticket_key, resolved_at),
     INDEX idx_grades_project (project_key, outcome)
   )`,
  `CREATE TABLE IF NOT EXISTS reviews (
     ticket_key VARCHAR(64) NOT NULL,
     project_key VARCHAR(32) NOT NULL,
     reviewer_id VARCHAR(160) NOT NULL,
     verdict VARCHAR(16) NOT NULL,
     note TEXT,
     created_at VARCHAR(40) NOT NULL,
     PRIMARY KEY (ticket_key, reviewer_id)
   )`,
  `CREATE TABLE IF NOT EXISTS article_flags (
     page_id VARCHAR(64) NOT NULL PRIMARY KEY,
     title VARCHAR(512),
     contradictions_14d INT,
     distinct_agents INT,
     task_key VARCHAR(64),
     updated_at VARCHAR(40)
   )`,
  // v004, v005: failed AI checks record how often they were tried and whether retrying can help.
  'ALTER TABLE grades ADD COLUMN IF NOT EXISTS attempts INT DEFAULT 0',
  'ALTER TABLE grades ADD COLUMN IF NOT EXISTS error_kind VARCHAR(16)',
  // v006-v009: windowed counts, the hourly retry scan and retention filter on graded_at; erasing an account on agent_id.
  'CREATE INDEX IF NOT EXISTS idx_grades_project_time ON grades (project_key, graded_at)',
  'CREATE INDEX IF NOT EXISTS idx_grades_outcome_time ON grades (outcome, graded_at)',
  'CREATE INDEX IF NOT EXISTS idx_grades_time ON grades (graded_at)',
  'CREATE INDEX IF NOT EXISTS idx_grades_agent ON grades (agent_id)',
  // v010: what the app itself created for the sample desk. Only these items count as samples or get deleted.
  `CREATE TABLE IF NOT EXISTS sample_items (
     kind VARCHAR(12) NOT NULL,
     item_id VARCHAR(64) NOT NULL,
     item_key VARCHAR(64),
     details_json TEXT,
     created_at VARCHAR(40) NOT NULL,
     PRIMARY KEY (kind, item_id),
     INDEX idx_sample_items_key (item_key)
   )`,
  // v011, v012: article reviews per project (article_flags was site-wide, so one project could see another's).
  `CREATE TABLE IF NOT EXISTS article_reviews (
     project_key VARCHAR(32) NOT NULL,
     page_id VARCHAR(64) NOT NULL,
     title VARCHAR(512),
     contradictions_14d INT,
     distinct_agents INT,
     task_key VARCHAR(64),
     updated_at VARCHAR(40),
     PRIMARY KEY (project_key, page_id)
   )`,
  'DROP TABLE IF EXISTS article_flags',
  // v014, v015: why an answer was wrong ('outdated': right until the article changed), and what it means for the article.
  'ALTER TABLE grades ADD COLUMN IF NOT EXISTS cause VARCHAR(16)',
  'ALTER TABLE article_reviews ADD COLUMN IF NOT EXISTS finding VARCHAR(16)',
  // v016: how many drafts were checked before sending, per day. Counts only: no ticket, no text, no person.
  `CREATE TABLE IF NOT EXISTS draft_checks (
     project_key VARCHAR(32) NOT NULL,
     day VARCHAR(10) NOT NULL,
     outcome VARCHAR(32) NOT NULL,
     n INT NOT NULL,
     PRIMARY KEY (project_key, day, outcome)
   )`,
];

/** Rows removed per DELETE, so a large table never hits Forge SQL's time limit. */
export const DELETE_BATCH = 1000;
const MAX_DELETE_BATCHES = 200;

const parse = (s) => { try { return s ? JSON.parse(s) : null; } catch { return null; } };

function toGrade(r) {
  return {
    ticketKey: r.ticket_key, projectKey: r.project_key, agentId: r.agent_id, sampleAgent: r.sample_agent,
    resolvedAt: r.resolved_at, pContradicts: r.p_contradicts, pFalseFix: r.p_false_fix,
    citeKind: r.cite_kind, citeId: r.cite_id, cause: r.cause ?? null, outcome: r.outcome,
    gradedAt: r.graded_at, model: r.model, inputTokens: r.input_tokens, card: parse(r.card_json),
    sampleLabel: r.sample_label ?? null,
    attempts: r.attempts ?? null, errorKind: r.error_kind ?? null,
  };
}

/** @param {{run:(q:string, p?:any[])=>Promise<object[]>}} sql */
export function createDb(sql) {
  return {
    async migrate() { for (const ddl of MIGRATIONS) await sql.run(ddl); },

    async saveGrade(g) {
      await sql.run(
        `INSERT INTO grades (ticket_key, project_key, agent_id, sample_agent, resolved_at, p_contradicts, p_false_fix,
           cite_kind, cite_id, cause, outcome, graded_at, model, input_tokens, card_json, sample_label, attempts, error_kind)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON DUPLICATE KEY UPDATE agent_id = VALUES(agent_id), sample_agent = VALUES(sample_agent), sample_label = VALUES(sample_label),
           p_contradicts = VALUES(p_contradicts), p_false_fix = VALUES(p_false_fix), cite_kind = VALUES(cite_kind),
           cite_id = VALUES(cite_id), cause = VALUES(cause), outcome = VALUES(outcome),
           graded_at = VALUES(graded_at), model = VALUES(model), input_tokens = VALUES(input_tokens), card_json = VALUES(card_json),
           attempts = VALUES(attempts), error_kind = VALUES(error_kind)`,
        [g.ticketKey, g.projectKey, g.agentId ?? null, g.sampleAgent ?? null, g.resolvedAt ?? 'unresolved',
          g.pContradicts ?? null, g.pFalseFix ?? null, g.citeKind ?? null, g.citeId ?? null,
          g.cause ?? null, g.outcome, g.gradedAt, g.model ?? null, g.inputTokens ?? null,
          g.card ? JSON.stringify(g.card) : null, g.sampleLabel ?? null, g.attempts ?? 0, g.errorKind ?? null],
      );
    },

    async getGrade(ticketKey) {
      const rows = await sql.run('SELECT * FROM grades WHERE ticket_key = ? ORDER BY graded_at DESC LIMIT 1', [ticketKey]);
      return rows[0] ? toGrade(rows[0]) : null;
    },

    async listGrades({ projectKey, outcome, agentId, since, limit = 200 }) {
      const where = ['project_key = ?'];
      const params = [projectKey];
      if (outcome) { where.push('outcome = ?'); params.push(outcome); }
      if (agentId) { where.push('agent_id = ?'); params.push(agentId); }
      if (since) { where.push('graded_at >= ?'); params.push(since); }
      // Forge SQL rejects a bound LIMIT; inline a clamped integer instead (never user text).
      const n = Number.isInteger(Number(limit)) && Number(limit) > 0 ? Math.min(Number(limit), 1000) : 200;
      const rows = await sql.run(`SELECT * FROM grades WHERE ${where.join(' AND ')} ORDER BY graded_at DESC LIMIT ${n}`, params);
      return rows.map(toGrade);
    },

    /** ticket key -> Set of resolutions already graded (a reopened ticket has several), IN lists of 100. */
    async resolutionsFor(keys) {
      const map = new Map();
      for (let i = 0; i < keys.length; i += 100) {
        const chunk = keys.slice(i, i + 100);
        const rows = await sql.run(`SELECT ticket_key, resolved_at FROM grades WHERE ticket_key IN (${chunk.map(() => '?').join(', ')})`, chunk);
        for (const r of rows) map.set(r.ticket_key, (map.get(r.ticket_key) ?? new Set()).add(r.resolved_at));
      }
      return map;
    },

    /** The sample desk's grades (they carry the known label), however many real tickets were graded since. */
    async listSampleGrades(projectKey) {
      const rows = await sql.run('SELECT * FROM grades WHERE project_key = ? AND sample_label IS NOT NULL ORDER BY graded_at DESC LIMIT 1000', [projectKey]);
      return rows.map(toGrade);
    },

    /** outcome -> count of grades in the window (an aggregate, so it is right at any desk size). */
    async outcomeCounts(projectKey, sinceIso) {
      const rows = await sql.run('SELECT outcome, COUNT(*) AS n FROM grades WHERE project_key = ? AND graded_at >= ? GROUP BY outcome', [projectKey, sinceIso]);
      return Object.fromEntries(rows.map((r) => [r.outcome, Number(r.n)]));
    },

    /** Why flagged replies were wrong: {kind: 'article'|'bug'|null, cause: 'outdated'|null, n}. */
    async flagReasons(projectKey, sinceIso) {
      const rows = await sql.run("SELECT cite_kind, cause, COUNT(*) AS n FROM grades WHERE project_key = ? AND outcome = 'flag' AND graded_at >= ? GROUP BY cite_kind, cause", [projectKey, sinceIso]);
      return rows.map((r) => ({ kind: r.cite_kind, cause: r.cause, n: Number(r.n) }));
    },

    async countDraftCheck(projectKey, outcome) {
      await sql.run('INSERT INTO draft_checks (project_key, day, outcome, n) VALUES (?, ?, ?, 1) ON DUPLICATE KEY UPDATE n = n + 1', [projectKey, new Date().toISOString().slice(0, 10), outcome]);
    },

    /** Drafts checked before sending in the window, and how many of them were stopped. */
    async draftCheckCounts(projectKey, sinceIso) {
      const rows = await sql.run('SELECT outcome, SUM(n) AS n FROM draft_checks WHERE project_key = ? AND day >= ? GROUP BY outcome', [projectKey, sinceIso.slice(0, 10)]);
      const n = (outcome) => Number(rows.find((r) => r.outcome === outcome)?.n ?? 0);
      return { checked: rows.reduce((sum, r) => sum + Number(r.n), 0), caught: n('flag') };
    },

    /** Most contradicted articles in the window, with how many DIFFERENT agents (a count, never names). */
    async topArticles(projectKey, sinceIso) {
      const rows = await sql.run(
        `SELECT cite_id, COUNT(*) AS n, COUNT(DISTINCT COALESCE(sample_agent, agent_id)) AS agents, MAX(card_json) AS card_json
           FROM grades WHERE project_key = ? AND outcome = 'flag' AND cite_kind = 'article' AND graded_at >= ?
           GROUP BY cite_id ORDER BY n DESC LIMIT 5`,
        [projectKey, sinceIso],
      );
      return rows.map((r) => ({
        pageId: r.cite_id, title: parse(r.card_json)?.sourceTitle ?? r.cite_id, contradictions: Number(r.n), distinctAgents: Number(r.agents),
      }));
    },

    async listErrorGrades(olderThanIso) {
      const rows = await sql.run("SELECT * FROM grades WHERE outcome = 'error' AND graded_at < ? LIMIT 200", [olderThanIso]);
      return rows.map(toGrade);
    },

    /** Tickets that hit the daily AI budget, oldest first; the sweep grades them once there is budget again. */
    async listDeferred(limit) {
      const n = Math.min(Math.max(Math.trunc(Number(limit)) || 0, 0), 200);
      if (!n) return [];
      const rows = await sql.run(`SELECT ticket_key FROM grades WHERE outcome = 'deferred' ORDER BY graded_at ASC LIMIT ${n}`);
      return rows.map((r) => r.ticket_key);
    },

    /** Replies checked by the AI since a date, and the input tokens they used (SubQ bills input only). */
    async aiUsage(sinceIso) {
      const [r] = await sql.run('SELECT COUNT(*) AS n, SUM(input_tokens) AS tokens FROM grades WHERE graded_at >= ? AND input_tokens IS NOT NULL', [sinceIso]);
      return { checks: Number(r?.n ?? 0), inputTokens: Number(r?.tokens ?? 0) };
    },

    async countResults() {
      return Number((await sql.run('SELECT COUNT(*) AS n FROM grades'))[0]?.n ?? 0);
    },

    /** Every account id stored with QA results, with its newest use (for Atlassian's personal data reporting). */
    async storedAccounts() {
      const rows = await sql.run(
        `SELECT account_id, MAX(used_at) AS used_at FROM (
           SELECT agent_id AS account_id, graded_at AS used_at FROM grades WHERE agent_id IS NOT NULL AND sample_agent IS NULL
           UNION ALL SELECT reviewer_id AS account_id, created_at AS used_at FROM reviews) a GROUP BY account_id`,
      );
      return rows.map((r) => ({ accountId: r.account_id, updatedAt: r.used_at }));
    },

    /** A ticket deleted in Jira: its results and reviews go with it. */
    async deleteTicket(ticketKey) {
      await sql.run('DELETE FROM grades WHERE ticket_key = ?', [ticketKey]);
      await sql.run('DELETE FROM reviews WHERE ticket_key = ?', [ticketKey]);
      await sql.run("DELETE FROM sample_items WHERE item_key = ? AND kind <> 'page'", [ticketKey]);
    },

    /** A closed Atlassian account: its coaching cards and reviews go; the anonymous outcome stays for team totals. */
    async eraseAccount(accountId) {
      await sql.run('UPDATE grades SET agent_id = NULL, card_json = NULL WHERE agent_id = ?', [accountId]);
      await sql.run('DELETE FROM reviews WHERE reviewer_id = ?', [accountId]);
    },

    async saveReview({ ticketKey, projectKey, reviewerId, verdict, note = '' }) {
      if (!['agree', 'disagree'].includes(verdict)) throw new Error('verdict must be agree or disagree');
      await sql.run(
        `INSERT INTO reviews (ticket_key, project_key, reviewer_id, verdict, note, created_at) VALUES (?, ?, ?, ?, ?, ?)
         ON DUPLICATE KEY UPDATE verdict = VALUES(verdict), note = VALUES(note), created_at = VALUES(created_at)`,
        [ticketKey, projectKey, reviewerId, verdict, String(note).slice(0, 2000), new Date().toISOString()],
      );
    },

    async calibration(projectKey) {
      const rows = await sql.run('SELECT verdict, COUNT(*) AS n FROM reviews WHERE project_key = ? GROUP BY verdict', [projectKey]);
      const agree = Number(rows.find((r) => r.verdict === 'agree')?.n ?? 0);
      const disagree = Number(rows.find((r) => r.verdict === 'disagree')?.n ?? 0);
      return { agree, disagree, rate: agree + disagree ? agree / (agree + disagree) : null };
    },

    /** QA leads' verdicts with the decision they judged (the latest grade of each reviewed ticket). */
    async reviewedDecisions(projectKey) {
      const rows = await sql.run(
        `SELECT g.outcome, g.p_contradicts, g.p_false_fix, r.verdict
           FROM reviews r JOIN grades g ON g.ticket_key = r.ticket_key
          WHERE r.project_key = ? AND g.graded_at = (SELECT MAX(g2.graded_at) FROM grades g2 WHERE g2.ticket_key = r.ticket_key)
          LIMIT 2000`,
        [projectKey],
      );
      return rows.map((r) => ({ outcome: r.outcome, pContradicts: r.p_contradicts, pFalseFix: r.p_false_fix, verdict: r.verdict }));
    },

    async saveArticleReview({ projectKey, pageId, title, contradictions, distinctAgents, taskKey = null, finding = null }) {
      await sql.run(
        `INSERT INTO article_reviews (project_key, page_id, title, contradictions_14d, distinct_agents, task_key, finding, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
         ON DUPLICATE KEY UPDATE title = VALUES(title), contradictions_14d = VALUES(contradictions_14d),
           distinct_agents = VALUES(distinct_agents), task_key = COALESCE(VALUES(task_key), task_key), finding = VALUES(finding), updated_at = VALUES(updated_at)`,
        [projectKey, pageId, String(title ?? '').slice(0, 512), contradictions, distinctAgents, taskKey, finding, new Date().toISOString()],
      );
    },

    /** Articles of one project that several different agents contradicted, most contradicted first. */
    async listArticleReviews(projectKey) {
      const rows = await sql.run('SELECT * FROM article_reviews WHERE project_key = ? ORDER BY contradictions_14d DESC LIMIT 50', [projectKey]);
      return rows.map((r) => ({ pageId: r.page_id, title: r.title, contradictions: r.contradictions_14d, distinctAgents: r.distinct_agents, taskKey: r.task_key, finding: r.finding ?? null, updatedAt: r.updated_at }));
    },

    // ---- sample desk: what the app created (kind: page | bug | ticket | task)

    async addSampleItem({ kind, id, key = null, details = null }) {
      await sql.run(
        `INSERT INTO sample_items (kind, item_id, item_key, details_json, created_at) VALUES (?, ?, ?, ?, ?)
         ON DUPLICATE KEY UPDATE item_key = VALUES(item_key), details_json = VALUES(details_json)`,
        [kind, String(id), key, details ? JSON.stringify(details) : null, new Date().toISOString()],
      );
    },

    async listSampleItems() {
      const rows = await sql.run('SELECT * FROM sample_items ORDER BY created_at ASC LIMIT 2000');
      return rows.map((r) => ({ kind: r.kind, id: r.item_id, key: r.item_key, details: parse(r.details_json) }));
    },

    /** The scripted conversation of a ticket the app created, or null for every other ticket. */
    async getSampleTicket(ticketKey) {
      const [r] = await sql.run("SELECT details_json FROM sample_items WHERE item_key = ? AND kind = 'ticket' LIMIT 1", [ticketKey]);
      return r ? parse(r.details_json) : null;
    },

    async isSamplePage(pageId) {
      return (await sql.run("SELECT item_id FROM sample_items WHERE kind = 'page' AND item_id = ? LIMIT 1", [String(pageId)])).length > 0;
    },

    async forgetSampleItem({ kind, id }) {
      await sql.run('DELETE FROM sample_items WHERE kind = ? AND item_id = ?', [kind, String(id)]);
    },

    /** onlySamples false: the project was added just for the sample desk, so its draft-check counts go as well.
     * Removes the sample desk's results: sample and try-it grades (both carry the sample agent), their reviews and article reviews. */
    async deleteSampleData(projectKey, { onlySamples = true } = {}) {
      await sql.run('DELETE FROM reviews WHERE project_key = ? AND ticket_key IN (SELECT ticket_key FROM grades WHERE project_key = ? AND (sample_label IS NOT NULL OR sample_agent IS NOT NULL))', [projectKey, projectKey]);
      await sql.run('DELETE FROM grades WHERE project_key = ? AND (sample_label IS NOT NULL OR sample_agent IS NOT NULL)', [projectKey]);
      await sql.run('DELETE FROM article_reviews WHERE project_key = ? AND title LIKE ?', [projectKey, '[Sample]%']);
      if (!onlySamples) await sql.run('DELETE FROM draft_checks WHERE project_key = ?', [projectKey]);
    },

    /** Retention: removes QA results older than the cutoff (run daily), in batches. */
    async deleteOlderThan(cutoffIso) {
      for (const [table, column] of [['grades', 'graded_at'], ['reviews', 'created_at'], ['article_reviews', 'updated_at'], ['draft_checks', 'day']]) {
        for (let i = 0; i < MAX_DELETE_BATCHES; i++) {
          const left = await sql.run(`SELECT 1 AS found FROM ${table} WHERE ${column} < ? LIMIT 1`, [cutoffIso]);
          if (!left.length) break;
          await sql.run(`DELETE FROM ${table} WHERE ${column} < ? LIMIT ${DELETE_BATCH}`, [cutoffIso]);
        }
      }
    },
  };
}
