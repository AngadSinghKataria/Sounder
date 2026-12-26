"""Tests for /widget.js caching/CORS, feed self-exclusion, same-owner loop avoidance, and Priority ranking."""

from __future__ import annotations

import random
from datetime import timedelta

from sounder.models import Startup, WidgetKey, db, utcnow
from sounder.ranking import select_widget_startups
from tests.conftest import create_user_with_startup


def test_widget_js_headers_etag_and_304(client):
    resp = client.get("/widget.js?key=snd_any_key")
    assert resp.status_code == 200
    assert "application/javascript" in resp.content_type
    assert resp.headers.get("Access-Control-Allow-Origin") == "*"
    assert "max-age=3600" in resp.headers.get("Cache-Control", "")
    etag = resp.headers.get("ETag")
    assert etag
    body = resp.get_data(as_text=True)
    assert "attachShadow" in body
    assert "sendBeacon" in body

    resp_304 = client.get("/widget.js?key=snd_any_key", headers={"If-None-Match": etag})
    assert resp_304.status_code == 304


def test_widget_feed_self_exclusion_same_owner_avoidance_and_heartbeat(app, client):
    with app.app_context():
        _, s_host, wk_host = create_user_with_startup(
            email="multi@example.com",
            startup_name="HostApp",
            public_key="snd_host_1",
        )
        # Second startup owned by the SAME founder
        _, s_sibling, _ = create_user_with_startup(
            email="multi@example.com",
            startup_name="SiblingApp",
            public_key="snd_sibling_1",
            priority=True,
        )
        # Third-party startups
        _, s_peer_prio, _ = create_user_with_startup(
            email="peer1@example.com",
            startup_name="PeerPriority",
            priority=True,
        )
        _, s_peer_free, _ = create_user_with_startup(
            email="peer2@example.com",
            startup_name="PeerFree",
            priority=False,
        )
        host_id = s_host.id
        sibling_id = s_sibling.id
        peer_prio_id = s_peer_prio.id

    resp = client.get("/api/widget/feed?key=snd_host_1&host=hostapp.example.com&path=/pricing")
    assert resp.status_code == 200
    assert resp.headers.get("Access-Control-Allow-Origin") == "*"
    data = resp.get_json()
    assert data["style"] == "top-bar"
    assert data["theme"] == "auto"

    returned_ids = [item["id"] for item in data["items"]]
    assert host_id not in returned_ids
    # Same-owner sibling avoided because third-party startups exist
    assert sibling_id not in returned_ids
    # Priority third-party startup is pinned to Slot 1
    assert returned_ids[0] == peer_prio_id
    assert data["items"][0]["is_priority"] is True

    # Verify host install heartbeat was recorded
    with app.app_context():
        wk = db.session.query(WidgetKey).filter_by(public_key="snd_host_1").first()
        assert wk.last_seen_at is not None
        assert wk.last_seen_domain == "hostapp.example.com"


def test_widget_feed_enforces_allowed_domains(app, client):
    with app.app_context():
        _, _, wk = create_user_with_startup(email="dom@example.com", startup_name="StrictHost", public_key="snd_strict")
        create_user_with_startup(email="other@example.com", startup_name="PeerSite")
        wk.allowed_domains = "allowed.example.com"
        db.session.commit()

    blocked = client.get("/api/widget/feed?key=snd_strict&host=evil.com")
    assert blocked.status_code == 403

    ok_exact = client.get("/api/widget/feed?key=snd_strict&host=allowed.example.com")
    assert ok_exact.status_code == 200

    ok_sub = client.get("/api/widget/feed?key=snd_strict&host=docs.allowed.example.com")
    assert ok_sub.status_code == 200


def test_ranking_priority_slot1_and_weighted_boost_and_expiry():
    now = utcnow()
    catalog = [
        {
            "id": 1,
            "owner_id": 10,
            "name": "Host",
            "status": "active",
            "priority_tier": "priority",
            "priority_weight": 4,
            "priority_expires_at": now + timedelta(days=10),
            "last_seen_at": now,
        },
        {
            "id": 2,
            "owner_id": 20,
            "name": "ActivePriorityA",
            "status": "active",
            "priority_tier": "priority",
            "priority_weight": 4,
            "priority_expires_at": now + timedelta(days=10),
            "last_seen_at": None,
        },
        {
            "id": 3,
            "owner_id": 30,
            "name": "ActivePriorityB",
            "status": "active",
            "priority_tier": "priority",
            "priority_weight": 4,
            "priority_expires_at": now + timedelta(days=5),
            "last_seen_at": None,
        },
        {
            "id": 4,
            "owner_id": 40,
            "name": "ExpiredPriority",
            "status": "active",
            "priority_tier": "priority",
            "priority_weight": 4,
            "priority_expires_at": now - timedelta(days=1),
            "last_seen_at": None,
        },
        {
            "id": 5,
            "owner_id": 50,
            "name": "FreeActiveHost",
            "status": "active",
            "priority_tier": "free",
            "priority_weight": 1,
            "priority_expires_at": None,
            "last_seen_at": now - timedelta(days=1),
        },
        {
            "id": 6,
            "owner_id": 60,
            "name": "PausedStartup",
            "status": "paused",
            "priority_tier": "priority",
            "priority_weight": 4,
            "priority_expires_at": now + timedelta(days=20),
            "last_seen_at": now,
        },
    ]

    rng = random.Random(42)
    slot1_counts = {2: 0, 3: 0}
    for _ in range(100):
        picked = select_widget_startups(catalog, source_startup_id=1, source_owner_id=10, limit=4, rng=rng, now=now)
        ids = [p["id"] for p in picked]
        assert 1 not in ids  # self-excluded
        assert 6 not in ids  # paused excluded
        assert picked[0]["id"] in (2, 3)  # Slot 1 always an active Priority startup
        assert picked[0]["is_priority"] is True
        slot1_counts[picked[0]["id"]] += 1
        # Expired priority should be marked is_priority == False
        expired_entry = next(p for p in picked if p["id"] == 4)
        assert expired_entry["is_priority"] is False

    # Balanced across both active Priority subscribers
    assert slot1_counts[2] > 25 and slot1_counts[3] > 25
