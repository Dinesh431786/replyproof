import { SNAP_MODEL } from '../subq/client.js';
import { SAMPLE_AGENT, TicketGoneError } from '../jira/tickets.js';
import { checkReply } from './check-reply.js';
import { MAX_ATTEMPTS } from './sweep.js';

/** Outcomes that are not a result yet: the same resolution is checked again. */
const UNFINISHED = new Set(['error', 'deferred']);

/**
 * Grades one resolved ticket. Every dependency is injected so the flow is unit-testable.
 * (opts.force: a QA lead's "Check again" grades this resolution again even if already graded)
 * @param {string} issueKey
 * @param {{settings:Function, fetchConversation:Function, fetchLinkedBugs:Function, searchKb:Function,
 *          budget:Function, snap:Function, saveGrade:Function, publish:Function, now:()=>Date,
 *          getGrade?:(key:string)=>Promise<object|null>}} d
 */
export async function gradeTicket(issueKey, d, { force = false } = {}) {
  const settings = await d.settings();
  let convo;
  try {
    convo = await d.fetchConversation(issueKey);
  } catch (e) {
    if (e instanceof TicketGoneError) return { ticketKey: issueKey, outcome: 'skipped_gone' };
    throw e;
  }
  // Retries can outlive the settings: an admin may have removed this project since.
  if (!settings.projects.includes(convo.projectKey)) return { ticketKey: issueKey, outcome: 'skipped_not_selected' };
  // Jira fires "updated" for every status change; only resolved tickets are graded.
  if (!convo.resolvedAt) return { ticketKey: issueKey, outcome: 'skipped_unresolved' };
  // The trigger and the hourly sweep can both queue the same resolution; grade (and pay for) it once.
  const previous = d.getGrade ? await d.getGrade(issueKey) : null;
  const sameResolution = previous?.resolvedAt === convo.resolvedAt;
  if (!force && sameResolution && !UNFINISHED.has(previous.outcome)) {
    return { ticketKey: issueKey, outcome: 'skipped_already_graded' };
  }
  const agentIds = convo.turns.filter((t) => t.from === 'support_agent').map((t) => t.agentId).filter(Boolean);
  const base = {
    ticketKey: issueKey,
    projectKey: convo.projectKey,
    agentId: agentIds.at(-1) ?? null, // whoever answered last, unless a finding names someone else
    sampleLabel: convo.sample?.label ?? null,
    resolvedAt: convo.resolvedAt,
    gradedAt: d.now().toISOString(),
    model: SNAP_MODEL,
    pContradicts: null, pFalseFix: null, citeKind: null, citeId: null, cause: null, inputTokens: null, card: null,
  };
  const finish = async ({ agentId, ...fields }) => {
    const author = agentId ?? base.agentId;
    const grade = { ...base, ...fields, agentId: author, sampleAgent: convo.sample ? author?.replace(SAMPLE_AGENT, '') ?? 'none' : null };
    await d.saveGrade(grade);
    // Realtime channels are readable by every user of the site, so the event says only which project changed.
    try { await d.publish({ projectKey: grade.projectKey }); } catch { /* live updates are best-effort */ }
    return grade;
  };

  if (!convo.turns.some((t) => t.from === 'support_agent')) return finish({ outcome: 'skipped_no_agent_reply' });
  if (!settings.externalAi) return finish({ outcome: 'manual_review' });
  try {
    return await finish(await checkReply({ ...convo, issueKey }, settings, d));
  } catch (e) {
    if (e?.name !== 'SubqError' && e?.status === undefined) throw e; // a bug or a storage failure, not an AI answer
    return recordFailure(e, sameResolution && previous.outcome === 'error' ? previous.attempts ?? 0 : 0, finish);
  }
}

/** 429, 5xx and network failures may pass on retry; any other 4xx means this request will keep failing. */
async function recordFailure(e, earlierAttempts, finish) {
  const status = e.status ?? 0;
  const errorKind = status >= 400 && status < 500 && status !== 429 ? 'permanent' : 'transient';
  const attempts = earlierAttempts + 1;
  const note = errorKind === 'permanent'
    ? 'This reply could not be checked automatically: the AI service rejected the request. A QA lead can review it, or use Check again.'
    : attempts < MAX_ATTEMPTS
      ? 'This reply could not be checked automatically yet (the AI service was unavailable). ReplyProof retries within the hour.'
      : `This reply could not be checked automatically after ${attempts} tries, so ReplyProof will not retry. A QA lead can review it, or use Check again.`;
  const grade = await finish({ outcome: 'error', errorKind, attempts, card: { note } });
  return { ...grade, errorDetail: String(e.message ?? e).slice(0, 300), errorStatus: status || null }; // for the log only
}
