# Sounder — Wild Boar Cross-Promo Network (Zero-Backend GitHub Pages Edition)

A **Playful 3D Soft Clay & Vibrant Gradients** cross-promotion network for small businesses, creators, and indie brands built with **100% pure HTML, CSS, and vanilla JavaScript** — zero backend servers, zero build step, and **$0/month forever** on GitHub Pages, Cloudflare Pages, or Netlify.

## Highlights

- **Periodic Weighted Auto-Rotation (`js/widget.js`)**:
  - Automatically cycles through eligible partner businesses every `7` seconds by default (configurable via `data-rotate-interval="5"`), avoiding immediate back-to-back repeats, animating smoothly, and pausing whenever the visitor hovers, focuses, or opens the showcase drawer.
  - Strictly governed by `TIER_WEIGHTS = { subordinate_hog: 1, dominant_hog: 1.2, matriarch: 1.3 }`.
- **Cross-User Category Targeting (`data-categories`)**:
  - Pick specific categories or "All Categories" inside `dashboard.html` (and test live on `demo-host.html`).
  - Automatically updates the generated `<script>` embed snippet with `data-categories="..."` and `data-rotate-interval="..."`, pulling and rotating matching businesses across ALL pack users (`data/users/*.json` + locally saved accounts).
- **Non-Overlapping Top Placement**:
  - When `data-position="top"`, `js/widget.js` prepends the banner as the first child of `document.body` (`position: sticky; top: 0`), publishes `--sounder-bar-height` via `ResizeObserver` (resetting to `0px` on dismiss), and automatically offsets `position: fixed; top: 0` host headers so host site menus/widgets are never covered.
- **Three Wild Boar Tiers**:
  - **Subordinate Hog** (`subordinate_hog`, Free, **Weight `1`**): Slim `~36px` fresh mint & cream clay strip.
  - **Dominant Hogs** (`dominant_hog`, `$9/mo` or `$89` one-time, **Weight `1.2`**): Medium `~48px` coral-peach & berry gradient clay banner + hover/tap Products & Services drawer (up to 3 items).
  - **Matriarchs** (`matriarch`, `$19/mo` or `$189` one-time, **Weight `1.3`**): Largest `~64px` golden-amber & royal sunset spotlight clay banner + animated crown + rotating headlines + up to 4 Products & Services + Self-Sold Sponsor / Open Ad Spot (keep 100%).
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

## Configuring Live PayPal Links

Update the four PayPal URLs in **`data/config.json`** (`tiers.dominant_hog.paypalSubscriptionUrl`, `tiers.dominant_hog.paypalOneTimeUrl`, `tiers.matriarch.paypalSubscriptionUrl`, `tiers.matriarch.paypalOneTimeUrl`) to wire live PayPal Business Monthly & One-Time checkout links across `pricing.html` and the Dashboard Billing tab.

---

## Local Preview & Verification

```bash
python3 -m http.server 8080
node tests/verify_sounder.mjs
```
