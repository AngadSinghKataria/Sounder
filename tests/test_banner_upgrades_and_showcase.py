"""Tests for host banner controls, A/B taglines, promo perks, category matching, offerings, and self-sold sponsor/ad slots."""

from __future__ import annotations

import random

from sounder.analytics import get_startup_analytics
from sounder.models import Click, Impression, Startup, StartupOffering, WidgetKey, db
from sounder.ranking import category_relevance_multiplier, select_widget_startups
from tests.conftest import create_user_with_startup, extract_csrf, login_client


def test_host_banner_controls_exclusions_and_feed_payload(app, client):
    with app.app_context():
        _, host, wk_host = create_user_with_startup(
            email="host@example.com",
            startup_name="HostHub",
            website_url="https://hosthub.example.com",
            category="Developer Tools",
            public_key="snd_host_ctrl",
        )
        _, rival_dom, _ = create_user_with_startup(
            email="rival@example.com",
            startup_name="RivalTool",
            website_url="https://app.rivalcorp.com",
            category="Developer Tools",
            priority=True,
        )
        _, rival_cat, _ = create_user_with_startup(
            email="fintech@example.com",
            startup_name="ExcludedFin",
            website_url="https://excludedfin.example.com",
            category="Fintech",
            priority=True,
        )
        _, allowed_peer, _ = create_user_with_startup(
            email="peer@example.com",
            startup_name="FriendlyAI",
            website_url="https://friendlyai.example.com",
            category="AI & Automation",
            priority=False,
        )
        host_id = host.id
        rival_dom_id = rival_dom.id
        rival_cat_id = rival_cat.id
        allowed_id = allowed_peer.id

    login_client(client, "host@example.com")
    embed_page = client.get(f"/dashboard/embed?startup_id={host_id}")
    csrf = extract_csrf(embed_page.get_data(as_text=True))

    # Invalid hex color is rejected
    bad_color = client.post(
        f"/dashboard/embed?startup_id={host_id}",
        data={
            "csrf_token": csrf,
            "startup_id": host_id,
            "action": "save",
            "style": "top-bar",
            "theme": "auto",
            "accent_color": "not-a-hex",
        },
    )
    assert bad_color.status_code == 200
    assert "valid 6-digit hex color" in bad_color.get_data(as_text=True)

    # Save valid exclusions, hide paths, delay/scroll, accent color, announcement, and host ad space
    save_res = client.post(
        f"/dashboard/embed?startup_id={host_id}",
        data={
            "csrf_token": csrf,
            "startup_id": host_id,
            "action": "save",
            "style": "top-bar",
            "theme": "dark",
            "accent_color": "#2E6F40",
            "excluded_categories": ["Fintech"],
            "excluded_domains": "rivalcorp.com",
            "hidden_paths": "/checkout*, /pricing, /app/*",
            "delay_seconds": "5",
            "scroll_percent": "25",
            "host_announcement_text": "HostHub v3 shipped!",
            "host_announcement_url": "https://hosthub.example.com/v3",
            "host_announcement_cta": "See v3",
            "host_ad_space_enabled": "1",
            "host_ad_space_rate": "$49/mo",
            "host_ad_space_url": "https://hosthub.example.com/sponsor",
        },
        follow_redirects=False,
    )
    assert save_res.status_code == 302

    feed_resp = client.get("/api/widget/feed?key=snd_host_ctrl&host=hosthub.example.com&path=/")
    assert feed_resp.status_code == 200
    feed = feed_resp.get_json()
    assert feed["accent_color"] == "#2E6F40"
    assert feed["hidden_paths"] == ["/checkout*", "/pricing", "/app/*"]
    assert feed["delay_seconds"] == 5
    assert feed["scroll_percent"] == 25
    assert feed["host_announcement"]["text"] == "HostHub v3 shipped!"
    assert feed["host_ad_space"]["enabled"] is True
    assert feed["host_ad_space"]["rate"] == "$49/mo"

    ids = [item["id"] for item in feed["items"]]
    assert rival_dom_id not in ids  # subdomain app.rivalcorp.com excluded by rivalcorp.com
    assert rival_cat_id not in ids  # Fintech excluded
    assert allowed_id in ids


def test_ab_taglines_promo_cta_offerings_sponsor_ad_and_tracked_redirects(app, client):
    with app.app_context():
        _, host, _ = create_user_with_startup(
            email="host2@example.com",
            startup_name="PartnerSite",
            public_key="snd_partner_2",
        )
        _, startup, _ = create_user_with_startup(
            email="maker@example.com",
            startup_name="ShowcaseApp",
            website_url="https://showcase.example.com/?src=organic",
            category="Marketing & Growth",
            priority=True,
        )
        _, outsider, _ = create_user_with_startup(
            email="outsider@example.com",
            startup_name="OutsiderApp",
        )
        startup_id = startup.id
        outsider_id = outsider.id

    login_client(client, "maker@example.com")
    prof_page = client.get(f"/dashboard/profile?startup_id={startup_id}")
    csrf = extract_csrf(prof_page.get_data(as_text=True))

    # Update profile with promo badge, custom CTA, A/B/C taglines, and active sponsor ad
    upd = client.post(
        f"/dashboard/profile?startup_id={startup_id}",
        data={
            "csrf_token": csrf,
            "startup_id": startup_id,
            "name": "ShowcaseApp",
            "category": "Marketing & Growth",
            "website_url": "https://showcase.example.com/?src=organic",
            "promo_badge": "25% off via Sounder",
            "cta_label": "Try free",
            "tagline": "Variant A tagline for indie marketing teams.",
            "tagline_b": "Variant B punchy benefit headline for SaaS.",
            "tagline_c": "Variant C fast growth toolkit for founders.",
            "description": "Full showcase description.",
            "status": "active",
            "ad_slot_mode": "sponsor",
            "sponsor_label": "Sponsored",
            "sponsor_title": "IndieMail Pro",
            "sponsor_description": "Clean inbox delivery for founders.",
            "sponsor_cta": "Grab deal",
            "sponsor_url": "https://indiemail.example.com/offer?coupon=SOUNDER",
        },
        follow_redirects=False,
    )
    assert upd.status_code == 302

    # Add 2 offerings (product + service)
    for kind, title, price, url in (
        ("product", "Drip Builder", "$15/mo", "https://showcase.example.com/drip?tier=pro"),
        ("service", "Launch Audit", "$250", "https://showcase.example.com/audit"),
    ):
        res = client.post(
            f"/dashboard/startups/{startup_id}/offerings",
            data={
                "csrf_token": csrf,
                "kind": kind,
                "title": title,
                "price_label": price,
                "description": f"{title} description",
                "url": url,
            },
            follow_redirects=False,
        )
        assert res.status_code == 302

    # IDOR check: maker cannot add offering to outsider's startup
    idor = client.post(
        f"/dashboard/startups/{outsider_id}/offerings",
        data={
            "csrf_token": csrf,
            "kind": "product",
            "title": "Injected",
            "url": "https://evil.example.com",
        },
    )
    assert idor.status_code == 403

    # Fetch widget feed from PartnerSite -> inspect showcase item + signed URLs
    feed = client.get("/api/widget/feed?key=snd_partner_2&host=partnersite.example.com").get_json()
    item = next(i for i in feed["items"] if i["id"] == startup_id)
    assert item["promo_badge"] == "25% off via Sounder"
    assert item["cta_label"] == "Try free"
    assert item["variant"] in {"A", "B", "C"}
    assert len(item["offerings"]) == 2
    assert item["ad_slot"]["mode"] == "sponsor"
    assert item["ad_slot"]["title"] == "IndieMail Pro"

    # Track impression with variant
    ua = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Chrome/128.0.0.0 Safari/537.36"
    imp_res = client.post(
        "/api/track/impression",
        json={"key": "snd_partner_2", "dest_id": startup_id, "variant": item["variant"]},
        headers={"User-Agent": ua},
    )
    assert imp_res.status_code == 200
    assert imp_res.get_json()["recorded"] is True

    # Follow signed offering redirect -> preserves existing query params + appends auto UTMs
    off_path = item["offerings"][0]["click_url"].split("/r/", 1)[1]
    off_redir = client.get(f"/r/{off_path}", headers={"User-Agent": ua}, follow_redirects=False)
    assert off_redir.status_code == 302
    loc = off_redir.headers["Location"]
    assert loc.startswith("https://showcase.example.com/drip?")
    assert "tier=pro" in loc
    assert "utm_source=sounder" in loc
    assert "utm_medium=banner" in loc
    assert "utm_campaign=partnersite" in loc

    # Follow signed sponsor_ad redirect -> preserves coupon param + records click_target="sponsor_ad"
    sp_path = item["ad_slot"]["click_url"].split("/r/", 1)[1]
    sp_redir = client.get(f"/r/{sp_path}", headers={"User-Agent": ua}, follow_redirects=False)
    assert sp_redir.status_code == 302
    sp_loc = sp_redir.headers["Location"]
    assert "indiemail.example.com/offer?" in sp_loc
    assert "coupon=SOUNDER" in sp_loc
    assert "utm_campaign=partnersite" in sp_loc

    # Verify analytics includes per-variant stats and target/offering breakdown
    with app.app_context():
        stats = get_startup_analytics(startup_id, days=30)
        v_row = next(v for v in stats["variant_stats"] if v["variant"] == item["variant"])
        assert v_row["impressions"] == 1
        assert v_row["clicks"] == 2
        assert any(t["label"] == "Products & Services" for t in stats["target_stats"])
        assert any(t["label"] == "Sponsor Ad Slot" for t in stats["target_stats"])
        assert stats["offering_stats"][0]["clicks"] == 1

    # Analytics page renders A/B table cleanly
    ana_html = client.get(f"/dashboard/analytics?startup_id={startup_id}").get_data(as_text=True)
    assert "Tagline A/B/C Variant Performance" in ana_html
    assert "Products &amp; Services Clicks" in ana_html


def test_open_ad_space_slot_and_category_matching_boost(app, client):
    assert category_relevance_multiplier("Developer Tools", "Developer Tools") == 1.4
    assert category_relevance_multiplier("Developer Tools", "AI & Automation") == 1.25
    assert category_relevance_multiplier("Developer Tools", "E-Commerce") == 1.0

    # Verify complementary category receives more Slot 1 picks among equal free candidates
    catalog = [
        {"id": 1, "owner_id": 1, "category": "Developer Tools", "status": "active", "priority_tier": "free", "priority_weight": 1, "website_url": "https://a.com"},
        {"id": 2, "owner_id": 2, "category": "Developer Tools", "status": "active", "priority_tier": "free", "priority_weight": 1, "website_url": "https://b.com"},
        {"id": 3, "owner_id": 3, "category": "E-Commerce", "status": "active", "priority_tier": "free", "priority_weight": 1, "website_url": "https://c.com"},
    ]
    rng = random.Random(123)
    same_cat_wins = sum(
        1
        for _ in range(200)
        if select_widget_startups(catalog, source_startup_id=1, source_owner_id=1, source_category="Developer Tools", limit=2, rng=rng)[0]["id"] == 2
    )
    assert same_cat_wins > 100

    # Verify open ad slot mode ("Advertise here") + /demo-host route + upgraded /widget.js
    with app.app_context():
        _, s_open, _ = create_user_with_startup(email="openad@example.com", startup_name="OpenAdApp", public_key="snd_open_1")
        _, s_host, _ = create_user_with_startup(email="hostopen@example.com", startup_name="HostOpen", public_key="snd_host_open")
        s_open.ad_slot_mode = "open"
        s_open.ad_space_rate = "$79/mo"
        s_open.ad_space_url = "https://openadapp.example.com/sponsor"
        db.session.commit()

    feed = client.get("/api/widget/feed?key=snd_host_open&host=hostopen.example.com").get_json()
    open_item = feed["items"][0]
    assert open_item["ad_slot"]["mode"] == "open"
    assert open_item["ad_slot"]["rate"] == "$79/mo"

    ad_tok = open_item["ad_slot"]["click_url"].split("/r/", 1)[1]
    redir = client.get(f"/r/{ad_tok}", follow_redirects=False)
    assert redir.status_code == 302
    assert redir.headers["Location"].startswith("https://openadapp.example.com/sponsor?")

    demo = client.get("/demo-host")
    assert demo.status_code == 200
    assert "/widget.js" in demo.get_data(as_text=True)

    js = client.get("/widget.js").get_data(as_text=True)
    assert "sounder:dismissed_until:" in js
    assert "snd-drawer" in js
    assert "Explore" in js
    assert "matchPathPattern" in js
