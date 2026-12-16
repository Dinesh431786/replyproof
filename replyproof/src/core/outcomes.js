// How each outcome is shown, in one place for the ticket panel, the settings page and the dashboard.
// appearance: UI Kit Lozenge appearance.
export const OUTCOMES = {
  flag: { appearance: 'removed', label: 'Needs coaching' },
  review: { appearance: 'moved', label: 'Needs a QA look' },
  pass: { appearance: 'success', label: 'Looks right' },
  no_evidence: { appearance: 'default', label: 'Nothing to check against' },
  deferred: { appearance: 'default', label: 'Waiting for AI budget' },
  manual_review: { appearance: 'default', label: 'Manual review (AI is off)' },
  error: { appearance: 'moved', label: 'Not checked' },
  skipped_no_agent_reply: { appearance: 'default', label: 'No agent reply' },
};
export const outcomeOf = (key) => OUTCOMES[key] ?? { appearance: 'default', label: String(key ?? '') };

/** The AI's confidence in a finding, as a whole percentage. */
export const confidenceOf = (g) => Math.round(Math.max(g?.pContradicts ?? 0, g?.pFalseFix ?? 0) * 100);

const PARTS = [
  ['noEvidence', 'had no article or bug to check against'],
  ['deferred', 'are waiting for AI budget'],
  ['error', 'could not be checked yet'],
  ['manualReview', 'are for manual review (AI is off)'],
  ['skipped', 'had no agent reply'],
];

/** One line about resolved tickets that have no verdict, or null. @param {Record<string,number>} counts */
export function notCheckedText(counts) {
  const parts = PARTS.filter(([k]) => counts?.[k]).map(([k, text]) => `${counts[k]} ${text}`);
  return parts.length ? `Not in these numbers: ${parts.join(', ')}.` : null;
}

/** SubQ Snap's list price; output is free (https://subq.ai/snap, checked 2026-12-16). */
export const USD_PER_MILLION_INPUT_TOKENS = 0.04;

/** What the AI checks of a month amounted to, for the admin's cost question. */
export function usageText({ checks = 0, inputTokens = 0 }) {
  if (!checks) return 'No replies checked by AI this month yet';
  const usd = (inputTokens * USD_PER_MILLION_INPUT_TOKENS) / 1e6;
  const tokens = inputTokens >= 1e6 ? `${(inputTokens / 1e6).toFixed(1)}M` : `${Math.round(inputTokens / 1000)}k`;
  const cost = usd < 0.01 ? 'less than $0.01' : `about $${usd.toFixed(2)}`;
  return `${checks.toLocaleString('en-US')} replies checked by AI this month · ${tokens} input tokens · ${cost} at SubQ's list price`;
}

/** Forge SQL holds 1 GiB per site; a result with its quotes takes about 1.5 KB including indexes. */
const RESULTS_PER_SITE = 700000;
/** How full the app's storage is, with what to do about it once that matters. */
export function storageText(results = 0) {
  const share = (results / RESULTS_PER_SITE) * 100;
  const used = share < 1 ? 'less than 1%' : `about ${Math.round(share)}%`;
  return `${results.toLocaleString('en-US')} results stored, ${used} of the space${share >= 70 ? '. Keep results for fewer days to free space' : ''}`;
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
/** "2026-11-03…" -> "3 Nov 2026" (the same for every reader, whatever their locale) */
export function day(iso) {
  const [y, m, d] = String(iso ?? '').slice(0, 10).split('-').map(Number);
  return y && m && d ? `${d} ${MONTHS[m - 1]} ${y}` : '';
}

/** Why replies were wrong, as chart rows (largest first). @param {{kind:string|null, cause:string|null, n:number}[]} reasons */
export function reasonRows(reasons) {
  const label = ({ kind, cause }) => (kind === 'bug' ? 'Said a bug was fixed' : cause === 'outdated' ? 'Used an old version of an article' : 'Contradicted an article');
  const rows = new Map();
  for (const r of reasons ?? []) rows.set(label(r), (rows.get(label(r)) ?? 0) + Number(r.n));
  return [...rows].map(([reason, replies]) => ({ reason, replies })).sort((a, b) => b.replies - a.replies);
}
