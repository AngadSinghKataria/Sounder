-- 002_banner_upgrades_and_showcase.sql
-- Adds host banner controls, A/B tagline variants, promo perks, products/services showcase,
-- and self-sold sponsor / ad space slots (compatible with PostgreSQL 14+ and SQLite 3.35+).

ALTER TABLE startups ADD COLUMN tagline_b VARCHAR(140);
ALTER TABLE startups ADD COLUMN tagline_c VARCHAR(140);
ALTER TABLE startups ADD COLUMN promo_badge VARCHAR(40);
ALTER TABLE startups ADD COLUMN cta_label VARCHAR(24);
ALTER TABLE startups ADD COLUMN ad_slot_mode VARCHAR(20) NOT NULL DEFAULT 'off';
ALTER TABLE startups ADD COLUMN sponsor_label VARCHAR(32);
ALTER TABLE startups ADD COLUMN sponsor_title VARCHAR(80);
ALTER TABLE startups ADD COLUMN sponsor_description VARCHAR(160);
ALTER TABLE startups ADD COLUMN sponsor_cta VARCHAR(24);
ALTER TABLE startups ADD COLUMN sponsor_url VARCHAR(300);
ALTER TABLE startups ADD COLUMN ad_space_rate VARCHAR(40);
ALTER TABLE startups ADD COLUMN ad_space_url VARCHAR(300);

CREATE TABLE IF NOT EXISTS startup_offerings (
    id INTEGER PRIMARY KEY,
    startup_id INTEGER NOT NULL REFERENCES startups(id) ON DELETE CASCADE,
    kind VARCHAR(16) NOT NULL DEFAULT 'product',
    title VARCHAR(80) NOT NULL,
    description VARCHAR(160) NOT NULL DEFAULT '',
    price_label VARCHAR(32),
    url VARCHAR(300) NOT NULL,
    sort_order SMALLINT NOT NULL DEFAULT 0,
    created_at TIMESTAMP NOT NULL
);

CREATE INDEX IF NOT EXISTS ix_startup_offerings_startup_id ON startup_offerings (startup_id);

ALTER TABLE widget_keys ADD COLUMN excluded_categories TEXT;
ALTER TABLE widget_keys ADD COLUMN excluded_domains TEXT;
ALTER TABLE widget_keys ADD COLUMN hidden_paths TEXT;
ALTER TABLE widget_keys ADD COLUMN delay_seconds SMALLINT NOT NULL DEFAULT 0;
ALTER TABLE widget_keys ADD COLUMN scroll_percent SMALLINT NOT NULL DEFAULT 0;
ALTER TABLE widget_keys ADD COLUMN accent_color VARCHAR(7);
ALTER TABLE widget_keys ADD COLUMN host_announcement_text VARCHAR(140);
ALTER TABLE widget_keys ADD COLUMN host_announcement_url VARCHAR(300);
ALTER TABLE widget_keys ADD COLUMN host_announcement_cta VARCHAR(24);
ALTER TABLE widget_keys ADD COLUMN host_ad_space_enabled BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE widget_keys ADD COLUMN host_ad_space_rate VARCHAR(40);
ALTER TABLE widget_keys ADD COLUMN host_ad_space_url VARCHAR(300);

ALTER TABLE impressions ADD COLUMN variant VARCHAR(4) NOT NULL DEFAULT 'A';

ALTER TABLE clicks ADD COLUMN variant VARCHAR(4) NOT NULL DEFAULT 'A';
ALTER TABLE clicks ADD COLUMN click_target VARCHAR(24) NOT NULL DEFAULT 'startup';
ALTER TABLE clicks ADD COLUMN offering_id INTEGER;
