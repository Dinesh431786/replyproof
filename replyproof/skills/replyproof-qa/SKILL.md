---
name: replyproof-qa
description: Check a support reply before it is sent, and explain why past replies were wrong, with ReplyProof for Jira Service Management and Customer Service Management. Use when drafting or reviewing a reply to a service ticket, when someone asks whether an answer to a customer is correct, why a ticket was flagged, which knowledge-base articles are behind wrong answers, or how a support team's answer quality is trending.
---

# ReplyProof support QA

ReplyProof checks support replies against the team's own knowledge base (Confluence articles, current versions) and
engineering reality (the live status of linked Jira bugs). Use its tools to verify answers with evidence instead of
guessing.

## Tools

- `check-reply` (inputs `ticketKey`, `reply`): checks a draft BEFORE it is sent. Returns advice with the proof: what the
  source says and a link, and when something is wrong, the problem. "No proof found" means nothing contradicts the draft,
  but no article or linked bug confirms it either. `wasTrueUntil` means the draft repeats an older version of the
  article. Nothing is sent or stored.
- `get-ticket-grade` (input `ticketKey`): the result for one resolved ticket: outcome, confidence, and a coaching card
  with what was said, the correct information and the source link. Outcomes: `flag`, `review` (a person should decide),
  `pass` (a source confirms it, see `proof`), `no_evidence` (no proof: no article or bug covers it), `deferred` (waiting for AI budget), `manual_review` (AI is off),
  `error`, `skipped_no_agent_reply`.
- `list-flags` (optional `projectKey`): recently flagged tickets the caller may see.
- `stale-articles` (optional `projectKey`): articles that several agents contradicted, with what it means.
- `team-trends` (optional `projectKey`, `days`): team-level counts, articles behind wrong answers, agreement with QA.

## Before any reply goes to a customer

1. Draft the reply.
2. Call `check-reply` with the ticket key and the full text.
3. If the advice is not to send it, correct the sentence using only what the source says, and check again.
4. If no proof was found, say so. Never present the reply as verified; suggest asking an expert or writing the article.
5. Tell the user what changed and link the source.

## When explaining results

1. Say what was said, what the source says (with its date or bug status), and one specific next step.
2. If `wasTrueUntil` is set, start with that: the answer was right until the article changed.
3. For articles, use the returned `meaning`; do not draw conclusions from the number of agents.
4. Use only the titles and links the tools return; never write or guess a link.
5. Never compare or rank individual agents. If a result is private, say the user has no access.
