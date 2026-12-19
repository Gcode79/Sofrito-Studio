-- 0021: monthly revenue must reconcile with the pipeline view.
-- Refund/dispute rows are recorded with paid = 0 (contra entries);
-- the 0005 monthly view filtered WHERE paid = 1, so refunds vanished
-- from monthly revenue while v_pipeline summed every row — the two
-- reports disagreed and the monthly figure overstated net revenue.
-- New shape: `dollars` is NET (all rows), with gross and contra
-- broken out as distinct measures. Existing columns keep their
-- names and order; the two measures are additive columns.
DROP VIEW IF EXISTS v_monthly_revenue;
CREATE VIEW IF NOT EXISTS v_monthly_revenue AS
SELECT
  strftime('%Y-%m', occurred_at) AS month,
  source,
  COUNT(*) AS transaction_count,
  SUM(amount_cents)/100.0 AS dollars,
  COALESCE(SUM(CASE WHEN metadata IS NOT NULL THEN 1 ELSE 0 END),0) AS with_meta,
  COALESCE(SUM(CASE WHEN amount_cents > 0 THEN amount_cents ELSE 0 END),0)/100.0 AS gross_dollars,
  COALESCE(SUM(CASE WHEN amount_cents < 0 THEN amount_cents ELSE 0 END),0)/100.0 AS contra_dollars
FROM revenue
GROUP BY month, source
ORDER BY month DESC;
