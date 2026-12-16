// Coaching cards are assembled from the citation (no generated text), so they cannot hallucinate.
import { closestSentences, termsOf } from './passages.js';

/** Enough for the claim and its context; also keeps stored rows small (Forge SQL holds 1 GiB per site). */
export const MAX_QUOTE_CHARS = 400;

/**
 * The agent message that shares the most words with the source (the later one on a tie), for when the AI did not
 * name a sentence. A closing "Glad to help!" is therefore never quoted as the mistake.
 * @param {{from:string, text:string, agentId?:string|null}[]} turns
 * @param {string} sourceText the cited article or bug
 */
export function closestReply(turns, sourceText) {
  const source = termsOf(sourceText);
  const overlap = (t) => [...termsOf(t.text)].filter((w) => source.has(w)).length;
  return (turns ?? []).filter((t) => t.from === 'support_agent')
    .reduce((best, t) => (!best || overlap(t) >= overlap(best) ? t : best), null);
}

/**
 * @param {{grade:{citeKind:'article'|'bug'|null, citeId:string|null, outcome:string},
 *          kbPages:{id:string,title:string,updated:string,text:string,url?:string}[],
 *          bugs:{key:string,summary:string,status:string,fixVersion?:string|null}[],
 *          turns:{from:string,text:string,agentId?:string|null}[], statement?:{sentence:string, turnIndex:number}|null}} input
 *   statement: the sentence the AI named as wrong
 * @returns {{card:{headline:string, said:string, correct:string, source?:'article'|'bug', sourceTitle?:string, status?:string, link:string|null, updated:string|null}, agentId:string|null}|null}
 *   agentId: who wrote the quoted message, so the coaching reaches that person
 */
export function buildCoachingCard({ grade, kbPages = [], bugs = [], turns = [], statement = null }) {
  const cite = (sourceText, fields) => {
    const reply = statement ? turns[statement.turnIndex] : closestReply(turns, sourceText);
    const said = statement ? statement.sentence.slice(0, MAX_QUOTE_CHARS) : closestSentences(reply?.text ?? '', sourceText, MAX_QUOTE_CHARS);
    return { agentId: reply?.agentId ?? null, card: { said, link: null, updated: null, ...fields } };
  };
  const page = grade.citeKind === 'article' ? kbPages.find((p) => p.id === grade.citeId) : null;
  if (page) {
    const out = cite(page.text, { headline: `Contradicts "${page.title}"`, source: 'article', sourceTitle: page.title, updated: page.updated, link: page.url ?? null });
    // Quote what the article says about the agent's claim, not just its first lines.
    out.card.correct = closestSentences(page.text, out.card.said, MAX_QUOTE_CHARS);
    return out;
  }
  const bug = grade.citeKind === 'bug' ? bugs.find((b) => b.key === grade.citeId) : null;
  if (bug) {
    return cite(`${bug.summary} fixed released update`, {
      headline: `Claimed "fixed", but ${bug.key} is still ${bug.status}`,
      correct: `${bug.key} "${bug.summary}" is ${bug.status} (${bug.fixVersion ? `fix planned in ${bug.fixVersion}` : 'no fix version yet'}).`,
      source: 'bug', sourceTitle: bug.key, status: bug.status, link: `/browse/${bug.key}`,
    });
  }
  if (grade.outcome === 'flag' || grade.outcome === 'review') {
    return cite(turns.find((t) => t.from === 'customer')?.text ?? '', { headline: 'Possible problem in this reply: needs a QA look', correct: '' });
  }
  return null;
}
