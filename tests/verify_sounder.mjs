/**
 * Comprehensive Automated Verification Suite for Sounder (v4 — Warm Paper Magazine &
 * Woodland Botanical, 1x / 2x / 3x Open Tiers, Periodic Weighted Auto-Rotation,
 * Cross-User Category Targeting & Zero Technical Jargon)
 */
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import analyticsWorker from '../analytics-worker/src/index.js';
import { reconcileUserBilling, syncUsersDirectory } from '../scripts/sync_polar_tiers.mjs';

const require = createRequire(import.meta.url);
const playwrightPath = fs.existsSync('/tmp/sounder-tools/node_modules/playwright-core')
  ? '/tmp/sounder-tools/node_modules/playwright-core'
  : 'playwright-core';
const { chromium } = require(playwrightPath);

const ROOT = process.cwd();
const MEDIA_DIR = '/cursor/stores/bc-01a2b40c-88de-7030-9645-8b3af1e779fe/media';

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.xml': 'application/xml; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8'
};

function startDualPrefixServer() {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      const cleanUrl = (req.url || '/').split('?')[0].split('#')[0];
      let rel = cleanUrl.startsWith('/Sounder/')
        ? cleanUrl.slice('/Sounder/'.length)
        : (cleanUrl === '/Sounder' ? '' : cleanUrl.replace(/^\/+/, ''));
      if (!rel || rel.endsWith('/')) rel += 'index.html';

      const filePath = path.resolve(ROOT, rel);
      if (!filePath.startsWith(ROOT) || !fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
        res.writeHead(404, { 'Content-Type': 'text/plain' });
        res.end(`Not Found: ${cleanUrl}`);
        return;
      }
      const ext = path.extname(filePath).toLowerCase();
      res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream' });
      fs.createReadStream(filePath).pipe(res);
    });
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      resolve({ server, port });
    });
  });
}

function runStaticFileChecks() {
  console.log('1) Checking static files, 1x/2x/3x weights, zero tier payment/PayPal, Editorial Botanical CSS, PBKDF2 & SEO/AEO...');
  for (const required of [
    '.nojekyll', 'robots.txt', 'sitemap.xml', 'llms.txt',
    'data/config.json', 'data/users/index.json', 'data/stats/summary.json', 'data/stats/summary.csv',
    'analytics-worker/wrangler.toml', 'analytics-worker/schema.sql', 'analytics-worker/src/index.js', 'analytics-worker/README.md',
    'scripts/sync_polar_tiers.mjs', '.github/workflows/sync-billing.yml',
    'assets/img/og-card.png'
  ]) {
    assert.ok(fs.existsSync(path.join(ROOT, required)), `Missing required file: ${required}`);
  }

  const config = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/config.json'), 'utf8'));
  assert.deepEqual(config.tierWeights, { subordinate_hog: 1, dominant_hog: 2, matriarch: 3 });
  assert.equal(config.tiers.subordinate_hog.weight, 1);
  assert.equal(config.tiers.dominant_hog.weight, 2);
  assert.equal(config.tiers.matriarch.weight, 3);
  assert.ok(!JSON.stringify(config).toLowerCase().includes('paypal'), 'data/config.json should not contain PayPal tier checkout URLs');

  // Verify zero stale 1.2x, 1.3x, $9, $19, $89, $189, or PayPal tier-payment references across all user-facing pages & docs
  const userFacingFiles = [
    'index.html', 'directory.html', 'pricing.html', 'about.html', 'docs.html', 'demo-host.html',
    'privacy.html', 'terms.html', 'login.html', 'register.html', 'dashboard.html',
    'llms.txt'
  ];
  for (const rel of userFacingFiles) {
    const content = fs.readFileSync(path.join(ROOT, rel), 'utf8');
    assert.ok(!/1\.[23][×x]/i.test(content), `Stale 1.2x/1.3x weight reference found in ${rel}`);
    assert.ok(!/(\$9|\$19|\$89|\$189)\b/.test(content), `Stale tier price ($9/$19/$89/$189) found in ${rel}`);
    assert.ok(!/paypal/i.test(content), `PayPal reference found in ${rel}`);
  }

  // Verify Editorial Botanical palette & fonts in style.css
  const styleCss = fs.readFileSync(path.join(ROOT, 'css/style.css'), 'utf8');
  assert.ok(styleCss.includes('#F6F1E7') && styleCss.includes('#1B4332') && styleCss.includes('#C4553A') && styleCss.includes('Fraunces'));
  assert.ok(!styleCss.includes('4px 4px 0 #26150C') && !styleCss.includes('#FF5D7A'), 'Legacy comic/clay colors found in style.css');

  const indexJson = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/users/index.json'), 'utf8'));
  assert.ok(indexJson.users.length >= 6);
  const byCatUsers = {};
  for (const fname of indexJson.users) {
    const raw = fs.readFileSync(path.join(ROOT, 'data/users', fname), 'utf8');
    assert.ok(!raw.includes('"password"') && !raw.includes('sounder-demo-pass'));
    const doc = JSON.parse(raw);
    assert.equal(doc.auth.hashAlgo, 'PBKDF2-SHA256');
    assert.ok(doc.auth.salt.length >= 16 && doc.auth.passwordHash.length === 64);
    for (const c of doc.companies) {
      byCatUsers[c.category] = byCatUsers[c.category] || new Set();
      byCatUsers[c.category].add(doc.handle);
    }
  }
  for (const [cat, owners] of Object.entries(byCatUsers)) {
    assert.ok(owners.size >= 2, `Category "${cat}" must span >= 2 distinct users`);
  }

  const publicPages = ['index.html', 'directory.html', 'pricing.html', 'about.html', 'docs.html', 'demo-host.html', 'privacy.html', 'terms.html'];
  const authPages = ['login.html', 'register.html', 'dashboard.html'];
  const titles = new Set();

  for (const page of [...publicPages, ...authPages]) {
    const html = fs.readFileSync(path.join(ROOT, page), 'utf8');
    assert.ok(!/(href|src)=["']\/(css|js|data|assets)\//.test(html), `Root-absolute asset path found in ${page}`);
    const titleMatch = html.match(/<title>([^<]+)<\/title>/i);
    assert.ok(titleMatch, `Missing <title> in ${page}`);
    titles.add(titleMatch[1]);
    assert.ok(html.includes('Fraunces') && html.includes('DM+Sans'), `Editorial Google Fonts missing in ${page}`);
    assert.ok(html.includes('A project of the Frolicking Piggy Team'), `Missing Frolicking Piggy Team footer attribution in ${page}`);

    if (publicPages.includes(page)) {
      assert.ok(/<meta name="description"/i.test(html), `Missing meta description in ${page}`);
      assert.ok(/<link rel="canonical"/i.test(html), `Missing canonical in ${page}`);
      assert.ok(/property="og:title"/i.test(html), `Missing og:title in ${page}`);
      assert.ok(/property="og:image"/i.test(html), `Missing og:image in ${page}`);
      assert.ok(/name="twitter:card"/i.test(html), `Missing twitter:card in ${page}`);
      const ldMatches = [...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/gi)];
      assert.ok(ldMatches.length >= 1, `Missing JSON-LD in ${page}`);
      for (const m of ldMatches) JSON.parse(m[1]);
    } else {
      assert.ok(/content="noindex,\s*nofollow"/i.test(html), `Missing noindex,nofollow on ${page}`);
    }
  }
  assert.equal(titles.size, publicPages.length + authPages.length);
  console.log('   PASS: Static files, 1x/2x/3x weights, zero billing/PayPal, Editorial Botanical CSS & SEO/AEO validated!');
}

async function runWorkerUnitTests() {
  console.log('1b) Running Cloudflare Worker + in-memory D1 unit tests (POST /hit, 400 validation, 429 rate limit, GET /stats.json & /stats.csv, scheduled)...');
  const dailyStats = new Map();
  const rateLimits = new Map();
  const webhookEvents = new Map();

  const mockDb = {
    prepare(sql) {
      let args = [];
      return {
        bind(...params) {
          args = params;
          return this;
        },
        async first() {
          if (sql.includes('INSERT INTO rate_limits')) {
            const [dayHour, actorHash] = args;
            const key = `${dayHour}|${actorHash}`;
            const next = (rateLimits.get(key) || 0) + 1;
            rateLimits.set(key, next);
            return { count: next };
          }
          if (sql.includes('SELECT webhook_id FROM billing_webhook_events')) {
            const [id] = args;
            return webhookEvents.has(id) ? { webhook_id: id } : null;
          }
          return null;
        },
        async run() {
          if (sql.includes('INSERT INTO daily_stats')) {
            const colMatch = sql.match(/day, company_slug, tier, (\w+)\)/);
            const col = colMatch[1];
            const [day, slug, tier] = args;
            const key = `${day}|${slug}|${tier}`;
            const cur = dailyStats.get(key) || {
              day, company_slug: slug, tier,
              impressions: 0, clicks: 0, drawer_opens: 0, offering_clicks: 0, sponsor_clicks: 0
            };
            cur[col] = (cur[col] || 0) + 1;
            dailyStats.set(key, cur);
          } else if (sql.includes('INSERT OR IGNORE INTO billing_webhook_events')) {
            const [id, evType] = args;
            if (!webhookEvents.has(id)) webhookEvents.set(id, evType);
          } else if (sql.includes('DELETE FROM rate_limits')) {
            const [cutoff] = args;
            for (const k of [...rateLimits.keys()]) {
              if (k.split('|')[0] < cutoff) rateLimits.delete(k);
            }
          }
          return { success: true };
        },
        async all() {
          if (sql.includes('GROUP BY day, company_slug')) {
            return {
              results: [...dailyStats.values()].map(row => ({
                day: row.day,
                company_slug: row.company_slug,
                impressions: row.impressions,
                clicks: row.clicks,
                drawer_opens: row.drawer_opens,
                offering_clicks: row.offering_clicks,
                sponsor_clicks: row.sponsor_clicks
              }))
            };
          }
          const grouped = new Map();
          for (const row of dailyStats.values()) {
            const g = grouped.get(row.company_slug) || {
              company_slug: row.company_slug,
              tier: row.tier,
              impressions: 0, clicks: 0, drawer_opens: 0, offering_clicks: 0, sponsor_clicks: 0
            };
            g.tier = row.tier;
            g.impressions += row.impressions;
            g.clicks += row.clicks;
            g.drawer_opens += row.drawer_opens;
            g.offering_clicks += row.offering_clicks;
            g.sponsor_clicks += row.sponsor_clicks;
            grouped.set(row.company_slug, g);
          }
          return { results: [...grouped.values()] };
        }
      };
    }
  };

  const env = { SOUNDER_DB: mockDb, RATE_LIMIT_PER_HOUR: '5', HASH_SALT: 'test-salt', ALLOWED_ORIGINS: '*' };

  const postHit = (body, ip = '203.0.113.10') =>
    analyticsWorker.fetch(
      new Request('https://analytics.sounder.test/hit', {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=UTF-8', 'CF-Connecting-IP': ip, 'User-Agent': 'SounderTest/1.0', Origin: 'https://host.demo' },
        body: typeof body === 'string' ? body : JSON.stringify(body)
      }),
      env
    );

  // Valid hits across all 5 event types -> 204
  assert.equal((await postHit({ event: 'impression', company: 'pinecone-mail', tier: 'matriarch', host: 'host.demo' })).status, 204);
  assert.equal((await postHit({ event: 'click', company: 'pinecone-mail', tier: 'matriarch', host: 'host.demo' })).status, 204);
  assert.equal((await postHit({ event: 'drawer_open', company: 'pinecone-mail', tier: 'matriarch', host: 'host.demo' })).status, 204);
  assert.equal((await postHit({ event: 'offering_click', company: 'pinecone-mail', tier: 'matriarch', host: 'host.demo' })).status, 204);
  assert.equal((await postHit({ event: 'sponsor_click', company: 'pinecone-mail', tier: 'matriarch', host: 'host.demo' })).status, 204);

  // 6th hit from same actor exceeds RATE_LIMIT_PER_HOUR=5 -> 429
  assert.equal((await postHit({ event: 'impression', company: 'pinecone-mail', tier: 'matriarch' })).status, 429);

  // Ensure zero raw IPs stored in rateLimits keys
  for (const key of rateLimits.keys()) {
    assert.ok(!key.includes('203.0.113.10'), 'Raw IP must never be stored in rate_limits');
  }

  // Bad payloads -> 400
  assert.equal((await postHit('not-json', '203.0.113.11')).status, 400);
  assert.equal((await postHit({ event: 'drop_table', company: 'pinecone-mail', tier: 'matriarch' }, '203.0.113.11')).status, 400);
  assert.equal((await postHit({ event: 'click', company: 'bad slug!', tier: 'matriarch' }, '203.0.113.11')).status, 400);
  assert.equal((await postHit({ event: 'click', company: 'pinecone-mail', tier: 'invalid_tier' }, '203.0.113.11')).status, 400);
  assert.equal((await postHit('x'.repeat(1500), '203.0.113.11')).status, 400);

  // GET /stats.json
  const jsonRes = await analyticsWorker.fetch(new Request('https://analytics.sounder.test/stats.json'), env);
  assert.equal(jsonRes.status, 200);
  assert.equal(jsonRes.headers.get('Access-Control-Allow-Origin'), '*');
  const stats = await jsonRes.json();
  assert.equal(stats.byCompany['pinecone-mail'].impressions, 1);
  assert.equal(stats.byCompany['pinecone-mail'].clicks, 1);
  assert.equal(stats.byCompany['pinecone-mail'].drawerOpens, 1);
  assert.equal(stats.byCompany['pinecone-mail'].offeringClicks, 1);
  assert.equal(stats.byCompany['pinecone-mail'].sponsorClicks, 1);
  assert.equal(stats.byCompany['pinecone-mail'].ctrPct, 100);
  assert.ok(Array.isArray(stats.daily) && stats.daily.length === 1 && stats.daily[0].impressions === 1, 'Worker /stats.json must include daily time-series');
  assert.ok(Array.isArray(stats.dailyByCompany['pinecone-mail']) && stats.dailyByCompany['pinecone-mail'].length === 1, 'Worker /stats.json must include dailyByCompany');

  // GET /stats.csv
  const csvRes = await analyticsWorker.fetch(new Request('https://analytics.sounder.test/stats.csv'), env);
  assert.equal(csvRes.status, 200);
  const csvText = await csvRes.text();
  assert.ok(csvText.startsWith('company_slug,tier,impressions,clicks,ctr_pct,drawer_opens,offering_clicks,sponsor_clicks'));
  assert.ok(csvText.includes('pinecone-mail,matriarch,1,1,100.00,1,1,1'));

  // scheduled() rollup runs cleanly
  const sched = await analyticsWorker.scheduled({}, env);
  assert.equal(sched.ok, true);

  // POST /webhooks/billing — Standard Webhooks HMAC-SHA256 verification, replay window, D1 dedupe & workflow_dispatch
  const rawSecretBytes = new TextEncoder().encode('polar-super-secret-key-2026-test');
  const whsecSecret = 'whsec_' + Buffer.from(rawSecretBytes).toString('base64');
  const dispatches = [];
  const billingEnv = {
    ...env,
    POLAR_WEBHOOK_SECRET: whsecSecret,
    GITHUB_REPO: 'AngadSinghKataria/Sounder',
    GITHUB_BRANCH: 'main',
    BILLING_WORKFLOW_FILE: 'sync-billing.yml',
    GITHUB_ACTIONS_TOKEN: 'ghp_narrow_actions_token',
    __fetch: async (url, init) => {
      dispatches.push({ url, init });
      return new Response(null, { status: 204 });
    }
  };

  async function signWebhook(id, ts, rawBody) {
    const key = await crypto.subtle.importKey('raw', rawSecretBytes, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
    const sigBuf = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(`${id}.${ts}.${rawBody}`));
    return 'v1,' + Buffer.from(sigBuf).toString('base64');
  }

  const nowSec = Math.floor(Date.now() / 1000);
  const validBody = JSON.stringify({ type: 'subscription.active', data: { id: 'sub_123' } });
  const validSig = await signWebhook('msg_001', String(nowSec), validBody);

  // Valid signed webhook (with multiple space-separated signatures) -> 202 + dispatches workflow_dispatch
  const whOk = await analyticsWorker.fetch(
    new Request('https://analytics.sounder.test/webhooks/billing', {
      method: 'POST',
      headers: {
        'webhook-id': 'msg_001',
        'webhook-timestamp': String(nowSec),
        'webhook-signature': `v1,ZmFrZQ== ${validSig}`
      },
      body: validBody
    }),
    billingEnv
  );
  assert.equal(whOk.status, 202);
  assert.equal(dispatches.length, 1);
  assert.ok(dispatches[0].url.includes('/actions/workflows/sync-billing.yml/dispatches'));

  // Duplicate webhook-id -> 200 duplicate no-op, NO second dispatch
  const whDup = await analyticsWorker.fetch(
    new Request('https://analytics.sounder.test/webhooks/billing', {
      method: 'POST',
      headers: { 'webhook-id': 'msg_001', 'webhook-timestamp': String(nowSec), 'webhook-signature': validSig },
      body: validBody
    }),
    billingEnv
  );
  assert.equal(whDup.status, 200);
  assert.equal((await whDup.json()).duplicate, true);
  assert.equal(dispatches.length, 1, 'Duplicate webhook-id must NOT double-dispatch workflow');

  // Tampered payload -> 401
  const whTampered = await analyticsWorker.fetch(
    new Request('https://analytics.sounder.test/webhooks/billing', {
      method: 'POST',
      headers: { 'webhook-id': 'msg_002', 'webhook-timestamp': String(nowSec), 'webhook-signature': validSig },
      body: validBody.replace('sub_123', 'sub_hacked')
    }),
    billingEnv
  );
  assert.equal(whTampered.status, 401);

  // Stale timestamp (> 5 min old) -> 401
  const staleTs = String(nowSec - 600);
  const staleSig = await signWebhook('msg_003', staleTs, validBody);
  const whStale = await analyticsWorker.fetch(
    new Request('https://analytics.sounder.test/webhooks/billing', {
      method: 'POST',
      headers: { 'webhook-id': 'msg_003', 'webhook-timestamp': staleTs, 'webhook-signature': staleSig },
      body: validBody
    }),
    billingEnv
  );
  assert.equal(whStale.status, 401);
  console.log('   PASS: Cloudflare Worker + D1 + Standard Webhooks HMAC billing tests passed!');
}

function runPolarTierSyncUnitTests() {
  console.log('1c) Running scripts/sync_polar_tiers.mjs unit & tamper-proof subscriptionId binding tests...');
  const prodOpts = { dominantProductId: 'prod_dom_2x', matriarchProductId: 'prod_mat_3x', nowIso: '2026-12-27T04:00:00Z' };
  const baseUser = {
    schemaVersion: 1,
    handle: 'snout-dev',
    name: 'Dev Patel',
    email: 'dev@snoutdev.demo',
    tier: 'subordinate_hog',
    auth: { hashAlgo: 'PBKDF2-SHA256', iterations: 100000, salt: 'abcd1234abcd1234', passwordHash: 'f'.repeat(64) },
    companies: [{ id: 'co_1', slug: 'snout-tidy', name: 'Snout Tidy', offerings: [{ title: 'Cleaner' }] }]
  };

  // 1) Upgrade subordinate_hog -> dominant_hog and bind subscriptionId
  const upDom = reconcileUserBilling(baseUser, [
    { id: 'sub_real_100', status: 'active', product_id: 'prod_dom_2x', current_period_end: '2027-01-27T00:00:00Z', metadata: { sounder_handle: 'snout-dev' } }
  ], prodOpts);
  assert.equal(upDom.changed, true);
  assert.equal(upDom.userDoc.tier, 'dominant_hog');
  assert.equal(upDom.userDoc.billing.subscriptionId, 'sub_real_100');
  assert.deepEqual(upDom.userDoc.auth, baseUser.auth);
  assert.deepEqual(upDom.userDoc.companies, baseUser.companies);

  // 2) Upgrade dominant_hog -> matriarch
  const upMat = reconcileUserBilling(upDom.userDoc, [
    { id: 'sub_real_200', status: 'active', product_id: 'prod_mat_3x', current_period_end: '2027-02-27T00:00:00Z', metadata: { sounder_handle: 'snout-dev' } }
  ], prodOpts);
  assert.equal(upMat.changed, true);
  assert.equal(upMat.userDoc.tier, 'matriarch');
  assert.equal(upMat.userDoc.billing.subscriptionId, 'sub_real_200');

  // 3) Hijack protection: attacker buys & cancels a dummy checkout with victim's handle (different subscriptionId)
  // while victim's bound subscription is NOT canceled -> MUST NOT downgrade!
  const hijackAttempt = reconcileUserBilling(upMat.userDoc, [
    { id: 'sub_attacker_999', status: 'canceled', product_id: 'prod_dom_2x', metadata: { sounder_handle: 'snout-dev' } }
  ], prodOpts);
  assert.equal(hijackAttempt.changed, false, 'Unrelated canceled checkout must NOT downgrade active bound subscriber');
  assert.equal(hijackAttempt.userDoc.tier, 'matriarch');

  // 4) Valid downgrade: bound subscriptionId is revoked and no other active paid sub exists -> subordinate_hog
  const validDown = reconcileUserBilling(upMat.userDoc, [
    { id: 'sub_real_200', status: 'revoked', product_id: 'prod_mat_3x', current_period_end: '2027-02-27T00:00:00Z', metadata: { sounder_handle: 'snout-dev' } }
  ], prodOpts);
  assert.equal(validDown.changed, true);
  assert.equal(validDown.userDoc.tier, 'subordinate_hog');
  assert.equal(validDown.userDoc.billing.status, 'revoked');
  assert.deepEqual(validDown.userDoc.auth, baseUser.auth);
  assert.deepEqual(validDown.userDoc.companies, baseUser.companies);

  // 5) Idempotent directory sync (writes once, second run makes 0 changes)
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sounder-sync-test-'));
  try {
    fs.writeFileSync(path.join(tmpDir, 'snout-dev.json'), JSON.stringify(baseUser, null, 2) + '\n');
    fs.writeFileSync(path.join(tmpDir, 'index.json'), JSON.stringify({ users: ['snout-dev.json'] }) + '\n');
    const subs = [{ id: 'sub_dir_1', status: 'active', product_id: 'prod_mat_3x', current_period_end: '2027-03-01T00:00:00Z', metadata: { reference_id: 'snout-dev' } }];
    const run1 = syncUsersDirectory({ usersDir: tmpDir, subscriptions: subs, ...prodOpts });
    assert.equal(run1.updated.length, 1);
    const run2 = syncUsersDirectory({ usersDir: tmpDir, subscriptions: subs, ...prodOpts });
    assert.equal(run2.updated.length, 0, 'Second sync with unchanged state must be an idempotent no-op');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
  console.log('   PASS: Polar tier sync, subscriptionId hijack protection, valid downgrade & idempotency verified!');
}

async function assertCleanVisibleCopy(page, label) {
  const hit = await page.evaluate(() => {
    const text = document.body.innerText || '';
    const m = text.match(/(\bJSON\b|Shadow DOM|CustomEvent|localStorage|PBKDF2|PayPal|\bD1\b|sendBeacon|Cloudflare Worker|\bHMAC\b|webhook|GitHub Action|Polar API|subscriptionId|1\.2[×x]|1\.3[×x]|(\$9|\$19|\$89|\$189)\b)/i);
    if (m) {
      const idx = Math.max(0, m.index - 35);
      return { term: m[0], context: text.slice(idx, idx + 110).replace(/\s+/g, ' ') };
    }
    return null;
  });
  assert.equal(hit, null, `Disallowed term "${hit?.term}" in visible text on ${label}: "...${hit?.context}..."`);
}

async function assertNoLayoutOverflow(page, label) {
  const result = await page.evaluate(() => {
    const vw = window.innerWidth;
    const docScrollW = document.documentElement.scrollWidth;
    const issues = [];

    function walk(root, prefix = '') {
      const nodes = root.querySelectorAll('*');
      for (const el of nodes) {
        if (el.closest('.marquee-band') || el.classList.contains('marquee-track') || el.classList.contains('marquee-chip')) continue;
        const st = getComputedStyle(el);
        if (st.display === 'none' || st.visibility === 'hidden' || st.opacity === '0') continue;
        const rect = el.getBoundingClientRect();
        if (rect.width === 0 || rect.height === 0) continue;

        if (rect.right > vw + 1.5 || rect.left < -1.5) {
          issues.push(`${prefix}OUT_OF_VIEWPORT <${el.tagName.toLowerCase()} class="${String(el.className || '').slice(0, 32)}"> rect=[${rect.left.toFixed(1)}, ${rect.right.toFixed(1)}] vw=${vw}`);
        }

        const ovX = st.overflowX;
        const intentionallyScrollable =
          ovX === 'auto' || ovX === 'scroll' ||
          el.tagName === 'PRE' || el.tagName === 'TEXTAREA' || el.tagName === 'TABLE' ||
          el.tagName === 'INPUT' || el.tagName === 'SELECT' || el.tagName === 'SVG';

        if (!intentionallyScrollable && el.clientWidth > 0 && el.scrollWidth > el.clientWidth + 2) {
          issues.push(`${prefix}CLIPPED_OR_OVERFLOW <${el.tagName.toLowerCase()} class="${String(el.className || '').slice(0, 32)}"> scrollW=${el.scrollWidth} > clientW=${el.clientWidth} text="${(el.textContent || '').trim().slice(0, 32)}"`);
        }

        if (el.shadowRoot) {
          walk(el.shadowRoot, `${prefix}[shadow:${el.className}] `);
        }
      }
    }

    walk(document);
    return { vw, docScrollW, issues };
  });

  assert.ok(result.docScrollW <= result.vw + 1, `Page-level overflow on ${label}: scrollWidth=${result.docScrollW} > innerWidth=${result.vw}`);
  assert.deepEqual(result.issues, [], `Element overflow on ${label}:\n  - ${result.issues.slice(0, 8).join('\n  - ')}`);
}

async function assertTopBannerAboveHostHeader(page, label) {
  const layout = await page.evaluate(() => {
    const banner = document.getElementById('sounder-fixed-banner-root');
    const header = document.querySelector('header.site-header');
    if (!banner || !header) return { missing: true };
    const bRect = banner.getBoundingClientRect();
    const hRect = header.getBoundingClientRect();
    return {
      missing: false,
      isFirstChild: document.body.firstElementChild === banner,
      position: getComputedStyle(banner).position,
      barVar: getComputedStyle(document.documentElement).getPropertyValue('--sounder-bar-height').trim(),
      bannerBottom: bRect.bottom,
      bannerHeight: bRect.height,
      headerTop: hRect.top
    };
  });
  assert.equal(layout.missing, false, `Missing banner/header on ${label}`);
  assert.equal(layout.isFirstChild, true, `Top banner must be first child of body on ${label}`);
  assert.equal(layout.position, 'sticky', `Top banner must be position:sticky on ${label}`);
  assert.ok(parseFloat(layout.barVar) >= 34, `--sounder-bar-height must be set on ${label}`);
  assert.ok(layout.bannerBottom <= layout.headerTop + 1, `Top banner overlaps header on ${label}: ${layout.bannerBottom} > ${layout.headerTop}`);
  return layout;
}

async function runBrowserChecks() {
  const { server, port } = await startDualPrefixServer();
  const rootBase = `http://127.0.0.1:${port}/`;
  const subpathBase = `http://127.0.0.1:${port}/Sounder/`;

  const browser = await chromium.launch({
    executablePath: '/usr/local/bin/google-chrome',
    args: ['--no-sandbox', '--disable-setuid-sandbox']
  });

  const checkPages = ['index.html', 'directory.html', 'pricing.html', 'about.html', 'docs.html', 'demo-host.html', 'privacy.html', 'terms.html', 'login.html', 'register.html', 'dashboard.html'];

  try {
    // 2) Dual-path `/` and `/Sounder/` check + zero jargon / zero billing / zero stale weights
    console.log('2) Verifying all 11 pages at `/` AND `/Sounder/` (zero 404s, zero console errors, clean copy)...');
    for (const [label, base] of [['root /', rootBase], ['subpath /Sounder/', subpathBase]]) {
      const ctx = await browser.newContext({ viewport: { width: 1360, height: 900 } });
      const page = await ctx.newPage();
      const errors = [];
      const failed404 = [];
      page.on('console', msg => { if (msg.type() === 'error') errors.push(`${label} ${page.url()}: ${msg.text()}`); });
      page.on('pageerror', err => errors.push(`${label} ${page.url()}: ${err.message}`));
      page.on('response', res => {
        if (res.status() >= 400 && res.url().startsWith(`http://127.0.0.1:${port}`)) {
          failed404.push(`${res.status()} ${res.url()}`);
        }
      });

      for (const p of checkPages) {
        await page.goto(base + p, { waitUntil: 'networkidle' });
        await page.waitForTimeout(120);
        await assertCleanVisibleCopy(page, `${label} ${p}`);
        const footerText = await page.evaluate(() => document.querySelector('footer.site-footer')?.innerText || '');
        assert.ok(footerText.includes('A project of the Frolicking Piggy Team'), `Missing rendered Frolicking Piggy Team footer on ${label} ${p}`);
        const headerText = await page.evaluate(() => document.querySelector('header.site-header')?.innerText || '');
        assert.ok(headerText.includes('by the Frolicking Piggy Team'), `Missing rendered Frolicking Piggy Team header byline on ${label} ${p}`);
      }
      await page.goto(base + 'demo-host.html', { waitUntil: 'networkidle' });
      assert.equal(await page.evaluate(() => window.SounderWidget?.BASE_URL), base);
      assert.deepEqual(errors, [], `Errors on ${label}: ${errors.join('; ')}`);
      assert.deepEqual(failed404, [], `404s on ${label}: ${failed404.join('; ')}`);
      await ctx.close();
      console.log(`   PASS: All 11 pages clean & verified at ${label}`);
    }

    // 3) Landing + Tiers screenshots + 20,000-draw weighted distribution (1 : 2 : 3) + 3 banner heights + drawer
    console.log('3) Verifying 20,000-draw weighted probability (1 : 2 : 3), 3 editorial banner sizes & capturing Landing + Tiers screenshots...');
    const desktopCtx = await browser.newContext({ viewport: { width: 1360, height: 900 }, acceptDownloads: true });
    const page = await desktopCtx.newPage();
    await page.goto(rootBase + 'index.html', { waitUntil: 'networkidle' });
    await page.waitForTimeout(400);

    fs.mkdirSync(MEDIA_DIR, { recursive: true });
    await page.screenshot({ path: path.join(MEDIA_DIR, 'sounder-static-v10-navbar-credit.png'), fullPage: false });

    const simResult = await page.evaluate(() => {
      const weights = window.SounderWidget.TIER_WEIGHTS;
      const cohort = [
        { slug: 'sub', name: 'Sub', tier: 'subordinate_hog' },
        { slug: 'dom', name: 'Dom', tier: 'dominant_hog' },
        { slug: 'mat', name: 'Mat', tier: 'matriarch' }
      ];
      const counts = { subordinate_hog: 0, dominant_hog: 0, matriarch: 0 };
      const N = 20000;
      for (let i = 0; i < N; i++) {
        counts[window.SounderWidget.pickWeighted(cohort).tier]++;
      }
      return { weights, counts, N };
    });
    assert.deepEqual(simResult.weights, { subordinate_hog: 1, dominant_hog: 2, matriarch: 3 });
    assert.ok(simResult.counts.matriarch > simResult.counts.dominant_hog && simResult.counts.dominant_hog > simResult.counts.subordinate_hog);
    const totalW = 6; // 1 + 2 + 3
    assert.ok(Math.abs(simResult.counts.matriarch / simResult.N - 3 / totalW) < 0.015);
    assert.ok(Math.abs(simResult.counts.dominant_hog / simResult.N - 2 / totalW) < 0.015);
    assert.ok(Math.abs(simResult.counts.subordinate_hog / simResult.N - 1 / totalW) < 0.015);
    console.log(`   PASS: 20,000 draws => Matriarchs=${(simResult.counts.matriarch / 200).toFixed(2)}% (exp 50.0%), Dominant=${(simResult.counts.dominant_hog / 200).toFixed(2)}% (exp 33.3%), Subordinate=${(simResult.counts.subordinate_hog / 200).toFixed(2)}% (exp 16.7%)`);

    const heights = await page.evaluate(() => {
      const getH = (sel) => document.querySelector(`${sel} .sounder-widget-host`)?.shadowRoot?.querySelector('.sw-bar')?.getBoundingClientRect().height || 0;
      return { sub: getH('#tier-mount-subordinate'), dom: getH('#tier-mount-dominant'), mat: getH('#tier-mount-matriarch') };
    });
    assert.ok(heights.mat > heights.dom && heights.dom > heights.sub, `Banner heights must increase by tier: ${JSON.stringify(heights)}`);

    // Open Matriarch Showcase Drawer, verify automatic outbound UTM tags, & capture Tiers screenshot
    await page.click('#btn-toggle-matriarch-drawer');
    await page.waitForTimeout(250);
    const utmCheck = await page.evaluate(() => {
      const host = document.querySelector('#tier-mount-matriarch .sounder-widget-host');
      const sr = host?.shadowRoot;
      const mainHref = sr?.querySelector('.sw-main-cta')?.getAttribute('href') || '';
      const offHref = sr?.querySelector('.sw-offering-card')?.getAttribute('href') || '';
      const sponsorHref = sr?.querySelector('.sw-sponsor-link')?.getAttribute('href') || '';
      const preserveSample = window.SounderWidget.buildUtmUrl('https://example.com/shop?ref=abc#deals', {
        medium: 'banner', hostCampaign: 'my-shop', companySlug: 'acorn-ledger', tier: 'matriarch'
      });
      return { mainHref, offHref, sponsorHref, preserveSample };
    });
    assert.ok(utmCheck.mainHref.includes('utm_source=sounder') && utmCheck.mainHref.includes('utm_medium=banner') && utmCheck.mainHref.includes('utm_content='), `Bad banner UTM: ${utmCheck.mainHref}`);
    assert.ok(utmCheck.offHref.includes('utm_source=sounder') && utmCheck.offHref.includes('utm_medium=showcase'), `Bad offering UTM: ${utmCheck.offHref}`);
    assert.ok(utmCheck.sponsorHref.includes('utm_source=sounder') && utmCheck.sponsorHref.includes('utm_medium=sponsor'), `Bad sponsor UTM: ${utmCheck.sponsorHref}`);
    assert.ok(utmCheck.preserveSample.includes('ref=abc') && utmCheck.preserveSample.includes('utm_source=sounder') && utmCheck.preserveSample.endsWith('#deals'), `UTM URL builder dropped query/hash: ${utmCheck.preserveSample}`);
    console.log('   PASS: Outbound UTM tagging verified on banner CTA, showcase offerings, sponsor links & query/hash preservation!');

    await page.evaluate(() => {
      const el = document.querySelector('.tier-showcase-stack');
      if (el) window.scrollTo({ top: el.getBoundingClientRect().top + window.scrollY - 82, behavior: 'instant' });
    });
    await page.waitForTimeout(200);
    await page.screenshot({ path: path.join(MEDIA_DIR, 'sounder-static-v4-editorial-tiers.png'), fullPage: false });

    // 4) Periodic weighted auto-rotation + hover pause + cross-user category pool on demo-host.html
    console.log('4) Verifying periodic auto-rotation (1s), pause-on-hover, cross-user category pool & top-banner non-overlap...');
    await page.goto(rootBase + 'demo-host.html', { waitUntil: 'networkidle' });
    await page.waitForTimeout(300);
    const desktopDemoLayout = await assertTopBannerAboveHostHeader(page, 'desktop demo-host.html');
    await assertNoLayoutOverflow(page, 'desktop demo-host.html');

    await page.evaluate(async () => {
      await window.SounderWidget.mountPageBanner({
        company: 'pinecone-mail',
        position: 'top',
        theme: 'woodland',
        categories: ['Developer Tools'],
        rotateIntervalSec: 1
      });
    });
    const poolInfo = await page.evaluate(() => {
      const pool = window.SounderWidget.getActiveInstance().getPool();
      return {
        categories: [...new Set(pool.map(c => c.category))],
        owners: [...new Set(pool.map(c => c.ownerHandle))]
      };
    });
    assert.deepEqual(poolInfo.categories, ['Developer Tools']);
    assert.ok(poolInfo.owners.length >= 2);

    const seenSlugs = [];
    for (let step = 0; step < 4; step++) {
      const cur = await page.evaluate(() => {
        const bar = document.querySelector('#sounder-fixed-banner-root .sounder-widget-host')?.shadowRoot?.querySelector('.sw-bar');
        return { slug: bar?.getAttribute('data-company'), cat: bar?.getAttribute('data-category'), owner: bar?.getAttribute('data-owner') };
      });
      assert.equal(cur.cat, 'Developer Tools');
      if (seenSlugs.length === 0 || seenSlugs[seenSlugs.length - 1].slug !== cur.slug) seenSlugs.push(cur);
      if (step < 3) await page.waitForTimeout(1150);
    }
    assert.ok(seenSlugs.length >= 2);
    assert.ok(new Set(seenSlugs.map(s => s.owner)).size >= 2);

    // Pause while hovering
    const barBox = await page.evaluate(() => document.querySelector('#sounder-fixed-banner-root').getBoundingClientRect());
    await page.mouse.move(barBox.left + 80, barBox.top + 20);
    const beforeHover = await page.evaluate(() => document.querySelector('#sounder-fixed-banner-root .sounder-widget-host')?.shadowRoot?.querySelector('.sw-bar')?.getAttribute('data-company'));
    await page.waitForTimeout(1500);
    const duringHover = await page.evaluate(() => document.querySelector('#sounder-fixed-banner-root .sounder-widget-host')?.shadowRoot?.querySelector('.sw-bar')?.getAttribute('data-company'));
    assert.equal(duringHover, beforeHover, 'Auto-rotation must pause while hovered');
    await page.mouse.move(10, 500);

    // Regression test: clicking multiple category chips rapidly on demo-host.html NEVER duplicates the top banner!
    await page.goto(rootBase + 'demo-host.html', { waitUntil: 'networkidle' });
    await page.waitForTimeout(250);
    const catSequence = ['Developer Tools', 'Design & Creative', 'Marketing & Growth', 'Payments & Finance', '__all__'];
    for (const catVal of catSequence) {
      await page.click(`#demo-category-chips input[value="${catVal}"]`, { force: true });
      await page.waitForTimeout(250);
      const bannerCount = await page.evaluate(() => document.querySelectorAll('#sounder-fixed-banner-root, [data-sounder-fixed-root]').length);
      assert.equal(bannerCount, 1, `Duplicate banner detected after selecting "${catVal}": count=${bannerCount}`);
      await assertTopBannerAboveHostHeader(page, `demo-host.html after category=${catVal}`);
    }
    // Also fire 3 rapid back-to-back category clicks without waiting between them to stress-test async race
    await page.click('#demo-category-chips input[value="Developer Tools"]', { force: true });
    await page.click('#demo-category-chips input[value="Design & Creative"]', { force: true });
    await page.click('#demo-category-chips input[value="Marketing & Growth"]', { force: true });
    await page.waitForTimeout(500);
    const rapidCount = await page.evaluate(() => document.querySelectorAll('#sounder-fixed-banner-root, [data-sounder-fixed-root]').length);
    assert.equal(rapidCount, 1, `Duplicate banner detected after rapid category clicks: count=${rapidCount}`);
    await assertTopBannerAboveHostHeader(page, 'demo-host.html after rapid category clicks');

    // Verify no duplicate rotation timers fire (at 1s interval, at most 2 impressions over 1.3s)
    await page.evaluate(async () => {
      window.__sounderImpCount = 0;
      window.addEventListener('sounder:interaction', (e) => {
        if (e.detail?.type === 'impression') window.__sounderImpCount++;
      });
      await window.SounderWidget.mountPageBanner({
        company: 'pinecone-mail',
        position: 'top',
        theme: 'woodland',
        categories: ['Developer Tools'],
        rotateIntervalSec: 1
      });
    });
    await page.waitForTimeout(1300);
    const impCount = await page.evaluate(() => window.__sounderImpCount);
    assert.ok(impCount >= 1 && impCount <= 3, `Unexpected impression count (possible duplicate timers): ${impCount}`);
    console.log(`   PASS: Auto-rotated across ${seenSlugs.length} companies, paused on hover, rapid category clicks strictly kept 1 top banner & single timer!`);

    // 5) Dashboard: Category Picker, dynamic embed <script>, Pack Tiers direct switching (no Billing/PayPal), clean copy across all 3 tabs
    console.log('5) Verifying Dashboard category picker, dynamic embed <script>, Pack Tiers direct switching & Editorial Dashboard screenshot...');
    await page.goto(rootBase + 'login.html', { waitUntil: 'networkidle' });
    await page.click('#btn-fill-demo');
    await Promise.all([page.waitForURL('**/dashboard.html'), page.click('#login-form button[type="submit"]')]);
    await page.waitForSelector('#dash-main:not([hidden])');

    assert.equal(await page.locator('.tab-btn[data-tab="json"]').count(), 0);
    const secondTabText = await page.locator('.tab-btn[data-tab="billing"]').textContent();
    assert.equal(secondTabText.trim(), '2. Pack Tiers', `Expected second tab "2. Pack Tiers", got "${secondTabText}"`);

    await page.click('label[data-cat-chip="Developer Tools"]');
    await page.click('label[data-cat-chip="Design & Creative"]');
    await page.waitForTimeout(200);
    const embedWithCats = await page.locator('#dash-embed-code').textContent();
    assert.ok(embedWithCats.includes('data-categories="Developer Tools,Design & Creative"'));

    await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
    await page.waitForTimeout(150);
    await page.screenshot({ path: path.join(MEDIA_DIR, 'sounder-static-v5-dashboard-3d-buttons.png'), fullPage: false });

    // Test direct tier switching on "2. Pack Tiers" tab (no PayPal / no payment)
    await page.click('.tab-btn[data-tab="billing"]');
    await page.waitForTimeout(150);
    await page.click('[data-preview-tier="dominant_hog"]');
    await page.waitForTimeout(150);
    const badgeAfterSwitch = await page.locator('#dash-tier-badge').textContent();
    assert.ok(badgeAfterSwitch.includes('Dominant Hogs') && badgeAfterSwitch.includes('2×'), `Expected Dominant Hogs 2x badge, got ${badgeAfterSwitch}`);

    for (const tab of ['companies', 'billing', 'analytics']) {
      await page.click(`.tab-btn[data-tab="${tab}"]`);
      await page.waitForTimeout(200);
      await assertCleanVisibleCopy(page, `dashboard.html [tab=${tab}]`);
    }

    // Verify 3. Banner Activity: Account Overview exact sum, Individual Business scope, Pack Network scope, SVG graphs & CSV export
    await page.click('.tab-btn[data-tab="analytics"]');
    await page.waitForTimeout(300);

    // 1) Default Account Overview sums strictly founder's 3 websites
    const accountImps = Number((await page.locator('#stat-impressions').textContent()).replace(/,/g, ''));
    const accountRowSum = await page.evaluate(() => {
      const cells = [...document.querySelectorAll('#analytics-table-body td[data-label="Views"]')];
      return cells.reduce((sum, td) => sum + Number(td.textContent.replace(/,/g, '')), 0);
    });
    assert.equal(accountImps, accountRowSum, `Account Overview views (${accountImps}) must exactly equal sum of user's businesses (${accountRowSum})`);
    assert.equal(Number(await page.locator('#stat-active-sites').textContent()), 3, 'Account Overview should cover founder’s 3 websites');

    // Verify all 3 data-driven SVG charts rendered cleanly
    const svgCounts = await page.evaluate(() => ({
      trend: document.querySelectorAll('#chart-daily-trend svg polyline, #chart-daily-trend svg circle').length,
      compare: document.querySelectorAll('#chart-biz-compare svg rect').length,
      mix: document.querySelectorAll('#chart-interactions svg rect').length
    }));
    assert.ok(svgCounts.trend >= 14 && svgCounts.compare >= 6 && svgCounts.mix >= 8, `Expected non-empty data-driven SVG charts: ${JSON.stringify(svgCounts)}`);

    // Capture v7 analytics graphs screenshot in Account Overview
    await page.evaluate(() => {
      const el = document.querySelector('[data-panel="analytics"]');
      if (el) window.scrollTo({ top: el.getBoundingClientRect().top + window.scrollY - 76, behavior: 'instant' });
    });
    await page.waitForTimeout(200);
    await page.screenshot({ path: path.join(MEDIA_DIR, 'sounder-static-v7-analytics-graphs.png'), fullPage: false });

    // 2) Switch to Individual Business ("pinecone-mail") and verify scoped KPI + CSV download
    await page.click('[data-analytics-scope="company:pinecone-mail"]');
    await page.waitForTimeout(200);
    const pineconeImps = Number((await page.locator('#stat-impressions').textContent()).replace(/,/g, ''));
    assert.ok(pineconeImps >= 2140 && pineconeImps < accountImps, `Individual business views (${pineconeImps}) should be less than Account total (${accountImps})`);

    const [csvDl] = await Promise.all([
      page.waitForEvent('download'),
      page.click('#btn-export-stats-csv')
    ]);
    assert.equal(csvDl.suggestedFilename(), 'sounder-pinecone-mail-activity.csv');
    const csvContent = fs.readFileSync(await csvDl.path(), 'utf8');
    assert.ok(csvContent.includes('pinecone-mail') && csvContent.includes('showcase_opens') && !csvContent.includes('acorn-ledger'), 'Individual CSV export should contain only pinecone-mail');

    // 3) Switch to Pack Network and verify pack-wide total >= 14,820
    await page.click('[data-analytics-scope="network"]');
    await page.waitForTimeout(200);
    const packImps = Number((await page.locator('#stat-impressions').textContent()).replace(/,/g, ''));
    assert.ok(packImps >= 14820, `Pack Network views (${packImps}) should be >= 14820`);
    await page.click('[data-analytics-scope="account"]');
    await page.waitForTimeout(150);

    // 5b) Existing user multi-business + unique product isolation test + v7 screenshot
    console.log('5b) Verifying existing user adding new business with unique products + isolation across Dashboard, Showcase Drawer & Directory...');
    await page.click('.tab-btn[data-tab="companies"]');
    await page.waitForTimeout(150);
    // Switch founder back to matriarch so all 4 products show in showcase drawer
    await page.click('.tab-btn[data-tab="billing"]');
    await page.click('[data-preview-tier="matriarch"]');
    await page.click('.tab-btn[data-tab="companies"]');
    await page.waitForTimeout(150);

    await page.click('#btn-add-company-inline');
    await page.waitForTimeout(150);
    await page.fill('#co-name', 'Cedar Roast Coffee');
    await page.fill('#co-url', 'https://cedarroast.demo');
    await page.fill('#co-tagline-a', 'Small-batch woodland coffee roasted every Tuesday.');
    await page.click('#btn-add-offering');
    await page.waitForTimeout(120);
    await page.fill('#offerings-list .offering-editor-row:nth-child(1) .off-title', 'Whole Bean Sampler');
    await page.fill('#offerings-list .offering-editor-row:nth-child(1) .off-price', '$22 box');
    await page.click('#btn-add-offering');
    await page.waitForTimeout(120);
    await page.fill('#offerings-list .offering-editor-row:nth-child(2) .off-title', 'Pour-Over Mug');
    await page.fill('#offerings-list .offering-editor-row:nth-child(2) .off-price', '$28 once');
    await page.click('#company-edit-form button[type="submit"]');
    await page.waitForTimeout(200);

    // Reorder item #2 ("Pour-Over Mug") to top via ↑ button
    await page.click('#offerings-list .offering-editor-row:nth-child(2) .off-move-up');
    await page.waitForTimeout(200);

    // Verify overview grid shows all 4 businesses with strictly isolated product tags
    const bizOverview = await page.evaluate(() => {
      return [...document.querySelectorAll('#business-overview-grid .business-overview-card')].map(card => ({
        text: card.innerText
      }));
    });
    assert.equal(bizOverview.length, 4, `Expected 4 businesses on founder account, got ${bizOverview.length}`);
    const cedarCard = bizOverview.find(c => c.text.includes('Cedar Roast Coffee'));
    const pineconeCard = bizOverview.find(c => c.text.includes('Pinecone Mail'));
    assert.ok(cedarCard.text.includes('Pour-Over Mug') && cedarCard.text.includes('Whole Bean Sampler') && !cedarCard.text.includes('Instant Email Delivery'));
    assert.ok(pineconeCard.text.includes('Instant Email Delivery') && !pineconeCard.text.includes('Whole Bean Sampler'));

    // Capture v7 screenshot showing multiple businesses + unique product catalogs
    await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
    await page.waitForTimeout(200);
    await page.screenshot({ path: path.join(MEDIA_DIR, 'sounder-static-v7-multi-business-products.png'), fullPage: false });

    // Verify Shadow DOM showcase drawer for Cedar Roast Coffee displays ONLY its own products (and in reordered order!)
    const cedarDrawerTitles = await page.evaluate(() => {
      const sr = document.querySelector('#dash-own-card-preview .sounder-widget-host')?.shadowRoot;
      return [...(sr?.querySelectorAll('.sw-off-title') || [])].map(el => el.textContent.trim());
    });
    assert.deepEqual(cedarDrawerTitles, ['Pour-Over Mug', 'Whole Bean Sampler']);

    // Verify newly added business ("Cedar Roast Coffee") appears in Analytics scope bar & updates Account Overview when sample activity is added
    await page.click('.tab-btn[data-tab="analytics"]');
    await page.waitForTimeout(200);
    await page.click('[data-analytics-scope="company:cedar-roast-coffee"]');
    await page.waitForTimeout(150);
    assert.equal(Number((await page.locator('#stat-impressions').textContent()).replace(/,/g, '')), 0, 'Brand-new business starts at 0 views');
    await page.click('#btn-sim-stats');
    await page.waitForTimeout(200);
    assert.equal(Number((await page.locator('#stat-impressions').textContent()).replace(/,/g, '')), 12, 'Sample activity should add +12 views to Cedar Roast Coffee');
    await page.click('[data-analytics-scope="account"]');
    await page.waitForTimeout(150);
    assert.equal(Number(await page.locator('#stat-active-sites').textContent()), 4, 'Account Overview should now include all 4 businesses');

    // Verify directory.html reflects Cedar Roast Coffee's unique products strictly isolated from Pinecone Mail
    await page.goto(rootBase + 'directory.html', { waitUntil: 'networkidle' });
    await page.waitForTimeout(200);
    const dirIsolation = await page.evaluate(() => ({
      cedar: document.getElementById('cedar-roast-coffee')?.innerText || '',
      pinecone: document.getElementById('pinecone-mail')?.innerText || ''
    }));
    assert.ok(dirIsolation.cedar.includes('Pour-Over Mug') && dirIsolation.cedar.includes('Whole Bean Sampler') && !dirIsolation.cedar.includes('Instant Email Delivery'));
    assert.ok(dirIsolation.pinecone.includes('Instant Email Delivery') && !dirIsolation.pinecone.includes('Pour-Over Mug'));

    // 5c) Brand-new signed-up user adding 2 businesses each with distinct products
    console.log('5c) Verifying brand-new signed-up user adding 2 businesses with distinct isolated products...');
    const regCtx = await browser.newContext({ viewport: { width: 1360, height: 900 } });
    const regPage = await regCtx.newPage();
    await regPage.goto(rootBase + 'register.html', { waitUntil: 'networkidle' });
    await regPage.fill('#reg-name', 'Maple Craft');
    await regPage.fill('#reg-handle', 'maple-craft');
    await regPage.fill('#reg-email', 'maple@craft.demo');
    await regPage.fill('#reg-password', 'woodland-pass-7');
    await regPage.selectOption('#reg-tier', 'dominant_hog');
    await regPage.fill('#reg-co-name', 'Maple Candles');
    await regPage.fill('#reg-co-url', 'https://maplecandles.demo');
    await regPage.fill('#reg-co-tagline', 'Hand-poured soy candles scented like evergreen trails.');
    await Promise.all([regPage.waitForURL('**/dashboard.html'), regPage.click('#register-form button[type="submit"]')]);
    await regPage.waitForSelector('#dash-main:not([hidden])');

    // Add unique product to Business #1 (Maple Candles)
    await regPage.click('#btn-add-offering');
    await regPage.waitForTimeout(120);
    await regPage.fill('#offerings-list .offering-editor-row:nth-child(1) .off-title', 'Pinewood Soy Candle');
    await regPage.fill('#offerings-list .offering-editor-row:nth-child(1) .off-price', '$24 jar');
    await regPage.click('#company-edit-form button[type="submit"]');
    await regPage.waitForTimeout(180);

    // Add Business #2 (Maple Ceramics) with its own distinct product
    await regPage.click('#btn-add-company-inline');
    await regPage.waitForTimeout(150);
    await regPage.fill('#co-name', 'Maple Ceramics');
    await regPage.fill('#co-url', 'https://mapleceramics.demo');
    await regPage.fill('#co-tagline-a', 'Wheel-thrown stoneware mugs and woodland teapots.');
    await regPage.click('#btn-add-offering');
    await regPage.waitForTimeout(120);
    await regPage.fill('#offerings-list .offering-editor-row:nth-child(1) .off-title', 'Stoneware Teapot');
    await regPage.fill('#offerings-list .offering-editor-row:nth-child(1) .off-price', '$54 piece');
    await regPage.click('#company-edit-form button[type="submit"]');
    await regPage.waitForTimeout(180);

    // Assert strict isolation in Showcase Drawer & Directory
    const ceramicDrawer = await regPage.evaluate(() => {
      const sr = document.querySelector('#dash-own-card-preview .sounder-widget-host')?.shadowRoot;
      return [...(sr?.querySelectorAll('.sw-off-title') || [])].map(el => el.textContent.trim());
    });
    assert.deepEqual(ceramicDrawer, ['Stoneware Teapot']);

    await regPage.goto(rootBase + 'directory.html', { waitUntil: 'networkidle' });
    await regPage.waitForTimeout(200);
    const newDir = await regPage.evaluate(() => ({
      candles: document.getElementById('maple-candles')?.innerText || '',
      ceramics: document.getElementById('maple-ceramics')?.innerText || ''
    }));
    assert.ok(newDir.candles.includes('Pinewood Soy Candle') && !newDir.candles.includes('Stoneware Teapot'));
    assert.ok(newDir.ceramics.includes('Stoneware Teapot') && !newDir.ceramics.includes('Pinewood Soy Candle'));
    await regCtx.close();
    console.log('   PASS: Existing & newly signed-up multi-business product isolation verified across Dashboard, Drawer & Directory!');

    // 5d) Real Out-of-the-Box Payment UX (blank checkout URLs): pricing.html intent preservation,
    //     always-visible Upgrade/Portal buttons, Checkout & Verification Modal, tamper-resistance & v9 screenshots!
    console.log('5d) Verifying out-of-the-box payment UX, pricing->login->dashboard intent flow, Checkout Modal & v9 screenshots...');
    const billCtx = await browser.newContext({ viewport: { width: 1360, height: 900 } });
    const billPage = await billCtx.newPage();

    // A) Signed-out click on pricing.html preserves tier intent through login -> lands on 2. Pack Tiers with modal open!
    await billPage.goto(rootBase + 'pricing.html', { waitUntil: 'networkidle' });
    await Promise.all([
      billPage.waitForURL('**/login.html*'),
      billPage.click('[data-tier-cta="dominant_hog"]')
    ]);
    await billPage.waitForSelector('#login-intent-banner:not([hidden])');
    const intentText = await billPage.locator('#login-intent-banner').textContent();
    assert.ok(intentText.includes('Dominant Hogs'), `Expected intent banner for Dominant Hogs, got: ${intentText}`);

    await billPage.fill('#login-email', 'dev@snoutdev.demo');
    await billPage.fill('#login-password', 'snout-demo-password-2026');
    await Promise.all([
      billPage.waitForURL('**/dashboard.html*'),
      billPage.click('#login-form button[type="submit"]')
    ]);
    await billPage.waitForSelector('#dash-main:not([hidden])');
    await billPage.waitForSelector('#sounder-checkout-modal');
    await assertCleanVisibleCopy(billPage, 'dashboard.html [checkout modal from pricing]');
    await billPage.click('#btn-modal-close');

    // B) Signed-in click on pricing.html opens Checkout Modal directly right on pricing.html (no confusing redirect!)
    await billPage.goto(rootBase + 'pricing.html', { waitUntil: 'networkidle' });
    await billPage.click('[data-tier-cta="matriarch"]');
    await billPage.waitForSelector('#sounder-checkout-modal');
    assert.ok(billPage.url().includes('pricing.html'), 'Signed-in Upgrade click on pricing.html must open modal in place');
    await billPage.click('#btn-modal-close');

    // C) Attempt URL spoofing ?paid=true&tier=matriarch on REAL default config (no mocks!)
    await billPage.goto(rootBase + 'dashboard.html?paid=true&tier=matriarch', { waitUntil: 'networkidle' });
    await billPage.waitForSelector('#dash-main:not([hidden])');
    await billPage.click('.tab-btn[data-tab="billing"]');
    await billPage.waitForTimeout(250);
    const verifiedHeading = await billPage.locator('#verified-membership-heading').textContent();
    assert.ok(verifiedHeading.includes('Subordinate Hog'), `URL spoofing must NOT grant paid status; got: ${verifiedHeading}`);

    // Assert Upgrade & Manage Subscription buttons are ALWAYS VISIBLE out of the box (even with blank config!)
    const defaultVisibility = await billPage.evaluate(() => ({
      domHidden: document.getElementById('btn-checkout-dominant')?.hidden,
      matHidden: document.getElementById('btn-checkout-matriarch')?.hidden,
      portalHidden: document.getElementById('btn-manage-subscription')?.hidden
    }));
    assert.equal(defaultVisibility.domHidden, false, 'Upgrade to Dominant Hogs button must be visible out of the box');
    assert.equal(defaultVisibility.matHidden, false, 'Upgrade to Matriarchs button must be visible out of the box');
    assert.equal(defaultVisibility.portalHidden, false, 'Manage Subscription button must be visible out of the box');

    // Capture v9 Screenshot #1: REAL default 2. Pack Tiers (no mocked config!)
    await billPage.evaluate(() => {
      const el = document.querySelector('[data-panel="billing"]');
      if (el) window.scrollTo({ top: el.getBoundingClientRect().top + window.scrollY - 76, behavior: 'instant' });
    });
    await billPage.waitForTimeout(150);
    await billPage.screenshot({ path: path.join(MEDIA_DIR, 'sounder-static-v9-pack-tiers-live.png'), fullPage: false });

    // Click Manage Subscription -> opens friendly portal modal
    await billPage.click('#btn-manage-subscription');
    await billPage.waitForSelector('#sounder-portal-modal');
    await assertCleanVisibleCopy(billPage, 'dashboard.html [portal modal]');
    await billPage.click('#btn-modal-close');

    // Click Upgrade to Matriarchs -> opens Checkout & Verification Modal -> capture v9 Screenshot #2 -> walk through simulation
    await billPage.click('#btn-checkout-matriarch');
    await billPage.waitForSelector('#sounder-checkout-modal');
    await billPage.waitForTimeout(150);
    await billPage.screenshot({ path: path.join(MEDIA_DIR, 'sounder-static-v9-checkout-modal.png'), fullPage: false });

    await billPage.click('#btn-modal-sim-confirm');
    await billPage.waitForTimeout(600);
    const simResultText = await billPage.locator('#modal-sim-result').textContent();
    assert.ok(simResultText.includes('Demo Preview Confirmed'), `Expected demo confirmation message, got: ${simResultText}`);
    await billPage.click('#btn-modal-close');
    // Committed verified rank MUST STILL remain Subordinate Hog!
    assert.ok((await billPage.locator('#verified-membership-heading').textContent()).includes('Subordinate Hog'));

    // D) Verify live configured checkout URLs append reference_id & customer_email cleanly
    const builtCheckout = await billPage.evaluate(() =>
      window.SounderStore.buildCheckoutUrl('https://buy.polar.sh/polar_cl_dom?src=pack', { handle: 'snout-dev', email: 'dev@snoutdev.demo' })
    );
    assert.ok(builtCheckout.includes('src=pack') && builtCheckout.includes('reference_id=snout-dev') && builtCheckout.includes('customer_email=dev%40snoutdev.demo'));

    await billPage.route('**/data/config.json', async (route) => {
      const real = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/config.json'), 'utf8'));
      real.billing = {
        provider: 'polar',
        dominantCheckoutUrl: 'https://buy.polar.sh/polar_cl_dominant_demo',
        matriarchCheckoutUrl: 'https://buy.polar.sh/polar_cl_matriarch_demo',
        customerPortalUrl: 'https://polar.sh/sounder/portal'
      };
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(real) });
    });
    await billPage.reload({ waitUntil: 'networkidle' });
    await billPage.waitForSelector('#dash-main:not([hidden])');
    await billPage.click('.tab-btn[data-tab="billing"]');
    await billPage.waitForTimeout(200);
    await assertCleanVisibleCopy(billPage, 'dashboard.html [tab=billing live checkout]');

    const renderedBilling = await billPage.evaluate(() => ({
      domHref: document.getElementById('btn-checkout-dominant')?.getAttribute('href') || '',
      matHref: document.getElementById('btn-checkout-matriarch')?.getAttribute('href') || '',
      portalHref: document.getElementById('btn-manage-subscription')?.getAttribute('href') || ''
    }));
    assert.ok(renderedBilling.domHref.includes('reference_id=snout-dev') && renderedBilling.domHref.includes('customer_email=dev%40snoutdev.demo'));
    assert.ok(renderedBilling.matHref.includes('reference_id=snout-dev') && renderedBilling.matHref.includes('customer_email=dev%40snoutdev.demo'));
    assert.equal(renderedBilling.portalHref, 'https://polar.sh/sounder/portal');
    await billCtx.close();
    console.log('   PASS: Out-of-the-box payment UX, intent flow, Checkout Modal, tamper-resistance & live URLs verified!');

    // 6) Strict Mobile Overflow & Top-Banner Audit across 360x800, 375x812, 390x844
    console.log('6) Auditing ALL 11 pages + 3 dashboard tabs across 360x800, 375x812 & 390x844 mobile viewports...');
    for (const vp of [{ width: 360, height: 800 }, { width: 375, height: 812 }, { width: 390, height: 844 }]) {
      const mCtx = await browser.newContext({ viewport: vp, hasTouch: true, isMobile: true });
      const mPage = await mCtx.newPage();
      const mErrors = [];
      mPage.on('console', msg => { if (msg.type() === 'error') mErrors.push(msg.text()); });
      mPage.on('pageerror', err => mErrors.push(err.message));

      await mPage.goto(rootBase + 'login.html', { waitUntil: 'networkidle' });
      await mPage.click('#btn-fill-demo');
      await Promise.all([mPage.waitForURL('**/dashboard.html'), mPage.click('#login-form button[type="submit"]')]);
      await mPage.waitForSelector('#dash-main:not([hidden])');

      for (const p of checkPages) {
        await mPage.goto(rootBase + p, { waitUntil: 'networkidle' });
        await mPage.waitForTimeout(200);
        const tag = `${vp.width}x${vp.height} ${p}`;
        await assertNoLayoutOverflow(mPage, tag);
        if (p === 'demo-host.html') {
          await assertTopBannerAboveHostHeader(mPage, tag);
        }
        if (p === 'index.html' && vp.width === 375) {
          await mPage.screenshot({ path: path.join(MEDIA_DIR, 'sounder-static-v5-mobile-3d-buttons.png'), fullPage: false });
        }
        if (p === 'dashboard.html') {
          for (const tab of ['companies', 'billing', 'analytics']) {
            await mPage.click(`.tab-btn[data-tab="${tab}"]`);
            await mPage.waitForTimeout(150);
            await assertNoLayoutOverflow(mPage, `${tag} [tab=${tab}]`);
          }
          // Also verify Checkout Modal has zero overflow on narrow 360px mobile!
          if (vp.width === 360) {
            await mPage.click('.tab-btn[data-tab="billing"]');
            await mPage.click('#btn-checkout-matriarch');
            await mPage.waitForSelector('#sounder-checkout-modal');
            await mPage.waitForTimeout(150);
            await assertNoLayoutOverflow(mPage, `${tag} [checkout modal]`);
            await mPage.click('#btn-modal-close');
          }
        }
      }

      assert.deepEqual(mErrors, [], `Mobile console errors at ${vp.width}x${vp.height}: ${mErrors.join('; ')}`);
      await mCtx.close();
      console.log(`   PASS [${vp.width}x${vp.height}]: All 11 pages + 3 dashboard tabs passed with ZERO element overflow!`);
    }

    await desktopCtx.close();
  } finally {
    await browser.close();
    server.close();
  }
}

runStaticFileChecks();
await runWorkerUnitTests();
runPolarTierSyncUnitTests();
await runBrowserChecks();
console.log('\nALL SOUNDER V8 VERIFICATION TESTS PASSED!');
