/**
 * Sounder Embeddable Cross-Promotion Banner Widget
 * - Dynamically derives BASE_URL from document.currentScript.src for seamless hosting
 *   on GitHub Pages subpaths (/Sounder/) AND custom domains.
 * - Periodic weighted auto-rotation across ALL matching partner businesses using
 *   TIER_WEIGHTS = { subordinate_hog: 1, dominant_hog: 1.2, matriarch: 1.3 },
 *   avoiding back-to-back repeats and pausing on hover, focus, or open drawer.
 * - Cross-user category filtering via data-categories="Category A,Category B".
 * - Top placement sits in real document flow (prepended first in document.body with
 *   position: sticky; top: 0) and exposes --sounder-bar-height via ResizeObserver.
 */
(function (global) {
  'use strict';

  const TIER_WEIGHTS = Object.freeze({
    subordinate_hog: 1,
    dominant_hog: 1.2,
    matriarch: 1.3
  });

  const DEFAULT_ROTATE_INTERVAL_SEC = 7;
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

  function parseCategories(input) {
    if (!input) return [];
    if (Array.isArray(input)) {
      return input.map(s => String(s || '').trim()).filter(Boolean);
    }
    return String(input)
      .split(',')
      .map(s => s.trim())
      .filter(s => s && s.toLowerCase() !== 'all');
  }

  function filterByCategories(companies, categories) {
    const list = parseCategories(categories);
    if (!list.length) return companies.slice();
    const wanted = new Set(list.map(s => s.toLowerCase()));
    return companies.filter(co => wanted.has(String(co.category || '').trim().toLowerCase()));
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

  function pickNextWeighted(companies, currentCompany, rng = Math.random) {
    if (!Array.isArray(companies) || companies.length === 0) return null;
    if (companies.length === 1) return companies[0];
    const currentKey = currentCompany ? (currentCompany.id || currentCompany.slug) : null;
    const candidates = currentKey
      ? companies.filter(c => (c.id || c.slug) !== currentKey)
      : companies;
    return pickWeighted(candidates.length ? candidates : companies, rng);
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

  async function fetchActivePool() {
    const idxRes = await fetch(assetUrl('data/users/index.json'), { cache: 'no-cache' });
    if (!idxRes.ok) throw new Error(`HTTP ${idxRes.status} loading partner directory`);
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
    return companies;
  }

  /* ================= Top Flow Height & Host Fixed/Sticky Offset Manager ================= */
  let _activeResizeObserver = null;
  let _activePageInstance = null;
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
        color: #2B1E3D;
        box-sizing: border-box;
      }
      *, *::before, *::after { box-sizing: border-box; }

      .sw-shell {
        position: relative;
        width: 100%;
        max-width: 100%;
        font-family: 'Nunito', system-ui, -apple-system, sans-serif;
        --sw-accent: #1FB87A;
        --sw-bg: linear-gradient(95deg, #F0FDF6 0%, #E4FBF1 50%, #F7FFFB 100%);
        --sw-fg: #2B1E3D;
        --sw-muted: #5C4D70;
      }

      .sw-shell.sw-theme-dark {
        --sw-fg: #FDF9FF;
        --sw-muted: #DDD3EE;
      }

      .sw-bar {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 8px 12px;
        width: 100%;
        max-width: 100%;
        background: var(--sw-bg);
        color: var(--sw-fg);
        border: 1.5px solid rgba(255, 255, 255, 0.88);
        border-radius: 22px;
        box-shadow:
          0 12px 28px rgba(73, 44, 108, 0.11),
          inset 0 2px 6px rgba(255, 255, 255, 0.92),
          inset 0 -5px 12px rgba(140, 108, 178, 0.08);
        padding: 5px 14px;
        position: relative;
        transition: transform 0.18s ease, box-shadow 0.18s ease;
      }

      .sw-bar.sw-swap-anim .sw-left {
        animation: swSlideSwap 0.36s cubic-bezier(0.22, 1, 0.36, 1);
      }

      .sw-shell.sw-edge .sw-bar {
        border-radius: 0;
        border-left: none;
        border-right: none;
        box-shadow:
          0 8px 24px rgba(73, 44, 108, 0.11),
          inset 0 -4px 10px rgba(140, 108, 178, 0.08);
      }
      .sw-shell.sw-edge.sw-pos-top .sw-bar { border-top: none; }
      .sw-shell.sw-edge.sw-pos-bottom .sw-bar { border-bottom: none; box-shadow: 0 -8px 24px rgba(73, 44, 108, 0.12); }

      .sw-shell.sw-corner .sw-bar {
        border-radius: 24px;
        max-width: min(400px, calc(100vw - 24px));
        flex-wrap: wrap;
        padding: 12px 16px;
      }

      /* ===== TIER 1: SUBORDINATE HOG (~36px fresh mint & cream clay strip) ===== */
      .sw-tier-subordinate_hog .sw-bar {
        min-height: 36px;
        padding: 4px 14px;
        font-size: 13px;
        background: linear-gradient(95deg, #F0FDF7 0%, #E0FAF0 52%, #F5FFFA 100%);
      }
      .sw-shell.sw-theme-dark.sw-tier-subordinate_hog .sw-bar {
        background: linear-gradient(95deg, #1E2E2B 0%, #243C36 100%);
        border-color: rgba(255, 255, 255, 0.14);
      }
      .sw-tier-subordinate_hog .sw-logo { width: 20px; height: 20px; flex-shrink: 0; }
      .sw-tier-subordinate_hog .sw-name { font-family: 'Baloo 2', 'Fredoka', sans-serif; font-weight: 800; font-size: 13.5px; }
      .sw-tier-subordinate_hog .sw-tagline { font-size: 12.5px; color: var(--sw-muted); }
      .sw-tier-subordinate_hog .sw-cta {
        padding: 4px 12px;
        font-size: 12px;
        background: linear-gradient(135deg, #28CA85 0%, #159960 100%);
        box-shadow: 0 5px 12px rgba(21, 153, 96, 0.25), inset 0 2px 4px rgba(255, 255, 255, 0.45);
      }

      /* ===== TIER 2: DOMINANT HOGS (~48px coral-peach & berry gradient clay) ===== */
      .sw-tier-dominant_hog .sw-bar {
        min-height: 48px;
        padding: 6px 16px;
        font-size: 14px;
        background: linear-gradient(95deg, #FFF0F3 0%, #FFE2D8 52%, #FFF3F8 100%);
        box-shadow:
          0 12px 28px rgba(244, 63, 110, 0.13),
          inset 0 2px 6px rgba(255, 255, 255, 0.94),
          inset 0 -6px 14px rgba(244, 63, 110, 0.09);
      }
      .sw-shell.sw-theme-dark.sw-tier-dominant_hog .sw-bar {
        background: linear-gradient(95deg, #3A1D35 0%, #4E2242 52%, #391D39 100%);
        border-color: rgba(255, 255, 255, 0.16);
      }
      .sw-tier-dominant_hog .sw-logo { width: 28px; height: 28px; flex-shrink: 0; filter: drop-shadow(0 4px 6px rgba(244, 63, 110, 0.22)); }
      .sw-tier-dominant_hog .sw-name { font-family: 'Baloo 2', 'Fredoka', sans-serif; font-weight: 800; font-size: 15px; }
      .sw-tier-dominant_hog .sw-tagline { font-size: 13.5px; color: var(--sw-muted); }
      .sw-tier-dominant_hog .sw-cta {
        padding: 6px 15px;
        font-size: 13px;
        background: linear-gradient(135deg, #FF7B93 0%, #F43F6E 100%);
        box-shadow: 0 7px 16px rgba(244, 63, 110, 0.28), inset 0 2px 4px rgba(255, 255, 255, 0.45);
      }

      /* ===== TIER 3: MATRIARCHS (~64px radiant golden-amber & royal sunset clay) ===== */
      .sw-tier-matriarch .sw-bar {
        min-height: 64px;
        padding: 9px 18px;
        font-size: 15px;
        background: linear-gradient(98deg, #FFF4C7 0%, #FFDEC2 48%, #FFE0F0 100%);
        border: 1.5px solid rgba(255, 255, 255, 0.92);
        box-shadow:
          0 16px 34px rgba(235, 134, 48, 0.18),
          inset 0 3px 8px rgba(255, 255, 255, 0.95),
          inset 0 -7px 16px rgba(244, 132, 60, 0.13);
      }
      .sw-shell.sw-theme-dark.sw-tier-matriarch .sw-bar {
        background: linear-gradient(98deg, #3D2658 0%, #592C65 52%, #4A244D 100%);
        border-color: rgba(255, 211, 99, 0.30);
      }
      .sw-tier-matriarch .sw-logo-wrap {
        position: relative;
        width: 44px;
        height: 44px;
        border-radius: 16px;
        background: linear-gradient(145deg, #FFE484 0%, #FFA81A 100%);
        border: 1.5px solid rgba(255, 255, 255, 0.9);
        display: grid;
        place-items: center;
        flex-shrink: 0;
        box-shadow:
          0 8px 16px rgba(240, 148, 20, 0.28),
          inset 0 3px 6px rgba(255, 255, 255, 0.72),
          inset 0 -4px 8px rgba(190, 96, 0, 0.22);
      }
      .sw-tier-matriarch .sw-logo { width: 26px; height: 26px; }
      .sw-crown-badge {
        position: absolute;
        top: -6px;
        right: 0;
        width: 18px;
        height: 18px;
        animation: swCrownWiggle 2.4s ease-in-out infinite;
        filter: drop-shadow(0 3px 5px rgba(186, 102, 0, 0.38));
        pointer-events: none;
      }
      .sw-tier-matriarch .sw-name { font-family: var(--sw-font, 'Baloo 2', 'Fredoka', sans-serif); font-weight: 800; font-size: 16.5px; }
      .sw-tier-matriarch .sw-tagline { font-size: 13.5px; font-weight: 700; color: var(--sw-muted); }
      .sw-tier-matriarch .sw-cta {
        padding: 7px 16px;
        font-size: 13.5px;
        background: linear-gradient(135deg, #FF7B93 0%, #FF5D5D 55%, #FF9F1C 100%);
        box-shadow: 0 8px 18px rgba(244, 88, 92, 0.30), inset 0 2px 5px rgba(255, 255, 255, 0.45);
      }

      .sw-left {
        display: flex;
        align-items: center;
        gap: 10px;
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
        font-family: 'Fredoka', 'Baloo 2', sans-serif;
        font-weight: 700;
        letter-spacing: 0.03em;
        font-size: 11px;
        padding: 3px 9px;
        border-radius: 999px;
        border: 1px solid rgba(255, 255, 255, 0.8);
        box-shadow: 0 4px 10px rgba(73, 44, 108, 0.10), inset 0 1px 3px rgba(255, 255, 255, 0.55);
        max-width: 100%;
      }
      .sw-tier-pill.sub { background: linear-gradient(135deg, #D9FCEB 0%, #B4F4D8 100%); color: #116D47; }
      .sw-tier-pill.dom { background: linear-gradient(135deg, #FF7D95 0%, #F43F6E 100%); color: #FFFFFF; }
      .sw-tier-pill.mat { background: linear-gradient(135deg, #FFE17D 0%, #FFA81A 100%); color: #2B1E3D; }

      .sw-perk {
        display: inline-flex;
        align-items: center;
        gap: 4px;
        background: linear-gradient(135deg, #DCFBF6 0%, #C2F2EE 100%);
        color: #0E665F;
        border: 1px solid rgba(255, 255, 255, 0.85);
        border-radius: 999px;
        padding: 2px 10px;
        font-size: 11.5px;
        font-weight: 800;
        box-shadow: 0 3px 8px rgba(19, 168, 156, 0.12);
        max-width: 100%;
      }

      .sw-right {
        display: flex;
        align-items: center;
        flex-wrap: wrap;
        gap: 6px;
        flex-shrink: 0;
        max-width: 100%;
      }

      .sw-cta {
        display: inline-flex;
        align-items: center;
        gap: 4px;
        color: #FFFFFF;
        text-decoration: none;
        font-family: 'Baloo 2', 'Fredoka', sans-serif;
        font-weight: 700;
        border-radius: 999px;
        border: 1.5px solid rgba(255, 255, 255, 0.65);
        white-space: nowrap;
        cursor: pointer;
        transition: transform 0.15s ease, filter 0.15s ease;
      }
      .sw-cta:hover { transform: translateY(-1px) scale(1.02); filter: brightness(1.04); }

      .sw-icon-btn {
        background: rgba(255, 255, 255, 0.92);
        color: #2B1E3D;
        border: 1.5px solid rgba(255, 255, 255, 0.95);
        border-radius: 999px;
        width: 28px;
        height: 28px;
        display: grid;
        place-items: center;
        font-weight: 900;
        font-size: 11.5px;
        box-shadow: 0 4px 10px rgba(73, 44, 108, 0.12), inset 0 2px 4px rgba(255, 255, 255, 0.95);
        cursor: pointer;
        padding: 0;
        line-height: 1;
        flex-shrink: 0;
        transition: transform 0.14s ease, background 0.14s ease;
      }
      .sw-icon-btn:hover { background: #FFE28A; transform: scale(1.06); }

      .sw-drawer-toggle {
        background: rgba(255, 255, 255, 0.92);
        color: #2B1E3D;
        border: 1.5px solid rgba(255, 255, 255, 0.95);
        border-radius: 999px;
        padding: 5px 11px;
        font-family: 'Baloo 2', 'Fredoka', sans-serif;
        font-weight: 700;
        font-size: 12px;
        box-shadow: 0 4px 10px rgba(73, 44, 108, 0.10), inset 0 2px 4px rgba(255, 255, 255, 0.95);
        cursor: pointer;
        white-space: nowrap;
        transition: transform 0.14s ease, background 0.14s ease;
      }
      .sw-drawer-toggle:hover,
      .sw-drawer-toggle[aria-expanded="true"] {
        background: linear-gradient(135deg, #FFE17D 0%, #FFB703 100%);
      }

      .sw-announce-pill {
        background: linear-gradient(135deg, #8B5CF6 0%, #6D3AD6 100%);
        color: #FFFFFF;
        font-size: 10.5px;
        font-weight: 800;
        padding: 2px 8px;
        border-radius: 999px;
      }

      /* ===== LUSH 3D CLAY SHOWCASE DRAWER ===== */
      .sw-drawer {
        display: none;
        margin-top: 10px;
        background: linear-gradient(155deg, rgba(255, 255, 255, 0.98) 0%, rgba(252, 246, 255, 0.96) 100%);
        color: #2B1E3D;
        border: 1.5px solid rgba(255, 255, 255, 0.95);
        border-radius: 26px;
        box-shadow:
          0 22px 46px rgba(73, 44, 108, 0.18),
          inset 0 3px 8px rgba(255, 255, 255, 0.98),
          inset 0 -8px 18px rgba(140, 108, 178, 0.10);
        padding: 16px;
        z-index: 20;
        max-width: 100%;
      }
      .sw-shell.sw-edge .sw-drawer {
        position: absolute;
        left: 10px;
        right: 10px;
        max-width: min(980px, calc(100vw - 20px));
        margin: 8px auto 0;
      }
      .sw-shell.sw-pos-bottom.sw-edge .sw-drawer { bottom: calc(100% + 8px); margin-top: 0; }
      .sw-drawer.open { display: block; animation: swSlideIn 0.2s ease-out; }

      .sw-drawer-head {
        display: flex;
        flex-wrap: wrap;
        justify-content: space-between;
        align-items: center;
        gap: 6px 10px;
        margin-bottom: 12px;
        padding-bottom: 10px;
        border-bottom: 1.5px dashed rgba(139, 92, 246, 0.20);
      }
      .sw-drawer-title {
        font-family: 'Baloo 2', 'Fredoka', sans-serif;
        font-weight: 800;
        font-size: 15px;
        display: flex;
        align-items: center;
        gap: 7px;
        min-width: 0;
        overflow-wrap: anywhere;
      }
      .sw-drawer-grid {
        display: grid;
        grid-template-columns: repeat(auto-fit, minmax(min(185px, 100%), 1fr));
        gap: 11px;
      }
      .sw-offering-card {
        display: flex;
        flex-direction: column;
        justify-content: space-between;
        gap: 5px;
        text-decoration: none;
        color: #2B1E3D;
        background: linear-gradient(150deg, #FFFBF5 0%, #F7F0FF 100%);
        border: 1.5px solid rgba(255, 255, 255, 0.92);
        border-radius: 18px;
        padding: 12px;
        box-shadow:
          0 8px 18px rgba(73, 44, 108, 0.08),
          inset 0 2px 5px rgba(255, 255, 255, 0.95),
          inset 0 -4px 10px rgba(140, 108, 178, 0.07);
        min-width: 0;
        overflow-wrap: anywhere;
        transition: transform 0.16s ease, box-shadow 0.16s ease;
      }
      .sw-offering-card:hover {
        transform: translateY(-3px);
        box-shadow: 0 14px 26px rgba(73, 44, 108, 0.14), inset 0 2px 6px rgba(255, 255, 255, 0.98);
      }
      .sw-off-top { display: flex; flex-wrap: wrap; justify-content: space-between; align-items: center; gap: 6px; }
      .sw-off-tag { font-size: 10.5px; font-weight: 900; background: linear-gradient(135deg, #28CA85 0%, #159960 100%); color: #FFFFFF; padding: 2px 8px; border-radius: 999px; }
      .sw-off-price { font-size: 11.5px; font-weight: 800; color: #6D3AD6; }
      .sw-off-title { font-family: 'Baloo 2', 'Fredoka', sans-serif; font-weight: 800; font-size: 14px; }
      .sw-off-sub { font-size: 12px; color: #5C4D70; font-weight: 600; }

      .sw-ad-box {
        margin-top: 12px;
        padding: 13px 15px;
        border-radius: 20px;
        border: 1.5px solid rgba(255, 255, 255, 0.92);
        box-shadow:
          0 10px 22px rgba(73, 44, 108, 0.09),
          inset 0 2px 6px rgba(255, 255, 255, 0.9);
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        justify-content: space-between;
        gap: 8px 12px;
        max-width: 100%;
      }
      .sw-ad-box.sponsor { background: linear-gradient(100deg, #E2FCEF 0%, #FFF3CE 100%); }
      .sw-ad-box.open { background: linear-gradient(100deg, #FFE8F0 0%, #FFF4D9 100%); }
      .sw-ad-kicker {
        font-family: 'Fredoka', sans-serif;
        font-weight: 700;
        letter-spacing: 0.03em;
        font-size: 11px;
        background: linear-gradient(135deg, #4B2B7F 0%, #6D3AD6 100%);
        color: #FFE484;
        padding: 3px 10px;
        border-radius: 999px;
        display: inline-block;
        margin-bottom: 4px;
      }
      .sw-ad-headline { font-size: 13px; font-weight: 800; color: #2B1E3D; overflow-wrap: anywhere; }

      .sw-drawer-foot {
        margin-top: 10px;
        display: flex;
        flex-wrap: wrap;
        justify-content: space-between;
        align-items: center;
        gap: 6px 10px;
        font-size: 11.5px;
        color: #5C4D70;
        font-weight: 700;
      }
      .sw-drawer-foot a { color: #6D3AD6; font-weight: 800; }

      @keyframes swCrownWiggle {
        0%, 100% { transform: rotate(-6deg); }
        50% { transform: rotate(6deg) translateY(-1px); }
      }
      @keyframes swSlideIn {
        from { opacity: 0; transform: translateY(-4px); }
        to { opacity: 1; transform: translateY(0); }
      }
      @keyframes swSlideSwap {
        from { opacity: 0.25; transform: translateX(12px); }
        to { opacity: 1; transform: translateX(0); }
      }
      @media (prefers-reduced-motion: reduce) {
        .sw-crown-badge, .sw-drawer, .sw-bar.sw-swap-anim .sw-left { animation: none !important; }
      }

      @media (max-width: 640px) {
        .sw-bar { flex-wrap: wrap; padding: 6px 10px; gap: 6px 8px; }
        .sw-tier-matriarch .sw-bar { min-height: 54px; padding: 6px 10px; }
        .sw-tier-dominant_hog .sw-bar { min-height: 44px; padding: 5px 10px; }
        .sw-tier-matriarch .sw-logo-wrap { width: 34px; height: 34px; border-radius: 12px; }
        .sw-tier-matriarch .sw-logo { width: 22px; height: 22px; }
        .sw-crown-badge { width: 15px; height: 15px; top: -5px; }
        .sw-tier-matriarch .sw-name { font-size: 14.5px; }
        .sw-tier-dominant_hog .sw-name { font-size: 13.5px; }
        .sw-tagline { font-size: 12px !important; line-height: 1.3; }
        .sw-left { flex: 1 1 100%; align-items: flex-start; }
        .sw-right { width: 100%; justify-content: flex-end; }
        .sw-cta { padding: 4px 11px !important; font-size: 12px !important; }
        .sw-drawer { padding: 12px; border-radius: 20px; }
        .sw-shell.sw-edge .sw-drawer { left: 6px; right: 6px; max-width: calc(100vw - 12px); max-height: 68vh; overflow-y: auto; }
      }
    `;
  }

  function renderInto(container, poolOrCompany, options = {}) {
    if (!container) return null;
    const pool = Array.isArray(poolOrCompany) ? poolOrCompany.filter(Boolean) : [poolOrCompany].filter(Boolean);
    if (!pool.length) return null;

    // Clean up any previous auto-rotate timer attached to this container
    if (typeof container._sounderCleanup === 'function') {
      container._sounderCleanup();
    }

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

    let currentCompany = options.weightedInitial && pool.length > 1
      ? pickWeighted(pool)
      : pool[options.startIndex != null ? (options.startIndex % pool.length) : 0];
    let history = [currentCompany];
    let historyPos = 0;

    let drawerOpen = Boolean(options.defaultDrawerOpen);
    let hoverCloseTimer = null;
    let showingAnnouncement = false;
    let isHovered = false;
    let isFocused = false;
    let rotateTimer = null;
    let destroyed = false;

    const autoRotateEnabled = options.autoRotate !== false && pool.length > 1;
    const rawInterval = Number(options.rotateIntervalSec);
    const rotateMs = (Number.isFinite(rawInterval) && rawInterval > 0 ? rawInterval : DEFAULT_ROTATE_INTERVAL_SEC) * 1000;

    function stopAutoRotate() {
      if (rotateTimer) {
        clearInterval(rotateTimer);
        rotateTimer = null;
      }
    }

    function shouldPause() {
      return destroyed || isHovered || isFocused || drawerOpen || !host.isConnected;
    }

    function startAutoRotate() {
      stopAutoRotate();
      if (!autoRotateEnabled || destroyed) return;
      rotateTimer = setInterval(() => {
        if (shouldPause()) return;
        advanceWeighted(true);
      }, rotateMs);
    }

    function advanceWeighted(animateSwap) {
      const next = pickNextWeighted(pool, currentCompany);
      if (!next) return;
      currentCompany = next;
      showingAnnouncement = false;
      history = history.slice(0, historyPos + 1);
      history.push(currentCompany);
      if (history.length > 30) history.shift();
      historyPos = history.length - 1;
      render(animateSwap);
      if (typeof options.onLayoutChange === 'function') options.onLayoutChange();
    }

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

    shell.addEventListener('mouseenter', () => {
      isHovered = true;
      clearTimeout(hoverCloseTimer);
      if (options.hoverDrawer !== false) {
        const tier = options.forceTier || currentCompany?.tier || 'subordinate_hog';
        if (tier === 'dominant_hog' || tier === 'matriarch') {
          setDrawerState(true);
        }
      }
    });

    shell.addEventListener('mouseleave', () => {
      isHovered = false;
      clearTimeout(hoverCloseTimer);
      if (options.hoverDrawer !== false) {
        hoverCloseTimer = setTimeout(() => {
          setDrawerState(false);
        }, 220);
      }
    });

    shell.addEventListener('focusin', () => {
      isFocused = true;
    });

    shell.addEventListener('focusout', (e) => {
      if (!shell.contains(e.relatedTarget)) {
        isFocused = false;
      }
    });

    function setDrawerState(openState) {
      const drawer = shell.querySelector('.sw-drawer');
      const toggleBtn = shell.querySelector('.sw-drawer-toggle');
      if (!drawer) {
        drawerOpen = false;
        return;
      }
      const wasOpen = drawerOpen;
      drawerOpen = Boolean(openState);
      drawer.classList.toggle('open', drawerOpen);
      if (toggleBtn) toggleBtn.setAttribute('aria-expanded', drawerOpen ? 'true' : 'false');
      if (drawerOpen && !wasOpen && !options.silentStats && currentCompany) {
        recordInteraction({
          type: 'drawer_open',
          companySlug: currentCompany.slug || currentCompany.id,
          companyName: currentCompany.name,
          tier: options.forceTier || currentCompany.tier || 'subordinate_hog',
          variant: 'A'
        });
      }
    }

    function render(animateSwap = false) {
      const co = currentCompany || pool[0];
      const tier = options.forceTier || co.tier || 'subordinate_hog';
      const theme = resolveTheme(co);
      const cfg = co.bannerConfig || {};
      const accent = tier === 'subordinate_hog' ? '#1F7A4C' : (cfg.accentColor || '#FF5A5F');
      const bg = tier === 'matriarch' && cfg.bgColor && cfg.bgColor.toUpperCase() !== '#FFF8E7' && cfg.bgColor.toUpperCase() !== '#FFFDF5' && theme !== 'dark' ? cfg.bgColor : null;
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

      const arrowsHtml = pool.length > 1
        ? `<button type="button" class="sw-icon-btn sw-prev" aria-label="Previous partner business" title="Previous partner">◀</button>
           <button type="button" class="sw-icon-btn sw-next" aria-label="Next partner business" title="Next partner">▶</button>`
        : '';

      const drawerBtnHtml = hasDrawer
        ? `<button type="button" class="sw-drawer-toggle" aria-expanded="${drawerOpen ? 'true' : 'false'}">${tier === 'matriarch' ? 'Showcase & Ad ▾' : 'Products ▾'}</button>`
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
          : `<div style="font-size:13px;font-weight:700;color:#5A3E2D;">No products listed yet — add up to ${maxOfferings} offerings in your Sounder dashboard!</div>`;

        let adHtml = '';
        if (tier === 'matriarch' && adSlot) {
          if (adSlot.mode === 'sponsor' && (adSlot.sponsorName || adSlot.headline)) {
            adHtml = `
              <div class="sw-ad-box sponsor">
                <div style="min-width:0;flex:1 1 200px;">
                  <span class="sw-ad-kicker">SPONSORED SPOT · ${escapeHtml(adSlot.sponsorName || 'PARTNER')}</span>
                  <div class="sw-ad-headline">${escapeHtml(adSlot.headline || 'Featured partner')}</div>
                </div>
                <a class="sw-cta sw-sponsor-link" href="${safeUrl(adSlot.url, safeUrl(co.url))}" target="_blank" rel="noopener noreferrer">${escapeHtml(adSlot.ctaLabel || 'Learn More')} →</a>
              </div>
            `;
          } else {
            adHtml = `
              <div class="sw-ad-box open">
                <div style="min-width:0;flex:1 1 200px;">
                  <span class="sw-ad-kicker">OPEN AD SPOT · ${escapeHtml(adSlot.rate || '$99/mo')}</span>
                  <div class="sw-ad-headline">${escapeHtml(adSlot.headline || `Advertise here inside ${co.name}'s Matriarch showcase — host keeps 100%.`)}</div>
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
              <span style="font-size:12px;font-weight:800;color:#7A3E1D;">${escapeHtml(co.category || 'Small Business')} · ${TIER_WEIGHTS[tier] || 1}× Share</span>
            </div>
            <div class="sw-drawer-grid">${offeringsHtml}</div>
            ${adHtml}
            <div class="sw-drawer-foot">
              <span>Powered by <a href="${assetUrl('index.html')}" target="_blank" rel="noopener noreferrer">Sounder Wild Boar Pack</a></span>
              ${sponsorBarLink}
            </div>
          </div>
        `;
      }

      const ctaText = tier === 'subordinate_hog' ? 'Visit →' : `${escapeHtml(co.ctaLabel || 'Visit')} →`;

      shell.innerHTML = `
        <div class="sw-bar ${animateSwap ? 'sw-swap-anim' : ''}" data-tier="${escapeHtml(tier)}" data-company="${escapeHtml(co.slug || co.id)}" data-category="${escapeHtml(co.category || '')}" data-owner="${escapeHtml(co.ownerHandle || '')}">
          <div class="sw-left">
            ${logoHtml}
            <div class="sw-text-col">
              ${tierPillHtml}
              <strong class="sw-name">${escapeHtml(co.name)}</strong>
              ${hasAnnouncement ? '<span class="sw-announce-pill">NEWS</span>' : ''}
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
          category: co.category || '',
          ownerHandle: co.ownerHandle || '',
          tier,
          variant: taglineObj.variant
        });
      }

      const toggleBtn = shell.querySelector('.sw-drawer-toggle');
      if (toggleBtn) {
        toggleBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          setDrawerState(!drawerOpen);
        });
      }

      const mainCta = shell.querySelector('.sw-main-cta');
      if (mainCta) {
        mainCta.addEventListener('click', () => {
          recordInteraction({
            type: 'click',
            companySlug: co.slug || co.id,
            companyName: co.name,
            category: co.category || '',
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
          if (historyPos > 0) {
            historyPos--;
            currentCompany = history[historyPos];
          } else {
            currentCompany = pickNextWeighted(pool, currentCompany);
          }
          showingAnnouncement = false;
          render(true);
          startAutoRotate();
          if (typeof options.onLayoutChange === 'function') options.onLayoutChange();
        });
      }

      const nextBtn = shell.querySelector('.sw-next');
      if (nextBtn) {
        nextBtn.addEventListener('click', () => {
          if (tier === 'matriarch' && cfg.announcement && !showingAnnouncement) {
            showingAnnouncement = true;
            render(true);
          } else {
            advanceWeighted(true);
          }
          startAutoRotate();
        });
      }

      const closeBtn = shell.querySelector('.sw-close');
      if (closeBtn) {
        closeBtn.addEventListener('click', () => {
          destroy();
          if (typeof options.onClose === 'function') options.onClose();
        });
      }
    }

    function destroy() {
      destroyed = true;
      stopAutoRotate();
      clearTimeout(hoverCloseTimer);
      host.remove();
    }

    container._sounderCleanup = destroy;
    render(false);
    startAutoRotate();

    return {
      host,
      shadow,
      setDrawer: setDrawerState,
      stopAutoRotate,
      startAutoRotate,
      advanceNow() { advanceWeighted(true); },
      getCurrentCompany() { return currentCompany; },
      getPool() { return pool.slice(); },
      destroy
    };
  }

  async function mountPageBanner(opts = {}) {
    if (_activePageInstance) {
      _activePageInstance.destroy();
      _activePageInstance = null;
    }
    const existing = document.getElementById('sounder-fixed-banner-root');
    if (existing) existing.remove();
    restoreHostOffsets();

    const allCompanies = await fetchActivePool();
    if (!allCompanies.length) return null;

    const hostCompanySlug = (opts.company || '').toLowerCase();
    const hostCompany = allCompanies.find(c => (c.slug || '').toLowerCase() === hostCompanySlug) || null;
    const hostCfg = hostCompany?.bannerConfig || {};

    const hidePaths = Array.isArray(opts.hidePaths) ? opts.hidePaths : (hostCfg.hidePaths || []);
    if (hidePaths.some(pat => matchWildcardPath(pat, global.location.pathname))) {
      return null;
    }

    // Selected categories: explicit option/script attribute takes priority, then host company's saved categories
    const explicitCats = opts.categories !== undefined ? parseCategories(opts.categories) : parseCategories(hostCfg.selectedCategories);
    const exclCats = new Set((opts.excludeCategories || hostCfg.excludeCategories || []).map(s => s.toLowerCase()));
    const exclCos = new Set((opts.excludeCompanies || hostCfg.excludeCompanies || []).map(s => s.toLowerCase()));

    let filtered = filterByCategories(allCompanies, explicitCats).filter(co => {
      if (exclCats.has(String(co.category || '').toLowerCase())) return false;
      if (exclCos.has(String(co.slug || '').toLowerCase())) return false;
      if (opts.forceTier && co.tier !== opts.forceTier) return false;
      return true;
    });

    // Exclude host company itself only if other matching partner businesses exist
    if (hostCompany && !opts.includeSelf) {
      const withoutSelf = filtered.filter(co => co.slug !== hostCompany.slug);
      if (withoutSelf.length > 0) filtered = withoutSelf;
    }

    // If user chose categories that currently have 0 matches, gracefully fall back to full pack
    if (!filtered.length) filtered = allCompanies;

    const pos = opts.position || hostCfg.position || 'top';
    const delayMs = Number(opts.delayMs ?? hostCfg.delayMs ?? 0);
    const scrollPx = Number(opts.scrollPx ?? hostCfg.scrollPx ?? 0);
    const rotateIntervalSec = Number(opts.rotateIntervalSec ?? hostCfg.rotateIntervalSec ?? DEFAULT_ROTATE_INTERVAL_SEC);

    const doMount = () => {
      const wrapper = document.createElement('div');
      wrapper.id = 'sounder-fixed-banner-root';
      wrapper.setAttribute('data-sounder-position', pos);
      wrapper.setAttribute('data-sounder-categories', explicitCats.join(','));
      wrapper.style.zIndex = '2147483000';

      if (pos === 'top') {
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

      const inst = renderInto(wrapper, filtered, {
        edge: pos !== 'corner',
        position: pos,
        theme: opts.theme || hostCfg.theme || 'auto',
        forceTier: opts.forceTier || null,
        weightedInitial: true,
        autoRotate: opts.autoRotate !== false,
        rotateIntervalSec,
        closable: true,
        onLayoutChange() {
          if (pos === 'top') syncTopBarHeight(wrapper);
        },
        onClose() {
          wrapper.remove();
          _activePageInstance = null;
          restoreHostOffsets();
        }
      });

      _activePageInstance = inst;
      if (pos === 'top') {
        syncTopBarHeight(wrapper);
        if (typeof global.ResizeObserver === 'function') {
          _activeResizeObserver = new global.ResizeObserver(() => syncTopBarHeight(wrapper));
          _activeResizeObserver.observe(wrapper);
        }
      }
      return inst;
    };

    return new Promise((resolve) => {
      const scheduleMount = () => {
        if (scrollPx > 0 && global.scrollY < scrollPx) {
          const onScroll = () => {
            if (global.scrollY >= scrollPx) {
              global.removeEventListener('scroll', onScroll);
              resolve(doMount());
            }
          };
          global.addEventListener('scroll', onScroll, { passive: true });
        } else {
          resolve(doMount());
        }
      };

      if (delayMs > 0) {
        setTimeout(scheduleMount, delayMs);
      } else {
        scheduleMount();
      }
    });
  }

  global.SounderWidget = {
    BASE_URL,
    TIER_WEIGHTS,
    DEFAULT_ROTATE_INTERVAL_SEC,
    parseCategories,
    filterByCategories,
    pickWeighted,
    pickNextWeighted,
    fetchActivePool,
    renderInto,
    mountPageBanner,
    getActiveInstance() { return _activePageInstance; },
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
      categories: currentScriptEl.hasAttribute('data-categories') ? currentScriptEl.getAttribute('data-categories') : undefined,
      rotateIntervalSec: currentScriptEl.getAttribute('data-rotate-interval') ? Number(currentScriptEl.getAttribute('data-rotate-interval')) : undefined,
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
