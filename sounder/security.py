"""Security helpers: URL validation, hex color validation, HMAC click tokens, auth guards, and rate limiter."""

from __future__ import annotations

import base64
import hashlib
import hmac
import json
import re
import secrets
import time
from functools import wraps
from urllib.parse import parse_qsl, urlencode, urlsplit, urlunsplit

from flask import current_app, flash, g, redirect, request, session, url_for
from flask_limiter import Limiter
from flask_limiter.util import get_remote_address
from flask_wtf.csrf import CSRFProtect

from sounder.models import User, db

csrf = CSRFProtect()
limiter = Limiter(
    key_func=get_remote_address,
    storage_uri="memory://",
    default_limits=[],
)

_SLUG_RE = re.compile(r"[^a-z0-9]+")
_HOST_RE = re.compile(r"^[a-z0-9.-]+$")
_HEX_COLOR_RE = re.compile(r"^#[0-9A-Fa-f]{6}$")


def validate_http_url(raw_url: str | None, *, required: bool = True) -> tuple[str | None, str | None]:
    """Validate that a URL uses http:// or https:// with a real hostname."""
    if not raw_url or not raw_url.strip():
        if required:
            return None, "Website URL is required."
        return None, None

    cleaned = raw_url.strip()
    if any(ch in cleaned for ch in ("\r", "\n", "\t", " ")):
        return None, "URL must not contain whitespace or control characters."

    if "://" not in cleaned:
        # Reject explicit non-http schemes like javascript:, data:, file:, mailto:
        if re.match(r"^[a-zA-Z][a-zA-Z0-9+.-]*:", cleaned):
            return None, "Only http:// and https:// URLs are allowed."
        cleaned = "https://" + cleaned

    parsed = urlsplit(cleaned)
    if parsed.scheme.lower() not in {"http", "https"}:
        return None, "Only http:// and https:// URLs are allowed."

    hostname = (parsed.hostname or "").lower()
    if not hostname or not _HOST_RE.match(hostname):
        return None, "Please enter a valid domain name."
    if hostname != "localhost" and "." not in hostname:
        return None, "Please include a full domain (e.g., https://example.com)."

    if len(cleaned) > 300:
        return None, "URL must be 300 characters or fewer."

    normalized = urlunsplit(
        (
            parsed.scheme.lower(),
            parsed.netloc,
            parsed.path or "",
            parsed.query,
            parsed.fragment,
        )
    )
    return normalized, None


def validate_hex_color(raw: str | None) -> tuple[str | None, str | None]:
    """Validate an optional #RRGGBB hex accent color."""
    if not raw or not raw.strip():
        return None, None
    cleaned = raw.strip()
    if not _HEX_COLOR_RE.match(cleaned):
        return None, "Accent color must be a valid 6-digit hex color like #D97706."
    return cleaned.upper(), None


def normalize_domain(raw: str | None) -> str:
    """Extract lowercase hostname without scheme, port, or path."""
    if not raw:
        return ""
    value = raw.strip().lower()
    if "://" in value:
        value = urlsplit(value).hostname or ""
    else:
        value = value.split("/")[0].split(":")[0]
    return value[:120]


def domain_matches(host_domain: str, pattern_domain: str) -> bool:
    """Return True if host_domain equals pattern_domain or is a subdomain of it."""
    host = normalize_domain(host_domain)
    entry = normalize_domain(pattern_domain)
    if not host or not entry:
        return False
    return host == entry or host.endswith("." + entry)


def is_domain_allowed(allowed_domains_csv: str | None, host_domain: str) -> bool:
    """Check whether host_domain matches optional comma-separated allowlist."""
    if not allowed_domains_csv or not allowed_domains_csv.strip():
        return True
    allowed = [normalize_domain(part) for part in allowed_domains_csv.split(",") if part.strip()]
    allowed = [d for d in allowed if d]
    if not allowed:
        return True
    return any(domain_matches(host_domain, entry) for entry in allowed)


def parse_csv_tokens(raw: str | None, *, max_items: int = 25, max_len: int = 120) -> list[str]:
    """Parse comma-separated clean tokens preserving order and uniqueness."""
    if not raw:
        return []
    out: list[str] = []
    seen: set[str] = set()
    for part in raw.split(","):
        cleaned = part.strip()[:max_len]
        key = cleaned.lower()
        if cleaned and key not in seen:
            seen.add(key)
            out.append(cleaned)
        if len(out) >= max_items:
            break
    return out


def slugify(name: str) -> str:
    base = _SLUG_RE.sub("-", name.strip().lower()).strip("-")
    return (base[:72] or "startup")


def generate_unique_slug(name: str, exists_fn) -> str:
    base = slugify(name)
    candidate = base
    counter = 2
    while exists_fn(candidate):
        candidate = f"{base[:64]}-{counter}"
        counter += 1
    return candidate


def generate_public_key() -> str:
    return "snd_" + secrets.token_urlsafe(18).replace("-", "").replace("_", "")[:24]


def _b64url_encode(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).rstrip(b"=").decode("ascii")


def _b64url_decode(encoded: str) -> bytes:
    padding = "=" * (-len(encoded) % 4)
    return base64.urlsafe_b64decode(encoded + padding)


def sign_click_token(secret_key: str, payload: dict) -> str:
    """Create a compact HMAC-SHA256 signed click redirect token."""
    body = dict(payload)
    body.setdefault("ts", int(time.time()))
    raw_bytes = json.dumps(body, separators=(",", ":"), sort_keys=True).encode("utf-8")
    encoded = _b64url_encode(raw_bytes)
    sig = hmac.new(secret_key.encode("utf-8"), encoded.encode("ascii"), hashlib.sha256).digest()
    return f"{encoded}.{_b64url_encode(sig[:16])}"


def verify_click_token(secret_key: str, token: str, *, max_age_seconds: int = 86400 * 7) -> dict | None:
    """Verify HMAC signature and expiry of a click redirect token."""
    if not token or "." not in token or len(token) > 1024:
        return None
    parts = token.split(".", 1)
    if len(parts) != 2:
        return None
    encoded, provided_sig = parts
    expected_sig_bytes = hmac.new(
        secret_key.encode("utf-8"), encoded.encode("ascii"), hashlib.sha256
    ).digest()[:16]
    expected_sig = _b64url_encode(expected_sig_bytes)
    if not hmac.compare_digest(provided_sig, expected_sig):
        return None
    try:
        payload = json.loads(_b64url_decode(encoded).decode("utf-8"))
    except Exception:
        return None
    if not isinstance(payload, dict):
        return None
    ts = payload.get("ts")
    if not isinstance(ts, (int, float)):
        return None
    now = time.time()
    if now - ts > max_age_seconds or ts > now + 300:
        return None
    return payload


def append_utm_params(
    url: str,
    *,
    source: str = "sounder",
    medium: str = "banner",
    campaign: str | None = None,
) -> str:
    """Safely append UTM query parameters to a validated http(s) URL while preserving existing params."""
    parsed = urlsplit(url)
    params = dict(parse_qsl(parsed.query, keep_blank_values=True))
    params.setdefault("utm_source", source)
    params.setdefault("utm_medium", medium)
    if campaign:
        params.setdefault("utm_campaign", campaign)
    return urlunsplit(
        (
            parsed.scheme,
            parsed.netloc,
            parsed.path,
            urlencode(params),
            parsed.fragment,
        )
    )


def get_current_user() -> User | None:
    """Load the logged-in user once per request."""
    if hasattr(g, "_current_user"):
        return g._current_user
    user_id = session.get("user_id")
    if not user_id:
        g._current_user = None
        return None
    user = db.session.get(User, user_id)
    if user is None or not user.is_active:
        session.pop("user_id", None)
        g._current_user = None
        return None
    g._current_user = user
    return user


def login_required(view_func):
    @wraps(view_func)
    def wrapped(*args, **kwargs):
        user = get_current_user()
        if user is None:
            if request.path.startswith("/api/"):
                return {"error": "Authentication required."}, 401
            flash("Please log in to access your Sounder dashboard.", "warning")
            return redirect(url_for("auth.login", next=request.full_path.rstrip("?")))
        return view_func(*args, **kwargs)

    return wrapped


def external_base_url() -> str:
    configured = current_app.config.get("APP_BASE_URL")
    if configured:
        return configured.rstrip("/")
    return request.host_url.rstrip("/")
