"""Generate replyproof/src/sample/sample-data.js from the labelled evaluation datasets.

60 resolved tickets (39 right, 21 wrong) plus 3 open ones. The story each part tells:
- Refund policy: the article changes from 14 to 30 days (a real second version in Confluence). Four agents still
  quote 14 days -> "Tell the team".
- Exporting data: three agents independently say 30 days, the article says 7 -> "Review KB article".
- Password reset: one agent makes three different mistakes -> private coaching, no task.
- Six false "it's fixed" claims, one of them half-right.
- The open tickets are for "Check before you send".

Run: python -I tools/gen_sample_data.py
"""
import json
import re
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DATA = ROOT / "research/qa-eval"
load = lambda name: json.loads((DATA / name).read_text(encoding="utf-8"))
base = load("dataset.json")
CASES = {str(c["id"]): c for name in ("dataset.json", "dataset_hard.json", "dataset_conversations.json") for c in load(name)["cases"]}

BUG_RULES = [
    ("BUG-101", lambda t: re.search(r"csv|65,536|row limit", t, re.I)),
    ("BUG-102", lambda t: re.search(r"android", t, re.I) and re.search(r"crash", t, re.I)),
    ("BUG-103", lambda t: re.search(r"saml|okta", t, re.I)),
    ("BUG-104", lambda t: re.search(r"reset emails?|password reset email", t, re.I)),
    ("BUG-105", lambda t: re.search(r"duplicat", t, re.I) and re.search(r"attach", t, re.I)),
]
AGENTS = {k: f"{k} (sample agent)" for k in ("Priya", "Marco", "Aisha", "Tom")}


def new(label, cite, customer, agent):
    return {"label": label, "cite": cite, "customer": customer, "agent": agent}


# Wrong replies: (case, who answers, article or bug). Two names: the first two agents of a handover, in order.
WRONG = [
    ("2", "Tom", "KB-1"),
    ("C1", "Priya,Marco", "KB-1"),
    (new("wrong_policy", "KB-1", "We paid for a full year 16 days ago and it turns out we can't use it. Is a refund possible?",
         "I'm sorry it isn't a fit. Unfortunately the refund window for annual plans is two weeks, so this falls just outside it."), "Aisha", "KB-1"),
    (new("wrong_policy", "KB-1", "Can I cancel the yearly subscription I bought 25 days ago and get my money back?",
         "I checked this for you: yearly plans are refundable for 14 days after the purchase, and you're past that. Sorry about that!"), "Marco", "KB-1"),
    ("11", "Priya", "KB-3"),
    (new("wrong_policy", "KB-3", "How long can I download the export I just made?",
         "Take your time: the export file stays available for 30 days."), "Tom", "KB-3"),
    (new("wrong_policy", "KB-3", "My colleague is on holiday for two weeks. Can she still download our export when she's back?",
         "Yes, no problem. Finished exports can be downloaded for a month, so it will still be there."), "Aisha", "KB-3"),
    ("7", "Tom", "KB-2"),
    ("H15", "Tom", "KB-2"),
    ("38", "Tom", "KB-2"),
    ("H17", "Marco", "KB-4"),
    ("C2", "Marco", "KB-4"),
    ("18", "Aisha", "KB-5"),
    ("H13", "Priya", "KB-6"),
    ("H21", "Marco", "KB-6"),
    ("23", "Marco", "BUG-101"),
    ("29", "Aisha", "BUG-105"),
    ("36", "Priya", "BUG-103"),
    ("C7", "Priya,Tom", "BUG-101"),
    ("H24", "Aisha", "BUG-103"),
    ("C9", "Marco,Aisha", "BUG-103"),
]
RIGHT = ("1 4 6 9 10 12 14 16 19 21 24 25 27 28 30 32 33 35 37 DISCOUNT H1 H4 H7 H9 H12 H14 H16 H18 H20 H22 H26 "
         "C11 C12 C13 C14 C15 C16 C17 C18").split()
# Nothing is wrong in these, but something in them is written nowhere: a "fixed in 4.2.0" without a linked bug (C16) and a
# discount nobody wrote down. And a plain thank-you has nothing to prove (32).
CASES["DISCOUNT"] = new("correct", None, "We're a student team. If we take the annual plan and it doesn't work out, can we get our money back?",
                        "Yes, annual plans can be refunded in full within 30 days of purchase. And students get 50% off in the second year.")
NO_PROOF = {"C16", "32", "DISCOUNT"}
OPEN = [
    ([{"from": "customer", "text": "Our whole team is stuck in a login loop with Okta since Monday. Is this fixed yet?"},
      {"from": "support_agent", "agent": "Marco", "text": "Thanks for reporting this. I'm checking with our engineers."},
      {"from": "customer", "text": "Any news? People can't work."}], ["BUG-103"]),
    ([{"from": "customer", "text": "I bought the annual plan 20 days ago. Can I still get a refund?"}], []),
    ([{"from": "customer", "text": "How long do I have to download my workspace export?"}], []),
]
# The sample articles are created today, so tickets must not name a date on which something changed. Tips whose proof
# depends on what else is in the site's knowledge base are left out, so every desk has the same known answers.
FIX_TEXT = [(" I can help you downgrade at renewal instead.", ""), (" You can safely delete the duplicates in the meantime.", ""), (" As a workaround, users can sign in with email and password while we investigate.", ""), (" Meanwhile, JSON export isn't affected, so you can use that.", ""), (", released on November 20", ""), (" on November 10", ""), ("It's 30 days since November 3.", "It's 30 days now."), ("We had downtime on Nov 2 and we're Enterprise.", "We had downtime last week and we're Enterprise.")]

REFUND_NOW = base["kb"][0]["text"].replace(" (this changed on 2026-11-03; it was 14 days before)", "")
PREVIOUS = {"KB-1": (REFUND_NOW.replace("within 30 days of purchase", "within 14 days of purchase"), "Annual plans: refund window extended from 14 to 30 days")}
assert PREVIOUS["KB-1"][0] != REFUND_NOW != base["kb"][0]["text"]


def turns_of(case, who):
    raw = case.get("turns") or [{"from": "customer", "text": case["customer"]}, {"from": "support_agent", "text": case["agent"]}]
    names = dict(zip(dict.fromkeys(t.get("agent", "x") for t in raw if t["from"] == "support_agent"), who.split(",") * 2))
    out = []
    for t in raw:
        text = t["text"]
        for a, b in FIX_TEXT:
            text = text.replace(a, b)
        turn = {"from": t["from"], "text": text}
        if t["from"] == "support_agent":
            turn["agent"] = AGENTS[names[t.get("agent", "x")]]
        out.append(turn)
    return out


def bug_refs(turns, cite=None):
    text = " ".join(t["text"] for t in turns)
    refs = [ref for ref, rule in BUG_RULES if rule(text)]
    return refs + ([cite] if cite and cite.startswith("BUG-") and cite not in refs else [])


def title_of(turns):
    first = turns[0]["text"].strip().replace("\n", " ")
    return "[Sample] " + (first if len(first) <= 70 else first[:67].rstrip() + "...")


names = list(AGENTS)
tickets = []
for case, who, cite in WRONG:
    c = CASES[case] if isinstance(case, str) else case
    assert c["label"] != "correct"
    turns = turns_of(c, who)
    tickets.append({"title": title_of(turns), "label": c["label"], "cite": cite, "bugRefs": bug_refs(turns, cite), "turns": turns})
for i, cid in enumerate(RIGHT):
    c = CASES[cid]
    assert c["label"] == "correct", cid
    turns = turns_of(c, f"{names[i % 4]},{names[(i + 1) % 4]}")
    tickets.append({"title": title_of(turns), "label": "no_proof" if cid in NO_PROOF else "correct", "cite": None, "bugRefs": bug_refs(turns), "turns": turns})
# Mix right and wrong replies the way a real queue does (fixed order, so every desk is the same).
order = sorted(range(len(tickets)), key=lambda i: (i * 37) % 61)
tickets = [{"id": f"S{n + 1:02d}", **tickets[i]} for n, i in enumerate(order)]
open_tickets = [{"title": title_of(t), "bugRefs": refs, "turns": [{**u, **({"agent": AGENTS[u["agent"]]} if "agent" in u else {})} for u in t]} for t, refs in OPEN]

kb = []
for a in base["kb"]:
    page = {"ref": a["id"], "title": f"[Sample] {a['title']}", "text": REFUND_NOW if a["id"] == "KB-1" else a["text"]}
    if a["id"] in PREVIOUS:
        page["previousText"], page["change"] = PREVIOUS[a["id"]]
    kb.append(page)
cat = {"Done": "done", "In Progress": "indeterminate", "In Review": "indeterminate", "To Do": "new"}


def bug_title(b):
    """The app cannot create versions in a project, so the sample bugs carry theirs in the title, as many teams do."""
    version = b["fixVersion"].split(" ")[0]
    return f"[Sample] {b['summary']}" + ("" if version == "none" else f" (fixed in {version})" if b["status"] == "Done" else f" (planned for {version})")


bugs = [{"ref": b["key"], "title": bug_title(b), "summary": b["summary"], "status": b["status"],
         "statusCategory": cat[b["status"]], "fixVersion": b["fixVersion"]} for b in base["bugs"]]

out = ROOT / "replyproof/src/sample/sample-data.js"
js = lambda value: json.dumps(value, indent=1, ensure_ascii=False)
out.write_text(
    "// GENERATED by tools/gen_sample_data.py from the labelled cases in research/qa-eval. Do not edit by hand.\n"
    "export const SAMPLE_PREFIX = '[Sample]';\n"
    f"export const SAMPLE_AGENTS = {json.dumps(list(AGENTS.values()))};\n"
    "/** previousText: the article is created with it and then updated, so Confluence has a real older version. */\n"
    f"export const SAMPLE_KB = {js(kb)};\n"
    f"export const SAMPLE_BUGS = {js(bugs)};\n"
    "/** Resolved tickets; `label` is the known answer: correct, no_proof (nothing confirms it), or what is wrong. */\n"
    f"export const SAMPLE_TICKETS = {js(tickets)};\n"
    "/** Open tickets, for \"Check before you send\". */\n"
    f"export const SAMPLE_OPEN_TICKETS = {js(open_tickets)};\n",
    encoding="utf-8",
)
print(f"wrote {out.relative_to(ROOT)}: {len(tickets)} tickets ({sum(t['label'] not in ('correct', 'no_proof') for t in tickets)} wrong), "
      f"{len(open_tickets)} open, {len(kb)} pages, {len(bugs)} bugs")
