-- 001_initial_schema.sql
-- Reference DDL for Sounder (compatible with PostgreSQL 14+ and SQLite 3.35+)
-- Application boot also reconciles schema cleanly via SQLAlchemy db.create_all().

CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY,
    email VARCHAR(190) NOT NULL UNIQUE,
    password_hash VARCHAR(255) NOT NULL,
    display_name VARCHAR(80) NOT NULL,
    is_admin BOOLEAN NOT NULL DEFAULT FALSE,
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMP NOT NULL
);

CREATE TABLE IF NOT EXISTS startups (
    id INTEGER PRIMARY KEY,
    owner_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    slug VARCHAR(96) NOT NULL UNIQUE,
    name VARCHAR(80) NOT NULL,
    website_url VARCHAR(300) NOT NULL,
    tagline VARCHAR(140) NOT NULL,
    description VARCHAR(500) NOT NULL DEFAULT '',
    category VARCHAR(64) NOT NULL DEFAULT 'SaaS & Productivity',
    logo_url VARCHAR(300),
    status VARCHAR(20) NOT NULL DEFAULT 'active',
    priority_tier VARCHAR(20) NOT NULL DEFAULT 'free',
    priority_weight SMALLINT NOT NULL DEFAULT 1,
    priority_expires_at TIMESTAMP,
    created_at TIMESTAMP NOT NULL,
    updated_at TIMESTAMP NOT NULL
);

CREATE TABLE IF NOT EXISTS widget_keys (
    id INTEGER PRIMARY KEY,
    startup_id INTEGER NOT NULL UNIQUE REFERENCES startups(id) ON DELETE CASCADE,
    public_key VARCHAR(64) NOT NULL UNIQUE,
    allowed_domains TEXT,
    style VARCHAR(20) NOT NULL DEFAULT 'top-bar',
    theme VARCHAR(16) NOT NULL DEFAULT 'auto',
    last_seen_at TIMESTAMP,
    last_seen_domain VARCHAR(120),
    created_at TIMESTAMP NOT NULL
);

CREATE TABLE IF NOT EXISTS impressions (
    id INTEGER PRIMARY KEY,
    source_startup_id INTEGER NOT NULL REFERENCES startups(id) ON DELETE CASCADE,
    dest_startup_id INTEGER NOT NULL REFERENCES startups(id) ON DELETE CASCADE,
    session_hash VARCHAR(16) NOT NULL,
    host_domain VARCHAR(120) NOT NULL DEFAULT '',
    page_path VARCHAR(160) NOT NULL DEFAULT '/',
    referrer_host VARCHAR(120) NOT NULL DEFAULT '',
    device_type VARCHAR(16) NOT NULL DEFAULT 'desktop',
    browser VARCHAR(24) NOT NULL DEFAULT 'Other',
    os VARCHAR(24) NOT NULL DEFAULT 'Other',
    created_at TIMESTAMP NOT NULL
);

CREATE INDEX IF NOT EXISTS ix_impressions_dest_created ON impressions (dest_startup_id, created_at);
CREATE INDEX IF NOT EXISTS ix_impressions_source_created ON impressions (source_startup_id, created_at);
CREATE INDEX IF NOT EXISTS ix_impressions_dedupe ON impressions (source_startup_id, dest_startup_id, session_hash, created_at);

CREATE TABLE IF NOT EXISTS clicks (
    id INTEGER PRIMARY KEY,
    source_startup_id INTEGER NOT NULL REFERENCES startups(id) ON DELETE CASCADE,
    dest_startup_id INTEGER NOT NULL REFERENCES startups(id) ON DELETE CASCADE,
    session_hash VARCHAR(16) NOT NULL,
    host_domain VARCHAR(120) NOT NULL DEFAULT '',
    page_path VARCHAR(160) NOT NULL DEFAULT '/',
    referrer VARCHAR(255) NOT NULL DEFAULT '',
    device_type VARCHAR(16) NOT NULL DEFAULT 'desktop',
    browser VARCHAR(24) NOT NULL DEFAULT 'Other',
    os VARCHAR(24) NOT NULL DEFAULT 'Other',
    country_code VARCHAR(2),
    is_bot BOOLEAN NOT NULL DEFAULT FALSE,
    created_at TIMESTAMP NOT NULL
);

CREATE INDEX IF NOT EXISTS ix_clicks_dest_created ON clicks (dest_startup_id, created_at);
CREATE INDEX IF NOT EXISTS ix_clicks_source_created ON clicks (source_startup_id, created_at);

CREATE TABLE IF NOT EXISTS daily_stats (
    stat_date DATE NOT NULL,
    source_startup_id INTEGER NOT NULL,
    dest_startup_id INTEGER NOT NULL,
    impressions_count INTEGER NOT NULL DEFAULT 0,
    clicks_count INTEGER NOT NULL DEFAULT 0,
    unique_sessions INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (stat_date, source_startup_id, dest_startup_id)
);

CREATE TABLE IF NOT EXISTS paypal_subscriptions (
    id INTEGER PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    startup_id INTEGER NOT NULL REFERENCES startups(id) ON DELETE CASCADE,
    paypal_subscription_id VARCHAR(80) NOT NULL UNIQUE,
    paypal_plan_id VARCHAR(80) NOT NULL,
    amount_cents INTEGER NOT NULL DEFAULT 1900,
    currency VARCHAR(8) NOT NULL DEFAULT 'USD',
    status VARCHAR(32) NOT NULL DEFAULT 'approval_pending',
    current_period_end TIMESTAMP,
    is_sandbox BOOLEAN NOT NULL DEFAULT TRUE,
    last_event_id VARCHAR(64),
    created_at TIMESTAMP NOT NULL,
    updated_at TIMESTAMP NOT NULL,
    cancelled_at TIMESTAMP
);

CREATE TABLE IF NOT EXISTS paypal_billing_events (
    id INTEGER PRIMARY KEY,
    subscription_id INTEGER REFERENCES paypal_subscriptions(id) ON DELETE SET NULL,
    paypal_event_id VARCHAR(80) NOT NULL UNIQUE,
    event_type VARCHAR(64) NOT NULL,
    summary VARCHAR(200) NOT NULL DEFAULT '',
    created_at TIMESTAMP NOT NULL
);
