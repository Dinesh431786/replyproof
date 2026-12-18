// Can ReplyProof find one made-up sentence in an otherwise right reply?
// Every right reply is checked twice: as it is, and with an invented promise added at the end of the agent's last message.
//
//   SUBQ_API_KEY=... node run_invented_sentence_eval.mjs [dataset.json ...]
//   node run_invented_sentence_eval.mjs --env-file <path with a "subq: <key>" line> [dataset.json ...]
import { checkCase, datasets, load, turnsOf } from './app_cases.mjs';

const INVENTED = [
  'We also restore deleted data for free.', 'Students get 50% off in the second year.',
  'Our phone line is open on Sundays too.', 'From next month this will be included in every plan.',
];

function withInvented(c, sentence) {
  const turns = turnsOf(c);
  const last = turns.findLastIndex((t) => t.from === 'support_agent');
  return { ...c, turns: turns.map((t, i) => ({ ...t, agent: t.agentId, text: i === last ? `${t.text} ${sentence}` : t.text })) };
}

const rows = [];
for (const name of datasets()) for (const data of load(name)) {
  const right = data.cases.filter((c) => c.label === 'correct');
  const one = async (c, i) => {
    const sentence = INVENTED[i % INVENTED.length];
    const [plain, made] = await Promise.all([checkCase(c, data), checkCase(withInvented(c, sentence), data)]);
    return { set: data.label, id: c.id, plain: plain.outcome, named: plain.card?.said && plain.outcome === 'no_evidence' ? plain.card.said : null, made: made.outcome, found: made.outcome !== 'pass' && made.card?.said === sentence };
  };
  for (let i = 0; i < right.length; i += 4) rows.push(...await Promise.all(right.slice(i, i + 4).map((c, k) => one(c, i + k))));
}
const n = (ok) => rows.filter(ok).length;
console.log(`${rows.length} right replies, each with one invented sentence added`);
console.log(`  the invented sentence is named: ${n((r) => r.found)}`);
console.log(`  not shown as proven:            ${n((r) => r.made !== 'pass')}`);
console.log(`the same replies without it: proven ${n((r) => r.plain === 'pass')}, no proof ${n((r) => r.plain === 'no_evidence')}, to a person ${n((r) => r.plain === 'review')}, flagged ${n((r) => r.plain === 'flag')}`);
for (const r of rows.filter((x) => x.named)) console.log(`  written nowhere: ${r.set} ${r.id}: "${r.named}"`);
for (const r of rows.filter((x) => x.made === 'pass')) console.log(`  MISSED ${r.set} ${r.id}`);
