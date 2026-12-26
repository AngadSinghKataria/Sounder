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
    description = db.Column(String(500), nullable=False, default="")
    category = db.Column(String(64), nullable=False, default="SaaS & Productivity", index=True)
    logo_url = db.Column(String(300), nullable=True)
    status = db.Column(String(20), nullable=False, default="active", index=True)  # active, paused, suspended
    priority_tier = db.Column(String(20), nullable=False, default="free", index=True)  # free, priority
    priority_weight = db.Column(SmallInteger, nullable=False, default=1)
    priority_expires_at = db.Column(DateTime, nullable=True)
    created_at = db.Column(DateTime, nullable=False, default=utcnow)
    updated_at = db.Column(DateTime, nullable=False, default=utcnow, onupdate=utcnow)

    owner = db.relationship("User", back_populates="startups")
    widget_key = db.relationship(
        "WidgetKey", back_populates="startup", uselist=False, cascade="all, delete-orphan"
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
