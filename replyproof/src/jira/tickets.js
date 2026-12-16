// Reads a JSM ticket as a conversation. REST v2 returns plain-text bodies (v3 returns ADF).
// jiraGet(path) -> Promise<{ok:boolean, status:number, json():Promise<any>}>

/**
 * When the ticket was resolved: its resolution date, or (for workflows that reach a Done status without
 * setting a resolution) when it entered the Done category. Null while unresolved.
 */
export function resolvedAtOf(f) {
  if (f?.resolutiondate) return f.resolutiondate;
  return f?.status?.statusCategory?.key === 'done' ? (f.statuscategorychangedate ?? null) : null;
}

/** Prefix of the made-up agent ids on sample tickets. */
export const SAMPLE_AGENT = 'sample:';

/** Thrown when the ticket no longer exists (deleted, or moved out of reach) between its resolution and the check. */
export class TicketGoneError extends Error {}

/** The reporter and everyone added to the request as a participant: the customer's side of this ticket. */
function customerSide(fields, schema) {
  const participants = Object.entries(schema ?? {}).find(([, v]) => String(v?.custom ?? '').endsWith(':sd-request-participants'))?.[0];
  return new Set([fields.reporter, ...(fields[participants] ?? [])].map((u) => u?.accountId).filter(Boolean));
}

/**
 * Who wrote a public comment: 'customer', 'support_agent', or null for automation and other apps, whose
 * messages are nobody's reply to coach. Being licensed is not enough to be an agent: on an internal help desk
 * the customers and the colleagues they add are licensed too, so others must hold the service-agent permission.
 */
function roleOf(author, customers, agents) {
  if (author?.accountType === 'app') return null;
  if (author?.accountType === 'customer' || customers.has(author?.accountId)) return 'customer';
  return !agents || agents.has(author?.accountId) ? 'support_agent' : 'customer';
}

/**
 * @param {string} issueKey
 * @param {(path:string)=>Promise<any>} jiraGet
 * @param {{sample?:{label:string|null, authors:Record<string,{from:string, agent?:string}>}|null,
 *          agentsAmong?:(accountIds:string[], projectKey:string)=>Promise<Set<string>|null>}} [opts]
 *   sample: the app's own record of a sample ticket (who wrote each comment, by comment id);
 *   agentsAmong: which accounts may answer customers in the project; null when Jira cannot tell
 */
export async function fetchConversation(issueKey, jiraGet, { sample = null, agentsAmong } = {}) {
  const path = `/rest/api/2/issue/${encodeURIComponent(issueKey)}?fields=*all&expand=schema`; // *all: the participants field has a different id on every site
  const r = await jiraGet(path);
  if (r.status === 404) throw new TicketGoneError(`${issueKey} no longer exists`);
  if (!r.ok) throw new Error(`Could not read ${issueKey} (HTTP ${r.status})`);
  const issue = await r.json();
  const f = issue.fields ?? {};
  const customers = customerSide(f, issue.schema);

  // The issue response carries only the first page of comments; read the rest (the final reply is often there).
  const comments = [...(f.comment?.comments ?? [])];
  const total = Number(f.comment?.total ?? comments.length);
  for (let page = 0; comments.length < total && page < 50; page++) {
    const p = `/rest/api/2/issue/${encodeURIComponent(issueKey)}/comment?startAt=${comments.length}&maxResults=100&orderBy=created`;
    const cr = await jiraGet(p);
    if (!cr.ok) break;
    const more = (await cr.json()).comments ?? [];
    if (!more.length) break;
    comments.push(...more);
  }

  const turns = [];
  if (f.description) turns.push({ from: 'customer', text: String(f.description) });
  if (sample) {
    // Sample tickets: only the scripted conversation counts. The app is not an agent, so Jira may store its
    // comments as internal.
    for (const c of comments) {
      const author = sample.authors?.[c.id];
      if (author) turns.push({ from: author.from, text: String(c.body ?? ''), agentId: author.agent ? `${SAMPLE_AGENT}${author.agent}` : null, createdAt: c.created ?? null });
    }
  } else {
    const isPublic = comments.filter((c) => c.jsdPublic !== false); // internal notes never reached the customer
    const candidates = [...new Set(isPublic.map((c) => c.author).filter((a) => a?.accountId && roleOf(a, customers) === 'support_agent').map((a) => a.accountId))];
    const agents = candidates.length && agentsAmong ? await agentsAmong(candidates, f.project?.key) : null;
    for (const c of isPublic) {
      const from = roleOf(c.author, customers, agents);
      if (from) turns.push({ from, text: String(c.body ?? ''), agentId: from === 'support_agent' ? c.author?.accountId ?? null : null, createdAt: c.created ?? null });
    }
  }
  return {
    turns,
    resolvedAt: resolvedAtOf(f),
    sample,
    summary: f.summary ?? '',
    projectKey: f.project?.key ?? issueKey.split('-')[0],
    issueLinks: f.issuelinks ?? [],
  };
}
