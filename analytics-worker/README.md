# Sounder Self-Owned Free Cloudflare Worker + D1 (Analytics & Verified Billing Webhook)

Optional, **$0/month** self-owned Cloudflare Worker + D1 service for Sounder covering BOTH:
1. **Privacy-First Analytics** (`POST /hit`, `GET /stats.json`, `GET /stats.csv`, daily GitHub file rollup), AND
2. **Cryptographically Verified Polar.sh Billing Webhooks** (`POST /webhooks/billing` -> GitHub Actions `sync-billing.yml`).

Runs comfortably on Cloudflare Workers Free (100,000 requests/day) + D1 Free (5M reads/day, 100k writes/day, 5 GB storage) with **zero raw IPs and zero PII**.

## 5-Minute Free Deployment

1. Install Wrangler and sign in:
   ```bash
   npx wrangler login
   ```
2. Create the free D1 database and paste the returned `database_id` into `wrangler.toml`:
   ```bash
   cd analytics-worker
   npx wrangler d1 create sounder-analytics
   ```
3. Initialize the tables (`daily_stats`, `rate_limits`, and `billing_webhook_events`):
   ```bash
   npx wrangler d1 execute sounder-analytics --remote --file=./schema.sql
   ```
4. Set Worker secrets:
   ```bash
   # Analytics rate-limit daily salt
   npx wrangler secret put HASH_SALT

   # Optional: daily analytics file commit to GitHub (Fine-grained PAT: Contents Read & Write)
   npx wrangler secret put GITHUB_TOKEN

   # Polar.sh Standard Webhooks signing secret (whsec_...)
   npx wrangler secret put POLAR_WEBHOOK_SECRET

   # Narrow Fine-Grained GitHub PAT (ONLY "Actions: Read and write" — cannot push code!)
   npx wrangler secret put GITHUB_ACTIONS_TOKEN
   ```
5. Deploy the Worker:
   ```bash
   npx wrangler deploy
   ```
6. Configure Polar.sh + GitHub Actions:
   - In **Polar.sh → Settings → Webhooks**, point a webhook endpoint to `https://<your-worker>.workers.dev/webhooks/billing` for events: `subscription.created`, `subscription.updated`, `subscription.active`, `subscription.canceled`, `subscription.revoked`, `order.paid`.
   - In **GitHub → Settings → Secrets and variables → Actions**, add:
     - Secret: `POLAR_ACCESS_TOKEN` (read-only subscriptions scope)
     - Variables: `POLAR_DOMINANT_PRODUCT_ID` and `POLAR_MATRIARCH_PRODUCT_ID` (plus optional `POLAR_API_BASE` for sandbox testing).
   - Paste your Worker URL into `data/config.json` -> `"analyticsEndpoint"`, and paste your Polar Checkout Links into `data/config.json` -> `"billing"`.

## Pure GitHub-Only Fallback (No Worker Deployed)
If you want verified Polar.sh tier syncing without deploying the Cloudflare Worker yet, simply open `.github/workflows/sync-billing.yml` and uncomment `# - cron: '17,47 * * * *'` (runs every 30 minutes within GitHub Free's private-repo compute budget).

## API Surface
- `POST /hit`: Secret-free `sendBeacon` / `fetch` analytics collector (`204`, `400`, `429`).
- `GET /stats.json` & `GET /stats.csv`: CORS-enabled aggregated stats & 14-day daily time-series.
- `POST /webhooks/billing`: Verifies Polar Standard Webhooks HMAC-SHA256 (`webhook-id`, `webhook-timestamp`, `webhook-signature`) on raw bytes with 5-minute replay protection (`401` on invalid/stale), deduplicates `webhook-id` in D1 (`200` on retries), and triggers `.github/workflows/sync-billing.yml` via `workflow_dispatch` (`202`).
- `scheduled()` (`0 0 * * *`): Prunes expired rate-limit & webhook dedupe rows and optionally commits `data/stats/summary.json` & `data/stats/summary.csv`.
