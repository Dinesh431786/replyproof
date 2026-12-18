// Scheduled jobs: the hourly sweep, the daily maintenance (retention, article reviews) and the weekly privacy report.
import { selectForRequeue, selectMissed } from '../pipeline/sweep.js';
import { reviewArticles } from '../pipeline/article-reviews.js';
import { sameAnswer } from '../pipeline/why-wrong.js';
import { resolvedAtOf } from '../jira/tickets.js';
import { issueTypeIdFor } from '../jira/issue-types.js';
import { searchAll, projectsInJql } from '../jira/search.js';
import { sinceIso } from '../core/dashboard.js';
import { taskFor, WINDOW_DAYS } from '../core/article-findings.js';
import { syncAccounts } from '../core/accounts.js';
import { retentionCutoff } from '../storage/settings.js';
import {
  db, settingsStore, ensureMigrated, enqueueMany, jiraGet, jiraSend, reportAccounts, budgetLeft, snap,
} from '../forge/platform.js';

/**
 * Hourly: retry failed checks that retrying can fix, catch resolutions the trigger missed, and check the tickets
 * that were over the daily AI budget once there is budget again.
 */
export async function sweep() {
  await ensureMigrated();
  const now = new Date();
  const settings = await settingsStore.get();
  const failed = await db.listErrorGrades(new Date(now.getTime() - 60 * 60 * 1000).toISOString());
  const retries = selectForRequeue(failed.filter((g) => settings.projects.includes(g.projectKey)), now);
  let missed = [];
  if (settings.projects.length) {
    // Also catches workflows that reach Done without setting a resolution (see resolvedAtOf).
    const jql = `project in (${projectsInJql(settings.projects)}) AND (resolved >= -2h OR (statusCategory = Done AND statusCategoryChangedDate >= -2h))`;
    try {
      const issues = await searchAll(jql, 'resolutiondate,status,statuscategorychangedate', jiraGet, { maxPages: 10 });
      missed = selectMissed(issues.map((i) => ({ key: i.key, resolvedAt: resolvedAtOf(i.fields) })), await db.resolutionsFor(issues.map((i) => i.key)), now);
    } catch (e) {
      console.error(`[replyproof] sweep search failed: ${e.message}`);
    }
  }
  const deferred = await db.listDeferred(settings.projects, await budgetLeft(settings) - retries.length - missed.length);
  const keys = [...new Set([...retries, ...missed, ...deferred])];
  await enqueueMany(keys.map((issueKey) => ({ type: 'grade', issueKey })));
  if (keys.length) console.log(`[replyproof] sweep queued ${keys.length} (retries ${retries.length}, missed ${missed.length}, over budget before ${deferred.length})`);
}

// Customer Service Management projects have no "Task" type, so take the closest one the project offers.
const REVIEW_TASK_TYPES = ['task', 'problem', 'story'];

async function createReviewTask(projectKey, article) {
  try {
    const r = await jiraSend('POST', '/rest/api/2/issue', {
      fields: {
        project: { key: projectKey },
        issuetype: { id: await issueTypeIdFor(projectKey, REVIEW_TASK_TYPES, jiraGet) },
        ...taskFor(article.finding, article.title, article.evidence),
      },
    });
    if (r.ok) {
      const { id, key } = await r.json();
      // A task about a sample article belongs to the sample desk and goes away with it.
      if (await db.isSamplePage(article.pageId)) await db.addSampleItem({ kind: 'task', id, key });
      return key;
    }
    console.error(`[replyproof] review task for page ${article.pageId} failed: HTTP ${r.status}`);
  } catch (e) {
    console.error(`[replyproof] review task for page ${article.pageId} failed: ${e.message}`);
  }
  return null;
}

/** When a review task was finished: null while open, undefined when it no longer exists. */
async function taskDoneAt(taskKey) {
  const r = await jiraGet(`/rest/api/2/issue/${encodeURIComponent(taskKey)}?fields=resolutiondate,status,statuscategorychangedate`);
  if (r.status === 404) return undefined;
  return r.ok ? resolvedAtOf((await r.json()).fields) : null; // unknown: treat as open, never duplicate a task
}

/** The article check for every graded project (see reviewArticles). */
export async function checkStaleArticles() {
  await ensureMigrated();
  const total = { flagged: 0, created: 0 };
  for (const projectKey of (await settingsStore.get()).projects) {
    const r = await reviewArticles(projectKey, {
      flags: (p) => db.listGrades({ projectKey: p, outcome: 'flag', since: sinceIso(WINDOW_DAYS), limit: 1000 }),
      known: (p) => db.listArticleReviews(p),
      taskDoneAt,
      sameAnswer: (statements) => sameAnswer(statements, { snap }),
      createTask: createReviewTask,
      save: (review) => db.saveArticleReview(review),
    });
    total.flagged += r.flagged;
    total.created += r.created;
  }
  return total;
}

/** Daily: retention first (QA results older than the admin's limit are deleted), then the article check. */
export async function nightlyStale() {
  await ensureMigrated();
  const { retentionDays } = await settingsStore.get();
  await db.deleteOlderThan(retentionCutoff(retentionDays));
  const r = await checkStaleArticles();
  console.log(`[replyproof] daily: retention ${retentionDays} days; articles ${JSON.stringify(r)}`);
}

/** Weekly: report the stored account ids to Atlassian and forget accounts that were closed. */
export async function weeklyPrivacy() {
  await ensureMigrated();
  const r = await syncAccounts({
    stored: () => db.storedAccounts(),
    report: reportAccounts,
    erase: (id) => db.eraseAccount(id),
    getQaLeads: async () => (await settingsStore.get()).qaLeads ?? [],
    saveQaLeads: (qaLeads) => settingsStore.save({ qaLeads }),
  });
  console.log(`[replyproof] weekly privacy report: ${JSON.stringify(r)}`);
}
