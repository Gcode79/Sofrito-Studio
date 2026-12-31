-- 0022: atomic rate-limit counters in D1.
-- The PR #48 contact IP limiter counted in CONFIG KV with a
-- read/increment/write sequence (and the write deferred to
-- waitUntil): concurrent requests could read the same count and
-- all pass — the cap was advisory under parallelism. A single
-- INSERT ... ON CONFLICT ... RETURNING statement in D1 is atomic,
-- so the counter is exact under concurrency. Fixed 5-minute
-- window per key, matching the KV version's TTL semantics.
CREATE TABLE IF NOT EXISTS rate_limit_counters (
  key TEXT PRIMARY KEY,
  window_start INTEGER NOT NULL,
  count INTEGER NOT NULL
);
