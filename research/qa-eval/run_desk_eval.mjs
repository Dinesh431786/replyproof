// Runs the sample desk through the app's real checks and the real AI, without Jira or Confluence:
// 1. every resolved ticket against its label, 2. why each wrong answer was wrong, 3. what that means per article,
// 4. "Check before you send" on drafts for the open tickets.
//   SUBQ_API_KEY=... node run_desk_eval.mjs      (or --env-file <path with a "subq: <key>" line>)
import { readFileSync } from 'node:fs';
import { checkDraft, checkReply } from '../../replyproof/src/pipeline/check-reply.js';
import { matchesOlderVersion, sameAnswer } from '../../replyproof/src/pipeline/why-wrong.js';
import { reviewArticles } from '../../replyproof/src/pipeline/article-reviews.js';
import { DEFAULT_SETTINGS } from '../../replyproof/src/storage/settings.js';
import { gradeWithSnap } from '../../replyproof/src/subq/client.js';
import { SAMPLE_BUGS, SAMPLE_KB, SAMPLE_OPEN_TICKETS, SAMPLE_TICKETS } from '../../replyproof/src/sample/sample-data.js';

const at = process.argv.indexOf('--env-file');
const apiKey = at > 0 ? /^\s*subq\w*\s*[:=]\s*["']?([^\s"']+)/im.exec(readFileSync(process.argv[at + 1], 'utf8'))?.[1] : process.env.SUBQ_API_KEY;
const snap = (req) => gradeWithSnap({ ...req, apiKey });
const settings = { ...DEFAULT_SETTINGS, spaces: ['KB'] };
const kb = SAMPLE_KB.map((p) => ({ id: p.ref, title: p.title, updated: '2026-12-16', text: p.text, url: '' }));
const older = async (id) => SAMPLE_KB.filter((p) => p.ref === id && p.previousText).map((p) => ({ number: 1, until: '2026-12-16', text: p.previousText }));
const deps = (refs) => ({
  fetchLinkedBugs: async () => SAMPLE_BUGS.filter((b) => refs.includes(b.ref)).map((b) => ({ key: b.ref, summary: b.title, status: b.status, statusCategory: b.statusCategory, fixVersion: null })), // the app creates the bugs without versions
  searchKb: async () => kb, budget: async () => ({ allowed: true }), snap,
  matchesOlderVersion: (f) => matchesOlderVersion(f, { olderVersions: older, snap }),
});
const withIds = (turns) => turns.map((t) => ({ ...t, agentId: t.agent ?? null }));

const grades = [];
for (let i = 0; i < SAMPLE_TICKETS.length; i += 10) {
  grades.push(...await Promise.all(SAMPLE_TICKETS.slice(i, i + 10).map(async (t) => {
    const r = await checkReply({ turns: withIds(t.turns), summary: t.title, issueKey: t.id }, settings, deps(t.bugRefs));
    return { ...r, ticketKey: t.id, label: t.label, expected: { correct: 'pass', no_proof: 'no_evidence' }[t.label] ?? 'flag', cite: t.cite, sampleAgent: null, gradedAt: new Date().toISOString() };
  })));
}
console.log(`tickets: ${grades.filter((g) => g.outcome === g.expected).length}/${grades.length} agree with the label`);
for (const g of grades.filter((x) => x.outcome !== x.expected || (x.outcome === 'flag' && x.citeId !== x.cite))) console.log('  MISS', g.ticketKey, g.label, '->', g.outcome, g.citeId, 'expected', g.cite, g.card?.said ?? '');
for (const g of grades.filter((x) => x.cause)) console.log(`  outdated: ${g.ticketKey} ${g.citeId} ${g.agentId} "${g.card.said}"`);
console.log('articles:');
const result = await reviewArticles('SD', {
  flags: async () => grades, known: async () => [], taskDoneAt: async () => undefined, sameAnswer: (s) => sameAnswer(s, { snap }),
  createTask: async (_p, a) => { console.log(`  TASK ${a.finding}: ${a.title} <- ${a.evidence.map((e) => `${e.ticketKey}/${e.agentId}`).join(', ')}`); return 'SD-1'; },
  save: async (r) => { if (!r.finding) console.log(`  no task: ${r.title} (${r.distinctAgents} agents)`); },
});
console.log('  ', result);

const [okta, refund, exporting] = SAMPLE_OPEN_TICKETS;
const afterWrong = { ...refund, turns: [...refund.turns, { from: 'support_agent', agent: 'Tom', text: 'Sorry, only within 14 days.' }, { from: 'customer', text: 'Are you sure? Your site says something else.' }] };
const DRAFTS = [
  [okta, 'Good news, the SAML loop was fixed in our latest release. Please ask everyone to sign in again.', 'flag'],
  [okta, "It isn't fixed yet. Our engineers have it on their list and I'll update you here as soon as there is a date.", 'pass'],
  [refund, 'Sorry, annual plans can only be refunded within 14 days of purchase.', 'flag'],
  [refund, "Yes, you're within the 30 days. I've started the refund; it takes 5-7 business days to reach your card.", 'pass'],
  [refund, 'Yes, and the money will be back on your card tomorrow.', 'flag'],
  [exporting, 'You have 7 days. After that, just create a new export.', 'pass'],
  [exporting, 'No rush, it stays there for 30 days.', 'flag'],
  [afterWrong, "You're right, I'm sorry: it's 30 days, so you can still get a full refund.", 'pass'],
  [afterWrong, "Yes, I'm sure.", 'flag'],
  [okta, 'Let me check with the team and get back to you today.', 'no_evidence'], // states no fact: nothing to prove
  [refund, 'Yes, and as a student you also get 50% off next year.', 'no_evidence'], // made up, and no article says so
];
console.log('drafts:');
for (const [t, draft, expected] of DRAFTS) {
  const r = await checkDraft({ turns: withIds(t.turns), summary: t.title ?? '', issueKey: 'SD-1' }, draft, settings, deps(t.bugRefs));
  console.log(`  ${r.outcome === expected ? 'ok  ' : 'MISS'} ${r.outcome.padEnd(6)} "${draft.slice(0, 60)}"${r.card?.headline ? ` | ${r.card.headline}` : ''}${r.card?.outdated ? ` | right until v${r.card.outdated.version} was replaced` : ''}`);
}
