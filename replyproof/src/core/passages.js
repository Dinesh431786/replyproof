// Picks the passages of a long text that are about the question, so a long article is not simply cut at the start.
// Used for the knowledge sent to the AI (paragraphs) and for the coaching card's "correct information" (sentences).

import { sentencesOf, wordsOf } from './text.js';

export { sentencesOf };

const STOP = new Set(('the and for are but not you your with this that have has was were will can from they them their our ours its into ' +
  'than then also just about which what when where who how all any each other more most some such only own same very here there').split(' '));
const ASCII_ONLY = /^[a-z0-9]+$/;
// Light stemming: "plans" ~ "plan", "refundable"/"refunded" ~ "refund".
const stem = (w) => (w.length > 3 && w.endsWith('s') ? w.slice(0, -1) : w).slice(0, 6);
// Two-letter English words say little; two-character words in other scripts are often the topic itself.
const meaningful = (w) => (ASCII_ONLY.test(w) ? w.length > 2 : w.length > 1) && !STOP.has(w);
/** The distinct word stems a text is about. */
export const termsOf = (text) => new Set(wordsOf(text).filter(meaningful).map(stem));

/**
 * @param {string[]} passages in reading order
 * @param {string} focusText what the passages should be about (ticket, agent reply)
 * @param {number} maxChars budget for the joined result
 * @returns {string[]} the most relevant passages that fit, in reading order; everything when it already fits;
 *   from the beginning when nothing matches
 */
export function pickPassages(passages, focusText, maxChars) {
  const list = (passages ?? []).filter(Boolean);
  if (list.join(' ').length <= maxChars) return list;
  const terms = termsOf(focusText);
  const scored = list.map((p, i) => ({ i, p, score: new Set(wordsOf(p).map(stem).filter((w) => terms.has(w))).size }));
  const matched = scored.filter((s) => s.score > 0).sort((a, b) => b.score - a.score || a.i - b.i);
  const chosen = [];
  let used = 0;
  for (const s of matched.length ? matched : scored) {
    const cost = s.p.length + (chosen.length ? 1 : 0);
    if (used + cost <= maxChars) {
      chosen.push(s);
      used += cost;
    } else if (!chosen.length) {
      chosen.push({ ...s, p: `${s.p.slice(0, maxChars - 1)}…` }); // a single passage longer than the budget
      used = maxChars;
    }
  }
  return chosen.sort((a, b) => a.i - b.i).map((s) => s.p);
}

/**
 * The sentence of a text that is most about something, with any others that are nearly as close.
 * @param {string} text
 * @param {string} about
 * @param {number} maxChars
 */
export function closestSentences(text, about, maxChars) {
  const sentences = sentencesOf(text);
  const terms = termsOf(about);
  const score = (s) => [...termsOf(s)].filter((w) => terms.has(w)).length;
  const best = Math.max(0, ...sentences.map(score));
  // No word in common, as with a reply in another language: a short text is shown whole, a guess is not a quote.
  if (!best) return String(text ?? '').length <= maxChars ? sentences.join(' ') : '';
  return pickPassages(sentences.filter((s) => score(s) >= best * 0.75), about, maxChars).join(' ');
}
