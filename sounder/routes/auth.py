"""Authentication routes: instant live registration, login, and logout."""

from __future__ import annotations

import re

from flask import Blueprint, flash, g, redirect, render_template, request, session, url_for

from sounder.cache import invalidate_widget_cache
from sounder.models import STARTUP_CATEGORIES, Startup, User, WidgetKey, db
from sounder.security import (
    generate_public_key,
    generate_unique_slug,
    get_current_user,
    limiter,
    validate_http_url,
)

auth_bp = Blueprint("auth", __name__)

_EMAIL_RE = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")


@auth_bp.route("/register", methods=["GET", "POST"])
@limiter.limit("12 per hour", methods=["POST"])
def register():
    if get_current_user() is not None:
        return redirect(url_for("dashboard.overview"))

    form_data = {
        "display_name": "",
        "email": "",
        "startup_name": "",
        "website_url": "",
        "tagline": "",
        "category": STARTUP_CATEGORIES[0],
    }
    errors: list[str] = []

    if request.method == "POST":
        display_name = (request.form.get("display_name") or "").strip()
        email = (request.form.get("email") or "").strip().lower()
        password = request.form.get("password") or ""
        startup_name = (request.form.get("startup_name") or "").strip()
        website_url_raw = (request.form.get("website_url") or "").strip()
        tagline = (request.form.get("tagline") or "").strip()
        category = (request.form.get("category") or STARTUP_CATEGORIES[0]).strip()

        form_data.update(
            {
                "display_name": display_name,
                "email": email,
                "startup_name": startup_name,
                "website_url": website_url_raw,
                "tagline": tagline,
                "category": category,
            }
        )

        if len(display_name) < 2 or len(display_name) > 80:
            errors.append("Your name must be between 2 and 80 characters.")
        if not _EMAIL_RE.match(email) or len(email) > 190:
            errors.append("Please enter a valid email address.")
        elif db.session.query(User.id).filter_by(email=email).first() is not None:
            errors.append("An account with that email already exists. Try logging in.")
        if len(password) < 8:
            errors.append("Password must be at least 8 characters long.")
        if len(startup_name) < 2 or len(startup_name) > 80:
            errors.append("Startup name must be between 2 and 80 characters.")

        website_url, url_err = validate_http_url(website_url_raw, required=True)
        if url_err:
            errors.append(url_err)

        if len(tagline) < 10 or len(tagline) > 140:
            errors.append("Tagline must be between 10 and 140 characters.")
        if category not in STARTUP_CATEGORIES:
            category = "Other"

        if not errors and website_url:
            user = User(email=email, display_name=display_name, is_active=True)
            user.set_password(password)
            db.session.add(user)
            db.session.flush()

            slug = generate_unique_slug(
                startup_name,
                lambda s: db.session.query(Startup.id).filter_by(slug=s).first() is not None,
            )
            startup = Startup(
                owner_id=user.id,
                slug=slug,
                name=startup_name,
                website_url=website_url,
                tagline=tagline,
                description=tagline,
                category=category,
                status="active",  # Instant live listing on registration
                priority_tier="free",
                priority_weight=1,
            )
            db.session.add(startup)
            db.session.flush()

            widget_key = WidgetKey(
                startup_id=startup.id,
                public_key=generate_public_key(),
                style="top-bar",
                theme="auto",
            )
            db.session.add(widget_key)
            db.session.commit()
            invalidate_widget_cache()

            session.clear()
            session["user_id"] = user.id
            g.pop("_current_user", None)
            flash(
                f"Welcome to the Sounder, {display_name}! {startup.name} is live in the directory and your embed snippet is ready.",
                "success",
            )
            return redirect(url_for("dashboard.embed"))

    return render_template(
        "auth/register.html",
        form_data=form_data,
        errors=errors,
        categories=STARTUP_CATEGORIES,
    )


@auth_bp.route("/login", methods=["GET", "POST"])
@limiter.limit("20 per 15 minutes", methods=["POST"])
def login():
    if get_current_user() is not None:
        return redirect(url_for("dashboard.overview"))

    email = ""
    error = None

    if request.method == "POST":
        email = (request.form.get("email") or "").strip().lower()
        password = request.form.get("password") or ""
        user = db.session.query(User).filter_by(email=email).first()
        if user is None or not user.is_active or not user.check_password(password):
            error = "Invalid email or password."
        else:
            session.clear()
            session["user_id"] = user.id
            g.pop("_current_user", None)
            next_url = request.args.get("next") or request.form.get("next") or ""
            # Only allow relative local redirects
            if next_url.startswith("/") and not next_url.startswith("//"):
                return redirect(next_url)
            return redirect(url_for("dashboard.overview"))

    return render_template("auth/login.html", email=email, error=error)


@auth_bp.route("/logout", methods=["POST"])
def logout():
    session.clear()
    g.pop("_current_user", None)
    flash("You have been logged out.", "info")
    return redirect(url_for("public.landing"))
