# Independent local acceptance of 0028

**Pass for the two reported upgrade defects.** Verified e7e063fdd7b0a6238bf2cd2e87629f542cf38fec in sof-hold/pivot-site. Only untracked dependency link to sof-review with identical package lock. Node 24.22.3, local SQLite. The last 14 lines of scripts/test-runtime.js match both prior failing probes byte for byte. Mixed historical and tracked disputes remain held after the tracked win. Status-only disputed leads regain the credit hold. Warning and escalation regressions also pass.

- node --test scripts/test-runtime.js ran 77 passing tests with no skips including two scheduler tests. There are 76 distinct titles. Lines 974 and 1525 repeat an equivalent provider failure test without seeding an ambiguous ledger or asserting a lookup. Do not count that as two independent checks.
- node scripts/test-migration.js passed six scenarios specific to 0027. Runtime fixtures load all migrations through 0028.
- python3 ../../sof-hold-final-upgrade.py separately applied the chain through 0027, seeded mixed, status-only and missing-payment-ID leads, applied 0028 twice and closed the tracked dispute. All three flags remained set, with two identified payment holds.
- node scripts/test-payments.js and node scripts/test-queue.js passed 24 assertions each.

Local acceptance excludes D1 deployment, provider reconciliation, scheduler equivalence and release approval. Check prior inquiry ledger entries, reconcile ambiguous historical movements and resolve reserved holds against provider evidence. Avoid mixed writer versions during cutover. A lead flag cannot distinguish a second untracked opening while a tracked dispute is already open.

## SHA-256

f3372214ff293a13fbc85485149c7140877fa97fa28222669043a3693bcf01b9  sof-hold-final-migrations.log
1644ed4a515b2a7438bd7f5657db5f52441eb7aea0a1baeeb199f38c12b98c80  sof-hold-final-payments.log
39f80d470d68416d8869a081528f32be4787419fc4a85b798f8c23e9469a53d2  sof-hold-final-queue.log
2866241b6073c016b46ec5f8191a9fe8ceea59b25351ccca06e26d8c7a876a1a  sof-hold-final-runtime.log
60f68d1a26d7a86b0a7e9d29b730fba562fe9f5b8fe8f08746506b2b9a223f04  sof-hold-final-upgrade.log
f2971dbb49f99c6ad2ef0ae3b4c59dac5b076971d690320291e13ed6887bca28  sof-hold-final-upgrade.py
663bfd4bcf09f110616d683dc68fab5bc365b829d9c9fb1dc6fbb8cf41fa80ff  sof-hold/pivot-site/migrations/0028_unresolved_disputes.sql
75025d6ab72c67960df520edb44c14d883fe8e67153355bf54f60de5607d9169  sof-hold/pivot-site/scripts/test-migration.js
c7aedf6c52041b1e348baec4b69cffb6919adc4cd10899c54853dd4c4b4484b2  sof-hold/pivot-site/scripts/test-runtime.js
