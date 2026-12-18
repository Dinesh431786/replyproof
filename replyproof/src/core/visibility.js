export const ADMIN_MODULE = 'replyproof-admin';

/**
 * Coaching is private: the ticket's agent, site/project admins and QA leads may see a card.
 * Sample-desk tickets belong to fictional agents, so they are visible to everyone (demo data).
 * @param {string|null} viewerId
 * @param {{agentId:string|null, sampleAgent:string|null}} grade
 * @param {{isAdmin?:boolean, isQaLead?:boolean}} [roles]
 */
export function canSeeCard(viewerId, grade, { isAdmin = false, isQaLead = false } = {}) {
  if (!viewerId) return false;
  if (grade?.sampleAgent) return true;
  if (isAdmin || isQaLead) return true;
  return viewerId === grade?.agentId;
}

/**
 * Every screen shares one resolver, so a user could invoke an admin function from another screen.
 * context.moduleKey is set by the platform: admin functions need the settings page AND a Jira admin.
 * @returns {string|null} why the call is refused, or null
 */
export function adminCallBlocked(context, isSiteAdmin) {
  if (context?.moduleKey !== ADMIN_MODULE) return 'This is only available on the ReplyProof settings page.';
  if (!isSiteAdmin) return 'Only Jira admins can change ReplyProof settings.';
  return null;
}

/** The newest results of a list that this viewer may see. @param {object[]} grades newest first */
export const visibleTo = (viewerId, roles, grades, limit) => grades.filter((g) => canSeeCard(viewerId, g, roles)).slice(0, limit);

const CLOSED_BUG = { sourceTitle: null, status: null, link: null, correct: 'You do not have access to the linked issue.' };
const closedHeadline = (outcome) => (outcome === 'pass' ? 'Matches a linked issue you cannot open' : 'Claimed "fixed", but the linked issue is not done');

/**
 * The app reads linked issues as itself, so a card can quote one from a project the reader cannot open. Such a reader
 * gets the verdict without the issue's key, title, status or version.
 * @param {{outcome:string, card?:object|null}[]} results grades or draft results
 * @param {(issueKey:string)=>Promise<boolean>} canOpen asked once per issue, as the reader
 * @returns {Promise<object[]>} the results in the same order
 */
export async function forReader(results, canOpen) {
  const bugOf = (r) => (r.card?.source === 'bug' ? r.card.sourceTitle : null);
  const keys = [...new Set(results.map(bugOf).filter(Boolean))];
  const open = new Map(await Promise.all(keys.map(async (k) => [k, await canOpen(k)])));
  return results.map((r) => (!bugOf(r) || open.get(bugOf(r)) ? r
    : { ...r, citeId: null, card: { ...r.card, ...CLOSED_BUG, headline: closedHeadline(r.outcome) } }));
}
