// Atlassian's privacy rules: an app that stores account ids reports them regularly and forgets closed accounts.

/**
 * @param {{stored:()=>Promise<{accountId:string, updatedAt:string}[]>, report:(accounts:object[])=>Promise<{accountId:string, status:string}[]>,
 *          erase:(accountId:string)=>Promise<void>, getQaLeads:()=>Promise<string[]>, saveQaLeads:(ids:string[])=>Promise<void>, now?:()=>Date}} d
 * @returns {Promise<{reported:number, erased:number}>}
 */
export async function syncAccounts(d) {
  const leads = await d.getQaLeads();
  const now = (d.now?.() ?? new Date()).toISOString();
  const accounts = new Map((await d.stored()).map((a) => [a.accountId, a.updatedAt]));
  for (const id of leads) accounts.set(id, now);
  if (!accounts.size) return { reported: 0, erased: 0 };
  // "updated" needs no action: the app keeps no names or e-mail addresses, only ids.
  const updates = await d.report([...accounts].map(([accountId, updatedAt]) => ({ accountId, updatedAt })));
  const closed = updates.filter((u) => u.status === 'closed').map((u) => u.accountId);
  for (const id of closed) await d.erase(id);
  if (leads.some((id) => closed.includes(id))) await d.saveQaLeads(leads.filter((id) => !closed.includes(id)));
  return { reported: accounts.size, erased: closed.length };
}
