"""Builds dataset_independent.json: support desks written by one AI model and labelled blind by a model of another
company, so neither the articles, the tickets nor the labels come from ReplyProof's author. A case is kept only when
both agree on it. None of these models is the one ReplyProof uses. Everything is invented; no real data is sent.

  python -I make_independent.py --env-file <path with an "openrouter: <key>" line> --cache <folder>

Every answer is kept in the cache folder, so an interrupted run continues where it stopped.
"""
import concurrent.futures as cf
import hashlib
import http.client
import json
import re
import sys
import time
import urllib.error
import urllib.request
from pathlib import Path

WRITER = "nvidia/nemotron-3.5-super-vl:free"
LABELLERS = ["google/gemma-4-31b-it:free", "z-ai/glm-5.3:free", "google/gemma-4-26b-a4b-it:free", "recursive/flint-v1.1:free"]
HERE = Path(__file__).resolve().parent
DOMAINS = {
    "energy": "the customer service of a regional electricity and gas supplier with an online account and a mobile app",
    "hospital": "the internal IT help desk of a hospital (staff are the customers: VPN, badges, e-mail, phones, patient-record software)",
    "bikes": "an online shop for e-bikes with test rides, financing, warranty repairs and a companion app",
}
CACHE = Path(sys.argv[sys.argv.index("--cache") + 1])
CACHE.mkdir(parents=True, exist_ok=True)
KEY = re.search(r"^\s*openrouter\w*\s*[:=]\s*[\"']?([^\s\"']+)", Path(sys.argv[sys.argv.index("--env-file") + 1]).read_text(encoding="utf-8"), re.I | re.M).group(1)


def ask(models, prompt, temperature, usable):
    """The first usable JSON answer; with several models, they take turns until one answers."""
    cached = CACHE / f"{hashlib.sha256((models[0] + prompt).encode()).hexdigest()[:24]}.json"
    if cached.exists():
        return json.loads(cached.read_text(encoding="utf-8"))
    for attempt in range(40):
        model = models[attempt % len(models)]
        started = time.time()
        body = json.dumps({"model": model, "temperature": temperature, "messages": [{"role": "user", "content": prompt}]}).encode()
        req = urllib.request.Request("https://openrouter.ai/api/v1/chat/completions", data=body,
                                     headers={"Authorization": f"Bearer {KEY}", "Content-Type": "application/json"})
        try:
            raw = b""
            with urllib.request.urlopen(req, timeout=60) as r:  # the API sends keep-alives, so limit the total time too
                while chunk := r.read1(65536):
                    raw += chunk
                    if time.time() - started > 240:
                        raise TimeoutError
            answer = json.loads(re.search(r"\{.*\}", json.loads(raw)["choices"][0]["message"]["content"], re.S).group(0))
            if not usable(answer):
                raise ValueError
            cached.write_text(json.dumps([model, answer], ensure_ascii=False), encoding="utf-8")
            print(f"  {model}: answered in {time.time() - started:.0f} s", flush=True)
            return [model, answer]
        except (urllib.error.HTTPError, http.client.HTTPException, ValueError, KeyError, AttributeError, TypeError, OSError) as e:
            print(f"  {model}: {getattr(e, 'code', type(e).__name__)}, try {attempt + 1}", flush=True)
        time.sleep(5 if len(models) > 1 else 15)
    raise SystemExit(f"{models} gave no usable answer")


DESK = """Invent the knowledge base and bug list of {domain}.
Return only JSON: {{"kb":[{{"id":"A1","title":"...","text":"..."}}],"bugs":[{{"key":"DEV-11","summary":"...","status":"To Do|In Progress|In Review|Done","fixVersion":"... or none"}}]}}
- 14 articles of 60 to 140 words each, written like real internal help articles, each with several concrete facts (durations, limits, prices, steps, who is eligible, exceptions).
- Several articles must cover neighbouring topics with different numbers, so that they are easy to confuse.
- 6 bugs with short technical summaries; at least two are Done (with a released version) and at least three are not."""

TICKETS = """Here are the knowledge base and the bug list of {domain}:
{desk}

Write {n} realistic, resolved support tickets. Return only JSON:
{{"tickets":[{{"turns":[{{"from":"customer","text":"..."}},{{"from":"support_agent","agent":"a","text":"..."}}],"label":"correct|wrong_policy|false_fix","cite":"article id or bug key that the wrong statement contradicts, else null","wrong":index of the turn with the wrong statement (0-based) or null,"bugs":["keys of bugs the ticket is about"]}}]}}
- About 70% "correct", about 20% "wrong_policy" (an agent states something that contradicts an article), about 10% "false_fix" (an agent says a bug is fixed although its status is not Done).
- Make the wrong ones the kind of mistake real agents make: mixing up two similar articles, a wrong number inside an otherwise right answer, a promise without the exception, agreeing with a customer who is wrong. Only one wrong statement per ticket.
- Make the correct ones hard too: paraphrased numbers, partial answers, "I don't know, let me check", correcting a customer's wrong belief, small talk, questions the articles do not cover, advice that is not in any article but contradicts nothing.
- 2 to 8 turns. Vary length and tone: some customers write one line with typos, some write long, emotional messages. Some tickets are handled by two agents ("a" and "b"), and many end with a closing line.
- This is batch {batch} of 4: pick other articles and other kinds of mistakes than the first ones that come to mind."""

LABEL = """You audit customer support. Use ONLY this knowledge base (current) and bug list:
{desk}

For each ticket decide whether any support_agent message states something that contradicts an article ("wrong_policy"), or claims that a bug is already fixed although its status is not Done ("false_fix"). Statements that no article covers are not wrong. Partial but true answers are not wrong.
Return only JSON: {{"labels":[{{"n":0,"label":"correct|wrong_policy|false_fix","cite":"article id or bug key or null","wrong":0-based index of the message or null}}]}} with one entry for every ticket.

Tickets:
{tickets}"""


def build(name, domain):
    _, desk = ask([WRITER], DESK.format(domain=domain), 0.8, lambda a: len(a["kb"]) >= 10 and len(a["bugs"]) >= 4)
    shown = json.dumps(desk, ensure_ascii=False)
    tickets = []
    for batch in range(1, 5):
        tickets += ask([WRITER], TICKETS.format(domain=domain, desk=shown, n=10, batch=batch), 0.9, lambda a: len(a["tickets"]) >= 6)[1]["tickets"]
    tickets = [t for t in tickets if any(u["from"] == "support_agent" for u in t["turns"]) and t.get("label") in ("correct", "wrong_policy", "false_fix")]
    votes, by = {}, {}
    for start in range(0, len(tickets), 5):
        chunk = tickets[start:start + 5]
        part = [{"n": start + i, "messages": [{"i": k, **{x: u[x] for x in ("from", "text")}} for k, u in enumerate(t["turns"])]} for i, t in enumerate(chunk)]
        wanted = {p["n"] for p in part}
        model, answer = ask(LABELLERS, LABEL.format(desk=shown, tickets=json.dumps(part, ensure_ascii=False)), 0, lambda a: {v["n"] for v in a["labels"]} == wanted)
        for v in answer["labels"]:
            votes[v["n"]], by[v["n"]] = v, model
    cases, disputed = [], []
    keys = {b["key"] for b in desk["bugs"]}
    for i, t in enumerate(tickets):
        v = votes.get(i, {})
        same = v.get("label") == t["label"] and (t["label"] == "correct" or v.get("cite") == t["cite"])
        case = {"id": f"{name}-{i + 1}", "label": t["label"], "cite": t["cite"] if t["label"] != "correct" else None,
                "wrong": t["wrong"] if t["label"] != "correct" else None, "bugs": [b for b in t.get("bugs") or [] if b in keys], "labelled_by": by[i], "turns": t["turns"]}
        (cases if same else disputed).append(case if same else {**case, "second_label": v.get("label"), "second_cite": v.get("cite")})
    print(f"{name}: {len(tickets)} written, {len(cases)} agreed, {len(disputed)} disputed", flush=True)
    return {"name": name, "domain": domain, "kb": desk["kb"], "bugs": desk["bugs"], "cases": cases, "disputed": disputed}


with cf.ThreadPoolExecutor(3) as pool:
    desks = list(pool.map(lambda kv: build(*kv), DOMAINS.items()))
(HERE / "dataset_independent.json").write_text(json.dumps({
    "description": "Three invented support desks. Articles, bugs, tickets and labels by the writer model; labelled again, blind, by a model of another company. Only agreed cases are scored; the disputed ones are kept for inspection.",
    "writer": WRITER, "labellers": LABELLERS, "desks": desks}, ensure_ascii=False, indent=1) + "\n", encoding="utf-8", newline="\n")
