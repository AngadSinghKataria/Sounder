# Sounder — Warm Paper Magazine & Woodland Botanical Edition (Zero-Backend GitHub Pages)

An editorial **Warm Paper Magazine & Woodland Botanical** cross-promotion network for small businesses, creators, and independent shops built with **100% pure HTML, CSS, and vanilla JavaScript** — zero backend servers, zero build step, and **$0/month forever** on GitHub Pages, Cloudflare Pages, or Netlify.

## Highlights

- **Warm Paper Magazine & Woodland Botanical Identity**:
  - Linen paper (`#F6F1E7`), parchment (`#EDE4D3`), ivory stationery (`#FBF8F2`), espresso bark ink (`#1F1B16`), Deep Forest Pine (`#1B4332`), Terracotta Rust (`#C4553A`), Warm Brass (`#C5933B`), and Sage Mist (`#D9E4DA`).
  - Editorial typography pairing: **`Fraunces`** (optical-size variable serif with terracotta italics) + **`DM Sans`** + **`Caveat`** (woodland field notes).
- **Periodic Weighted Auto-Rotation (`js/widget.js`)**:
  - Automatically cycles through eligible partner businesses every `7` seconds by default (configurable via `data-rotate-interval`), avoiding immediate back-to-back repeats, animating smoothly, and pausing whenever the visitor hovers, focuses, or opens the showcase drawer.
  - Strictly governed by `TIER_WEIGHTS = { subordinate_hog: 1, dominant_hog: 2, matriarch: 3 }`.
- **Cross-User Category Targeting (`data-categories`)**:
  - Pick specific categories or "All Categories" inside `dashboard.html` (and test live on `demo-host.html`).
  - Automatically updates the generated `<script>` embed snippet with `data-categories="..."` and `data-rotate-interval="..."`, pulling and rotating matching businesses across ALL pack users (`data/users/*.json` + locally saved accounts).
- **Non-Overlapping Top Placement**:
  - When `data-position="top"`, `js/widget.js` prepends the banner as the first child of `document.body` (`position: sticky; top: 0`), publishes `--sounder-bar-height` via `ResizeObserver` (resetting to `0px` on dismiss), and automatically offsets `position: fixed; top: 0` host headers so host site menus/widgets are never covered.
- **Three Open Wild Boar Tiers (Direct Selection, No Tier Checkout Required)**:
  - **Subordinate Hog** (`subordinate_hog`, **Weight `1`**): Slim `~36px` warm ivory linen strip.
  - **Dominant Hogs** (`dominant_hog`, **Weight `2`**): Medium `~48px` Deep Forest Pine banner with Terracotta CTA + hover/tap Products & Services drawer (up to 3 items).
  - **Matriarchs** (`matriarch`, **Weight `3`**): Largest `~64px` Espresso-Walnut & Brass-framed spotlight banner + crown emblem + italic headlines + up to 4 Products & Services + Self-Sold Sponsor Plate (keep 100%).
- **Friendly Non-Technical UX & Static Storage Behind the Scenes**:
  - All user-facing pages use warm, approachable language for small business owners (with step-by-step setup guides for Wix, Squarespace, WordPress, Shopify, and Webflow in `docs.html`).
  - Seeded user data lives cleanly under `data/users/<handle>.json` (indexed by `data/users/index.json`) using salted Web Crypto `PBKDF2-SHA256` hashes — never plaintext passwords. Demo founder login: `founder@sounder.demo` / `sounder-demo-pass`.

---

## Effortless GitHub Pages Setup (30 Seconds)

Engineered for zero-configuration GitHub Pages hosting at both `/Sounder/` project subpaths and custom domains:

1. Push this branch (or merge to `main`) on GitHub.
2. Open **Repository Settings → Pages**.
3. Under **Build and deployment**, select **Deploy from a branch**, pick your branch, and choose **`/ (root)`**, then click **Save**.
4. Done! `.nojekyll` and strictly relative paths (`./css/...`, `./js/...`, `./data/...`, `./assets/...`) work immediately with zero 404s.
5. **Optional Custom Domain**: Add a `CNAME` file at repo root with your domain and update `site.publicBaseUrl` in `data/config.json`.

### Embedding `js/widget.js` on Any Host Website

```html
<script
  src="https://angadsinghkataria.github.io/Sounder/js/widget.js"
  data-company="pinecone-mail"
  data-position="top"
  data-theme="auto"
  data-categories="Developer Tools,Design & Creative"
  data-rotate-interval="7"
  defer></script>
```

`js/widget.js` dynamically derives its `BASE_URL` from `document.currentScript.src`, so assets and `data/users/index.json` always load from the exact GitHub Pages subpath or custom domain where `widget.js` is hosted.

---

## UTM Tracking & Optional Free Cloudflare Worker + D1 Analytics

- **Automatic Outbound UTM Tagging**: `js/widget.js` automatically appends `utm_source=sounder`, `utm_medium=banner|showcase|sponsor`, `utm_campaign=<hostSlugOrDomain>`, and `utm_content=<companySlug>_<tier>` to every outbound partner link while preserving existing query parameters and URL hashes.
- **File-Backed + Live Read-Back**: `dashboard.html` reads `data/stats/summary.json` out of the box (merged with current session events) — and switches automatically to live aggregated network stats when `"analyticsEndpoint"` is configured in `data/config.json` (or `data-analytics-url` on the embed `<script>`).
- **Self-Owned $0 Cloudflare Worker + D1 Collector**: See [`analytics-worker/README.md`](./analytics-worker/README.md) for 5-minute free deployment (`POST /hit` secret-free `sendBeacon` collector with non-PII daily-salted hash rate limiting, `GET /stats.json`, `GET /stats.csv`, and a daily midnight cron that can commit rolled-up `data/stats/summary.json` and `data/stats/summary.csv` directly into your repository).

---

## Tamper-Proof Tier Verification (Polar.sh + Cloudflare Worker + GitHub Actions)

Sounder keeps paid tier verification 100% server-verified with **zero extra backend servers**:
- **Never trusts browser state**: `widget.js` on partner sites trusts only committed `data/users/<handle>.json` tiers, and `dashboard.html` ignores `?paid=true` URL tampering.
- **Hosted Checkout Links (`data/config.json` → `billing`)**: Paste your Polar.sh Checkout Links (`dominantCheckoutUrl`, `matriarchCheckoutUrl`, `customerPortalUrl`); Sounder automatically appends `?reference_id=<handle>&customer_email=<email>`.
- **Instant Verified Sync (`analytics-worker/` + `.github/workflows/sync-billing.yml`)**:
  1. Polar sends a Standard Webhooks signed event to `POST /webhooks/billing` on the existing Cloudflare Worker.
  2. The Worker verifies the raw-body HMAC-SHA256 signature (`whsec_...`, 5-minute replay check), deduplicates `webhook-id` in D1, and dispatches `.github/workflows/sync-billing.yml` via a tightly scoped `GITHUB_ACTIONS_TOKEN` (`Actions: Read and write` only).
  3. `.github/workflows/sync-billing.yml` runs `scripts/sync_polar_tiers.mjs`, fetches authoritative subscriptions from Polar API (`POLAR_ACCESS_TOKEN`), binds `subscriptionId` inside `data/users/<handle>.json` (preventing competitor downgrade hijacks), and commits only actual tier changes.
  4. A daily reconciliation cron (`17 2 * * *`) guarantees self-healing. If you haven't deployed the Worker yet, uncomment `17,47 * * * *` in `.github/workflows/sync-billing.yml` for pure GitHub-only polling.
- Full deployment steps live in [`analytics-worker/README.md`](./analytics-worker/README.md).

---

## Local Preview & Verification

```bash
python3 -m http.server 8080
node tests/verify_sounder.mjs
```
