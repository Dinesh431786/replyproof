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

/**
 * Up to 5,000 spaces, by name; personal spaces are left out. `reachable` is false when Confluence refused or failed the
 * first request: usually because it is not connected to this installation (the install dialog leaves it unticked).
 * @returns {Promise<{spaces:{key:string,name:string}[], reachable:boolean}>}
 */
export async function listSpaces(confluenceGet) {
  const spaces = [];
  let next = '/wiki/api/v2/spaces?limit=250&sort=name';
  for (let page = 0; next && page < MAX_PAGES; page++) {
    const r = await confluenceGet(next).catch(() => null);
    if (!r?.ok) return { spaces, reachable: page > 0 };
    const d = await r.json();
    spaces.push(...(d.results ?? []).filter((s) => s.type !== 'personal').map((s) => ({ key: s.key, name: s.name })));
    next = d._links?.next ?? null;
  }
  return { spaces, reachable: true };
}
