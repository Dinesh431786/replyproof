// What does ReplyProof say when the article that decides a case is missing from the knowledge base?
// Every case whose deciding article is known is checked again without it. "Looks right" would then be false comfort.
// The deciding article is the one a wrong reply contradicts (label), or the one named as proof of a right reply.
//
//   SUBQ_API_KEY=... node run_missing_article_eval.mjs [dataset.json ...]
//   node run_missing_article_eval.mjs --env-file <path with a "subq: <key>" line> [dataset.json ...]
import { checkCase, datasets, load } from './app_cases.mjs';

const rows = [];
for (const name of datasets()) for (const data of load(name)) {
  const one = async (c) => {
    const isWrong = c.label !== 'correct';
    const full = await checkCase(c, data);
    const decidedBy = isWrong ? (full.citeKind === 'article' ? full.citeId : null) : (full.outcome === 'pass' && full.card.source === 'article' ? data.kb.find((a) => a.title === full.card.sourceTitle)?.id : null);
    if (!decidedBy) return null;
    const r = await checkCase(c, { ...data, kb: data.kb.filter((a) => a.id !== decidedBy) });
    return { set: data.label, id: c.id, wrong: isWrong, removed: decidedBy, outcome: r.outcome, notContradicted: r.pContradicts < 0.2 && r.pFalseFix < 0.2, proof: r.outcome === 'pass' ? r.card.headline : null };
  };
  for (let i = 0; i < data.cases.length; i += 8) rows.push(...(await Promise.all(data.cases.slice(i, i + 8).map(one))).filter(Boolean));
}
for (const [label, list] of [['wrong replies', rows.filter((r) => r.wrong)], ['right replies', rows.filter((r) => !r.wrong)]]) {
  const n = (ok) => list.filter(ok).length;
  console.log(`${label}, deciding article removed: ${list.length}`);
  console.log(`  "not contradicted" alone would have said "Looks right": ${n((r) => r.notContradicted)}`);
  console.log(`  ReplyProof says: not covered ${n((r) => r.outcome === 'no_evidence')}, looks right ${n((r) => r.outcome === 'pass')}, needs a person ${n((r) => r.outcome === 'review')}, wrong ${n((r) => r.outcome === 'flag')}`);
}
for (const r of rows.filter((x) => x.outcome === 'pass')) console.log('  STILL GREEN', JSON.stringify(r));
