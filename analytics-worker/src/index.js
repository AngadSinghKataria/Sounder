/**
 * Sounder Analytics Worker (self-contained; paste this whole file into the Cloudflare dashboard).
 * Accepts batched banner events only when at least one paid-tier listing is involved.
 * Paid users read charts with filters. Secrets come only from Cloudflare bindings.
 */

const VALID_EVENTS = new Set(['impression', 'click', 'drawer_open', 'offering_click', 'sponsor_click']);
const PAID_TIERS = new Set(['dominant_hog', 'matriarch']);
const DEFAULT_ORIGIN = 'https://frolicking-piggy.github.io';
const MAX_BATCH = 40;
const MAX_BODY = 131072;
const MAX_SOURCE_LENGTH = 2048;

function json(data, status, headers) {
  return new Response(JSON.stringify(data), {
    status: status || 200,
    headers: { 'Content-Type': 'application/json; charset=utf-8', ...(headers || {}) }
  });
}

function allowedOrigin(request, env) {
  const origin = request.headers.get('Origin') || '';
  const extra = String(env.ALLOWED_ORIGINS || DEFAULT_ORIGIN).split(',').map(s => s.trim()).filter(Boolean);
  if (origin && extra.includes(origin)) return origin;
  if (origin === DEFAULT_ORIGIN) return origin;
  if (/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin)) return origin;
  if (!origin) return extra[0] || DEFAULT_ORIGIN;
  return origin;
}

function corsHeaders(request, env) {
  return {
    'Access-Control-Allow-Origin': allowedOrigin(request, env),
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization',
    Vary: 'Origin'
  };
}

function githubOwnerRepo(env) {
  void env.GITHUB_TOKEN;
  let owner = String(env.GITHUB_OWNER || '').trim();
  let repo = String(env.GITHUB_REPO || '').trim();
  if (owner.includes('/')) {
    const parts = owner.split('/').filter(Boolean);
    owner = parts[0] || owner;
  }
  if (repo.includes('/')) {
    const parts = repo.split('/').filter(Boolean);
    if (!owner) owner = parts[0] || '';
    repo = parts[parts.length - 1] || repo;
  }
  return { owner: owner || 'Frolicking-Piggy', repo: repo || 'Sounder' };
}

function slugOk(value) {
  return /^[a-z0-9][a-z0-9-]{0,63}$/i.test(String(value || ''));
}

function sourceOk(value, sourceType) {
  const source = String(value || '').trim();
  if (!source || source.length > MAX_SOURCE_LENGTH) return false;
  if (sourceType === 'app') {
    return /^[A-Za-z][A-Za-z0-9_]*(\.[A-Za-z][A-Za-z0-9_]*)+$/.test(source);
  }
  try {
    const url = new URL(source);
    return url.protocol === 'http:' || url.protocol === 'https:';
  } catch {
    return false;
  }
}

function validateEvent(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const event = String(raw.event || raw.type || '').trim();
  const company = String(raw.company || raw.companySlug || '').trim().toLowerCase();
  const hostCompany = String(raw.hostCompany || '').trim().toLowerCase();
  const sourceType = String(raw.sourceType || 'website').trim() === 'app' ? 'app' : 'website';
  const source = String(raw.source || '').trim();
  if (!VALID_EVENTS.has(event) || !slugOk(company)) return null;
  if (!sourceOk(source, sourceType)) return null;
  return { event, company, hostCompany, source, sourceType };
}

function listingIsPaid(listing) {
  return !!(listing && (listing.founder || PAID_TIERS.has(listing.tier)));
}

function indexListings(listings) {
  const bySlug = new Map();
  for (const listing of listings || []) {
    for (const co of listing.companies || []) {
      const slug = String(co.slug || '').trim().toLowerCase();
      if (slug) bySlug.set(slug, listing);
    }
  }
  return bySlug;
}

function accountsFetch(env, path, init) {
  const route = path.startsWith('/') ? path : '/' + path;
  if (env.ACCOUNTS && typeof env.ACCOUNTS.fetch === 'function') {
    return env.ACCOUNTS.fetch(new Request('https://sounder-accounts.internal' + route, init));
  }
  const base = String(env.ACCOUNTS_WORKER_URL || 'https://sounder-accounts.frolickingpiggy.workers.dev').replace(/\/+$/, '');
  return fetch(base + route, init);
}

async function loadConfirmedListings(env) {
  const listings = [];
  try {
    const res = await accountsFetch(env, '/listings');
    if (res.ok) {
      const data = await res.json();
      listings.push(...(data.listings || []));
    }
  } catch {}
  const site = String(env.PUBLIC_SITE_URL || 'https://frolicking-piggy.github.io/Sounder/').replace(/\/?$/, '/');
  try {
    const idxRes = await fetch(site + 'data/users/index.json');
    if (idxRes.ok) {
      const idx = await idxRes.json();
      for (const file of idx.users || []) {
        const userRes = await fetch(site + 'data/users/' + file);
        if (userRes.ok) listings.push(await userRes.json());
      }
    }
  } catch {}
  return indexListings(listings);
}

function confirmPaidEvent(parsed, listingIndex) {
  if (!parsed) return null;
  const featured = listingIndex.get(parsed.company);
  const host = parsed.hostCompany ? listingIndex.get(parsed.hostCompany) : null;
  if (!listingIsPaid(featured) && !listingIsPaid(host)) return null;
  return {
    ...parsed,
    tier: listingIsPaid(featured) ? featured.tier : host.tier
  };
}

async function accountsMe(env, request) {
  const auth = request.headers.get('Authorization') || '';
  if (!auth) return null;
  const res = await accountsFetch(env, '/me', { headers: { Authorization: auth } });
  if (!res.ok) return null;
  const data = await res.json();
  return data.user || null;
}

async function ensureSchema(db) {
  await db.prepare(`CREATE TABLE IF NOT EXISTS banner_events (
    day TEXT NOT NULL,
    company_slug TEXT NOT NULL,
    source TEXT NOT NULL,
    source_type TEXT NOT NULL,
    event TEXT NOT NULL,
    count INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (day, company_slug, source, source_type, event)
  )`).run();
}

async function recordEvents(env, events) {
  const day = new Date().toISOString().slice(0, 10);
  for (const item of events) {
    await env.SOUNDER_DB.prepare(
      `INSERT INTO banner_events (day, company_slug, source, source_type, event, count)
       VALUES (?1, ?2, ?3, ?4, ?5, 1)
       ON CONFLICT(day, company_slug, source, source_type, event)
       DO UPDATE SET count = count + 1`
    ).bind(day, item.company, item.source, item.sourceType, item.event).run();
  }
}

function emptyTotals() {
  return { impressions: 0, clicks: 0, drawerOpens: 0, offeringClicks: 0, sponsorClicks: 0, ctrPct: 0 };
}

function addEvent(totals, event, count) {
  if (event === 'impression') totals.impressions += count;
  if (event === 'click') totals.clicks += count;
  if (event === 'drawer_open') totals.drawerOpens += count;
  if (event === 'offering_click') totals.offeringClicks += count;
  if (event === 'sponsor_click') totals.sponsorClicks += count;
}

async function queryStats(env, { companies, source, sourceType, sources }) {
  const placeholders = companies.map((_, i) => '?' + (i + 1)).join(',');
  let sql = `SELECT day, company_slug, source, source_type, event, SUM(count) AS count
             FROM banner_events WHERE company_slug IN (${placeholders})`;
  const binds = [...companies];
  if (source) {
    sql += ` AND source = ?${binds.length + 1}`;
    binds.push(source);
  } else if (Array.isArray(sources) && sources.length) {
    sql += ` AND source IN (${sources.map((_, i) => '?' + (binds.length + i + 1)).join(',')})`;
    binds.push(...sources);
  }
  if (sourceType === 'website' || sourceType === 'app') {
    sql += ` AND source_type = ?${binds.length + 1}`;
    binds.push(sourceType);
  }
  sql += ' GROUP BY day, company_slug, source, source_type, event ORDER BY day ASC';
  const stmt = env.SOUNDER_DB.prepare(sql);
  const { results } = await stmt.bind(...binds).all();

  const totals = emptyTotals();
  const dailyMap = new Map();
  const byCompany = {};
  const bySource = {};
  for (const row of results || []) {
    const count = Number(row.count) || 0;
    addEvent(totals, row.event, count);
    const day = row.day;
    if (!dailyMap.has(day)) dailyMap.set(day, { day, ...emptyTotals() });
    addEvent(dailyMap.get(day), row.event, count);
    if (!byCompany[row.company_slug]) byCompany[row.company_slug] = emptyTotals();
    addEvent(byCompany[row.company_slug], row.event, count);
    const sourceKey = row.source_type + ':' + row.source;
    if (!bySource[sourceKey]) bySource[sourceKey] = { source: row.source, sourceType: row.source_type, ...emptyTotals() };
    addEvent(bySource[sourceKey], row.event, count);
  }
  totals.ctrPct = totals.impressions ? Number(((totals.clicks / totals.impressions) * 100).toFixed(2)) : 0;
  const daily = Array.from(dailyMap.values()).map(d => {
    d.ctrPct = d.impressions ? Number(((d.clicks / d.impressions) * 100).toFixed(2)) : 0;
    return d;
  });
  return { totals, daily, byCompany, bySource };
}

async function handleFetch(request, env) {
  githubOwnerRepo(env);
  const url = new URL(request.url);
  const path = url.pathname.replace(/\/+$/, '') || '/';
  const cors = corsHeaders(request, env);

  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
  if (request.method === 'GET' && (path === '/' || path === '/health')) {
    return json({ ok: true, service: 'sounder-analytics', accountsBinding: !!env.ACCOUNTS }, 200, cors);
  }

  if (env.SOUNDER_DB) await ensureSchema(env.SOUNDER_DB);

  if (request.method === 'POST' && (path === '/batch' || path === '/hit')) {
    const rawText = await request.text();
    if (!rawText || rawText.length > MAX_BODY) return json({ error: 'Payload too large' }, 400, cors);
    let parsed;
    try { parsed = JSON.parse(rawText); } catch { return json({ error: 'Malformed payload' }, 400, cors); }
    const list = Array.isArray(parsed) ? parsed : (Array.isArray(parsed.events) ? parsed.events : [parsed]);
    if (!list.length) return json({ ok: true, accepted: 0, ignored: true }, 200, cors);
    const listingIndex = await loadConfirmedListings(env);
    const accepted = [];
    for (const item of list.slice(0, MAX_BATCH)) {
      const valid = confirmPaidEvent(validateEvent(item), listingIndex);
      if (valid) accepted.push(valid);
    }
    if (!accepted.length) return json({ ok: true, accepted: 0, ignored: true }, 200, cors);
    if (env.SOUNDER_DB) await recordEvents(env, accepted);
    return json({ ok: true, accepted: accepted.length }, 200, cors);
  }

  if (request.method === 'GET' && (path === '/stats' || path === '/stats.json')) {
    const user = await accountsMe(env, request);
    if (!user) return json({ error: 'Please sign in to view analytics.' }, 401, cors);
    if (!PAID_TIERS.has(user.tier) && !user.founder) {
      return json({ error: 'Banner activity is included with Dominant Hogs and Matriarchs.' }, 403, cors);
    }
    const owned = (user.companies || []).map(c => String(c.slug || '').toLowerCase()).filter(slugOk);
    if (!owned.length) return json({ totals: emptyTotals(), daily: [], byCompany: {}, bySource: {} }, 200, cors);

    const company = String(url.searchParams.get('company') || '').toLowerCase();
    const source = String(url.searchParams.get('source') || '').trim();
    const sourceType = String(url.searchParams.get('sourceType') || '').toLowerCase();
    const group = String(url.searchParams.get('sources') || '');
    const companies = company && owned.includes(company) ? [company] : owned;
    const sources = group ? group.split(',').map(s => s.trim()).filter(Boolean) : [];
    const stats = env.SOUNDER_DB
      ? await queryStats(env, { companies, source: source || '', sourceType, sources })
      : { totals: emptyTotals(), daily: [], byCompany: {}, bySource: {} };
    return json({ ok: true, generatedAt: new Date().toISOString(), ...stats }, 200, cors);
  }

  return json({ error: 'Not found' }, 404, cors);
}

export default {
  fetch: handleFetch,
  scheduled: async () => ({ ok: true })
};

export { validateEvent, handleFetch };
