// Runs the app's own check (replyproof/src/pipeline/check-reply.js) on the labelled cases: same questions, same
// redaction, same thresholds, same choice of which message is wrong. Only Confluence and Jira are replaced by the
// dataset's articles and bugs; every article is sent, which is harder than the app's search (at most 15).
//
//   SUBQ_API_KEY=... node run_app_eval.mjs [dataset.json ...]
//   node run_app_eval.mjs --env-file <path with a "subq: <key>" line> [dataset.json ...]
import { readFileSync, writeFileSync } from 'node:fs';
import { checkReply } from '../../replyproof/src/pipeline/check-reply.js';
import { DEFAULT_SETTINGS } from '../../replyproof/src/storage/settings.js';
import { gradeWithSnap } from '../../replyproof/src/subq/client.js';

const USD_PER_MILLION_INPUT_TOKENS = 0.04; // SubQ Snap list price, https://subq.ai/snap (checked 2026-12-16)
const ALL = ['dataset.json', 'dataset_hard.json', 'dataset_hard_nearmiss.json', 'dataset_conversations.json', 'dataset_unseen.json'];

const args = process.argv.slice(2);
const at = args.indexOf('--env-file');
const envFile = at >= 0 ? args.splice(at, 2)[1] : null;
const apiKey = envFile ? /^\s*subq\w*\s*[:=]\s*["']?([^\s"']+)/im.exec(readFileSync(envFile, 'utf8'))?.[1] : process.env.SUBQ_API_KEY;
if (!apiKey) throw new Error('No SubQ key: set SUBQ_API_KEY or pass --env-file');

const read = (name) => JSON.parse(readFileSync(new URL(name, import.meta.url), 'utf8'));
const CATEGORY = { Done: 'done', 'To Do': 'new' };

const bugOf = (b) => ({ ...b, statusCategory: CATEGORY[b.status] ?? 'indeterminate', fixVersion: b.fixVersion === 'none' ? null : b.fixVersion });

/** One evidence set per desk; most files have a single desk, the independent set has three. */
function load(name) {
  const d = read(name);
  if (d.desks) {
    return d.desks.map((desk) => ({
      label: `${name} / ${desk.name}`, kb: desk.kb.map((a) => ({ updated: '', ...a })), bugs: desk.bugs.map(bugOf),
      // Like in Jira, only the bugs linked to the ticket are evidence.
      cases: desk.cases.map((c) => ({ ...c, linked: [...new Set([...c.bugs, ...(c.label === 'false_fix' ? [c.cite] : [])])] })),
    }));
  }
  const base = d.kb ? d : read('dataset.json');
  return [{
    label: name,
    cases: d.cases,
    kb: [...(d.kb ?? base.kb), ...(d.extra_kb ?? [])],
    bugs: (d.bugs ?? base.bugs).map(bugOf),
  }];
}

async function runCase(c, { kb, bugs }) {
  const turns = (c.turns ?? [{ from: 'customer', text: c.customer }, { from: 'support_agent', text: c.agent }])
    .map((t) => ({ from: t.from, text: t.text, agentId: t.from === 'support_agent' ? t.agent ?? 'agent' : null }));
  const r = await checkReply({ turns, summary: '', issueKey: c.id }, { ...DEFAULT_SETTINGS, spaces: ['KB'] }, {
    fetchLinkedBugs: async () => (c.linked ? bugs.filter((b) => c.linked.includes(b.key)) : bugs),
    searchKb: async () => kb,
    budget: async () => ({ allowed: true }),
    snap: (req) => gradeWithSnap({ ...req, apiKey }),
  });
  const wrong = c.label !== 'correct';
  return {
    id: c.id, label: c.label, outcome: r.outcome, agrees: r.outcome === (wrong ? 'flag' : 'pass'),
    pContradicts: r.pContradicts, pFalseFix: r.pFalseFix, cited: r.citeId, inputTokens: r.inputTokens,
    citationRight: wrong && c.cite && r.outcome !== 'pass' ? r.citeId === c.cite : null,
    authorRight: Number.isInteger(c.wrong) && r.outcome !== 'pass' ? r.agentId === turns[c.wrong].agentId && turns[c.wrong].text.includes(r.card.said) : null,
  };
}

const share = (list, ok) => (list.length ? `${list.filter(ok).length}/${list.length}` : 'n/a');
const overall = [];
for (const name of args.length ? args : ALL) for (const data of load(name)) {
  const rows = [];
  for (let i = 0; i < data.cases.length; i += 8) rows.push(...await Promise.all(data.cases.slice(i, i + 8).map((c) => runCase(c, data))));
  const wrong = rows.filter((r) => r.label !== 'correct');
  const right = rows.filter((r) => r.label === 'correct');
  const tokens = rows.reduce((n, r) => n + r.inputTokens, 0) / rows.length;
  console.log(`\n${data.label}: ${data.cases.length} cases, ${data.kb.length} articles`);
  console.log(`  agrees with the label     ${share(rows, (r) => r.agrees)}`);
  console.log(`  wrong replies flagged     ${share(wrong, (r) => r.outcome === 'flag')}  (sent to a human: ${wrong.filter((r) => r.outcome === 'review').length}, missed: ${wrong.filter((r) => r.outcome === 'pass').length})`);
  console.log(`  right replies passed      ${share(right, (r) => r.outcome === 'pass')}  (sent to a human: ${right.filter((r) => r.outcome === 'review').length}, wrongly flagged: ${right.filter((r) => r.outcome === 'flag').length})`);
  console.log(`  right article or bug      ${share(rows.filter((r) => r.citationRight !== null), (r) => r.citationRight)}`);
  console.log(`  right message and agent   ${share(rows.filter((r) => r.authorRight !== null), (r) => r.authorRight)}`);
  console.log(`  input tokens per ticket   ${Math.round(tokens)}  (about $${(tokens * USD_PER_MILLION_INPUT_TOKENS / 1e6).toFixed(5)})`);
  for (const r of rows.filter((x) => !x.agrees || x.citationRight === false || x.authorRight === false)) console.log(`  MISS ${JSON.stringify(r)}`);
  overall.push(...rows.map((r) => ({ set: data.label, ...r })));
}
const wrongAll = overall.filter((r) => r.label !== 'correct');
const rightAll = overall.filter((r) => r.label === 'correct');
console.log(`\nall sets: ${share(overall, (r) => r.agrees)} agree; wrong replies flagged ${share(wrongAll, (r) => r.outcome === 'flag')}, sent to a human ${wrongAll.filter((r) => r.outcome === 'review').length}, missed ${wrongAll.filter((r) => r.outcome === 'pass').length}; right replies wrongly flagged ${rightAll.filter((r) => r.outcome === 'flag').length}/${rightAll.length}, sent to a human ${rightAll.filter((r) => r.outcome === 'review').length}`);
writeFileSync(new URL('results_app.json', import.meta.url), `${JSON.stringify(overall, null, 1)}\n`);
