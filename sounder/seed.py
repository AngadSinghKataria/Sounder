"""Idempotent demo seeder (`flask seed-demo`) with realistic startups and 30-day analytics."""

from __future__ import annotations

import random
from datetime import timedelta

from sounder.cache import invalidate_widget_cache
from sounder.models import (
    Click,
    Impression,
    PayPalBillingEvent,
    PayPalSubscription,
    Startup,
    User,
    WidgetKey,
    db,
    utcnow,
)

DEMO_FOUNDER_EMAIL = "founder@sounder.demo"
DEMO_FOUNDER_PASSWORD = "sounder-demo-pass"

DEMO_STARTUPS = [
    {
        "owner_email": DEMO_FOUNDER_EMAIL,
        "owner_name": "Maya Lin",
        "slug": "acornmetrics",
        "name": "AcornMetrics",
        "website_url": "https://acornmetrics.example.com",
        "tagline": "Cookie-free product funnels and churn alerts built for indie SaaS teams.",
        "description": "AcornMetrics gives small software teams instant visibility into onboarding drop-offs, weekly retention cohorts, and Stripe MRR events without bloating your frontend bundle.",
        "category": "Analytics & Data",
        "priority": True,
        "style": "top-bar",
        "theme": "auto",
        "public_key": "snd_demo_acornmetrics_01",
        "last_seen_domain": "acornmetrics.example.com",
    },
    {
        "owner_email": "dev@pinecron.demo",
        "owner_name": "Jonas Berg",
        "slug": "pinecron",
        "name": "PineCron",
        "website_url": "https://pinecron.example.com",
        "tagline": "Serverless cron monitoring with Slack, webhook, and dead-man alerts.",
        "description": "Drop one curl ping into your scheduled jobs and get alerted the second a backup, invoice batch, or ETL sync runs late or silently fails.",
        "category": "Developer Tools",
        "priority": True,
        "style": "top-bar",
        "theme": "dark",
        "public_key": "snd_demo_pinecron_02",
        "last_seen_domain": "pinecron.example.com",
    },
    {
        "owner_email": "claire@tuskmail.demo",
        "owner_name": "Claire Okafor",
        "slug": "tuskmail",
        "name": "TuskMail",
        "website_url": "https://tuskmail.example.com",
        "tagline": "Plain-text transactional and onboarding emails that actually hit the inbox.",
        "description": "TuskMail helps bootstrapped founders automate welcome sequences, trial reminders, and changelog updates using Markdown templates and instant deliverability checks.",
        "category": "Marketing & Growth",
        "priority": True,
        "style": "card",
        "theme": "light",
        "public_key": "snd_demo_tuskmail_03",
        "last_seen_domain": "tuskmail.example.com",
    },
    {
        "owner_email": DEMO_FOUNDER_EMAIL,
        "owner_name": "Maya Lin",
        "slug": "brambleforms",
        "name": "BrambleForms",
        "website_url": "https://brambleforms.example.com",
        "tagline": "Fast multi-step waitlist and feedback forms with zero-code Notion sync.",
        "description": "Build branded onboarding surveys, beta waitlists, and bug intake forms in two minutes and route responses directly to Notion, Linear, or webhooks.",
        "category": "SaaS & Productivity",
        "priority": False,
        "style": "top-bar",
        "theme": "auto",
        "public_key": "snd_demo_brambleforms_04",
        "last_seen_domain": "brambleforms.example.com",
    },
    {
        "owner_email": "nina@mossdocs.demo",
        "owner_name": "Nina Alvarez",
        "slug": "mossdocs",
        "name": "MossDocs",
        "website_url": "https://mossdocs.example.com",
        "tagline": "Turn Git repositories into searchable customer help centers automatically.",
        "description": "Write product docs in Markdown alongside your code. MossDocs publishes fast static portals with instant full-text search and feedback widgets.",
        "category": "Developer Tools",
        "priority": False,
        "style": "bottom-bar",
        "theme": "auto",
        "public_key": "snd_demo_mossdocs_05",
        "last_seen_domain": "mossdocs.example.com",
    },
    {
        "owner_email": "leo@trufflepay.demo",
        "owner_name": "Leo Novak",
        "slug": "trufflepay",
        "name": "TrufflePay",
        "website_url": "https://trufflepay.example.com",
        "tagline": "Automated VAT invoices and dunning recovery for solo European founders.",
        "description": "Connect your payment processor to generate compliant multi-currency PDF invoices, recover failed renewals, and export accountant-ready monthly books.",
        "category": "Fintech",
        "priority": False,
        "style": "top-bar",
        "theme": "light",
        "public_key": "snd_demo_trufflepay_06",
        "last_seen_domain": "trufflepay.example.com",
    },
    {
        "owner_email": "hana@canopycanvas.demo",
        "owner_name": "Hana Sato",
        "slug": "canopycanvas",
        "name": "CanopyCanvas",
        "website_url": "https://canopycanvas.example.com",
        "tagline": "Generate clean Open Graph social cards and changelog banners from templates.",
        "description": "Keep every launch post, blog article, and release note looking cohesive with deterministic SVG-to-PNG card templates and a one-line URL API.",
        "category": "Design & Creative",
        "priority": False,
        "style": "card",
        "theme": "auto",
        "public_key": "snd_demo_canopycanvas_07",
        "last_seen_domain": "canopycanvas.example.com",
    },
    {
        "owner_email": "omar@fernsql.demo",
        "owner_name": "Omar Haddad",
        "slug": "fernsql",
        "name": "FernSQL",
        "website_url": "https://fernsql.example.com",
        "tagline": "Read-only natural-language SQL explorer for Postgres and SQLite databases.",
        "description": "Let support and ops teammates answer customer questions safely using curated read-only queries, CSV exports, and scheduled Slack digests.",
        "category": "AI & Automation",
        "priority": False,
        "style": "top-bar",
        "theme": "dark",
        "public_key": "snd_demo_fernsql_08",
        "last_seen_domain": "fernsql.example.com",
    },
    {
        "owner_email": "tessa@trailheadshop.demo",
        "owner_name": "Tessa Lind",
        "slug": "trailheadshop",
        "name": "TrailheadCart",
        "website_url": "https://trailheadcart.example.com",
        "tagline": "Lightweight checkout upsells and digital license delivery for indie creators.",
        "description": "Sell templates, plugins, and micro-courses straight from your landing page with automatic license keys and zero monthly platform fees.",
        "category": "E-Commerce",
        "priority": False,
        "style": "bottom-bar",
        "theme": "light",
        "public_key": "snd_demo_trailhead_09",
        "last_seen_domain": "trailheadcart.example.com",
    },
    {
        "owner_email": "ben@boarboard.demo",
        "owner_name": "Ben Kowalski",
        "slug": "boarboard",
        "name": "BoarBoard",
        "website_url": "https://boarboard.example.com",
        "tagline": "Open-source public roadmaps and feature upvote boards you can self-host.",
        "description": "Collect customer feature requests, group duplicates, and ship a transparent public changelog in a tiny single-binary container.",
        "category": "Open Source",
        "priority": False,
        "style": "top-bar",
        "theme": "auto",
        "public_key": "snd_demo_boarboard_10",
        "last_seen_domain": "boarboard.example.com",
    },
]


def seed_demo_data() -> dict[str, int]:
    """Idempotently create realistic demo startups, subscriptions, and 30-day analytics."""
    now = utcnow()
    created_startups = 0
    startup_objs: list[Startup] = []

    for idx, spec in enumerate(DEMO_STARTUPS):
        user = db.session.query(User).filter_by(email=spec["owner_email"]).first()
        if user is None:
            user = User(
                email=spec["owner_email"],
                display_name=spec["owner_name"],
                is_admin=(idx == 0),
                is_active=True,
                created_at=now - timedelta(days=35 - idx),
            )
            user.set_password(DEMO_FOUNDER_PASSWORD)
            db.session.add(user)
            db.session.flush()

        startup = db.session.query(Startup).filter_by(slug=spec["slug"]).first()
        if startup is None:
            startup = Startup(
                owner_id=user.id,
                slug=spec["slug"],
                name=spec["name"],
                website_url=spec["website_url"],
                tagline=spec["tagline"],
                description=spec["description"],
                category=spec["category"],
                status="active",
                priority_tier="priority" if spec["priority"] else "free",
                priority_weight=4 if spec["priority"] else 1,
                priority_expires_at=(now + timedelta(days=24)) if spec["priority"] else None,
                created_at=now - timedelta(days=32 - idx * 2),
                updated_at=now - timedelta(days=1),
            )
            db.session.add(startup)
            db.session.flush()
            created_startups += 1

            wk = WidgetKey(
                startup_id=startup.id,
                public_key=spec["public_key"],
                style=spec["style"],
                theme=spec["theme"],
                last_seen_at=now - timedelta(hours=idx + 1),
                last_seen_domain=spec["last_seen_domain"],
                created_at=startup.created_at,
            )
            db.session.add(wk)

            if spec["priority"]:
                sub_id = f"I-SANDBOXDEMO{idx + 1:04d}"
                sub = PayPalSubscription(
                    user_id=user.id,
                    startup_id=startup.id,
                    paypal_subscription_id=sub_id,
                    paypal_plan_id="P-SANDBOX-PRIORITY-19",
                    amount_cents=1900,
                    currency="USD",
                    status="active",
                    current_period_end=now + timedelta(days=24),
                    is_sandbox=True,
                    last_event_id=f"WH-DEMO-ACT-{idx + 1}",
                    created_at=now - timedelta(days=6),
                    updated_at=now - timedelta(days=6),
                )
                db.session.add(sub)
                db.session.flush()
                db.session.add(
                    PayPalBillingEvent(
                        subscription_id=sub.id,
                        paypal_event_id=f"WH-DEMO-ACT-{idx + 1}",
                        event_type="BILLING.SUBSCRIPTION.ACTIVATED",
                        summary="Priority subscription activated ($19/month Sandbox Demo).",
                        created_at=now - timedelta(days=6),
                    )
                )
        startup_objs.append(startup)

    db.session.commit()

    # Seed realistic 30-day impressions & clicks only if analytics tables are empty
    created_impressions = 0
    created_clicks = 0
    existing_imps = db.session.query(Impression.id).limit(1).first()
    if existing_imps is None and len(startup_objs) >= 4:
        rng = random.Random(20261227)
        devices = [("desktop", 68), ("mobile", 26), ("tablet", 6)]
        browsers = [("Chrome", 56), ("Safari", 22), ("Firefox", 13), ("Edge", 7), ("Opera", 2)]
        oses = [("macOS", 38), ("Windows", 32), ("iOS", 14), ("Android", 10), ("Linux", 6)]
        pages = ["/", "/pricing", "/docs", "/blog/launch", "/changelog", "/features"]
        referrers = [
            "https://news.ycombinator.com/",
            "https://www.google.com/",
            "https://x.com/",
            "https://github.com/",
            "https://indiehackers.com/",
            "",
        ]
        countries = ["US", "GB", "DE", "IN", "CA", "FR", "NL", "AU"]

        def _pick_weighted(pairs):
            total = sum(w for _, w in pairs)
            r = rng.uniform(0, total)
            acc = 0
            for val, w in pairs:
                acc += w
                if r <= acc:
                    return val
            return pairs[0][0]

        imp_batch: list[Impression] = []
        click_batch: list[Click] = []

        for day_offset in range(29, -1, -1):
            base_day = now - timedelta(days=day_offset)
            # Gentle growth curve over 30 days
            daily_volume = 18 + int((29 - day_offset) * 0.7) + rng.randint(-3, 5)
            for seq in range(daily_volume):
                src = rng.choice(startup_objs)
                # Slightly favor Priority startups as destinations (matches real ranking)
                dest_candidates = [s for s in startup_objs if s.id != src.id]
                dest_weights = [4 if s.priority_tier == "priority" else 1 for s in dest_candidates]
                dest = rng.choices(dest_candidates, weights=dest_weights, k=1)[0]

                ts = base_day.replace(
                    hour=rng.randint(0, 23),
                    minute=rng.randint(0, 59),
                    second=rng.randint(0, 59),
                )
                if ts > now:
                    ts = now - timedelta(minutes=rng.randint(5, 180))

                device = _pick_weighted(devices)
                browser = _pick_weighted(browsers)
                os_name = _pick_weighted(oses)
                page_path = rng.choice(pages)
                ref = rng.choice(referrers)
                host_domain = (src.widget_key.last_seen_domain if src.widget_key else f"{src.slug}.example.com")
                shash = f"{day_offset:02d}{seq:03d}{src.id:02d}{dest.id:02d}a1b2c3d"[:16]

                imp_batch.append(
                    Impression(
                        source_startup_id=src.id,
                        dest_startup_id=dest.id,
                        session_hash=shash,
                        host_domain=host_domain,
                        page_path=page_path,
                        referrer_host=ref.split("/")[2] if "://" in ref else "",
                        device_type=device,
                        browser=browser,
                        os=os_name,
                        created_at=ts,
                    )
                )
                created_impressions += 1

                # ~9-13% CTR for Priority, ~5-7% for Free
                click_prob = 0.12 if dest.priority_tier == "priority" else 0.065
                if rng.random() < click_prob:
                    click_batch.append(
                        Click(
                            source_startup_id=src.id,
                            dest_startup_id=dest.id,
                            session_hash=shash,
                            host_domain=host_domain,
                            page_path=page_path,
                            referrer=ref or f"https://{host_domain}{page_path}",
                            device_type=device,
                            browser=browser,
                            os=os_name,
                            country_code=rng.choice(countries),
                            is_bot=False,
                            created_at=ts + timedelta(seconds=rng.randint(3, 45)),
                        )
                    )
                    created_clicks += 1

        db.session.bulk_save_objects(imp_batch)
        db.session.bulk_save_objects(click_batch)
        db.session.commit()

    invalidate_widget_cache()
    return {
        "created_startups": created_startups,
        "total_startups": len(startup_objs),
        "created_impressions": created_impressions,
        "created_clicks": created_clicks,
    }
