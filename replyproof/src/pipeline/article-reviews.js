import { contradictedArticles, distinctAgents, MIN_AGENTS } from '../core/article-findings.js';

/** Why several agents contradict one article: {finding, evidence}, or finding null when nothing connects them. */
async function diagnose(flags, sameAnswer) {
  const outdated = flags.filter((f) => f.cause === 'outdated');
  if (distinctAgents(outdated) >= MIN_AGENTS) return { finding: 'changed', evidence: outdated };
  const others = flags.filter((f) => f.cause !== 'outdated');
  if (distinctAgents(others) >= MIN_AGENTS) {
    const group = await sameAnswer(others.map((f) => ({ ticketKey: f.ticketKey, agent: f.sampleAgent ?? f.agentId, said: f.card?.said ?? '' })));
    const evidence = others.filter((f) => group.some((s) => s.ticketKey === f.ticketKey));
    if (distinctAgents(evidence) >= MIN_AGENTS) return { finding: 'disputed', evidence };
  }
  return { finding: null, evidence: [] };
}

/**
 * Looks into every article that 3 or more different agents contradicted in 14 days and opens one task when there is
 * a shared cause (see core/article-findings.js). While that task is open, nothing new is created; once it is done,
 * only answers given after it count.
 * @param {string} projectKey
 * @param {{flags:(projectKey:string)=>Promise<object[]>, known:(projectKey:string)=>Promise<{pageId:string,taskKey:string|null,finding:string|null}[]>,
 *          taskDoneAt:(taskKey:string)=>Promise<string|null|undefined>, sameAnswer:(statements:object[])=>Promise<object[]>,
 *          createTask:(projectKey:string, article:{pageId:string,title:string,finding:string,evidence:object[]})=>Promise<string|null>,
 *          save:Function, now?:()=>Date}} d
 *   taskDoneAt: when the task was finished; null while it is open; undefined when it no longer exists
 * @returns {Promise<{flagged:number, created:number}>} flagged: articles with a shared cause
 */
export async function reviewArticles(projectKey, d) {
  const now = d.now?.() ?? new Date();
  const reviews = new Map((await d.known(projectKey)).map((r) => [r.pageId, r]));
  const out = { flagged: 0, created: 0 };
  for (const { pageId, title, flags } of contradictedArticles(await d.flags(projectKey), { now })) {
    const known = reviews.get(pageId);
    const doneAt = known?.taskKey ? await d.taskDoneAt(known.taskKey) : undefined;
    const open = doneAt === null;
    const { finding, evidence } = open
      ? { finding: known.finding, evidence: [] } // already being worked on
      : await diagnose(doneAt ? flags.filter((f) => Date.parse(f.gradedAt) > Date.parse(doneAt)) : flags, d.sameAnswer);
    if (finding) out.flagged += 1;
    const taskKey = finding && !open ? await d.createTask(projectKey, { pageId, title, finding, evidence }) : null;
    if (taskKey) out.created += 1;
    await d.save({ projectKey, pageId, title, contradictions: flags.length, distinctAgents: distinctAgents(flags), taskKey, finding: finding ?? (doneAt ? known.finding : null) });
  }
  return out;
}
