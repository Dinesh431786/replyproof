import { canSeeCard } from '../core/visibility.js';
import { buildDashboard, sinceIso, windowDays } from '../core/dashboard.js';
import { MEANING } from '../core/article-findings.js';

const PRIVATE = 'QA results are private to the agent and QA leads.';
const NO_ACCESS = "You don't have access to this project.";
const NO_PROJECT = 'No service project is set up in ReplyProof yet.';

const ADVICE = {
  flag: 'Do not send this yet: it contradicts a source.',
  review: 'Check this before sending: it may contradict a source.',
  pass: 'Nothing in this reply contradicts the knowledge base or the linked bugs.',
  no_evidence: 'There is no article or linked bug to check this reply against.',
};

/**
 * Who is calling an action. The platform-signed principal comes first: an MCP client controls the tool
 * arguments, so a "context" inside the payload must never override it. Rovo puts the user in payload.context.
 * @returns {{accountId: string|null}}
 */
export function callerOf(payload, context) {
  return { accountId: context?.principal?.accountId ?? payload?.context?.accountId ?? context?.accountId ?? null };
}

/**
 * GET actions shared by the Rovo "QA Coach" agent and the MCP server.
 * Permissions always come from context.accountId (never from model-provided inputs), and roles are
 * checked for the project in question (administering some other project grants nothing here).
 * @param {{getGrade:Function, listGrades:Function, calibration:Function, listArticleReviews:(projectKey:string)=>Promise<object[]>,
 *          outcomeCounts:(projectKey:string, sinceIso:string)=>Promise<object>, topArticles:(projectKey:string, sinceIso:string)=>Promise<object[]>,
 *          checkBeforeSending:(input:{ticketKey:string,reply:string}, accountId:string|null)=>Promise<object>,
 *          roles:(accountId:string, projectKey:string, ticketKey?:string)=>Promise<{isAdmin:boolean,isQaLead:boolean,canBrowse:boolean}>}} d
 */
export function createActions(d) {
  /** Roles for a project the caller must be able to browse, or an error. */
  async function access(projectKey, accountId) {
    if (!projectKey) return { error: NO_PROJECT };
    const roles = await d.roles(accountId, projectKey);
    return roles.canBrowse ? { roles } : { error: NO_ACCESS };
  }

  return {
    async getTicketGrade({ ticketKey }, { accountId }) {
      const grade = await d.getGrade(ticketKey);
      const roles = grade ? await d.roles(accountId, grade.projectKey, grade.ticketKey) : null;
      // Same answer for "not graded" and "a project you cannot open", so nothing leaks about hidden tickets.
      if (!roles?.canBrowse) return { error: `${ticketKey} has no QA result you can see.` };
      if (!canSeeCard(accountId, grade, roles)) return { error: PRIVATE };
      return {
        ticketKey,
        outcome: grade.outcome,
        confidence: Math.max(grade.pContradicts ?? 0, grade.pFalseFix ?? 0),
        coaching: grade.card ? { headline: grade.card.headline, said: grade.card.said, correct: grade.card.correct, link: grade.card.link, wasTrueUntil: grade.card.outdated?.until ?? null } : null,
        gradedAt: grade.gradedAt,
      };
    },

    /** Checks a reply that has not been sent yet. The advice is fixed text; the facts come from the sources. */
    async checkReply({ ticketKey, reply }, { accountId }) {
      const r = await d.checkBeforeSending({ ticketKey, reply }, accountId);
      if (!r.ok) return { error: r.error };
      const { headline, said, correct, link, outdated, note } = r.card ?? {};
      return {
        advice: ADVICE[r.outcome], confidence: r.confidence,
        ...(r.outcome === 'flag' || r.outcome === 'review' ? { problem: headline, youWrote: said, sourceSays: correct, source: link ?? null } : {}),
        ...(outdated ? { wasTrueUntil: outdated.until } : {}), ...(note ? { note } : {}),
      };
    },

    async listFlags({ projectKey }, { accountId }) {
      const { roles, error } = await access(projectKey, accountId);
      if (error) return { error };
      const grades = await d.listGrades({ projectKey, outcome: 'flag', limit: 50 });
      return {
        flags: grades.filter((g) => canSeeCard(accountId, g, roles))
          .map((g) => ({ ticketKey: g.ticketKey, headline: g.card?.headline ?? '', gradedAt: g.gradedAt })),
      };
    },

    async staleArticles({ projectKey }, { accountId }) {
      const { error } = await access(projectKey, accountId);
      if (error) return { error };
      return { articles: (await d.listArticleReviews(projectKey)).map(({ finding, ...a }) => ({ ...a, meaning: MEANING[finding ?? 'none'] })) };
    },

    async teamTrends({ projectKey, days }, { accountId }) {
      const { error } = await access(projectKey, accountId);
      if (error) return { error };
      const since = sinceIso(days);
      const [counts, topArticles, calibration] = await Promise.all([d.outcomeCounts(projectKey, since), d.topArticles(projectKey, since), d.calibration(projectKey)]);
      const summary = buildDashboard({ counts, topArticles, flags: [], reviews: [], calibration });
      return { days: windowDays(days), counts: summary.counts, topArticles: summary.topArticles, calibration: summary.calibration };
    },
  };
}
