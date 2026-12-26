"""Compact, free-tier friendly SQLAlchemy models for Sounder."""

from __future__ import annotations

import hashlib
from datetime import datetime, timezone

from flask_sqlalchemy import SQLAlchemy
from sqlalchemy import Boolean, Date, DateTime, ForeignKey, Index, Integer, SmallInteger, String, Text
from werkzeug.security import check_password_hash, generate_password_hash

db = SQLAlchemy()

STARTUP_CATEGORIES = [
    "Developer Tools",
    "AI & Automation",
    "SaaS & Productivity",
    "Analytics & Data",
    "Marketing & Growth",
    "Design & Creative",
    "E-Commerce",
    "Fintech",
    "Community & Social",
    "Open Source",
    "Other",
]

WIDGET_STYLES = ("top-bar", "bottom-bar", "card")
WIDGET_THEMES = ("auto", "light", "dark")
OFFERING_KINDS = ("product", "service")
AD_SLOT_MODES = ("off", "sponsor", "open")


def utcnow() -> datetime:
    """Return timezone-naive UTC datetime for consistent SQLite/PostgreSQL storage."""
    return datetime.now(timezone.utc).replace(tzinfo=None)


class User(db.Model):
    __tablename__ = "users"

    id = db.Column(Integer, primary_key=True)
    email = db.Column(String(190), unique=True, nullable=False, index=True)
    password_hash = db.Column(String(255), nullable=False)
    display_name = db.Column(String(80), nullable=False)
    is_admin = db.Column(Boolean, nullable=False, default=False)
    is_active = db.Column(Boolean, nullable=False, default=True)
    created_at = db.Column(DateTime, nullable=False, default=utcnow)

    startups = db.relationship("Startup", back_populates="owner", cascade="all, delete-orphan")
    subscriptions = db.relationship("PayPalSubscription", back_populates="user")

    def set_password(self, raw_password: str) -> None:
        self.password_hash = generate_password_hash(raw_password, method="scrypt")

    def check_password(self, raw_password: str) -> bool:
        return check_password_hash(self.password_hash, raw_password)


class Startup(db.Model):
    __tablename__ = "startups"

    id = db.Column(Integer, primary_key=True)
    owner_id = db.Column(Integer, ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True)
    slug = db.Column(String(96), unique=True, nullable=False, index=True)
    name = db.Column(String(80), nullable=False)
    website_url = db.Column(String(300), nullable=False)
    tagline = db.Column(String(140), nullable=False)
    tagline_b = db.Column(String(140), nullable=True)
    tagline_c = db.Column(String(140), nullable=True)
    promo_badge = db.Column(String(40), nullable=True)
    cta_label = db.Column(String(24), nullable=True)
    description = db.Column(String(500), nullable=False, default="")
    category = db.Column(String(64), nullable=False, default="SaaS & Productivity", index=True)
    logo_url = db.Column(String(300), nullable=True)
    status = db.Column(String(20), nullable=False, default="active", index=True)  # active, paused, suspended
    priority_tier = db.Column(String(20), nullable=False, default="free", index=True)  # free, priority
    priority_weight = db.Column(SmallInteger, nullable=False, default=1)
    priority_expires_at = db.Column(DateTime, nullable=True)

    # Self-sold Sponsor / Ad Space inside this startup's hover showcase drawer
    ad_slot_mode = db.Column(String(20), nullable=False, default="off")  # off, sponsor, open
    sponsor_label = db.Column(String(32), nullable=True)
    sponsor_title = db.Column(String(80), nullable=True)
    sponsor_description = db.Column(String(160), nullable=True)
    sponsor_cta = db.Column(String(24), nullable=True)
    sponsor_url = db.Column(String(300), nullable=True)
    ad_space_rate = db.Column(String(40), nullable=True)
    ad_space_url = db.Column(String(300), nullable=True)

    created_at = db.Column(DateTime, nullable=False, default=utcnow)
    updated_at = db.Column(DateTime, nullable=False, default=utcnow, onupdate=utcnow)

    owner = db.relationship("User", back_populates="startups")
    widget_key = db.relationship(
        "WidgetKey", back_populates="startup", uselist=False, cascade="all, delete-orphan"
    )
    offerings = db.relationship(
        "StartupOffering",
        back_populates="startup",
        cascade="all, delete-orphan",
        order_by="StartupOffering.sort_order.asc(), StartupOffering.id.asc()",
    )
    subscriptions = db.relationship(
        "PayPalSubscription",
        back_populates="startup",
        order_by="desc(PayPalSubscription.created_at)",
    )

    @property
    def is_priority_active(self) -> bool:
        if self.priority_tier != "priority":
            return False
        if self.priority_expires_at is None:
            return True
        return self.priority_expires_at > utcnow()

    @property
    def effective_cta_label(self) -> str:
        return (self.cta_label or "").strip() or "Visit"

    def tagline_variants(self) -> list[tuple[str, str]]:
        variants = [("A", self.tagline)]
        if self.tagline_b and self.tagline_b.strip():
            variants.append(("B", self.tagline_b.strip()))
        if self.tagline_c and self.tagline_c.strip():
            variants.append(("C", self.tagline_c.strip()))
        return variants

    @property
    def monogram(self) -> str:
        parts = [p for p in self.name.replace("-", " ").split() if p]
        if not parts:
            return "SB"
        if len(parts) == 1:
            return parts[0][:2].upper()
        return (parts[0][0] + parts[1][0]).upper()

    @property
    def monogram_bg(self) -> str:
        palette = [
            "#5C3A21",
            "#2E6F40",
            "#B45309",
            "#7C2D12",
            "#3F6212",
            "#4A3728",
            "#1E5631",
            "#9A3412",
        ]
        digest = hashlib.md5((self.slug or self.name).encode("utf-8")).digest()
        return palette[digest[0] % len(palette)]


class StartupOffering(db.Model):
    """Products or services showcased inside a startup's hover/expand banner drawer (up to 4)."""

    __tablename__ = "startup_offerings"

    id = db.Column(Integer, primary_key=True)
    startup_id = db.Column(
        Integer, ForeignKey("startups.id", ondelete="CASCADE"), nullable=False, index=True
    )
    kind = db.Column(String(16), nullable=False, default="product")  # product | service
    title = db.Column(String(80), nullable=False)
    description = db.Column(String(160), nullable=False, default="")
    price_label = db.Column(String(32), nullable=True)
    url = db.Column(String(300), nullable=False)
    sort_order = db.Column(SmallInteger, nullable=False, default=0)
    created_at = db.Column(DateTime, nullable=False, default=utcnow)

    startup = db.relationship("Startup", back_populates="offerings")


class WidgetKey(db.Model):
    __tablename__ = "widget_keys"

    id = db.Column(Integer, primary_key=True)
    startup_id = db.Column(
        Integer, ForeignKey("startups.id", ondelete="CASCADE"), unique=True, nullable=False
    )
    public_key = db.Column(String(64), unique=True, nullable=False, index=True)
    allowed_domains = db.Column(Text, nullable=True)
    style = db.Column(String(20), nullable=False, default="top-bar")  # top-bar, bottom-bar, card
    theme = db.Column(String(16), nullable=False, default="auto")  # auto, light, dark

    # Host client banner controls
    excluded_categories = db.Column(Text, nullable=True)
    excluded_domains = db.Column(Text, nullable=True)
    hidden_paths = db.Column(Text, nullable=True)
    delay_seconds = db.Column(SmallInteger, nullable=False, default=0)
    scroll_percent = db.Column(SmallInteger, nullable=False, default=0)
    accent_color = db.Column(String(7), nullable=True)

    # Host promo / announcement interleaved in own banner
    host_announcement_text = db.Column(String(140), nullable=True)
    host_announcement_url = db.Column(String(300), nullable=True)
    host_announcement_cta = db.Column(String(24), nullable=True)

    # Optional host "Sponsor this bar" link
    host_ad_space_enabled = db.Column(Boolean, nullable=False, default=False)
    host_ad_space_rate = db.Column(String(40), nullable=True)
    host_ad_space_url = db.Column(String(300), nullable=True)

    last_seen_at = db.Column(DateTime, nullable=True)
    last_seen_domain = db.Column(String(120), nullable=True)
    created_at = db.Column(DateTime, nullable=False, default=utcnow)

    startup = db.relationship("Startup", back_populates="widget_key")


class Impression(db.Model):
    __tablename__ = "impressions"
    __table_args__ = (
        Index("ix_impressions_dest_created", "dest_startup_id", "created_at"),
        Index("ix_impressions_source_created", "source_startup_id", "created_at"),
        Index(
            "ix_impressions_dedupe",
            "source_startup_id",
            "dest_startup_id",
            "session_hash",
            "created_at",
        ),
    )

    id = db.Column(Integer, primary_key=True)
    source_startup_id = db.Column(
        Integer, ForeignKey("startups.id", ondelete="CASCADE"), nullable=False, index=True
    )
    dest_startup_id = db.Column(
        Integer, ForeignKey("startups.id", ondelete="CASCADE"), nullable=False, index=True
    )
    session_hash = db.Column(String(16), nullable=False)
    variant = db.Column(String(4), nullable=False, default="A")
    host_domain = db.Column(String(120), nullable=False, default="")
    page_path = db.Column(String(160), nullable=False, default="/")
    referrer_host = db.Column(String(120), nullable=False, default="")
    device_type = db.Column(String(16), nullable=False, default="desktop")
    browser = db.Column(String(24), nullable=False, default="Other")
    os = db.Column(String(24), nullable=False, default="Other")
    created_at = db.Column(DateTime, nullable=False, default=utcnow, index=True)


class Click(db.Model):
    __tablename__ = "clicks"
    __table_args__ = (
        Index("ix_clicks_dest_created", "dest_startup_id", "created_at"),
        Index("ix_clicks_source_created", "source_startup_id", "created_at"),
    )

    id = db.Column(Integer, primary_key=True)
    source_startup_id = db.Column(
        Integer, ForeignKey("startups.id", ondelete="CASCADE"), nullable=False, index=True
    )
    dest_startup_id = db.Column(
        Integer, ForeignKey("startups.id", ondelete="CASCADE"), nullable=False, index=True
    )
    session_hash = db.Column(String(16), nullable=False)
    variant = db.Column(String(4), nullable=False, default="A")
    click_target = db.Column(String(24), nullable=False, default="startup")  # startup, offering, sponsor_ad, ad_space
    offering_id = db.Column(Integer, nullable=True)
    host_domain = db.Column(String(120), nullable=False, default="")
    page_path = db.Column(String(160), nullable=False, default="/")
    referrer = db.Column(String(255), nullable=False, default="")
    device_type = db.Column(String(16), nullable=False, default="desktop")
    browser = db.Column(String(24), nullable=False, default="Other")
    os = db.Column(String(24), nullable=False, default="Other")
    country_code = db.Column(String(2), nullable=True)
    is_bot = db.Column(Boolean, nullable=False, default=False)
    created_at = db.Column(DateTime, nullable=False, default=utcnow, index=True)


class DailyStat(db.Model):
    __tablename__ = "daily_stats"

    stat_date = db.Column(Date, primary_key=True)
    source_startup_id = db.Column(Integer, primary_key=True)
    dest_startup_id = db.Column(Integer, primary_key=True)
    impressions_count = db.Column(Integer, nullable=False, default=0)
    clicks_count = db.Column(Integer, nullable=False, default=0)
    unique_sessions = db.Column(Integer, nullable=False, default=0)


class PayPalSubscription(db.Model):
    __tablename__ = "paypal_subscriptions"

    id = db.Column(Integer, primary_key=True)
    user_id = db.Column(Integer, ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True)
    startup_id = db.Column(Integer, ForeignKey("startups.id", ondelete="CASCADE"), nullable=False, index=True)
    paypal_subscription_id = db.Column(String(80), unique=True, nullable=False, index=True)
    paypal_plan_id = db.Column(String(80), nullable=False, default="P-SANDBOX-PRIORITY-19")
    amount_cents = db.Column(Integer, nullable=False, default=1900)
    currency = db.Column(String(8), nullable=False, default="USD")
    status = db.Column(String(32), nullable=False, default="approval_pending")
    current_period_end = db.Column(DateTime, nullable=True)
    is_sandbox = db.Column(Boolean, nullable=False, default=True)
    last_event_id = db.Column(String(64), nullable=True)
    created_at = db.Column(DateTime, nullable=False, default=utcnow)
    updated_at = db.Column(DateTime, nullable=False, default=utcnow, onupdate=utcnow)
    cancelled_at = db.Column(DateTime, nullable=True)

    user = db.relationship("User", back_populates="subscriptions")
    startup = db.relationship("Startup", back_populates="subscriptions")
    events = db.relationship(
        "PayPalBillingEvent",
        back_populates="subscription",
        order_by="desc(PayPalBillingEvent.created_at)",
    )


class PayPalBillingEvent(db.Model):
    __tablename__ = "paypal_billing_events"

    id = db.Column(Integer, primary_key=True)
    subscription_id = db.Column(
        Integer, ForeignKey("paypal_subscriptions.id", ondelete="SET NULL"), nullable=True, index=True
    )
    paypal_event_id = db.Column(String(80), unique=True, nullable=False, index=True)
    event_type = db.Column(String(64), nullable=False)
    summary = db.Column(String(200), nullable=False, default="")
    created_at = db.Column(DateTime, nullable=False, default=utcnow)

    subscription = db.relationship("PayPalSubscription", back_populates="events")
