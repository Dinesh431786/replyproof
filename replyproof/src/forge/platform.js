// The only module that touches Forge platform APIs. Everything else is pure and unit-tested.
import { asApp, asUser, fetch, assumeTrustedRoute, getAppContext, privacy } from '@forge/api';
import { kvs } from '@forge/kvs';
import { sql, migrationRunner } from '@forge/sql';
import { Queue } from '@forge/events';
import { publishGlobal } from '@forge/realtime';
import { MIGRATIONS, createDb } from '../storage/db.js';
import { ensureSchema } from '../storage/migrate.js';
import { createSettingsStore } from '../storage/settings.js';
import { gradeWithSnap } from '../subq/client.js';
import { withRetry } from '../core/retry.js';

export const GRADE_QUEUE = 'replyproof-grade';
export const PROGRESS_CHANNEL = 'replyproof-progress';

// Every Atlassian call retries rate limits (429) and, for reads, brief outages; see core/retry.js.
const JSON_HEADERS = { Accept: 'application/json', 'Content-Type': 'application/json' };
const sendOptions = (method, body) => ({ method, headers: JSON_HEADERS, body: body === undefined ? undefined : JSON.stringify(body) });

export const jiraGet = (path) => withRetry(() => asApp().requestJira(assumeTrustedRoute(path), { headers: { Accept: 'application/json' } }));
export const confluenceGet = (path) => withRetry(() => asApp().requestConfluence(assumeTrustedRoute(path), { headers: { Accept: 'application/json' } }));
export const jiraSend = (method, path, body) => withRetry(() => asApp().requestJira(assumeTrustedRoute(path), sendOptions(method, body)), { method });
export const confluenceSend = (method, path, body) => withRetry(() => asApp().requestConfluence(assumeTrustedRoute(path), sendOptions(method, body)), { method });

/** Atlassian's personal data reporting (weekly job): says which stored accounts were closed since. */
export const reportAccounts = (accounts) => privacy.reportPersonalData(accounts);

export const kv = { get: (k) => kvs.get(k), set: (k, v) => kvs.set(k, v) };
export const settingsStore = createSettingsStore(kv);

const sqlExecutor = {
  async run(query, params = []) {
    const stmt = sql.prepare(query);
    const result = await (params.length ? stmt.bindParams(...params) : stmt).execute();
    return Array.isArray(result?.rows) ? result.rows : [];
  },
};
export const db = createDb(sqlExecutor);

/** The current installation (tenant), or null when the runtime does not say. */
const installationId = () => {
  try {
    return getAppContext().installationAri?.installationId ?? null;
  } catch {
    return null;
  }
};

// Forge reuses warm runtimes across customers, so "already migrated" is remembered per installation, never
// globally: otherwise a new customer's install could skip creating its tables. It holds no customer data.
// eslint-disable-next-line no-restricted-syntax -- partitioned by installation id (Atlassian's tenant-safe pattern)
const migratedByInstallation = new Map();

/** Forge SQL migrations are idempotent; run once per installation per warm runtime. */
export function ensureMigrated() {
  const id = installationId();
  if (!id) return ensureSchema(MIGRATIONS, migrationRunner, kv, null);
  if (!migratedByInstallation.has(id)) {
    migratedByInstallation.set(id, ensureSchema(MIGRATIONS, migrationRunner, kv, id).catch((e) => {
      migratedByInstallation.delete(id);
      throw e;
    }));
  }
  return migratedByInstallation.get(id);
}

export const gradeQueue = new Queue({ key: GRADE_QUEUE });
// At most 5 grading jobs run at once per site, so bursts (bulk resolves, retries) don't trip SubQ rate limits.
// Sample setup/removal jobs are long-running and stay outside this limit.
const GRADE_CONCURRENCY = { key: 'subq-grading', limit: 5 };
const toEvent = (body) => (body.type === 'grade' ? { body, concurrency: GRADE_CONCURRENCY } : { body });
export const enqueue = (body) => gradeQueue.push(toEvent(body));
/** Pushes many jobs in batches of 50 (the per-request maximum). */
export async function enqueueMany(bodies) {
  for (let i = 0; i < bodies.length; i += 50) await gradeQueue.push(bodies.slice(i, i + 50).map(toEvent));
}

export const publishProgress = (payload) => publishGlobal(PROGRESS_CHANNEL, payload);

export const snap = ({ state, questions }, opts = {}) => gradeWithSnap({ state, questions, apiKey: process.env.SUBQ_API_KEY, fetchImpl: fetch, ...opts });
/** For someone waiting on screen: their function has 25 s in total, which all requests of one check share. */
export const quickSnap = (deadline) => (request) => snap(request, { maxAttempts: 2, timeoutMs: 9000, deadline });

/** Jira (site) administrator, checked as the calling user. */
export async function isSiteAdmin() {
  try {
    const r = await asUser().requestJira(assumeTrustedRoute('/rest/api/3/mypermissions?permissions=ADMINISTER'));
    return r.ok ? Boolean((await r.json()).permissions?.ADMINISTER?.havePermission) : false;
  } catch {
    return false;
  }
}

/**
 * Site admin or admin of the project, QA lead, and whether the user can open the project (or, with issueKey, that
 * very ticket, which a security level can hide); checked as the calling user.
 */
export async function rolesFor(accountId, projectKey, issueKey = null) {
  const settings = await settingsStore.get();
  const isQaLead = Boolean(accountId && (settings.qaLeads ?? []).includes(accountId));
  try {
    const q = issueKey ? `&issueKey=${encodeURIComponent(issueKey)}` : `&projectKey=${encodeURIComponent(projectKey ?? '')}`;
    const r = await asUser().requestJira(assumeTrustedRoute(`/rest/api/3/mypermissions?permissions=ADMINISTER,ADMINISTER_PROJECTS,BROWSE_PROJECTS${q}`));
    const p = r.ok ? (await r.json()).permissions ?? {} : {};
    return {
      isAdmin: Boolean(p.ADMINISTER?.havePermission || p.ADMINISTER_PROJECTS?.havePermission),
      isQaLead,
      canBrowse: Boolean(p.BROWSE_PROJECTS?.havePermission),
    };
  } catch {
    return { isAdmin: false, isQaLead, canBrowse: false };
  }
}

export const todayKey = () => new Date().toISOString().slice(0, 10);

/** AI checks still allowed today. */
export const budgetLeft = async ({ dailyCap }) => Math.max(0, dailyCap - Number((await kv.get(`budget:${todayKey()}`)) ?? 0));
