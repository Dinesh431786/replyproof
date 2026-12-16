// Real Jira / Confluence calls behind the sample-mode interface used by src/sample/sample-mode.js.
import { jiraGet, jiraSend, confluenceGet, confluenceSend } from './platform.js';
import { SAMPLE_PREFIX } from '../sample/sample-data.js';
import { chooseTransition } from '../jira/workflow.js';
import { issueTypeIdFor } from '../jira/issue-types.js';

async function ok(r, what) {
  if (!r.ok) {
    let detail = '';
    try { detail = (await r.text()).slice(0, 300); } catch { /* ignore */ }
    throw new Error(`${what} failed (HTTP ${r.status}) ${detail}`);
  }
  return r.status === 204 ? {} : r.json().catch(() => ({}));
}

const PREFERRED = {
  bug: ['bug', 'task'],
  request: ['service request', 'support', 'task', 'incident', 'question'],
};

/** @param {{jsmProjectKey:string, bugProjectKey:string, spaceKey:string}} target */
export function createSampleApis(target) {
  const typeCache = new Map();
  let spaceIdCache;

  async function issueTypeId(projectKey, kind) {
    const cacheKey = `${projectKey}:${kind}`;
    if (!typeCache.has(cacheKey)) typeCache.set(cacheKey, await issueTypeIdFor(projectKey, PREFERRED[kind], jiraGet));
    return typeCache.get(cacheKey);
  }

  async function spaceId() {
    if (spaceIdCache) return spaceIdCache;
    const d = await ok(await confluenceGet(`/wiki/api/v2/spaces?keys=${encodeURIComponent(target.spaceKey)}`), 'Find Confluence space');
    spaceIdCache = d.results?.[0]?.id;
    if (!spaceIdCache) throw new Error(`Confluence space ${target.spaceKey} not found`);
    return spaceIdCache;
  }

  return {
    async createPage({ title, html }) {
      const d = await ok(await confluenceSend('POST', '/wiki/api/v2/pages', {
        spaceId: await spaceId(), status: 'current', title, body: { representation: 'storage', value: html },
      }), `Create page ${title}`);
      return { id: String(d.id) };
    },

    /** Saves version 2 of a page the app has just created. */
    async updatePage({ id, title, html, message }) {
      await ok(await confluenceSend('PUT', `/wiki/api/v2/pages/${encodeURIComponent(id)}`, {
        id, status: 'current', title, body: { representation: 'storage', value: html }, version: { number: 2, message },
      }), `Update page ${title}`);
    },

    /** Polls the same search the grader uses until it finds every new page (or gives up after 2 minutes). */
    async waitUntilSearchable(ids, { timeoutMs = 120000, everyMs = 3000 } = {}) {
      const cql = `type=page AND space="${target.spaceKey}" AND text ~ "Sample"`;
      const deadline = Date.now() + timeoutMs;
      while (Date.now() < deadline) {
        const r = await confluenceGet(`/wiki/rest/api/content/search?cql=${encodeURIComponent(cql)}&limit=100`);
        if (r.ok) {
          const found = new Set(((await r.json()).results ?? []).map((p) => String(p.id)));
          if (ids.every((id) => found.has(String(id)))) return true;
        }
        await new Promise((resolve) => { setTimeout(resolve, everyMs); });
      }
      console.warn('[replyproof] sample articles not searchable after 2 minutes; continuing');
      return false;
    },

    async createIssue({ projectKey, summary, description, kind }) {
      const d = await ok(await jiraSend('POST', '/rest/api/2/issue', {
        fields: { project: { key: projectKey }, issuetype: { id: await issueTypeId(projectKey, kind) }, summary, description },
      }), `Create issue in ${projectKey}`);
      return { id: String(d.id), key: d.key };
    },

    async addComment(key, { body }) {
      const d = await ok(await jiraSend('POST', `/rest/api/2/issue/${encodeURIComponent(key)}/comment`, { body }), `Comment on ${key}`);
      return { id: String(d.id) };
    },

    async linkIssues(a, b) {
      if (!a || !b) return;
      await ok(await jiraSend('POST', '/rest/api/2/issueLink', { type: { name: 'Relates' }, inwardIssue: { key: a }, outwardIssue: { key: b } }), `Link ${a} to ${b}`);
    },

    /**
     * Moves an issue into a status category ('new' | 'indeterminate' | 'done'), walking up to 5 workflow
     * steps (Customer Service workflows go Open -> In Progress -> ... -> Resolved).
     */
    async moveToStatus(key, category) {
      const visited = new Set();
      for (let hop = 0; hop < 5; hop++) {
        const issue = await ok(await jiraGet(`/rest/api/2/issue/${encodeURIComponent(key)}?fields=status`), `Read status of ${key}`);
        const status = issue.fields?.status;
        if (status?.statusCategory?.key === category) return;
        visited.add(status?.name);
        const t = await ok(await jiraGet(`/rest/api/2/issue/${encodeURIComponent(key)}/transitions?expand=transitions.fields`), `Read transitions for ${key}`);
        const tr = chooseTransition(t.transitions, category, visited);
        if (!tr) return;
        const body = { transition: { id: tr.id } };
        const resolution = tr.fields?.resolution;
        if (resolution) body.fields = { resolution: { name: resolution.allowedValues?.find((v) => /done|fixed|resolved/i.test(v.name))?.name ?? resolution.allowedValues?.[0]?.name ?? 'Done' } };
        await ok(await jiraSend('POST', `/rest/api/2/issue/${encodeURIComponent(key)}/transitions`, body), `Transition ${key}`);
      }
    },

    /** The current title of a recorded item, or null when it no longer exists. */
    async titleOf({ kind, id }) {
      const r = kind === 'page'
        ? await confluenceGet(`/wiki/api/v2/pages/${encodeURIComponent(id)}`)
        : await jiraGet(`/rest/api/2/issue/${encodeURIComponent(id)}?fields=summary`);
      if (r.status === 404) return null;
      const d = await ok(r, `Read ${kind} ${id}`);
      return (kind === 'page' ? d.title : d.fields?.summary) ?? '';
    },

    /** The sample bugs with their live status, for "Try your own reply". */
    async describeBugs(keys) {
      if (!keys.length) return [];
      const jql = `key in (${keys.map((k) => `"${k}"`).join(',')}) ORDER BY key ASC`;
      const d = await ok(await jiraGet(`/rest/api/3/search/jql?jql=${encodeURIComponent(jql)}&fields=summary,status&maxResults=50`), 'Find sample bugs');
      return (d.issues ?? []).map((i) => ({
        key: i.key, summary: String(i.fields?.summary ?? '').replace(SAMPLE_PREFIX, '').trim(), status: i.fields?.status?.name ?? '',
      }));
    },

    async deleteIssue(key) {
      await ok(await jiraSend('DELETE', `/rest/api/2/issue/${encodeURIComponent(key)}?deleteSubtasks=true`), `Delete ${key}`);
    },

    async deletePage(id) {
      await ok(await confluenceSend('DELETE', `/wiki/api/v2/pages/${encodeURIComponent(id)}`), `Delete page ${id}`);
    },
  };
}
