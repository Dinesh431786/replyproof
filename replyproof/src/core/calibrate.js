// "Calibrate to your team": from QA leads' Agree/Disagree on ReplyProof's decisions, find the flag threshold that
// would have matched the team's judgement best. Uses only this site's reviews, so it improves as the team reviews.

export const MIN_REVIEWS = 20;
const CANDIDATES = [0.5, 0.55, 0.6, 0.65, 0.7, 0.75, 0.8, 0.85, 0.9, 0.95];

/** The true answer a review gives: was the reply really wrong? (null when the review cannot tell) */
function reallyWrong({ outcome, verdict }) {
  if (outcome === 'flag') return verdict === 'agree';
  if (outcome === 'pass') return verdict === 'disagree';
  return null; // "needs a QA look", errors and skips carry no flag/pass decision
}

/**
 * @param {{outcome:string, pContradicts:number|null, pFalseFix:number|null, verdict:'agree'|'disagree'}[]} reviews
 * @param {number} currentFlagAt
 * @returns {{ready:false, reviewed:number, needed:number} |
 *           {ready:true, reviewed:number, current:{threshold:number, agreement:number}, suggested:{threshold:number, agreement:number}}}
 */
export function suggestThreshold(reviews, currentFlagAt) {
  const rows = reviews
    .map((r) => ({ wrong: reallyWrong(r), p: Math.max(Number(r.pContradicts ?? NaN), Number(r.pFalseFix ?? NaN)) }))
    .filter((r) => r.wrong !== null && Number.isFinite(r.p));
  if (rows.length < MIN_REVIEWS) return { ready: false, reviewed: rows.length, needed: MIN_REVIEWS };
  const agreement = (t) => rows.filter((r) => (r.p >= t) === r.wrong).length / rows.length;
  const current = { threshold: currentFlagAt, agreement: agreement(currentFlagAt) };
  let suggested = current;
  for (const t of CANDIDATES) {
    const a = agreement(t);
    // Strictly better only, and the lower threshold wins a tie (it catches more wrong answers).
    if (a > suggested.agreement + 1e-9) suggested = { threshold: t, agreement: a };
  }
  return { ready: true, reviewed: rows.length, current, suggested };
}
