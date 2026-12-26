"""PayPal Subscriptions API v1 billing endpoints + Local Sandbox/Demo Mode controls."""

from __future__ import annotations

import secrets
from datetime import timedelta

from flask import Blueprint, current_app, flash, jsonify, redirect, request, session, url_for

from sounder.models import PayPalSubscription, Startup, db, utcnow
from sounder.paypal import (
    PayPalClient,
    PayPalError,
    activate_subscription_priority,
    cancel_subscription_record,
    parse_paypal_iso_time,
    process_webhook_event,
    renew_subscription_priority,
)
from sounder.security import csrf, external_base_url, get_current_user, login_required

billing_bp = Blueprint("billing_api", __name__)


def _resolve_owned_startup(requested_startup_id) -> tuple[Startup | None, int]:
    """Return (startup, status_code) enforcing strict ownership (403 on foreign startup)."""
    user = get_current_user()
    if user is None:
        return None, 401

    if requested_startup_id is not None and str(requested_startup_id).strip() != "":
        if not str(requested_startup_id).strip().isdigit():
            return None, 400
        target = db.session.get(Startup, int(str(requested_startup_id).strip()))
        if target is None:
            return None, 404
        if target.owner_id != user.id:
            return None, 403
        return target, 200

    active_id = session.get("active_startup_id")
    if active_id:
        active = db.session.get(Startup, active_id)
        if active is not None and active.owner_id == user.id:
            return active, 200

    first = (
        db.session.query(Startup)
        .filter(Startup.owner_id == user.id)
        .order_by(Startup.id.asc())
        .first()
    )
    if first is None:
        return None, 404
    return first, 200


@billing_bp.route("/api/billing/paypal/subscribe", methods=["POST"])
@login_required
def paypal_subscribe():
    user = get_current_user()
    payload = request.get_json(silent=True) or request.form or {}
    startup, err_code = _resolve_owned_startup(payload.get("startup_id"))
    if startup is None:
        msg = "Forbidden: you do not own this startup." if err_code == 403 else "Startup not found."
        return jsonify({"error": msg}), err_code

    client = PayPalClient(current_app.config)
    base = external_base_url()
    return_url = f"{base}{url_for('billing_api.paypal_return')}"
    cancel_url = f"{base}{url_for('dashboard.billing', startup_id=startup.id, cancelled=1)}"

    # Local Sandbox / Demo Mode when PayPal credentials are unset
    if client.is_mock_mode:
        mock_sub_id = "I-MOCK-" + secrets.token_hex(6).upper()
        sub = PayPalSubscription(
            user_id=user.id,
            startup_id=startup.id,
            paypal_subscription_id=mock_sub_id,
            paypal_plan_id="P-SANDBOX-PRIORITY-19",
            amount_cents=1900,
            currency="USD",
            status="approval_pending",
            is_sandbox=True,
        )
        db.session.add(sub)
        db.session.flush()
        activate_subscription_priority(
            sub,
            period_end=utcnow() + timedelta(days=30),
            event_id=f"MOCK-ACT-{secrets.token_hex(6)}",
            summary=f"Activated Priority ($19/month) for {startup.name} via Local Sandbox / Demo Mode.",
        )
        if request.is_json:
            return (
                jsonify(
                    {
                        "mode": "sandbox_demo",
                        "startup_id": startup.id,
                        "subscription_id": mock_sub_id,
                        "status": "active",
                        "priority_tier": startup.priority_tier,
                    }
                ),
                200,
            )
        flash(
            f"Priority placement ($19/month) activated for {startup.name} in Local Sandbox / Demo Mode!",
            "success",
        )
        return redirect(url_for("dashboard.billing", startup_id=startup.id))

    # Live / PayPal Sandbox REST API v1 path
    try:
        resp_data = client.create_subscription(
            startup_id=startup.id,
            return_url=return_url,
            cancel_url=cancel_url,
            subscriber_email=user.email,
        )
    except PayPalError as exc:
        if request.is_json:
            return jsonify({"error": str(exc)}), 502
        flash(f"PayPal subscription setup failed: {exc}", "error")
        return redirect(url_for("dashboard.billing", startup_id=startup.id))

    pp_sub_id = resp_data.get("id")
    approve_url = next(
        (lnk.get("href") for lnk in resp_data.get("links", []) if lnk.get("rel") == "approve"),
        None,
    )
    if not pp_sub_id or not approve_url:
        if request.is_json:
            return jsonify({"error": "PayPal did not return a subscription approval link."}), 502
        flash("PayPal did not return an approval link. Check PAYPAL_PLAN_ID.", "error")
        return redirect(url_for("dashboard.billing", startup_id=startup.id))

    sub = PayPalSubscription(
        user_id=user.id,
        startup_id=startup.id,
        paypal_subscription_id=pp_sub_id,
        paypal_plan_id=client.plan_id,
        amount_cents=1900,
        currency="USD",
        status="approval_pending",
        is_sandbox=(client.mode != "live"),
    )
    db.session.add(sub)
    db.session.commit()

    if request.is_json:
        return (
            jsonify(
                {
                    "mode": client.mode,
                    "startup_id": startup.id,
                    "subscription_id": pp_sub_id,
                    "approve_url": approve_url,
                }
            ),
            200,
        )
    return redirect(approve_url)


@billing_bp.route("/dashboard/billing/paypal/return", methods=["GET"])
@login_required
def paypal_return():
    """Browser return URL after approving a PayPal subscription."""
    pp_sub_id = (request.args.get("subscription_id") or "").strip()
    if not pp_sub_id:
        flash("Missing PayPal subscription_id on return.", "warning")
        return redirect(url_for("dashboard.billing"))

    ok, msg, _, sub_startup_id = _confirm_subscription_for_user(pp_sub_id)
    flash(msg, "success" if ok else "error")
    if sub_startup_id:
        return redirect(url_for("dashboard.billing", startup_id=sub_startup_id))
    return redirect(url_for("dashboard.billing"))


def _confirm_subscription_for_user(pp_sub_id: str) -> tuple[bool, str, int, int | None]:
    user = get_current_user()
    sub = (
        db.session.query(PayPalSubscription)
        .filter(PayPalSubscription.paypal_subscription_id == pp_sub_id)
        .first()
    )
    if sub is None:
        return False, "Subscription not found.", 404, None
    if sub.user_id != user.id:
        return False, "Forbidden: you do not own this subscription.", 403, None

    client = PayPalClient(current_app.config)
    if client.is_mock_mode:
        activate_subscription_priority(
            sub,
            period_end=utcnow() + timedelta(days=30),
            event_id=f"MOCK-CFM-{secrets.token_hex(6)}",
            summary="Confirmed Priority ($19/month) in Local Sandbox / Demo Mode.",
        )
        return True, "Priority subscription confirmed and active.", 200, sub.startup_id

    try:
        details = client.get_subscription(pp_sub_id)
    except PayPalError as exc:
        return False, f"Could not verify subscription with PayPal: {exc}", 502, sub.startup_id

    remote_status = str(details.get("status") or "").upper()
    remote_plan = str(details.get("plan_id") or "")
    remote_custom = str(details.get("custom_id") or "")

    if remote_status != "ACTIVE":
        return False, f"PayPal subscription is not active yet (status: {remote_status}).", 400, sub.startup_id
    if client.plan_id and remote_plan and remote_plan != client.plan_id:
        return False, "PayPal plan ID mismatch.", 400, sub.startup_id
    if remote_custom and remote_custom != str(sub.startup_id):
        return False, "PayPal startup ownership mismatch.", 403, sub.startup_id

    next_billing = parse_paypal_iso_time(
        (details.get("billing_info") or {}).get("next_billing_time")
    )
    activate_subscription_priority(
        sub,
        period_end=next_billing,
        event_id=f"CFM-{pp_sub_id}-{secrets.token_hex(4)}",
        summary="Verified active PayPal $19/month subscription.",
    )
    return True, "PayPal Priority subscription verified and activated!", 200, sub.startup_id


@billing_bp.route("/api/billing/paypal/confirm", methods=["POST"])
@login_required
def paypal_confirm():
    payload = request.get_json(silent=True) or request.form or {}
    pp_sub_id = str(payload.get("subscription_id") or "").strip()
    if not pp_sub_id:
        return jsonify({"error": "subscription_id is required."}), 400

    ok, msg, code, sub_startup_id = _confirm_subscription_for_user(pp_sub_id)
    if request.is_json:
        return jsonify({"ok": ok, "message": msg}), code
    flash(msg, "success" if ok else "error")
    return redirect(url_for("dashboard.billing", startup_id=sub_startup_id) if sub_startup_id else url_for("dashboard.billing"))


@billing_bp.route("/api/billing/paypal/renew-demo", methods=["POST"])
@login_required
def paypal_renew_demo():
    """Simulate a monthly PayPal renewal cycle when running in Local Sandbox / Demo Mode."""
    client = PayPalClient(current_app.config)
    if not client.is_mock_mode:
        return jsonify({"error": "Demo renewal is only available when PayPal env vars are unset."}), 403

    payload = request.get_json(silent=True) or request.form or {}
    startup, err_code = _resolve_owned_startup(payload.get("startup_id"))
    if startup is None:
        return jsonify({"error": "Startup not found or unauthorized."}), err_code

    sub = (
        db.session.query(PayPalSubscription)
        .filter(
            PayPalSubscription.startup_id == startup.id,
            PayPalSubscription.status == "active",
        )
        .order_by(PayPalSubscription.created_at.desc())
        .first()
    )
    if sub is None:
        flash("No active Priority subscription to renew.", "warning")
        return redirect(url_for("dashboard.billing", startup_id=startup.id))

    renew_subscription_priority(
        sub,
        event_id=f"MOCK-REN-{secrets.token_hex(6)}",
        summary=f"Simulated $19.00 monthly renewal payment for {startup.name} (+30 days).",
    )
    if request.is_json:
        return jsonify({"ok": True, "current_period_end": sub.current_period_end.isoformat()}), 200
    flash(f"Simulated monthly $19.00 renewal for {startup.name}! Priority extended by 30 days.", "success")
    return redirect(url_for("dashboard.billing", startup_id=startup.id))


@billing_bp.route("/api/billing/paypal/cancel", methods=["POST"])
@login_required
def paypal_cancel():
    user = get_current_user()
    payload = request.get_json(silent=True) or request.form or {}
    pp_sub_id = str(payload.get("subscription_id") or "").strip()
    requested_startup_id = payload.get("startup_id")
    immediate = str(payload.get("immediate") or "").lower() in {"1", "true", "yes"}

    sub = None
    if pp_sub_id:
        sub = (
            db.session.query(PayPalSubscription)
            .filter(PayPalSubscription.paypal_subscription_id == pp_sub_id)
            .first()
        )
        if sub is None:
            return jsonify({"error": "Subscription not found."}), 404
        if sub.user_id != user.id:
            return jsonify({"error": "Forbidden: you do not own this subscription."}), 403
        if sub.status not in {"active", "approval_pending"}:
            return jsonify({"error": "Subscription is not active."}), 400
    else:
        startup, err_code = _resolve_owned_startup(requested_startup_id)
        if startup is None:
            return jsonify({"error": "Startup not found or unauthorized."}), err_code
        sub = (
            db.session.query(PayPalSubscription)
            .filter(
                PayPalSubscription.user_id == user.id,
                PayPalSubscription.startup_id == startup.id,
                PayPalSubscription.status.in_(["active", "approval_pending"]),
            )
            .order_by(PayPalSubscription.created_at.desc())
            .first()
        )

    if sub is None:
        if request.is_json:
            return jsonify({"error": "No active subscription found."}), 404
        flash("No active subscription found to cancel.", "warning")
        return redirect(url_for("dashboard.billing"))

    client = PayPalClient(current_app.config)
    if not client.is_mock_mode:
        try:
            client.cancel_subscription(sub.paypal_subscription_id)
        except PayPalError as exc:
            if request.is_json:
                return jsonify({"error": str(exc)}), 502
            flash(f"PayPal cancellation failed: {exc}", "error")
            return redirect(url_for("dashboard.billing", startup_id=sub.startup_id))

    cancel_subscription_record(
        sub,
        event_id=f"CAN-{secrets.token_hex(6)}",
        immediate=immediate,
        summary=(
            "Subscription cancelled and Priority ended immediately."
            if immediate
            else "Subscription cancelled. Priority remains active until the end of the current paid period."
        ),
    )

    if request.is_json:
        return jsonify({"ok": True, "status": "cancelled", "startup_id": sub.startup_id}), 200
    flash(
        "Subscription cancelled. Priority ended immediately."
        if immediate
        else "Subscription cancelled. You will not be billed again, and Priority remains active until your paid period ends.",
        "info",
    )
    return redirect(url_for("dashboard.billing", startup_id=sub.startup_id))


@billing_bp.route("/api/billing/paypal/webhook", methods=["POST"])
@csrf.exempt
def paypal_webhook():
    """Verify and idempotently process PayPal Subscriptions lifecycle webhooks."""
    body = request.get_json(silent=True)
    if not isinstance(body, dict):
        return jsonify({"error": "Invalid JSON payload."}), 400

    client = PayPalClient(current_app.config)
    if not client.is_mock_mode:
        if not client.webhook_id:
            return jsonify({"error": "PAYPAL_WEBHOOK_ID is not configured."}), 503
        if not client.verify_webhook_signature(request.headers, body):
            return jsonify({"error": "Invalid PayPal webhook signature."}), 400

    message, status_code = process_webhook_event(body)
    return jsonify({"message": message}), status_code
