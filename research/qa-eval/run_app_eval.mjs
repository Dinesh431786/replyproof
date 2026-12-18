// Runs the app's own check (replyproof/src/pipeline/check-reply.js) on the labelled cases: same questions, same
// redaction, same thresholds, same choice of which message is wrong. Only Confluence and Jira are replaced by the
// dataset's articles and bugs; every article is sent, which is harder than the app's search (at most 15).
//
//   SUBQ_API_KEY=... node run_app_eval.mjs [dataset.json ...]
//   node run_app_eval.mjs --env-file <path with a "subq: <key>" line> [dataset.json ...]
import { writeFileSync } from 'node:fs';
import { checkCase, datasets, load, turnsOf } from './app_cases.mjs';

const USD_PER_MILLION_INPUT_TOKENS = 0.04; // SubQ Snap list price, https://subq.ai/snap (checked 2026-12-16)

async function runCase(c, data) {
  const turns = turnsOf(c);
  const r = await checkCase(c, data);
  const wrong = c.label !== 'correct';
  return {
    id: c.id, label: c.label, outcome: r.outcome, agrees: r.outcome === (wrong ? 'flag' : 'pass'),
    pContradicts: r.pContradicts, pFalseFix: r.pFalseFix, cited: r.citeId, proof: r.outcome === 'pass' ? r.card.headline : null, inputTokens: r.inputTokens,
    citationRight: wrong && c.cite && r.outcome !== 'pass' ? r.citeId === c.cite : null,
    authorRight: Number.isInteger(c.wrong) && r.outcome !== 'pass' ? r.agentId === turns[c.wrong].agentId && turns[c.wrong].text.includes(r.card.said) : null,
  };
}

const share = (list, ok) => (list.length ? `${list.filter(ok).length}/${list.length}` : 'n/a');
const overall = [];
for (const name of datasets()) for (const data of load(name)) {
  const rows = [];
  for (let i = 0; i < data.cases.length; i += 8) rows.push(...await Promise.all(data.cases.slice(i, i + 8).map((c) => runCase(c, data))));
  const wrong = rows.filter((r) => r.label !== 'correct');
  const right = rows.filter((r) => r.label === 'correct');
  const tokens = rows.reduce((n, r) => n + r.inputTokens, 0) / rows.length;
  console.log(`\n${data.label}: ${data.cases.length} cases, ${data.kb.length} articles`);
  console.log(`  agrees with the label     ${share(rows, (r) => r.agrees)}`);
  console.log(`  wrong replies flagged     ${share(wrong, (r) => r.outcome === 'flag')}  (sent to a human: ${wrong.filter((r) => r.outcome === 'review').length}, missed: ${wrong.filter((r) => r.outcome === 'pass').length})`);
  console.log(`  right replies proven      ${share(right, (r) => r.outcome === 'pass')}  (no proof found: ${right.filter((r) => r.outcome === 'no_evidence').length}, sent to a human: ${right.filter((r) => r.outcome === 'review').length}, wrongly flagged: ${right.filter((r) => r.outcome === 'flag').length})`);
  console.log(`  right article or bug      ${share(rows.filter((r) => r.citationRight !== null), (r) => r.citationRight)}`);
  console.log(`  right message and agent   ${share(rows.filter((r) => r.authorRight !== null), (r) => r.authorRight)}`);
  console.log(`  input tokens per ticket   ${Math.round(tokens)}  (about $${(tokens * USD_PER_MILLION_INPUT_TOKENS / 1e6).toFixed(5)})`);
  for (const r of rows.filter((x) => !x.agrees || x.citationRight === false || x.authorRight === false)) console.log(`  MISS ${JSON.stringify(r)}`);
  overall.push(...rows.map((r) => ({ set: data.label, ...r })));
}
const wrongAll = overall.filter((r) => r.label !== 'correct');
const rightAll = overall.filter((r) => r.label === 'correct');
console.log(`\nall sets: ${share(overall, (r) => r.agrees)} agree; wrong replies flagged ${share(wrongAll, (r) => r.outcome === 'flag')}, sent to a human ${wrongAll.filter((r) => r.outcome === 'review').length}, missed ${wrongAll.filter((r) => r.outcome === 'pass').length}; right replies proven ${share(rightAll, (r) => r.outcome === 'pass')}, no proof found ${rightAll.filter((r) => r.outcome === 'no_evidence').length}, right replies wrongly flagged ${rightAll.filter((r) => r.outcome === 'flag').length}/${rightAll.length}, sent to a human ${rightAll.filter((r) => r.outcome === 'review').length}`);
writeFileSync(new URL('results_app.json', import.meta.url), `${JSON.stringify(overall, null, 1)}\n`);
