# How well does the check work?

These tests run **the app's own code** (`replyproof/src/pipeline/check-reply.js`): the same redaction, questions, limits and
choice of the wrong sentence. Only Jira and Confluence are replaced by the articles and bugs in the files.

All data is invented. It shows that the method works on many kinds of mistakes; it is **not** a measurement of any real
support desk. On a real desk, QA leads' Agree / Disagree votes are the measurement.

## Data

| File | What it contains |
|---|---|
| `dataset.json` | 40 short tickets: 20 right, 15 that contradict an article, 5 false "it's fixed" claims. 6 articles, 5 bugs. |
| `dataset_hard.json` | 27 harder ones: paraphrases, half-right replies, agreeing with a customer who is wrong, answers that need two facts. |
| `dataset_hard_nearmiss.json` | The same 27 with the 6 relevant articles among 24 plausible neighbours: same topics, different numbers and plans. |
| `dataset_conversations.json` | 24 longer conversations: two agents, sign-offs after the mistake, and German, Japanese and Spanish tickets against English articles. |
| `dataset_unseen.json` | 60 tickets of an energy supplier and a hospital IT help desk, with their own 14 articles and 6 bugs each. **Written and labelled by another AI model**, unedited; ReplyProof's author had not seen them before the run. |

Labels were written before any run. Replies between 0.2 and 0.8 go to a person and are counted as *not* agreeing.

## 1. Are wrong replies caught, and right ones left alone?

`run_app_eval.mjs`, SubQ Snap 1.3, 16 December 2026:

| Set | Wrong replies flagged | Right replies flagged by mistake | Right replies proven | No proof found | Sent to a person |
|---|---|---|---|---|---|
| Short | 20 / 20 | 0 / 20 | 17 | 3 | 0 |
| Harder | 13 / 13 | 0 / 14 | 12 | 2 | 0 |
| Harder, among 24 near-miss articles | 13 / 13 | 0 / 14 | 12 | 2 | 0 |
| Conversations | 13 / 13 | 0 / 11 | 11 | 0 | 0 |
| **Unseen desks** | **17 / 18** | **0 / 42** | **40** | **1** | **2** |
| All | 76 / 77 | 0 / 101 | 92 | 8 | 2 |

No wrong reply passed. Wherever a set names the article or bug (57 cases), the right one was cited; wherever it names the
wrong message (31 cases), the right message and its author were found.

The two that went to a person: an agent told a student how to replace a badge and left out that students need a sponsor (a
missing exception rather than a false statement), and a long, correct answer about report approvals.

**The 8 without proof** are right to have none. No article or bug covers a plain thank-you, "our office is closed on public
holidays", a promise that billing will call back, a login workaround, "you can safely delete the duplicates" or "internal
forwarding should still work" (6 different replies; two of them are in two sets).

## 2. What if the article is missing?

A check that only looks for contradictions says "fine" when the right article does not exist or was not found.
`run_missing_article_eval.mjs` removes the article that decides each case and checks again:

| | Cases | "Not contradicted" alone says it is fine | ReplyProof says "proven" |
|---|---|---|---|
| Wrong replies | 56 | 53 | **5** |
| Right replies | 81 | 78 | **1** |

In the 5, something else in the reply is confirmed by another source.

## 3. One invented sentence in a right reply

`run_invented_sentence_eval.mjs` adds one made-up promise ("We also restore deleted data for free.") to each of the 101 right
replies. In **87** the app quotes exactly that sentence; in 91 the reply is no longer shown as proven.

The app names a sentence only when the AI is at least 70% sure. That limit was chosen on these same replies, so expect
somewhat different numbers elsewhere.

**How much this proves.** There are 87 different right replies in these sets. None was flagged, which still allows a true
rate of false alarms of up to about 3%. The unseen desks have one labeller, the model that wrote them; a second, blind
labelling by another company's model is prepared in `make_independent.py`.

## 4. Why was it wrong?

`run_desk_eval.mjs` runs the 60 tickets of the sample desk and then the next step: is it an old version of the article,
the same other answer from several agents, or unrelated mistakes?

- 60 of 60 tickets agree with their known answers (36 right, 21 wrong, 3 without proof).
- All 4 replies that quote the old refund policy are recognised as version 1 of the article, and nothing else is.
- The article three agents dispute is found; the one with one agent's three mistakes is not.
- Of 11 drafts on open tickets, 10 get the expected answer. The other, a bare "Yes, I'm sure." after an earlier wrong reply,
  is sent to a person.

## Limits

- The articles must be found first. The app searches by the customer's question and by the agent's claims, and reads small
  knowledge bases whole. In a large one, a ticket in another language than the articles may find nothing; it is then
  reported as "no proof found", not as right.
- Only what an article or a linked bug covers can be checked.
- The sets are small: few false alarms here do not prove a low rate on a busy desk.

## Run it

```bash
SUBQ_API_KEY=... node run_app_eval.mjs            # all sets; add file names for single ones
SUBQ_API_KEY=... node run_missing_article_eval.mjs
SUBQ_API_KEY=... node run_invented_sentence_eval.mjs
SUBQ_API_KEY=... node run_desk_eval.mjs           # the sample desk, the diagnosis and the drafts
```
