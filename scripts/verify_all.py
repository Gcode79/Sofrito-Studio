#!/usr/bin/env python3
"""
Sofrito Studio — pre-commit verification harness (repaired 2026-11-09).

Audit finding 2: the previous harness scanned roots that no longer exist
(deploy/, cloudflare/src, mailer/, buttondown/) and counted PASS for
checks that had scanned zero files, exiting 0 with an unbounded
"all green — safe to commit / deploy" claim while the active
application was never examined.

This repair is built on an explicit inventory of the active roots:

  REQUIRED ROOTS (a required root that is absent, or a required check
  that scans zero files, is a FAILURE — never a pass):
    pivot-site/   the application (Worker src, public site, scripts)
    ii-site/      the Impossible Interiors static site
    .github/workflows/, scripts/

Every check prints one line:
  CHECK <NAME>: PASS|FAIL|SKIPPED (N files scanned)
SKIPPED is used only where a check genuinely does not apply (the
--quick asset crawl, or an optional file class that is absent) and is
never counted as a pass. The summary separates passed/failed/skipped,
and the closing line states only what the checks prove: this harness
verifies source; it does not certify deployment readiness.

Usage:
  python scripts/verify_all.py                # full check (default)
  python scripts/verify_all.py --quick        # skip the slow asset crawl
  python scripts/test_verify_all.py           # contract tests for this file
"""
import datetime
import html.parser
import json
import os
import re
import subprocess
import sys
from pathlib import Path

# Encode-safe output (git hooks / Windows consoles can default to cp1252)
for stream in (sys.stdout, sys.stderr):
    try:
        stream.reconfigure(encoding="utf-8", errors="replace")
    except Exception:
        pass

ROOT = Path(__file__).resolve().parent.parent
QUICK = "--quick" in sys.argv

PIVOT = ROOT / "pivot-site"
II_SITE = ROOT / "ii-site"
REQUIRED_ROOTS = [PIVOT, II_SITE]

FAILURES = []
WARNINGS = []
RESULTS = []  # (name, status, files_scanned)


def fail(area, msg):
    FAILURES.append(f"[{area}] {msg}")


def warn(area, msg):
    WARNINGS.append(f"[{area}] {msg}")


def report(name, status, scanned):
    RESULTS.append((name, status, scanned))
    print(f"CHECK {name}: {status} ({scanned} files scanned)")


def run(cmd, **kw):
    return subprocess.run(cmd, capture_output=True, text=True, shell=False, **kw)


def files_under(base, pattern, recursive=True):
    if not base.exists():
        return []
    it = base.rglob(pattern) if recursive else base.glob(pattern)
    return sorted(p for p in it if "node_modules" not in p.parts and ".wrangler" not in p.parts)


# ------------------------------------------------------------------
# 0) Required roots inventory
# ------------------------------------------------------------------
def check_roots():
    missing = [str(p.relative_to(ROOT)) for p in REQUIRED_ROOTS if not p.exists()]
    for m in missing:
        fail("ROOTS", f"required application root is absent: {m}")
    report("ROOTS", "FAIL" if missing else "PASS", len(REQUIRED_ROOTS) - len(missing))


# ------------------------------------------------------------------
# 1) JavaScript syntax — the active application's JS
# ------------------------------------------------------------------
def js_files():
    files = files_under(PIVOT / "src", "*.js")
    files += files_under(PIVOT / "scripts", "*.js", recursive=False)
    files += files_under(PIVOT / "scripts", "*.mjs", recursive=False)
    files += files_under(PIVOT / "public" / "js", "*.js", recursive=False)
    return sorted(set(files))


def check_js():
    files = js_files()
    if not files:
        fail("JS", "no JavaScript files found under pivot-site — required root empty")
        report("JS", "FAIL", 0)
        return
    bad = 0
    for f in files:
        r = run(["node", "--check", str(f)])
        if r.returncode != 0:
            bad += 1
            fail("JS", f"{f.relative_to(ROOT)}: {r.stderr.strip()[:200]}")
    report("JS", "FAIL" if bad else "PASS", len(files))


# ------------------------------------------------------------------
# 2) Python compile — repo + pivot-site scripts
# ------------------------------------------------------------------
def check_py():
    files = files_under(ROOT / "scripts", "*.py") + files_under(PIVOT / "scripts", "*.py")
    files = sorted(set(files))
    if not files:
        fail("PY", "no Python files found under scripts/ — required root empty")
        report("PY", "FAIL", 0)
        return
    bad = 0
    for f in files:
        r = run([sys.executable, "-m", "py_compile", str(f)])
        if r.returncode != 0:
            bad += 1
            fail("PY", f"{f.relative_to(ROOT)}: {r.stderr.strip()[:200]}")
    report("PY", "FAIL" if bad else "PASS", len(files))


# ------------------------------------------------------------------
# 3) PowerShell parse — optional file class (SKIPPED when absent)
# ------------------------------------------------------------------
def check_ps():
    files = files_under(ROOT / "scripts", "*.ps1", recursive=False)
    if not files:
        report("PS", "SKIPPED", 0)
        return
    bad = 0
    for f in files:
        try:
            from System.Management.Automation.Language import Parser  # noqa
            tokens, errs = Parser.ParseFile(str(f), None, None)
            if errs and errs.Count:
                bad += 1
                fail("PS", f"{f.relative_to(ROOT)}: {errs[0].Message}")
        except Exception:
            # No PowerShell host available (e.g., on non-Windows) — fall back to a cheap brace/paren scan
            src = f.read_text(encoding="utf-8", errors="ignore")
            for open_ch, close_ch in (("{", "}"), ("(", ")")):
                if src.count(open_ch) != src.count(close_ch):
                    bad += 1
                    fail("PS", f"{f.relative_to(ROOT)}: unbalanced {open_ch}{close_ch}")
    report("PS", "FAIL" if bad else "PASS", len(files))


# ------------------------------------------------------------------
# 4) JSON validity — every JSON file outside node_modules
# ------------------------------------------------------------------
def check_json():
    files = [p for p in ROOT.rglob("*.json")
             if "node_modules" not in p.parts and ".git" not in p.parts
             and ".wrangler" not in p.parts]
    files = sorted(set(files))
    if not files:
        fail("JSON", "no JSON files found — required inventory empty")
        report("JSON", "FAIL", 0)
        return
    bad = 0
    for f in files:
        try:
            json.loads(f.read_text(encoding="utf-8"))
        except Exception as e:
            bad += 1
            fail("JSON", f"{f.relative_to(ROOT)}: {e}")
    report("JSON", "FAIL" if bad else "PASS", len(files))


# ------------------------------------------------------------------
# 5) HTML well-formedness — pivot-site public + email templates + ii-site
# ------------------------------------------------------------------
VOID = {"img", "br", "meta", "link", "input", "hr", "source", "track", "wbr", "base", "col", "embed", "area"}


class HtmlCheck(html.parser.HTMLParser):
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.stack = []
        self.errs = []

    def handle_starttag(self, tag, attrs):
        if tag not in VOID:
            self.stack.append(tag)

    def handle_startendtag(self, tag, attrs):
        # Self-closing form (<img ... />): a complete element. The old
        # harness let HTMLParser's default turn this into start+end and
        # then reported a phantom "stray </img>" — a checker bug, not a
        # page defect.
        pass

    def handle_endtag(self, tag):
        if tag in VOID:
            return  # void elements have no end tag to match
        if self.stack and self.stack[-1] == tag:
            self.stack.pop()
        elif tag in self.stack:
            while self.stack and self.stack[-1] != tag:
                self.errs.append("unclosed <" + self.stack.pop() + ">")
            self.stack.pop()
        else:
            self.errs.append("stray </" + tag + ">")


def html_files():
    files = files_under(PIVOT / "public", "*.html")
    files += files_under(PIVOT / "src" / "emails", "*.html", recursive=False)
    files += files_under(II_SITE, "*.html")
    return sorted(set(files))


def check_html():
    files = html_files()
    if not files:
        fail("HTML", "no HTML files found in the active roots — required inventory empty")
        report("HTML", "FAIL", 0)
        return
    bad = 0
    for f in files:
        parser = HtmlCheck()
        parser.feed(f.read_text(encoding="utf-8", errors="ignore"))
        leftovers = [t for t in parser.stack if t not in ("html", "body")]
        if parser.errs or leftovers:
            bad += 1
            fail("HTML", f"{f.relative_to(ROOT)}: {parser.errs[:3]} unclosed={leftovers[:3]}")
    report("HTML", "FAIL" if bad else "PASS", len(files))


# ------------------------------------------------------------------
# 6) Internal asset/link resolution — each site against its own root
# ------------------------------------------------------------------
def check_assets():
    if QUICK:
        report("ASSETS", "SKIPPED", 0)
        return
    href_re = re.compile(r'(?:href|src)="([^"]+)"')
    srcset_re = re.compile(r'srcset="([^"]+)"')
    bg_re = re.compile(r"background-image:\s*url\(['\"]?([^)'\"]+)['\"]?\)")
    missing = set()
    scanned = 0
    pages = 0
    for site_root in (PIVOT / "public", II_SITE):
        if not site_root.exists():
            fail("ASSETS", f"site root absent: {site_root.relative_to(ROOT)}")
            continue
        for f in site_root.rglob("*.html"):
            pages += 1
            src = f.read_text(encoding="utf-8", errors="ignore")
            page_dir = f.parent
            refs = href_re.findall(src) + bg_re.findall(src)
            for srcset in srcset_re.findall(src):
                refs += [c.strip().split()[0] for c in srcset.split(",")]
            for ref in refs:
                scanned += 1
                if not ref or ref.startswith(("#", "mailto:", "tel:", "data:", "javascript:", "http://", "https://", "//")):
                    continue
                ref_path = ref.split("?")[0].split("#")[0]
                if not ref_path:
                    continue
                # Root-absolute (/x) resolves against the site root; relative against the page dir.
                # Directory routes resolve the way the hosts serve them: /x -> x.html or x/index.html.
                base = site_root if ref_path.startswith("/") else page_dir
                target = (base / ref_path.lstrip("/")).resolve()
                if target.exists():
                    continue
                if (target.with_suffix(".html")).exists() or (target / "index.html").exists():
                    continue
                missing.add((f.relative_to(ROOT), ref))
    if missing:
        for page, ref in sorted(missing)[:25]:
            fail("ASSETS", f"{page} -> {ref}")
        if len(missing) > 25:
            fail("ASSETS", f"... and {len(missing) - 25} more")
    report("ASSETS", "FAIL" if missing else "PASS", pages)


# ------------------------------------------------------------------
# 7) Workflow references + YAML validity
# ------------------------------------------------------------------
def check_workflows():
    wf_dir = ROOT / ".github" / "workflows"
    files = sorted(wf_dir.glob("*.yml")) + sorted(wf_dir.glob("*.yaml"))
    if not files:
        fail("WORKFLOW", "no workflow files found — required root empty")
        report("WORKFLOW", "FAIL", 0)
        return
    bad = 0
    try:
        import yaml  # noqa
        have_yaml = True
    except Exception:
        have_yaml = False
    for f in files:
        try:
            if have_yaml:
                yaml.safe_load(f.read_text(encoding="utf-8"))
        except Exception as e:
            bad += 1
            fail("WORKFLOW", f"{f.name}: YAML invalid: {e}")
        text = f.read_text(encoding="utf-8")
        wds = re.findall(r"working-directory:\s*(\S+)", text)
        for m in re.finditer(r"python3?\s+([^\s\"']+\.py)", text):
            script = m.group(1)
            if not (ROOT / script).exists() and not any((ROOT / wd / script).exists() for wd in wds):
                bad += 1
                fail("WORKFLOW", f"{f.name} -> missing script: {script}")
        for m in re.finditer(r"node\s+(?:--test\s+)?([^\s\"']+\.(?:js|mjs))", text):
            script = m.group(1)
            if not (ROOT / script).exists() and not any((ROOT / wd / script).exists() for wd in wds):
                bad += 1
                fail("WORKFLOW", f"{f.name} -> missing script: {script}")
    report("WORKFLOW", "FAIL" if bad else "PASS", len(files))


# ------------------------------------------------------------------
# 8) Worker imports resolve locally (pivot-site/src)
# ------------------------------------------------------------------
def check_worker_imports():
    files = files_under(PIVOT / "src", "*.js")
    if not files:
        fail("WORKER-IMPORTS", "no worker sources found — required root empty")
        report("WORKER-IMPORTS", "FAIL", 0)
        return
    bad = 0
    for f in files:
        for m in re.finditer(r'from\s+"(\.\.?/[^"]+)"', f.read_text(encoding="utf-8")):
            resolved = (f.parent / m.group(1)).resolve()
            if not resolved.exists():
                bad += 1
                fail("WORKER-IMPORTS", f"{f.relative_to(ROOT)} -> unresolved import {m.group(1)}")
    report("WORKER-IMPORTS", "FAIL" if bad else "PASS", len(files))


# ------------------------------------------------------------------
# 8b) Worker entry modules load under the repo's own HTML loader
#     (catches ReferenceError / bad-import failures syntax checks miss)
# ------------------------------------------------------------------
def check_worker_loads():
    entries = [PIVOT / "src" / "worker.js", PIVOT / "src" / "lib" / "email.js"]
    present = [e for e in entries if e.exists()]
    if not present:
        fail("WORKER-LOAD", "worker entry modules not found — required root empty")
        report("WORKER-LOAD", "FAIL", 0)
        return
    bad = 0
    for entry in present:
        code = (
            "import { register } from 'node:module';"
            "register('./html-loader.mjs', new URL('./scripts/', import.meta.url));"
            f"await import({json.dumps('file:///' + str(entry).replace(os.sep, '/'))});"
        )
        r = run(["node", "--input-type=module", "-e", code], cwd=str(PIVOT))
        if r.returncode != 0:
            bad += 1
            fail("WORKER-LOAD", f"{entry.relative_to(ROOT)}: {r.stderr.strip()[:200]}")
    report("WORKER-LOAD", "FAIL" if bad else "PASS", len(present))


# ------------------------------------------------------------------
# 9) Automation spike patterns (Python sources)
# ------------------------------------------------------------------
def check_spikes():
    files = files_under(ROOT / "scripts", "*.py") + files_under(PIVOT / "scripts", "*.py")
    files = sorted(set(files))
    if not files:
        fail("AUTOMATION", "no Python sources found — required inventory empty")
        report("AUTOMATION", "FAIL", 0)
        return
    risky = []
    for f in files:
        if f.name == "verify_all.py":
            continue  # this file declares the patterns it scans for
        src = f.read_text(encoding="utf-8", errors="ignore")
        for m in re.finditer(r"while\s+True", src):
            body_break = src[m.end():].find("break") < src[m.end():].find("\ndef ")
            if not body_break:
                risky.append((f.relative_to(ROOT), "while True without break"))
        for pat in ("time.sleep(0)", "for i in itertools.count()"):
            if pat in src:
                risky.append((f.relative_to(ROOT), pat))
    for r in risky:
        fail("AUTOMATION", f"{r[0]}: {r[1]}")
    report("AUTOMATION", "FAIL" if risky else "PASS", len(files))


# ------------------------------------------------------------------
# 10) SEO indexing hygiene (warning-level; folded 2026-10-23)
# ------------------------------------------------------------------
def check_seo_indexing():
    # Pages only: email templates are not indexed web pages, and flagging
    # them for a missing canonical link is category noise.
    files = [f for f in html_files() if "src/emails" not in str(f)]
    if not files:
        fail("SEO", "no HTML files found — required inventory empty")
        report("SEO", "FAIL", 0)
        return
    issues = 0
    for f in files:
        text = f.read_text(encoding="utf-8", errors="ignore")
        if not re.search(r'<link[^>]*rel=["\']canonical["\']', text):
            warn("SEO", f"{f.relative_to(ROOT)}: no canonical link")
            issues += 1
        if re.search(r'<meta[^>]*name=["\']robots["\'][^>]*content=["\'][^"\']*noindex', text):
            warn("SEO", f"{f.relative_to(ROOT)}: noindex (confirm intentional)")
            issues += 1
    for site_root, host in ((PIVOT / "public", "https://sofritostudio.com"),
                            (II_SITE, "https://ii.sofritostudio.com")):
        sitemap = site_root / "sitemap.xml"
        if not sitemap.exists():
            continue
        locs = re.findall(r"<loc>(https?://[^<]*)</loc>", sitemap.read_text(encoding="utf-8", errors="ignore"))
        for loc in locs:
            path = loc.replace(host, "").split("?")[0]
            if path in ("", "/"):
                exists = (site_root / "index.html").exists()
            elif path.endswith(".html"):
                exists = (site_root / path.lstrip("/")).exists()
            else:
                exists = (site_root / (path.strip("/") + ".html")).exists() or \
                         (site_root / path.strip("/") / "index.html").exists()
            if not exists:
                warn("SEO", f"sitemap URL resolves to no file: {loc}")
                issues += 1
    report("SEO", "PASS", len(files))


# ------------------------------------------------------------------
# 11) Form autocomplete hygiene (warning-level; folded 2026-10-23)
# ------------------------------------------------------------------
def check_forms_autocomplete():
    files = [f for f in html_files() if "src/emails" not in str(f)]
    if not files:
        fail("FORMS", "no page HTML files found — required inventory empty")
        report("FORMS", "FAIL", 0)
        return
    skip_types = ("hidden", "button", "submit", "image", "reset")
    missing = []
    for f in files:
        text = f.read_text(encoding="utf-8", errors="ignore")
        for m in re.finditer(r"<(input|select|textarea)\b[^>]*>", text):
            tag = m.group(0)
            if "autocomplete" in tag:
                continue
            t = re.search(r'type=["\']([^"\']+)["\']', tag)
            if t and t.group(1).lower() in skip_types:
                continue
            missing.append(f"{f.relative_to(ROOT)}: {tag[:80]}")
    for m in missing[:25]:
        warn("FORMS", m)
    if len(missing) > 25:
        warn("FORMS", f"... and {len(missing) - 25} more fields without autocomplete")
    report("FORMS", "PASS", len(files))


# ------------------------------------------------------------------
def main():
    print("Sofrito Studio verification —", datetime.datetime.now().isoformat(timespec="seconds"))
    print("active roots:", ", ".join(str(p.relative_to(ROOT)) for p in REQUIRED_ROOTS))
    check_roots()
    check_js()
    check_py()
    check_ps()
    check_json()
    check_html()
    check_assets()
    check_workflows()
    check_worker_imports()
    check_worker_loads()
    check_spikes()
    check_seo_indexing()
    check_forms_autocomplete()
    passed = sum(1 for _, s, _ in RESULTS if s == "PASS")
    failed = sum(1 for _, s, _ in RESULTS if s == "FAIL")
    skipped = sum(1 for _, s, _ in RESULTS if s == "SKIPPED")
    print(f"\nchecks: {passed} passed, {failed} failed, {skipped} skipped   failures: {len(FAILURES)}   warnings: {len(WARNINGS)}")
    for w in WARNINGS:
        print("  warn:", w)
    if FAILURES:
        print("\nFAILURES:")
        for fl in FAILURES:
            print("  ✗", fl)
        sys.exit(1)
    print("verification complete — source checks only; this does not certify deployment readiness")
    sys.exit(0)


if __name__ == "__main__":
    main()
