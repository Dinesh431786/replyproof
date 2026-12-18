import { agentStatements, buildState } from '../core/state.js';
import { proofQuestions, snapQuestions } from '../core/questions.js';
import { decideOutcome, pickCitation } from '../core/decide.js';
import { buildCoachingCard, buildProof, buildUnproven } from '../core/coaching.js';

export const NO_EVIDENCE_NOTE = 'No knowledge article or linked bug covers this ticket, so there was nothing to check the reply against.';

/**
 * Checks agent messages against the team's articles and the linked bugs.
 * Reads the evidence first: without any, there is nothing to check, so no AI call and no budget is spent.
 * @param {{turns:{from:string,text:string,agentId?:string|null}[], summary:string, issueKey:string, issueLinks?:object[]}} convo
 * @param {{spaces:string[], flagAt:number, reviewAt:number}} settings
 * @param {{fetchLinkedBugs:Function, searchKb:Function, budget:()=>Promise<{allowed:boolean}>, snap:Function,
 *          matchesOlderVersion?:(f:{said:string,pageId:string})=>Promise<{version:number,until:string}|null>}} d
 * @returns {Promise<{outcome:'flag'|'review'|'pass'|'no_evidence'|'deferred', card:object|null, agentId?:string|null}>}
 *   plus the probabilities, citation, cause and tokens once the AI has answered; AI failures are thrown
 */
export async function checkReply({ turns, summary, issueKey, issueLinks }, settings, d) {
  const firstCustomer = turns.find((t) => t.from === 'customer')?.text ?? '';
  const [bugs, kbPages] = await Promise.all([
    d.fetchLinkedBugs(issueKey, issueLinks),
    // Search by what the customer asked and by what the agent claimed; excerpt long articles around both.
    d.searchKb({
      spaces: settings.spaces,
      text: `${summary} ${firstCustomer}`,
      focus: turns.filter((t) => t.from === 'support_agent').map((t) => t.text).join(' ').slice(0, 4000),
    }),
  ]);
  if (!kbPages.length && !bugs.length) return { outcome: 'no_evidence', card: { note: NO_EVIDENCE_NOTE } };
  if (!(await d.budget()).allowed) return { outcome: 'deferred', card: null };

  const statements = agentStatements(turns);
  const state = buildState({ kbPages, bugs, turns });
  const { answers = {}, usage } = await d.snap({ state, questions: snapQuestions({ kbPages, bugs, statements }) });
  // A question without evidence was not asked; its probability is 0.
  const pContradicts = kbPages.length ? Number(answers.contradicts_kb?.noul ?? 0) : 0;
  const pFalseFix = bugs.length ? Number(answers.false_fix_claim?.noul ?? 0) : 0;
  const outcome = decideOutcome({ pContradicts, pFalseFix }, settings);
  const result = { outcome, pContradicts, pFalseFix, citeKind: null, citeId: null, cause: null, inputTokens: usage?.input_tokens ?? null, card: null, agentId: null };
  if (outcome === 'pass') return { ...result, ...await findProof({ state, kbPages, bugs, turns, statements, usage }, d) };

  const cite = pickCitation({ ...answers, contradicts_kb: { noul: pContradicts } });
  const statement = statements.find((x) => x.id === answers.cited_statement?.choice) ?? null;
  const { card, agentId } = buildCoachingCard({ grade: { citeKind: cite.kind, citeId: cite.id, outcome }, kbPages, bugs, turns, statement });
  // Was it right until the article changed? Best effort: without an answer the card simply does not say so.
  const older = cite.kind === 'article' && d.matchesOlderVersion
    ? await d.matchesOlderVersion({ said: card.said, pageId: cite.id }).catch(() => null) : null;
  return { ...result, citeKind: cite.kind, citeId: cite.id, agentId, cause: older ? 'outdated' : null, card: older ? { ...card, outdated: older } : card };
}

/**
 * How sure the AI must be to name a sentence that no source says. Invented promises score above this (90 of 92);
 * borderline remarks in right replies mostly score 0.5 to 0.7 (measured 2026-12-16, research/qa-eval).
 */
const SURE_UNPROVEN = 0.7;

/**
 * "Not contradicted" is no proof: the right article may not exist, or one sentence may be made up. Only a reply whose
 * facts all have a source is a pass.
 */
async function findProof({ state, kbPages, bugs, turns, statements, usage }, d) {
  const second = await d.snap({ state, questions: proofQuestions({ kbPages, bugs, statements }) });
  const { confirmed_by: source, unproven_statement: unproven } = second.answers ?? {};
  const inputTokens = (usage?.input_tokens ?? 0) + (second.usage?.input_tokens ?? 0) || null;
  const proof = buildProof(source?.choice, { kbPages, bugs, turns });
  const isSure = (unproven?.probabilities?.[unproven.choice] ?? 1) >= SURE_UNPROVEN;
  const statement = isSure ? statements.find((s) => s.id === unproven?.choice) ?? null : null;
  if (proof && !statement) return { inputTokens, ...proof };
  return { inputTokens, outcome: 'no_evidence', ...buildUnproven(statement, proof, turns) };
}

/** Earlier agent messages in a draft check: context for the AI, not what is being judged. */
const EARLIER = 'earlier_message_from_support';

/**
 * "Check before you send": checks a reply that has not been sent. Only the draft is judged; nothing is stored.
 * @param {{turns:object[], summary:string, issueKey:string, issueLinks?:object[]}} convo the ticket so far
 * @param {string} draft
 */
export function checkDraft(convo, draft, settings, d) {
  const earlier = convo.turns.map((t) => (t.from === 'support_agent' ? { ...t, from: EARLIER } : t));
  return checkReply({ ...convo, turns: [...earlier, { from: 'support_agent', text: draft, agentId: null }] }, settings, d);
}
