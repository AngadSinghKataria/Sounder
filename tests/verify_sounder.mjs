/**
 * Comprehensive Automated Verification Suite for Sounder (Zero-Backend Static Edition)
 * Verifies:
 *  - Static architecture, PBKDF2-SHA256 user JSON files (no plaintext passwords), relative URLs
 *  - Serving at BOTH `/` AND `/Sounder/` (GitHub Pages project subpath) with zero 404s/console errors
 *  - Weighted probability distribution in js/widget.js (Matriarchs 7 > Dominant Hogs 3 > Subordinate Hog 1)
 *  - 3 distinct Shadow DOM tier banner heights/styles + hover/tap Products & Services + Self-Sold Ad Space drawer
 *  - Demo founder login, new user registration, multi-company creation, editable JSON validation/download/import
 *  - Direct PayPal One-Time & Monthly Subscription links on pricing.html and dashboard.html
 *  - Full SEO/AEO files (robots.txt, sitemap.xml, llms.txt, JSON-LD, meta tags, noindex)
 *  - Desktop (1360x900) and Mobile (390x844) layout with zero horizontal overflow + 4 screenshots
 */
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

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
      // Support BOTH root `/` AND GitHub Pages subpath `/Sounder/`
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
  console.log('1) Checking static files, PBKDF2-SHA256 user JSONs, relative paths & SEO/AEO...');
  for (const required of ['.nojekyll', 'robots.txt', 'sitemap.xml', 'llms.txt', 'data/config.json', 'data/users/index.json', 'assets/img/og-card.png']) {
    assert.ok(fs.existsSync(path.join(ROOT, required)), `Missing required file: ${required}`);
  }

  const config = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/config.json'), 'utf8'));
  assert.deepEqual(config.tierWeights, { subordinate_hog: 1, dominant_hog: 3, matriarch: 7 });
  assert.ok(config.tiers.dominant_hog.paypalOneTimeUrl.includes('paypal.com'));
  assert.ok(config.tiers.dominant_hog.paypalSubscriptionUrl.includes('paypal.com'));
  assert.ok(config.tiers.matriarch.paypalOneTimeUrl.includes('paypal.com'));
  assert.ok(config.tiers.matriarch.paypalSubscriptionUrl.includes('paypal.com'));

  const indexJson = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/users/index.json'), 'utf8'));
  assert.ok(indexJson.users.length >= 6, `Expected >= 6 seeded users, got ${indexJson.users.length}`);
  const tiersSeen = new Set();
  let founderChecked = false;
  for (const fname of indexJson.users) {
    const raw = fs.readFileSync(path.join(ROOT, 'data/users', fname), 'utf8');
    assert.ok(!raw.includes('"password"'), `Plaintext "password" field found in ${fname}`);
    assert.ok(!raw.includes('sounder-demo-pass'), `Plaintext demo password leaked in ${fname}`);
    const doc = JSON.parse(raw);
    assert.equal(doc.auth.hashAlgo, 'PBKDF2-SHA256');
    assert.ok(doc.auth.salt.length >= 16 && doc.auth.passwordHash.length === 64);
    tiersSeen.add(doc.tier);
    if (doc.email === 'founder@sounder.demo') {
      founderChecked = true;
      assert.ok(doc.companies.length >= 2, 'Demo founder must own 2+ companies');
    }
  }
  assert.ok(founderChecked, 'Demo founder founder@sounder.demo must exist');
  assert.equal(tiersSeen.size, 3, 'All 3 Wild Boar tiers must be represented in seeded users');

  // Verify no root-absolute asset/data paths in HTML/CSS/JS
  const publicPages = ['index.html', 'directory.html', 'pricing.html', 'about.html', 'docs.html', 'demo-host.html', 'privacy.html', 'terms.html'];
  const authPages = ['login.html', 'register.html', 'dashboard.html'];
  const titles = new Set();

  for (const page of [...publicPages, ...authPages]) {
    const html = fs.readFileSync(path.join(ROOT, page), 'utf8');
    assert.ok(!/(href|src)=["']\/(css|js|data|assets)\//.test(html), `Root-absolute asset path found in ${page}`);
    const titleMatch = html.match(/<title>([^<]+)<\/title>/i);
    assert.ok(titleMatch, `Missing <title> in ${page}`);
    titles.add(titleMatch[1]);

    if (publicPages.includes(page)) {
      assert.ok(/<meta name="description"/i.test(html), `Missing meta description in ${page}`);
      assert.ok(/<link rel="canonical"/i.test(html), `Missing canonical in ${page}`);
      assert.ok(/property="og:title"/i.test(html), `Missing og:title in ${page}`);
      assert.ok(/property="og:image"/i.test(html), `Missing og:image in ${page}`);
      assert.ok(/name="twitter:card"/i.test(html), `Missing twitter:card in ${page}`);
      const ldMatches = [...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/gi)];
      assert.ok(ldMatches.length >= 1, `Missing JSON-LD in ${page}`);
      for (const m of ldMatches) {
        JSON.parse(m[1]); // throws if invalid JSON-LD
      }
    } else {
      assert.ok(/content="noindex,\s*nofollow"/i.test(html), `Missing noindex,nofollow on ${page}`);
    }
  }
  assert.equal(titles.size, publicPages.length + authPages.length, 'Every HTML page must have a unique <title>');

  const robots = fs.readFileSync(path.join(ROOT, 'robots.txt'), 'utf8');
  assert.ok(robots.includes('Sitemap:') && robots.includes('Disallow: /dashboard.html'));
  const sitemap = fs.readFileSync(path.join(ROOT, 'sitemap.xml'), 'utf8');
  for (const p of ['directory.html', 'pricing.html', 'docs.html', 'demo-host.html', 'about.html']) {
    assert.ok(sitemap.includes(p), `sitemap.xml missing ${p}`);
  }
  const llms = fs.readFileSync(path.join(ROOT, 'llms.txt'), 'utf8');
  assert.ok(llms.includes('Subordinate Hog') && llms.includes('Dominant Hogs') && llms.includes('Matriarchs'));
  console.log('   PASS: Static files, PBKDF2-SHA256 hashes, relative URLs, and SEO/AEO validated!');
}

async function runBrowserChecks() {
  const { server, port } = await startDualPrefixServer();
  const rootBase = `http://127.0.0.1:${port}/`;
  const subpathBase = `http://127.0.0.1:${port}/Sounder/`;

  const browser = await chromium.launch({
    executablePath: '/usr/local/bin/google-chrome',
    args: ['--no-sandbox', '--disable-setuid-sandbox']
  });

  try {
    // 2) Verify ALL pages under BOTH `/` AND `/Sounder/` subpath with zero console errors or 404s
    console.log('2) Verifying all pages at `/` AND `/Sounder/` (GitHub Pages subpath) for zero console errors & zero 404s...');
    const checkPages = ['index.html', 'directory.html', 'pricing.html', 'about.html', 'docs.html', 'demo-host.html', 'privacy.html', 'terms.html', 'login.html', 'register.html', 'dashboard.html'];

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
      }
      // Verify dynamic BASE_URL in widget.js on demo-host.html
      await page.goto(base + 'demo-host.html', { waitUntil: 'networkidle' });
      const widgetBase = await page.evaluate(() => window.SounderWidget?.BASE_URL);
      assert.equal(widgetBase, base, `widget.js BASE_URL mismatch for ${label}: got ${widgetBase}`);

      assert.deepEqual(errors, [], `Console/Page errors on ${label}: ${errors.join('; ')}`);
      assert.deepEqual(failed404, [], `404/HTTP errors on ${label}: ${failed404.join('; ')}`);
      await ctx.close();
      console.log(`   PASS: All 11 pages clean at ${label} (widget BASE_URL=${widgetBase})`);
    }

    // 3) Weighted Probability Distribution & 3 Distinct Shadow DOM Banner Sizes + Drawer + Landing/Tiers Screenshots
    console.log('3) Verifying weighted probability distribution, 3 distinct banner sizes, and Showcase Drawer...');
    const desktopCtx = await browser.newContext({ viewport: { width: 1360, height: 900 }, acceptDownloads: true });
    const page = await desktopCtx.newPage();
    await page.goto(rootBase + 'index.html', { waitUntil: 'networkidle' });
    await page.waitForTimeout(400);

    // Screenshot 1: Landing Hero (desktop 1360x900)
    fs.mkdirSync(MEDIA_DIR, { recursive: true });
    await page.screenshot({ path: path.join(MEDIA_DIR, 'sounder-static-landing.png'), fullPage: false });

    // Check TIER_WEIGHTS and 2000-draw weighted distribution
    const simResult = await page.evaluate(() => {
      const weights = window.SounderWidget.TIER_WEIGHTS;
      const cohort = [
        { slug: 'sub', name: 'Sub', tier: 'subordinate_hog' },
        { slug: 'dom', name: 'Dom', tier: 'dominant_hog' },
        { slug: 'mat', name: 'Mat', tier: 'matriarch' }
      ];
      const counts = { subordinate_hog: 0, dominant_hog: 0, matriarch: 0 };
      const N = 3000;
      for (let i = 0; i < N; i++) {
        const picked = window.SounderWidget.pickWeighted(cohort);
        counts[picked.tier]++;
      }
      return { weights, counts, N };
    });
    assert.deepEqual(simResult.weights, { subordinate_hog: 1, dominant_hog: 3, matriarch: 7 });
    assert.ok(simResult.counts.matriarch > simResult.counts.dominant_hog, 'Matriarchs must appear more than Dominant Hogs');
    assert.ok(simResult.counts.dominant_hog > simResult.counts.subordinate_hog, 'Dominant Hogs must appear more than Subordinate Hog');
    const matShare = simResult.counts.matriarch / simResult.N;
    assert.ok(matShare > 0.57 && matShare < 0.70, `Matriarch share out of range: ${matShare}`);
    console.log(`   PASS: Weighted 3000-spin distribution => Matriarchs=${simResult.counts.matriarch} (${(matShare*100).toFixed(1)}%), Dominant=${simResult.counts.dominant_hog}, Subordinate=${simResult.counts.subordinate_hog}`);

    // Verify 3 distinct Shadow DOM banner heights
    const heights = await page.evaluate(() => {
      const getH = (sel) => {
        const host = document.querySelector(`${sel} .sounder-widget-host`);
        const bar = host?.shadowRoot?.querySelector('.sw-bar');
        return bar ? bar.getBoundingClientRect().height : 0;
      };
      return {
        sub: getH('#tier-mount-subordinate'),
        dom: getH('#tier-mount-dominant'),
        mat: getH('#tier-mount-matriarch')
      };
    });
    assert.ok(heights.sub >= 34 && heights.sub <= 52, `Unexpected Subordinate Hog banner height: ${heights.sub}`);
    assert.ok(heights.dom > heights.sub, `Dominant Hogs (${heights.dom}) should be taller than Subordinate Hog (${heights.sub})`);
    assert.ok(heights.mat > heights.dom, `Matriarchs (${heights.mat}) should be taller than Dominant Hogs (${heights.dom})`);
    console.log(`   PASS: Shadow DOM banner heights => Subordinate=${heights.sub.toFixed(1)}px, Dominant=${heights.dom.toFixed(1)}px, Matriarch=${heights.mat.toFixed(1)}px`);

    // Open Matriarch Showcase Drawer & verify Products/Services + Self-Sold Sponsor Ad Space
    await page.click('#btn-toggle-matriarch-drawer');
    await page.waitForTimeout(250);
    const drawerInfo = await page.evaluate(() => {
      const host = document.querySelector('#tier-mount-matriarch .sounder-widget-host');
      const drawer = host?.shadowRoot?.querySelector('.sw-drawer');
      const offerings = drawer ? drawer.querySelectorAll('.sw-offering-card').length : 0;
      const adBox = drawer ? drawer.querySelector('.sw-ad-box') : null;
      return {
        open: drawer?.classList.contains('open') || false,
        offerings,
        hasAdBox: Boolean(adBox),
        adText: adBox?.textContent?.trim() || ''
      };
    });
    assert.equal(drawerInfo.open, true, 'Matriarch Showcase Drawer should open');
    assert.ok(drawerInfo.offerings >= 2, `Expected offerings in drawer, got ${drawerInfo.offerings}`);
    assert.equal(drawerInfo.hasAdBox, true, 'Matriarch drawer must contain Self-Sold Sponsor / Ad Space slot');
    console.log(`   PASS: Matriarch Showcase Drawer open with ${drawerInfo.offerings} offerings + Sponsor/Ad Space slot!`);

    // Screenshot 2: 3-Tier Banner Showcase + Open Matriarch Drawer (framed cleanly below sticky header)
    await page.evaluate(() => {
      const el = document.querySelector('.tier-showcase-stack');
      if (el) {
        const y = el.getBoundingClientRect().top + window.scrollY - 88;
        window.scrollTo({ top: y, behavior: 'instant' });
      }
    });
    await page.waitForTimeout(250);
    await page.screenshot({ path: path.join(MEDIA_DIR, 'sounder-static-tiers.png'), fullPage: false });

    // 4) Check PayPal One-Time & Monthly Subscription links on pricing.html
    console.log('4) Verifying direct PayPal One-Time & Monthly Subscription links on pricing.html...');
    await page.goto(rootBase + 'pricing.html', { waitUntil: 'networkidle' });
    const pricingLinks = await page.evaluate(() => ({
      domSub: document.querySelector('[data-paypal="dominant_hog_sub"]')?.href || '',
      domOne: document.querySelector('[data-paypal="dominant_hog_one"]')?.href || '',
      matSub: document.querySelector('[data-paypal="matriarch_sub"]')?.href || '',
      matOne: document.querySelector('[data-paypal="matriarch_one"]')?.href || ''
    }));
    assert.ok(pricingLinks.domSub.includes('paypal.com') && pricingLinks.domSub.includes('subscribe'));
    assert.ok(pricingLinks.domOne.includes('paypal.com') && pricingLinks.domOne.includes('payment'));
    assert.ok(pricingLinks.matSub.includes('paypal.com') && pricingLinks.matSub.includes('subscribe'));
    assert.ok(pricingLinks.matOne.includes('paypal.com') && pricingLinks.matOne.includes('payment'));
    console.log('   PASS: All 4 direct PayPal links verified on pricing.html!');

    // 5) Check sounder:interaction CustomEvent + localStorage analytics on demo-host.html
    console.log('5) Verifying live Shadow DOM widget + sounder:interaction CustomEvent on demo-host.html...');
    await page.goto(rootBase + 'demo-host.html', { waitUntil: 'networkidle' });
    await page.waitForTimeout(300);
    const localStatsAfterDemo = await page.evaluate(() => JSON.parse(localStorage.getItem('sounder_local_stats_v1') || '{}'));
    assert.ok((localStatsAfterDemo.totals?.impressions || 0) >= 1, 'demo-host.html must record at least 1 local impression');
    const logText = await page.locator('#demo-event-log').textContent();
    assert.ok(logText.includes('impression'), `Expected impression in demo event log, got: ${logText}`);
    console.log('   PASS: sounder:interaction CustomEvent & localStorage telemetry verified!');

    // 6) Demo Founder Login, Multi-Company Add, Editable JSON Download & Import, PayPal Links in Dashboard
    console.log('6) Verifying demo founder login, multi-company creation, editable JSON download/import & dashboard screenshot...');
    await page.goto(rootBase + 'login.html', { waitUntil: 'networkidle' });
    await page.click('#btn-fill-demo');
    await Promise.all([
      page.waitForURL('**/dashboard.html'),
      page.click('#login-form button[type="submit"]')
    ]);
    await page.waitForSelector('#dash-main:not([hidden])');

    const initialCompanies = await page.locator('#company-pills .company-pill-btn').count();
    assert.ok(initialCompanies >= 3, `Expected demo founder to own >= 3 companies, got ${initialCompanies}`);

    // Add a 4th company
    await page.click('#btn-add-company');
    await page.fill('#co-name', 'Oak Forge');
    await page.fill('#co-url', 'https://oakforge.demo');
    await page.fill('#co-tagline-a', 'Handcrafted static widgets for woodland indie makers.');
    await page.click('#company-edit-form button[type="submit"]');
    await page.waitForTimeout(200);
    const afterAddCount = await page.locator('#company-pills .company-pill-btn').count();
    assert.equal(afterAddCount, initialCompanies + 1, 'Company count should increase by 1');

    // Verify persistence across reload
    await page.reload({ waitUntil: 'networkidle' });
    await page.waitForSelector('#dash-main:not([hidden])');
    assert.equal(await page.locator('#company-pills .company-pill-btn').count(), initialCompanies + 1, 'Added company should persist in localStorage');

    // Open Editable JSON tab, verify schema valid & test Download + Import
    await page.click('.tab-btn[data-tab="json"]');
    await page.waitForTimeout(200);
    const jsonValStatus = await page.locator('#json-validation-status').textContent();
    assert.ok(jsonValStatus.includes('Valid Sounder User JSON'), `Expected valid JSON status, got: ${jsonValStatus}`);

    // Screenshot 3: Dashboard showing multi-company header + Editable JSON File editor
    await page.screenshot({ path: path.join(MEDIA_DIR, 'sounder-static-dashboard.png'), fullPage: false });

    const [download] = await Promise.all([
      page.waitForEvent('download'),
      page.click('#btn-json-download')
    ]);
    assert.equal(download.suggestedFilename(), 'founder.json');
    const dlPath = await download.path();
    const dlJson = JSON.parse(fs.readFileSync(dlPath, 'utf8'));
    assert.ok(dlJson.companies.some(c => c.name === 'Oak Forge'), 'Downloaded JSON must contain newly added company Oak Forge');

    // Test JSON Import with a modified copy
    dlJson.name = 'Maya Tusk (Imported)';
    const importTmp = '/tmp/sounder-import-test.json';
    fs.writeFileSync(importTmp, JSON.stringify(dlJson, null, 2));
    await page.setInputFiles('#input-json-import', importTmp);
    await page.waitForTimeout(200);
    const updatedHeader = await page.locator('#dash-user-name').textContent();
    assert.ok(updatedHeader.includes('Maya Tusk (Imported)'), `Expected imported user name in header, got: ${updatedHeader}`);

    // Verify PayPal links on Billing tab in Dashboard
    await page.click('.tab-btn[data-tab="billing"]');
    const dashPayPal = await page.evaluate(() => ({
      domSub: document.getElementById('dash-paypal-dom-sub')?.href || '',
      domOne: document.getElementById('dash-paypal-dom-one')?.href || '',
      matSub: document.getElementById('dash-paypal-mat-sub')?.href || '',
      matOne: document.getElementById('dash-paypal-mat-one')?.href || ''
    }));
    assert.ok(dashPayPal.domSub.includes('paypal.com') && dashPayPal.domOne.includes('paypal.com'));
    assert.ok(dashPayPal.matSub.includes('paypal.com') && dashPayPal.matOne.includes('paypal.com'));

    // Test new user registration in fresh context
    const regCtx = await browser.newContext({ viewport: { width: 1360, height: 900 } });
    const regPage = await regCtx.newPage();
    await regPage.goto(rootBase + 'register.html', { waitUntil: 'networkidle' });
    await regPage.fill('#reg-name', 'Rowan Moss');
    await regPage.fill('#reg-handle', 'rowan-moss');
    await regPage.fill('#reg-email', 'rowan@moss.demo');
    await regPage.fill('#reg-password', 'boar-secret-99');
    await regPage.fill('#reg-co-name', 'Mossy Mail');
    await regPage.fill('#reg-co-url', 'https://mossymail.demo');
    await regPage.fill('#reg-co-tagline', 'Friendly newsletter craft for woodland indies.');
    await Promise.all([
      regPage.waitForURL('**/dashboard.html'),
      regPage.click('#register-form button[type="submit"]')
    ]);
    await regPage.waitForSelector('#dash-main:not([hidden])');
    const regStored = await regPage.evaluate(() => JSON.parse(localStorage.getItem('sounder_users_overlay_v1') || '{}')['rowan-moss']);
    assert.ok(regStored && regStored.auth.hashAlgo === 'PBKDF2-SHA256' && !('password' in regStored));
    await regCtx.close();
    console.log('   PASS: Login, multi-company CRUD, JSON download/import, PayPal billing & new user registration all passed!');

    // 7) Mobile 390x844 verification (zero horizontal overflow) + Mobile screenshot
    console.log('7) Verifying 390x844 mobile viewport (zero horizontal overflow) & capturing mobile screenshot...');
    const mobileCtx = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
    const mPage = await mobileCtx.newPage();
    const mErrors = [];
    mPage.on('console', msg => { if (msg.type() === 'error') mErrors.push(msg.text()); });
    mPage.on('pageerror', err => mErrors.push(err.message));

    for (const mp of ['index.html', 'pricing.html', 'directory.html', 'demo-host.html', 'docs.html']) {
      await mPage.goto(rootBase + mp, { waitUntil: 'networkidle' });
      await mPage.waitForTimeout(200);
      const overflow = await mPage.evaluate(() => ({
        scrollW: document.documentElement.scrollWidth,
        clientW: document.documentElement.clientWidth
      }));
      assert.ok(overflow.scrollW <= overflow.clientW + 1, `Horizontal overflow on mobile ${mp}: scrollWidth=${overflow.scrollW} > clientWidth=${overflow.clientW}`);
    }
    assert.deepEqual(mErrors, [], `Mobile console errors: ${mErrors.join('; ')}`);

    await mPage.goto(rootBase + 'index.html', { waitUntil: 'networkidle' });
    await mPage.waitForTimeout(300);
    await mPage.screenshot({ path: path.join(MEDIA_DIR, 'sounder-static-mobile.png'), fullPage: false });
    await mobileCtx.close();
    await desktopCtx.close();
    console.log('   PASS: Zero mobile horizontal overflow & all 4 screenshots captured cleanly!');
  } finally {
    await browser.close();
    server.close();
  }
}

runStaticFileChecks();
await runBrowserChecks();
console.log('\nALL SOUNDER STATIC VERIFICATION TESTS PASSED!');
