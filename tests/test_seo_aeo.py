"""Tests for SEO and AEO: robots.txt, sitemap.xml, llms.txt, JSON-LD, OG/canonical tags, and noindex."""

from __future__ import annotations

import json
import re
import xml.etree.ElementTree as ET

from tests.conftest import create_user_with_startup, login_client

_JSONLD_RE = re.compile(r'<script type="application/ld\+json">(.*?)</script>', re.DOTALL)


def _extract_jsonld(html: str) -> list[dict]:
    blocks = _JSONLD_RE.findall(html)
    assert blocks, "Expected at least one application/ld+json block"
    return [json.loads(b) for b in blocks]


def test_robots_txt_sitemap_xml_and_llms_txt(app, client):
    with app.app_context():
        create_user_with_startup(
            email="seo1@example.com",
            startup_name="ActiveSeoApp",
            status="active",
        )
        create_user_with_startup(
            email="seo2@example.com",
            startup_name="PausedSeoApp",
            status="paused",
        )

    # /robots.txt
    robots = client.get("/robots.txt")
    assert robots.status_code == 200
    assert "text/plain" in robots.content_type
    rtxt = robots.get_data(as_text=True)
    assert "Allow: /" in rtxt
    assert "Disallow: /dashboard/" in rtxt
    assert "Disallow: /api/" in rtxt
    assert "Disallow: /r/" in rtxt
    assert "GPTBot" in rtxt
    assert "ClaudeBot" in rtxt
    assert "PerplexityBot" in rtxt
    assert "Sitemap:" in rtxt and "/sitemap.xml" in rtxt

    # /sitemap.xml
    sm = client.get("/sitemap.xml")
    assert sm.status_code == 200
    assert "xml" in sm.content_type
    root = ET.fromstring(sm.get_data(as_text=True))
    ns = {"sm": "http://www.sitemaps.org/schemas/sitemap/0.9"}
    locs = [el.text for el in root.findall("sm:url/sm:loc", ns)]
    lastmods = [el.text for el in root.findall("sm:url/sm:lastmod", ns)]
    assert len(locs) == len(lastmods)
    assert any(u.endswith("/") for u in locs)
    assert any(u.endswith("/directory") for u in locs)
    assert any(u.endswith("/about") for u in locs)
    assert any(u.endswith("/docs") for u in locs)
    assert any(u.endswith("/startups/activeseoapp") for u in locs)
    # Paused startups must not appear in sitemap
    assert not any("pausedseoapp" in u for u in locs)

    # /llms.txt
    llms = client.get("/llms.txt")
    assert llms.status_code == 200
    ltxt = llms.get_data(as_text=True)
    assert ltxt.startswith("# Sounder")
    assert "$19/month" in ltxt
    assert "/widget.js" in ltxt
    assert "/directory" in ltxt
    assert "ActiveSeoApp" in ltxt


def test_public_pages_have_canonical_og_twitter_and_valid_jsonld(app, client):
    with app.app_context():
        create_user_with_startup(email="ld@example.com", startup_name="SignalBoar")

    public_checks = [
        ("/", {"WebSite", "Organization", "SoftwareApplication", "FAQPage"}),
        ("/about", {"AboutPage", "Organization"}),
        ("/directory", {"CollectionPage"}),
        ("/startups/signalboar", {"SoftwareApplication", "BreadcrumbList"}),
        ("/docs", {"HowTo", "BreadcrumbList"}),
        ("/privacy", {"WebPage"}),
        ("/terms", {"WebPage"}),
    ]

    seen_titles = set()
    for path, expected_types in public_checks:
        resp = client.get(path)
        assert resp.status_code == 200, f"Failed on {path}"
        html = resp.get_data(as_text=True)

        assert '<link rel="canonical"' in html
        assert 'property="og:title"' in html
        assert 'property="og:description"' in html
        assert 'property="og:image"' in html
        assert 'name="twitter:card"' in html
        assert "noindex" not in html
        assert html.count("<h1") == 1, f"Expected single <h1> on {path}"

        title_match = re.search(r"<title>(.*?)</title>", html)
        assert title_match is not None
        seen_titles.add(title_match.group(1))

        schemas = _extract_jsonld(html)
        found_types = set()
        for sc in schemas:
            if "@graph" in sc:
                for node in sc["@graph"]:
                    if "@type" in node:
                        found_types.add(node["@type"])
            elif "@type" in sc:
                found_types.add(sc["@type"])
        assert expected_types.issubset(found_types), f"Missing JSON-LD types on {path}: {expected_types - found_types}"

    # Every public page has a unique <title>
    assert len(seen_titles) == len(public_checks)


def test_private_and_auth_pages_have_noindex_nofollow(app, client):
    with app.app_context():
        create_user_with_startup(email="priv@example.com", startup_name="PrivateApp")

    for auth_path in ("/login", "/register"):
        html = client.get(auth_path).get_data(as_text=True)
        assert 'name="robots" content="noindex, nofollow"' in html

    login_client(client, "priv@example.com")
    for dash_path in (
        "/dashboard",
        "/dashboard/analytics",
        "/dashboard/embed",
        "/dashboard/profile",
        "/dashboard/billing",
        "/dashboard/startups/new",
    ):
        resp = client.get(dash_path)
        assert resp.status_code == 200
        assert 'name="robots" content="noindex, nofollow"' in resp.get_data(as_text=True)
