/**
 * SounderStore — Zero-Backend Static Data, Web Crypto Auth & Editable Per-User JSON Layer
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
    dominant_hog: { id: 'dominant_hog', name: 'Dominant Hogs', weight: 1.2, bannerHeightPx: 48, maxOfferings: 3, hasDrawer: true, hasAdSlot: false, hasAbTaglines: false },
    matriarch: { id: 'matriarch', name: 'Matriarchs', weight: 1.3, bannerHeightPx: 64, maxOfferings: 4, hasDrawer: true, hasAdSlot: true, hasAbTaglines: true }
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
        tierWeights: { subordinate_hog: 1, dominant_hog: 1.2, matriarch: 1.3 },
        tiers: DEFAULT_TIERS,
        categories: ['Developer Tools', 'SaaS & Productivity', 'Design & Creative', 'Marketing & Growth']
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

  /* ================= Web Crypto PBKDF2-SHA256 Auth ================= */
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
      return { ok: false, error: 'No Sounder account matches that email. Try founder@sounder.demo or register a new pack account.' };
    }
    const valid = await verifyPassword(String(password || ''), user.auth);
    if (!valid) {
      return { ok: false, error: 'Incorrect password. Demo founder password is sounder-demo-pass.' };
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
    if (!password || password.length < 6) return { ok: false, error: 'Password must be at least 6 characters.' };

    const users = await loadAllUsers();
    if (users.some(u => u.email.toLowerCase() === cleanEmail)) {
      return { ok: false, error: 'An account with this email already exists. Try logging in instead.' };
    }
    if (users.some(u => u.handle.toLowerCase() === cleanHandle)) {
      return { ok: false, error: `The handle "${cleanHandle}" is already taken. Pick another handle.` };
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
        category: firstCompany.category || 'SaaS & Productivity',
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
      role: 'Indie Maker',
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
      : (tagline ? [tagline] : ['Built by an indie maker in the Sounder pack.']);

    return {
      id: co.id || `co_${Date.now().toString(36)}`,
      slug: slugify(co.slug || co.name || 'company'),
      name: String(co.name || 'Untitled Startup').trim(),
      url: String(co.url || 'https://example.com').trim(),
      logo: ALLOWED_LOGOS.includes(co.logo) ? co.logo : 'boar.svg',
      category: String(co.category || 'Developer Tools'),
      status: co.status === 'paused' ? 'paused' : 'active',
      tagline: taglines[0],
      taglines,
      perk: String(co.perk || '').trim(),
      ctaLabel: String(co.ctaLabel || 'Visit').trim(),
      badgeText: String(co.badgeText || '').trim(),
      offerings: Array.isArray(co.offerings)
        ? co.offerings.slice(0, 4).map(o => ({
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

  function validateUserSchema(doc) {
    const errors = [];
    if (!doc || typeof doc !== 'object' || Array.isArray(doc)) {
      return { valid: false, errors: ['Root JSON value must be an object.'] };
    }
    if (!doc.handle || typeof doc.handle !== 'string' || !/^[a-z0-9-]+$/i.test(doc.handle)) {
      errors.push('"handle" must be a non-empty alphanumeric/hyphen string.');
    }
    if (!doc.name || typeof doc.name !== 'string') {
      errors.push('"name" must be a non-empty string.');
    }
    if (!doc.email || typeof doc.email !== 'string' || !doc.email.includes('@')) {
      errors.push('"email" must be a valid email address.');
    }
    if (!VALID_TIERS.includes(doc.tier)) {
      errors.push(`"tier" must be one of: ${VALID_TIERS.join(', ')}.`);
    }
    if ('password' in doc) {
      errors.push('Plaintext "password" field is forbidden! Only salted PBKDF2-SHA256 "auth" hash objects are permitted.');
    }
    if (!doc.auth || typeof doc.auth !== 'object' || !doc.auth.salt || !doc.auth.passwordHash) {
      errors.push('"auth" must include "salt" and "passwordHash" (PBKDF2-SHA256).');
    }
    if (!Array.isArray(doc.companies)) {
      errors.push('"companies" must be an array.');
    } else {
      doc.companies.forEach((co, idx) => {
        if (!co || typeof co !== 'object') {
          errors.push(`companies[${idx}] must be an object.`);
          return;
        }
        if (!co.name) errors.push(`companies[${idx}].name is required.`);
        if (!co.url || !/^https?:\/\//i.test(co.url)) {
          errors.push(`companies[${idx}].url must start with http:// or https://.`);
        }
        if (co.offerings && (!Array.isArray(co.offerings) || co.offerings.length > 4)) {
          errors.push(`companies[${idx}].offerings must be an array of at most 4 items.`);
        }
      });
    }
    return { valid: errors.length === 0, errors };
  }

  function cleanUserForExport(doc) {
    const copy = structuredClone(doc);
    delete copy._sourceFile;
    return copy;
  }

  function saveUserOverride(userDoc) {
    const clean = cleanUserForExport(userDoc);
    const overlay = getUsersOverlay();
    overlay[clean.handle.toLowerCase()] = clean;
    saveUsersOverlay(overlay);
    const sess = getSession();
    if (sess && sess.handle.toLowerCase() === clean.handle.toLowerCase()) {
      setSession(clean);
    }
    return clean;
  }

  async function resetUserOverride(handle) {
    const overlay = getUsersOverlay();
    delete overlay[handle.toLowerCase()];
    saveUsersOverlay(overlay);
    const users = await loadAllUsers();
    const restored = users.find(u => u.handle.toLowerCase() === handle.toLowerCase()) || null;
    if (restored) setSession(restored);
    return restored;
  }

  /* ================= Editable Local File Workflow ================= */
  function downloadJsonFile(userDoc) {
    const clean = cleanUserForExport(userDoc);
    const filename = `${clean.handle}.json`;
    const content = JSON.stringify(clean, null, 2) + '\n';
    const blob = new Blob([content], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    return { method: 'download', filename };
  }

  async function saveToLocalFile(userDoc) {
    const clean = cleanUserForExport(userDoc);
    const filename = `${clean.handle}.json`;
    const content = JSON.stringify(clean, null, 2) + '\n';

    if (typeof global.showSaveFilePicker === 'function') {
      try {
        const handle = await global.showSaveFilePicker({
          suggestedName: filename,
          types: [{ description: 'Sounder User JSON', accept: { 'application/json': ['.json'] } }]
        });
        const writable = await handle.createWritable();
        await writable.write(content);
        await writable.close();
        return { method: 'fs-api', filename };
      } catch (err) {
        if (err && err.name === 'AbortError') {
          return { method: 'cancelled', filename };
        }
      }
    }
    return downloadJsonFile(clean);
  }

  /* ================= Host-Local Interaction Analytics ================= */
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

  function exportLocalStatsJson() {
    const stats = getLocalStats();
    const blob = new Blob([JSON.stringify(stats, null, 2) + '\n'], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'sounder-local-analytics.json';
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function exportLocalStatsCsv() {
    const stats = getLocalStats();
    const rows = [
      ['company_slug', 'company_name', 'tier', 'impressions', 'clicks', 'offering_clicks', 'sponsor_clicks', 'drawer_opens', 'ctr_pct']
    ];
    for (const [slug, r] of Object.entries(stats.byCompany)) {
      const ctr = r.impressions > 0 ? ((r.clicks / r.impressions) * 100).toFixed(2) : '0.00';
      rows.push([
        slug,
        `"${String(r.name || '').replace(/"/g, '""')}"`,
        r.tier,
        r.impressions,
        r.clicks,
        r.offeringClicks,
        r.sponsorClicks,
        r.drawerOpens,
        ctr
      ]);
    }
    const csv = rows.map(r => r.join(',')).join('\n') + '\n';
    const blob = new Blob([csv], { type: 'text/csv' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'sounder-local-analytics.csv';
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  global.SounderStore = {
    STORAGE_KEYS,
    VALID_TIERS,
    ALLOWED_LOGOS,
    loadConfig,
    loadStaticUsers,
    loadAllUsers,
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
    validateUserSchema,
    cleanUserForExport,
    saveUserOverride,
    resetUserOverride,
    downloadJsonFile,
    saveToLocalFile,
    getLocalStats,
    recordLocalEvent,
    clearLocalStats,
    exportLocalStatsJson,
    exportLocalStatsCsv,
    slugify
  };
})(window);
