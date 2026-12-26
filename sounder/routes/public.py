"""Public marketing, directory, startup profile, documentation, SEO/AEO, and legal routes."""

from __future__ import annotations

from datetime import datetime, timezone
from xml.sax.saxutils import escape as xml_escape

from flask import Blueprint, Response, abort, current_app, jsonify, render_template, request
from sqlalchemy import func, or_

from sounder.analytics import get_public_network_stats
from sounder.cache import PUBLIC_STATS_KEY, app_cache
from sounder.models import Click, DailyStat, Impression, STARTUP_CATEGORIES, Startup, db
from sounder.security import external_base_url, sign_click_token

public_bp = Blueprint("public", __name__)

LANDING_FAQS = [
    {
        "q": "What is Sounder?",
        "a": "Sounder is a free startup cross-promotion network for indie founders. Startups register for free, embed one lightweight Shadow DOM script on their website, and showcase peer startups to earn mutual discovery traffic and cookie-free click analytics.",
    },
    {
        "q": "How does Sounder work?",
        "a": "Register your startup in 30 seconds to go live immediately in the public directory, copy your unique async script tag onto your site, and peer sites automatically rotate your startup in their widgets while excluding your own startup on your own site.",
    },
    {
        "q": "Is Sounder free?",
        "a": "Yes. Registration, directory listing, fair-rotation cross-promotion, Shadow DOM widget layouts, and full impression/click analytics with CSV export are free forever. Active host sites also earn a 1.5x reciprocity boost.",
    },
    {
        "q": "How does Priority placement work?",
        "a": "Founders who want launch-month visibility can subscribe to Alpha Boar Priority for $19/month via PayPal Subscriptions. Priority startups are pinned to Slot 1 across member widgets (balanced fairly across active subscribers), receive a 4x weighted rotation boost in Slots 2–5, and display an amber Priority badge. Cancel anytime in one click.",
    },
    {
        "q": "Does the embed script slow down my site?",
        "a": "No. The pure vanilla JavaScript widget is ~8 KB uncompressed, loads asynchronously with HTTP ETag and Cache-Control headers, isolates its styles inside an open Shadow DOM root, and sets zero cookies on your visitors.",
    },
]


def _cached_network_stats() -> dict[str, int]:
    cached = app_cache.get(PUBLIC_STATS_KEY)
    if cached is not None:
        return cached
    stats = get_public_network_stats()
    return app_cache.set(PUBLIC_STATS_KEY, stats, ttl=45)


def _startup_public_totals(startup_ids: list[int]) -> dict[int, dict[str, int]]:
    """Aggregate public inbound clicks & impressions for directory and detail pages."""
    totals = {sid: {"impressions": 0, "clicks": 0} for sid in startup_ids}
    if not startup_ids:
        return totals

    for sid, cnt in (
        db.session.query(Impression.dest_startup_id, func.count(Impression.id))
        .filter(Impression.dest_startup_id.in_(startup_ids))
        .group_by(Impression.dest_startup_id)
        .all()
    ):
        totals[sid]["impressions"] += int(cnt)

    for sid, cnt in (
        db.session.query(Click.dest_startup_id, func.count(Click.id))
        .filter(Click.dest_startup_id.in_(startup_ids), Click.is_bot.is_(False))
        .group_by(Click.dest_startup_id)
        .all()
    ):
        totals[sid]["clicks"] += int(cnt)

    for sid, imps, clks in (
        db.session.query(
            DailyStat.dest_startup_id,
            func.coalesce(func.sum(DailyStat.impressions_count), 0),
            func.coalesce(func.sum(DailyStat.clicks_count), 0),
        )
        .filter(DailyStat.dest_startup_id.in_(startup_ids))
        .group_by(DailyStat.dest_startup_id)
        .all()
    ):
        totals[sid]["impressions"] += int(imps)
        totals[sid]["clicks"] += int(clks)

    return totals


def _org_schema(base_url: str) -> dict:
    return {
        "@type": "Organization",
        "@id": f"{base_url}/#organization",
        "name": "Sounder",
        "url": f"{base_url}/",
        "logo": f"{base_url}/static/img/assets/boar.svg",
        "description": "Free mutual startup cross-promotion network powered by one lightweight Shadow DOM embeddable widget.",
    }


@public_bp.route("/health")
def health():
    return jsonify({"status": "ok", "service": "sounder"}), 200


@public_bp.route("/robots.txt")
def robots_txt():
    base_url = external_base_url()
    lines = [
        "User-agent: *",
        "Allow: /",
        "Disallow: /dashboard/",
        "Disallow: /api/",
        "Disallow: /r/",
        "Disallow: /login",
        "Disallow: /register",
        "",
        "# Explicitly welcome AI answer engine & search crawlers on public pages",
        "User-agent: GPTBot",
        "Allow: /",
        "Disallow: /dashboard/",
        "Disallow: /api/",
        "Disallow: /r/",
        "",
        "User-agent: OAI-SearchBot",
        "Allow: /",
        "Disallow: /dashboard/",
        "Disallow: /api/",
        "Disallow: /r/",
        "",
        "User-agent: ClaudeBot",
        "Allow: /",
        "Disallow: /dashboard/",
        "Disallow: /api/",
        "Disallow: /r/",
        "",
        "User-agent: PerplexityBot",
        "Allow: /",
        "Disallow: /dashboard/",
        "Disallow: /api/",
        "Disallow: /r/",
        "",
        f"Sitemap: {base_url}/sitemap.xml",
    ]
    return Response(
        "\n".join(lines) + "\n",
        mimetype="text/plain; charset=utf-8",
        headers={"Cache-Control": "public, max-age=3600"},
    )


@public_bp.route("/sitemap.xml")
def sitemap_xml():
    base_url = external_base_url()
    today_iso = datetime.now(timezone.utc).strftime("%Y-%m-%d")

    static_pages = [
        ("/", today_iso, "daily", "1.0"),
        ("/directory", today_iso, "daily", "0.9"),
        ("/docs", today_iso, "weekly", "0.8"),
        ("/about", today_iso, "monthly", "0.7"),
        ("/privacy", today_iso, "yearly", "0.3"),
        ("/terms", today_iso, "yearly", "0.3"),
    ]

    active_startups = (
        db.session.query(Startup.slug, Startup.updated_at, Startup.created_at)
        .filter(Startup.status == "active")
        .order_by(Startup.updated_at.desc())
        .all()
    )

    entries: list[str] = []
    for path, lastmod, freq, prio in static_pages:
        loc = xml_escape(f"{base_url}{path}")
        entries.append(
            f"  <url>\n"
            f"    <loc>{loc}</loc>\n"
            f"    <lastmod>{lastmod}</lastmod>\n"
            f"    <changefreq>{freq}</changefreq>\n"
            f"    <priority>{prio}</priority>\n"
            f"  </url>"
        )

    for slug, updated_at, created_at in active_startups:
        dt = updated_at or created_at
        lastmod = dt.strftime("%Y-%m-%d") if dt else today_iso
        loc = xml_escape(f"{base_url}/startups/{slug}")
        entries.append(
            f"  <url>\n"
            f"    <loc>{loc}</loc>\n"
            f"    <lastmod>{lastmod}</lastmod>\n"
            f"    <changefreq>weekly</changefreq>\n"
            f"    <priority>0.7</priority>\n"
            f"  </url>"
        )

    xml = (
        '<?xml version="1.0" encoding="UTF-8"?>\n'
        '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n'
        + "\n".join(entries)
        + "\n</urlset>\n"
    )
    return Response(
        xml,
        mimetype="application/xml; charset=utf-8",
        headers={"Cache-Control": "public, max-age=1800"},
    )


@public_bp.route("/llms.txt")
def llms_txt():
    base_url = external_base_url()
    stats = _cached_network_stats()
    top_startups = (
        db.session.query(Startup.name, Startup.slug, Startup.tagline, Startup.category)
        .filter(Startup.status == "active")
        .order_by(Startup.priority_weight.desc(), Startup.created_at.desc())
        .limit(8)
        .all()
    )

    startup_lines = [
        f"- [{name}]({base_url}/startups/{slug}) ({category}): {tagline}"
        for name, slug, tagline, category in top_startups
    ]

    content = f"""# Sounder

> Sounder is a free startup cross-promotion network for indie founders. Startups register free (instant live directory listing), embed one ~8 KB Shadow DOM script on their website to spotlight peer startups, receive cross-promotion across member sites in return, and track cookie-free impression and click analytics.

## How Sounder Works
1. Register for free at {base_url}/register — your startup goes live in the public directory immediately and receives a unique embeddable script key.
2. Paste one async `<script>` tag before `</body>`:
   ```html
   <script async src="{base_url}/widget.js?key=YOUR_PUBLIC_KEY" data-key="YOUR_PUBLIC_KEY"></script>
   ```
3. Peer startups appear inside a slim 38px Shadow DOM top bar (default), bottom bar, or compact corner card with automatic light/dark host blending and automatic self-exclusion so your site never advertises itself.
4. Track inbound impressions, clicks, CTR, source client startups, outbound referrals, referrers, and device/browser/OS breakdowns with CSV export.

## Pricing
- **Free Tier ($0/month forever):** Instant directory listing, fair-rotation cross-promotion across peer widgets, 1.5x reciprocity boost for active hosts, Shadow DOM layout/theme controls, and full analytics.
- **Alpha Boar Priority ($19/month via PayPal Subscriptions):** Slot 1 priority placement across member widgets (balanced fairly among active Priority subscribers), 4x weighted rotation boost in Slots 2–5, featured directory placement, and an amber Priority badge. Cancel anytime in one click.

## Key Pages
- [Home & Interactive Widget Simulator]({base_url}/): Overview, live layout/theme preview, and FAQ.
- [Startup Directory]({base_url}/directory): Searchable directory of {stats['active_startups']} active indie startups.
- [Install Guide]({base_url}/docs): Copy-paste setup instructions for HTML, Flask, Django, Next.js, React, WordPress, Webflow, and Shopify.
- [About Sounder]({base_url}/about): Story behind the wild boar "sounder" philosophy and transparent ranking rules.
- [Privacy Policy]({base_url}/privacy): Cookie-free analytics and data retention details.
- [Terms of Service]({base_url}/terms): Listing guidelines and PayPal Priority subscription terms.

## Featured Startups in the Network
{chr(10).join(startup_lines) if startup_lines else '- No startups seeded yet.'}
"""
    return Response(
        content,
        mimetype="text/plain; charset=utf-8",
        headers={"Cache-Control": "public, max-age=1800"},
    )


@public_bp.route("/")
def landing():
    base_url = external_base_url()
    stats = _cached_network_stats()
    featured = (
        db.session.query(Startup)
        .filter(Startup.status == "active")
        .order_by(Startup.priority_weight.desc(), Startup.created_at.desc())
        .limit(6)
        .all()
    )
    simulator_items = []
    for s in featured:
        ad_slot = {"mode": "off"}
        if s.ad_slot_mode == "sponsor" and s.sponsor_url and s.sponsor_title:
            ad_slot = {
                "mode": "sponsor",
                "label": s.sponsor_label or "Sponsored",
                "title": s.sponsor_title,
                "description": s.sponsor_description or "",
                "cta": s.sponsor_cta or "Learn more",
                "url": s.sponsor_url,
            }
        elif s.ad_slot_mode == "open" and s.ad_space_url:
            ad_slot = {
                "mode": "open",
                "rate": s.ad_space_rate or "",
                "cta": "Sponsor slot",
                "url": s.ad_space_url,
            }
        simulator_items.append(
            {
                "name": s.name,
                "tagline": s.tagline,
                "description": s.description or s.tagline,
                "category": s.category,
                "promo_badge": s.promo_badge or "",
                "cta_label": s.effective_cta_label,
                "monogram": s.monogram,
                "monogram_bg": s.monogram_bg,
                "is_priority": s.is_priority_active,
                "slug": s.slug,
                "offerings": [
                    {
                        "kind": o.kind,
                        "title": o.title,
                        "description": o.description,
                        "price_label": o.price_label or "",
                        "url": o.url,
                    }
                    for o in s.offerings[:4]
                ],
                "ad_slot": ad_slot,
            }
        )

    structured_data = {
        "@context": "https://schema.org",
        "@graph": [
            _org_schema(base_url),
            {
                "@type": "WebSite",
                "@id": f"{base_url}/#website",
                "url": f"{base_url}/",
                "name": "Sounder",
                "description": "Free startup cross-promotion network for indie founders.",
                "publisher": {"@id": f"{base_url}/#organization"},
                "potentialAction": {
                    "@type": "SearchAction",
                    "target": {
                        "@type": "EntryPoint",
                        "urlTemplate": f"{base_url}/directory?q={{search_term_string}}",
                    },
                    "query-input": "required name=search_term_string",
                },
            },
            {
                "@type": "SoftwareApplication",
                "name": "Sounder",
                "applicationCategory": "BusinessApplication",
                "operatingSystem": "Web",
                "url": f"{base_url}/",
                "description": "Embeddable Shadow DOM startup cross-promotion widget and cookie-free analytics platform.",
                "offers": [
                    {
                        "@type": "Offer",
                        "name": "Free Tier",
                        "price": "0",
                        "priceCurrency": "USD",
                    },
                    {
                        "@type": "Offer",
                        "name": "Alpha Boar Priority",
                        "price": str(current_app.config.get("PAYPAL_PRIORITY_PRICE_USD", "19.00")),
                        "priceCurrency": "USD",
                        "priceSpecification": {
                            "@type": "UnitPriceSpecification",
                            "price": str(current_app.config.get("PAYPAL_PRIORITY_PRICE_USD", "19.00")),
                            "priceCurrency": "USD",
                            "unitCode": "MON",
                        },
                    },
                ],
            },
            {
                "@type": "FAQPage",
                "mainEntity": [
                    {
                        "@type": "Question",
                        "name": item["q"],
                        "acceptedAnswer": {
                            "@type": "Answer",
                            "text": item["a"],
                        },
                    }
                    for item in LANDING_FAQS
                ],
            },
        ],
    }

    return render_template(
        "public/landing.html",
        stats=stats,
        featured_startups=featured,
        simulator_items=simulator_items,
        faqs=LANDING_FAQS,
        structured_data=structured_data,
    )


@public_bp.route("/about")
def about():
    base_url = external_base_url()
    stats = _cached_network_stats()
    structured_data = {
        "@context": "https://schema.org",
        "@graph": [
            _org_schema(base_url),
            {
                "@type": "AboutPage",
                "name": "About Sounder",
                "url": f"{base_url}/about",
                "description": "Learn how Sounder helps indie startups cross-promote fairly via a lightweight Shadow DOM widget.",
                "mainEntity": {"@id": f"{base_url}/#organization"},
            },
        ],
    }
    return render_template(
        "public/about.html",
        stats=stats,
        structured_data=structured_data,
    )


@public_bp.route("/directory")
def directory():
    base_url = external_base_url()
    q = (request.args.get("q") or "").strip()
    category = (request.args.get("category") or "").strip()
    sort = (request.args.get("sort") or "featured").strip()

    query = db.session.query(Startup).filter(Startup.status == "active")
    if q:
        like = f"%{q}%"
        query = query.filter(
            or_(
                Startup.name.ilike(like),
                Startup.tagline.ilike(like),
                Startup.description.ilike(like),
                Startup.category.ilike(like),
            )
        )
    if category and category in STARTUP_CATEGORIES:
        query = query.filter(Startup.category == category)

    startups = query.all()
    totals = _startup_public_totals([s.id for s in startups])

    if sort == "clicks":
        startups.sort(
            key=lambda s: (totals[s.id]["clicks"], 1 if s.is_priority_active else 0, s.created_at),
            reverse=True,
        )
    elif sort == "newest":
        startups.sort(key=lambda s: s.created_at, reverse=True)
    else:
        sort = "featured"
        startups.sort(
            key=lambda s: (1 if s.is_priority_active else 0, totals[s.id]["clicks"], s.created_at),
            reverse=True,
        )

    visit_links = {}
    for s in startups:
        token = sign_click_token(
            current_app.config["SECRET_KEY"],
            {"src": s.id, "dst": s.id, "host": "sounder.directory", "path": "/directory", "dir": 1},
        )
        visit_links[s.id] = f"/r/{token}"

    structured_data = {
        "@context": "https://schema.org",
        "@graph": [
            {
                "@type": "CollectionPage",
                "name": "Sounder Startup Directory",
                "url": f"{base_url}/directory",
                "description": "Searchable directory of indie startups participating in the Sounder cross-promotion network.",
                "mainEntity": {
                    "@type": "ItemList",
                    "numberOfItems": len(startups),
                    "itemListElement": [
                        {
                            "@type": "ListItem",
                            "position": idx + 1,
                            "name": s.name,
                            "url": f"{base_url}/startups/{s.slug}",
                        }
                        for idx, s in enumerate(startups[:30])
                    ],
                },
            }
        ],
    }

    return render_template(
        "public/directory.html",
        startups=startups,
        totals=totals,
        visit_links=visit_links,
        categories=STARTUP_CATEGORIES,
        q=q,
        selected_category=category,
        selected_sort=sort,
        stats=_cached_network_stats(),
        structured_data=structured_data,
    )


@public_bp.route("/startups/<slug>")
def startup_detail(slug: str):
    base_url = external_base_url()
    startup = (
        db.session.query(Startup)
        .filter(Startup.slug == slug, Startup.status != "suspended")
        .first()
    )
    if startup is None:
        abort(404)

    totals = _startup_public_totals([startup.id])[startup.id]
    ctr = (
        round((totals["clicks"] / totals["impressions"]) * 100, 2)
        if totals["impressions"] > 0
        else 0.0
    )
    token = sign_click_token(
        current_app.config["SECRET_KEY"],
        {
            "src": startup.id,
            "dst": startup.id,
            "host": "sounder.directory",
            "path": f"/startups/{startup.slug}",
            "dir": 1,
        },
    )
    peers = (
        db.session.query(Startup)
        .filter(Startup.status == "active", Startup.id != startup.id)
        .order_by(Startup.priority_weight.desc(), Startup.created_at.desc())
        .limit(3)
        .all()
    )

    structured_data = {
        "@context": "https://schema.org",
        "@graph": [
            {
                "@type": "SoftwareApplication",
                "name": startup.name,
                "description": startup.description or startup.tagline,
                "applicationCategory": startup.category,
                "operatingSystem": "Web",
                "url": f"{base_url}/startups/{startup.slug}",
                "sameAs": startup.website_url,
                "publisher": {"@type": "Organization", "name": startup.name, "url": startup.website_url},
            },
            {
                "@type": "BreadcrumbList",
                "itemListElement": [
                    {"@type": "ListItem", "position": 1, "name": "Home", "item": f"{base_url}/"},
                    {"@type": "ListItem", "position": 2, "name": "Directory", "item": f"{base_url}/directory"},
                    {
                        "@type": "ListItem",
                        "position": 3,
                        "name": startup.name,
                        "item": f"{base_url}/startups/{startup.slug}",
                    },
                ],
            },
        ],
    }

    return render_template(
        "public/startup_detail.html",
        startup=startup,
        totals=totals,
        ctr=ctr,
        visit_url=f"/r/{token}",
        peers=peers,
        structured_data=structured_data,
    )


@public_bp.route("/docs")
def docs():
    base_url = external_base_url()
    structured_data = {
        "@context": "https://schema.org",
        "@graph": [
            {
                "@type": "HowTo",
                "name": "How to install the Sounder cross-promotion widget",
                "description": "Embed the lightweight Sounder Shadow DOM startup widget on any HTML, Flask, Next.js, WordPress, or Webflow site in 60 seconds.",
                "totalTime": "PT1M",
                "step": [
                    {
                        "@type": "HowToStep",
                        "position": 1,
                        "name": "Register your startup and copy your public key",
                        "text": "Create a free Sounder account to list your startup immediately and generate your unique snd_ widget key.",
                    },
                    {
                        "@type": "HowToStep",
                        "position": 2,
                        "name": "Paste the async script snippet before </body>",
                        "text": f"Add <script async src=\"{base_url}/widget.js?key=YOUR_PUBLIC_KEY\" data-key=\"YOUR_PUBLIC_KEY\"></script> to your site template.",
                    },
                    {
                        "@type": "HowToStep",
                        "position": 3,
                        "name": "Customize layout and verify installation",
                        "text": "Switch between top-bar, bottom-bar, or corner card layouts and auto/light/dark themes from your Sounder dashboard.",
                    },
                ],
            },
            {
                "@type": "BreadcrumbList",
                "itemListElement": [
                    {"@type": "ListItem", "position": 1, "name": "Home", "item": f"{base_url}/"},
                    {"@type": "ListItem", "position": 2, "name": "Install Guide", "item": f"{base_url}/docs"},
                ],
            },
        ],
    }
    return render_template("public/docs.html", base_url=base_url, structured_data=structured_data)


@public_bp.route("/privacy")
def privacy():
    base_url = external_base_url()
    structured_data = {
        "@context": "https://schema.org",
        "@type": "WebPage",
        "name": "Sounder Privacy Policy",
        "url": f"{base_url}/privacy",
        "description": "Cookie-free widget analytics, hashed session deduplication, and founder account privacy policy for Sounder.",
    }
    return render_template("public/privacy.html", structured_data=structured_data)


@public_bp.route("/terms")
def terms():
    base_url = external_base_url()
    structured_data = {
        "@context": "https://schema.org",
        "@type": "WebPage",
        "name": "Sounder Terms of Service",
        "url": f"{base_url}/terms",
        "description": "Acceptable startup listing guidelines and PayPal $19/month Priority subscription terms for Sounder.",
    }
    return render_template("public/terms.html", structured_data=structured_data)


@public_bp.route("/demo-host")
def demo_host():
    """Built-in standalone partner demo host page embedding the real /widget.js banner."""
    from sounder.models import WidgetKey

    requested_key = (request.args.get("key") or "").strip()
    wk = None
    if requested_key:
        wk = db.session.query(WidgetKey).filter_by(public_key=requested_key).first()
    if wk is None:
        wk = (
            db.session.query(WidgetKey)
            .filter_by(public_key="snd_demo_acornmetrics_01")
            .first()
        )
    if wk is None:
        wk = db.session.query(WidgetKey).order_by(WidgetKey.id.asc()).first()

    style = (request.args.get("style") or "").strip()
    if style not in {"top-bar", "bottom-bar", "card"}:
        style = ""
    theme = (request.args.get("theme") or "").strip()
    if theme not in {"auto", "light", "dark"}:
        theme = ""

    return render_template(
        "public/demo_host.html",
        widget_key=wk,
        override_style=style,
        override_theme=theme,
        base_url=external_base_url(),
    )
