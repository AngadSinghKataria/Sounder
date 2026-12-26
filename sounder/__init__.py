"""Sounder Flask Application Factory, extensions, SQLite WAL hook, and CLI commands."""

from __future__ import annotations

import click
from flask import Flask, render_template
from sqlalchemy import event, inspect, text
from sqlalchemy.engine import Engine
from werkzeug.middleware.proxy_fix import ProxyFix

from sounder.analytics import rollup_analytics
from sounder.config import Config
from sounder.models import db
from sounder.routes.auth import auth_bp
from sounder.routes.billing_api import billing_bp
from sounder.routes.dashboard import dashboard_bp
from sounder.routes.public import public_bp
from sounder.routes.widget_api import widget_bp
from sounder.security import csrf, get_current_user, limiter
from sounder.seed import seed_demo_data


@event.listens_for(Engine, "connect")
def _set_sqlite_pragmas(dbapi_connection, _connection_record):
    """Enable SQLite WAL mode, busy timeout, and foreign keys automatically."""
    module_name = type(dbapi_connection).__module__
    if "sqlite3" in module_name:
        cursor = dbapi_connection.cursor()
        try:
            cursor.execute("PRAGMA journal_mode=WAL;")
            cursor.execute("PRAGMA busy_timeout=5000;")
            cursor.execute("PRAGMA foreign_keys=ON;")
            cursor.execute("PRAGMA synchronous=NORMAL;")
        finally:
            cursor.close()


def _ensure_additive_columns() -> None:
    """Safely add additive columns from migration 002 to pre-existing SQLite/Postgres databases."""
    inspector = inspect(db.engine)
    additions = {
        "startups": [
            ("tagline_b", "VARCHAR(140)"),
            ("tagline_c", "VARCHAR(140)"),
            ("promo_badge", "VARCHAR(40)"),
            ("cta_label", "VARCHAR(24)"),
            ("ad_slot_mode", "VARCHAR(20) NOT NULL DEFAULT 'off'"),
            ("sponsor_label", "VARCHAR(32)"),
            ("sponsor_title", "VARCHAR(80)"),
            ("sponsor_description", "VARCHAR(160)"),
            ("sponsor_cta", "VARCHAR(24)"),
            ("sponsor_url", "VARCHAR(300)"),
            ("ad_space_rate", "VARCHAR(40)"),
            ("ad_space_url", "VARCHAR(300)"),
        ],
        "widget_keys": [
            ("excluded_categories", "TEXT"),
            ("excluded_domains", "TEXT"),
            ("hidden_paths", "TEXT"),
            ("delay_seconds", "SMALLINT NOT NULL DEFAULT 0"),
            ("scroll_percent", "SMALLINT NOT NULL DEFAULT 0"),
            ("accent_color", "VARCHAR(7)"),
            ("host_announcement_text", "VARCHAR(140)"),
            ("host_announcement_url", "VARCHAR(300)"),
            ("host_announcement_cta", "VARCHAR(24)"),
            ("host_ad_space_enabled", "BOOLEAN NOT NULL DEFAULT FALSE"),
            ("host_ad_space_rate", "VARCHAR(40)"),
            ("host_ad_space_url", "VARCHAR(300)"),
        ],
        "impressions": [
            ("variant", "VARCHAR(4) NOT NULL DEFAULT 'A'"),
        ],
        "clicks": [
            ("variant", "VARCHAR(4) NOT NULL DEFAULT 'A'"),
            ("click_target", "VARCHAR(24) NOT NULL DEFAULT 'startup'"),
            ("offering_id", "INTEGER"),
        ],
    }
    with db.engine.begin() as conn:
        for table_name, cols in additions.items():
            if not inspector.has_table(table_name):
                continue
            existing = {c["name"] for c in inspector.get_columns(table_name)}
            for col_name, col_ddl in cols:
                if col_name not in existing:
                    conn.execute(text(f"ALTER TABLE {table_name} ADD COLUMN {col_name} {col_ddl}"))


def create_app(config_object: type[Config] | dict | None = None) -> Flask:
    app = Flask(
        __name__,
        template_folder="templates",
        static_folder="static",
    )

    if config_object is None:
        app.config.from_object(Config)
    elif isinstance(config_object, dict):
        app.config.from_object(Config)
        app.config.update(config_object)
    else:
        app.config.from_object(config_object)

    uri = app.config["SQLALCHEMY_DATABASE_URI"]
    app.config["SQLALCHEMY_ENGINE_OPTIONS"] = Config.engine_options_for_uri(uri)

    # Ensure 7-day static asset caching in non-debug/production mode unless explicitly set
    if not app.debug and app.config.get("FLASK_ENV") == "production":
        if not app.config.get("SEND_FILE_MAX_AGE_DEFAULT"):
            app.config["SEND_FILE_MAX_AGE_DEFAULT"] = 86400 * 7

    # Trust reverse proxy headers (Render = 1 hop, Cloudflare + Render = 2 hops)
    proxy_hops = max(0, int(app.config.get("TRUSTED_PROXY_HOPS") or 0))
    if proxy_hops > 0:
        app.wsgi_app = ProxyFix(
            app.wsgi_app,
            x_for=proxy_hops,
            x_proto=proxy_hops,
            x_host=proxy_hops,
            x_port=proxy_hops,
            x_prefix=proxy_hops,
        )

    # Extensions
    db.init_app(app)
    csrf.init_app(app)
    limiter.init_app(app)

    # Blueprints
    app.register_blueprint(public_bp)
    app.register_blueprint(auth_bp)
    app.register_blueprint(dashboard_bp)
    app.register_blueprint(widget_bp)
    app.register_blueprint(billing_bp)

    # Ensure tables & additive columns exist on first boot (safe & idempotent)
    with app.app_context():
        db.create_all()
        _ensure_additive_columns()

    # Template context & helpers
    @app.context_processor
    def inject_globals():
        from flask import request as flask_request, url_for as flask_url_for
        from sounder.security import external_base_url

        base_url = external_base_url()
        canonical_path = flask_request.path or "/"
        canonical_url = f"{base_url}{canonical_path}"
        og_image_url = f"{base_url}{flask_url_for('static', filename='img/og-card.png')}"
        return {
            "current_user": get_current_user(),
            "app_name": "Sounder",
            "site_base_url": base_url,
            "canonical_url": canonical_url,
            "og_image_url": og_image_url,
        }

    @app.template_filter("compact_num")
    def compact_num_filter(value) -> str:
        try:
            num = int(value or 0)
        except Exception:
            return "0"
        if num >= 1_000_000:
            return f"{num / 1_000_000:.1f}M"
        if num >= 10_000:
            return f"{num / 1_000:.1f}k"
        return f"{num:,}"

    @app.template_filter("fmt_date")
    def fmt_date_filter(dt) -> str:
        if dt is None:
            return "—"
        return dt.strftime("%b %d, %Y")

    @app.template_filter("fmt_datetime")
    def fmt_datetime_filter(dt) -> str:
        if dt is None:
            return "—"
        return dt.strftime("%b %d, %Y · %H:%M UTC")

    # Security response headers for HTML pages (excluding cross-origin widget endpoints)
    @app.after_request
    def add_security_headers(response):
        response.headers.setdefault("X-Content-Type-Options", "nosniff")
        response.headers.setdefault("Referrer-Policy", "strict-origin-when-cross-origin")
        return response

    # Error handlers
    @app.errorhandler(404)
    def not_found(_err):
        return render_template("errors/404.html"), 404

    @app.errorhandler(500)
    def server_error(_err):
        db.session.rollback()
        return render_template("errors/500.html"), 500

    # CLI commands
    @app.cli.command("init-db")
    def init_db_command():
        """Create all database tables."""
        db.create_all()
        click.echo("Initialized Sounder database schema.")

    @app.cli.command("seed-demo")
    def seed_demo_command():
        """Idempotently seed demo startups, subscriptions, and 30-day analytics."""
        db.create_all()
        res = seed_demo_data()
        click.echo(
            f"Demo seed complete: {res['created_startups']} new startups "
            f"({res['total_startups']} total), "
            f"{res['created_impressions']} impressions, {res['created_clicks']} clicks."
        )

    @app.cli.command("rollup-analytics")
    @click.option("--keep-days", default=None, type=int, help="Days of raw rows to retain.")
    def rollup_analytics_command(keep_days: int | None):
        """Aggregate aged raw impressions/clicks into daily_stats and prune old raw rows."""
        days = keep_days if keep_days is not None else app.config.get("ANALYTICS_KEEP_DAYS", 90)
        res = rollup_analytics(keep_days=days)
        click.echo(
            f"Rollup complete (keep_days={days}): rolled {res['rolled_impressions']} impressions "
            f"and {res['rolled_clicks']} clicks into {res['daily_rows_upserted']} daily_stats rows."
        )

    return app
