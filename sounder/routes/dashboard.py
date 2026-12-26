"""Founder dashboard routes: multi-website management, overview, analytics, CSV export, embed, profile, billing."""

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
    PayPalBillingEvent,
    PayPalSubscription,
    STARTUP_CATEGORIES,
    Startup,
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

        if style not in WIDGET_STYLES:
            style = "top-bar"
        if theme not in WIDGET_THEMES:
            theme = "auto"

        cleaned_domains = []
        for part in allowed_raw.split(","):
            dom = normalize_domain(part)
            if dom:
                cleaned_domains.append(dom)

        wk.style = style
        wk.theme = theme
        wk.allowed_domains = ", ".join(dict.fromkeys(cleaned_domains)) or None
        db.session.commit()
        invalidate_widget_cache()
        flash("Embed widget layout and theme settings saved.", "success")
        return redirect(url_for("dashboard.embed", startup_id=startup.id))

    peers = (
        db.session.query(Startup)
        .filter(Startup.status == "active", Startup.owner_id != startup.owner_id)
        .order_by(Startup.priority_weight.desc(), Startup.created_at.desc())
        .limit(5)
        .all()
    )
    preview_items = [
        {
            "name": s.name,
            "tagline": s.tagline,
            "category": s.category,
            "monogram": s.monogram,
            "monogram_bg": s.monogram_bg,
            "is_priority": s.is_priority_active,
            "slug": s.slug,
        }
        for s in peers
    ]
    base_url = external_base_url()
    snippet = f'<script async src="{base_url}/widget.js?key={wk.public_key}" data-key="{wk.public_key}"></script>'

    return render_template(
        "dashboard/embed.html",
        startup=startup,
        user_startups=user_startups,
        widget_key=wk,
        snippet=snippet,
        preview_items=preview_items,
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
        description = (request.form.get("description") or "").strip()
        category = (request.form.get("category") or startup.category).strip()
        logo_raw = (request.form.get("logo_url") or "").strip()
        status = (request.form.get("status") or "active").strip()

        if len(name) < 2 or len(name) > 80:
            errors.append("Startup name must be between 2 and 80 characters.")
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
        if startup.status == "suspended":
            status = "suspended"
        elif status not in {"active", "paused"}:
            status = "active"

        if not errors and website_url:
            startup.name = name
            startup.website_url = website_url
            startup.tagline = tagline
            startup.description = description
            startup.category = category
            startup.logo_url = logo_url
            startup.status = status
            startup.updated_at = utcnow()
            db.session.commit()
            invalidate_widget_cache()
            flash("Startup profile updated and widget feed cache refreshed.", "success")
            return redirect(url_for("dashboard.profile", startup_id=startup.id))

    return render_template(
        "dashboard/profile.html",
        startup=startup,
        user_startups=user_startups,
        categories=STARTUP_CATEGORIES,
        errors=errors,
    )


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
