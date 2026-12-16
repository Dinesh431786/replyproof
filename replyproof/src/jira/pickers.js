// Choices for the settings page. Large sites have hundreds of projects and spaces, so every page is read (bounded).

const MAX_PAGES = 20;

/** @returns {Promise<{key:string,name:string,type:string}[]>} up to 2,000 projects, by name */
export async function listProjects(jiraGet) {
  const out = [];
  for (let page = 0; page < MAX_PAGES; page++) {
    const r = await jiraGet(`/rest/api/3/project/search?maxResults=100&startAt=${page * 100}&orderBy=name`);
    if (!r.ok) break;
    const d = await r.json();
    out.push(...(d.values ?? []).map((p) => ({ key: p.key, name: p.name, type: p.projectTypeKey })));
    if (d.isLast !== false) break;
  }
  return out;
}

/** @returns {Promise<{key:string,name:string}[]>} up to 5,000 spaces, by name; personal spaces are left out */
export async function listSpaces(confluenceGet) {
  const out = [];
  let next = '/wiki/api/v2/spaces?limit=250&sort=name';
  for (let page = 0; next && page < MAX_PAGES; page++) {
    const r = await confluenceGet(next);
    if (!r.ok) break;
    const d = await r.json();
    out.push(...(d.results ?? []).filter((s) => s.type !== 'personal').map((s) => ({ key: s.key, name: s.name })));
    next = d._links?.next ?? null;
  }
  return out;
}
