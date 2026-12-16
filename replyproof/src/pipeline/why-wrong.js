// Why was the answer wrong? Two narrow questions to the AI, each about texts it is shown; code draws the conclusion.
import { redact } from '../core/redact.js';

/**
 * Did the agent say what an earlier version of the article said? Then the agent was right until it changed.
 * @param {{said:string, pageId:string}} finding
 * @param {{olderVersions:(pageId:string)=>Promise<{number:number, until:string, text:string}[]>, snap:Function}} d
 * @returns {Promise<{version:number, until:string}|null>}
 */
export async function matchesOlderVersion({ said, pageId }, d) {
  const older = await d.olderVersions(pageId);
  if (!older.length || !said) return null;
  const { answers } = await d.snap({
    state: { agent_statement: redact(said), older_versions_of_the_article: older.map((v) => ({ id: `v${v.number}`, text: v.text })) },
    questions: {
      matching_version: {
        type: 'choice',
        instructions: 'Which older version of the article says the same as the agent_statement on the point the statement makes? Choose none if every older version contradicts the statement or does not cover it.',
        criteria: { ...Object.fromEntries(older.map((v) => [`v${v.number}`, `Version ${v.number} says the same as the agent.`])), none: 'No older version says this.' },
      },
    },
  });
  const match = older.find((v) => `v${v.number}` === answers?.matching_version?.choice);
  return match ? { version: match.number, until: match.until } : null;
}

const MAX_STATEMENTS = 12;

/**
 * The largest group of statements that tell customers the same thing.
 * @param {{ticketKey:string, agent:string, said:string}[]} statements newest first
 * @param {{snap:Function}} d
 * @returns {Promise<{ticketKey:string, agent:string, said:string}[]>}
 */
export async function sameAnswer(statements, d) {
  const list = statements.filter((s) => s.said).slice(0, MAX_STATEMENTS);
  if (list.length < 2) return list;
  const questions = {};
  list.forEach((_, i) => list.slice(i + 1).forEach((__, k) => {
    const j = i + 1 + k;
    questions[`same_${i}_${j}`] = { type: 'noul', instructions: `Do statements s${i} and s${j} give customers the same answer on the same point?` };
  }));
  const { answers } = await d.snap({ state: { statements: list.map((s, i) => ({ id: `s${i}`, text: redact(s.said) })) }, questions });
  const same = (i, j) => i === j || Number(answers?.[`same_${Math.min(i, j)}_${Math.max(i, j)}`]?.noul ?? 0) >= 0.5;
  const groups = list.map((_, i) => list.filter((__, j) => same(i, j)));
  const agents = (g) => new Set(g.map((s) => s.agent)).size;
  return groups.reduce((best, g) => (agents(g) > agents(best) ? g : best), []);
}
