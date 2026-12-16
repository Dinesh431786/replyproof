"""Turns FSRT's JSON reports into a pass or a fail: the scanner itself always exits with 0, whatever it finds.

Usage: python fsrt_report.py <report.json> [...]
Every finding becomes an error on the run's page. A report that scanned nothing, or had errors, fails as well.
"""
import json
import os
import sys

problems, lines = 0, []
for path in sys.argv[1:]:
    with open(path, encoding="utf-8") as f:
        report = json.load(f)
    scanned, findings = report.get("scanned") or [], report.get("vulns") or []
    if report.get("errors"):
        findings = [*findings, {"check_name": "Scanner error", "description": report.get("error_message", "")}]
    if not scanned:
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
