// Projects differ in which issue types they offer (Customer Service Management projects have no "Task"),
// so the app never hard-codes a type name.

/**
 * Picks the first preferred issue type the project offers: exact name first, then a partial match;
 * otherwise the first non-subtask type; null if there is none.
 * @param {{id:string,name:string,subtask?:boolean}[]|undefined} types
 * @param {string[]} prefs lower-case names, most preferred first
 */
export function pickIssueType(types, prefs) {
  const usable = (types ?? []).filter((t) => !t.subtask);
  const byPref = prefs
    .map((p) => usable.find((t) => t.name.toLowerCase() === p) ?? usable.find((t) => t.name.toLowerCase().includes(p)))
    .find(Boolean);
  return byPref ?? usable[0] ?? null;
}

/** Reads a project's creatable issue types and picks one. @returns {Promise<string>} issue type id */
export async function issueTypeIdFor(projectKey, prefs, jiraGet) {
  const r = await jiraGet(`/rest/api/2/issue/createmeta/${encodeURIComponent(projectKey)}/issuetypes`);
  if (!r.ok) throw new Error(`Read issue types for ${projectKey} failed (HTTP ${r.status})`);
  const d = await r.json();
  const pick = pickIssueType(d.issueTypes ?? d.values ?? [], prefs);
  if (!pick) throw new Error(`Project ${projectKey} has no usable issue type`);
  return pick.id;
}
