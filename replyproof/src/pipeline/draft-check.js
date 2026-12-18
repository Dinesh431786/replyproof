import { checkDraft } from './check-reply.js';
import { TicketGoneError } from '../jira/tickets.js';
import { forReader } from '../core/visibility.js';

export const MAX_DRAFT = 4000;

/**
 * "Check before you send", for the ticket panel, the Rovo agent and MCP clients alike.
 * Nothing is written to the ticket and the text is not stored; only a daily count per project is kept.
 * @param {{ticketKey:string, reply:string}} input
 * @param {string|null} accountId the platform-verified caller
 * @param {{settings:Function, roles:(accountId:string|null, ticketKey:string)=>Promise<{canBrowse:boolean}>,
 *          fetchConversation:(key:string)=>Promise<object>, count:(projectKey:string, outcome:string)=>Promise<void>}} d plus what checkReply needs
 * @returns {Promise<{ok:true, outcome:string, card:object|null, confidence:number}|{ok:false, error:string}>}
 */
export async function checkBeforeSending({ ticketKey, reply }, accountId, d) {
  const refuse = (error) => ({ ok: false, error });
  const key = String(ticketKey ?? '').trim().toUpperCase();
  const draft = String(reply ?? '').trim();
  if (!/^[A-Z][A-Z0-9_]*-\d+$/.test(key)) return refuse('Give the ticket key, for example SD-12.');
  if (!draft) return refuse('Write the reply you want to check.');
  if (draft.length > MAX_DRAFT) return refuse(`Keep the reply under ${MAX_DRAFT} characters.`);
  const settings = await d.settings();
  if (!settings.externalAi) return refuse('AI checks are switched off on this site.');
  // Asked for this very ticket, so tickets with a security level stay closed too.
  if (!(await d.roles(accountId, key)).canBrowse) return refuse(`You don't have access to ${key}.`);
  try {
    const convo = await d.fetchConversation(key);
    if (!settings.projects.includes(convo.projectKey)) return refuse(`ReplyProof does not check ${convo.projectKey} yet. A Jira admin can add it in the settings.`);
    const r = await checkDraft({ ...convo, issueKey: key }, draft, settings, d);
    if (r.outcome === 'deferred') return refuse("Today's AI budget is used up. Try again tomorrow.");
    await d.count(convo.projectKey, r.outcome).catch(() => {}); // the answer matters more than the statistic
    const [{ card }] = await forReader([r], async (bugKey) => (await d.roles(accountId, bugKey)).canBrowse);
    return { ok: true, outcome: r.outcome, card, confidence: Math.max(r.pContradicts ?? 0, r.pFalseFix ?? 0) };
  } catch (e) {
    if (e instanceof TicketGoneError) return refuse(`${key} does not exist.`);
    if (e?.name === 'SubqError') return refuse('The AI service did not answer. Try again in a moment.');
    throw e;
  }
}
