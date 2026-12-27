-- Sounder Free Cloudflare D1 Analytics Schema (Zero Raw IPs, Zero PII)

CREATE TABLE IF NOT EXISTS daily_stats (
  day TEXT NOT NULL,
  company_slug TEXT NOT NULL,
  tier TEXT NOT NULL,
  impressions INTEGER NOT NULL DEFAULT 0,
  clicks INTEGER NOT NULL DEFAULT 0,
  drawer_opens INTEGER NOT NULL DEFAULT 0,
  offering_clicks INTEGER NOT NULL DEFAULT 0,
  sponsor_clicks INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (day, company_slug, tier)
);

CREATE INDEX IF NOT EXISTS idx_daily_stats_company ON daily_stats(company_slug);
CREATE INDEX IF NOT EXISTS idx_daily_stats_day ON daily_stats(day);

-- Ephemeral non-PII daily-salted SHA-256 rate-limit buckets (pruned daily by cron)
CREATE TABLE IF NOT EXISTS rate_limits (
  day_hour TEXT NOT NULL,
  actor_hash TEXT NOT NULL,
  count INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (day_hour, actor_hash)
);

-- Deduplication ledger for verified Standard Webhooks billing events (idempotency)
CREATE TABLE IF NOT EXISTS billing_webhook_events (
  webhook_id TEXT PRIMARY KEY,
  event_type TEXT NOT NULL,
  received_at TEXT NOT NULL DEFAULT (datetime('now'))
);
