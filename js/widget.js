/**
 * Sounder Zero-Backend Embeddable Widget (Shadow DOM)
 * - Dynamically derives BASE_URL from document.currentScript.src so it works
 *   effortlessly on GitHub Pages subpaths (/Sounder/) AND custom domains.
 * - Weighted rotation directly governed by TIER_WEIGHTS.
 * - Top placement occupies real space in normal document flow (prepended first in
 *   document.body with position: sticky; top: 0) and exposes --sounder-bar-height
 *   via ResizeObserver so host headers/widgets are NEVER covered or overlapped.
 * - 3 distinct tier banner sizes & styles (~36px, ~48px, ~64px) + Hover/Tap Showcase Drawer.
 * - Host-local stats in localStorage + CustomEvent('sounder:interaction') hook.
 */
(function (global) {
  'use strict';

  const TIER_WEIGHTS = Object.freeze({
    subordinate_hog: 1,
    dominant_hog: 1.2,
    matriarch: 1.3
  });

  const LOCAL_STATS_KEY = 'sounder_local_stats_v1';
  const USERS_OVERLAY_KEY = 'sounder_users_overlay_v1';

  const currentScriptEl = document.currentScript ||
    Array.from(document.querySelectorAll('script[src]')).find(s => /widget\.js(\?|#|$)/i.test(s.getAttribute('src') || ''));

  function deriveBaseUrl(scriptEl) {
    try {
      const rawSrc = scriptEl && scriptEl.src ? scriptEl.src : global.location.href;
      const u = new URL(rawSrc, global.location.href);
      u.pathname = u.pathname.replace(/\/js\/widget\.js$/i, '/').replace(/\/widget\.js$/i, '/');
      u.search = '';
      u.hash = '';
      return u.href;
    } catch {
      return new URL('./', global.location.href).href;
    }
  }

  const BASE_URL = deriveBaseUrl(currentScriptEl);

  function assetUrl(relPath) {
    return new URL(relPath.replace(/^\.\//, ''), BASE_URL).href;
  }

  function escapeHtml(str) {
    return String(str == null ? '' : str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function safeUrl(url, fallback = '#') {
    const raw = String(url || '').trim();
    if (/^https?:\/\//i.test(raw)) return raw;
    return fallback;
  }

  function matchWildcardPath(pattern, pathname) {
    const p = String(pattern || '').trim();
    if (!p) return false;
    const escaped = p.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*');
    return new RegExp(`^${escaped}$`, 'i').test(pathname);
  }

  function pickWeighted(companies, rng = Math.random) {
    if (!Array.isArray(companies) || companies.length === 0) return null;
    let totalWeight = 0;
    const weights = companies.map(co => {
      const w = TIER_WEIGHTS[co.tier] || 1;
      totalWeight += w;
      return w;
    });
    if (totalWeight <= 0) return companies[0];
    let r = rng() * totalWeight;
    for (let i = 0; i < companies.length; i++) {
      r -= weights[i];
      if (r < 0) return companies[i];
    }
    return companies[companies.length - 1];
  }

  function getLocalStats() {
    try {
      const raw = localStorage.getItem(LOCAL_STATS_KEY);
      const parsed = raw ? JSON.parse(raw) : null;
      if (parsed && typeof parsed === 'object') return parsed;
    } catch {}
    return {
      totals: { impressions: 0, clicks: 0, offeringClicks: 0, sponsorClicks: 0, drawerOpens: 0 },
      variants: { A: 0, B: 0, C: 0 },
      byCompany: {},
      recentEvents: []
    };
  }

  function recordInteraction(detail) {
    const payload = {
      timestamp: new Date().toISOString(),
      hostPath: global.location.pathname,
      ...detail
    };

    try {
      const stats = getLocalStats();
      const slug = payload.companySlug || 'unknown';
      if (!stats.byCompany[slug]) {
        stats.byCompany[slug] = {
          name: payload.companyName || slug,
          tier: payload.tier || 'subordinate_hog',
          impressions: 0,
          clicks: 0,
          offeringClicks: 0,
          sponsorClicks: 0,
          drawerOpens: 0
        };
      }
      const row = stats.byCompany[slug];
      row.name = payload.companyName || row.name;
      row.tier = payload.tier || row.tier;

      if (payload.type === 'impression') { stats.totals.impressions++; row.impressions++; }
      if (payload.type === 'click') { stats.totals.clicks++; row.clicks++; }
      if (payload.type === 'offering_click') { stats.totals.offeringClicks++; row.offeringClicks++; }
      if (payload.type === 'sponsor_click') { stats.totals.sponsorClicks++; row.sponsorClicks++; }
      if (payload.type === 'drawer_open') { stats.totals.drawerOpens++; row.drawerOpens++; }

      if (payload.variant && ['A', 'B', 'C'].includes(payload.variant) && (payload.type === 'impression' || payload.type === 'click')) {
        stats.variants[payload.variant] = (stats.variants[payload.variant] || 0) + 1;
      }

      stats.recentEvents.unshift({
        timestamp: payload.timestamp,
        type: payload.type,
        companySlug: slug,
        companyName: row.name,
        tier: row.tier,
        variant: payload.variant || 'A',
        target: payload.target || ''
      });
      stats.recentEvents = stats.recentEvents.slice(0, 60);
      localStorage.setItem(LOCAL_STATS_KEY, JSON.stringify(stats));
    } catch {}

    try {
      global.dispatchEvent(new CustomEvent('sounder:interaction', { detail: payload }));
    } catch {}
  }

  let _poolCache = null;

  async function fetchActivePool() {
    if (_poolCache) return _poolCache;
    const idxRes = await fetch(assetUrl('data/users/index.json'), { cache: 'no-cache' });
    if (!idxRes.ok) throw new Error(`HTTP ${idxRes.status} loading data/users/index.json`);
    const idx = await idxRes.json();
    const files = Array.isArray(idx.users) ? idx.users : [];
    const users = (await Promise.all(
      files.map(async f => {
        try {
          const r = await fetch(assetUrl(`data/users/${f}`), { cache: 'no-cache' });
          return r.ok ? r.json() : null;
        } catch {
          return null;
        }
      })
    )).filter(Boolean);

    const byHandle = new Map();
    for (const u of users) byHandle.set(String(u.handle || '').toLowerCase(), u);
    try {
      const overlayRaw = localStorage.getItem(USERS_OVERLAY_KEY);
      if (overlayRaw) {
        const overlay = JSON.parse(overlayRaw);
        for (const [k, doc] of Object.entries(overlay || {})) {
          if (doc && doc.handle) byHandle.set(k.toLowerCase(), doc);
        }
      }
    } catch {}

    const companies = [];
    for (const u of byHandle.values()) {
      for (const co of (Array.isArray(u.companies) ? u.companies : [])) {
        if ((co.status || 'active') === 'active') {
          companies.push({
            ...co,
            tier: u.tier || 'subordinate_hog',
            ownerHandle: u.handle,
            ownerName: u.name
          });
        }
      }
    }
    _poolCache = companies;
    return companies;
  }

  /* ================= Top Flow Height & Host Fixed/Sticky Offset Manager ================= */
  let _activeResizeObserver = null;
  let _offsetFixedEls = [];

  function restoreHostOffsets() {
    if (_activeResizeObserver) {
      _activeResizeObserver.disconnect();
      _activeResizeObserver = null;
    }
    document.documentElement.style.setProperty('--sounder-bar-height', '0px');
    for (const item of _offsetFixedEls) {
      if (item.el && item.el.isConnected) {
        if (item.prevInlineTop) item.el.style.top = item.prevInlineTop;
        else item.el.style.removeProperty('top');
      }
    }
    _offsetFixedEls = [];
  }

  function syncTopBarHeight(wrapper) {
    if (!wrapper || !wrapper.isConnected) {
      restoreHostOffsets();
      return;
    }
    const barEl = wrapper.querySelector('.sounder-widget-host')?.shadowRoot?.querySelector('.sw-bar');
    const measured = Math.ceil((barEl || wrapper).getBoundingClientRect().height);
    const heightPx = `${Math.max(0, measured)}px`;
    document.documentElement.style.setProperty('--sounder-bar-height', heightPx);

    // Offset any host elements that are genuinely `position: fixed` pinned near `top: 0`
    if (_offsetFixedEls.length === 0) {
      const candidates = document.querySelectorAll('header, nav, [role="banner"], .navbar, .topbar, .site-header');
      candidates.forEach(el => {
        if (el === wrapper || wrapper.contains(el)) return;
        const st = global.getComputedStyle(el);
        const topVal = parseFloat(st.top);
        if (st.position === 'fixed' && !Number.isNaN(topVal) && topVal >= 0 && topVal <= 8) {
          _offsetFixedEls.push({ el, baseTop: topVal, prevInlineTop: el.style.top });
        }
      });
    }
    for (const item of _offsetFixedEls) {
      if (item.el && item.el.isConnected) {
        item.el.style.top = `calc(${item.baseTop}px + ${heightPx})`;
      }
    }
  }

  function buildShadowStyles() {
    return `
      :host {
        all: initial;
        display: block;
        width: 100%;
        max-width: 100%;
        font-family: 'Nunito', system-ui, -apple-system, sans-serif;
        color: #26150C;
        box-sizing: border-box;
      }
      *, *::before, *::after { box-sizing: border-box; }

      .sw-shell {
        position: relative;
        width: 100%;
        max-width: 100%;
        font-family: 'Nunito', system-ui, -apple-system, sans-serif;
        --sw-accent: #1F7A4C;
        --sw-bg: #FFF8E7;
        --sw-fg: #26150C;
        --sw-muted: #5A3E2D;
        --sw-border: #26150C;
      }

      .sw-shell.sw-theme-dark {
        --sw-bg: #1F1510;
        --sw-fg: #FFF8E7;
        --sw-muted: #D9C3A8;
        --sw-border: #FFB703;
      }

      .sw-shell.sw-theme-woodland {
        --sw-bg: #FFF4D4;
        --sw-fg: #26150C;
        --sw-muted: #5A3E2D;
        --sw-border: #26150C;
      }

      .sw-bar {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 8px 10px;
        width: 100%;
        max-width: 100%;
        background: var(--sw-bg);
        color: var(--sw-fg);
        border: 2.5px solid var(--sw-border);
        border-radius: 14px;
        box-shadow: 4px 4px 0 #26150C;
        padding: 4px 12px;
        position: relative;
        transition: transform 0.16s ease, box-shadow 0.16s ease;
      }

      .sw-shell.sw-edge .sw-bar {
        border-radius: 0;
        border-left: none;
        border-right: none;
        box-shadow: 0 3px 0 #26150C;
      }
      .sw-shell.sw-edge.sw-pos-top .sw-bar {
        border-top: none;
      }
      .sw-shell.sw-edge.sw-pos-bottom .sw-bar {
        border-bottom: none;
        box-shadow: 0 -3px 0 #26150C;
      }

      .sw-shell.sw-corner .sw-bar {
        border-radius: 18px;
        max-width: min(400px, calc(100vw - 24px));
        flex-wrap: wrap;
        padding: 10px 14px;
      }

      /* ===== TIER 1: SUBORDINATE HOG (~36px slim compact strip) ===== */
      .sw-tier-subordinate_hog .sw-bar {
        min-height: 36px;
        padding: 4px 12px;
        font-size: 13px;
        border-width: 2px;
        box-shadow: 3px 3px 0 #26150C;
      }
      .sw-shell.sw-edge.sw-tier-subordinate_hog .sw-bar {
        box-shadow: 0 2px 0 #26150C;
      }
      .sw-tier-subordinate_hog .sw-logo {
        width: 20px;
        height: 20px;
        flex-shrink: 0;
      }
      .sw-tier-subordinate_hog .sw-name {
        font-family: 'Fredoka', 'Nunito', sans-serif;
        font-weight: 700;
        font-size: 13px;
      }
      .sw-tier-subordinate_hog .sw-tagline {
        font-size: 12.5px;
        color: var(--sw-muted);
      }
      .sw-tier-subordinate_hog .sw-cta {
        padding: 3px 10px;
        font-size: 12px;
        border-radius: 999px;
      }

      /* ===== TIER 2: DOMINANT HOGS (~48px medium enhanced banner) ===== */
      .sw-tier-dominant_hog .sw-bar {
        min-height: 48px;
        padding: 6px 14px;
        font-size: 14px;
        border-left: 7px solid var(--sw-accent);
      }
      .sw-tier-dominant_hog .sw-logo {
        width: 26px;
        height: 26px;
        flex-shrink: 0;
      }
      .sw-tier-dominant_hog .sw-name {
        font-family: 'Fredoka', 'Nunito', sans-serif;
        font-weight: 700;
        font-size: 15px;
      }
      .sw-tier-dominant_hog .sw-tagline {
        font-size: 13.5px;
        color: var(--sw-muted);
      }
      .sw-tier-dominant_hog .sw-cta {
        padding: 5px 13px;
        font-size: 13px;
        border-radius: 999px;
      }

      /* ===== TIER 3: MATRIARCHS (~64px spotlight showcase banner) ===== */
      .sw-tier-matriarch .sw-bar {
        min-height: 64px;
        padding: 8px 14px;
        font-size: 15px;
        background: linear-gradient(90deg, var(--sw-bg) 0%, #FFF0BF 65%, var(--sw-bg) 100%);
        border: 3px solid var(--sw-border);
        border-left: 9px solid var(--sw-accent);
        box-shadow: 5px 5px 0 #26150C;
      }
      .sw-shell.sw-edge.sw-tier-matriarch .sw-bar {
        border-right: none;
        box-shadow: 0 3px 0 #26150C;
      }
      .sw-shell.sw-theme-dark.sw-tier-matriarch .sw-bar {
        background: linear-gradient(90deg, #1F1510 0%, #3A2614 65%, #1F1510 100%);
      }
      .sw-tier-matriarch .sw-logo-wrap {
        position: relative;
        width: 42px;
        height: 42px;
        border-radius: 12px;
        background: #FFB703;
        border: 2px solid #26150C;
        display: grid;
        place-items: center;
        flex-shrink: 0;
        box-shadow: 2px 2px 0 #26150C;
      }
      .sw-tier-matriarch .sw-logo {
        width: 26px;
        height: 26px;
      }
      .sw-crown-badge {
        position: absolute;
        top: -6px;
        right: 0;
        width: 18px;
        height: 18px;
        animation: swCrownWiggle 2.4s ease-in-out infinite;
        filter: drop-shadow(1px 1px 0 #26150C);
        pointer-events: none;
      }
      .sw-tier-matriarch .sw-name {
        font-family: var(--sw-font, 'Fredoka', sans-serif);
        font-weight: 700;
        font-size: 16.5px;
      }
      .sw-tier-matriarch .sw-tagline {
        font-size: 13.5px;
        font-weight: 700;
        color: var(--sw-muted);
      }
      .sw-tier-matriarch .sw-cta {
        padding: 6px 14px;
        font-size: 13.5px;
        border-radius: 999px;
      }

      .sw-left {
        display: flex;
        align-items: center;
        gap: 9px;
        min-width: 0;
        flex: 1 1 220px;
      }

      .sw-text-col {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        gap: 4px 8px;
        min-width: 0;
        max-width: 100%;
      }

      .sw-name,
      .sw-tagline {
        overflow-wrap: anywhere;
        word-break: break-word;
        max-width: 100%;
      }

      .sw-tier-pill {
        display: inline-flex;
        align-items: center;
        gap: 4px;
        font-family: 'Bangers', 'Fredoka', cursive;
        letter-spacing: 0.05em;
        font-size: 11px;
        padding: 2px 7px;
        border-radius: 999px;
        border: 1.5px solid #26150C;
        max-width: 100%;
      }
      .sw-tier-pill.sub { background: #D9F5E5; color: #145333; }
      .sw-tier-pill.dom { background: #FF5A5F; color: #FFFFFF; }
      .sw-tier-pill.mat { background: #FFB703; color: #26150C; }

      .sw-perk {
        display: inline-flex;
        align-items: center;
        gap: 4px;
        background: #D7F7F4;
        color: #0D4B45;
        border: 1.5px solid #26150C;
        border-radius: 999px;
        padding: 2px 8px;
        font-size: 11px;
        font-weight: 800;
        max-width: 100%;
      }

      .sw-right {
        display: flex;
        align-items: center;
        flex-wrap: wrap;
        gap: 5px;
        flex-shrink: 0;
        max-width: 100%;
      }

      .sw-cta {
        display: inline-flex;
        align-items: center;
        gap: 4px;
        background: var(--sw-accent);
        color: #FFFFFF;
        text-decoration: none;
        font-family: 'Fredoka', sans-serif;
        font-weight: 700;
        border: 2px solid #26150C;
        box-shadow: 2px 2px 0 #26150C;
        white-space: nowrap;
        cursor: pointer;
        transition: transform 0.12s ease;
      }
      .sw-cta:hover {
        transform: translate(-1px, -1px);
      }

      .sw-icon-btn {
        background: #FFFFFF;
        color: #26150C;
        border: 2px solid #26150C;
        border-radius: 999px;
        width: 26px;
        height: 26px;
        display: grid;
        place-items: center;
        font-weight: 900;
        font-size: 11.5px;
        cursor: pointer;
        padding: 0;
        line-height: 1;
        flex-shrink: 0;
      }
      .sw-icon-btn:hover { background: #FFB703; }

      .sw-drawer-toggle {
        background: #FFFDF7;
        color: #26150C;
        border: 2px solid #26150C;
        border-radius: 999px;
        padding: 4px 9px;
        font-family: 'Fredoka', sans-serif;
        font-weight: 700;
        font-size: 11.5px;
        cursor: pointer;
        white-space: nowrap;
      }
      .sw-drawer-toggle:hover,
      .sw-drawer-toggle[aria-expanded="true"] {
        background: #FFB703;
      }

      .sw-announce-pill {
        background: #26150C;
        color: #FFB703;
        font-size: 10.5px;
        font-weight: 800;
        padding: 2px 7px;
        border-radius: 999px;
      }

      /* ===== ENTITY SHOWCASE DRAWER (Products & Services + Sponsor/Ad Space) ===== */
      .sw-drawer {
        display: none;
        margin-top: 8px;
        background: #FFFDF7;
        color: #26150C;
        border: 3px solid #26150C;
        border-radius: 18px;
        box-shadow: 6px 6px 0 #26150C;
        padding: 14px;
        z-index: 20;
        max-width: 100%;
      }
      .sw-shell.sw-edge .sw-drawer {
        position: absolute;
        left: 10px;
        right: 10px;
        max-width: min(980px, calc(100vw - 20px));
        margin: 6px auto 0;
      }
      .sw-shell.sw-pos-bottom.sw-edge .sw-drawer {
        bottom: calc(100% + 8px);
        margin-top: 0;
      }
      .sw-drawer.open {
        display: block;
        animation: swSlideIn 0.18s ease-out;
      }

      .sw-drawer-head {
        display: flex;
        flex-wrap: wrap;
        justify-content: space-between;
        align-items: center;
        gap: 6px 10px;
        margin-bottom: 10px;
        padding-bottom: 8px;
        border-bottom: 2px dashed #26150C;
      }
      .sw-drawer-title {
        font-family: 'Fredoka', sans-serif;
        font-weight: 700;
        font-size: 14.5px;
        display: flex;
        align-items: center;
        gap: 7px;
        min-width: 0;
        overflow-wrap: anywhere;
      }
      .sw-drawer-grid {
        display: grid;
        grid-template-columns: repeat(auto-fit, minmax(min(185px, 100%), 1fr));
        gap: 10px;
      }
      .sw-offering-card {
        display: flex;
        flex-direction: column;
        justify-content: space-between;
        gap: 5px;
        text-decoration: none;
        color: #26150C;
        background: #FFF8E7;
        border: 2px solid #26150C;
        border-radius: 12px;
        padding: 10px 11px;
        box-shadow: 2.5px 2.5px 0 #26150C;
        min-width: 0;
        overflow-wrap: anywhere;
        transition: transform 0.12s ease, background 0.12s ease;
      }
      .sw-offering-card:hover {
        background: #FFF0BF;
        transform: translate(-1px, -2px);
      }
      .sw-off-top {
        display: flex;
        flex-wrap: wrap;
        justify-content: space-between;
        align-items: center;
        gap: 6px;
      }
      .sw-off-tag {
        font-size: 10.5px;
        font-weight: 900;
        background: #1F7A4C;
        color: #FFFFFF;
        padding: 1px 7px;
        border-radius: 999px;
      }
      .sw-off-price {
        font-size: 11.5px;
        font-weight: 800;
        color: #7A3E1D;
      }
      .sw-off-title {
        font-family: 'Fredoka', sans-serif;
        font-weight: 700;
        font-size: 13.5px;
      }
      .sw-off-sub {
        font-size: 12px;
        color: #5A3E2D;
        font-weight: 600;
      }

      .sw-ad-box {
        margin-top: 10px;
        padding: 11px 12px;
        border-radius: 14px;
        border: 2.5px solid #26150C;
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        justify-content: space-between;
        gap: 8px 10px;
        max-width: 100%;
      }
      .sw-ad-box.sponsor {
        background: linear-gradient(90deg, #E2FAEC 0%, #FFF6D6 100%);
      }
      .sw-ad-box.open {
        background: linear-gradient(90deg, #FFE8E9 0%, #FFF8E7 100%);
        border-style: dashed;
      }
      .sw-ad-kicker {
        font-family: 'Bangers', 'Fredoka', cursive;
        letter-spacing: 0.05em;
        font-size: 11.5px;
        background: #26150C;
        color: #FFB703;
        padding: 2px 8px;
        border-radius: 999px;
        display: inline-block;
        margin-bottom: 4px;
      }
      .sw-ad-headline {
        font-size: 12.5px;
        font-weight: 800;
        color: #26150C;
        overflow-wrap: anywhere;
      }

      .sw-drawer-foot {
        margin-top: 9px;
        display: flex;
        flex-wrap: wrap;
        justify-content: space-between;
        align-items: center;
        gap: 6px 10px;
        font-size: 11.5px;
        color: #5A3E2D;
        font-weight: 700;
      }
      .sw-drawer-foot a {
        color: #145333;
        font-weight: 800;
      }

      @keyframes swCrownWiggle {
        0%, 100% { transform: rotate(-6deg); }
        50% { transform: rotate(6deg) translateY(-1px); }
      }
      @keyframes swSlideIn {
        from { opacity: 0; transform: translateY(-4px); }
        to { opacity: 1; transform: translateY(0); }
      }
      @media (prefers-reduced-motion: reduce) {
        .sw-crown-badge, .sw-drawer { animation: none !important; }
      }

      /* Compact, crisp mobile layout (360px - 640px) */
      @media (max-width: 640px) {
        .sw-bar {
          flex-wrap: wrap;
          padding: 6px 10px;
          gap: 6px 8px;
        }
        .sw-tier-matriarch .sw-bar {
          min-height: 54px;
          padding: 6px 10px;
          border-left-width: 6px;
        }
        .sw-tier-dominant_hog .sw-bar {
          min-height: 44px;
          padding: 5px 10px;
          border-left-width: 5px;
        }
        .sw-tier-matriarch .sw-logo-wrap {
          width: 34px;
          height: 34px;
          border-radius: 10px;
        }
        .sw-tier-matriarch .sw-logo {
          width: 22px;
          height: 22px;
        }
        .sw-crown-badge {
          width: 15px;
          height: 15px;
          top: -5px;
        }
        .sw-tier-matriarch .sw-name {
          font-size: 14.5px;
        }
        .sw-tier-dominant_hog .sw-name {
          font-size: 13.5px;
        }
        .sw-tagline {
          font-size: 12px !important;
          line-height: 1.3;
        }
        .sw-left {
          flex: 1 1 100%;
          align-items: flex-start;
        }
        .sw-right {
          width: 100%;
          justify-content: flex-end;
        }
        .sw-cta {
          padding: 4px 10px !important;
          font-size: 12px !important;
        }
        .sw-drawer {
          padding: 11px;
        }
        .sw-shell.sw-edge .sw-drawer {
          left: 6px;
          right: 6px;
          max-width: calc(100vw - 12px);
          max-height: 68vh;
          overflow-y: auto;
        }
      }
    `;
  }

  function renderInto(container, poolOrCompany, options = {}) {
    if (!container) return null;
    const pool = Array.isArray(poolOrCompany) ? poolOrCompany.filter(Boolean) : [poolOrCompany].filter(Boolean);
    if (!pool.length) return null;

    const host = document.createElement('div');
    host.className = 'sounder-widget-host';
    container.innerHTML = '';
    container.appendChild(host);
    const shadow = host.attachShadow({ mode: 'open' });

    const styleEl = document.createElement('style');
    styleEl.textContent = buildShadowStyles();
    shadow.appendChild(styleEl);

    const shell = document.createElement('div');
    shadow.appendChild(shell);

    let currentIdx = options.startIndex != null ? options.startIndex : 0;
    if (options.weightedInitial && pool.length > 1) {
      const picked = pickWeighted(pool);
      const found = pool.indexOf(picked);
      if (found >= 0) currentIdx = found;
    }

    let drawerOpen = Boolean(options.defaultDrawerOpen);
    let hoverCloseTimer = null;
    let showingAnnouncement = false;

    function resolveTheme(co) {
      const t = options.theme || co.bannerConfig?.theme || 'auto';
      if (t === 'auto') {
        return global.matchMedia && global.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
      }
      return t;
    }

    function pickTagline(co, tier) {
      const list = Array.isArray(co.taglines) && co.taglines.length ? co.taglines : [co.tagline || ''];
      if (tier === 'matriarch' && list.length > 1) {
        const idx = Math.floor(Math.random() * Math.min(3, list.length));
        return { text: list[idx], variant: ['A', 'B', 'C'][idx] || 'A' };
      }
      return { text: list[0] || co.tagline || '', variant: 'A' };
    }

    function render() {
      const co = pool[currentIdx % pool.length];
      const tier = options.forceTier || co.tier || 'subordinate_hog';
      const theme = resolveTheme(co);
      const cfg = co.bannerConfig || {};
      const accent = tier === 'subordinate_hog'
        ? '#1F7A4C'
        : (cfg.accentColor || '#FF5A5F');
      const bg = tier === 'matriarch' && cfg.bgColor && theme !== 'dark' ? cfg.bgColor : null;
      const fontMap = {
        fredoka: "'Fredoka', 'Nunito', sans-serif",
        bangers: "'Bangers', 'Fredoka', cursive",
        nunito: "'Nunito', system-ui, sans-serif"
      };
      const fontChoice = tier === 'matriarch' ? (fontMap[cfg.fontStyle] || fontMap.fredoka) : fontMap.fredoka;

      const taglineObj = pickTagline(co, tier);
      const hasAnnouncement = tier === 'matriarch' && cfg.announcement && showingAnnouncement;
      const displayCopy = hasAnnouncement ? cfg.announcement : taglineObj.text;

      const isEdge = Boolean(options.edge);
      const pos = options.position || cfg.position || 'top';
      shell.className = `sw-shell sw-tier-${tier} sw-theme-${theme} ${isEdge ? 'sw-edge' : ''} sw-pos-${pos} ${pos === 'corner' ? 'sw-corner' : ''}`;
      shell.style.setProperty('--sw-accent', accent);
      shell.style.setProperty('--sw-font', fontChoice);
      if (bg) shell.style.setProperty('--sw-bg', bg);
      else shell.style.removeProperty('--sw-bg');

      const hasDrawer = tier === 'dominant_hog' || tier === 'matriarch';
      const maxOfferings = tier === 'matriarch' ? 4 : (tier === 'dominant_hog' ? 3 : 0);
      const offerings = hasDrawer && Array.isArray(co.offerings) ? co.offerings.slice(0, maxOfferings) : [];
      const adSlot = tier === 'matriarch' ? (co.adSlot || null) : null;
      const logoSrc = assetUrl(`assets/img/${co.logo || 'boar.svg'}`);
      const crownSrc = assetUrl('assets/img/crown.svg');
      const boarSrc = assetUrl('assets/img/boar.svg');

      const tierPillHtml = tier === 'matriarch'
        ? `<span class="sw-tier-pill mat">MATRIARCH · ${escapeHtml(co.badgeText || '1.3× SPOTLIGHT')}</span>`
        : tier === 'dominant_hog'
          ? `<span class="sw-tier-pill dom">DOMINANT HOG · 1.2×</span>`
          : `<span class="sw-tier-pill sub">SOUNDER · 1×</span>`;

      const perkHtml = (tier === 'dominant_hog' || tier === 'matriarch') && co.perk
        ? `<span class="sw-perk">${escapeHtml(co.perk)}</span>`
        : '';

      const logoHtml = tier === 'matriarch'
        ? `<span class="sw-logo-wrap"><img class="sw-logo" src="${logoSrc}" alt="${escapeHtml(co.name)}" /><img class="sw-crown-badge" src="${crownSrc}" alt="Matriarch Crown" /></span>`
        : `<img class="sw-logo" src="${logoSrc}" alt="${escapeHtml(co.name)}" />`;

      const arrowsHtml = (tier === 'dominant_hog' || tier === 'matriarch') && pool.length > 1
        ? `<button type="button" class="sw-icon-btn sw-prev" aria-label="Previous startup" title="Previous startup">◀</button>
           <button type="button" class="sw-icon-btn sw-next" aria-label="Next startup" title="Next startup">▶</button>`
        : '';

      const drawerBtnHtml = hasDrawer
        ? `<button type="button" class="sw-drawer-toggle" aria-expanded="${drawerOpen ? 'true' : 'false'}">${tier === 'matriarch' ? 'Showcase & Ad ▾' : 'Offerings ▾'}</button>`
        : '';

      const closeBtnHtml = options.closable !== false
        ? `<button type="button" class="sw-icon-btn sw-close" aria-label="Close Sounder banner" title="Close">✕</button>`
        : '';

      let drawerHtml = '';
      if (hasDrawer) {
        const offeringsHtml = offerings.length
          ? offerings.map(o => `
              <a class="sw-offering-card" href="${safeUrl(o.url, safeUrl(co.url))}" target="_blank" rel="noopener noreferrer" data-offering-title="${escapeHtml(o.title)}">
                <div class="sw-off-top">
                  <span class="sw-off-tag">${escapeHtml(o.tag || 'Product')}</span>
                  <span class="sw-off-price">${escapeHtml(o.price || '')}</span>
                </div>
                <div class="sw-off-title">${escapeHtml(o.title)}</div>
                <div class="sw-off-sub">${escapeHtml(o.subtitle || '')}</div>
              </a>
            `).join('')
          : `<div style="font-size:13px;font-weight:700;color:#5A3E2D;">No products listed yet — add up to ${maxOfferings} offerings in the Sounder dashboard!</div>`;

        let adHtml = '';
        if (tier === 'matriarch' && adSlot) {
          if (adSlot.mode === 'sponsor' && (adSlot.sponsorName || adSlot.headline)) {
            adHtml = `
              <div class="sw-ad-box sponsor">
                <div style="min-width:0;flex:1 1 200px;">
                  <span class="sw-ad-kicker">SELF-SOLD SPONSOR · ${escapeHtml(adSlot.sponsorName || 'PARTNER')}</span>
                  <div class="sw-ad-headline">${escapeHtml(adSlot.headline || 'Featured partner')}</div>
                </div>
                <a class="sw-cta sw-sponsor-link" href="${safeUrl(adSlot.url, safeUrl(co.url))}" target="_blank" rel="noopener noreferrer">${escapeHtml(adSlot.ctaLabel || 'Learn More')} →</a>
              </div>
            `;
          } else {
            adHtml = `
              <div class="sw-ad-box open">
                <div style="min-width:0;flex:1 1 200px;">
                  <span class="sw-ad-kicker">OPEN AD SPACE · ${escapeHtml(adSlot.rate || '$99/mo')}</span>
                  <div class="sw-ad-headline">${escapeHtml(adSlot.headline || `Advertise here inside ${co.name}'s Matriarch showcase drawer — host keeps 100%.`)}</div>
                </div>
                <a class="sw-cta sw-sponsor-link" href="${safeUrl(adSlot.bookingUrl || adSlot.url || cfg.sponsorBarUrl, safeUrl(co.url))}" target="_blank" rel="noopener noreferrer">${escapeHtml(adSlot.ctaLabel || 'Advertise Here')} →</a>
              </div>
            `;
          }
        }

        const sponsorBarLink = tier === 'matriarch' && cfg.sponsorBarUrl
          ? `<a class="sw-sponsor-link" href="${safeUrl(cfg.sponsorBarUrl)}" target="_blank" rel="noopener noreferrer">Sponsor this bar →</a>`
          : '';

        drawerHtml = `
          <div class="sw-drawer ${drawerOpen ? 'open' : ''}" role="region" aria-label="${escapeHtml(co.name)} showcase drawer">
            <div class="sw-drawer-head">
              <div class="sw-drawer-title">
                <img src="${boarSrc}" alt="" width="20" height="20" />
                <span>${escapeHtml(co.name)} — Products &amp; Services (${offerings.length}/${maxOfferings})</span>
              </div>
              <span style="font-size:12px;font-weight:800;color:#7A3E1D;">${escapeHtml(co.category || 'Indie Startup')} · Weight ${TIER_WEIGHTS[tier] || 1}×</span>
            </div>
            <div class="sw-drawer-grid">${offeringsHtml}</div>
            ${adHtml}
            <div class="sw-drawer-foot">
              <span>Powered by <a href="${assetUrl('index.html')}" target="_blank" rel="noopener noreferrer">Sounder Wild Boar Pack</a> ($0 static network)</span>
              ${sponsorBarLink}
            </div>
          </div>
        `;
      }

      const ctaText = tier === 'subordinate_hog' ? 'Visit →' : `${escapeHtml(co.ctaLabel || 'Visit')} →`;

      shell.innerHTML = `
        <div class="sw-bar" data-tier="${escapeHtml(tier)}" data-company="${escapeHtml(co.slug || co.id)}">
          <div class="sw-left">
            ${logoHtml}
            <div class="sw-text-col">
              ${tierPillHtml}
              <strong class="sw-name">${escapeHtml(co.name)}</strong>
              ${hasAnnouncement ? '<span class="sw-announce-pill">HOST NEWS</span>' : ''}
              <span class="sw-tagline">${escapeHtml(displayCopy)}</span>
              ${perkHtml}
            </div>
          </div>
          <div class="sw-right">
            ${drawerBtnHtml}
            <a class="sw-cta sw-main-cta" href="${safeUrl(co.url)}" target="_blank" rel="noopener noreferrer">${ctaText}</a>
            ${arrowsHtml}
            ${closeBtnHtml}
          </div>
        </div>
        ${drawerHtml}
      `;

      if (!options.silentStats) {
        recordInteraction({
          type: 'impression',
          companySlug: co.slug || co.id,
          companyName: co.name,
          tier,
          variant: taglineObj.variant
        });
      }

      const drawer = shell.querySelector('.sw-drawer');
      const toggleBtn = shell.querySelector('.sw-drawer-toggle');

      function setDrawer(openState) {
        if (!drawer) return;
        const wasOpen = drawerOpen;
        drawerOpen = openState;
        drawer.classList.toggle('open', drawerOpen);
        if (toggleBtn) toggleBtn.setAttribute('aria-expanded', drawerOpen ? 'true' : 'false');
        if (drawerOpen && !wasOpen && !options.silentStats) {
          recordInteraction({
            type: 'drawer_open',
            companySlug: co.slug || co.id,
            companyName: co.name,
            tier,
            variant: taglineObj.variant
          });
        }
      }

      if (toggleBtn) {
        toggleBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          setDrawer(!drawerOpen);
        });
      }

      if (hasDrawer && options.hoverDrawer !== false) {
        shell.addEventListener('mouseenter', () => {
          clearTimeout(hoverCloseTimer);
          setDrawer(true);
        });
        shell.addEventListener('mouseleave', () => {
          clearTimeout(hoverCloseTimer);
          hoverCloseTimer = setTimeout(() => setDrawer(false), 220);
        });
      }

      const mainCta = shell.querySelector('.sw-main-cta');
      if (mainCta) {
        mainCta.addEventListener('click', () => {
          recordInteraction({
            type: 'click',
            companySlug: co.slug || co.id,
            companyName: co.name,
            tier,
            variant: taglineObj.variant,
            target: co.url
          });
        });
      }

      shell.querySelectorAll('.sw-offering-card').forEach(card => {
        card.addEventListener('click', () => {
          recordInteraction({
            type: 'offering_click',
            companySlug: co.slug || co.id,
            companyName: co.name,
            tier,
            variant: taglineObj.variant,
            target: card.getAttribute('data-offering-title') || ''
          });
        });
      });

      shell.querySelectorAll('.sw-sponsor-link').forEach(link => {
        link.addEventListener('click', () => {
          recordInteraction({
            type: 'sponsor_click',
            companySlug: co.slug || co.id,
            companyName: co.name,
            tier,
            variant: taglineObj.variant,
            target: link.getAttribute('href') || ''
          });
        });
      });

      const prevBtn = shell.querySelector('.sw-prev');
      if (prevBtn) {
        prevBtn.addEventListener('click', () => {
          currentIdx = (currentIdx - 1 + pool.length) % pool.length;
          showingAnnouncement = false;
          render();
          if (typeof options.onLayoutChange === 'function') options.onLayoutChange();
        });
      }

      const nextBtn = shell.querySelector('.sw-next');
      if (nextBtn) {
        nextBtn.addEventListener('click', () => {
          if (tier === 'matriarch' && cfg.announcement && !showingAnnouncement) {
            showingAnnouncement = true;
          } else {
            showingAnnouncement = false;
            currentIdx = (currentIdx + 1) % pool.length;
          }
          render();
          if (typeof options.onLayoutChange === 'function') options.onLayoutChange();
        });
      }

      const closeBtn = shell.querySelector('.sw-close');
      if (closeBtn) {
        closeBtn.addEventListener('click', () => {
          host.remove();
          if (typeof options.onClose === 'function') options.onClose();
        });
      }
    }

    render();

    return {
      host,
      shadow,
      setDrawer(open) {
        drawerOpen = Boolean(open);
        const d = shadow.querySelector('.sw-drawer');
        const b = shadow.querySelector('.sw-drawer-toggle');
        if (d) d.classList.toggle('open', drawerOpen);
        if (b) b.setAttribute('aria-expanded', drawerOpen ? 'true' : 'false');
      },
      destroy() {
        host.remove();
      }
    };
  }

  async function mountPageBanner(opts = {}) {
    const existing = document.getElementById('sounder-fixed-banner-root');
    if (existing) existing.remove();
    restoreHostOffsets();

    const pool = await fetchActivePool();
    if (!pool.length) return null;

    const hostCompanySlug = (opts.company || '').toLowerCase();
    const hostCompany = pool.find(c => (c.slug || '').toLowerCase() === hostCompanySlug) || null;
    const hostCfg = hostCompany?.bannerConfig || {};

    const hidePaths = Array.isArray(opts.hidePaths) ? opts.hidePaths : (hostCfg.hidePaths || []);
    if (hidePaths.some(pat => matchWildcardPath(pat, global.location.pathname))) {
      return null;
    }

    const exclCats = new Set((opts.excludeCategories || hostCfg.excludeCategories || []).map(s => s.toLowerCase()));
    const exclCos = new Set((opts.excludeCompanies || hostCfg.excludeCompanies || []).map(s => s.toLowerCase()));

    let filtered = pool.filter(co => {
      if (hostCompany && co.slug === hostCompany.slug && pool.length > 1 && !opts.includeSelf) return false;
      if (exclCats.has(String(co.category || '').toLowerCase())) return false;
      if (exclCos.has(String(co.slug || '').toLowerCase())) return false;
      if (opts.forceTier && co.tier !== opts.forceTier) return false;
      return true;
    });
    if (!filtered.length) filtered = pool;

    const chosen = pickWeighted(filtered);
    const ordered = [chosen, ...filtered.filter(c => c !== chosen)];

    const pos = opts.position || hostCfg.position || 'top';
    const delayMs = Number(opts.delayMs ?? hostCfg.delayMs ?? 0);
    const scrollPx = Number(opts.scrollPx ?? hostCfg.scrollPx ?? 0);

    const doMount = () => {
      const wrapper = document.createElement('div');
      wrapper.id = 'sounder-fixed-banner-root';
      wrapper.setAttribute('data-sounder-position', pos);
      wrapper.style.zIndex = '2147483000';

      if (pos === 'top') {
        // Prepend as FIRST element of document.body in real document flow (sticky top: 0)
        // so host website headers & top widgets ALWAYS render below with zero overlap!
        wrapper.style.position = 'sticky';
        wrapper.style.top = '0';
        wrapper.style.left = '0';
        wrapper.style.right = '0';
        wrapper.style.width = '100%';
        wrapper.style.display = 'block';
        document.body.insertBefore(wrapper, document.body.firstChild);
      } else if (pos === 'bottom') {
        wrapper.style.position = 'fixed';
        wrapper.style.left = '0';
        wrapper.style.right = '0';
        wrapper.style.bottom = '0';
        wrapper.style.width = '100%';
        document.body.appendChild(wrapper);
      } else {
        wrapper.style.position = 'fixed';
        wrapper.style.right = '12px';
        wrapper.style.bottom = '12px';
        wrapper.style.maxWidth = 'calc(100vw - 24px)';
        document.body.appendChild(wrapper);
      }

      const inst = renderInto(wrapper, ordered, {
        edge: pos !== 'corner',
        position: pos,
        theme: opts.theme || hostCfg.theme || 'auto',
        forceTier: opts.forceTier || null,
        closable: true,
        onLayoutChange() {
          if (pos === 'top') syncTopBarHeight(wrapper);
        },
        onClose() {
          wrapper.remove();
          restoreHostOffsets();
        }
      });

      if (pos === 'top') {
        syncTopBarHeight(wrapper);
        if (typeof global.ResizeObserver === 'function') {
          _activeResizeObserver = new global.ResizeObserver(() => syncTopBarHeight(wrapper));
          _activeResizeObserver.observe(wrapper);
        }
      }
      return inst;
    };

    const scheduleMount = () => {
      if (scrollPx > 0 && global.scrollY < scrollPx) {
        const onScroll = () => {
          if (global.scrollY >= scrollPx) {
            global.removeEventListener('scroll', onScroll);
            doMount();
          }
        };
        global.addEventListener('scroll', onScroll, { passive: true });
      } else {
        doMount();
      }
    };

    if (delayMs > 0) {
      setTimeout(scheduleMount, delayMs);
    } else {
      scheduleMount();
    }
    return true;
  }

  global.SounderWidget = {
    BASE_URL,
    TIER_WEIGHTS,
    pickWeighted,
    fetchActivePool,
    renderInto,
    mountPageBanner,
    getLocalStats,
    clearLocalStats() {
      localStorage.removeItem(LOCAL_STATS_KEY);
    }
  };

  if (currentScriptEl && currentScriptEl.getAttribute('data-auto-mount') !== 'false') {
    const autoOpts = {
      company: currentScriptEl.getAttribute('data-company') || '',
      position: currentScriptEl.getAttribute('data-position') || '',
      theme: currentScriptEl.getAttribute('data-theme') || '',
      forceTier: currentScriptEl.getAttribute('data-force-tier') || '',
      delayMs: currentScriptEl.getAttribute('data-delay-ms') ? Number(currentScriptEl.getAttribute('data-delay-ms')) : undefined,
      scrollPx: currentScriptEl.getAttribute('data-scroll-px') ? Number(currentScriptEl.getAttribute('data-scroll-px')) : undefined
    };
    const start = () => {
      if (currentScriptEl.hasAttribute('data-company') || currentScriptEl.getAttribute('data-auto-mount') === 'true') {
        mountPageBanner(autoOpts).catch(err => console.warn('[SounderWidget] Auto-mount failed:', err));
      }
    };
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', start);
    } else {
      start();
    }
  }
})(window);
