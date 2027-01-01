#!/usr/bin/env python3
"""Secret scan over TRACKED text files (detect-secrets). Exit 1 on any NEW hit.

Only files in `git ls-files` are scanned, so untracked node_modules or local
env files never count. Lockfiles and the baseline itself are skipped. Output
shows the detector type, file, and line only; it never prints a matched value.

`.secrets.baseline` lists findings that were reviewed and judged NOT credentials
(test sentinels, placeholders, a code alphabet, an import path). It stores only
hashes. A finding not in the baseline fails the run. To clear a new finding:
remove the value, or review it and add it to the baseline in a commit whose
message says why. Do not add real credentials to the baseline.

Run locally:  python3 scripts/secret-scan.py
CI:           .github/workflows/secret-scan.yml (detect-secrets pinned 1.5.0)
"""
import json
import os
import subprocess
import sys

SKIP_NAMES = {"package-lock.json", ".secrets.baseline"}
SKIP_SUFFIXES = (".lock",)


def tracked_text_files(root):
    out = subprocess.run(["git", "ls-files", "-z"], cwd=root, capture_output=True, check=True).stdout
    files = []
    for raw in out.split(b"\0"):
        if not raw:
            continue
        rel = raw.decode("utf-8", "surrogateescape")
        if os.path.basename(rel) in SKIP_NAMES or rel.endswith(SKIP_SUFFIXES):
            continue
        full = os.path.join(root, rel)
        if not os.path.isfile(full):
            continue
        with open(full, "rb") as fh:
            if b"\0" in fh.read(8192):  # binary, not scannable text
                continue
        files.append(rel)
    return files


def main():
    root = subprocess.run(["git", "rev-parse", "--show-toplevel"], capture_output=True, text=True, check=True).stdout.strip()
    files = tracked_text_files(root)
    if not files:
        print("secret-scan: no tracked text files found — refusing to pass silently")
        return 1
    # detect-secrets runs from the repo root so reported paths are repo-relative.
    try:
        proc = subprocess.run(["detect-secrets", "scan", *files], cwd=root, capture_output=True, text=True)
    except FileNotFoundError:
        print("secret-scan: detect-secrets is not installed (pip install detect-secrets==1.5.0) — cannot scan")
        return 1
    if proc.returncode != 0:
        print(f"secret-scan: detect-secrets failed (exit {proc.returncode}): {proc.stderr.strip()[:300]}")
        return 1
    results = json.loads(proc.stdout or "{}").get("results", {})
    baseline_path = os.path.join(root, ".secrets.baseline")
    if not os.path.isfile(baseline_path):
        print("secret-scan: .secrets.baseline is missing — refusing to run without the reviewed baseline")
        return 1
    with open(baseline_path, encoding="utf-8") as fh:
        baseline = json.load(fh).get("results", {})
    known = {(f, item["hashed_secret"]) for f, items in baseline.items() for item in items}
    hits, reviewed = [], 0
    for f, items in results.items():
        for item in items:
            if (f, item["hashed_secret"]) in known:
                reviewed += 1
            else:
                hits.append((f, item["type"], item["line_number"]))
    if hits:
        print(f"secret-scan: FAIL — {len(hits)} new potential secret(s) not in .secrets.baseline:")
        for f, typ, line in sorted(hits):
            print(f"  {typ} | {f}:{line}")
        print("Remove the value, or rotate it if it was real. See the header of scripts/secret-scan.py.")
        return 1
    print(f"secret-scan: PASS — {len(files)} tracked text files scanned; {reviewed} reviewed finding(s) in baseline; 0 new")
    return 0


if __name__ == "__main__":
    sys.exit(main())
