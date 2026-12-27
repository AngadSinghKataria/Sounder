/**
 * Comprehensive Automated Verification Suite for Sounder (v3 — Soft Clay, Friendly Copy,
 * Periodic Weighted Auto-Rotation & Cross-User Category Targeting)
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
  console.log('1) Checking static files, 1x/1.2x/1.3x weights, PBKDF2 hashes, relative paths & SEO/AEO...');
  for (const required of ['.nojekyll', 'robots.txt', 'sitemap.xml', 'llms.txt', 'data/config.json', 'data/users/index.json', 'assets/img/og-card.png']) {
    assert.ok(fs.existsSync(path.join(ROOT, required)), `Missing required file: ${required}`);
  }

  const config = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/config.json'), 'utf8'));
  assert.deepEqual(config.tierWeights, { subordinate_hog: 1, dominant_hog: 1.2, matriarch: 1.3 });
  assert.ok(config.tiers.dominant_hog.paypalOneTimeUrl.includes('paypal.com'));
  assert.ok(config.tiers.dominant_hog.paypalSubscriptionUrl.includes('paypal.com'));
  assert.ok(config.tiers.matriarch.paypalOneTimeUrl.includes('paypal.com'));
  assert.ok(config.tiers.matriarch.paypalSubscriptionUrl.includes('paypal.com'));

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

  // Ensure heavy black comic borders/shadows are removed from style.css & widget.js
  const styleCss = fs.readFileSync(path.join(ROOT, 'css/style.css'), 'utf8');
  assert.ok(!styleCss.includes('4px 4px 0 #26150C') && !styleCss.includes('2.5px solid #26150C'), 'Legacy comic black border/shadow found in style.css');
  const widgetJs = fs.readFileSync(path.join(ROOT, 'js/widget.js'), 'utf8');
  assert.ok(!widgetJs.includes('4px 4px 0 #26150C'), 'Legacy comic shadow found in widget.js');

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
  // Confirm every seeded category spans 2+ distinct users
  for (const [cat, owners] of Object.entries(byCatUsers)) {
    assert.ok(owners.size >= 2, `Category "${cat}" should span >= 2 distinct users, got ${owners.size}`);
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
  console.log('   PASS: Static files, 3D clay theme, cross-user categories, PBKDF2 hashes & SEO/AEO validated!');
}

async function assertZeroTechnicalJargon(page, label) {
  const hit = await page.evaluate(() => {
    const text = document.body.innerText || '';
    const m = text.match(/\b(JSON|Shadow DOM|CustomEvent|localStorage|PBKDF2)\b/i);
    if (m) {
      const idx = Math.max(0, m.index - 40);
      return { term: m[0], context: text.slice(idx, idx + 110).replace(/\s+/g, ' ') };
    }
    return null;
  });
  assert.equal(hit, null, `Technical jargon "${hit?.term}" found in visible text on ${label}: "...${hit?.context}..."`);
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
    // 2) Dual-path `/` and `/Sounder/` check + zero jargon across ALL 11 pages
    console.log('2) Verifying all 11 pages at `/` AND `/Sounder/` (zero 404s, zero console errors, zero technical jargon)...');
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
        await assertZeroTechnicalJargon(page, `${label} ${p}`);
      }
      await page.goto(base + 'demo-host.html', { waitUntil: 'networkidle' });
      const widgetBase = await page.evaluate(() => window.SounderWidget?.BASE_URL);
      assert.equal(widgetBase, base);
      assert.deepEqual(errors, [], `Errors on ${label}: ${errors.join('; ')}`);
      assert.deepEqual(failed404, [], `404s on ${label}: ${failed404.join('; ')}`);
      await ctx.close();
      console.log(`   PASS: All 11 pages clean & jargon-free at ${label}`);
    }

    // 3) Landing screenshot + 20,000-draw weighted distribution + 3 banner heights + drawer
    console.log('3) Verifying 20,000-draw weighted probability (1 : 1.2 : 1.3), 3 banner sizes & landing screenshot...');
    const desktopCtx = await browser.newContext({ viewport: { width: 1360, height: 900 } });
    const page = await desktopCtx.newPage();
    await page.goto(rootBase + 'index.html', { waitUntil: 'networkidle' });
    await page.waitForTimeout(400);

    fs.mkdirSync(MEDIA_DIR, { recursive: true });
    await page.screenshot({ path: path.join(MEDIA_DIR, 'sounder-static-v3-landing.png'), fullPage: false });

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
    assert.deepEqual(simResult.weights, { subordinate_hog: 1, dominant_hog: 1.2, matriarch: 1.3 });
    assert.ok(simResult.counts.matriarch > simResult.counts.dominant_hog && simResult.counts.dominant_hog > simResult.counts.subordinate_hog);
    const totalW = 3.5;
    assert.ok(Math.abs(simResult.counts.matriarch / simResult.N - 1.3 / totalW) < 0.015);
    assert.ok(Math.abs(simResult.counts.dominant_hog / simResult.N - 1.2 / totalW) < 0.015);
    assert.ok(Math.abs(simResult.counts.subordinate_hog / simResult.N - 1.0 / totalW) < 0.015);
    console.log(`   PASS: 20,000 draws => Matriarchs=${(simResult.counts.matriarch / 200).toFixed(2)}%, Dominant=${(simResult.counts.dominant_hog / 200).toFixed(2)}%, Subordinate=${(simResult.counts.subordinate_hog / 200).toFixed(2)}%`);

    const heights = await page.evaluate(() => {
      const getH = (sel) => document.querySelector(`${sel} .sounder-widget-host`)?.shadowRoot?.querySelector('.sw-bar')?.getBoundingClientRect().height || 0;
      return { sub: getH('#tier-mount-subordinate'), dom: getH('#tier-mount-dominant'), mat: getH('#tier-mount-matriarch') };
    });
    assert.ok(heights.mat > heights.dom && heights.dom > heights.sub, `Banner heights must increase by tier: ${JSON.stringify(heights)}`);

    // 4) Periodic weighted auto-rotation + cross-user category pool on demo-host.html
    console.log('4) Verifying periodic auto-rotation (1s interval), pause-on-hover, cross-user category pool & desktop demo-host screenshot...');
    await page.goto(rootBase + 'demo-host.html', { waitUntil: 'networkidle' });
    await page.waitForTimeout(300);
    const desktopDemoLayout = await assertTopBannerAboveHostHeader(page, 'desktop demo-host.html');
    await assertNoLayoutOverflow(page, 'desktop demo-host.html');
    await page.screenshot({ path: path.join(MEDIA_DIR, 'sounder-static-v3-demo-host.png'), fullPage: false });

    // Mount with categories=['Developer Tools'] and rotateIntervalSec=1 -> verify ONLY Developer Tools across multiple distinct users appear AND advance automatically!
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
      const inst = window.SounderWidget.getActiveInstance();
      const pool = inst.getPool();
      return {
        size: pool.length,
        categories: [...new Set(pool.map(c => c.category))],
        owners: [...new Set(pool.map(c => c.ownerHandle))]
      };
    });
    assert.deepEqual(poolInfo.categories, ['Developer Tools'], `Non-matching category leaked into pool: ${poolInfo.categories}`);
    assert.ok(poolInfo.owners.length >= 2, `Expected >= 2 distinct users in Developer Tools pool, got ${poolInfo.owners.length}`);

    const seenSlugs = [];
    for (let step = 0; step < 4; step++) {
      const cur = await page.evaluate(() => {
        const bar = document.querySelector('#sounder-fixed-banner-root .sounder-widget-host')?.shadowRoot?.querySelector('.sw-bar');
        return {
          slug: bar?.getAttribute('data-company'),
          cat: bar?.getAttribute('data-category'),
          owner: bar?.getAttribute('data-owner')
        };
      });
      assert.equal(cur.cat, 'Developer Tools', `Rotated company had wrong category: ${cur.cat}`);
      if (seenSlugs.length === 0 || seenSlugs[seenSlugs.length - 1].slug !== cur.slug) {
        seenSlugs.push(cur);
      }
      if (step < 3) await page.waitForTimeout(1150);
    }
    assert.ok(seenSlugs.length >= 2, `Expected periodic auto-rotation to advance to >= 2 companies over 3.5s, got: ${JSON.stringify(seenSlugs)}`);
    const distinctOwnersRotated = new Set(seenSlugs.map(s => s.owner));
    assert.ok(distinctOwnersRotated.size >= 2, `Expected rotated companies from >= 2 distinct users, got: ${[...distinctOwnersRotated]}`);
    console.log(`   PASS: Auto-rotated across ${seenSlugs.length} companies from ${distinctOwnersRotated.size} distinct users (${seenSlugs.map(s => `${s.slug}@${s.owner}`).join(' -> ')})`);

    // Test pause while hovering the banner
    const barBox = await page.evaluate(() => document.querySelector('#sounder-fixed-banner-root').getBoundingClientRect());
    await page.mouse.move(barBox.left + 80, barBox.top + 20);
    const slugBeforeHoverWait = await page.evaluate(() => document.querySelector('#sounder-fixed-banner-root .sounder-widget-host')?.shadowRoot?.querySelector('.sw-bar')?.getAttribute('data-company'));
    await page.waitForTimeout(1500);
    const slugDuringHover = await page.evaluate(() => document.querySelector('#sounder-fixed-banner-root .sounder-widget-host')?.shadowRoot?.querySelector('.sw-bar')?.getAttribute('data-company'));
    assert.equal(slugDuringHover, slugBeforeHoverWait, 'Auto-rotation must pause while visitor hovers the banner');
    await page.mouse.move(10, 500);
    console.log(`   PASS: Auto-rotation paused cleanly while hovered (stayed on ${slugDuringHover}) & desktop top banner (${desktopDemoLayout.bannerHeight}px) sits above header!`);

    // 5) Dashboard: Demo login, NO JSON tab, Category Picker updates <script> tag with data-categories, zero jargon on ALL 3 tabs
    console.log('5) Verifying Dashboard category picker, dynamic embed <script> update, zero JSON UI & zero jargon across all 3 tabs...');
    await page.goto(rootBase + 'login.html', { waitUntil: 'networkidle' });
    await page.click('#btn-fill-demo');
    await Promise.all([page.waitForURL('**/dashboard.html'), page.click('#login-form button[type="submit"]')]);
    await page.waitForSelector('#dash-main:not([hidden])');

    // Confirm Editable JSON tab is completely gone
    assert.equal(await page.locator('.tab-btn[data-tab="json"]').count(), 0, 'Editable JSON tab must be completely removed');
    assert.equal(await page.locator('#editable-json-textarea').count(), 0, 'Editable JSON textarea must be completely removed');

    // Check Category Picker toggles update the generated embed <script> tag immediately
    await page.click('label[data-cat-chip="Developer Tools"]');
    await page.click('label[data-cat-chip="Design & Creative"]');
    await page.waitForTimeout(200);
    const embedWithCats = await page.locator('#dash-embed-code').textContent();
    assert.ok(embedWithCats.includes('data-categories="Developer Tools,Design & Creative"'), `Embed script missing selected categories: ${embedWithCats}`);
    const matchSummary = await page.locator('#dash-category-match-summary').textContent();
    assert.ok(matchSummary.includes('partner businesses across'), `Unexpected category match summary: ${matchSummary}`);

    // Capture Dashboard Categories screenshot
    await page.locator('#dash-category-chips').scrollIntoViewIfNeeded();
    await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
    await page.waitForTimeout(200);
    await page.screenshot({ path: path.join(MEDIA_DIR, 'sounder-static-v3-dashboard-categories.png'), fullPage: false });

    // Re-select All Categories and verify data-categories is removed
    await page.click('label[data-cat-chip="__all__"]');
    await page.waitForTimeout(150);
    const embedAll = await page.locator('#dash-embed-code').textContent();
    assert.ok(!embedAll.includes('data-categories='), `Expected All Categories to omit data-categories, got: ${embedAll}`);

    // Check ALL 3 dashboard tabs for zero technical jargon
    for (const tab of ['companies', 'billing', 'analytics']) {
      await page.click(`.tab-btn[data-tab="${tab}"]`);
      await page.waitForTimeout(150);
      await assertZeroTechnicalJargon(page, `dashboard.html [tab=${tab}]`);
    }

    // Verify PayPal links in Billing tab
    await page.click('.tab-btn[data-tab="billing"]');
    const dashPayPal = await page.evaluate(() => ({
      domSub: document.getElementById('dash-paypal-dom-sub')?.href || '',
      domOne: document.getElementById('dash-paypal-dom-one')?.href || '',
      matSub: document.getElementById('dash-paypal-mat-sub')?.href || '',
      matOne: document.getElementById('dash-paypal-mat-one')?.href || ''
    }));
    assert.ok(dashPayPal.domSub.includes('paypal.com') && dashPayPal.domOne.includes('paypal.com'));
    assert.ok(dashPayPal.matSub.includes('paypal.com') && dashPayPal.matOne.includes('paypal.com'));
    console.log('   PASS: Dashboard category picker, dynamic embed script, PayPal billing & zero jargon verified!');

    // 6) Strict Mobile Overflow & Top-Banner Audit across 360x800, 375x812, 390x844
    console.log('6) Auditing ALL 11 pages + all 3 dashboard tabs across 360x800, 375x812 & 390x844 mobile viewports...');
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
          await mPage.screenshot({ path: path.join(MEDIA_DIR, 'sounder-static-v3-mobile.png'), fullPage: false });
        }
        if (p === 'dashboard.html') {
          for (const tab of ['companies', 'billing', 'analytics']) {
            await mPage.click(`.tab-btn[data-tab="${tab}"]`);
            await mPage.waitForTimeout(150);
            await assertNoLayoutOverflow(mPage, `${tag} [tab=${tab}]`);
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
await runBrowserChecks();
console.log('\nALL SOUNDER V3 VERIFICATION TESTS PASSED!');
