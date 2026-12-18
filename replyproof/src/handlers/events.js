// Events: the app was installed or updated, a Jira issue was updated or deleted.
import { isResolvingChange } from '../jira/workflow.js';
import { db, ensureMigrated, settingsStore, enqueue, jiraGet } from '../forge/platform.js';

/**
 * Status id -> category key ('new' | 'indeterminate' | 'done'). Deliberately not cached: status ids differ per
 * site, and Forge reuses warm runtimes across customers. An event needs at most one lookup.
 */
async function statusCategoryOf(statusId) {
  const r = await jiraGet(`/rest/api/2/status/${encodeURIComponent(statusId)}`);
  return r.ok ? (await r.json()).statusCategory?.key : undefined;
}

/** trigger avi:jira:updated:issue -> queue ONE grading job when a ticket in a graded project is resolved. */
export async function onIssueUpdated(event) {
  const key = event?.issue?.key;
  const items = event?.changelog?.items ?? [];
  if (!key || !items.some((i) => i.field === 'status' || i.field === 'resolution')) return; // cheap checks first
  // Only projects the admin picked (none picked = nothing graded, so a fresh install spends no AI budget).
  const projectKey = event.issue.fields?.project?.key ?? key.split('-')[0];
  if (!(await settingsStore.get()).projects.includes(projectKey)) return;
  if (!(await isResolvingChange(items, statusCategoryOf))) return;
  await enqueue({ type: 'grade', issueKey: key });
}

/** trigger avi:jira:deleted:issue -> what ReplyProof knew about the ticket is deleted too. */
export async function onIssueDeleted(event) {
  const key = event?.issue?.key;
  if (!key) return;
  await ensureMigrated();
  await db.deleteTicket(key);
}

/** trigger avi:forge:installed:app, upgraded:app -> the tables are ready before anyone opens a page. */
export async function onInstalled() {
  await ensureMigrated();
  console.log('[replyproof] ready');
}
