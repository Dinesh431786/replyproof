// Who answers customers in a service project (JSM and Customer Service Management share this permission).
const AGENT_PERMISSION = 'SERVICEDESK_AGENT';

/**
 * Asked per account through the user search, which needs project rights only (the permission-check endpoint wants a
 * global Jira admin, so it refuses apps).
 * @param {string[]} accountIds
 * @param {string} projectKey
 * @param {(path:string)=>Promise<{ok:boolean, status:number, json:()=>Promise<any>}>} jiraGet
 * @returns {Promise<Set<string>|null>} the accounts that are service agents there; null when Jira does not answer
 *   for any of them (the caller then falls back to the account type)
 */
export async function agentsAmong(accountIds, projectKey, jiraGet) {
  const checks = await Promise.all(accountIds.slice(0, 20).map(async (accountId) => {
    const r = await jiraGet(`/rest/api/3/user/permission/search?permissions=${AGENT_PERMISSION}&projectKey=${encodeURIComponent(projectKey)}&accountId=${encodeURIComponent(accountId)}`);
    if (!r.ok) {
      console.warn(`[replyproof] agent check refused (HTTP ${r.status}); using the account type instead`);
      return null;
    }
    return (await r.json()).some((u) => u.accountId === accountId) ? accountId : false;
  }));
  return checks.includes(null) ? null : new Set(checks.filter(Boolean));
}
