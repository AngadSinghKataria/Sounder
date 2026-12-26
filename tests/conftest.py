"""Shared pytest fixtures for Sounder."""

from __future__ import annotations

import re

import pytest

from sounder import create_app
from sounder.cache import app_cache
from sounder.config import TestConfig
from sounder.models import Startup, User, WidgetKey, db
from sounder.security import generate_public_key, generate_unique_slug

_CSRF_RE = re.compile(r'name="csrf_token"\s+value="([^"]+)"')


@pytest.fixture
def app():
    app_cache.clear()
    application = create_app(TestConfig)
    with application.app_context():
        db.drop_all()
        db.create_all()
    yield application
    with application.app_context():
        db.session.remove()
        db.drop_all()
    app_cache.clear()


@pytest.fixture
def client(app):
    return app.test_client()


def extract_csrf(html: str) -> str:
    match = _CSRF_RE.search(html)
    assert match is not None, "CSRF token not found in HTML response"
    return match.group(1)


def create_user_with_startup(
    *,
    email: str,
    password: str = "secretpass123",
    display_name: str = "Test Founder",
    startup_name: str = "TestApp",
    website_url: str = "https://testapp.example.com",
    tagline: str = "Fast indie tool for testing startup workflows.",
    category: str = "Developer Tools",
    priority: bool = False,
    status: str = "active",
    public_key: str | None = None,
) -> tuple[User, Startup, WidgetKey]:
    norm_email = email.strip().lower()
    user = db.session.query(User).filter_by(email=norm_email).first()
    if user is None:
        user = User(email=norm_email, display_name=display_name, is_active=True)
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
        status=status,
        priority_tier="priority" if priority else "free",
        priority_weight=4 if priority else 1,
    )
    db.session.add(startup)
    db.session.flush()

    wk = WidgetKey(
        startup_id=startup.id,
        public_key=public_key or generate_public_key(),
        style="top-bar",
        theme="auto",
    )
    db.session.add(wk)
    db.session.commit()
    return user, startup, wk


def login_client(client, email: str, password: str = "secretpass123"):
    page = client.get("/login")
    token = extract_csrf(page.get_data(as_text=True))
    return client.post(
        "/login",
        data={"csrf_token": token, "email": email, "password": password},
        follow_redirects=False,
    )
