"""Founder dashboard routes: multi-website management, overview, analytics, CSV export, embed controls, profile, offerings, sponsor slot, billing."""

from __future__ import annotations

import csv
import io

from flask import (
    Blueprint,
    Response,
    abort,
    current_app,
    flash,
    redirect,
    render_template,
    request,
    session,
    url_for,
)

from sounder.analytics import get_startup_analytics
from sounder.cache import invalidate_widget_cache
from sounder.models import (
    AD_SLOT_MODES,
    OFFERING_KINDS,
    PayPalBillingEvent,
    PayPalSubscription,
    STARTUP_CATEGORIES,
    Startup,
    StartupOffering,
    WIDGET_STYLES,
    WIDGET_THEMES,
    WidgetKey,
    db,
    utcnow,
)
from sounder.paypal import is_paypal_configured
from sounder.security import (
    external_base_url,
    generate_public_key,
    generate_unique_slug,
    get_current_user,
    login_required,
    normalize_domain,
    parse_csv_tokens,
    validate_hex_color,
    validate_http_url,
)

dashboard_bp = Blueprint("dashboard", __name__, url_prefix="/dashboard")


def _get_user_startups() -> list[Startup]:
    user = get_current_user()
    if user is None:
        abort(401)
    startups = (
        db.session.query(Startup)
        .filter(Startup.owner_id == user.id)
        .order_by(Startup.created_at.asc(), Startup.id.asc())
        .all()
    )
    dirty = False
    for s in startups:
        if s.widget_key is None:
            db.session.add(
                WidgetKey(
                    startup_id=s.id,
                    public_key=generate_public_key(),
                    style="top-bar",
                    theme="auto",
                )
            )
            dirty = True
    if dirty:
        db.session.commit()
    return startups


def _resolve_startup(explicit_id: int | None = None, *, allow_empty: bool = False) -> tuple[Startup | None, list[Startup]]:
    """Resolve the active startup while strictly enforcing ownership (IDOR prevention)."""
    user = get_current_user()
    if user is None:
        abort(401)

    startups = _get_user_startups()
    requested_raw = explicit_id
    if requested_raw is None:
        q_id = request.args.get("startup_id") or request.form.get("startup_id")
        if q_id is not None and str(q_id).strip() != "":
            if not str(q_id).strip().isdigit():
                abort(404)
            requested_raw = int(str(q_id).strip())

    if requested_raw is not None:
        target = db.session.get(Startup, requested_raw)
        if target is None:
            abort(404)
        if target.owner_id != user.id:
            abort(403)
        session["active_startup_id"] = target.id
        return target, startups

    if not startups:
        if allow_empty:
            return None, []
        return None, []

    saved_id = session.get("active_startup_id")
    if saved_id:
        for s in startups:
            if s.id == saved_id:
                return s, startups

    session["active_startup_id"] = startups[0].id
    return startups[0], startups


def _serialize_preview_item(s: Startup) -> dict:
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

    return {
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


@dashboard_bp.route("")
@dashboard_bp.route("/")
@login_required
def overview():
    startup, user_startups = _resolve_startup(allow_empty=True)
    if startup is None:
        return render_template(
            "dashboard/empty.html",
            startup=None,
            user_startups=[],
        )

    days = 7 if request.args.get("days") == "7" else 30
    scope = "all" if (request.args.get("scope") == "all" and len(user_startups) > 1) else "single"
    target_ids = [s.id for s in user_startups] if scope == "all" else startup.id
    analytics = get_startup_analytics(target_ids, days=days)

    latest_sub = (
        db.session.query(PayPalSubscription)
        .filter(PayPalSubscription.startup_id == startup.id)
        .order_by(PayPalSubscription.created_at.desc())
        .first()
    )

    return render_template(
        "dashboard/overview.html",
        startup=startup,
        user_startups=user_startups,
        widget_key=startup.widget_key,
        analytics=analytics,
        days=days,
        scope=scope,
        latest_sub=latest_sub,
        base_url=external_base_url(),
    )


@dashboard_bp.route("/startups/new", methods=["GET", "POST"])
@login_required
def add_startup():
    user = get_current_user()
    startup, user_startups = _resolve_startup(allow_empty=True)
    form_data = {
        "name": "",
        "website_url": "",
        "tagline": "",
        "description": "",
        "category": STARTUP_CATEGORIES[0],
        "logo_url": "",
    }
    errors: list[str] = []

    if request.method == "POST":
        name = (request.form.get("name") or "").strip()
        website_raw = (request.form.get("website_url") or "").strip()
        tagline = (request.form.get("tagline") or "").strip()
        description = (request.form.get("description") or "").strip()
        category = (request.form.get("category") or STARTUP_CATEGORIES[0]).strip()
        logo_raw = (request.form.get("logo_url") or "").strip()

        form_data.update(
            {
                "name": name,
                "website_url": website_raw,
                "tagline": tagline,
                "description": description,
                "category": category,
                "logo_url": logo_raw,
            }
        )

        if len(name) < 2 or len(name) > 80:
            errors.append("Website / business name must be between 2 and 80 characters.")
        website_url, web_err = validate_http_url(website_raw, required=True)
        if web_err:
            errors.append(web_err)
        logo_url, logo_err = validate_http_url(logo_raw, required=False)
        if logo_err:
            errors.append(f"Logo URL: {logo_err}")
        if len(tagline) < 10 or len(tagline) > 140:
            errors.append("Tagline must be between 10 and 140 characters.")
        if len(description) > 500:
            errors.append("Description must be 500 characters or fewer.")
        if category not in STARTUP_CATEGORIES:
            category = "Other"

        if not errors and website_url:
            slug = generate_unique_slug(
                name,
                lambda s: db.session.query(Startup.id).filter_by(slug=s).first() is not None,
            )
            new_startup = Startup(
                owner_id=user.id,
                slug=slug,
                name=name,
                website_url=website_url,
                tagline=tagline,
                description=description or tagline,
                category=category,
                logo_url=logo_url,
                status="active",
                priority_tier="free",
                priority_weight=1,
            )
            db.session.add(new_startup)
            db.session.flush()
            db.session.add(
                WidgetKey(
                    startup_id=new_startup.id,
                    public_key=generate_public_key(),
                    style="top-bar",
                    theme="auto",
                )
            )
            db.session.commit()
            invalidate_widget_cache()
            session["active_startup_id"] = new_startup.id
            flash(
                f"{new_startup.name} is now live in the directory with its own embed snippet!",
                "success",
            )
            return redirect(url_for("dashboard.embed", startup_id=new_startup.id))

    return render_template(
        "dashboard/new_startup.html",
        startup=startup,
        user_startups=user_startups,
        categories=STARTUP_CATEGORIES,
        form_data=form_data,
        errors=errors,
    )


@dashboard_bp.route("/startups/<int:startup_id>/select", methods=["POST"])
@login_required
def select_startup(startup_id: int):
    target, _ = _resolve_startup(explicit_id=startup_id)
    next_url = request.form.get("next") or url_for("dashboard.overview")
    if not next_url.startswith("/") or next_url.startswith("//"):
        next_url = url_for("dashboard.overview")
    flash(f"Switched dashboard to {target.name}.", "info")
    return redirect(next_url)


@dashboard_bp.route("/startups/<int:startup_id>/toggle-status", methods=["POST"])
@login_required
def toggle_startup_status(startup_id: int):
    target, _ = _resolve_startup(explicit_id=startup_id)
    if target.status == "suspended":
        flash("Suspended listings cannot be resumed by founders.", "error")
    elif target.status == "active":
        target.status = "paused"
        target.updated_at = utcnow()
        db.session.commit()
        invalidate_widget_cache()
        flash(f"Paused {target.name}. It is hidden from widget rotation until resumed.", "info")
    else:
        target.status = "active"
        target.updated_at = utcnow()
        db.session.commit()
        invalidate_widget_cache()
        flash(f"Resumed {target.name}. It is live in rotation again.", "success")
    return redirect(url_for("dashboard.overview"))


@dashboard_bp.route("/startups/<int:startup_id>/delete", methods=["POST"])
@login_required
def delete_startup(startup_id: int):
    target, user_startups = _resolve_startup(explicit_id=startup_id)
    name = target.name
    db.session.delete(target)
    db.session.commit()
    invalidate_widget_cache()
    remaining = [s for s in user_startups if s.id != startup_id]
    if remaining:
        session["active_startup_id"] = remaining[0].id
    else:
        session.pop("active_startup_id", None)
    flash(f"Removed {name} and its embed key from your account.", "info")
    return redirect(url_for("dashboard.overview"))


@dashboard_bp.route("/analytics")
@login_required
def analytics_view():
    startup, user_startups = _resolve_startup()
    if startup is None:
        return redirect(url_for("dashboard.add_startup"))
    days = 7 if request.args.get("days") == "7" else 30
    scope = "all" if (request.args.get("scope") == "all" and len(user_startups) > 1) else "single"
    target_ids = [s.id for s in user_startups] if scope == "all" else startup.id
    analytics = get_startup_analytics(target_ids, days=days)
    return render_template(
        "dashboard/analytics.html",
        startup=startup,
        user_startups=user_startups,
        widget_key=startup.widget_key,
        analytics=analytics,
        days=days,
        scope=scope,
    )


@dashboard_bp.route("/analytics.csv")
@login_required
def analytics_csv():
    startup, user_startups = _resolve_startup()
    if startup is None:
        abort(404)
    days = 7 if request.args.get("days") == "7" else 30
    scope = "all" if (request.args.get("scope") == "all" and len(user_startups) > 1) else "single"
    target_ids = [s.id for s in user_startups] if scope == "all" else startup.id
    data = get_startup_analytics(target_ids, days=days)

    buf = io.StringIO()
    writer = csv.writer(buf)
    writer.writerow(
        [
            "timestamp_utc",
            "direction",
            "variant",
            "click_target",
            "source_startup",
            "destination_startup",
            "host_domain",
            "page_path",
            "referrer",
            "device_type",
            "browser",
            "os",
            "country_code",
        ]
    )
    for row in data["recent_clicks"]:
        writer.writerow(
            [
                row["created_at"].strftime("%Y-%m-%d %H:%M:%S"),
                row["direction"],
                row["variant"],
                row["click_target"],
                row["source_name"],
                row["dest_name"],
                row["host_domain"],
                row["page_path"],
                row["referrer"],
                row["device_type"],
                row["browser"],
                row["os"],
                row["country_code"],
            ]
        )

    slug_label = "all-websites" if scope == "all" else startup.slug
    filename = f"sounder-{slug_label}-analytics-{days}d.csv"
    return Response(
        buf.getvalue(),
        mimetype="text/csv; charset=utf-8",
        headers={"Content-Disposition": f'attachment; filename="{filename}"'},
    )


@dashboard_bp.route("/embed", methods=["GET", "POST"])
@login_required
def embed():
    startup, user_startups = _resolve_startup()
    if startup is None:
        return redirect(url_for("dashboard.add_startup"))
    wk = startup.widget_key
    errors: list[str] = []

    if request.method == "POST":
        action = request.form.get("action") or "save"
        if action == "rotate_key":
            wk.public_key = generate_public_key()
            db.session.commit()
            invalidate_widget_cache()
            flash("Generated a fresh widget script key. Remember to update your site snippet.", "success")
            return redirect(url_for("dashboard.embed", startup_id=startup.id))

        style = (request.form.get("style") or "top-bar").strip()
        theme = (request.form.get("theme") or "auto").strip()
        allowed_raw = (request.form.get("allowed_domains") or "").strip()

        excluded_cats_list = [
            c for c in request.form.getlist("excluded_categories") if c in STARTUP_CATEGORIES
        ]
        # Also accept comma-separated text fallback if submitted programmatically
        if not excluded_cats_list and request.form.get("excluded_categories_csv"):
            excluded_cats_list = [
                c for c in parse_csv_tokens(request.form.get("excluded_categories_csv")) if c in STARTUP_CATEGORIES
            ]

        excluded_domains_list = [
            normalize_domain(d)
            for d in parse_csv_tokens(request.form.get("excluded_domains"))
            if normalize_domain(d)
        ]
        hidden_paths_list = parse_csv_tokens(request.form.get("hidden_paths"))

        try:
            delay_seconds = max(0, min(30, int(request.form.get("delay_seconds") or 0)))
        except ValueError:
            delay_seconds = 0
        try:
            scroll_percent = max(0, min(80, int(request.form.get("scroll_percent") or 0)))
        except ValueError:
            scroll_percent = 0

        accent_color, accent_err = validate_hex_color(request.form.get("accent_color"))
        if accent_err:
            errors.append(accent_err)

        ann_text = (request.form.get("host_announcement_text") or "").strip()[:140]
        ann_cta = (request.form.get("host_announcement_cta") or "").strip()[:24]
        ann_url_raw = (request.form.get("host_announcement_url") or "").strip()
        ann_url, ann_err = validate_http_url(ann_url_raw, required=bool(ann_text))
        if ann_err:
            errors.append(f"Host announcement URL: {ann_err}")

        host_ad_enabled = request.form.get("host_ad_space_enabled") in {"1", "true", "on", "yes"}
        host_ad_rate = (request.form.get("host_ad_space_rate") or "").strip()[:40]
        host_ad_url_raw = (request.form.get("host_ad_space_url") or "").strip()
        host_ad_url, host_ad_err = validate_http_url(host_ad_url_raw, required=host_ad_enabled)
        if host_ad_err:
            errors.append(f"Host sponsor URL: {host_ad_err}")

        if style not in WIDGET_STYLES:
            style = "top-bar"
        if theme not in WIDGET_THEMES:
            theme = "auto"

        cleaned_domains = [
            normalize_domain(part) for part in allowed_raw.split(",") if normalize_domain(part)
        ]

        if not errors:
            wk.style = style
            wk.theme = theme
            wk.allowed_domains = ", ".join(dict.fromkeys(cleaned_domains)) or None
            wk.excluded_categories = ", ".join(dict.fromkeys(excluded_cats_list)) or None
            wk.excluded_domains = ", ".join(dict.fromkeys(excluded_domains_list)) or None
            wk.hidden_paths = ", ".join(hidden_paths_list) or None
            wk.delay_seconds = delay_seconds
            wk.scroll_percent = scroll_percent
            wk.accent_color = accent_color
            wk.host_announcement_text = ann_text or None
            wk.host_announcement_url = ann_url if ann_text else None
            wk.host_announcement_cta = (ann_cta or "Read more") if ann_text else None
            wk.host_ad_space_enabled = bool(host_ad_enabled and host_ad_url)
            wk.host_ad_space_rate = host_ad_rate or None
            wk.host_ad_space_url = host_ad_url
            db.session.commit()
            invalidate_widget_cache()
            flash("Banner layout, targeting, exclusions, and host controls saved.", "success")
            return redirect(url_for("dashboard.embed", startup_id=startup.id))

    peers = (
        db.session.query(Startup)
        .filter(Startup.status == "active", Startup.owner_id != startup.owner_id)
        .order_by(Startup.priority_weight.desc(), Startup.created_at.desc())
        .limit(5)
        .all()
    )
    preview_items = [_serialize_preview_item(s) for s in peers]
    base_url = external_base_url()
    snippet = f'<script async src="{base_url}/widget.js?key={wk.public_key}" data-key="{wk.public_key}"></script>'
    selected_excluded_cats = set(parse_csv_tokens(wk.excluded_categories))

    return render_template(
        "dashboard/embed.html",
        startup=startup,
        user_startups=user_startups,
        widget_key=wk,
        snippet=snippet,
        preview_items=preview_items,
        categories=STARTUP_CATEGORIES,
        selected_excluded_cats=selected_excluded_cats,
        errors=errors,
        base_url=base_url,
    )


@dashboard_bp.route("/profile", methods=["GET", "POST"])
@login_required
def profile():
    startup, user_startups = _resolve_startup()
    if startup is None:
        return redirect(url_for("dashboard.add_startup"))
    errors: list[str] = []

    if request.method == "POST":
        name = (request.form.get("name") or "").strip()
        website_raw = (request.form.get("website_url") or "").strip()
        tagline = (request.form.get("tagline") or "").strip()
        tagline_b = (request.form.get("tagline_b") or "").strip()
        tagline_c = (request.form.get("tagline_c") or "").strip()
        promo_badge = (request.form.get("promo_badge") or "").strip()[:40]
        cta_label = (request.form.get("cta_label") or "").strip()[:24]
        description = (request.form.get("description") or "").strip()
        category = (request.form.get("category") or startup.category).strip()
        logo_raw = (request.form.get("logo_url") or "").strip()
        status = (request.form.get("status") or "active").strip()

        # Self-sold Sponsor / Ad Space settings
        ad_slot_mode = (request.form.get("ad_slot_mode") or "off").strip()
        if ad_slot_mode not in AD_SLOT_MODES:
            ad_slot_mode = "off"
        sponsor_label = (request.form.get("sponsor_label") or "").strip()[:32]
        sponsor_title = (request.form.get("sponsor_title") or "").strip()[:80]
        sponsor_description = (request.form.get("sponsor_description") or "").strip()[:160]
        sponsor_cta = (request.form.get("sponsor_cta") or "").strip()[:24]
        sponsor_url_raw = (request.form.get("sponsor_url") or "").strip()
        ad_space_rate = (request.form.get("ad_space_rate") or "").strip()[:40]
        ad_space_url_raw = (request.form.get("ad_space_url") or "").strip()

        if len(name) < 2 or len(name) > 80:
            errors.append("Startup name must be between 2 and 80 characters.")
        website_url, web_err = validate_http_url(website_raw, required=True)
        if web_err:
            errors.append(web_err)
        logo_url, logo_err = validate_http_url(logo_raw, required=False)
        if logo_err:
            errors.append(f"Logo URL: {logo_err}")
        if len(tagline) < 10 or len(tagline) > 140:
            errors.append("Primary tagline (Variant A) must be between 10 and 140 characters.")
        if tagline_b and (len(tagline_b) < 10 or len(tagline_b) > 140):
            errors.append("Tagline Variant B must be between 10 and 140 characters (or leave blank).")
        if tagline_c and (len(tagline_c) < 10 or len(tagline_c) > 140):
            errors.append("Tagline Variant C must be between 10 and 140 characters (or leave blank).")
        if len(description) > 500:
            errors.append("Description must be 500 characters or fewer.")
        if category not in STARTUP_CATEGORIES:
            category = "Other"
        if startup.status == "suspended":
            status = "suspended"
        elif status not in {"active", "paused"}:
            status = "active"

        sponsor_url, sp_err = validate_http_url(sponsor_url_raw, required=(ad_slot_mode == "sponsor"))
        if sp_err:
            errors.append(f"Sponsor URL: {sp_err}")
        if ad_slot_mode == "sponsor" and len(sponsor_title) < 2:
            errors.append("Sponsor title is required when Ad Slot Mode is Active Sponsor Ad.")

        ad_space_url, ads_err = validate_http_url(ad_space_url_raw, required=(ad_slot_mode == "open"))
        if ads_err:
            errors.append(f"Ad Space booking URL: {ads_err}")

        if not errors and website_url:
            startup.name = name
            startup.website_url = website_url
            startup.tagline = tagline
            startup.tagline_b = tagline_b or None
            startup.tagline_c = tagline_c or None
            startup.promo_badge = promo_badge or None
            startup.cta_label = cta_label or None
            startup.description = description
            startup.category = category
            startup.logo_url = logo_url
            startup.status = status
            startup.ad_slot_mode = ad_slot_mode
            startup.sponsor_label = sponsor_label or "Sponsored"
            startup.sponsor_title = sponsor_title or None
            startup.sponsor_description = sponsor_description or None
            startup.sponsor_cta = sponsor_cta or "Learn more"
            startup.sponsor_url = sponsor_url
            startup.ad_space_rate = ad_space_rate or None
            startup.ad_space_url = ad_space_url
            startup.updated_at = utcnow()
            db.session.commit()
            invalidate_widget_cache()
            flash("Startup profile, A/B taglines, and showcase settings saved.", "success")
            return redirect(url_for("dashboard.profile", startup_id=startup.id))

    return render_template(
        "dashboard/profile.html",
        startup=startup,
        user_startups=user_startups,
        categories=STARTUP_CATEGORIES,
        errors=errors,
    )


@dashboard_bp.route("/startups/<int:startup_id>/offerings", methods=["POST"])
@login_required
def add_offering(startup_id: int):
    startup, _ = _resolve_startup(explicit_id=startup_id)
    if len(startup.offerings) >= 4:
        flash("You can showcase up to 4 products or services per startup.", "warning")
        return redirect(url_for("dashboard.profile", startup_id=startup.id))

    kind = (request.form.get("kind") or "product").strip().lower()
    if kind not in OFFERING_KINDS:
        kind = "product"
    title = (request.form.get("title") or "").strip()[:80]
    description = (request.form.get("description") or "").strip()[:160]
    price_label = (request.form.get("price_label") or "").strip()[:32]
    url_raw = (request.form.get("url") or "").strip()

    safe_url, url_err = validate_http_url(url_raw, required=True)
    if len(title) < 2:
        flash("Product/service title must be at least 2 characters.", "error")
        return redirect(url_for("dashboard.profile", startup_id=startup.id))
    if url_err or not safe_url:
        flash(f"Product/service URL: {url_err}", "error")
        return redirect(url_for("dashboard.profile", startup_id=startup.id))

    offering = StartupOffering(
        startup_id=startup.id,
        kind=kind,
        title=title,
        description=description,
        price_label=price_label or None,
        url=safe_url,
        sort_order=len(startup.offerings),
    )
    db.session.add(offering)
    db.session.commit()
    invalidate_widget_cache()
    flash(f'Added "{title}" to {startup.name}\'s banner hover showcase.', "success")
    return redirect(url_for("dashboard.profile", startup_id=startup.id))


@dashboard_bp.route("/startups/<int:startup_id>/offerings/<int:offering_id>/delete", methods=["POST"])
@login_required
def delete_offering(startup_id: int, offering_id: int):
    startup, _ = _resolve_startup(explicit_id=startup_id)
    offering = (
        db.session.query(StartupOffering)
        .filter_by(id=offering_id, startup_id=startup.id)
        .first()
    )
    if offering is None:
        abort(404)
    title = offering.title
    db.session.delete(offering)
    db.session.commit()
    invalidate_widget_cache()
    flash(f'Removed "{title}" from your showcase.', "info")
    return redirect(url_for("dashboard.profile", startup_id=startup.id))


@dashboard_bp.route("/billing")
@login_required
def billing():
    startup, user_startups = _resolve_startup()
    if startup is None:
        return redirect(url_for("dashboard.add_startup"))

    subscriptions = (
        db.session.query(PayPalSubscription)
        .filter(PayPalSubscription.startup_id == startup.id)
        .order_by(PayPalSubscription.created_at.desc())
        .all()
    )
    active_sub = next((s for s in subscriptions if s.status in {"active", "approval_pending"}), None)
    if active_sub is None and subscriptions:
        active_sub = subscriptions[0]

    sub_ids = [s.id for s in subscriptions]
    events: list[PayPalBillingEvent] = []
    if sub_ids:
        events = (
            db.session.query(PayPalBillingEvent)
            .filter(PayPalBillingEvent.subscription_id.in_(sub_ids))
            .order_by(PayPalBillingEvent.created_at.desc())
            .limit(25)
            .all()
        )

    paypal_live_ready = is_paypal_configured(current_app.config)
    paypal_mode = current_app.config.get("PAYPAL_MODE", "sandbox")
    price_usd = current_app.config.get("PAYPAL_PRIORITY_PRICE_USD", "19.00")

    return render_template(
        "dashboard/billing.html",
        startup=startup,
        user_startups=user_startups,
        active_sub=active_sub,
        subscriptions=subscriptions,
        events=events,
        paypal_live_ready=paypal_live_ready,
        paypal_mode=paypal_mode,
        price_usd=price_usd,
    )
