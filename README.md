# Sounder

**Sounder** (*a sounder* = a group of wild boars foraging together) is a lean, self-contained startup cross-promotion network built with **Python Flask, Jinja2 HTML, vanilla JavaScript, and custom CSS** — zero React/Node build toolchain and zero paid third-party infrastructure.

Founders register for free (going live immediately in the public directory), add one or multiple websites/businesses under a single account, paste one lightweight Shadow DOM `<script>` snippet onto each site, monitor cookie-free impression & click analytics, and optionally upgrade any startup to **Alpha Boar Priority ($19/month via PayPal Subscriptions)**.

---

## Key Features

- **Pure Python Flask + Vanilla Web**: Jinja2 templates, custom CSS design tokens, zero-dependency pure SVG trend charts, and an ~8 KB Shadow DOM embeddable widget (`/widget.js`) with `ETag`, `Cache-Control`, and CORS headers.
- **Multi-Website / Multi-Business Accounts**: One founder account can register and manage multiple websites/businesses for free (`/dashboard/startups/new`), each with its own public listing, unique embed key, layout/theme config, per-website analytics, combined account-wide analytics, and independent Priority subscription.
- **Smart Widget & Priority Ranking**:
  - Slim 38px top bar (`top-bar`) by default, plus dashboard-configurable `bottom-bar` and floating `card` layouts and `auto`/`light`/`dark` host theme blending.
  - Automatic self-exclusion (and same-owner sibling loop avoidance when third-party startups exist).
  - Priority subscribers receive Slot 1 placement (balanced fairly across active subscribers) + a `4x` weighted rotation boost in Slots 2–5. Active free hosts earn a `1.5x` reciprocity bump.
- **Cookie-Free Analytics & Storage Rollups**:
  - `navigator.sendBeacon` impression tracking with 30-minute session deduplication and bot filtering.
  - HMAC-SHA256 signed `/r/<token>` click redirects validating `http://`/`https://` destinations strictly from the database (zero open-redirect risk), capturing device/browser/OS/referrer metadata.
  - Built-in `flask rollup-analytics --keep-days 90` CLI to aggregate aged raw rows into compact `daily_stats`.
- **PayPal Subscriptions API v1 ($19/month)**:
  - Server-side subscription creation (`POST /v1/billing/subscriptions`), return confirmation, cancellation, and signature-verified idempotent webhooks (`BILLING.SUBSCRIPTION.ACTIVATED`, `PAYMENT.SALE.COMPLETED`, `BILLING.SUBSCRIPTION.CANCELLED`, `BILLING.SUBSCRIPTION.SUSPENDED`, `BILLING.SUBSCRIPTION.EXPIRED`).
  - Automatic **Local Sandbox / Demo Mode** when `PAYPAL_*` credentials are unset so the full upgrade/renewal/cancel lifecycle works out of the box locally without hardcoded secrets.
- **SEO & AEO Ready**:
  - Per-page `<title>`, `<meta name="description">`, `<link rel="canonical">`, Open Graph, Twitter Card (with local `sounder/static/img/og-card.png`), and `noindex, nofollow` on auth/dashboard routes.
  - Dynamic `/robots.txt`, `/sitemap.xml` (including active startup pages with `<lastmod>`), `/llms.txt`, and JSON-LD structured data (`WebSite` + `SearchAction`, `Organization`, `SoftwareApplication`, `FAQPage`, `AboutPage`, `CollectionPage`/`ItemList`, `HowTo`, and `BreadcrumbList`).

---

## Local Setup (Zero-Config SQLite WAL)

```bash
python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements-dev.txt

# Initialize schema and seed realistic demo startups + 30-day analytics
flask --app app init-db
flask --app app seed-demo

# Start local dev server
python3 app.py
```

Visit `http://127.0.0.1:5000`.

Demo founder login created by `flask seed-demo` (owns 2 websites: **AcornMetrics** on Priority + **BrambleForms** on Free):
- **Email**: `founder@sounder.demo`
- **Password**: `sounder-demo-pass`

### Useful CLI Commands

```bash
flask --app app init-db                        # Create tables
flask --app app seed-demo                      # Idempotently seed sample startups & analytics
flask --app app rollup-analytics --keep-days 90 # Roll up old raw events into daily_stats & prune
pytest -v                                      # Run automated test suite
```

---

## $0 / Very-Low-Cost Long-Term Production Deployment

### Option A (Recommended $0/month): Render or Koyeb Free + Neon Free PostgreSQL

1. Create a free PostgreSQL database on [Neon](https://neon.tech) (500 MB free tier, TLS enabled) and copy the connection string (`postgresql://...?sslmode=require`).
2. Connect the `Sounder` GitHub repository to **Render** (Blueprint via `render.yaml`) or **Koyeb** Free web service (`Procfile` runs `gunicorn wsgi:app --workers 2 --threads 4 --bind 0.0.0.0:$PORT`).
3. Set environment variables (see `.env.example`):
   - `SECRET_KEY` — long random string
   - `APP_BASE_URL` — your public URL (e.g., `https://sounder.yourdomain.com`)
   - `DATABASE_URL` — Neon PostgreSQL connection URI (`psycopg` is bundled with conservative free-tier pooling `pool_size=3, max_overflow=2`)
   - `SESSION_COOKIE_SECURE=true`
   - Optional PayPal Subscriptions API v1 credentials: `PAYPAL_MODE` (`sandbox` or `live`), `PAYPAL_CLIENT_ID`, `PAYPAL_CLIENT_SECRET`, `PAYPAL_PLAN_ID`, `PAYPAL_WEBHOOK_ID`
4. Configure your PayPal webhook destination to `https://YOUR_DOMAIN/api/billing/paypal/webhook` for:
   - `BILLING.SUBSCRIPTION.ACTIVATED`
   - `PAYMENT.SALE.COMPLETED`
   - `BILLING.SUBSCRIPTION.CANCELLED`
   - `BILLING.SUBSCRIPTION.SUSPENDED`
   - `BILLING.SUBSCRIPTION.EXPIRED`

### Option B: Persistent Disk / VPS (SQLite WAL)

Leave `DATABASE_URL` unset to run automatically against `instance/sounder.db` in SQLite WAL mode (`PRAGMA journal_mode=WAL; busy_timeout=5000;`) — ideal for a free Oracle Cloud VM, ~$4/mo Hetzner VPS behind Caddy, or Fly.io with a persistent volume.

---

## Open-Source Visual Assets & Licensing

- Cartoon wild boar and woodland SVG illustrations vendored locally under `sounder/static/img/assets/` are from [Microsoft Fluent Emoji](https://github.com/microsoft/fluentui-emoji), licensed under the **MIT License** (Copyright Microsoft Corporation). All artwork is self-hosted locally with zero external hotlinks and animated using lightweight CSS keyframes that respect `prefers-reduced-motion: reduce`.
