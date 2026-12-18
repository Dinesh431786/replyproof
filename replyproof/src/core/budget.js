/**
 * Soft daily cap on AI checks per site. A check is one reply; it takes one to three AI requests.
 * Not atomic: concurrent consumers can overshoot by a few calls, which is acceptable.
 * @param {{get:(k:string)=>Promise<any>, set:(k:string, v:any)=>Promise<void>}} store
 * @param {string} dateKey e.g. '2026-12-09'
 * @param {number} cap
 * @returns {Promise<{allowed:boolean, used:number}>}
 */
export async function consumeBudget(store, dateKey, cap) {
  const key = `budget:${dateKey}`;
  const used = Number((await store.get(key)) ?? 0);
  if (used >= cap) return { allowed: false, used };
  await store.set(key, used + 1);
  return { allowed: true, used: used + 1 };
}
