// "Check recent tickets": grade tickets resolved before ReplyProof was set up, so a new customer (or a tester on a
// site full of existing tickets) sees results on day one. Newest first; bounded by the window, BACKFILL_MAX and the
// daily budget. Run again, it carries on with the next older tickets.
import { resolvedAtOf } from '../jira/tickets.js';
import { projectsInJql, searchPages } from '../jira/search.js';

export const BACKFILL_MAX = 200;
/** Search pages (100 tickets each) read per run: enough to get past the tickets already checked on a busy desk. */
export const BACKFILL_MAX_PAGES = 20;
const WINDOWS = [7, 30, 90];

/** Tickets resolved in the last N days (7, 30 or 90; nearest allowed), including Done-without-resolution. */
export function backfillJql(projects, days) {
  const n = WINDOWS.includes(Number(days)) ? Number(days) : Number(days) > 90 ? 90 : 7;
  return `project in (${projectsInJql(projects)}) AND (resolved >= -${n}d OR (statusCategory = Done AND statusCategoryChangedDate >= -${n}d)) ORDER BY statusCategoryChangedDate DESC`;
}

/**
 * @param {{projects:string[], days:number, budgetLeft:number}} input
 * @param {{jiraGet:Function, resolutionsFor:(keys:string[])=>Promise<Map<string,Set<string>>>}} d
 * @returns {Promise<{keys:string[], alreadyChecked:number, more:boolean}>} ticket keys to queue; more: there are
 *   tickets in the window this run did not get to
 */
export async function findUnchecked({ projects, days, budgetLeft }, { jiraGet, resolutionsFor }) {
  const want = Math.max(0, Math.min(budgetLeft, BACKFILL_MAX));
  const out = { keys: [], alreadyChecked: 0, more: false };
  const pages = searchPages(backfillJql(projects, days), 'resolutiondate,status,statuscategorychangedate', jiraGet, { maxPages: BACKFILL_MAX_PAGES });
  for await (const { issues, more } of pages) {
    const graded = await resolutionsFor(issues.map((i) => i.key));
    for (const issue of issues) {
      const resolvedAt = resolvedAtOf(issue.fields);
      if (!resolvedAt) continue;
      if (graded.get(issue.key)?.has(resolvedAt)) out.alreadyChecked += 1;
      else if (out.keys.length < want) out.keys.push(issue.key);
      else return { ...out, more: true };
    }
    out.more = more;
  }
  return out;
}
