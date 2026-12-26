"""Application configuration supporting zero-config SQLite WAL and free-tier PostgreSQL."""

from __future__ import annotations

import os
from pathlib import Path

from dotenv import load_dotenv

load_dotenv()

BASE_DIR = Path(__file__).resolve().parent.parent


def normalize_database_url(raw_url: str | None, instance_path: Path) -> str:
    """Normalize DATABASE_URL for SQLAlchemy 2 + psycopg, or fall back to SQLite."""
    if not raw_url or not raw_url.strip():
        instance_path.mkdir(parents=True, exist_ok=True)
        db_file = instance_path / "sounder.db"
        return f"sqlite:///{db_file}"

    url = raw_url.strip()
    if url.startswith("postgres://"):
        return "postgresql+psycopg://" + url[len("postgres://") :]
    if url.startswith("postgresql://") and "+psycopg" not in url and "+psycopg2" not in url:
        return "postgresql+psycopg://" + url[len("postgresql://") :]
    return url


def _as_bool(value: str | None, default: bool = False) -> bool:
    if value is None:
        return default
    return value.strip().lower() in {"1", "true", "yes", "on"}


def _as_non_neg_int(value: str | None, default: int = 0) -> int:
    if value is None or not value.strip():
        return default
    try:
        return max(0, int(value.strip()))
    except ValueError:
        return default


class Config:
    """Default configuration driven by environment variables."""

    SECRET_KEY = os.environ.get("SECRET_KEY", "dev-sounder-change-me-in-production")
    FLASK_ENV = os.environ.get("FLASK_ENV", "development").strip().lower()
    APP_BASE_URL = os.environ.get("APP_BASE_URL", "").rstrip("/")

    INSTANCE_DIR = BASE_DIR / "instance"
    SQLALCHEMY_DATABASE_URI = normalize_database_url(
        os.environ.get("DATABASE_URL"), INSTANCE_DIR
    )
    SQLALCHEMY_TRACK_MODIFICATIONS = False

    # Reverse proxy trust hops (1 behind Render; 2 behind Cloudflare + Render; 0 locally)
    TRUSTED_PROXY_HOPS = _as_non_neg_int(
        os.environ.get("TRUSTED_PROXY_HOPS"),
        default=(1 if FLASK_ENV == "production" else 0),
    )

    # Static asset caching: 7 days in production so Cloudflare Free caches /static/*
    SEND_FILE_MAX_AGE_DEFAULT = 86400 * 7 if FLASK_ENV != "development" else 0

    # Session & CSRF security
    SESSION_COOKIE_HTTPONLY = True
    SESSION_COOKIE_SAMESITE = "Lax"
    SESSION_COOKIE_SECURE = _as_bool(
        os.environ.get("SESSION_COOKIE_SECURE"),
        default=(FLASK_ENV == "production"),
    )
    WTF_CSRF_ENABLED = True
    WTF_CSRF_TIME_LIMIT = 3600 * 8

    # In-memory rate limiting (zero Redis dependency)
    RATELIMIT_STORAGE_URI = "memory://"
    RATELIMIT_ENABLED = True
    RATELIMIT_HEADERS_ENABLED = True

    # Widget & Cache
    WIDGET_FEED_CACHE_TTL = int(os.environ.get("WIDGET_FEED_CACHE_TTL", "45"))
    ANALYTICS_KEEP_DAYS = int(os.environ.get("ANALYTICS_KEEP_DAYS", "90"))

    # PayPal Subscriptions API v1 ($19/month Priority)
    PAYPAL_MODE = os.environ.get("PAYPAL_MODE", "sandbox").strip().lower()
    PAYPAL_CLIENT_ID = os.environ.get("PAYPAL_CLIENT_ID", "").strip()
    PAYPAL_CLIENT_SECRET = os.environ.get("PAYPAL_CLIENT_SECRET", "").strip()
    PAYPAL_PLAN_ID = os.environ.get("PAYPAL_PLAN_ID", "").strip()
    PAYPAL_WEBHOOK_ID = os.environ.get("PAYPAL_WEBHOOK_ID", "").strip()
    PAYPAL_PRIORITY_PRICE_USD = os.environ.get("PAYPAL_PRIORITY_PRICE_USD", "19.00").strip()

    @classmethod
    def engine_options_for_uri(cls, uri: str) -> dict:
        """Use conservative pooling + 10s connect_timeout for Neon Free Postgres; default args for SQLite."""
        if uri.startswith("postgres"):
            return {
                "pool_size": 3,
                "max_overflow": 2,
                "pool_pre_ping": True,
                "pool_recycle": 300,
                "connect_args": {"connect_timeout": 10},
            }
        if uri == "sqlite:///:memory:":
            from sqlalchemy.pool import StaticPool

            return {
                "connect_args": {"check_same_thread": False},
                "poolclass": StaticPool,
            }
        return {
            "connect_args": {"check_same_thread": False, "timeout": 15},
        }


class TestConfig(Config):
    """Isolated configuration for pytest runs."""

    TESTING = True
    FLASK_ENV = "testing"
    SECRET_KEY = "test-secret-key-sounder-hmac"
    SQLALCHEMY_DATABASE_URI = "sqlite:///:memory:"
    TRUSTED_PROXY_HOPS = 0
    SEND_FILE_MAX_AGE_DEFAULT = 0
    SESSION_COOKIE_SECURE = False
    RATELIMIT_ENABLED = False
    WTF_CSRF_ENABLED = True
    PAYPAL_CLIENT_ID = ""
    PAYPAL_CLIENT_SECRET = ""
    PAYPAL_PLAN_ID = ""
    PAYPAL_WEBHOOK_ID = ""
    PAYPAL_MODE = "sandbox"
