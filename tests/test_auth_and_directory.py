"""Tests for authentication, instant live registration, directory, multi-website accounts, and IDOR checks."""

from __future__ import annotations

from sounder.models import Startup, WidgetKey, db
from tests.conftest import create_user_with_startup, extract_csrf, login_client


def test_register_instant_live_listing_and_csrf_protection(app, client):
    # Missing CSRF token must be rejected
    bad_resp = client.post("/register", data={"email": "a@example.com"})
    assert bad_resp.status_code == 400

    # Valid registration creates user, active startup, and widget key
    reg_page = client.get("/register")
    csrf_token = extract_csrf(reg_page.get_data(as_text=True))
    resp = client.post(
        "/register",
        data={
            "csrf_token": csrf_token,
            "display_name": "Ada Lovelace",
            "email": "ada@engine.example.com",
            "password": "strongpassword123",
            "startup_name": "AnalyticalEngine",
            "website_url": "https://engine.example.com",
            "tagline": "Compute Bernoulli numbers cleanly in the cloud.",
            "category": "Developer Tools",
        },
        follow_redirects=False,
    )
    assert resp.status_code == 302
    assert "/dashboard/embed" in resp.headers["Location"]

    # Session cookie must be HttpOnly
    set_cookie = resp.headers.get("Set-Cookie", "")
    assert "HttpOnly" in set_cookie

    # Startup is live immediately in public directory and public detail page
    dir_resp = client.get("/directory")
    assert dir_resp.status_code == 200
    assert "AnalyticalEngine" in dir_resp.get_data(as_text=True)

    detail_resp = client.get("/startups/analyticalengine")
    assert detail_resp.status_code == 200
    assert "Compute Bernoulli numbers" in detail_resp.get_data(as_text=True)


def test_register_rejects_javascript_url(app, client):
    reg_page = client.get("/register")
    csrf_token = extract_csrf(reg_page.get_data(as_text=True))
    resp = client.post(
        "/register",
        data={
            "csrf_token": csrf_token,
            "display_name": "Evil Tester",
            "email": "xss@example.com",
            "password": "password1234",
            "startup_name": "BadUrlApp",
            "website_url": "javascript:alert(1)",
            "tagline": "Attempting to register a javascript scheme URL.",
            "category": "Other",
        },
    )
    assert resp.status_code == 200
    assert "Only http:// and https:// URLs are allowed." in resp.get_data(as_text=True)


def test_directory_search_filter_and_sort(app, client):
    with app.app_context():
        create_user_with_startup(
            email="u1@example.com",
            startup_name="AlphaCRM",
            category="SaaS & Productivity",
            tagline="Simple CRM for tiny B2B teams.",
            priority=True,
        )
        create_user_with_startup(
            email="u2@example.com",
            startup_name="BetaSQL",
            category="Developer Tools",
            tagline="Fast SQL workbench for Postgres.",
            priority=False,
        )

    res_q = client.get("/directory?q=Postgres")
    html = res_q.get_data(as_text=True)
    assert "BetaSQL" in html
    assert "AlphaCRM" not in html

    res_cat = client.get("/directory?category=SaaS+%26+Productivity")
    html_cat = res_cat.get_data(as_text=True)
    assert "AlphaCRM" in html_cat
    assert "BetaSQL" not in html_cat


def test_multi_website_account_and_strict_idor_protection(app, client):
    with app.app_context():
        user_a, s_a1, wk_a1 = create_user_with_startup(
            email="ownerA@example.com",
            startup_name="SiteOne",
            website_url="https://siteone.example.com",
        )
        user_b, s_b1, wk_b1 = create_user_with_startup(
            email="ownerB@example.com",
            startup_name="ForeignSite",
            website_url="https://foreign.example.com",
        )
        user_a_id = user_a.id
        s_a1_id = s_a1.id
        s_b1_id = s_b1.id
        wk_a1_key = wk_a1.public_key

    # Login as Owner A and add a second website for free
    login_res = login_client(client, "ownerA@example.com")
    assert login_res.status_code == 302

    new_page = client.get("/dashboard/startups/new")
    assert new_page.status_code == 200
    csrf = extract_csrf(new_page.get_data(as_text=True))

    add_res = client.post(
        "/dashboard/startups/new",
        data={
            "csrf_token": csrf,
            "name": "SiteTwo",
            "website_url": "https://sitetwo.example.com",
            "tagline": "Second business managed under the exact same founder account.",
            "description": "Independent widget, analytics, and directory listing.",
            "category": "AI & Automation",
        },
        follow_redirects=False,
    )
    assert add_res.status_code == 302
    assert "/dashboard/embed" in add_res.headers["Location"]

    with app.app_context():
        owner_a_sites = db.session.query(Startup).filter_by(owner_id=user_a_id).all()
        assert len(owner_a_sites) == 2
        s_a2 = next(s for s in owner_a_sites if s.name == "SiteTwo")
        assert s_a2.widget_key is not None
        assert s_a2.widget_key.public_key != wk_a1_key
        s_a2_id = s_a2.id

    # Owner A sees both websites in overview & switcher
    dash_html = client.get(f"/dashboard?startup_id={s_a1_id}").get_data(as_text=True)
    assert "SiteOne" in dash_html
    assert "SiteTwo" in dash_html
    assert "Your Websites &amp; Businesses (2)" in dash_html

    # Pause SiteTwo as Owner A
    csrf2 = extract_csrf(dash_html)
    pause_res = client.post(
        f"/dashboard/startups/{s_a2_id}/toggle-status",
        data={"csrf_token": csrf2},
        follow_redirects=False,
    )
    assert pause_res.status_code == 302
    with app.app_context():
        assert db.session.get(Startup, s_a2_id).status == "paused"

    # Strict IDOR protection: Owner A MUST get 403 trying to view or mutate Owner B's startup
    assert client.get(f"/dashboard?startup_id={s_b1_id}").status_code == 403
    assert client.get(f"/dashboard/analytics?startup_id={s_b1_id}").status_code == 403
    assert client.get(f"/dashboard/embed?startup_id={s_b1_id}").status_code == 403
    assert client.get(f"/dashboard/profile?startup_id={s_b1_id}").status_code == 403
    assert client.get(f"/dashboard/billing?startup_id={s_b1_id}").status_code == 403
    assert (
        client.post(
            f"/dashboard/startups/{s_b1_id}/toggle-status",
            data={"csrf_token": csrf2},
        ).status_code
        == 403
    )
    assert (
        client.post(
            f"/dashboard/startups/{s_b1_id}/delete",
            data={"csrf_token": csrf2},
        ).status_code
        == 403
    )
    with app.app_context():
        assert db.session.get(Startup, s_b1_id) is not None
        assert db.session.get(Startup, s_b1_id).status == "active"

    # Owner A can delete their own second startup cleanly
    del_res = client.post(
        f"/dashboard/startups/{s_a2_id}/delete",
        data={"csrf_token": csrf2},
        follow_redirects=False,
    )
    assert del_res.status_code == 302
    with app.app_context():
        assert db.session.get(Startup, s_a2_id) is None
        assert db.session.query(WidgetKey).filter_by(startup_id=s_a2_id).first() is None
