// Team-level QA dashboard data. Deliberately has no per-agent ranking (anti-goal: surveillance).
// Totals come from SQL aggregates (correct at any desk size); only the short ticket lists are rows.

const byNewest = (a, b) => new Date(b.gradedAt) - new Date(a.gradedAt);
const brief = (g) => ({ ticketKey: g.ticketKey, headline: g.card?.headline ?? '', gradedAt: g.gradedAt });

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
 *          flags:object[], reviews:object[], calibration:{agree:number,disagree:number,rate:number|null},
 *          canSee?:(grade:object)=>boolean}} input
 *   counts: outcome -> number in the window; flags/reviews: newest rows of that outcome (any window).
 *   canSee filters the ticket lists only (coaching is private, see canSeeCard); totals stay team-wide.
 */
export function buildDashboard({ counts, topArticles, flags, reviews, calibration, canSee = () => true }) {
  const n = (outcome) => Number(counts?.[outcome] ?? 0);
  return {
    counts: {
      // "Checked" is what the AI decided on, so it equals coaching + QA look + right.
      graded: n('flag') + n('review') + n('pass'),
      flag: n('flag'), review: n('review'), pass: n('pass'),
      noEvidence: n('no_evidence'), deferred: n('deferred'), error: n('error'), manualReview: n('manual_review'), skipped: n('skipped_no_agent_reply'),
    },
    recentFlags: (flags ?? []).filter(canSee).sort(byNewest).slice(0, 10).map(brief),
    reviewQueue: (reviews ?? []).filter(canSee).sort(byNewest).slice(0, 20).map(brief),
    topArticles: (topArticles ?? []).slice(0, 5),
    calibration,
  };
}
