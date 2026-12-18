# ReplyProof privacy policy

_Last updated: 16 December 2026_

ReplyProof is an Atlassian Forge app for Jira Service Management and Customer Service Management. It checks support
replies against your own Confluence articles and the status of linked Jira bugs.

## What it reads

- **Tickets** in the service spaces an admin selects: summary, description, public comments and their authors' account
  ids, request participants, status, resolution, and linked work items (key, summary, status, fix version). Internal notes
  are never used.
- **Confluence pages** in the knowledge-base spaces an admin selects: title, text, date and earlier versions.
- **Drafts** someone submits to "Check before you send", in Jira, through Rovo or through an MCP client.
- **Your account id and permissions**, to decide what you may see.

## What leaves your Atlassian site

Only while an admin has **SubQ AI** switched on (the default; it can be switched off in the settings):

- The conversation or draft, up to 15 relevant articles or excerpts, earlier versions of an article a reply
  contradicts, and the summaries and statuses of linked bugs go to **SubQ** (Subquadratic, `api.subq.ai`), which returns
  probabilities.
- **Replaced with placeholders first:** e-mail addresses, phone numbers, payment card numbers, IP addresses, API keys and
  bearer tokens.
- **Not replaced:** names, postal addresses, order numbers and anything else written in the text.
- **Never sent:** attachments, internal notes, account ids.

SubQ states that it does not use customer content to train its models and that it deletes inputs and outputs of this API
[within 60 days](https://docs.subq.ai/using-the-api/data-retention/).

With SubQ AI off, nothing leaves your site and no reply is checked automatically.

## What it stores

Everything is kept in Atlassian Forge storage, inside your site's installation:

- **Results:** ticket key, outcome, probabilities, the cited article or bug, the account id of the agent, dates, and a card
  that quotes one sentence of the reply (up to 400 characters): the wrong one with its source, the one without a source, or,
  for a proven reply, the one its source confirms.
- **Reviews:** QA leads' agree or disagree, with their account id.
- **Settings:** spaces, limits, QA leads.
- **Draft checks:** only how many per day and space, and their outcome. Not the text, the ticket or the person.

## Who can see it

- A **coaching card**: the agent who wrote the sentence, the QA leads an admin chose, Jira admins and admins of that space.
  They must also be allowed to open the ticket.
- **Team numbers**: people who can open the space. There is no ranking of agents anywhere.
- **Linked bugs:** a reader who cannot open the linked issue sees the verdict, but not its key, title, status or version.
- **Rovo and MCP** follow the same rules, with the permissions of the person asking.
- Live dashboard updates say only that something changed in a space, not what.

## How long it is kept

- Results, reviews and counts: **365 days** by default; an admin can set 30 to 3,650 days.
- When a ticket is deleted, its result and reviews are deleted.
- Once a week ReplyProof reports the account ids it holds to Atlassian, as Atlassian's privacy rules require. When an
  account was closed, its coaching cards, account id and reviews are erased; the anonymous outcome stays in team totals.
- Uninstalling the app removes its storage under Atlassian's policies.

## Logs

ReplyProof writes short technical logs to Atlassian's Forge platform. The developer can read them to fix problems. They
contain ticket keys, space keys, article ids, outcomes, counts and error messages. ReplyProof does not write the text of
tickets, replies, drafts or your articles to them, and no account ids.

A site admin can switch off the developer's access to these logs, or view and download them, in
[Atlassian Administration](https://support.atlassian.com/security-and-access-policies/docs/manage-your-users-third-party-apps).

## Sample data

"Create sample service desk" adds tickets, bugs and pages with made-up people. ReplyProof records the id of each item it
creates, and "Remove sample data" deletes exactly those.

## Contact

Open an issue on the [project repository](https://github.com/Dinesh431786/replyproof/issues). Please do not include
personal data in it.
