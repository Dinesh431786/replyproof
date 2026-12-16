# ReplyProof

**Know a support reply is true before the customer reads it.**
For Jira Service Management and Customer Service Management, built on Atlassian Forge.

AI can write a reply in seconds. Whether it is *true* depends on things that change every week: the current refund
policy in Confluence, the status of a bug in Jira. ReplyProof checks replies against both.

And a wrong answer does not stop at one customer. Rovo's suggested replies are
[generated from knowledge-base articles and similar past resolved requests](https://support.atlassian.com/jira-service-management-cloud/docs/draft-replies-for-your-customers-using-atlassian-intelligence/),
so a wrong reply on a resolved ticket can become the next suggestion.

Built for Codegeist 2026. To try it, see **[JUDGES.md](JUDGES.md)**: one click creates a sample service desk.

![A draft reply that claims a bug is fixed, next to the bug's real status in Jira](assets/marketplace/screen-1-check-before-you-send.png)

## What it does

**1. Before: check the draft.** On an open ticket, an agent pastes a reply and clicks *Check this reply*:

> **Do not send yet**: Claimed "fixed", but DEV-21 is still To Do

The reply and the source stand side by side, with a link. People use it on the ticket; the Rovo agent and any MCP client
call the same check on replies that an AI drafted.

**2. After: check every resolved ticket.** A trigger grades each resolution. The agent who wrote the wrong sentence gets
a private coaching card that quotes that sentence and the source. Tickets with nothing to check against are reported as
such, never as "right".

**3. Why it was wrong.** Counting mistakes is not a diagnosis. ReplyProof looks for the cause:

| What it finds | What it means | What it does |
|---|---|---|
| Three or more agents quote an **older version** of the article (read from Confluence's page history) | The article is right; the team missed the change | Opens "Tell the team: … has changed" |
| Three or more agents give the **same other answer** | The article itself may be wrong | Opens "Review KB article: …" |
| The mistakes have nothing in common | One person's topic | Private coaching, no task, no ranking |

A card for an outdated answer says so first: *"This was right until 3 Nov 2026."*

## What is different

- **Live engineering status.** Catching "it's fixed" when the bug is still open needs the linked Jira issue, not a
  knowledge base. Half-right replies ("the Android crash is fixed, and so is the login loop") are caught too.
- **Version history.** It can tell a person who made a mistake from a person who was right until last Tuesday.
- **Proof, not a verdict.** Cards are assembled from the reply, the article and the bug. No AI-written text, so nothing
  on them is made up. Every card links its source.

Checking answers against a knowledge base is not new: some contact-centre suites do it for their own channels.
ReplyProof does it where Jira teams work, adds the two checks above, and does it before the reply goes out.

## Where you find it

| Screen | Forge module | What it shows |
|---|---|---|
| Ticket panel | `jira:issuePanel` | Open ticket: *Check before you send*. Resolved ticket: the private result, Agree / Disagree, Check again |
| Dashboard | `jiraServiceManagement:queuePage`, `jira:globalPage` | Verdicts, why replies were wrong, the articles behind them and what to do; live through Forge Realtime |
| Settings | `jira:adminPage` | Projects, spaces, thresholds, daily AI budget and cost, retention, AI switch, sample desk |
| Rovo agent "ReplyProof QA Coach" | `rovo:agent`, `rovo:skill`, `action` | Checks a draft in chat, explains a result, lists what went wrong and why |
| MCP tools | `rovo:mcp` | The same five read-only tools for MCP clients, with an [open-source skill](replyproof/skills/replyproof-qa/SKILL.md) |

## How a reply is checked

1. **Evidence.** The ticket's public conversation; the linked bugs with their status and fix version; the most relevant
   articles, found by what the customer asked *and* by what the agent claimed.
2. **Redaction.** E-mail addresses, phone and card numbers, IP addresses and keys are replaced before anything leaves
   Atlassian. Names are not.
3. **Narrow questions.** SubQ Snap, a decision model, returns probabilities for a few questions about the texts it is
   shown: does the reply contradict an article, and which one; does it claim a fix that has not shipped; which message
   is the wrong one. It writes no text.
4. **Code decides.** 0.8 or more is flagged, 0.2 to 0.8 goes to a person, below 0.2 passes. Both limits can be set, and
   QA leads' Agree / Disagree votes show which limit matches the team best.
5. **Cause.** A contradicted article is compared with its earlier versions.

Resolutions arrive through `avi:jira:updated:issue` (decided from the changelog, so multi-step workflows count once) and
go to an async queue with at most five jobs at a time. An hourly sweep retries outages, catches missed events and picks
up tickets that were over the AI budget.

## Evidence

The evaluation runs the app's own code on invented tickets, with labels written before any run
([data, method and limits](research/qa-eval/README.md)):

- **Two support desks written by another AI model**, unseen before the run: 58 of 60 tickets agree with their labels. No wrong
  reply passed, no right reply was flagged, 2 went to a person.
- **91 tickets of our own**, with paraphrases, half-right replies, two-agent handovers and three more languages: all agree,
  also when the 27 hardest are run again among 24 near-miss articles.
- **Live, through the deployed app:** the one-click sample desk matches all 60 known answers and finds the right cause for
  each article.

This shows that the method works. It does not predict accuracy on your tickets: there, your QA leads' Agree / Disagree
votes are the measurement, and the dashboard shows them.

**Cost:** about 9,500 input tokens per reply on our live desk, or $0.0004 at SubQ's list price. The settings page shows your
own usage.

## Privacy and permissions

- Coaching is private to the agent who wrote the reply, QA leads and admins. No ranking anywhere.
- Checking a draft stores no text and no name, only a daily count per project.
- Every screen, Rovo action and MCP tool checks the caller's own Jira permission for that ticket.
- The sample desk removes exactly the items it created, tracked by id.
- Every push is scanned with [FSRT](https://github.com/atlassian-labs/FSRT), Atlassian's security scanner for Forge apps: no
  findings. The same run plants two security holes in a copy of the app and fails unless the scanner finds both.
- External AI can be switched off. Account ids are reported to Atlassian weekly, and closed accounts are erased.

Details: [PRIVACY.md](PRIVACY.md).

## Development

```bash
cd replyproof
npm install
npm run check                 # ESLint and the unit tests (Node's built-in runner)
npm run test:coverage         # logic-layer coverage
forge lint
forge deploy -e development   # then: forge install -e development --site <your-site>
forge variables set --encrypt -e development SUBQ_API_KEY   # SubQ key (Decisions API)
```

`src/core` (pure logic), `src/pipeline` (the checks), `src/jira`, `src/confluence`, `src/subq`, `src/storage`,
`src/rovo`, `src/sample`; `src/forge` is the only code that touches Forge APIs; `src/frontend` holds the UI Kit screens;
`test/` mirrors `src/`.

## License

[Apache License 2.0](LICENSE)
