// Small helpers shared by the Forge entry points.
import { isSiteAdmin } from '../forge/platform.js';
import { adminCallBlocked } from '../core/visibility.js';

export const nowIso = () => new Date().toISOString();

/** The issue panel's own issue (set by the platform) wins over anything in the request. */
export const issueKeyOf = (payload, context) => context?.extension?.issue?.key ?? payload?.issueKey;

/**
 * First statement of every settings-page resolver. It always runs the caller's permission check (asUser, so the
 * authorization happens before any asApp call in the handler), then refuses calls from other screens and from
 * anyone who is not a Jira admin.
 * @returns {Promise<{ok:false, error:string}|null>} the refusal to return, or null when the call is allowed
 */
export async function denyUnlessAdmin(context) {
  const isAdmin = await isSiteAdmin();
  const blocked = adminCallBlocked(context, isAdmin);
  return blocked ? { ok: false, error: blocked } : null;
}
