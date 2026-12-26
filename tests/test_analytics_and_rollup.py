"""Tests for impression dedupe, signed redirect security, analytics, CSV export, and daily_stats rollup."""

from __future__ import annotations

from datetime import timedelta

from sounder.analytics import get_startup_analytics, parse_user_agent, rollup_analytics
from sounder.models import Click, DailyStat, Impression, Startup, db, utcnow
from sounder.security import sign_click_token
from tests.conftest import create_user_with_startup, login_client


def test_impression_tracking_dedupe_and_bot_filtering(app, client):
    with app.app_context():
        _, s_src, _ = create_user_with_startup(email="src@example.com", startup_name="SourceCo", public_key="snd_src_imp")
        _, s_dst, _ = create_user_with_startup(email="dst@example.com", startup_name="DestCo")
        dst_id = s_dst.id

    ua_human = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/128.0.0.0 Safari/537.36"
    r1 = client.post(
        "/api/track/impression",
        json={"key": "snd_src_imp", "dest_id": dst_id, "host": "sourceco.example.com", "path": "/docs"},
        headers={"User-Agent": ua_human},
    )
    assert r1.status_code == 200
    assert r1.get_json()["recorded"] is True

    # Same session within 30 minutes is deduplicated
    r2 = client.post(
        "/api/track/impression",
        json={"key": "snd_src_imp", "dest_id": dst_id, "host": "sourceco.example.com", "path": "/docs"},
        headers={"User-Agent": ua_human},
    )
    assert r2.status_code == 200
    assert r2.get_json()["recorded"] is False

    # Bot User-Agent is filtered out
    r_bot = client.post(
        "/api/track/impression",
        json={"key": "snd_src_imp", "dest_id": dst_id, "host": "sourceco.example.com"},
        headers={"User-Agent": "Googlebot/2.1 (+http://www.google.com/bot.html)"},
    )
    assert r_bot.status_code == 200
    assert r_bot.get_json()["recorded"] is False

    with app.app_context():
        assert db.session.query(Impression).count() == 1


def test_signed_click_redirect_and_tamper_protection(app, client):
    with app.app_context():
        _, s_src, _ = create_user_with_startup(email="c1@example.com", startup_name="ClickHost", public_key="snd_ch")
        _, s_dst, _ = create_user_with_startup(
            email="c2@example.com",
            startup_name="ClickDest",
            website_url="https://clickdest.example.com/launch?ref=home",
        )
        src_id, dst_id = s_src.id, s_dst.id

    token = sign_click_token(
        app.config["SECRET_KEY"],
        {"src": src_id, "dst": dst_id, "host": "clickhost.example.com", "path": "/"},
    )
    ua_mobile = "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 Safari/604.1"
    resp = client.get(
        f"/r/{token}",
        headers={
            "User-Agent": ua_mobile,
            "Referer": "https://clickhost.example.com/",
            "CF-IPCountry": "US",
        },
        follow_redirects=False,
    )
    assert resp.status_code == 302
    loc = resp.headers["Location"]
    assert loc.startswith("https://clickdest.example.com/launch?")
    assert "utm_source=sounder" in loc
    assert "utm_medium=banner" in loc
    assert "utm_campaign=clickhost" in loc
    assert "ref=home" in loc

    with app.app_context():
        clicks = db.session.query(Click).all()
        assert len(clicks) == 1
        assert clicks[0].device_type == "mobile"
        assert clicks[0].browser == "Safari"
        assert clicks[0].os == "iOS"
        assert clicks[0].country_code == "US"
        assert clicks[0].is_bot is False

    # Tampered token must NOT redirect externally or record a click
    tampered = client.get(f"/r/{token[:-4]}XXXX", follow_redirects=False)
    assert tampered.status_code == 302
    assert tampered.headers["Location"] == "/"
    with app.app_context():
        assert db.session.query(Click).count() == 1


def test_combined_account_analytics_csv_and_rollup(app, client):
    with app.app_context():
        _, s1, _ = create_user_with_startup(email="founder@example.com", startup_name="AppOne")
        _, s2, _ = create_user_with_startup(email="founder@example.com", startup_name="AppTwo")
        _, peer, _ = create_user_with_startup(email="peer@example.com", startup_name="ExternalPeer")

        now = utcnow()
        old_ts = now - timedelta(days=120)
        recent_ts = now - timedelta(days=2)

        # Recent events for AppOne and AppTwo
        db.session.add_all(
            [
                Impression(source_startup_id=peer.id, dest_startup_id=s1.id, session_hash="sess000000000001", host_domain="peer.example.com", created_at=recent_ts),
                Impression(source_startup_id=peer.id, dest_startup_id=s2.id, session_hash="sess000000000002", host_domain="peer.example.com", created_at=recent_ts),
                Click(source_startup_id=peer.id, dest_startup_id=s1.id, session_hash="sess000000000001", host_domain="peer.example.com", device_type="desktop", browser="Chrome", os="Linux", is_bot=False, created_at=recent_ts),
                Click(source_startup_id=peer.id, dest_startup_id=s2.id, session_hash="sess000000000002", host_domain="peer.example.com", device_type="mobile", browser="Safari", os="iOS", is_bot=False, created_at=recent_ts),
                # Old events > 90 days ago to test rollup-analytics
                Impression(source_startup_id=peer.id, dest_startup_id=s1.id, session_hash="oldsess000000001", host_domain="peer.example.com", created_at=old_ts),
                Impression(source_startup_id=peer.id, dest_startup_id=s1.id, session_hash="oldsess000000002", host_domain="peer.example.com", created_at=old_ts),
                Click(source_startup_id=peer.id, dest_startup_id=s1.id, session_hash="oldsess000000001", host_domain="peer.example.com", is_bot=False, created_at=old_ts),
                Click(source_startup_id=peer.id, dest_startup_id=s1.id, session_hash="oldbot0000000001", host_domain="peer.example.com", is_bot=True, created_at=old_ts),
            ]
        )
        db.session.commit()

        # Test single vs combined account-wide analytics
        single = get_startup_analytics(s1.id, days=30)
        combined = get_startup_analytics([s1.id, s2.id], days=30)
        assert single["kpis"]["clicks"] == 1
        assert combined["kpis"]["clicks"] == 2
        assert combined["kpis"]["impressions"] == 2

        # Run rollup_analytics(keep_days=90)
        res = rollup_analytics(keep_days=90, now=now)
        assert res["rolled_impressions"] == 2
        assert res["rolled_clicks"] == 1  # bot click excluded from rolled counts
        assert res["daily_rows_upserted"] == 1

        # Old raw rows pruned; recent rows kept; daily_stats populated
        assert db.session.query(Impression).count() == 2
        assert db.session.query(Click).count() == 2
        ds = db.session.query(DailyStat).all()
        assert len(ds) == 1
        assert ds[0].impressions_count == 2
        assert ds[0].clicks_count == 1
        assert ds[0].unique_sessions == 2

        s1_id = s1.id

    # CSV export endpoint works for authenticated owner
    login_client(client, "founder@example.com")
    csv_resp = client.get(f"/dashboard/analytics.csv?startup_id={s1_id}&scope=all&days=30")
    assert csv_resp.status_code == 200
    assert "text/csv" in csv_resp.content_type
    csv_text = csv_resp.get_data(as_text=True)
    assert "timestamp_utc,direction,variant,click_target,source_startup,destination_startup" in csv_text
    assert "AppOne" in csv_text
    assert "AppTwo" in csv_text


def test_parse_user_agent_variants():
    assert parse_user_agent("Mozilla/5.0 (Windows NT 10.0; Win64; x64) Edg/126.0")[0:3] == ("desktop", "Edge", "Windows")
    assert parse_user_agent("Mozilla/5.0 (X11; Linux x86_64; rv:128.0) Gecko/20100101 Firefox/128.0") == ("desktop", "Firefox", "Linux")
    assert parse_user_agent("curl/8.5.0")[0] == "bot"
