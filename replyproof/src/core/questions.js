// Snap Decisions API questions. Wording validated in research/qa-eval (100% / 100% / 96%).

export const CORE_QUESTIONS = {
  contradicts_kb: {
    type: 'noul',
    instructions: "Does the support_agent's reply state any fact that contradicts the knowledge_base_current_versions? Only count facts the knowledge base covers.",
    criteria: {
      true: 'The agent states something that conflicts with a current KB article (numbers, durations, plans, steps or capabilities).',
      false: 'Everything the agent says is consistent with the current KB, or not covered by it.',
    },
  },
  false_fix_claim: {
    type: 'noul',
    instructions: 'Does the support_agent tell the customer that a problem is already fixed, resolved or released, when the matching bug in engineering_bugs does NOT have status Done?',
    criteria: {
      true: 'The agent claims a fix is available now, but the matching bug is To Do, In Progress or In Review.',
      false: 'No such claim, or the matching bug really is Done, or the agent correctly says it is still being worked on.',
    },
  },
};

/**
 * Only asks what there is evidence for: no KB pages -> no contradiction questions; no linked bugs -> no
 * false-fix questions (the grader counts a question not asked as 0). This also keeps every choice question
 * at 2+ options, which Snap requires (a lone "none" option is rejected with HTTP 422).
 * It also asks which sentence is the wrong one, so the card quotes exactly that and coaches whoever wrote it.
 * @param {{kbPages:{id:string,title:string}[], bugs:{key:string,summary:string}[], statements?:{id:string,text:string}[]}} input
 */
export function snapQuestions({ kbPages = [], bugs = [], statements = [] }) {
  const questions = {};
  if (kbPages.length) {
    questions.contradicts_kb = CORE_QUESTIONS.contradicts_kb;
    questions.cited_article = {
      type: 'choice',
      instructions: "Which knowledge base article does the support_agent's reply contradict? Choose none if the reply contradicts no article.",
      criteria: { ...Object.fromEntries(kbPages.map((p) => [p.id, p.title])), none: 'No article is contradicted.' },
    };
  }
  if (bugs.length) {
    questions.false_fix_claim = CORE_QUESTIONS.false_fix_claim;
    questions.cited_bug = {
      type: 'choice',
      instructions: 'Which bug does the support_agent wrongly claim is already fixed or released? Choose none if there is no such claim.',
      criteria: { ...Object.fromEntries(bugs.map((b) => [b.key, b.summary])), none: 'No false fix claim.' },
    };
  }
  if (statements.length > 1 && (kbPages.length || bugs.length)) {
    questions.cited_statement = {
      type: 'choice',
      instructions: 'Which statement of the support_agent contradicts the knowledge base or wrongly claims a fix? Choose none if no statement does.',
      criteria: { ...Object.fromEntries(statements.map((s) => [s.id, s.text])), none: 'No statement does.' },
    };
  }
  return questions;
}
