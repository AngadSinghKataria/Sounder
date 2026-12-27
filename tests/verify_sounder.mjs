/**
 * Comprehensive Automated Verification Suite for Sounder (Zero-Backend Static Edition)
 * Verifies:
 *  - Static architecture, PBKDF2-SHA256 user JSON files (no plaintext passwords), relative URLs
 *  - Tier weights strictly 1x / 1.2x / 1.3x across config, widget, copy & docs (no stale 3x/7x)
 *  - Serving at BOTH `/` AND `/Sounder/` (GitHub Pages project subpath) with zero 404s/console errors
 *  - 20,000-draw weighted probability distribution in js/widget.js matching 1 : 1.2 : 1.3
 *  - 3 distinct Shadow DOM tier banner heights/styles + hover/tap Products & Services + Self-Sold Ad Space drawer
 *  - Top banner in real document flow above host website headers/widgets (bannerRect.bottom <= hostHeaderRect.top + 1)
 *    on BOTH desktop (1360x900) AND mobile (360x800, 375x812, 390x844), plus --sounder-bar-height & dismiss reset
 *  - Strict element-level mobile overflow audit on ALL 11 pages + all 4 dashboard tabs across 360x800, 375x812, 390x844
 *  - Demo founder login, new user registration, multi-company creation, editable JSON validation/download/import
 *  - Direct PayPal One-Time & Monthly Subscription links on pricing.html and dashboard.html
 *  - Full SEO/AEO files (robots.txt, sitemap.xml, llms.txt, JSON-LD, meta tags, noindex)
 *  - Captures fresh verified desktop & mobile screenshots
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
  console.log('1) Checking static files, 1x/1.2x/1.3x weights, PBKDF2-SHA256 user JSONs, relative paths & SEO/AEO...');
  for (const required of ['.nojekyll', 'robots.txt', 'sitemap.xml', 'llms.txt', 'data/config.json', 'data/users/index.json', 'assets/img/og-card.png']) {
    assert.ok(fs.existsSync(path.join(ROOT, required)), `Missing required file: ${required}`);
  }

  const config = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/config.json'), 'utf8'));
  assert.deepEqual(config.tierWeights, { subordinate_hog: 1, dominant_hog: 1.2, matriarch: 1.3 });
  assert.equal(config.tiers.subordinate_hog.weight, 1);
  assert.equal(config.tiers.dominant_hog.weight, 1.2);
  assert.equal(config.tiers.matriarch.weight, 1.3);
  assert.ok(config.tiers.dominant_hog.paypalOneTimeUrl.includes('paypal.com'));
  assert.ok(config.tiers.dominant_hog.paypalSubscriptionUrl.includes('paypal.com'));
  assert.ok(config.tiers.matriarch.paypalOneTimeUrl.includes('paypal.com'));
  assert.ok(config.tiers.matriarch.paypalSubscriptionUrl.includes('paypal.com'));

  // Ensure zero stale 3x / 7x tier weight references remain across all app & doc files
  const filesToCheckWeights = [
    'index.html', 'directory.html', 'pricing.html', 'about.html', 'docs.html', 'demo-host.html',
    'privacy.html', 'terms.html', 'login.html', 'register.html', 'dashboard.html',
    'js/widget.js', 'js/store.js', 'js/app.js', 'js/dashboard.js',
    'data/config.json', 'llms.txt', 'README.md'
  ];
  for (const rel of filesToCheckWeights) {
    const content = fs.readFileSync(path.join(ROOT, rel), 'utf8');
    assert.ok(!/(?<![.\d])(3|7)[×x]\b/.test(content), `Stale 3x/7x weight reference found in ${rel}`);
    assert.ok(!/7\s*:\s*3\s*:\s*1/.test(content), `Stale 7:3:1 ratio found in ${rel}`);
  }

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
      for (const m of ldMatches) JSON.parse(m[1]);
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
  console.log('   PASS: Static files, 1x/1.2x/1.3x weights, PBKDF2-SHA256 hashes, relative URLs & SEO/AEO validated!');
}

/**
 * Element-level layout & overflow assertion helper executed inside the browser.
 * Verifies:
 *  - document.documentElement.scrollWidth <= window.innerWidth
 *  - Every visible DOM + Shadow DOM element sits within [left >= -1.5, right <= viewportWidth + 1.5]
 *  - Every non-intentionally-scrollable element satisfies el.scrollWidth <= el.clientWidth + 2
 */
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

  assert.ok(
    result.docScrollW <= result.vw + 1,
    `Page-level horizontal overflow on ${label}: scrollWidth=${result.docScrollW} > innerWidth=${result.vw}`
  );
  assert.deepEqual(
    result.issues,
    [],
    `Element overflow/clipping detected on ${label}:\n  - ${result.issues.slice(0, 10).join('\n  - ')}`
  );
}

async function assertTopBannerAboveHostHeader(page, label) {
  const layout = await page.evaluate(() => {
    const banner = document.getElementById('sounder-fixed-banner-root');
    const header = document.querySelector('header.site-header');
    if (!banner || !header) return { missing: true };
    const bRect = banner.getBoundingClientRect();
    const hRect = header.getBoundingClientRect();
    const bStyle = getComputedStyle(banner);
    const barVar = getComputedStyle(document.documentElement).getPropertyValue('--sounder-bar-height').trim();
    const isFirstChild = document.body.firstElementChild === banner;
    return {
      missing: false,
      isFirstChild,
      position: bStyle.position,
      barVar,
      bannerTop: bRect.top,
      bannerBottom: bRect.bottom,
      bannerHeight: bRect.height,
      headerTop: hRect.top,
      headerBottom: hRect.bottom
    };
  });

  assert.equal(layout.missing, false, `Missing banner or header on ${label}`);
  assert.equal(layout.isFirstChild, true, `Top banner must be first child of document.body on ${label}`);
  assert.equal(layout.position, 'sticky', `Top banner must occupy real flow via position: sticky on ${label}`);
  assert.ok(parseFloat(layout.barVar) >= 34, `--sounder-bar-height must reflect real banner height on ${label}, got ${layout.barVar}`);
  assert.ok(
    layout.bannerBottom <= layout.headerTop + 1,
    `Top banner overlaps host header on ${label}: bannerBottom=${layout.bannerBottom.toFixed(1)} > headerTop=${layout.headerTop.toFixed(1)}`
  );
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

  try {
    // 2) Verify ALL pages under BOTH `/` AND `/Sounder/` subpath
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
      await page.goto(base + 'demo-host.html', { waitUntil: 'networkidle' });
      const widgetBase = await page.evaluate(() => window.SounderWidget?.BASE_URL);
      assert.equal(widgetBase, base, `widget.js BASE_URL mismatch for ${label}: got ${widgetBase}`);

      assert.deepEqual(errors, [], `Console/Page errors on ${label}: ${errors.join('; ')}`);
      assert.deepEqual(failed404, [], `404/HTTP errors on ${label}: ${failed404.join('; ')}`);
      await ctx.close();
      console.log(`   PASS: All 11 pages clean at ${label} (widget BASE_URL=${widgetBase})`);
    }

    // 3) 20,000-Draw Weighted Probability Distribution (1 : 1.2 : 1.3) + 3 Distinct Banner Sizes + Drawer
    console.log('3) Verifying 20,000-draw weighted distribution (1 : 1.2 : 1.3), 3 banner sizes & Showcase Drawer...');
    const desktopCtx = await browser.newContext({ viewport: { width: 1360, height: 900 }, acceptDownloads: true });
    const page = await desktopCtx.newPage();
    await page.goto(rootBase + 'index.html', { waitUntil: 'networkidle' });
    await page.waitForTimeout(400);

    fs.mkdirSync(MEDIA_DIR, { recursive: true });
    await page.screenshot({ path: path.join(MEDIA_DIR, 'sounder-static-landing.png'), fullPage: false });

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
        const picked = window.SounderWidget.pickWeighted(cohort);
        counts[picked.tier]++;
      }
      return { weights, counts, N };
    });
    assert.deepEqual(simResult.weights, { subordinate_hog: 1, dominant_hog: 1.2, matriarch: 1.3 });
    assert.ok(simResult.counts.matriarch > simResult.counts.dominant_hog, `Expected Matriarchs (${simResult.counts.matriarch}) > Dominant Hogs (${simResult.counts.dominant_hog})`);
    assert.ok(simResult.counts.dominant_hog > simResult.counts.subordinate_hog, `Expected Dominant Hogs (${simResult.counts.dominant_hog}) > Subordinate Hog (${simResult.counts.subordinate_hog})`);

    const totalW = 1 + 1.2 + 1.3; // 3.5
    const expMat = 1.3 / totalW; // ~0.3714
    const expDom = 1.2 / totalW; // ~0.3429
    const expSub = 1.0 / totalW; // ~0.2857
    const obsMat = simResult.counts.matriarch / simResult.N;
    const obsDom = simResult.counts.dominant_hog / simResult.N;
    const obsSub = simResult.counts.subordinate_hog / simResult.N;

    assert.ok(Math.abs(obsMat - expMat) < 0.015, `Matriarch share ${obsMat.toFixed(4)} outside ±1.5% of ${expMat.toFixed(4)}`);
    assert.ok(Math.abs(obsDom - expDom) < 0.015, `Dominant share ${obsDom.toFixed(4)} outside ±1.5% of ${expDom.toFixed(4)}`);
    assert.ok(Math.abs(obsSub - expSub) < 0.015, `Subordinate share ${obsSub.toFixed(4)} outside ±1.5% of ${expSub.toFixed(4)}`);
    console.log(`   PASS: 20,000 draws => Matriarchs=${(obsMat*100).toFixed(2)}% (exp ${(expMat*100).toFixed(2)}%), Dominant=${(obsDom*100).toFixed(2)}% (exp ${(expDom*100).toFixed(2)}%), Subordinate=${(obsSub*100).toFixed(2)}% (exp ${(expSub*100).toFixed(2)}%)`);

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

    await page.click('#btn-toggle-matriarch-drawer');
    await page.waitForTimeout(250);
    const drawerInfo = await page.evaluate(() => {
      const host = document.querySelector('#tier-mount-matriarch .sounder-widget-host');
      const drawer = host?.shadowRoot?.querySelector('.sw-drawer');
      return {
        open: drawer?.classList.contains('open') || false,
        offerings: drawer ? drawer.querySelectorAll('.sw-offering-card').length : 0,
        hasAdBox: Boolean(drawer?.querySelector('.sw-ad-box'))
      };
    });
    assert.equal(drawerInfo.open, true);
    assert.ok(drawerInfo.offerings >= 2);
    assert.equal(drawerInfo.hasAdBox, true);

    await page.evaluate(() => {
      const el = document.querySelector('.tier-showcase-stack');
      if (el) window.scrollTo({ top: el.getBoundingClientRect().top + window.scrollY - 88, behavior: 'instant' });
    });
    await page.waitForTimeout(200);
    await page.screenshot({ path: path.join(MEDIA_DIR, 'sounder-static-tiers.png'), fullPage: false });

    // 4) Verify desktop demo-host.html top banner sits cleanly above host header + telemetry + dismiss reset
    console.log('4) Verifying desktop demo-host.html top-banner non-overlap, CustomEvent telemetry & dismiss reset...');
    await page.goto(rootBase + 'demo-host.html', { waitUntil: 'networkidle' });
    await page.waitForTimeout(300);
    const desktopDemoLayout = await assertTopBannerAboveHostHeader(page, 'desktop demo-host.html');
    await assertNoLayoutOverflow(page, 'desktop demo-host.html');
    await page.screenshot({ path: path.join(MEDIA_DIR, 'sounder-static-desktop-demo-host.png'), fullPage: false });

    const localStatsAfterDemo = await page.evaluate(() => JSON.parse(localStorage.getItem('sounder_local_stats_v1') || '{}'));
    assert.ok((localStatsAfterDemo.totals?.impressions || 0) >= 1);
    const logText = await page.locator('#demo-event-log').textContent();
    assert.ok(logText.includes('impression'));

    // Dismiss top banner and verify --sounder-bar-height resets to 0px
    await page.evaluate(() => {
      const closeBtn = document.querySelector('#sounder-fixed-banner-root .sounder-widget-host')?.shadowRoot?.querySelector('.sw-close');
      closeBtn?.click();
    });
    await page.waitForTimeout(150);
    const afterDismissVar = await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--sounder-bar-height').trim());
    assert.equal(afterDismissVar, '0px', `Expected --sounder-bar-height to reset to 0px on dismiss, got ${afterDismissVar}`);
    console.log(`   PASS: Desktop top banner (${desktopDemoLayout.bannerHeight}px) sits cleanly above host header (headerTop=${desktopDemoLayout.headerTop}px) & resets on dismiss!`);

    // 5) Pricing PayPal links
    console.log('5) Verifying direct PayPal One-Time & Monthly Subscription links on pricing.html...');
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

    // 6) Demo Founder Login, Multi-Company Add, Editable JSON Download & Import, Dashboard Billing
    console.log('6) Verifying demo founder login, multi-company creation, editable JSON download/import & billing...');
    await page.goto(rootBase + 'login.html', { waitUntil: 'networkidle' });
    await page.click('#btn-fill-demo');
    await Promise.all([
      page.waitForURL('**/dashboard.html'),
      page.click('#login-form button[type="submit"]')
    ]);
    await page.waitForSelector('#dash-main:not([hidden])');

    const initialCompanies = await page.locator('#company-pills .company-pill-btn').count();
    assert.ok(initialCompanies >= 3);
    await page.click('#btn-add-company');
    await page.fill('#co-name', 'Oak Forge');
    await page.fill('#co-url', 'https://oakforge.demo');
    await page.fill('#co-tagline-a', 'Handcrafted static widgets for woodland indie makers.');
    await page.click('#company-edit-form button[type="submit"]');
    await page.waitForTimeout(200);
    assert.equal(await page.locator('#company-pills .company-pill-btn').count(), initialCompanies + 1);

    await page.reload({ waitUntil: 'networkidle' });
    await page.waitForSelector('#dash-main:not([hidden])');
    assert.equal(await page.locator('#company-pills .company-pill-btn').count(), initialCompanies + 1);

    await page.click('.tab-btn[data-tab="json"]');
    await page.waitForTimeout(200);
    const jsonValStatus = await page.locator('#json-validation-status').textContent();
    assert.ok(jsonValStatus.includes('Valid Sounder User JSON'));
    await page.screenshot({ path: path.join(MEDIA_DIR, 'sounder-static-dashboard.png'), fullPage: false });

    const [download] = await Promise.all([
      page.waitForEvent('download'),
      page.click('#btn-json-download')
    ]);
    assert.equal(download.suggestedFilename(), 'founder.json');
    const dlJson = JSON.parse(fs.readFileSync(await download.path(), 'utf8'));
    assert.ok(dlJson.companies.some(c => c.name === 'Oak Forge'));

    dlJson.name = 'Maya Tusk (Imported)';
    const importTmp = '/tmp/sounder-import-test.json';
    fs.writeFileSync(importTmp, JSON.stringify(dlJson, null, 2));
    await page.setInputFiles('#input-json-import', importTmp);
    await page.waitForTimeout(200);
    assert.ok((await page.locator('#dash-user-name').textContent()).includes('Maya Tusk (Imported)'));

    await page.click('.tab-btn[data-tab="billing"]');
    const dashPayPal = await page.evaluate(() => ({
      domSub: document.getElementById('dash-paypal-dom-sub')?.href || '',
      domOne: document.getElementById('dash-paypal-dom-one')?.href || '',
      matSub: document.getElementById('dash-paypal-mat-sub')?.href || '',
      matOne: document.getElementById('dash-paypal-mat-one')?.href || ''
    }));
    assert.ok(dashPayPal.domSub.includes('paypal.com') && dashPayPal.domOne.includes('paypal.com'));
    assert.ok(dashPayPal.matSub.includes('paypal.com') && dashPayPal.matOne.includes('paypal.com'));

    // New user registration check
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
    console.log('   PASS: Login, multi-company CRUD, JSON download/import, PayPal billing & registration passed!');

    // 7) STRICT ELEMENT-LEVEL MOBILE OVERFLOW & TOP-BANNER AUDIT across 360x800, 375x812, 390x844
    console.log('7) Auditing ALL 11 pages + all 4 dashboard tabs across 360x800, 375x812 & 390x844 mobile viewports...');
    const mobileViewports = [
      { width: 360, height: 800 },
      { width: 375, height: 812 },
      { width: 390, height: 844 }
    ];

    for (const vp of mobileViewports) {
      const mCtx = await browser.newContext({ viewport: vp, hasTouch: true, isMobile: true });
      const mPage = await mCtx.newPage();
      const mErrors = [];
      mPage.on('console', msg => { if (msg.type() === 'error') mErrors.push(msg.text()); });
      mPage.on('pageerror', err => mErrors.push(err.message));

      // Sign in as demo founder so authenticated dashboard.html gets audited fully
      await mPage.goto(rootBase + 'login.html', { waitUntil: 'networkidle' });
      await mPage.click('#btn-fill-demo');
      await Promise.all([
        mPage.waitForURL('**/dashboard.html'),
        mPage.click('#login-form button[type="submit"]')
      ]);
      await mPage.waitForSelector('#dash-main:not([hidden])');

      for (const p of checkPages) {
        await mPage.goto(rootBase + p, { waitUntil: 'networkidle' });
        await mPage.waitForTimeout(220);
        const tag = `${vp.width}x${vp.height} ${p}`;
        await assertNoLayoutOverflow(mPage, tag);

        if (p === 'demo-host.html') {
          const lay = await assertTopBannerAboveHostHeader(mPage, tag);
          if (vp.width === 375) {
            await mPage.screenshot({ path: path.join(MEDIA_DIR, 'sounder-static-mobile-demo-host.png'), fullPage: false });
          }
          console.log(`   PASS [${tag}]: Top banner (${lay.bannerHeight.toFixed(0)}px) sits cleanly above host header (headerTop=${lay.headerTop.toFixed(0)}px)`);
        }

        if (p === 'index.html') {
          if (vp.width === 375) {
            await mPage.screenshot({ path: path.join(MEDIA_DIR, 'sounder-static-mobile-home.png'), fullPage: false });
          }
          if (vp.width === 390) {
            await mPage.screenshot({ path: path.join(MEDIA_DIR, 'sounder-static-mobile.png'), fullPage: false });
          }
        }

        if (p === 'dashboard.html') {
          // Audit ALL 4 dashboard tabs on every narrow mobile viewport!
          for (const tab of ['companies', 'json', 'billing', 'analytics']) {
            await mPage.click(`.tab-btn[data-tab="${tab}"]`);
            await mPage.waitForTimeout(150);
            await assertNoLayoutOverflow(mPage, `${tag} [tab=${tab}]`);
          }
          if (vp.width === 375) {
            await mPage.click('.tab-btn[data-tab="companies"]');
            await mPage.waitForTimeout(150);
            await mPage.screenshot({ path: path.join(MEDIA_DIR, 'sounder-static-mobile-dashboard.png'), fullPage: false });
          }
        }
      }

      assert.deepEqual(mErrors, [], `Mobile console errors at ${vp.width}x${vp.height}: ${mErrors.join('; ')}`);
      await mCtx.close();
      console.log(`   PASS [${vp.width}x${vp.height}]: All 11 pages + all 4 dashboard tabs have ZERO element/text overflow!`);
    }

    await desktopCtx.close();
  } finally {
    await browser.close();
    server.close();
  }
}

runStaticFileChecks();
await runBrowserChecks();
console.log('\nALL SOUNDER STATIC VERIFICATION TESTS PASSED!');
