// Workflow walking: some workflows (e.g. Customer Service Management) need several steps to reach "done".

const GOOD_DONE = /resolve|done|close|complete|fixed/i;
const BAD_DONE = /cancel|reject|decline|won'?t|duplicate/i;

/**
 * Picks the next transition towards a status category, never revisiting a status.
 * @param {{id:string,name:string,to:{name:string,statusCategory:{key:string}}}[]} transitions
 * @param {'new'|'indeterminate'|'done'} target
 * @param {Set<string>} visited status names already passed through
 * @returns {object|null}
 */
export function chooseTransition(transitions, target, visited) {
  const fresh = (transitions ?? []).filter((t) => !visited.has(t.to?.name));
  const direct = fresh.filter((t) => t.to?.statusCategory?.key === target);
  if (direct.length) {
    if (target !== 'done') return direct[0];
    return direct.find((t) => GOOD_DONE.test(`${t.name} ${t.to.name}`) && !BAD_DONE.test(`${t.name} ${t.to.name}`))
      ?? direct.find((t) => !BAD_DONE.test(`${t.name} ${t.to.name}`))
      ?? direct[0];
  }
  if (target === 'new') return null;
  return fresh.find((t) => t.to?.statusCategory?.key === 'indeterminate') ?? null;
}

/**
 * Does this issue change resolve the ticket? Decided from the changelog alone (never by re-reading the
 * issue, which by then may already show the final status of a multi-step walk), so each resolution
 * queues exactly one grading job.
 * @param {{field:string, to?:string|null, toString?:string|null}[]|undefined} items changelog items
 * @param {(statusId:string)=>Promise<string|undefined>} statusCategoryOf status id -> 'new'|'indeterminate'|'done'
 */
export async function isResolvingChange(items, statusCategoryOf) {
  const list = items ?? [];
  if (list.some((i) => i.field === 'resolution' && (i.to || i.toString))) return true;
  const status = list.find((i) => i.field === 'status' && i.to);
  return status ? (await statusCategoryOf(String(status.to))) === 'done' : false;
}
