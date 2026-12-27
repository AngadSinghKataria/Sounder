/**
 * SounderStore — Client-side data, auth & local activity layer.
 * Uses strictly relative paths (./data/...) so the site works seamlessly at root `/`
 * AND under GitHub Pages project subpaths like `/Sounder/`.
 */
(function (global) {
  'use strict';

  const STORAGE_KEYS = {
    USERS_OVERLAY: 'sounder_users_overlay_v1',
    SESSION: 'sounder_session_v1',
    LOCAL_STATS: 'sounder_local_stats_v1'
  };

  const DEFAULT_TIERS = {
    subordinate_hog: { id: 'subordinate_hog', name: 'Subordinate Hog', weight: 1, bannerHeightPx: 36, maxOfferings: 0, hasDrawer: false, hasAdSlot: false, hasAbTaglines: false },
    dominant_hog: { id: 'dominant_hog', name: 'Dominant Hogs', weight: 2, bannerHeightPx: 48, maxOfferings: 3, hasDrawer: true, hasAdSlot: false, hasAbTaglines: false },
    matriarch: { id: 'matriarch', name: 'Matriarchs', weight: 3, bannerHeightPx: 64, maxOfferings: 4, hasDrawer: true, hasAdSlot: true, hasAbTaglines: true }
  };

  const VALID_TIERS = ['subordinate_hog', 'dominant_hog', 'matriarch'];
  const ALLOWED_LOGOS = [
    'boar.svg', 'crown.svg', 'acorn.svg', 'pine.svg', 'mushroom.svg', 'paws.svg',
    'sparkles.svg', 'megaphone.svg', 'trophy.svg', 'rocket.svg', 'coins.svg',
    'palette.svg', 'star.svg', 'party.svg', 'leaf.svg', 'shield.svg'
  ];

  let _configCache = null;
  let _staticUsersCache = null;

  function resolveRelative(relPath) {
    return new URL(relPath, global.location.href).href;
  }

  async function fetchJson(relPath) {
    const res = await fetch(resolveRelative(relPath), { cache: 'no-cache' });
    if (!res.ok) {
      throw new Error(`Failed to fetch ${relPath}: HTTP ${res.status}`);
    }
    return res.json();
  }

  async function loadConfig() {
    if (_configCache) return _configCache;
    try {
      _configCache = await fetchJson('./data/config.json');
    } catch (err) {
      console.warn('[SounderStore] Falling back to default config:', err.message);
      _configCache = {
        site: { name: 'Sounder', publicBaseUrl: 'https://angadsinghkataria.github.io/Sounder/' },
        tierWeights: { subordinate_hog: 1, dominant_hog: 2, matriarch: 3 },
        defaultRotateIntervalSec: 7,
        tiers: DEFAULT_TIERS,
        categories: ['Developer Tools', 'Business & Productivity', 'Design & Creative', 'Marketing & Growth', 'Payments & Finance']
      };
    }
    return _configCache;
  }

  async function loadStaticUsers() {
    if (_staticUsersCache) return _staticUsersCache.map(u => structuredClone(u));
    const idx = await fetchJson('./data/users/index.json');
    const files = Array.isArray(idx.users) ? idx.users : [];
    const results = await Promise.all(
      files.map(async (filename) => {
        try {
          const doc = await fetchJson(`./data/users/${filename}`);
          doc._sourceFile = filename;
          return doc;
        } catch (err) {
          console.warn(`[SounderStore] Could not load user file ${filename}:`, err.message);
          return null;
        }
      })
    );
    _staticUsersCache = results.filter(Boolean);
    return _staticUsersCache.map(u => structuredClone(u));
  }

  function getUsersOverlay() {
    try {
      const raw = localStorage.getItem(STORAGE_KEYS.USERS_OVERLAY);
      const parsed = raw ? JSON.parse(raw) : {};
      return parsed && typeof parsed === 'object' ? parsed : {};
    } catch {
      return {};
    }
  }

  function saveUsersOverlay(overlay) {
    localStorage.setItem(STORAGE_KEYS.USERS_OVERLAY, JSON.stringify(overlay));
  }

  async function loadAllUsers() {
    const staticUsers = await loadStaticUsers();
    const overlay = getUsersOverlay();
    const byHandle = new Map();
    for (const u of staticUsers) {
      byHandle.set(u.handle.toLowerCase(), u);
    }
    for (const [handleKey, overrideDoc] of Object.entries(overlay)) {
      if (overrideDoc && overrideDoc.handle) {
        byHandle.set(handleKey.toLowerCase(), structuredClone(overrideDoc));
      }
    }
    return Array.from(byHandle.values());
  }

  async function getAllActiveCompanies() {
    const users = await loadAllUsers();
    const list = [];
    for (const u of users) {
      const companies = Array.isArray(u.companies) ? u.companies : [];
      for (const co of companies) {
        if ((co.status || 'active') === 'active') {
          list.push({
            ...structuredClone(co),
            ownerHandle: u.handle,
            ownerName: u.name,
            tier: u.tier || 'subordinate_hog'
          });
        }
      }
    }
    return list;
  }

  /* ================= Client-Side Salted Password Verification ================= */
  function generateSaltHex(byteLen = 16) {
    const bytes = new Uint8Array(byteLen);
    global.crypto.getRandomValues(bytes);
    return Array.from(bytes).map(b => b.toString(16).padStart(2, '0')).join('');
  }

  async function hashPassword(password, saltHex, iterations = 100000) {
    const enc = new TextEncoder();
    const keyMaterial = await global.crypto.subtle.importKey(
      'raw',
      enc.encode(password),
      'PBKDF2',
      false,
      ['deriveBits']
    );
    const pairs = saltHex.match(/.{1,2}/g) || [];
    const saltBytes = Uint8Array.from(pairs.map(h => parseInt(h, 16)));
    const bits = await global.crypto.subtle.deriveBits(
      { name: 'PBKDF2', salt: saltBytes, iterations, hash: 'SHA-256' },
      keyMaterial,
      256
    );
    return Array.from(new Uint8Array(bits)).map(b => b.toString(16).padStart(2, '0')).join('');
  }

  async function verifyPassword(password, authObj) {
    if (!authObj || !authObj.salt || !authObj.passwordHash) return false;
    const iterations = Number(authObj.iterations) || 100000;
    const computed = await hashPassword(password, authObj.salt, iterations);
    if (computed.length !== authObj.passwordHash.length) return false;
    let diff = 0;
    for (let i = 0; i < computed.length; i++) {
      diff |= computed.charCodeAt(i) ^ authObj.passwordHash.charCodeAt(i);
    }
    return diff === 0;
  }

  function getSession() {
    try {
      const raw = localStorage.getItem(STORAGE_KEYS.SESSION);
      return raw ? JSON.parse(raw) : null;
    } catch {
      return null;
    }
  }

  function setSession(userDoc) {
    const session = {
      handle: userDoc.handle,
      email: userDoc.email,
      name: userDoc.name,
      tier: userDoc.tier,
      loggedInAt: new Date().toISOString()
    };
    localStorage.setItem(STORAGE_KEYS.SESSION, JSON.stringify(session));
    return session;
  }

  function clearSession() {
    localStorage.removeItem(STORAGE_KEYS.SESSION);
  }

  async function getCurrentUser() {
    const sess = getSession();
    if (!sess || !sess.handle) return null;
    const users = await loadAllUsers();
    return users.find(u => u.handle.toLowerCase() === sess.handle.toLowerCase()) || null;
  }

  async function login(email, password) {
    const normalized = String(email || '').trim().toLowerCase();
    const users = await loadAllUsers();
    const user = users.find(u => String(u.email || '').trim().toLowerCase() === normalized);
    if (!user) {
      return { ok: false, error: 'We could not find an account with that email. Try the demo account or create a free account.' };
    }
    const valid = await verifyPassword(String(password || ''), user.auth);
    if (!valid) {
      return { ok: false, error: 'That password did not match. For the demo account, use sounder-demo-pass.' };
    }
    setSession(user);
    return { ok: true, user };
  }

  function slugify(str) {
    return String(str || '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 40) || 'maker';
  }

  async function register({ name, email, handle, password, tier, firstCompany }) {
    const cleanEmail = String(email || '').trim().toLowerCase();
    const cleanName = String(name || '').trim();
    const cleanHandle = slugify(handle || cleanName || cleanEmail.split('@')[0]);
    const chosenTier = VALID_TIERS.includes(tier) ? tier : 'subordinate_hog';

    if (!cleanName || cleanName.length < 2) return { ok: false, error: 'Please enter your name (at least 2 characters).' };
    if (!cleanEmail || !cleanEmail.includes('@')) return { ok: false, error: 'Please enter a valid email address.' };
    if (!password || password.length < 6) return { ok: false, error: 'Please pick a password with at least 6 characters.' };

    const users = await loadAllUsers();
    if (users.some(u => u.email.toLowerCase() === cleanEmail)) {
      return { ok: false, error: 'An account with this email already exists. Try logging in instead.' };
    }
    if (users.some(u => u.handle.toLowerCase() === cleanHandle)) {
      return { ok: false, error: `That username "${cleanHandle}" is already taken. Try adding a number or word.` };
    }

    const salt = generateSaltHex(16);
    const passwordHash = await hashPassword(password, salt, 100000);

    const companies = [];
    if (firstCompany && firstCompany.name && firstCompany.url) {
      companies.push(normalizeCompany({
        id: `co_${slugify(firstCompany.name).replace(/-/g, '_')}_${Date.now().toString(36).slice(-4)}`,
        slug: slugify(firstCompany.name),
        name: firstCompany.name.trim(),
        url: firstCompany.url.trim(),
        category: firstCompany.category || 'Business & Productivity',
        tagline: firstCompany.tagline || `${firstCompany.name.trim()} — proud member of the Sounder pack.`,
        taglines: [firstCompany.tagline || `${firstCompany.name.trim()} — proud member of the Sounder pack.`],
        logo: firstCompany.logo || 'boar.svg',
        ctaLabel: 'Visit Site',
        status: 'active'
      }));
    }

    const userDoc = {
      schemaVersion: 1,
      handle: cleanHandle,
      name: cleanName,
      email: cleanEmail,
      role: 'Business Owner',
      avatar: 'boar.svg',
      tier: chosenTier,
      createdAt: new Date().toISOString(),
      auth: {
        hashAlgo: 'PBKDF2-SHA256',
        iterations: 100000,
        salt,
        passwordHash
      },
      companies
    };

    saveUserOverride(userDoc);
    setSession(userDoc);
    return { ok: true, user: userDoc };
  }

  function normalizeCompany(co) {
    const tagline = String(co.tagline || (Array.isArray(co.taglines) && co.taglines[0]) || '').trim();
    const taglines = Array.isArray(co.taglines) && co.taglines.length
      ? co.taglines.map(t => String(t || '').trim()).filter(Boolean).slice(0, 3)
      : (tagline ? [tagline] : ['Proud member of the Sounder cross-promotion pack.']);

    const rot = Number(co.bannerConfig?.rotateIntervalSec);
    const rotateIntervalSec = Number.isFinite(rot) && rot >= 1 && rot <= 60 ? rot : 7;

    return {
      id: co.id || `co_${Date.now().toString(36)}`,
      slug: slugify(co.slug || co.name || 'company'),
      name: String(co.name || 'Untitled Business').trim(),
      url: String(co.url || 'https://example.com').trim(),
      logo: ALLOWED_LOGOS.includes(co.logo) ? co.logo : 'boar.svg',
      category: String(co.category || 'Business & Productivity'),
      status: co.status === 'paused' ? 'paused' : 'active',
      tagline: taglines[0],
      taglines,
      perk: String(co.perk || '').trim(),
      ctaLabel: String(co.ctaLabel || 'Visit').trim(),
      badgeText: String(co.badgeText || '').trim(),
      offerings: Array.isArray(co.offerings)
        ? co.offerings.slice(0, 12).map(o => ({
            title: String(o.title || '').trim(),
            subtitle: String(o.subtitle || '').trim(),
            price: String(o.price || '').trim(),
            url: String(o.url || co.url || '').trim(),
            tag: String(o.tag || 'Product').trim()
          })).filter(o => o.title)
        : [],
      adSlot: {
        mode: co.adSlot && co.adSlot.mode === 'sponsor' ? 'sponsor' : 'open',
        sponsorName: String(co.adSlot?.sponsorName || '').trim(),
        headline: String(co.adSlot?.headline || '').trim(),
        ctaLabel: String(co.adSlot?.ctaLabel || '').trim(),
        url: String(co.adSlot?.url || '').trim(),
        rate: String(co.adSlot?.rate || '').trim(),
        bookingUrl: String(co.adSlot?.bookingUrl || '').trim()
      },
      bannerConfig: {
        position: ['top', 'bottom', 'corner'].includes(co.bannerConfig?.position) ? co.bannerConfig.position : 'top',
        theme: ['auto', 'light', 'dark', 'woodland'].includes(co.bannerConfig?.theme) ? co.bannerConfig.theme : 'auto',
        accentColor: /^#[0-9a-fA-F]{6}$/.test(co.bannerConfig?.accentColor || '') ? co.bannerConfig.accentColor : '#FF5A5F',
        bgColor: /^#[0-9a-fA-F]{6}$/.test(co.bannerConfig?.bgColor || '') ? co.bannerConfig.bgColor : '#FFF8E7',
        fontStyle: ['fredoka', 'bangers', 'nunito'].includes(co.bannerConfig?.fontStyle) ? co.bannerConfig.fontStyle : 'fredoka',
        selectedCategories: Array.isArray(co.bannerConfig?.selectedCategories) ? co.bannerConfig.selectedCategories.filter(Boolean) : [],
        rotateIntervalSec,
        excludeCategories: Array.isArray(co.bannerConfig?.excludeCategories) ? co.bannerConfig.excludeCategories.filter(Boolean) : [],
        excludeCompanies: Array.isArray(co.bannerConfig?.excludeCompanies) ? co.bannerConfig.excludeCompanies.filter(Boolean) : [],
        hidePaths: Array.isArray(co.bannerConfig?.hidePaths) ? co.bannerConfig.hidePaths.filter(Boolean) : [],
        delayMs: Math.max(0, Number(co.bannerConfig?.delayMs) || 0),
        scrollPx: Math.max(0, Number(co.bannerConfig?.scrollPx) || 0),
        announcement: String(co.bannerConfig?.announcement || '').trim(),
        sponsorBarUrl: String(co.bannerConfig?.sponsorBarUrl || '').trim()
      }
    };
  }

  function saveUserOverride(userDoc) {
    const clean = structuredClone(userDoc);
    delete clean._sourceFile;
    const overlay = getUsersOverlay();
    overlay[clean.handle.toLowerCase()] = clean;
    saveUsersOverlay(overlay);
    const sess = getSession();
    if (sess && sess.handle.toLowerCase() === clean.handle.toLowerCase()) {
      setSession(clean);
    }
    return clean;
  }

  /* ================= Local Session Activity ================= */
  function getLocalStats() {
    try {
      const raw = localStorage.getItem(STORAGE_KEYS.LOCAL_STATS);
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

  function recordLocalEvent(detail) {
    const stats = getLocalStats();
    const type = detail.type || 'impression';
    const slug = detail.companySlug || 'unknown';
    const name = detail.companyName || slug;

    if (!stats.byCompany[slug]) {
      stats.byCompany[slug] = {
        name,
        tier: detail.tier || 'subordinate_hog',
        impressions: 0,
        clicks: 0,
        offeringClicks: 0,
        sponsorClicks: 0,
        drawerOpens: 0
      };
    }

    const row = stats.byCompany[slug];
    row.name = name;
    if (detail.tier) row.tier = detail.tier;

    if (type === 'impression') { stats.totals.impressions++; row.impressions++; }
    if (type === 'click') { stats.totals.clicks++; row.clicks++; }
    if (type === 'offering_click') { stats.totals.offeringClicks++; row.offeringClicks++; }
    if (type === 'sponsor_click') { stats.totals.sponsorClicks++; row.sponsorClicks++; }
    if (type === 'drawer_open') { stats.totals.drawerOpens++; row.drawerOpens++; }

    if (detail.variant && ['A', 'B', 'C'].includes(detail.variant) && (type === 'impression' || type === 'click')) {
      stats.variants[detail.variant] = (stats.variants[detail.variant] || 0) + 1;
    }

    stats.recentEvents.unshift({
      timestamp: detail.timestamp || new Date().toISOString(),
      type,
      companySlug: slug,
      companyName: name,
      tier: detail.tier || 'subordinate_hog',
      variant: detail.variant || 'A',
      target: detail.target || ''
    });
    stats.recentEvents = stats.recentEvents.slice(0, 60);

    try {
      localStorage.setItem(STORAGE_KEYS.LOCAL_STATS, JSON.stringify(stats));
    } catch {}
    return stats;
  }

  function clearLocalStats() {
    localStorage.removeItem(STORAGE_KEYS.LOCAL_STATS);
    return getLocalStats();
  }

  async function loadNetworkStats(config) {
    const cfg = config || await loadConfig();
    const endpoint = String(cfg?.analyticsEndpoint || '').trim().replace(/\/+$/, '');
    const summaryUrl = String(cfg?.statsSummaryUrl || './data/stats/summary.json').trim();

    let remoteSummary = null;
    let source = 'pack-rollup';

    if (endpoint) {
      try {
        const res = await fetch(`${endpoint}/stats.json`, { cache: 'no-cache' });
        if (res.ok) {
          remoteSummary = await res.json();
          source = 'live-network';
        }
      } catch {}
    }

    if (!remoteSummary) {
      try {
        remoteSummary = await fetchJson(summaryUrl);
        source = 'pack-rollup';
      } catch {
        remoteSummary = { totals: {}, byCompany: {} };
      }
    }

    const local = getLocalStats();
    const companies = await getAllActiveCompanies();
    const nameBySlug = new Map(companies.map(c => [c.slug, { name: c.name, tier: c.tier }]));

    const byCompany = {};
    const addRow = (slug, srcRow) => {
      if (!byCompany[slug]) {
        const meta = nameBySlug.get(slug);
        byCompany[slug] = {
          name: srcRow.name || meta?.name || slug,
          tier: srcRow.tier || meta?.tier || 'subordinate_hog',
          impressions: 0,
          clicks: 0,
          drawerOpens: 0,
          offeringClicks: 0,
          sponsorClicks: 0
        };
      }
      const target = byCompany[slug];
      target.impressions += Number(srcRow.impressions) || 0;
      target.clicks += Number(srcRow.clicks) || 0;
      target.drawerOpens += Number(srcRow.drawerOpens ?? srcRow.drawer_opens) || 0;
      target.offeringClicks += Number(srcRow.offeringClicks ?? srcRow.offering_clicks) || 0;
      target.sponsorClicks += Number(srcRow.sponsorClicks ?? srcRow.sponsor_clicks) || 0;
    };

    for (const [slug, row] of Object.entries(remoteSummary.byCompany || {})) addRow(slug, row);
    for (const [slug, row] of Object.entries(local.byCompany || {})) addRow(slug, row);

    const totals = { impressions: 0, clicks: 0, drawerOpens: 0, offeringClicks: 0, sponsorClicks: 0, ctrPct: 0 };
    for (const row of Object.values(byCompany)) {
      row.ctrPct = row.impressions > 0 ? Number(((row.clicks / row.impressions) * 100).toFixed(2)) : 0;
      totals.impressions += row.impressions;
      totals.clicks += row.clicks;
      totals.drawerOpens += row.drawerOpens;
      totals.offeringClicks += row.offeringClicks;
      totals.sponsorClicks += row.sponsorClicks;
    }
    totals.ctrPct = totals.impressions > 0 ? Number(((totals.clicks / totals.impressions) * 100).toFixed(2)) : 0;

    const dailyByCompany = {};
    const rawDailyByCo = remoteSummary.dailyByCompany || {};
    const allDaysSet = new Set((remoteSummary.daily || []).map(d => d.day));
    for (const arr of Object.values(rawDailyByCo)) {
      for (const item of arr || []) if (item.day) allDaysSet.add(item.day);
    }
    const todayKey = new Date().toISOString().slice(0, 10);
    if (!allDaysSet.size) {
      for (let i = 13; i >= 0; i--) {
        allDaysSet.add(new Date(Date.now() - i * 86400000).toISOString().slice(0, 10));
      }
    }
    const sortedDays = Array.from(allDaysSet).sort().slice(-14);
    const lastDayKey = sortedDays[sortedDays.length - 1] || todayKey;

    for (const [slug, arr] of Object.entries(rawDailyByCo)) {
      const byDay = new Map((arr || []).map(d => [d.day, d]));
      dailyByCompany[slug] = sortedDays.map(day => {
        const d = byDay.get(day);
        return {
          day,
          impressions: Number(d?.impressions) || 0,
          clicks: Number(d?.clicks) || 0,
          drawerOpens: Number(d?.drawerOpens ?? d?.drawer_opens) || 0,
          offeringClicks: Number(d?.offeringClicks ?? d?.offering_clicks) || 0,
          sponsorClicks: Number(d?.sponsorClicks ?? d?.sponsor_clicks) || 0
        };
      });
    }

    // Merge browser-local session activity into the latest day bucket of dailyByCompany
    for (const [slug, localRow] of Object.entries(local.byCompany || {})) {
      if (!dailyByCompany[slug]) {
        dailyByCompany[slug] = sortedDays.map(day => ({ day, impressions: 0, clicks: 0, drawerOpens: 0, offeringClicks: 0, sponsorClicks: 0 }));
      }
      const bucket = dailyByCompany[slug][dailyByCompany[slug].length - 1];
      if (bucket) {
        bucket.impressions += Number(localRow.impressions) || 0;
        bucket.clicks += Number(localRow.clicks) || 0;
        bucket.drawerOpens += Number(localRow.drawerOpens) || 0;
        bucket.offeringClicks += Number(localRow.offeringClicks) || 0;
        bucket.sponsorClicks += Number(localRow.sponsorClicks) || 0;
      }
    }

    const daily = sortedDays.map((day, idx) => {
      const agg = { day, impressions: 0, clicks: 0, drawerOpens: 0, offeringClicks: 0, sponsorClicks: 0 };
      for (const arr of Object.values(dailyByCompany)) {
        const row = arr[idx];
        if (!row) continue;
        agg.impressions += row.impressions;
        agg.clicks += row.clicks;
        agg.drawerOpens += row.drawerOpens;
        agg.offeringClicks += row.offeringClicks;
        agg.sponsorClicks += row.sponsorClicks;
      }
      return agg;
    });

    return {
      source,
      generatedAt: remoteSummary.generatedAt || null,
      days: sortedDays,
      lastDayKey,
      totals,
      variants: local.variants || { A: 0, B: 0, C: 0 },
      byCompany,
      daily,
      dailyByCompany
    };
  }

  function buildScopedAnalytics(networkStats, userCompanies, scope = 'account') {
    const days = networkStats.days || [];
    const emptyDaily = () => days.map(day => ({ day, impressions: 0, clicks: 0, drawerOpens: 0, offeringClicks: 0, sponsorClicks: 0 }));
    const owned = Array.isArray(userCompanies) ? userCompanies : [];

    let targetList = [];
    let scopeLabel = 'All My Websites (Account Overview)';
    let fileSuffix = 'account';

    if (scope === 'network') {
      scopeLabel = 'Full Pack Network';
      fileSuffix = 'pack';
      targetList = Object.entries(networkStats.byCompany || {}).map(([slug, r]) => ({
        slug,
        name: r.name || slug,
        tier: r.tier || 'subordinate_hog'
      }));
    } else if (scope.startsWith('company:')) {
      const targetSlug = scope.slice('company:'.length);
      const found = owned.find(c => c.slug === targetSlug) || owned[0];
      if (found) {
        scopeLabel = found.name;
        fileSuffix = found.slug;
        targetList = [{ slug: found.slug, name: found.name, tier: found.tier || networkStats.byCompany[found.slug]?.tier || 'subordinate_hog' }];
      }
    } else {
      scope = 'account';
      scopeLabel = `All My Websites (${owned.length})`;
      fileSuffix = 'account';
      targetList = owned.map(c => ({
        slug: c.slug,
        name: c.name,
        tier: c.tier || networkStats.byCompany[c.slug]?.tier || 'subordinate_hog'
      }));
    }

    const byCompany = {};
    const totals = { impressions: 0, clicks: 0, drawerOpens: 0, offeringClicks: 0, sponsorClicks: 0, ctrPct: 0 };
    const daily = emptyDaily();

    for (const item of targetList) {
      const src = networkStats.byCompany[item.slug] || {};
      const row = {
        slug: item.slug,
        name: item.name || src.name || item.slug,
        tier: item.tier || src.tier || 'subordinate_hog',
        impressions: Number(src.impressions) || 0,
        clicks: Number(src.clicks) || 0,
        drawerOpens: Number(src.drawerOpens) || 0,
        offeringClicks: Number(src.offeringClicks) || 0,
        sponsorClicks: Number(src.sponsorClicks) || 0
      };
      row.ctrPct = row.impressions > 0 ? Number(((row.clicks / row.impressions) * 100).toFixed(2)) : 0;
      byCompany[item.slug] = row;

      totals.impressions += row.impressions;
      totals.clicks += row.clicks;
      totals.drawerOpens += row.drawerOpens;
      totals.offeringClicks += row.offeringClicks;
      totals.sponsorClicks += row.sponsorClicks;

      const coDaily = networkStats.dailyByCompany?.[item.slug] || emptyDaily();
      coDaily.forEach((d, idx) => {
        if (!daily[idx]) return;
        daily[idx].impressions += Number(d.impressions) || 0;
        daily[idx].clicks += Number(d.clicks) || 0;
        daily[idx].drawerOpens += Number(d.drawerOpens) || 0;
        daily[idx].offeringClicks += Number(d.offeringClicks) || 0;
        daily[idx].sponsorClicks += Number(d.sponsorClicks) || 0;
      });
    }

    totals.ctrPct = totals.impressions > 0 ? Number(((totals.clicks / totals.impressions) * 100).toFixed(2)) : 0;

    return {
      scope,
      scopeLabel,
      fileSuffix,
      source: networkStats.source,
      totals,
      byCompany,
      daily
    };
  }

  function exportLocalStatsCsv(mergedStats, suffix) {
    const stats = mergedStats || getLocalStats();
    const rows = [
      ['business_slug', 'business_name', 'tier', 'views', 'clicks', 'click_rate_pct', 'showcase_opens', 'product_clicks', 'sponsor_clicks']
    ];
    for (const [slug, r] of Object.entries(stats.byCompany || {})) {
      const ctr = r.impressions > 0 ? ((r.clicks / r.impressions) * 100).toFixed(2) : '0.00';
      rows.push([
        slug,
        `"${String(r.name || slug).replace(/"/g, '""')}"`,
        r.tier,
        r.impressions,
        r.clicks,
        ctr,
        r.drawerOpens || 0,
        r.offeringClicks || 0,
        r.sponsorClicks || 0
      ]);
    }
    const csv = rows.map(r => r.join(',')).join('\n') + '\n';
    const blob = new Blob([csv], { type: 'text/csv' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    const cleanSuffix = slugify(suffix || stats.fileSuffix || 'banner');
    a.download = cleanSuffix === 'banner' ? 'sounder-banner-activity.csv' : `sounder-${cleanSuffix}-activity.csv`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  async function getVerifiedUserRecord(handle) {
    const clean = String(handle || '').trim().toLowerCase();
    if (!clean) return null;
    try {
      const staticUsers = await loadStaticUsers();
      return staticUsers.find(u => String(u.handle || '').toLowerCase() === clean) || null;
    } catch {
      return null;
    }
  }

  function isLiveBillingConfigured(config) {
    const b = config?.billing || {};
    return Boolean(String(b.dominantCheckoutUrl || '').trim() || String(b.matriarchCheckoutUrl || '').trim());
  }

  function buildCheckoutUrl(baseUrl, { handle = '', email = '' } = {}) {
    const raw = String(baseUrl || '').trim();
    if (!/^https?:\/\//i.test(raw)) return '';
    try {
      const u = new URL(raw);
      if (handle) u.searchParams.set('reference_id', String(handle).trim());
      if (email) u.searchParams.set('customer_email', String(email).trim());
      return u.href;
    } catch {
      return raw;
    }
  }

  global.SounderStore = {
    STORAGE_KEYS,
    VALID_TIERS,
    ALLOWED_LOGOS,
    loadConfig,
    loadStaticUsers,
    loadAllUsers,
    getVerifiedUserRecord,
    isLiveBillingConfigured,
    buildCheckoutUrl,
    getAllActiveCompanies,
    hashPassword,
    verifyPassword,
    getSession,
    setSession,
    clearSession,
    getCurrentUser,
    login,
    register,
    normalizeCompany,
    saveUserOverride,
    getLocalStats,
    loadNetworkStats,
    buildScopedAnalytics,
    recordLocalEvent,
    clearLocalStats,
    exportLocalStatsCsv,
    slugify
  };
})(window);
