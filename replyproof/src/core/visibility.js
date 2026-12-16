/**
 * Coaching is private: the ticket's agent, site/project admins and QA leads may see a card.
 * Sample-desk tickets belong to fictional agents, so they are visible to everyone (demo data).
 * @param {string|null} viewerId
 * @param {{agentId:string|null, sampleAgent:string|null}} grade
 * @param {{isAdmin?:boolean, isQaLead?:boolean}} [roles]
 */
export const ADMIN_MODULE = 'replyproof-admin';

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

export function canSeeCard(viewerId, grade, { isAdmin = false, isQaLead = false } = {}) {
  if (!viewerId) return false;
  if (grade?.sampleAgent) return true;
  if (isAdmin || isQaLead) return true;
  return viewerId === grade?.agentId;
}
