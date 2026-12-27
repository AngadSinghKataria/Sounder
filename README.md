# Sounder — Wild Boar Cross-Promo Network ($0 Static Edition)

A vibrant, animated, cartoon wild-boar themed cross-promotion network for indie startups built with **100% pure HTML, CSS, and vanilla JavaScript** — zero backend servers, zero build step, and **$0/month forever** on GitHub Pages, Cloudflare Pages, or Netlify.

## Highlights

- **3 Wild Boar Weighted Tiers** (`TIER_WEIGHTS` programmed directly in `js/widget.js`):
  - **Subordinate Hog** (`subordinate_hog`, Free, **Weight `1`**): Slim `~36px` compact strip with badge, name, single tagline, standard CTA, and light/dark/auto theme.
  - **Dominant Hogs** (`dominant_hog`, `$9/mo` or `$89` one-time, **Weight `1.2`**): Medium `~48px` enhanced banner with custom accent color, perk pill, custom CTA, prev/next arrows, exclusions, and hover/tap **Products & Services** drawer (up to 3 items).
  - **Matriarchs** (`matriarch`, `$19/mo` or `$189` one-time, **Weight `1.3`**): Biggest `~64px` spotlight banner with animated golden crown, custom colors/fonts/badge, A/B/C taglines, host announcement interleaving, wildcard `hidePaths` + delay/scroll rules, up to **4 Products & Services**, and a **Self-Sold Sponsor / Open Ad Space** slot (keep 100%).
- **Editable Per-User JSON Storage** (`data/users/<handle>.json` + `data/users/index.json`):
  - Seeded with 8 lively demo makers across all 3 tiers — including demo founder **`founder@sounder.demo`** / **`sounder-demo-pass`** owning 3 startups.
  - Stores **salted Web Crypto PBKDF2-SHA256** password hashes (`salt`, `passwordHash`) — never plaintext passwords.
  - Multi-company dashboard (`dashboard.html`) with live **My Editable JSON File** panel: real-time schema validation, **Download `<handle>.json`**, **Import JSON**, and **Save to Local File** (File System Access API with automatic download fallback).
- **Honest, Secure Zero-Backend Analytics**:
  - Zero embedded write tokens. `js/widget.js` logs host-local stats to `localStorage` and dispatches `window.dispatchEvent(new CustomEvent('sounder:interaction', { detail }))` so host sites can forward events to their own analytics safely. Includes JSON & CSV export in `dashboard.html`.
- **Full Static SEO & AEO**:
  - Unique meta/canonical/Open Graph/Twitter tags, cartoon `assets/img/og-card.png`, `robots.txt`, `sitemap.xml`, `llms.txt`, JSON-LD (`WebSite`, `Organization`, `SoftwareApplication`, `OfferCatalog`, `FAQPage`, `CollectionPage`, `ItemList`, `HowTo`), and `noindex, nofollow` on auth/dashboard pages.

---

## Effortless GitHub Pages Setup (30 Seconds)

This repository is engineered for zero-configuration GitHub Pages hosting — both at a project subpath (`https://angadsinghkataria.github.io/Sounder/`) and on custom domains:

1. Push this branch (or merge to `main`) on GitHub.
2. Open **Repository Settings → Pages**.
3. Under **Build and deployment**, select **Deploy from a branch**, pick your branch, and choose **`/ (root)`**, then click **Save**.
4. Done! Because `.nojekyll` is at the repository root and every HTML/CSS/JS asset and `fetch()` call uses strictly relative paths (`./data/...`, `./assets/...`), the site serves immediately with zero 404s.
5. **Optional Custom Domain**: Create a `CNAME` file at the repository root containing your domain (e.g., `sounder.yourdomain.com`) and update `site.publicBaseUrl` in `data/config.json` (plus canonical URLs if desired).

### Embedding `js/widget.js` on Any Host Website

```html
<script
  src="https://angadsinghkataria.github.io/Sounder/js/widget.js"
  data-company="pinecone-mail"
  data-position="top"
  data-theme="auto"
  defer></script>
```

`js/widget.js` dynamically derives its `BASE_URL` from `document.currentScript.src`, so `data/users/index.json` and cartoon SVG assets automatically load from the exact GitHub Pages subpath or custom domain where `widget.js` is hosted.

---

## Configuring Live PayPal Links (One-Time & Monthly Subscription)

Direct PayPal payment links for **Dominant Hogs** and **Matriarchs** are configured in one place — **`data/config.json`** — and automatically hydrate `pricing.html` and the **Dashboard → Wild Boar Tiers & PayPal** tab:

1. In your PayPal Business Dashboard, create:
   - Two **Subscription Plans** (e.g., `$9/mo` for Dominant Hogs and `$19/mo` for Matriarchs) to get `https://www.paypal.com/webapps/billing/plans/subscribe?plan_id=P-...` URLs.
   - Two **PayPal Payment Links / Buy Now** links (e.g., `$89` one-time and `$189` one-time) to get `https://www.paypal.com/ncp/payment/...` URLs.
2. Open `data/config.json` and paste your live URLs into:
   - `tiers.dominant_hog.paypalSubscriptionUrl`
   - `tiers.dominant_hog.paypalOneTimeUrl`
   - `tiers.matriarch.paypalSubscriptionUrl`
   - `tiers.matriarch.paypalOneTimeUrl`
3. Commit and push — no code changes required!

---

## Local Preview & Verification

Run any static HTTP server from the repository root:

```bash
python3 -m http.server 8080
```

Then open `http://127.0.0.1:8080/` (or `http://127.0.0.1:8080/demo-host.html`).

Run the automated Playwright verification suite (tests weighted probability distribution, 3 tier banners + showcase drawer, auth/multi-company/JSON workflow, PayPal links, SEO/AEO, desktop & mobile viewports, and both `/` and `/Sounder/` subpath serving):

```bash
node tests/verify_sounder.mjs
```
