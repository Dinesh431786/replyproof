// Knowledge narrowing: only the most relevant Confluence pages go to the grader
// (fix for the big-KB miss found in research: 156 articles -> recall 0.92).

import { pickPassages, sentencesOf, termsOf } from '../core/passages.js';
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

/** Confluence's search can take minutes, at worst hours, to notice a new or edited page. */
const SEARCH_LAG_MS = 24 * 60 * 60 * 1000;
const RECENT_PAGE_SIZE = 50;
const MAX_RECENT_REQUESTS = 3;
/** How many of the articles sent to the AI may come from the pages changed today; they count towards ASKED_SHARE. */
const RECENT_SHARE = 5;
/** Space ids per request (the API's maximum). */
const SPACES_PER_REQUEST = 100;

const inBatches = (list, size) => Array.from({ length: Math.ceil(list.length / size) }, (_, i) => list.slice(i * size, (i + 1) * size));

/** The pages of up to 100 spaces changed within the last day, newest first, read directly instead of searched. */
async function changedToday(spaces, toPage, confluenceGet, now) {
  const s = await confluenceGet(`/wiki/api/v2/spaces?keys=${spaces.map(encodeURIComponent).join(',')}&limit=${SPACES_PER_REQUEST}`);
  const ids = s.ok ? ((await s.json()).results ?? []).map((x) => x.id) : [];
  const isRecent = (p) => now - new Date(p?.version?.createdAt) < SEARCH_LAG_MS;
  const pages = [];
  let path = ids.length ? `/wiki/api/v2/pages?space-id=${ids.join(',')}&sort=-modified-date&status=current&limit=${RECENT_PAGE_SIZE}&body-format=storage` : null;
  for (let n = 0; path && n < MAX_RECENT_REQUESTS; n++) {
    const r = await confluenceGet(path);
    if (!r.ok) break;
    const { results = [], _links: links } = await r.json();
    pages.push(...results.filter(isRecent).map((p) => toPage(p, p.version.createdAt, links?.base)));
    path = isRecent(results.at(-1)) ? links?.next : null;
  }
  return pages;
}

/** Those about the ticket, best match first. */
function aboutTicket(pages, text) {
  const terms = termsOf(text);
  const score = (p) => [...termsOf(`${p.title} ${p.text}`)].filter((w) => terms.has(w)).length;
  return pages.map((p) => ({ p, n: score(p) })).filter((x) => x.n >= 2).sort((a, b) => b.n - a.n).map((x) => x.p);
}

/**
 * Finds the articles to check a reply against: what the search finds, plus what changed too recently for the search.
 * Long articles are excerpted around the ticket and the agent's reply (focus), not cut at the start.
 * @param {{spaces:string[], text:string, focus?:string, limit?:number}} q
 * @param {(path:string)=>Promise<any>} confluenceGet
 * @param {Date} [now]
 * @returns {Promise<{id:string,title:string,updated:string,text:string,url:string}[]>}
 */
export async function searchKb({ spaces, text, focus = '', limit = 15 }, confluenceGet, now = new Date()) {
  if (!spaces?.length || extractTerms(text).length === 0) return [];
  const toPage = (p, changed, base = '') => ({
    id: String(p.id),
    title: p.title ?? '',
    updated: String(changed ?? '').slice(0, 10),
    text: pickPassages(htmlToParagraphs(p.body?.storage?.value), `${text} ${focus}`, MAX_PAGE_CHARS).join(' '),
    url: p._links?.webui ? `${base || '/wiki'}${p._links.webui}` : '', // without the base, a link that still works on the site
  });
  const run = async (cql) => {
    const r = await confluenceGet(`/wiki/rest/api/content/search?cql=${encodeURIComponent(cql)}&limit=${limit}&expand=body.storage,version`);
    if (!r.ok) return [];
    const data = await r.json();
    return (data.results ?? []).map((p) => toPage(p, p.version?.when, data._links?.base));
  };
  // The first one wins: a page read directly is newer than the search's copy of it.
  const unique = (pages) => pages.filter((p, i) => pages.findIndex((x) => x.id === p.id) === i);
  // What the customer asked about: all words first, then any word.
  const [allWords, recent] = await Promise.all([
    run(buildCql(spaces, text)),
    // Best effort: without it the search still runs.
    Promise.all(inBatches(spaces, SPACES_PER_REQUEST).map((some) => changedToday(some, toPage, confluenceGet, now).catch(() => []))).then((lists) => lists.flat()),
  ]);
  let asked = allWords;
  if (asked.length < MIN_RESULTS_BEFORE_FALLBACK) asked = unique([...asked, ...await run(buildCqlAny(spaces, text))]);
  // The agent may have claimed something about another topic: look that up as well.
  const claimed = extractTerms(focus).length ? await run(buildCqlAny(spaces, focus)) : [];
  const fresh = aboutTicket(recent, `${text} ${focus}`).slice(0, RECENT_SHARE);
  const askedShare = ASKED_SHARE - fresh.length; // the rest stays free for what the agent claimed
  const found = unique([...fresh, ...asked.slice(0, askedShare), ...claimed, ...asked.slice(askedShare)]);
  if (unique([...asked, ...claimed]).length >= MIN_RESULTS_BEFORE_FALLBACK) return found.slice(0, limit);
  // Few or no matches, e.g. a ticket in another language than the articles. A knowledge base that fits into one
  // request is read whole; with a larger one the caller reports that nothing covered the ticket.
  const all = await run(`type=page AND space in (${spaces.map(cqlQuote).join(',')})`);
  return unique([...fresh, ...recent, ...found, ...(all.length < limit ? all : [])]).slice(0, limit);
}
