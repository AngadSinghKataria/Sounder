"""Compact analytics ingestion, UA/bot parsing, A/B variant & offering stats, and daily_stats rollups."""

from __future__ import annotations

import hashlib
from collections import defaultdict
from datetime import date, datetime, timedelta
from typing import Any

from sqlalchemy import func

from sounder.models import Click, DailyStat, Impression, Startup, StartupOffering, db, utcnow
from sounder.security import normalize_domain

_BOT_TOKENS = (
    "bot",
    "crawl",
    "spider",
    "slurp",
    "mediapartners",
    "curl/",
    "wget/",
    "python-requests",
    "httpx/",
    "aiohttp",
    "go-http-client",
    "ahrefs",
    "semrush",
    "lighthouse",
    "pagespeed",
    "pingdom",
    "uptimerobot",
    "facebookexternalhit",
    "twitterbot",
    "linkedinbot",
    "slackbot",
    "discordbot",
    "whatsapp",
    "bingpreview",
    "headlesschrome",
)

_TARGET_LABELS = {
    "startup": "Primary Banner / Site",
    "offering": "Products & Services",
    "sponsor_ad": "Sponsor Ad Slot",
    "ad_space": "Sell Ad Space Inquiry",
}


def compute_session_hash(ip_addr: str | None, user_agent: str | None, *, salt_day: date | None = None) -> str:
    """Cookie-free daily-salted 16-char session fingerprint."""
    day_str = (salt_day or utcnow().date()).isoformat()
    raw = f"{day_str}|{ip_addr or '0.0.0.0'}|{user_agent or ''}"
    return hashlib.sha256(raw.encode("utf-8")).hexdigest()[:16]


def detect_bot(user_agent: str | None) -> bool:
    if not user_agent:
        return True
    ua = user_agent.lower()
    return any(token in ua for token in _BOT_TOKENS)


def parse_user_agent(user_agent: str | None) -> tuple[str, str, str]:
    """Return compact (device_type, browser, os) with zero heavy dependencies."""
    if not user_agent:
        return ("bot", "Other", "Other")
    ua = user_agent.lower()

    if detect_bot(user_agent):
        device = "bot"
    elif "ipad" in ua or "tablet" in ua or ("android" in ua and "mobile" not in ua):
        device = "tablet"
    elif "mobile" in ua or "iphone" in ua or "ipod" in ua or "android" in ua:
        device = "mobile"
    else:
        device = "desktop"

    if "edg/" in ua or "edge/" in ua:
        browser = "Edge"
    elif "opr/" in ua or "opera" in ua:
        browser = "Opera"
    elif "firefox/" in ua or "fxios/" in ua:
        browser = "Firefox"
    elif "chrome/" in ua or "crios/" in ua:
        browser = "Chrome"
    elif "safari/" in ua:
        browser = "Safari"
    else:
        browser = "Other"

    if "iphone" in ua or "ipad" in ua or "ipod" in ua or "cpu os" in ua:
        os_name = "iOS"
    elif "android" in ua:
        os_name = "Android"
    elif "windows" in ua:
        os_name = "Windows"
    elif "mac os x" in ua or "macintosh" in ua:
        os_name = "macOS"
    elif "linux" in ua or "x11" in ua:
        os_name = "Linux"
    else:
        os_name = "Other"

    return (device, browser, os_name)


def extract_country_code(headers: Any) -> str | None:
    """Read optional 2-letter country header provided by Cloudflare/Render/Fly/Vercel proxies."""
    for header in (
        "CF-IPCountry",
        "X-Vercel-IP-Country",
        "CloudFront-Viewer-Country",
        "Fly-Client-Country",
        "X-Country-Code",
    ):
        val = headers.get(header)
        if val and len(val) == 2 and val.isalpha() and val.upper() not in {"XX", "T1"}:
            return val.upper()
    return None


def _clean_variant(raw: str | None) -> str:
    val = (raw or "A").strip().upper()
    return val if val in {"A", "B", "C"} else "A"


def record_impression(
    *,
    source_startup_id: int,
    dest_startup_id: int,
    ip_addr: str | None,
    user_agent: str | None,
    variant: str = "A",
    host_domain: str = "",
    page_path: str = "/",
    referrer: str = "",
    session_hash: str | None = None,
    dedupe_minutes: int = 30,
    now: datetime | None = None,
) -> bool:
    """Record a single widget impression with bot filtering and 30-min session dedupe."""
    if source_startup_id == dest_startup_id:
        return False
    if detect_bot(user_agent):
        return False

    current_time = now or utcnow()
    shash = (session_hash or compute_session_hash(ip_addr, user_agent, salt_day=current_time.date()))[:16]
    cutoff = current_time - timedelta(minutes=dedupe_minutes)

    existing = (
        db.session.query(Impression.id)
        .filter(
            Impression.source_startup_id == source_startup_id,
            Impression.dest_startup_id == dest_startup_id,
            Impression.session_hash == shash,
            Impression.created_at >= cutoff,
        )
        .first()
    )
    if existing is not None:
        return False

    device, browser, os_name = parse_user_agent(user_agent)
    imp = Impression(
        source_startup_id=source_startup_id,
        dest_startup_id=dest_startup_id,
        session_hash=shash,
        variant=_clean_variant(variant),
        host_domain=normalize_domain(host_domain),
        page_path=(page_path or "/")[:160],
        referrer_host=normalize_domain(referrer),
        device_type=device,
        browser=browser,
        os=os_name,
        created_at=current_time,
    )
    db.session.add(imp)
    db.session.commit()
    return True


def record_click(
    *,
    source_startup_id: int,
    dest_startup_id: int,
    ip_addr: str | None,
    user_agent: str | None,
    variant: str = "A",
    click_target: str = "startup",
    offering_id: int | None = None,
    host_domain: str = "",
    page_path: str = "/",
    referrer: str = "",
    country_code: str | None = None,
    session_hash: str | None = None,
    now: datetime | None = None,
) -> Click:
    """Record a widget redirect click with parsed metadata, A/B variant, target, and bot flag."""
    current_time = now or utcnow()
    shash = (session_hash or compute_session_hash(ip_addr, user_agent, salt_day=current_time.date()))[:16]
    device, browser, os_name = parse_user_agent(user_agent)
    bot_flag = detect_bot(user_agent)
    clean_target = click_target if click_target in _TARGET_LABELS else "startup"

    click = Click(
        source_startup_id=source_startup_id,
        dest_startup_id=dest_startup_id,
        session_hash=shash,
        variant=_clean_variant(variant),
        click_target=clean_target,
        offering_id=offering_id,
        host_domain=normalize_domain(host_domain),
        page_path=(page_path or "/")[:160],
        referrer=(referrer or "")[:255],
        device_type=device,
        browser=browser,
        os=os_name,
        country_code=country_code,
        is_bot=bot_flag,
        created_at=current_time,
    )
    db.session.add(click)
    db.session.commit()
    return click


def get_startup_analytics(startup_id: int | list[int], *, days: int = 30) -> dict[str, Any]:
    """Compute dashboard analytics for one startup or combined across an account's startups."""
    startup_ids = [startup_id] if isinstance(startup_id, int) else [int(s) for s in startup_id]
    startup_id_set = set(startup_ids)
    days = 7 if days == 7 else 30
    now = utcnow()
    today = now.date()
    start_date = today - timedelta(days=days - 1)
    start_dt = datetime.combine(start_date, datetime.min.time())

    daily_map: dict[date, dict[str, int]] = {
        start_date + timedelta(days=i): {"impressions": 0, "clicks": 0}
        for i in range(days)
    }

    if not startup_ids:
        return {
            "days": days,
            "kpis": {
                "impressions": 0,
                "clicks": 0,
                "ctr": 0.0,
                "active_host_sites": 0,
                "outbound_clicks": 0,
                "outbound_impressions": 0,
                "unique_visitors": 0,
            },
            "daily_series": [
                {"date": d.isoformat(), "label": d.strftime("%b %d"), "impressions": 0, "clicks": 0}
                for d in sorted(daily_map.keys())
            ],
            "inbound_by_source": [],
            "outbound_by_dest": [],
            "variant_stats": [],
            "target_stats": [],
            "offering_stats": [],
            "referrers": [],
            "devices": [],
            "browsers": [],
            "operating_systems": [],
            "recent_clicks": [],
        }

    startup_rows = db.session.query(Startup).all()
    startup_lookup = {
        s.id: {"name": s.name, "slug": s.slug, "category": s.category}
        for s in startup_rows
    }
    offering_lookup = {
        o.id: {"title": o.title, "kind": o.kind, "price_label": o.price_label or ""}
        for o in db.session.query(StartupOffering).filter(StartupOffering.startup_id.in_(startup_ids)).all()
    }

    inbound_imps = (
        db.session.query(Impression)
        .filter(Impression.dest_startup_id.in_(startup_ids), Impression.created_at >= start_dt)
        .all()
    )
    inbound_clicks = (
        db.session.query(Click)
        .filter(
            Click.dest_startup_id.in_(startup_ids),
            Click.created_at >= start_dt,
            Click.is_bot.is_(False),
        )
        .all()
    )
    outbound_imps = (
        db.session.query(Impression)
        .filter(Impression.source_startup_id.in_(startup_ids), Impression.created_at >= start_dt)
        .all()
    )
    outbound_clicks = (
        db.session.query(Click)
        .filter(
            Click.source_startup_id.in_(startup_ids),
            Click.created_at >= start_dt,
            Click.is_bot.is_(False),
        )
        .all()
    )
    rolled_inbound = (
        db.session.query(DailyStat)
        .filter(DailyStat.dest_startup_id.in_(startup_ids), DailyStat.stat_date >= start_date)
        .all()
    )
    rolled_outbound = (
        db.session.query(DailyStat)
        .filter(DailyStat.source_startup_id.in_(startup_ids), DailyStat.stat_date >= start_date)
        .all()
    )

    inbound_source_stats: dict[int, dict[str, int]] = defaultdict(lambda: {"impressions": 0, "clicks": 0})
    outbound_dest_stats: dict[int, dict[str, int]] = defaultdict(lambda: {"impressions": 0, "clicks": 0})
    variant_buckets: dict[str, dict[str, int]] = {
        "A": {"impressions": 0, "clicks": 0},
        "B": {"impressions": 0, "clicks": 0},
        "C": {"impressions": 0, "clicks": 0},
    }
    target_counts: dict[str, int] = defaultdict(int)
    offering_counts: dict[int, int] = defaultdict(int)

    active_host_domains: set[str] = set()
    unique_sessions: set[str] = set()

    referrer_counts: dict[str, int] = defaultdict(int)
    device_counts: dict[str, int] = defaultdict(int)
    browser_counts: dict[str, int] = defaultdict(int)
    os_counts: dict[str, int] = defaultdict(int)

    total_impressions = 0
    total_clicks = 0
    total_outbound_clicks = 0
    total_outbound_impressions = 0

    for imp in inbound_imps:
        total_impressions += 1
        d = imp.created_at.date()
        if d in daily_map:
            daily_map[d]["impressions"] += 1
        inbound_source_stats[imp.source_startup_id]["impressions"] += 1
        v = _clean_variant(getattr(imp, "variant", "A"))
        variant_buckets[v]["impressions"] += 1
        if imp.host_domain:
            active_host_domains.add(imp.host_domain)
        unique_sessions.add(imp.session_hash)

    for clk in inbound_clicks:
        total_clicks += 1
        d = clk.created_at.date()
        if d in daily_map:
            daily_map[d]["clicks"] += 1
        inbound_source_stats[clk.source_startup_id]["clicks"] += 1
        v = _clean_variant(getattr(clk, "variant", "A"))
        variant_buckets[v]["clicks"] += 1
        tgt = getattr(clk, "click_target", "startup") or "startup"
        target_counts[_TARGET_LABELS.get(tgt, tgt)] += 1
        if tgt == "offering" and getattr(clk, "offering_id", None):
            offering_counts[clk.offering_id] += 1
        if clk.host_domain:
            active_host_domains.add(clk.host_domain)
        unique_sessions.add(clk.session_hash)
        ref_label = normalize_domain(clk.referrer) or clk.host_domain or "Direct / Unknown"
        referrer_counts[ref_label] += 1
        device_counts[clk.device_type or "desktop"] += 1
        browser_counts[clk.browser or "Other"] += 1
        os_counts[clk.os or "Other"] += 1

    rolled_unique = 0
    for row in rolled_inbound:
        total_impressions += row.impressions_count
        total_clicks += row.clicks_count
        rolled_unique += row.unique_sessions
        if row.stat_date in daily_map:
            daily_map[row.stat_date]["impressions"] += row.impressions_count
            daily_map[row.stat_date]["clicks"] += row.clicks_count
        inbound_source_stats[row.source_startup_id]["impressions"] += row.impressions_count
        inbound_source_stats[row.source_startup_id]["clicks"] += row.clicks_count

    for imp in outbound_imps:
        total_outbound_impressions += 1
        outbound_dest_stats[imp.dest_startup_id]["impressions"] += 1

    for clk in outbound_clicks:
        total_outbound_clicks += 1
        outbound_dest_stats[clk.dest_startup_id]["clicks"] += 1

    for row in rolled_outbound:
        total_outbound_impressions += row.impressions_count
        total_outbound_clicks += row.clicks_count
        outbound_dest_stats[row.dest_startup_id]["impressions"] += row.impressions_count
        outbound_dest_stats[row.dest_startup_id]["clicks"] += row.clicks_count

    active_host_count = max(len(active_host_domains), len(inbound_source_stats))
    ctr = round((total_clicks / total_impressions) * 100, 2) if total_impressions > 0 else 0.0

    # Variant A/B/C summary (attach configured tagline text when viewing a single startup)
    single_startup = db.session.get(Startup, startup_ids[0]) if len(startup_ids) == 1 else None
    variant_texts = {
        "A": single_startup.tagline if single_startup else "Primary tagline (Variant A)",
        "B": (single_startup.tagline_b or "") if single_startup else "Variant B",
        "C": (single_startup.tagline_c or "") if single_startup else "Variant C",
    }
    variant_stats: list[dict[str, Any]] = []
    for code in ("A", "B", "C"):
        imps = variant_buckets[code]["impressions"]
        clks = variant_buckets[code]["clicks"]
        text = variant_texts[code]
        if code == "A" or text or imps > 0 or clks > 0:
            v_ctr = round((clks / imps) * 100, 2) if imps > 0 else 0.0
            variant_stats.append(
                {
                    "variant": code,
                    "tagline": text or f"Variant {code}",
                    "impressions": imps,
                    "clicks": clks,
                    "ctr": v_ctr,
                }
            )

    offering_stats: list[dict[str, Any]] = []
    for oid, meta in offering_lookup.items():
        offering_stats.append(
            {
                "id": oid,
                "title": meta["title"],
                "kind": meta["kind"],
                "price_label": meta["price_label"],
                "clicks": offering_counts.get(oid, 0),
            }
        )
    offering_stats.sort(key=lambda r: r["clicks"], reverse=True)

    def _format_partner_rows(stats_map: dict[int, dict[str, int]]) -> list[dict[str, Any]]:
        rows = []
        for sid, vals in stats_map.items():
            meta = startup_lookup.get(sid, {"name": f"Startup #{sid}", "slug": "", "category": ""})
            imps = vals["impressions"]
            clks = vals["clicks"]
            row_ctr = round((clks / imps) * 100, 2) if imps > 0 else 0.0
            rows.append(
                {
                    "startup_id": sid,
                    "name": meta["name"],
                    "slug": meta["slug"],
                    "category": meta["category"],
                    "impressions": imps,
                    "clicks": clks,
                    "ctr": row_ctr,
                }
            )
        rows.sort(key=lambda r: (r["clicks"], r["impressions"]), reverse=True)
        return rows

    def _format_breakdown(counts: dict[str, int], top_n: int = 8) -> list[dict[str, Any]]:
        total = sum(counts.values()) or 1
        items = sorted(counts.items(), key=lambda kv: kv[1], reverse=True)[:top_n]
        return [
            {"label": label, "count": cnt, "pct": round((cnt / total) * 100, 1)}
            for label, cnt in items
        ]

    recent_raw = (
        db.session.query(Click)
        .filter(
            (Click.dest_startup_id.in_(startup_ids) | Click.source_startup_id.in_(startup_ids)),
            Click.is_bot.is_(False),
        )
        .order_by(Click.created_at.desc())
        .limit(50)
        .all()
    )
    recent_clicks = []
    for c in recent_raw:
        direction = "Inbound" if c.dest_startup_id in startup_id_set else "Outbound"
        src_meta = startup_lookup.get(c.source_startup_id, {"name": f"#{c.source_startup_id}", "slug": ""})
        dst_meta = startup_lookup.get(c.dest_startup_id, {"name": f"#{c.dest_startup_id}", "slug": ""})
        tgt = getattr(c, "click_target", "startup") or "startup"
        recent_clicks.append(
            {
                "id": c.id,
                "direction": direction,
                "variant": _clean_variant(getattr(c, "variant", "A")),
                "click_target": _TARGET_LABELS.get(tgt, tgt),
                "source_name": src_meta["name"],
                "source_slug": src_meta["slug"],
                "dest_name": dst_meta["name"],
                "dest_slug": dst_meta["slug"],
                "host_domain": c.host_domain or "-",
                "page_path": c.page_path or "/",
                "referrer": c.referrer or "-",
                "device_type": c.device_type,
                "browser": c.browser,
                "os": c.os,
                "country_code": c.country_code or "-",
                "created_at": c.created_at,
            }
        )

    daily_series = [
        {
            "date": d.isoformat(),
            "label": d.strftime("%b %d"),
            "impressions": daily_map[d]["impressions"],
            "clicks": daily_map[d]["clicks"],
        }
        for d in sorted(daily_map.keys())
    ]

    return {
        "days": days,
        "kpis": {
            "impressions": total_impressions,
            "clicks": total_clicks,
            "ctr": ctr,
            "active_host_sites": active_host_count,
            "outbound_clicks": total_outbound_clicks,
            "outbound_impressions": total_outbound_impressions,
            "unique_visitors": len(unique_sessions) + rolled_unique,
        },
        "daily_series": daily_series,
        "inbound_by_source": _format_partner_rows(inbound_source_stats),
        "outbound_by_dest": _format_partner_rows(outbound_dest_stats),
        "variant_stats": variant_stats,
        "target_stats": _format_breakdown(target_counts),
        "offering_stats": offering_stats,
        "referrers": _format_breakdown(referrer_counts),
        "devices": _format_breakdown(device_counts),
        "browsers": _format_breakdown(browser_counts),
        "operating_systems": _format_breakdown(os_counts),
        "recent_clicks": recent_clicks,
    }


def get_public_network_stats() -> dict[str, int]:
    """Lightweight global network stats for landing page and directory."""
    active_startups = (
        db.session.query(func.count(Startup.id)).filter(Startup.status == "active").scalar() or 0
    )
    raw_imps = db.session.query(func.count(Impression.id)).scalar() or 0
    rolled_imps = db.session.query(func.coalesce(func.sum(DailyStat.impressions_count), 0)).scalar() or 0
    raw_clicks = (
        db.session.query(func.count(Click.id)).filter(Click.is_bot.is_(False)).scalar() or 0
    )
    rolled_clicks = db.session.query(func.coalesce(func.sum(DailyStat.clicks_count), 0)).scalar() or 0
    return {
        "active_startups": int(active_startups),
        "total_impressions": int(raw_imps + rolled_imps),
        "total_clicks": int(raw_clicks + rolled_clicks),
    }


def rollup_analytics(*, keep_days: int = 90, now: datetime | None = None) -> dict[str, int]:
    """Aggregate raw impressions & clicks older than keep_days into daily_stats and prune raw rows."""
    current_time = now or utcnow()
    cutoff_dt = datetime.combine(
        (current_time - timedelta(days=max(0, keep_days))).date(),
        datetime.min.time(),
    )

    old_impressions = (
        db.session.query(Impression).filter(Impression.created_at < cutoff_dt).all()
    )
    old_clicks = (
        db.session.query(Click).filter(Click.created_at < cutoff_dt).all()
    )

    if not old_impressions and not old_clicks:
        return {
            "rolled_impressions": 0,
            "rolled_clicks": 0,
            "daily_rows_upserted": 0,
        }

    buckets: dict[tuple[date, int, int], dict[str, Any]] = {}

    def _bucket(d: date, src: int, dst: int) -> dict[str, Any]:
        key = (d, src, dst)
        if key not in buckets:
            buckets[key] = {"impressions": 0, "clicks": 0, "sessions": set()}
        return buckets[key]

    for imp in old_impressions:
        b = _bucket(imp.created_at.date(), imp.source_startup_id, imp.dest_startup_id)
        b["impressions"] += 1
        b["sessions"].add(imp.session_hash)

    non_bot_clicks_rolled = 0
    for clk in old_clicks:
        if clk.is_bot:
            continue
        non_bot_clicks_rolled += 1
        b = _bucket(clk.created_at.date(), clk.source_startup_id, clk.dest_startup_id)
        b["clicks"] += 1
        b["sessions"].add(clk.session_hash)

    upserted = 0
    for (stat_date, src_id, dst_id), vals in buckets.items():
        existing = db.session.get(DailyStat, (stat_date, src_id, dst_id))
        if existing is None:
            db.session.add(
                DailyStat(
                    stat_date=stat_date,
                    source_startup_id=src_id,
                    dest_startup_id=dst_id,
                    impressions_count=vals["impressions"],
                    clicks_count=vals["clicks"],
                    unique_sessions=len(vals["sessions"]),
                )
            )
        else:
            existing.impressions_count += vals["impressions"]
            existing.clicks_count += vals["clicks"]
            existing.unique_sessions += len(vals["sessions"])
        upserted += 1

    db.session.query(Impression).filter(Impression.created_at < cutoff_dt).delete(
        synchronize_session=False
    )
    db.session.query(Click).filter(Click.created_at < cutoff_dt).delete(
        synchronize_session=False
    )
    db.session.commit()

    return {
        "rolled_impressions": len(old_impressions),
        "rolled_clicks": non_bot_clicks_rolled,
        "pruned_click_rows": len(old_clicks),
        "daily_rows_upserted": upserted,
    }
