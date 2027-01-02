-- Sounder analytics: paid-tier banner events.
-- `source` stores the full website URL or the mobile app package name.
CREATE TABLE IF NOT EXISTS banner_events (
  day TEXT NOT NULL,
  company_slug TEXT NOT NULL,
  source TEXT NOT NULL,
  source_type TEXT NOT NULL,
  event TEXT NOT NULL,
  count INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (day, company_slug, source, source_type, event)
);

CREATE INDEX IF NOT EXISTS idx_banner_events_company ON banner_events(company_slug);
CREATE INDEX IF NOT EXISTS idx_banner_events_source ON banner_events(source);
CREATE INDEX IF NOT EXISTS idx_banner_events_day ON banner_events(day);
