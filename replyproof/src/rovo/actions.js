import { canSeeCard, forReader } from '../core/visibility.js';
import { buildDashboard, sinceIso, windowDays } from '../core/dashboard.js';
import { MEANING } from '../core/article-findings.js';

const PRIVATE = 'QA results are private to the agent and QA leads.';
const NO_ACCESS = "You don't have access to this project.";
const NO_PROJECT = 'No service project is set up in ReplyProof yet.';

const ADVICE = {
  flag: 'Do not send this yet: it contradicts a source.',
  review: 'Check this before sending: it may contradict a source.',
  pass: 'Good to send: the source below confirms it.',
  no_evidence: 'No proof found: nothing contradicts it, but not everything in it has a source. Say so; do not call it correct.',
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
 *          roles:(accountId:string, projectKey:string, ticketKey?:string)=>Promise<{isAdmin:boolean,isQaLead:boolean,canBrowse:boolean}>,
 *          siteUrl?:()=>Promise<string|null>}} d siteUrl: the site's address, for links that are stored without it
 */
export function createActions(d) {
  // An agent that gets a link without the site's address may complete it with a made-up one (seen live).
  const linkOf = async (link) => (link?.startsWith('/') ? `${(await d.siteUrl?.()) ?? ''}${link}` : link ?? null);
  /** The evidence of a result as Rovo and MCP clients get it: what was said, what the source says, real links only. */
  async function evidence(outcome, card) {
    const { headline, said, correct, link, outdated, note, backedBy } = card ?? {};
    if (outcome === 'no_evidence') {
      return {
        ...(said ? { noSourceFor: said } : {}), ...(note ? { note } : {}),
        ...(backedBy ? { restBackedBy: { title: backedBy.title, link: await linkOf(backedBy.link) } } : {}),
      };
    }
    if (!headline) return note ? { note } : {};
    return { headline, youWrote: said, sourceSays: correct, source: await linkOf(link), ...(outdated ? { wasTrueUntil: outdated.until } : {}) };
  }

  /** Roles for a project the caller must be able to browse, or an error. */
  async function access(projectKey, accountId) {
    if (!projectKey) return { error: NO_PROJECT };
    const roles = await d.roles(accountId, projectKey);
    return roles.canBrowse ? { roles } : { error: NO_ACCESS };
  }
  /** Can the caller open this issue? For linked bugs, which can live in another project. */
  const canOpen = (accountId) => async (issueKey) => (await d.roles(accountId, null, issueKey)).canBrowse;

  return {
    async getTicketGrade({ ticketKey }, { accountId }) {
      const grade = await d.getGrade(ticketKey);
      const roles = grade ? await d.roles(accountId, grade.projectKey, grade.ticketKey) : null;
      // Same answer for "not graded" and "a project you cannot open", so nothing leaks about hidden tickets.
      if (!roles?.canBrowse) return { error: `${ticketKey} has no QA result you can see.` };
      if (!canSeeCard(accountId, grade, roles)) return { error: PRIVATE };
      const [{ card }] = await forReader([grade], canOpen(accountId));
      const found = await evidence(grade.outcome, card);
      return {
        ticketKey,
        outcome: grade.outcome,
        confidence: Math.max(grade.pContradicts ?? 0, grade.pFalseFix ?? 0),
        ...(grade.outcome === 'pass' ? { proof: found } : { coaching: found }),
        gradedAt: grade.gradedAt,
      };
    },

    /** Checks a reply that has not been sent yet. The advice is fixed text; the facts come from the sources. */
    async checkReply({ ticketKey, reply }, { accountId }) {
      const r = await d.checkBeforeSending({ ticketKey, reply }, accountId);
      if (!r.ok) return { error: r.error };
      const { headline, ...found } = await evidence(r.outcome, r.card);
      return { advice: ADVICE[r.outcome], confidence: r.confidence, ...(r.outcome === 'flag' || r.outcome === 'review' ? { problem: headline } : {}), ...found };
    },

    async listFlags({ projectKey }, { accountId }) {
      const { roles, error } = await access(projectKey, accountId);
      if (error) return { error };
      const own = (await d.listGrades({ projectKey, outcome: 'flag', limit: 50 })).filter((g) => canSeeCard(accountId, g, roles));
      return {
        flags: (await forReader(own, canOpen(accountId)))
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
