/**
 * Code decides; the model only answers narrow questions (SubQ guidance).
 * @param {{pContradicts:number, pFalseFix:number}} p
 * @param {{flagAt?:number, reviewAt?:number}} [thresholds]
 * @returns {'flag'|'review'|'pass'}
 */
export function decideOutcome({ pContradicts, pFalseFix }, { flagAt = 0.8, reviewAt = 0.2 } = {}) {
  const p = Math.max(pContradicts ?? 0, pFalseFix ?? 0);
  if (p >= flagAt) return 'flag';
  if (p >= reviewAt) return 'review';
  return 'pass';
}

/**
 * Which source the coaching card should cite.
 * @param {object} answers Snap answers
 * @returns {{kind:'article'|'bug'|null, id:string|null}}
 */
export function pickCitation(answers) {
  const pk = Number(answers?.contradicts_kb?.noul ?? 0);
  const pf = Number(answers?.false_fix_claim?.noul ?? 0);
  const bugChoice = answers?.cited_bug?.choice;
  const articleChoice = answers?.cited_article?.choice;
  if (pf > pk && bugChoice && bugChoice !== 'none') return { kind: 'bug', id: bugChoice };
  if (articleChoice && articleChoice !== 'none') return { kind: 'article', id: articleChoice };
  if (bugChoice && bugChoice !== 'none') return { kind: 'bug', id: bugChoice };
  return { kind: null, id: null };
}
