import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sentencesOf, wordsOf } from '../src/core/text.js';
import { buildCql, extractTerms, searchKb } from '../src/confluence/kb.js';
import { pickPassages } from '../src/core/passages.js';

test('wordsOf: English splits exactly as before (the evaluated behaviour)', () => {
  assert.deepEqual(wordsOf("Can't refund: 5-7 days, v4.2.1!"), ['can', 't', 'refund', '5', '7', 'days', 'v4', '2', '1']);
  assert.deepEqual(wordsOf(undefined), []);
});

test('wordsOf: accents stay inside words; scripts without spaces are segmented', () => {
  assert.deepEqual(wordsOf('Rückerstattung für Jahrespläne'), ['rückerstattung', 'für', 'jahrespläne']);
  const ja = wordsOf('年間プランの返金は可能ですか');
  assert.ok(ja.length > 2, ja.join('|'));
  assert.ok(ja.includes('返金'));
});

// Found in the audit: terms kept only a-z and 0-9, so a Japanese ticket matched no article and passed silently.
test('extractTerms: a non-English ticket still searches the knowledge base', () => {
  assert.ok(extractTerms('年間プランの返金は可能ですか').length > 0);
  assert.match(buildCql(['KB'], 'Rückerstattung für Jahrespläne'), /text ~ "rückerstattung für jahrespläne"/);
});

test('pickPassages: ranks passages in other languages too', () => {
  const passages = ['料金プランの一覧です。'.repeat(5), '年間プランの返金は30日以内です。', 'アプリの設定方法です。'.repeat(5)];
  assert.deepEqual(pickPassages(passages, '返金できますか', 40), ['年間プランの返金は30日以内です。']);
});

test('sentencesOf: splits on Latin and East Asian sentence ends', () => {
  assert.deepEqual(sentencesOf('One. Two! 三つ。四つ。'), ['One.', 'Two!', '三つ。', '四つ。']);
});

/** A fake Confluence: each page matches a query when the query is about one of its words. */
function confluence(pages) {
  const queries = [];
  const get = async (path) => {
    const cql = decodeURIComponent(/cql=([^&]+)/.exec(path)[1]);
    queries.push(cql);
    const texts = [...cql.matchAll(/text ~ "([^"]*)"/g)].map((m) => m[1]);
    const has = (p, words) => words.every((w) => wordsOf(p.text).includes(w));
    const hit = pages.filter((p) => !texts.length || texts.some((t) => has(p, t.split(' '))));
    return { ok: true, json: async () => ({ results: hit.slice(0, 15).map((p) => ({ id: p.id, title: p.id, body: { storage: { value: p.text } } })) }) };
  };
  return { get, queries };
}
const filler = (n, text) => Array.from({ length: n }, (_, i) => ({ id: `f${i}`, text: `${text} ${i}` }));

// Found live: a wrong reply in German passed. Its words matched other pages, so the article about the customer's
// question was never looked up.
test('searchKb: the words of the reply never replace the search for what the customer asked', async () => {
  const refund = { id: 'refund', text: 'annual plan refund within 30 days' };
  const { get } = confluence([...filler(20, 'karte morgen geld'), refund]);
  const pages = await searchKb({ spaces: ['KB'], text: 'bought annual plan want refund please', focus: 'Das Geld ist morgen auf Ihrer Karte' }, get);
  assert.ok(pages.some((p) => p.id === 'refund'));
  assert.ok(pages.length <= 15);
});

test('searchKb: what the agent claimed is looked up even when the question alone fills the list', async () => {
  const { get } = confluence([...filler(20, 'export data'), { id: 'sso', text: 'saml login pro plan' }]);
  assert.ok((await searchKb({ spaces: ['KB'], text: 'export data', focus: 'saml works on pro' }, get)).some((p) => p.id === 'sso'));
});

test('searchKb: no common words -> a small knowledge base is read whole, a large one is not', async () => {
  const small = confluence([{ id: 'refund', text: 'annual plan refund' }, { id: 'export', text: 'export data' }]);
  assert.deepEqual((await searchKb({ spaces: ['KB'], text: '返金できますか', focus: '' }, small.get)).map((p) => p.id), ['refund', 'export']);
  const large = confluence(filler(40, 'annual plan refund'));
  assert.deepEqual(await searchKb({ spaces: ['KB'], text: '返金できますか', focus: '' }, large.get), []);
});
