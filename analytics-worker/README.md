# Sounder Self-Owned Free Cloudflare Worker + D1 Analytics

Optional, **$0/month** self-owned analytics collector for Sounder using Cloudflare Workers Free (100,000 requests/day) + Cloudflare D1 Free (5M reads/day, 100k writes/day, 5 GB storage). Stores **zero raw IPs and zero PII**.

## 5-Minute Free Deployment

1. Install Wrangler and sign in:
   ```bash
   npx wrangler login
   ```
2. Create the free D1 database and copy the returned `database_id` into `wrangler.toml`:
   ```bash
   cd analytics-worker
   npx wrangler d1 create sounder-analytics
   ```
3. Initialize the tables:
   ```bash
   npx wrangler d1 execute sounder-analytics --remote --file=./schema.sql
   ```
4. Set a random daily rate-limit salt (and optionally a fine-grained GitHub token with `Contents: Read and Write` on your fork if you want the midnight cron to commit `data/stats/summary.json` and `data/stats/summary.csv` directly into your repository):
   ```bash
   npx wrangler secret put HASH_SALT
   # Optional: enable daily GitHub file rollups
   npx wrangler secret put GITHUB_TOKEN
   ```
5. Deploy the Worker:
   ```bash
   npx wrangler deploy
   ```
6. Copy your Worker URL (e.g. `https://sounder-analytics-worker.<your-subdomain>.workers.dev`) into `data/config.json` -> `"analyticsEndpoint"` and push to GitHub Pages!

## API Surface
- `POST /hit`: Secret-free `sendBeacon` / `fetch` collector (`204 No Content`, `400` on invalid payload, `429` on rate limit).
- `GET /stats.json`: CORS-enabled aggregated stats per business and network totals.
- `GET /stats.csv`: CORS-enabled CSV export.
- `scheduled()` (`0 0 * * *`): Prunes expired rate-limit hashes and optionally commits `data/stats/summary.json` & `data/stats/summary.csv` to GitHub.
