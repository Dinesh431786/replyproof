# ReplyProof: guide for judges

ReplyProof tells a support agent whether a reply is true **before** the customer reads it, and finds out **why** wrong
replies happened afterwards. It compares replies with your current Confluence articles and the live status of linked
Jira bugs, and it shows the proof, or the sentence that has none.

Setup takes about 6 minutes, most of it waiting. The best part then takes 4.

## 1. Install

1. Open the installation link given in the Devpost submission.
2. **Get app** → choose your site. The dialog installs ReplyProof in **Jira** and offers **Confluence** as an extra
   connection, which is **unticked**. **Tick Confluence**: ReplyProof reads your articles through it. Then click
   **Install**. It takes about a minute.
3. Forgot the box? Open the link again, tick **Confluence** and click **Install**. Confluence is added to the same
   installation; nothing is lost.
4. If it says *"Installation failed. Try again"*, click **Install** once more. We have seen this once; the second click
   finished it.

Your site needs a **service space** (Jira Service Management or Customer Service Management), a **software space** for
sample bugs, and a **Confluence space** for sample articles. Any existing ones will do; everything the sample adds is
prefixed `[Sample]` and can be removed with one click.

## 2. Create the sample desk (one click, about 4 minutes)

1. **Settings (gear) → Apps → ReplyProof settings** (left sidebar, under Apps).
2. Under **Try it with a sample service desk**, pick the three spaces and click **Create sample service desk**.
3. The **Sample desk** line counts along. Wait until it says `60 of 60 graded`.
4. Click **Check knowledge articles now** at the bottom (it normally runs every night).

What happens meanwhile: ReplyProof creates 6 articles, 5 bugs and 63 tickets through the normal Jira and Confluence
APIs, and resolves 60 of them through your space's own workflow. Each resolution fires the real trigger.

## 3. The four-minute tour

### A. Stop a wrong reply before it is sent

The settings page now lists three open tickets. Open **"Our whole team is stuck in a login loop with Okta since Monday"**
and click the **ReplyProof QA** icon under its title. Paste:

> Good news, the SAML loop was fixed in our latest release. Please ask everyone to sign in again.

**Check this reply** → *Do not send yet: Claimed "fixed", but … is still To Do*, with the bug linked. Then try the truth:

> It isn't fixed yet. Our engineers have it on their list, and I'll update you here as soon as there is a date.

→ *Good to send: Matches … which is To Do.* Green always names its proof.

### B. "This was right until today"

Open **"I bought the annual plan 20 days ago. Can I still get a refund?"** and check:

> Sorry, annual plans can only be refunded within 14 days of purchase.

The article says 30 days. ReplyProof also read the article's **version history**: 14 days was the rule until the article
changed, so the card says the agent missed a change rather than made something up. (The sample article really has two
versions; open its page history in Confluence.)

### C. One sentence that nobody wrote down

On the same ticket, check a reply that is right, and then promises something:

> Yes, you're within the 30 days, so you can get a full refund. Students also get 50% off next year.

→ *No proof found: No source says this*, with exactly that sentence, and *"The rest is backed by Refund policy"*. Nothing
contradicts the promise, so a check that only looks for contradictions would have said it is fine.

### D. Why replies were wrong, and what to do

**Apps → ReplyProof QA** (also under **Queues** in JSM spaces). Look at *Articles behind the wrong answers*:

| Article | Finding | Why |
|---|---|---|
| Refund policy | **Article changed: tell the team** | Four agents still quote version 1. Opens a task to announce it. |
| Exporting workspace data | **Article may be wrong: check it** | Three agents independently say 30 days; the article says 7. Opens a review task. |
| Password reset | **Separate mistakes: coaching** | One agent, three unrelated mistakes. No task, private cards only. |

Open any ticket under *Recently flagged* to see a private coaching card. At the bottom, **Told to customers, but written
nowhere** lists sentences like *"And students get 50% off in the second year"*: the articles to write next.

### E. Ask Rovo

**Ask Rovo → change agent → Browse agents → "ReplyProof QA Coach"**, then:

> I want to send this reply on TICKET-KEY, is it correct? "Hi! Sorry, annual plans can only be refunded within 14 days of purchase."

Use the key of the refund ticket from B. The agent checks it, cites the article and suggests a corrected sentence.

## 4. Try to break it

- **Your own text.** Settings → **Try your own reply**: write any question and reply, optionally link a sample bug. It is
  filed as a real ticket, resolved, and graded by the normal trigger. Half-right replies are the interesting ones:
  *"The Android crash is fixed in 4.2.1, and the Okta loop is fixed too."*
- **Your own ticket.** Create a normal ticket in the same space with someone else as reporter, reply to the customer, and
  resolve it. The result appears on the ticket within about a minute.
- **Change the truth.** Move the Okta bug to Done and check the first reply again: now it is good to send. Edit an article
  and check a reply against it right away; ReplyProof does not wait for Confluence's search to notice.
- **Other languages.** Answer the refund ticket in German, Spanish, Hindi or Japanese, right or wrong; the article stays
  English.

If ReplyProof disagrees with a known answer on the sample desk, the settings page lists that ticket with a link.

## 5. Bonus features

- **Rovo agent, skill and actions.** The agent above, plus five actions any other agent can use: **Create agent → Add
  tools → Connected apps → ReplyProof**. *Check a reply before sending* lets an agent that drafts replies verify its own
  draft.
- **Atlassian MCP.** The same five tools. External MCP access is off by default: **Atlassian Administration → Apps → Sites
  → (your site) → Connected apps → ReplyProof → Tools**, switch them on, then add the server
  `https://mcp.atlassian.com/forge/8ed6d149-c84e-4312-898f-2b2f238e5209` (HTTP) to any MCP client and sign in. Ask it to draft a reply to a sample ticket
  and check it first. The [open-source skill](replyproof/skills/replyproof-qa/SKILL.md) teaches a client to do that every
  time.

## 6. Clean up

**Remove sample data** on the settings page deletes exactly the items it created, by id, and their results. A sample
item you renamed is kept and reported.

## What is real and what is sample

- **Real:** trigger, queue, Confluence search and page history, bug status, AI decision, cards, tasks, Realtime updates,
  Rovo and MCP. Nothing in the path is hard-coded; section 4 lets you prove it.
- **Sample:** the conversations and the four made-up agents. ReplyProof posts all sample comments, so Jira shows it as
  reporter and author; the app's own storage records who "said" what.
- The known answers of the sample desk check the pipeline; they do not predict accuracy on your tickets. They were written
  before any grading run, with one change on 16 December 2026: when green began to require proof, three replies that had
  counted as right became "no proof", because something in them is written nowhere.

## Good to know

- If a ticket in the sample desk says *No proof found*, that can be the right answer: 3 of the 60 are meant to.
- Rovo may list the agent twice, once for each product the app is installed in. Both behave the same.
- The first check after a pause takes about 10 seconds while the app wakes up; after that about 2.
- The app calls an external AI service, so it is not eligible for "Runs on Atlassian". What is sent:
  [PRIVACY.md](PRIVACY.md).
