# MER-100 and MER-101 independent copy review

**Pass for the scoped copy.** Reviewed Mise 3c01508 and Sofrito 44fa714 against their parents. Both diffs passed git diff --check and tracked files matched HEAD. The registry excludes the hero.

- **MER-100** — In both copy-true.html and copy-false.html the $99/month White-Label list contains five items, ending with removal of Mise branding. Neither list includes a custom domain or roadmap item. Checked both “Choose White-Label” and “Get founding access” variants.
- **MER-101** — In both renders the first .fx-step reads “For scheduling, add a link to your external booking page.” This describes an external link, without claiming built-in scheduling. It is explanatory text, not a clickable booking control.
- **MER-101** — In sof-portfolio/pivot-site/public/index.html the Mise Portal .pf-line describes signing contracts, paying invoices and accessing project files. The card makes no booking claim.

Inspected local HTML with Chromium via Playwright, JavaScript disabled and all network requests intercepted. This review checks supplied rendered text and source diffs only. It does not establish build provenance, product behavior, hydration or production deployment.
