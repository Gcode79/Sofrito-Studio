#!/usr/bin/env python3
"""
Contract tests for scripts/verify_all.py (audit finding 2, 2026-11-09).

The old harness scanned roots that no longer exist (deploy/, cloudflare/src,
mailer/, buttondown/) and reported PASS for checks that had scanned zero
files, exiting 0 with "all green — safe to commit / deploy" while the active
application (pivot-site) was never examined.

The repaired harness must:
  1. exit 0 on the healthy tree and print one line per check in the form
     "CHECK <NAME>: PASS|FAIL|SKIPPED (N files scanned)", with the JS check
     scanning the active application's sources;
  2. exit non-zero when a required application root (pivot-site) is absent;
  3. exit non-zero when a syntax error is planted in the active
     application's sources;
  4. distinguish SKIPPED from PASS in --quick mode and never count a
     skipped check as passed;
  5. never claim more than the checks prove (no "safe to commit / deploy").

Run: python3 scripts/test_verify_all.py   (exit 0 = contract holds)
"""
import re
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
FAILURES = []


def run_harness(cwd, *args):
    # Run the harness that lives in the tree under test (it roots itself
    # at its own __file__), so mutation copies exercise their own copy.
    return subprocess.run(
        [sys.executable, str(Path(cwd) / "scripts" / "verify_all.py"), *args],
        cwd=cwd, capture_output=True, text=True, timeout=600,
    )


def check(label, cond, detail=""):
    print(("PASS " if cond else "FAIL ") + label + (f" — {detail}" if detail and not cond else ""))
    if not cond:
        FAILURES.append(label)


def copy_tree(dst):
    shutil.copytree(
        ROOT, dst,
        ignore=shutil.ignore_patterns(".git", "node_modules", ".wrangler", "__pycache__"),
    )


def main():
    # 1) healthy tree: green, per-check report, active app actually scanned
    r = run_harness(ROOT)
    out = r.stdout + r.stderr
    check("healthy tree exits 0", r.returncode == 0, f"exit={r.returncode}")
    found = re.findall(r"CHECK ([A-Z-]+): (PASS|FAIL|SKIPPED) \((\d+) files scanned\)", out)
    lines = {name: (status, int(n)) for name, status, n in found}
    check("per-check report lines present", len(lines) >= 6, f"found {len(lines)}")
    js_scanned = lines.get("JS", ("", 0))[1]
    check("JS check scanned the active app (>20 files)", js_scanned > 20, f"scanned={js_scanned}")
    check("report does not overclaim ('safe to commit')", "safe to commit" not in out)

    # 4) --quick: skips are reported as SKIPPED and not counted as passed
    rq = run_harness(ROOT, "--quick")
    outq = rq.stdout + rq.stderr
    check("--quick exits 0 on healthy tree", rq.returncode == 0, f"exit={rq.returncode}")
    check("--quick reports at least one SKIPPED check", "SKIPPED" in outq)
    m = re.search(r"(\d+) passed, (\d+) failed, (\d+) skipped", outq)
    check("--quick summary separates passed/failed/skipped", m is not None)
    if m:
        check("skipped count is nonzero in --quick", int(m.group(3)) >= 1)

    with tempfile.TemporaryDirectory() as td:
        # 2) required root absent -> failure, never a vacuous pass
        t2 = Path(td) / "no-pivot"
        copy_tree(t2)
        shutil.rmtree(t2 / "pivot-site")
        r2 = run_harness(t2)
        check("missing pivot-site root exits non-zero", r2.returncode != 0,
              f"exit={r2.returncode}")

        # 3) planted syntax error in the active app -> failure
        t3 = Path(td) / "broken"
        copy_tree(t3)
        target = t3 / "pivot-site" / "src" / "lib" / "email.js"
        target.write_text(target.read_text(encoding="utf-8") + "\nconst broken = ;\n",
                          encoding="utf-8")
        r3 = run_harness(t3)
        check("planted JS syntax error exits non-zero", r3.returncode != 0,
              f"exit={r3.returncode}")

    total = 10
    print(f"\n{total - len(FAILURES)}/{total} contract assertions passed" if not FAILURES
          else f"\nCONTRACT FAILURES: {FAILURES}")
    sys.exit(1 if FAILURES else 0)


if __name__ == "__main__":
    main()
