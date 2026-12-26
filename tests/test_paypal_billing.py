"""Tests for PayPal Subscriptions API v1 ($19/month), Sandbox Demo Mode, IDOR, and all 5 lifecycle webhooks."""

from __future__ import annotations

from unittest.mock import MagicMock, patch

from sounder.models import PayPalBillingEvent, PayPalSubscription, Startup, db
from tests.conftest import create_user_with_startup, extract_csrf, login_client


def test_sandbox_demo_per_startup_upgrade_renewal_cancel_and_idor(app, client):
    with app.app_context():
        _, s1, _ = create_user_with_startup(email="bill@example.com", startup_name="FreeSite")
        _, s2, _ = create_user_with_startup(email="bill@example.com", startup_name="ProSite")
        _, foreign, _ = create_user_with_startup(email="other@example.com", startup_name="OtherSite")
        s1_id, s2_id, foreign_id = s1.id, s2.id, foreign.id

    login_client(client, "bill@example.com")
    billing_page = client.get(f"/dashboard/billing?startup_id={s2_id}")
    assert billing_page.status_code == 200
    assert "Local Sandbox / Demo Mode Active" in billing_page.get_data(as_text=True)
    csrf = extract_csrf(billing_page.get_data(as_text=True))

    # Upgrade ONLY s2 (ProSite); s1 (FreeSite) must remain free
    sub_resp = client.post(
        "/api/billing/paypal/subscribe",
        data={"csrf_token": csrf, "startup_id": s2_id},
        follow_redirects=False,
    )
    assert sub_resp.status_code == 302

    with app.app_context():
        assert db.session.get(Startup, s1_id).priority_tier == "free"
        s2_fresh = db.session.get(Startup, s2_id)
        assert s2_fresh.priority_tier == "priority"
        assert s2_fresh.priority_weight == 4
        assert s2_fresh.is_priority_active is True
        first_expiry = s2_fresh.priority_expires_at
        sub = db.session.query(PayPalSubscription).filter_by(startup_id=s2_id).first()
        assert sub is not None and sub.status == "active"
        sub_pp_id = sub.paypal_subscription_id

    # Simulate monthly renewal (+30 days)
    ren_resp = client.post(
        "/api/billing/paypal/renew-demo",
        data={"csrf_token": csrf, "startup_id": s2_id},
        follow_redirects=False,
    )
    assert ren_resp.status_code == 302
    with app.app_context():
        assert db.session.get(Startup, s2_id).priority_expires_at > first_expiry

    # IDOR check: cannot subscribe or cancel another user's startup
    idor_sub = client.post(
        "/api/billing/paypal/subscribe",
        data={"csrf_token": csrf, "startup_id": foreign_id},
    )
    assert idor_sub.status_code == 403

    # Cancel subscription (keeps priority through paid period by default)
    can_resp = client.post(
        "/api/billing/paypal/cancel",
        data={"csrf_token": csrf, "startup_id": s2_id, "subscription_id": sub_pp_id},
        follow_redirects=False,
    )
    assert can_resp.status_code == 302
    with app.app_context():
        sub = db.session.query(PayPalSubscription).filter_by(paypal_subscription_id=sub_pp_id).first()
        assert sub.status == "cancelled"
        assert sub.cancelled_at is not None
        # Still active until paid period end
        assert db.session.get(Startup, s2_id).is_priority_active is True


def test_paypal_webhook_all_5_lifecycle_events_and_idempotency(app, client):
    with app.app_context():
        user, startup, _ = create_user_with_startup(email="wh@example.com", startup_name="WebhookApp")
        sub = PayPalSubscription(
            user_id=user.id,
            startup_id=startup.id,
            paypal_subscription_id="I-WH-TEST-999",
            paypal_plan_id="P-PLAN-19",
            status="approval_pending",
            is_sandbox=True,
        )
        db.session.add(sub)
        db.session.commit()
        startup_id = startup.id

    # 1. BILLING.SUBSCRIPTION.ACTIVATED
    ev1 = {
        "id": "WH-EVT-001",
        "event_type": "BILLING.SUBSCRIPTION.ACTIVATED",
        "resource": {
            "id": "I-WH-TEST-999",
            "billing_info": {"next_billing_time": "2027-01-27T00:00:00Z"},
        },
    }
    assert client.post("/api/billing/paypal/webhook", json=ev1).status_code == 200
    with app.app_context():
        s = db.session.get(Startup, startup_id)
        assert s.priority_tier == "priority"
        assert s.priority_weight == 4

    # Duplicate event is ignored idempotently
    dup = client.post("/api/billing/paypal/webhook", json=ev1)
    assert dup.status_code == 200
    assert "Duplicate" in dup.get_json()["message"]
    with app.app_context():
        assert db.session.query(PayPalBillingEvent).filter_by(paypal_event_id="WH-EVT-001").count() == 1

    # 2. PAYMENT.SALE.COMPLETED
    ev2 = {
        "id": "WH-EVT-002",
        "event_type": "PAYMENT.SALE.COMPLETED",
        "resource": {
            "billing_agreement_id": "I-WH-TEST-999",
        },
    }
    assert client.post("/api/billing/paypal/webhook", json=ev2).status_code == 200

    # 3. BILLING.SUBSCRIPTION.CANCELLED
    ev3 = {
        "id": "WH-EVT-003",
        "event_type": "BILLING.SUBSCRIPTION.CANCELLED",
        "resource": {"id": "I-WH-TEST-999"},
    }
    assert client.post("/api/billing/paypal/webhook", json=ev3).status_code == 200
    with app.app_context():
        assert db.session.query(PayPalSubscription).filter_by(paypal_subscription_id="I-WH-TEST-999").first().status == "cancelled"

    # 4. BILLING.SUBSCRIPTION.SUSPENDED -> immediate downgrade to free
    ev4 = {
        "id": "WH-EVT-004",
        "event_type": "BILLING.SUBSCRIPTION.SUSPENDED",
        "resource": {"id": "I-WH-TEST-999"},
    }
    assert client.post("/api/billing/paypal/webhook", json=ev4).status_code == 200
    with app.app_context():
        s = db.session.get(Startup, startup_id)
        assert s.priority_tier == "free"
        assert s.priority_weight == 1
        assert db.session.query(PayPalSubscription).filter_by(paypal_subscription_id="I-WH-TEST-999").first().status == "suspended"

    # 5. BILLING.SUBSCRIPTION.EXPIRED
    ev5 = {
        "id": "WH-EVT-005",
        "event_type": "BILLING.SUBSCRIPTION.EXPIRED",
        "resource": {"id": "I-WH-TEST-999"},
    }
    assert client.post("/api/billing/paypal/webhook", json=ev5).status_code == 200
    with app.app_context():
        assert db.session.query(PayPalSubscription).filter_by(paypal_subscription_id="I-WH-TEST-999").first().status == "expired"
        assert db.session.query(PayPalBillingEvent).count() == 5


def test_live_paypal_rest_api_v1_create_confirm_cancel(app, client):
    app.config["PAYPAL_CLIENT_ID"] = "test-client-id"
    app.config["PAYPAL_CLIENT_SECRET"] = "test-secret"
    app.config["PAYPAL_PLAN_ID"] = "P-LIVE-19"
    app.config["PAYPAL_MODE"] = "sandbox"

    with app.app_context():
        _, startup, _ = create_user_with_startup(email="livepp@example.com", startup_name="LivePayApp")
        startup_id = startup.id

    login_client(client, "livepp@example.com")
    csrf = extract_csrf(client.get("/dashboard/billing").get_data(as_text=True))

    oauth_resp = MagicMock(status_code=200)
    oauth_resp.json.return_value = {"access_token": "tok_abc", "expires_in": 3600}

    create_resp = MagicMock(status_code=201)
    create_resp.json.return_value = {
        "id": "I-REALPP12345",
        "links": [{"rel": "approve", "href": "https://www.sandbox.paypal.com/webapps/billing/subscriptions?ba_token=123"}],
    }

    get_resp = MagicMock(status_code=200)
    get_resp.json.return_value = {
        "id": "I-REALPP12345",
        "status": "ACTIVE",
        "plan_id": "P-LIVE-19",
        "custom_id": str(startup_id),
        "billing_info": {"next_billing_time": "2027-02-01T00:00:00Z"},
    }

    cancel_resp = MagicMock(status_code=204)

    with patch("sounder.paypal.requests.post", side_effect=[oauth_resp, create_resp, cancel_resp]), patch(
        "sounder.paypal.requests.get", return_value=get_resp
    ):
        r_sub = client.post(
            "/api/billing/paypal/subscribe",
            json={"startup_id": startup_id},
            headers={"X-CSRFToken": csrf},
        )
        assert r_sub.status_code == 200
        body = r_sub.get_json()
        assert body["subscription_id"] == "I-REALPP12345"
        assert "sandbox.paypal.com" in body["approve_url"]

        r_cfm = client.post(
            "/api/billing/paypal/confirm",
            json={"subscription_id": "I-REALPP12345"},
            headers={"X-CSRFToken": csrf},
        )
        assert r_cfm.status_code == 200
        with app.app_context():
            assert db.session.get(Startup, startup_id).priority_tier == "priority"

        r_can = client.post(
            "/api/billing/paypal/cancel",
            json={"subscription_id": "I-REALPP12345"},
            headers={"X-CSRFToken": csrf},
        )
        assert r_can.status_code == 200
        with app.app_context():
            sub = db.session.query(PayPalSubscription).filter_by(paypal_subscription_id="I-REALPP12345").first()
            assert sub.status == "cancelled"
