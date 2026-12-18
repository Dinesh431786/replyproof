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

const bugSource = (bug) => ({ source: 'bug', sourceTitle: bug.key, status: bug.status, link: `/browse/${bug.key}`, updated: null });
function bugFact({ key, summary, status, statusCategory, fixVersion }) {
  const version = fixVersion ? ` (${statusCategory === 'done' ? 'fixed' : 'fix planned'} in ${fixVersion})` : '';
  return `${key} "${summary}" is ${status}${version}.`;
}

const articleSource = (page) => ({ source: 'article', sourceTitle: page.title, updated: page.updated, link: page.url ?? null });

/**
 * The proof behind a pass: the source that confirms the reply, next to the sentence it confirms.
 * @param {string|undefined} id the article or bug the AI named
 * @returns {{card:object, agentId:string|null}|null} null when it named none of the sources it was given;
 *   agentId: who wrote the quoted sentence
 */
export function buildProof(id, { kbPages = [], bugs = [], turns = [] }) {
  const page = kbPages.find((p) => p.id === id);
  const bug = bugs.find((b) => b.key === id);
  if (!page && !bug) return null;
  const sourceText = page ? page.text : `${bug.summary} fixed released update`;
  const reply = closestReply(turns, sourceText);
  const said = closestSentences(reply?.text ?? '', sourceText, MAX_QUOTE_CHARS);
  const card = page
    ? { headline: `Backed by "${page.title}"`, ...articleSource(page), said, correct: closestSentences(page.text, said, MAX_QUOTE_CHARS) }
    : { headline: `Matches ${bug.key}, which is ${bug.status}`, ...bugSource(bug), said, correct: bugFact(bug) };
  return { card, agentId: reply?.agentId ?? null };
}

const NOT_COVERED = 'Nothing contradicts this reply, but no article or linked bug confirms it either. If it states a fact, check it with someone, or write the missing article.';

/**
 * No proof: for one sentence, or for the whole reply.
 * @param {{sentence:string, turnIndex:number}|null} statement the sentence the AI could not find in any source
 * @param {{card:object}|null} proof what backs the rest of the reply
 */
export function buildUnproven(statement, proof, turns) {
  if (!statement) return { card: { note: NOT_COVERED }, agentId: null };
  const byArticle = proof?.card.source === 'article';
  const rest = proof && !byArticle ? ' The rest matches the linked bug.' : ''; // a bug's details are shown only on its own card
  return {
    card: {
      headline: 'No source says this', said: statement.sentence.slice(0, MAX_QUOTE_CHARS),
      note: `Nothing contradicts it, but no article or linked bug says it. Check it with someone, or write the missing article.${rest}`,
      backedBy: byArticle ? { title: proof.card.sourceTitle, link: proof.card.link } : null,
    },
    agentId: turns[statement.turnIndex]?.agentId ?? null,
  };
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
    const out = cite(page.text, { headline: `Contradicts "${page.title}"`, ...articleSource(page) });
    // Quote what the article says about the agent's claim, not just its first lines.
    out.card.correct = closestSentences(page.text, out.card.said, MAX_QUOTE_CHARS);
    return out;
  }
  const bug = grade.citeKind === 'bug' ? bugs.find((b) => b.key === grade.citeId) : null;
  if (bug) {
    return cite(`${bug.summary} fixed released update`, {
      headline: `Claimed "fixed", but ${bug.key} is still ${bug.status}`,
      correct: bugFact(bug), ...bugSource(bug),
    });
  }
  if (grade.outcome === 'flag' || grade.outcome === 'review') {
    return cite(turns.find((t) => t.from === 'customer')?.text ?? '', { headline: 'Possible problem in this reply: needs a QA look', correct: '' });
  }
  return null;
}
