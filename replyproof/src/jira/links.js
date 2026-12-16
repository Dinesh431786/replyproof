// Engineering work linked to a ticket (any link type), excluding other support tickets.
// Support projects are JSM ('service_desk') or Customer Service Management ('customer_service').
export const SUPPORT_PROJECT_TYPES = ['service_desk', 'customer_service'];

function describeFixVersion(versions) {
  const v = versions?.[0];
  if (!v?.name) return null;
  if (!v.released) return `${v.name} (unreleased)`;
  return v.releaseDate ? `${v.name} (released ${v.releaseDate})` : `${v.name} (released)`;
}

/**
 * @param {string} issueKey
 * @param {(path:string)=>Promise<any>} jiraGet
 * @param {{issueLinks?:object[]}} [opts] pass links already fetched with the ticket to save a request
 * @returns {Promise<{key:string,summary:string,status:string,statusCategory:string,fixVersion:string|null}[]>}
 */
export async function fetchLinkedBugs(issueKey, jiraGet, { issueLinks } = {}) {
  let links = issueLinks;
  if (!links) {
    const r = await jiraGet(`/rest/api/2/issue/${encodeURIComponent(issueKey)}?fields=issuelinks`);
    links = r.ok ? ((await r.json()).fields?.issuelinks ?? []) : [];
  }
  const keys = [...new Set(links.map((l) => (l.outwardIssue ?? l.inwardIssue)?.key).filter(Boolean))].slice(0, 20);
  // Read directly, not through search: the search index can lag behind, and here the live status is the point.
  const read = async (key) => {
    const r = await jiraGet(`/rest/api/2/issue/${encodeURIComponent(key)}?fields=summary,status,fixVersions,project`);
    if (!r.ok) return null;
    const d = await r.json();
    const f = d.fields ?? {};
    if (SUPPORT_PROJECT_TYPES.includes(f.project?.projectTypeKey)) return null;
    return {
      key: d.key,
      summary: f.summary ?? '',
      status: f.status?.name ?? 'Unknown',
      statusCategory: f.status?.statusCategory?.key ?? 'unknown',
      fixVersion: describeFixVersion(f.fixVersions),
    };
  };
  return (await Promise.all(keys.map(read))).filter(Boolean);
}
