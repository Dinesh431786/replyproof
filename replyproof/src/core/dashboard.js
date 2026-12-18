// Team-level QA dashboard data. Deliberately has no per-agent ranking (anti-goal: surveillance).
// Totals come from SQL aggregates (correct at any desk size); only the short ticket lists are rows.

const byNewest = (a, b) => new Date(b.gradedAt) - new Date(a.gradedAt);
const row = (g, text) => ({ ticketKey: g.ticketKey, headline: text ?? '', gradedAt: g.gradedAt });
const rows = (grades, textOf) => [...(grades ?? [])].sort(byNewest).map((g) => row(g, textOf(g.card)));
const headline = (card) => card?.headline;

/** Dashboard and team-trend windows, in days. */
export const WINDOWS = [7, 30, 90];
export const DEFAULT_WINDOW = 30;
/** @returns {number} a supported number of days (1..365), defaulting to 30 */
export function windowDays(days) {
  const n = Number.parseInt(days, 10);
  return Number.isInteger(n) && n > 0 ? Math.min(n, 365) : DEFAULT_WINDOW;
}
export const sinceIso = (days, now = Date.now()) => new Date(now - windowDays(days) * 86400000).toISOString();

/**
 * @param {{counts:Record<string,number>, topArticles:{pageId:string,title:string,contradictions:number,distinctAgents:number}[],
 *          flags:object[], reviews:object[], gaps?:object[], calibration:{agree:number,disagree:number,rate:number|null}}} input
 *   counts: outcome -> number in the window, team-wide. flags/reviews/gaps: the newest results of that outcome which the
 *   reader may see (see visibility.js). gaps: replies with a sentence that no source says.
 */
export function buildDashboard({ counts, topArticles, flags, reviews, gaps, calibration }) {
  const n = (outcome) => Number(counts?.[outcome] ?? 0);
  return {
    counts: {
      // "Checked" is what has a verdict, so it equals the sum of the chart.
      graded: n('flag') + n('review') + n('pass') + n('no_evidence'),
      flag: n('flag'), review: n('review'), pass: n('pass'),
      noEvidence: n('no_evidence'), deferred: n('deferred'), error: n('error'), manualReview: n('manual_review'), skipped: n('skipped_no_agent_reply'),
    },
    recentFlags: rows(flags, headline),
    reviewQueue: rows(reviews, headline),
    // What customers were told and no article says: the articles to write next.
    knowledgeGaps: rows((gaps ?? []).filter((g) => g.card?.said), (card) => `“${card.said}”`).slice(0, 10),
    topArticles: (topArticles ?? []).slice(0, 5),
    calibration,
  };
}
