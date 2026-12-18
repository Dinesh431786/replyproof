// The labelled cases and the app's own check, shared by run_app_eval.mjs and run_missing_article_eval.mjs.
import { readFileSync } from 'node:fs';
import { checkReply } from '../../replyproof/src/pipeline/check-reply.js';
import { DEFAULT_SETTINGS } from '../../replyproof/src/storage/settings.js';
import { gradeWithSnap } from '../../replyproof/src/subq/client.js';

const ALL = ['dataset.json', 'dataset_hard.json', 'dataset_hard_nearmiss.json', 'dataset_conversations.json', 'dataset_unseen.json'];

const args = process.argv.slice(2);
const at = args.indexOf('--env-file');
const envFile = at >= 0 ? args.splice(at, 2)[1] : null;
export const apiKey = envFile ? /^\s*subq\w*\s*[:=]\s*["']?([^\s"']+)/im.exec(readFileSync(envFile, 'utf8'))?.[1] : process.env.SUBQ_API_KEY;
if (!apiKey) throw new Error('No SubQ key: set SUBQ_API_KEY or pass --env-file');

const read = (name) => JSON.parse(readFileSync(new URL(name, import.meta.url), 'utf8'));
const CATEGORY = { Done: 'done', 'To Do': 'new' };

const bugOf = (b) => ({ ...b, statusCategory: CATEGORY[b.status] ?? 'indeterminate', fixVersion: b.fixVersion === 'none' ? null : b.fixVersion });

/** One evidence set per desk; most files have a single desk, the independent set has three. */
export function load(name) {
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

/** The data files named on the command line, or all of them. */
export const datasets = () => (args.length ? args : ALL);

const turnsOf = (c) => (c.turns ?? [{ from: 'customer', text: c.customer }, { from: 'support_agent', text: c.agent }])
  .map((t) => ({ from: t.from, text: t.text, agentId: t.from === 'support_agent' ? t.agent ?? 'agent' : null }));

/** The app's own check of one case against a desk's articles and bugs. */
export const checkCase = (c, { kb, bugs }) => checkReply({ turns: turnsOf(c), summary: '', issueKey: c.id }, { ...DEFAULT_SETTINGS, spaces: ['KB'] }, {
  fetchLinkedBugs: async () => (c.linked ? bugs.filter((b) => c.linked.includes(b.key)) : bugs),
  searchKb: async () => kb,
  budget: async () => ({ allowed: true }),
  snap: (req) => gradeWithSnap({ ...req, apiKey }),
});
export { turnsOf };
