import { redact } from './redact.js';
import { sentencesOf } from './text.js';

/** The id of a conversation message in the AI request; the AI names the wrong reply by it. */
export const messageId = (index) => `m${index + 1}`;

export const MAX_TURNS_TAIL = 20; // keep the first customer message + the last 20 turns
export const MAX_TURN_CHARS = 4000; // cap each turn so a request stays far below Snap's 384K-token context

/**
 * @typedef {{id:string,title:string,updated:string,text:string,url?:string}} KbPage
 * @typedef {{key:string,summary:string,status:string,statusCategory?:string,fixVersion?:string|null}} Bug
 * @typedef {{from:'customer'|'support_agent',text:string}} Turn
 */

/** The turns that go to the AI, with the id each keeps from its place in the whole conversation. */
export function keptTurns(turns) {
  const all = turns.map((turn, i) => ({ turn, id: messageId(i) }));
  return all.length > MAX_TURNS_TAIL + 1 ? [all[0], ...all.slice(-MAX_TURNS_TAIL)] : all;
}

/**
 * Builds the Snap "state" for one ticket. Conversation text and bug summaries (they can name customers) are redacted.
 * @param {{kbPages:KbPage[], bugs:Bug[], turns:Turn[]}} input
 */
export function buildState({ kbPages = [], bugs = [], turns = [] }) {
  const kept = keptTurns(turns);
  return {
    knowledge_base_current_versions: kbPages.map((p) => ({
      id: p.id, title: p.title, last_updated: p.updated, text: p.text,
    })),
    engineering_bugs: bugs.map((b) => ({
      key: b.key, summary: redact(b.summary), status: b.status, fix_version: b.fixVersion ?? null,
    })),
    conversation: kept.map(({ turn, id }) => ({ id, from: turn.from, text: redact(turn.text).slice(0, MAX_TURN_CHARS) })),
  };
}

const MAX_STATEMENTS = 80;
/**
 * Every sentence the agents wrote in the messages that go to the AI, with where it came from.
 * @returns {{id:string, text:string, sentence:string, turnIndex:number}[]} text is redacted (for the AI), sentence is not
 */
export function agentStatements(turns) {
  return keptTurns(turns).flatMap(({ turn, id }) => (turn.from === 'support_agent'
    ? sentencesOf(String(turn.text).slice(0, MAX_TURN_CHARS)).map((sentence, i) => ({ id: `${id}.${i + 1}`, text: redact(sentence).slice(0, 400), sentence, turnIndex: turns.indexOf(turn) }))
    : [])).slice(-MAX_STATEMENTS);
}
