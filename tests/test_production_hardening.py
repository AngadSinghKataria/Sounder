"""Tests for Render Free + Neon Free PostgreSQL + Cloudflare Free production hardening."""

from __future__ import annotations

from flask import request

from sounder import create_app
from sounder.config import Config, TestConfig


def test_postgres_engine_options_include_connect_timeout_and_pooling():
    for uri in (
        "postgresql+psycopg://user:pass@ep-cool.us-east-2.aws.neon.tech/sounder?sslmode=require",
        "postgres://user:pass@host/db",
    ):
        opts = Config.engine_options_for_uri(uri)
        assert opts["pool_size"] == 3
        assert opts["max_overflow"] == 2
        assert opts["pool_pre_ping"] is True
        assert opts["connect_args"] == {"connect_timeout": 10}


def test_proxyfix_single_hop_and_two_hop_forwarded_headers():
    # 1 hop: directly behind Render
    app_render = create_app(
        {
            "TESTING": True,
            "SQLALCHEMY_DATABASE_URI": "sqlite:///:memory:",
            "TRUSTED_PROXY_HOPS": 1,
            "RATELIMIT_ENABLED": False,
        }
    )

    @app_render.route("/_test_proxy_info")
    def _proxy_info_render():
        return {
            "remote_addr": request.remote_addr,
            "scheme": request.scheme,
            "host": request.host,
        }

    c1 = app_render.test_client()
    r1 = c1.get(
        "/_test_proxy_info",
        headers={
            "X-Forwarded-For": "203.0.113.42",
            "X-Forwarded-Proto": "https",
            "X-Forwarded-Host": "sounder.example.com",
        },
        environ_base={"REMOTE_ADDR": "10.0.0.5"},
    )
    assert r1.status_code == 200
    assert r1.get_json() == {
        "remote_addr": "203.0.113.42",
        "scheme": "https",
        "host": "sounder.example.com",
    }

    # 2 hops: Cloudflare -> Render -> Flask
    app_cf = create_app(
        {
            "TESTING": True,
            "SQLALCHEMY_DATABASE_URI": "sqlite:///:memory:",
            "TRUSTED_PROXY_HOPS": 2,
            "RATELIMIT_ENABLED": False,
        }
    )

    @app_cf.route("/_test_proxy_info")
    def _proxy_info_cf():
        return {
            "remote_addr": request.remote_addr,
            "scheme": request.scheme,
            "host": request.host,
        }

    c2 = app_cf.test_client()
    r2 = c2.get(
        "/_test_proxy_info",
        headers={
            "X-Forwarded-For": "198.51.100.77, 172.68.10.2",
            "X-Forwarded-Proto": "https, https",
            "X-Forwarded-Host": "sounder.example.com, sounder.onrender.com",
        },
        environ_base={"REMOTE_ADDR": "10.0.0.9"},
    )
    assert r2.status_code == 200
    assert r2.get_json() == {
        "remote_addr": "198.51.100.77",
        "scheme": "https",
        "host": "sounder.example.com",
    }


def test_production_static_asset_cache_max_age_7_days():
    app_prod = create_app(
        {
            "TESTING": True,
            "FLASK_ENV": "production",
            "SQLALCHEMY_DATABASE_URI": "sqlite:///:memory:",
            "SEND_FILE_MAX_AGE_DEFAULT": 0,  # verify factory sets 7 days in non-debug production
            "RATELIMIT_ENABLED": False,
        }
    )
    assert app_prod.config["SEND_FILE_MAX_AGE_DEFAULT"] == 86400 * 7
    resp = app_prod.test_client().get("/static/css/theme.css")
    assert resp.status_code == 200
    assert f"max-age={86400 * 7}" in resp.headers.get("Cache-Control", "")
    resp.close()
