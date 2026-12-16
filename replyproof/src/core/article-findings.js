// What it means when several different agents contradict the same article. Counting heads is not enough:
//   changed:  they all say what an earlier version said -> the article is right, the team missed the change
//   disputed: they all give the same different answer   -> the article itself is probably wrong or unclear
//   (none):   their mistakes have nothing in common     -> private coaching, no task
export const MIN_AGENTS = 3;
export const WINDOW_DAYS = 14;

const agentOf = (g) => g.sampleAgent ?? g.agentId;
/** @param {object[]} grades @returns {number} */
export const distinctAgents = (grades) => new Set(grades.map(agentOf).filter(Boolean)).size;

/**
 * Flagged grades of the window by contradicted article, for articles with enough different agents to look into.
 * @param {{ticketKey:string, agentId:string|null, sampleAgent:string|null, citeKind:string|null, citeId:string|null,
 *          outcome:string, cause?:string|null, gradedAt:string, card?:{sourceTitle?:string, said?:string}}[]} grades
 * @param {{now?:Date}} [opts]
 * @returns {{pageId:string, title:string, flags:object[]}[]} most contradicted first
 */
export function contradictedArticles(grades, { now = new Date() } = {}) {
  const cutoff = now.getTime() - WINDOW_DAYS * 86400000;
  const byPage = new Map();
  for (const g of grades) {
    if (g.outcome !== 'flag' || g.citeKind !== 'article' || !g.citeId || Date.parse(g.gradedAt) < cutoff) continue;
    byPage.set(g.citeId, [...(byPage.get(g.citeId) ?? []), g]);
  }
  return [...byPage.entries()]
    .filter(([, flags]) => distinctAgents(flags) >= MIN_AGENTS)
    .map(([pageId, flags]) => ({ pageId, title: flags[0].card?.sourceTitle ?? pageId, flags }))
    .sort((a, b) => b.flags.length - a.flags.length);
}

const TASKS = {
  changed: {
    title: (t) => `Tell the team: ${t} has changed`,
    body: (n, replies) => `${n} different agents still give the answer from an earlier version of this article (${replies} replies in the last ${WINDOW_DAYS} days).\n\nThe article is right; the team missed the change. Announce it, for example in the team channel or stand-up.`,
  },
  disputed: {
    title: (t) => `Review KB article: ${t}`,
    body: (n, replies) => `${n} different agents give customers the same answer, and it contradicts this article (${replies} replies in the last ${WINDOW_DAYS} days).\n\nWhen several people independently agree on something else, the article may be wrong or unclear. Check which of the two is right.`,
  },
};

/** @param {'changed'|'disputed'} finding */
export const taskFor = (finding, title, evidence) => ({
  summary: TASKS[finding].title(title).slice(0, 250),
  description: `${TASKS[finding].body(distinctAgents(evidence), evidence.length)}\n\nTickets: ${evidence.slice(0, 50).map((g) => g.ticketKey).join(', ')}\n\nCreated by ReplyProof.`,
});
export const isFindingTaskTitle = (summary, articlePrefix) => Object.values(TASKS).some((t) => String(summary ?? '').startsWith(t.title(articlePrefix).split(articlePrefix)[0] + articlePrefix));

/** How a finding reads on the dashboard and in Rovo. */
export const MEANING = {
  changed: 'Article changed: tell the team',
  disputed: 'Article may be wrong: check it',
  none: 'Separate mistakes: coaching',
};
