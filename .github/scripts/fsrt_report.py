"""Turns FSRT's JSON reports into a pass or a fail: the scanner itself always exits with 0, whatever it finds.

Usage: python fsrt_report.py <report.json> [...]
       python fsrt_report.py --expect <n> <report.json>   the planted holes (see plant_hole.py) must be found
Every finding becomes an error on the run's page. A report that scanned nothing, or had errors, fails as well.
"""
import json
import os
import sys

if sys.argv[1] == "--expect":
    expected = int(sys.argv[2])
    with open(sys.argv[3], encoding="utf-8") as f:
        found = json.load(f).get("vulns") or []
    text = f"Self-test: the scanner found {len(found)} of {expected} planted holes"
    print(text, *(f"- {v.get('check_name')} | {v.get('description')} | {v.get('proof')}" for v in found), sep="\n")
    print(f"::{'notice' if len(found) >= expected else 'error'} title=FSRT self-test::{text}")
    if os.environ.get("GITHUB_STEP_SUMMARY"):
        with open(os.environ["GITHUB_STEP_SUMMARY"], "a", encoding="utf-8") as f:
            f.write(f"\n{text}\n")
    sys.exit(0 if len(found) >= expected else 1)

problems, lines = 0, []
for path in sys.argv[1:]:
    with open(path, encoding="utf-8") as f:
        report = json.load(f)
    scanned, findings = report.get("scanned") or [], report.get("vulns") or []
    if report.get("errors"):
        findings = [*findings, {"check_name": "Scanner error", "description": report.get("error_message", "")}]
    if not any(scanned):
        findings = [*findings, {"check_name": "Nothing scanned", "description": f"{path} lists no scanned app"}]
    problems += len(findings)
    lines.append(f"{os.path.basename(path)}: scanned {', '.join(map(str, scanned)) or 'nothing'}, {len(findings)} finding(s)")
    for v in findings:
        text = " | ".join(str(v.get(k, "")) for k in ("severity", "check_name", "description", "proof", "recommendation") if v.get(k))
        print("::error title=FSRT::" + text.replace("%", "%25").replace("\r", "").replace("\n", "%0A"))
        lines.append(f"- {text}")
print("\n".join(lines))
print(f"::notice title=FSRT::{' / '.join(l for l in lines if not l.startswith('- '))}")
if os.environ.get("GITHUB_STEP_SUMMARY"):
    with open(os.environ["GITHUB_STEP_SUMMARY"], "a", encoding="utf-8") as f:
        f.write("### Atlassian FSRT\n\n" + "\n".join(lines) + "\n")
sys.exit(1 if problems else 0)
