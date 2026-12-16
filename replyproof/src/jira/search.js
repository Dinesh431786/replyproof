// Jira search (enhanced JQL endpoint) with pagination, shared by the hourly sweep and "Check recent tickets".

/** Quoted project keys for `project in (...)`; quotes and backslashes are dropped so a key cannot end the string. */
export const projectsInJql = (projects) => projects.map((p) => `"${String(p).replace(/["\\]/g, '')}"`).join(',');

/**
 * Result pages (100 issues each), fetched one at a time so a caller can stop early.
 * @param {string} jql
 * @param {string} fields comma-separated
 * @param {(path:string)=>Promise<{ok:boolean,status:number,json:()=>Promise<any>}>} jiraGet
 * @param {{maxPages?:number}} [opts]
 * @yields {{issues:{key:string, fields:object}[], more:boolean}} more: Jira has further results
 */
export async function* searchPages(jql, fields, jiraGet, { maxPages = 3 } = {}) {
  let token = null;
  for (let page = 0; page < maxPages; page++) {
    const query = `jql=${encodeURIComponent(jql)}&fields=${encodeURIComponent(fields)}&maxResults=100${token ? `&nextPageToken=${encodeURIComponent(token)}` : ''}`;
    const r = await jiraGet(`/rest/api/3/search/jql?${query}`);
    if (!r.ok) throw new Error(`Jira search failed (HTTP ${r.status})`);
    const d = await r.json();
    token = d.isLast ? null : d.nextPageToken ?? null;
    yield { issues: d.issues ?? [], more: Boolean(token) };
    if (!token) return;
  }
}

/** Every issue of the first maxPages pages. @returns {Promise<{key:string, fields:object}[]>} */
export async function searchAll(jql, fields, jiraGet, opts) {
  const all = [];
  for await (const { issues } of searchPages(jql, fields, jiraGet, opts)) all.push(...issues);
  return all;
}
