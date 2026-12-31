# Sofrito Studio

Welcome to the Sofrito Studio repository.

## Structure

### ⚙️ **Operations**
- ops/ - Operating procedures and frameworks
  - OPERATING_SYSTEM.md, FRAMEWORKS.md - Decision flow, gates, and templates
  - now.md - Current operating state
  - decision-log.md - Log of decisions
  - sops/ - Standing procedures

### 🌐 **Main Application**
- pivot-site/ - The live site (Cloudflare Worker + static frontend, D1, KV, Queues)

### 📁 **Projects & Experiments**
- ii-site/ - Secondary property (virtual-staging content site)

### 📦 **Assets & Content**
- client-templates/ - Pre-built templates for client deliverables (websites, emails, proposals)
- config/ - Cross-project configuration templates and defaults

### 🔧 **Infrastructure & Shared Resources**
- scripts/ - Repo-wide maintenance and verification tools
  - verify_all.py - Pre-commit verification harness (syntax, HTML, assets, workflows)
  - pivot-guard.sh / .ps1 - Manual production smoke checks (not wired to CI)
  - validate_html_nesting.py, validate_seo_batch.py, brand_kit_convert.py

### 📊 **Business Functions**
- growth/ - Marketing calendars, campaigns, content strategy, and acquisition tactics
- research/ - Customer insights, survey results, and source documents
- sales/ - Sales processes, qualification rubrics, and outreach templates
- strategy/ - Business plans, market analysis, and long-term vision

### 📚 **Additional Resources**
- content-guidelines.md - Guidelines for content creation and brand voice

> Retired 2026-10-23: the repo-resident OpenCode agent layer (.opencode/, opencode.json, repo AGENTS.md workflow) was removed. Agent work runs through the founder's operating system, not repo-resident agents.

## Quick Start

1. Check ops/OPERATING_SYSTEM.md for decision flow and file organization.
2. See ops/FRAMEWORKS.md for decision memo and experiment templates.
3. See [pivot-site/README.md](pivot-site/README.md) to run the main brand studio application locally.

## Important Notes

- All public content, outreach, ads, and submissions remain drafts until the founder gives explicit approval (see Standing content rule).
- Never print, commit, copy, transmit, or log credentials, tokens, API keys, private keys, customer data, or environment-variable values (see Secrets and live systems).

## Deployment

**Manual only.** GitHub Actions (`pivot-site` CI) validates code on push/PR — it never deploys. A push to `main` does NOT move production.

Production deploys use upload-compare-flip: (1) upload the new Worker version without routing traffic to it; (2) compare the uploaded bundle and bindings against the live version and the QA-graded candidate — any unexplained difference stops the deploy; (3) flip traffic to the new version in one deployment step; (4) verify live homepage, health endpoint, and counters; (5) rollback is flipping back to the prior version. `npm run deploy` is not used for production releases.

- To check the site locally: `npm run dev` in `pivot-site/`.
- To release: follow `ops/sops/deploy.md` (upload-compare-flip).
- Local pre-check before any upload: `npx wrangler deploy --dry-run` from `pivot-site/`.

See ops/now.md for the current live worker version and deployment notes.
