"""Server-side PayPal Subscriptions API v1 ($19/mo Priority) + Local Sandbox/Demo fallback."""

from __future__ import annotations

import secrets
import time
from datetime import datetime, timedelta, timezone
from typing import Any

import requests
from flask import current_app

from sounder.cache import invalidate_widget_cache
from sounder.models import PayPalBillingEvent, PayPalSubscription, Startup, db, utcnow

_TOKEN_CACHE: dict[str, tuple[float, str]] = {}


def is_paypal_configured(config: Any | None = None) -> bool:
    cfg = config if config is not None else current_app.config
    return bool(
        cfg.get("PAYPAL_CLIENT_ID")
        and cfg.get("PAYPAL_CLIENT_SECRET")
        and cfg.get("PAYPAL_PLAN_ID")
    )


def parse_paypal_iso_time(raw: str | None) -> datetime | None:
    if not raw:
        return None
    try:
        cleaned = raw.replace("Z", "+00:00")
        dt = datetime.fromisoformat(cleaned)
        if dt.tzinfo is not None:
            dt = dt.astimezone(timezone.utc).replace(tzinfo=None)
        return dt
    except Exception:
        return None


class PayPalError(RuntimeError):
    """Raised when a PayPal Subscriptions API request fails."""


class PayPalClient:
    """Minimal PayPal Subscriptions REST API v1 client using requests."""

    def __init__(self, config: Any | None = None) -> None:
        cfg = config if config is not None else current_app.config
        self.mode = (cfg.get("PAYPAL_MODE") or "sandbox").lower()
        self.client_id = cfg.get("PAYPAL_CLIENT_ID") or ""
        self.client_secret = cfg.get("PAYPAL_CLIENT_SECRET") or ""
        self.plan_id = cfg.get("PAYPAL_PLAN_ID") or ""
        self.webhook_id = cfg.get("PAYPAL_WEBHOOK_ID") or ""
        self.base_url = (
            "https://api-m.paypal.com"
            if self.mode == "live"
            else "https://api-m.sandbox.paypal.com"
        )

    @property
    def is_mock_mode(self) -> bool:
        return not (self.client_id and self.client_secret and self.plan_id)

    def _get_access_token(self) -> str:
        cache_key = f"{self.mode}:{self.client_id}"
        cached = _TOKEN_CACHE.get(cache_key)
        now = time.monotonic()
        if cached and cached[0] > now + 60:
            return cached[1]

        resp = requests.post(
            f"{self.base_url}/v1/oauth2/token",
            auth=(self.client_id, self.client_secret),
            data={"grant_type": "client_credentials"},
            headers={"Accept": "application/json"},
            timeout=15,
        )
        if resp.status_code >= 400:
            raise PayPalError(f"PayPal OAuth failed ({resp.status_code}): {resp.text[:200]}")
        data = resp.json()
        token = data.get("access_token")
        expires_in = int(data.get("expires_in", 300))
        if not token:
            raise PayPalError("PayPal OAuth response missing access_token.")
        _TOKEN_CACHE[cache_key] = (now + expires_in, token)
        return token

    def _headers(self) -> dict[str, str]:
        return {
            "Authorization": f"Bearer {self._get_access_token()}",
            "Content-Type": "application/json",
            "Accept": "application/json",
        }

    def create_subscription(
        self,
        *,
        startup_id: int,
        return_url: str,
        cancel_url: str,
        subscriber_email: str | None = None,
    ) -> dict[str, Any]:
        payload: dict[str, Any] = {
            "plan_id": self.plan_id,
            "custom_id": str(startup_id),
            "application_context": {
                "brand_name": "Sounder Priority",
                "user_action": "SUBSCRIBE_NOW",
                "return_url": return_url,
                "cancel_url": cancel_url,
            },
        }
        if subscriber_email:
            payload["subscriber"] = {"email_address": subscriber_email}

        resp = requests.post(
            f"{self.base_url}/v1/billing/subscriptions",
            headers=self._headers(),
            json=payload,
            timeout=20,
        )
        if resp.status_code >= 400:
            raise PayPalError(f"Create subscription failed ({resp.status_code}): {resp.text[:240]}")
        return resp.json()

    def get_subscription(self, paypal_subscription_id: str) -> dict[str, Any]:
        resp = requests.get(
            f"{self.base_url}/v1/billing/subscriptions/{paypal_subscription_id}",
            headers=self._headers(),
            timeout=15,
        )
        if resp.status_code >= 400:
            raise PayPalError(f"Get subscription failed ({resp.status_code}): {resp.text[:240]}")
        return resp.json()

    def cancel_subscription(self, paypal_subscription_id: str, reason: str = "Founder requested cancellation") -> None:
        resp = requests.post(
            f"{self.base_url}/v1/billing/subscriptions/{paypal_subscription_id}/cancel",
            headers=self._headers(),
            json={"reason": reason},
            timeout=15,
        )
        if resp.status_code not in (200, 204):
            raise PayPalError(f"Cancel subscription failed ({resp.status_code}): {resp.text[:240]}")

    def verify_webhook_signature(self, headers: Any, raw_body: dict[str, Any]) -> bool:
        if not self.webhook_id:
            return False
        payload = {
            "auth_algo": headers.get("PAYPAL-AUTH-ALGO", ""),
            "cert_url": headers.get("PAYPAL-CERT-URL", ""),
            "transmission_id": headers.get("PAYPAL-TRANSMISSION-ID", ""),
            "transmission_sig": headers.get("PAYPAL-TRANSMISSION-SIG", ""),
            "transmission_time": headers.get("PAYPAL-TRANSMISSION-TIME", ""),
            "webhook_id": self.webhook_id,
            "webhook_event": raw_body,
        }
        resp = requests.post(
            f"{self.base_url}/v1/notifications/verify-webhook-signature",
            headers=self._headers(),
            json=payload,
            timeout=15,
        )
        if resp.status_code >= 400:
            return False
        return resp.json().get("verification_status") == "SUCCESS"


# --- Subscription lifecycle database helpers ---


def _log_billing_event(
    *,
    subscription: PayPalSubscription | None,
    paypal_event_id: str,
    event_type: str,
    summary: str,
) -> tuple[PayPalBillingEvent, bool]:
    """Insert an idempotent billing event. Returns (event, created_bool)."""
    existing = (
        db.session.query(PayPalBillingEvent)
        .filter(PayPalBillingEvent.paypal_event_id == paypal_event_id)
        .first()
    )
    if existing is not None:
        return existing, False

    evt = PayPalBillingEvent(
        subscription_id=subscription.id if subscription else None,
        paypal_event_id=paypal_event_id[:80],
        event_type=event_type[:64],
        summary=summary[:200],
    )
    db.session.add(evt)
    return evt, True


def activate_subscription_priority(
    subscription: PayPalSubscription,
    *,
    period_end: datetime | None = None,
    event_id: str | None = None,
    event_type: str = "BILLING.SUBSCRIPTION.ACTIVATED",
    summary: str = "Priority subscription activated ($19/month).",
) -> None:
    """Mark subscription active and grant Priority placement to its startup."""
    now = utcnow()
    next_end = period_end or (now + timedelta(days=30))
    subscription.status = "active"
    subscription.current_period_end = next_end
    subscription.cancelled_at = None
    subscription.updated_at = now
    if event_id:
        subscription.last_event_id = event_id[:64]

    startup = db.session.get(Startup, subscription.startup_id)
    if startup is not None:
        startup.priority_tier = "priority"
        startup.priority_weight = 4
        startup.priority_expires_at = next_end
        startup.updated_at = now

    _log_billing_event(
        subscription=subscription,
        paypal_event_id=event_id or f"ACT-{secrets.token_hex(8)}",
        event_type=event_type,
        summary=summary,
    )
    db.session.commit()
    invalidate_widget_cache()


def renew_subscription_priority(
    subscription: PayPalSubscription,
    *,
    period_end: datetime | None = None,
    event_id: str | None = None,
    summary: str = "Monthly $19.00 renewal payment completed.",
) -> None:
    """Extend Priority placement by a billing cycle on renewal payment."""
    now = utcnow()
    base = subscription.current_period_end if (
        subscription.current_period_end and subscription.current_period_end > now
    ) else now
    next_end = period_end or (base + timedelta(days=30))
    subscription.status = "active"
    subscription.current_period_end = next_end
    subscription.updated_at = now
    if event_id:
        subscription.last_event_id = event_id[:64]

    startup = db.session.get(Startup, subscription.startup_id)
    if startup is not None:
        startup.priority_tier = "priority"
        startup.priority_weight = 4
        startup.priority_expires_at = next_end
        startup.updated_at = now

    _log_billing_event(
        subscription=subscription,
        paypal_event_id=event_id or f"REN-{secrets.token_hex(8)}",
        event_type="PAYMENT.SALE.COMPLETED",
        summary=summary,
    )
    db.session.commit()
    invalidate_widget_cache()


def cancel_subscription_record(
    subscription: PayPalSubscription,
    *,
    event_id: str | None = None,
    immediate: bool = False,
    summary: str = "Subscription cancelled. Priority remains active until current period end.",
) -> None:
    """Mark subscription cancelled; preserve paid period unless expired or immediate."""
    now = utcnow()
    subscription.status = "cancelled"
    subscription.cancelled_at = now
    subscription.updated_at = now
    if event_id:
        subscription.last_event_id = event_id[:64]

    startup = db.session.get(Startup, subscription.startup_id)
    if startup is not None:
        if immediate or not subscription.current_period_end or subscription.current_period_end <= now:
            startup.priority_tier = "free"
            startup.priority_weight = 1
            startup.priority_expires_at = now
        else:
            startup.priority_expires_at = subscription.current_period_end
        startup.updated_at = now

    _log_billing_event(
        subscription=subscription,
        paypal_event_id=event_id or f"CAN-{secrets.token_hex(8)}",
        event_type="BILLING.SUBSCRIPTION.CANCELLED",
        summary=summary,
    )
    db.session.commit()
    invalidate_widget_cache()


def downgrade_subscription_record(
    subscription: PayPalSubscription,
    *,
    new_status: str,
    event_id: str | None = None,
    event_type: str = "BILLING.SUBSCRIPTION.EXPIRED",
    summary: str = "Subscription ended; startup returned to Free tier.",
) -> None:
    """Downgrade startup immediately when subscription is suspended or expired."""
    now = utcnow()
    subscription.status = new_status
    subscription.updated_at = now
    if event_id:
        subscription.last_event_id = event_id[:64]

    startup = db.session.get(Startup, subscription.startup_id)
    if startup is not None:
        startup.priority_tier = "free"
        startup.priority_weight = 1
        startup.priority_expires_at = now
        startup.updated_at = now

    _log_billing_event(
        subscription=subscription,
        paypal_event_id=event_id or f"DWN-{secrets.token_hex(8)}",
        event_type=event_type,
        summary=summary,
    )
    db.session.commit()
    invalidate_widget_cache()


def process_webhook_event(payload: dict[str, Any]) -> tuple[str, int]:
    """Idempotently process PayPal Subscriptions webhook events."""
    event_id = str(payload.get("id") or "").strip()
    event_type = str(payload.get("event_type") or "").strip()
    resource = payload.get("resource") or {}

    if not event_id or not event_type:
        return "Missing event id or event_type.", 400

    # Idempotency check
    already = (
        db.session.query(PayPalBillingEvent)
        .filter(PayPalBillingEvent.paypal_event_id == event_id)
        .first()
    )
    if already is not None:
        return "Duplicate event ignored.", 200

    # Extract PayPal subscription ID (varies slightly for PAYMENT.SALE.COMPLETED)
    paypal_sub_id = (
        resource.get("billing_agreement_id")
        if event_type == "PAYMENT.SALE.COMPLETED"
        else resource.get("id")
    ) or resource.get("subscription_id")

    subscription = None
    if paypal_sub_id:
        subscription = (
            db.session.query(PayPalSubscription)
            .filter(PayPalSubscription.paypal_subscription_id == str(paypal_sub_id))
            .first()
        )

    if subscription is None:
        # Try matching via custom_id (startup_id) if provided
        custom_id = resource.get("custom_id") or resource.get("custom")
        if custom_id and str(custom_id).isdigit():
            subscription = (
                db.session.query(PayPalSubscription)
                .filter(PayPalSubscription.startup_id == int(custom_id))
                .order_by(PayPalSubscription.created_at.desc())
                .first()
            )

    if subscription is None:
        _log_billing_event(
            subscription=None,
            paypal_event_id=event_id,
            event_type=event_type,
            summary=f"Unmatched PayPal event for id={paypal_sub_id or 'unknown'}",
        )
        db.session.commit()
        return "Event logged (no matching local subscription).", 200

    next_billing_raw = (resource.get("billing_info") or {}).get("next_billing_time")
    period_end = parse_paypal_iso_time(next_billing_raw)

    if event_type == "BILLING.SUBSCRIPTION.ACTIVATED":
        activate_subscription_priority(
            subscription,
            period_end=period_end,
            event_id=event_id,
            event_type=event_type,
            summary="PayPal confirmed subscription activation.",
        )
        return "Activated.", 200

    if event_type == "PAYMENT.SALE.COMPLETED":
        renew_subscription_priority(
            subscription,
            period_end=period_end,
            event_id=event_id,
            summary="PayPal confirmed $19.00 subscription renewal payment.",
        )
        return "Renewed.", 200

    if event_type == "BILLING.SUBSCRIPTION.CANCELLED":
        cancel_subscription_record(
            subscription,
            event_id=event_id,
            immediate=False,
            summary="PayPal reported subscription cancellation; priority kept through paid period.",
        )
        return "Cancelled.", 200

    if event_type == "BILLING.SUBSCRIPTION.SUSPENDED":
        downgrade_subscription_record(
            subscription,
            new_status="suspended",
            event_id=event_id,
            event_type=event_type,
            summary="PayPal suspended subscription; startup returned to Free tier.",
        )
        return "Suspended.", 200

    if event_type == "BILLING.SUBSCRIPTION.EXPIRED":
        downgrade_subscription_record(
            subscription,
            new_status="expired",
            event_id=event_id,
            event_type=event_type,
            summary="PayPal subscription expired; startup returned to Free tier.",
        )
        return "Expired.", 200

    # Record unhandled event type for auditability without erroring
    _log_billing_event(
        subscription=subscription,
        paypal_event_id=event_id,
        event_type=event_type,
        summary=f"Received PayPal event {event_type}.",
    )
    db.session.commit()
    return "Acknowledged.", 200
