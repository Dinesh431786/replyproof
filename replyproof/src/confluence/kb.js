// Knowledge narrowing: only the most relevant Confluence pages go to the grader
// (fix for the big-KB miss found in research: 156 articles -> recall 0.92).

import { pickPassages, sentencesOf } from '../core/passages.js';
import { wordsOf } from '../core/text.js';

const STOPWORDS = new Set(('a an and are as at be been but by can could did do does for from get got had has have hello hi how i im ' +
  'in is it its just me my no not now of on or our please should so still thank thanks that the their there this to ' +
  'us was we were what when which who why will with would yes you your any about again ago after before also').split(' '));

export const MAX_TERMS = 8;
export const MAX_PAGE_CHARS = 6000;

/** @param {string} text @returns {string[]} up to 8 distinct, meaningful lowercase terms in order of appearance */
export function extractTerms(text) {
  const out = [];
  for (const w of wordsOf(text)) {
    if (w.length < 2 || STOPWORDS.has(w) || out.includes(w)) continue;
    out.push(w);
    if (out.length === MAX_TERMS) break;
  }
  return out;
}

const cqlQuote = (s) => `"${String(s).replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;

/** @param {string[]} spaces @param {string} text */
export function buildCql(spaces, text) {
  const terms = extractTerms(text);
  return `type=page AND space in (${spaces.map(cqlQuote).join(',')}) AND text ~ ${cqlQuote(terms.join(' '))}`;
}

/** Any-term fallback: Confluence treats a multi-word `text ~ "..."` roughly as all-words-required. */
export function buildCqlAny(spaces, text) {
  const terms = extractTerms(text);
  return `type=page AND space in (${spaces.map(cqlQuote).join(',')}) AND (${terms.map((t) => `text ~ ${cqlQuote(t)}`).join(' OR ')})`;
}

export const MIN_RESULTS_BEFORE_FALLBACK = 3;
/** Of the articles sent to the AI, how many places are kept for what the customer asked about. */
const ASKED_SHARE = 10;

const ENTITIES = { '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&#39;': "'", '&nbsp;': ' ' };

/** Block elements become paragraphs; very long paragraphs are split into sentences so excerpts stay focused. */
export function htmlToParagraphs(html) {
  return String(html ?? '')
    .replace(/<\s*(br|\/p|\/li|\/h[1-6]|\/tr|\/div|\/blockquote|\/pre)\b[^>]*>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&(amp|lt|gt|quot|#39|nbsp);/g, (m) => ENTITIES[m])
    .split('\n')
    .map((t) => t.replace(/\s+/g, ' ').trim())
    .filter(Boolean)
    .flatMap((t) => (t.length > 800 ? sentencesOf(t) : [t]));
}

/** @param {string} html */
export function htmlToText(html) {
  return String(html ?? '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&(amp|lt|gt|quot|#39|nbsp);/g, (m) => ENTITIES[m])
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Long articles are excerpted around the ticket and the agent's reply (focus), not cut at the start.
 * @param {{spaces:string[], text:string, focus?:string, limit?:number}} q
 * @param {(path:string)=>Promise<any>} confluenceGet
 * @returns {Promise<{id:string,title:string,updated:string,text:string,url:string}[]>}
 */
export async function searchKb({ spaces, text, focus = '', limit = 15 }, confluenceGet) {
  if (!spaces?.length || extractTerms(text).length === 0) return [];
  const run = async (cql) => {
    const r = await confluenceGet(`/wiki/rest/api/content/search?cql=${encodeURIComponent(cql)}&limit=${limit}&expand=body.storage,version`);
    if (!r.ok) return [];
    const data = await r.json();
    const base = data._links?.base ?? '';
    return (data.results ?? []).map((p) => ({
      id: String(p.id),
      title: p.title ?? '',
      updated: String(p.version?.when ?? '').slice(0, 10),
      text: pickPassages(htmlToParagraphs(p.body?.storage?.value), `${text} ${focus}`, MAX_PAGE_CHARS).join(' '),
      url: `${base}${p._links?.webui ?? ''}`,
    }));
  };
  const unique = (pages) => [...new Map(pages.map((p) => [p.id, p])).values()];
  // What the customer asked about: all words first, then any word.
  let asked = await run(buildCql(spaces, text));
  if (asked.length < MIN_RESULTS_BEFORE_FALLBACK) asked = unique([...asked, ...await run(buildCqlAny(spaces, text))]);
  // The agent may have claimed something about another topic: look that up as well.
  const claimed = extractTerms(focus).length ? await run(buildCqlAny(spaces, focus)) : [];
  const found = unique([...asked.slice(0, ASKED_SHARE), ...claimed, ...asked.slice(ASKED_SHARE)]);
  if (found.length >= MIN_RESULTS_BEFORE_FALLBACK) return found.slice(0, limit);
  // Few or no matches, e.g. a ticket in another language than the articles. A knowledge base that fits into one
  // request is read whole; with a larger one the caller reports that nothing covered the ticket.
  const all = await run(`type=page AND space in (${spaces.map(cqlQuote).join(',')})`);
  return all.length < limit ? unique([...found, ...all]) : found;
}
