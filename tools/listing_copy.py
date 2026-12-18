"""Builds the paid Marketplace copy of ReplyProof in build/listing/ from the same code.

Why a copy: Atlassian lists Jira + Confluence apps only as paid apps, and a licensed app can no longer be shared by
installation link. So the app judges install (replyproof/, shared by link) stays unlicensed, and the Marketplace gets a
second app ID built from the same code. The manifest differs in three places only:
- app.id: the listing copy's own id, from tools/listing-app-id.txt (written once, after `forge register`);
- app.licensing.enabled: true;
- the grading trigger and the hourly and nightly jobs get `filter: appIsLicensed: true`, so Forge does not start them
  while a site's subscription is inactive. Deleting results, install hooks and the weekly privacy report always run.
Code, modules, scopes and egress are identical; node_modules is linked, not copied.

Usage: python -I tools/listing_copy.py      then run forge commands (via tools/forge.py) inside build/listing
"""
import os
import pathlib
import shutil
import subprocess
import sys

ROOT = pathlib.Path(__file__).resolve().parent.parent
APP = ROOT / "replyproof"
OUT = ROOT / "build" / "listing"
ID_FILE = ROOT / "tools" / "listing-app-id.txt"
JUDGED_ID = "8ed6d149-c84e-4312-898f-2b2f238e5209"  # the copy judges install: must never get the licensed manifest
PLACEHOLDER = "ari:cloud:ecosystem::app/00000000-0000-0000-0000-000000000000"  # deploys nowhere; `forge register` replaces it


def replace_once(text: str, old: str, new: str) -> str:
    if text.count(old) != 1:
        sys.exit(f"manifest.yml: expected exactly one {old!r}, found {text.count(old)}")
    return text.replace(old, new)


def listing_manifest() -> str:
    text = (APP / "manifest.yml").read_text(encoding="utf-8").replace("\r\n", "\n")
    listing_id = ID_FILE.read_text(encoding="utf-8").strip() if ID_FILE.exists() else PLACEHOLDER
    if JUDGED_ID in listing_id:
        sys.exit("tools/listing-app-id.txt holds the judged app's id; refusing.")
    text = replace_once(text, f"  id: ari:cloud:ecosystem::app/{JUDGED_ID}\n",
                        f"  id: {listing_id}\n  licensing:\n    enabled: true\n")
    licensed = "      filter:\n        appIsLicensed: true\n"
    text = replace_once(text, "        - avi:jira:updated:issue\n", "        - avi:jira:updated:issue\n" + licensed)
    text = replace_once(text, "      function: sweep\n      interval: hour\n", "      function: sweep\n      interval: hour\n" + licensed)
    text = replace_once(text, "      function: nightly-stale\n      interval: day\n", "      function: nightly-stale\n      interval: day\n" + licensed)
    if JUDGED_ID in text:
        sys.exit("The listing manifest still names the judged app; refusing.")
    return text


def link_node_modules() -> None:
    link = OUT / "node_modules"
    if link.exists():
        return
    if os.name == "nt":
        subprocess.run(["cmd", "/c", "mklink", "/J", str(link), str(APP / "node_modules")], check=True, capture_output=True)
    else:
        link.symlink_to(APP / "node_modules", target_is_directory=True)


def main() -> None:
    manifest = listing_manifest()
    OUT.mkdir(parents=True, exist_ok=True)
    # Only real copies are removed and rebuilt; the node_modules link is left alone (never walked into).
    for name in ("src", "static", "skills"):
        target = OUT / name
        if target.is_symlink() or getattr(os.path, "isjunction", lambda _: False)(target):
            sys.exit(f"{target} is a link; refusing to touch it.")
        if target.exists():
            shutil.rmtree(target)
        shutil.copytree(APP / name, target)
    for name in ("package.json", "package-lock.json"):
        shutil.copy2(APP / name, OUT / name)
    (OUT / "manifest.yml").write_text(manifest, encoding="utf-8", newline="\n")
    link_node_modules()
    state = "registered" if ID_FILE.exists() else "NOT registered yet: run `forge register` in build/listing"
    print(f"Listing copy built in {OUT.relative_to(ROOT)} ({state}).")


if __name__ == "__main__":
    main()
