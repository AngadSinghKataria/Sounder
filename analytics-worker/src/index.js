/**
 * Sounder Free Cloudflare Worker + D1 Analytics Collector & Daily GitHub File Publisher
 * Zero runtime dependencies · Zero raw IP storage · Zero PII.
 *
 * Endpoints:
 *   POST /hit        — Accepts secret-free sendBeacon/fetch events, validates strictly,
 *                      applies non-PII daily-salted hash rate limiting, atomically upserts D1.
 *   GET  /stats.json — Public CORS-enabled aggregated stats per business & network totals.
 *   GET  /stats.csv  — Public CORS-enabled CSV export matching dashboard columns.
 *   scheduled()      — Daily cron building data/stats/summary.json & data/stats/summary.csv
 *                      and optionally committing them to GitHub via Contents API (GITHUB_TOKEN secret).
 */

const VALID_EVENTS = new Set([
  'impression',
  'click',
  'drawer_open',
  'offering_click',
  'sponsor_click'
]);

const VALID_TIERS = new Set([
  'subordinate_hog',
  'dominant_hog',
  'matriarch'
]);

const EVENT_COLUMN = {
  impression: 'impressions',
  click: 'clicks',
  drawer_open: 'drawer_opens',
  offering_click: 'offering_clicks',
  sponsor_click: 'sponsor_clicks'
};

const SLUG_RE = /^[a-z0-9][a-z0-9-]{0,63}$/i;
const MAX_BODY_BYTES = 1024;

function corsHeaders(env, extra = {}) {
  return {
    'Access-Control-Allow-Origin': (env && env.ALLOWED_ORIGINS) || '*',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
    ...extra
  };
}

export function normalizeHost(request, bodyHost) {
  const headerRef = request.headers.get('Origin') || request.headers.get('Referer') || '';
  if (headerRef) {
    try {
      return new URL(headerRef).hostname.toLowerCase().slice(0, 80);
    } catch {}
  }
  return String(bodyHost || 'unknown')
    .toLowerCase()
    .replace(/[^a-z0-9.-]/g, '')
    .slice(0, 80) || 'unknown';
}

export async function computeActorHash(request, dayKey, env) {
  const ip = request.headers.get('CF-Connecting-IP') || request.headers.get('X-Forwarded-For') || 'local';
  const ua = (request.headers.get('User-Agent') || '').slice(0, 120);
  const salt = (env && env.HASH_SALT) || 'sounder-daily-salt';
  const data = new TextEncoder().encode(`${dayKey}|${salt}|${ip}|${ua}`);
  const digest = await crypto.subtle.digest('SHA-256', data);
  return Array.from(new Uint8Array(digest))
    .map(b => b.toString(16).padStart(2, '0'))
    .join('');
}

export function validateHitPayload(rawText) {
  if (typeof rawText !== 'string' || rawText.length === 0 || rawText.length > MAX_BODY_BYTES) {
    return { ok: false, error: 'Payload empty or exceeds 1024 bytes' };
  }
  let parsed;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    return { ok: false, error: 'Malformed payload' };
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { ok: false, error: 'Payload must be an object' };
  }

  const event = String(parsed.event || '').trim();
  const company = String(parsed.company || '').trim().toLowerCase();
  const tier = String(parsed.tier || '').trim();

  if (!VALID_EVENTS.has(event)) {
    return { ok: false, error: `Invalid event: ${event}` };
  }
  if (!SLUG_RE.test(company)) {
    return { ok: false, error: `Invalid company slug: ${company}` };
  }
  if (!VALID_TIERS.has(tier)) {
    return { ok: false, error: `Invalid tier: ${tier}` };
  }

  return {
    ok: true,
    data: {
      event,
      company,
      tier,
      host: String(parsed.host || '').trim().slice(0, 80)
    }
  };
}

export async function buildAggregatedStats(db) {
  const { results } = await db
    .prepare(
      `SELECT company_slug,
              MAX(tier) AS tier,
              SUM(impressions) AS impressions,
              SUM(clicks) AS clicks,
              SUM(drawer_opens) AS drawer_opens,
              SUM(offering_clicks) AS offering_clicks,
              SUM(sponsor_clicks) AS sponsor_clicks
         FROM daily_stats
        GROUP BY company_slug
        ORDER BY impressions DESC, company_slug ASC`
    )
    .all();

  const dailyQuery = await db
    .prepare(
      `SELECT day,
              company_slug,
              SUM(impressions) AS impressions,
              SUM(clicks) AS clicks,
              SUM(drawer_opens) AS drawer_opens,
              SUM(offering_clicks) AS offering_clicks,
              SUM(sponsor_clicks) AS sponsor_clicks
         FROM daily_stats
        GROUP BY day, company_slug
        ORDER BY day ASC, company_slug ASC`
    )
    .all();

  const totals = {
    impressions: 0,
    clicks: 0,
    drawerOpens: 0,
    offeringClicks: 0,
    sponsorClicks: 0,
    ctrPct: 0
  };

  const byCompany = {};
  for (const row of results || []) {
    const impressions = Number(row.impressions) || 0;
    const clicks = Number(row.clicks) || 0;
    const drawerOpens = Number(row.drawer_opens) || 0;
    const offeringClicks = Number(row.offering_clicks) || 0;
    const sponsorClicks = Number(row.sponsor_clicks) || 0;
    const ctrPct = impressions > 0 ? Number(((clicks / impressions) * 100).toFixed(2)) : 0;

    totals.impressions += impressions;
    totals.clicks += clicks;
    totals.drawerOpens += drawerOpens;
    totals.offeringClicks += offeringClicks;
    totals.sponsorClicks += sponsorClicks;

    byCompany[row.company_slug] = {
      tier: row.tier || 'subordinate_hog',
      impressions,
      clicks,
      drawerOpens,
      offeringClicks,
      sponsorClicks,
      ctrPct
    };
  }

  totals.ctrPct = totals.impressions > 0
    ? Number(((totals.clicks / totals.impressions) * 100).toFixed(2))
    : 0;

  // Build 14-day daily time-series (overall and per-company)
  const dailyTotalsMap = new Map();
  const dailyByCompany = {};
  for (const row of dailyQuery?.results || []) {
    const day = String(row.day || '');
    if (!day) continue;
    const entry = {
      day,
      impressions: Number(row.impressions) || 0,
      clicks: Number(row.clicks) || 0,
      drawerOpens: Number(row.drawer_opens) || 0,
      offeringClicks: Number(row.offering_clicks) || 0,
      sponsorClicks: Number(row.sponsor_clicks) || 0
    };
    if (!dailyByCompany[row.company_slug]) dailyByCompany[row.company_slug] = [];
    dailyByCompany[row.company_slug].push(entry);

    const agg = dailyTotalsMap.get(day) || { day, impressions: 0, clicks: 0, drawerOpens: 0, offeringClicks: 0, sponsorClicks: 0 };
    agg.impressions += entry.impressions;
    agg.clicks += entry.clicks;
    agg.drawerOpens += entry.drawerOpens;
    agg.offeringClicks += entry.offeringClicks;
    agg.sponsorClicks += entry.sponsorClicks;
    dailyTotalsMap.set(day, agg);
  }

  const daily = Array.from(dailyTotalsMap.values())
    .sort((a, b) => a.day.localeCompare(b.day))
    .slice(-14);

  for (const slug of Object.keys(dailyByCompany)) {
    dailyByCompany[slug] = dailyByCompany[slug]
      .sort((a, b) => a.day.localeCompare(b.day))
      .slice(-14);
  }

  return {
    schemaVersion: 1,
    generatedAt: new Date().toISOString(),
    totals,
    byCompany,
    daily,
    dailyByCompany
  };
}

export function buildStatsCsv(summary) {
  const header = ['company_slug', 'tier', 'impressions', 'clicks', 'ctr_pct', 'drawer_opens', 'offering_clicks', 'sponsor_clicks'];
  const rows = [header.join(',')];
  for (const [slug, r] of Object.entries(summary.byCompany || {})) {
    rows.push([
      slug,
      r.tier,
      r.impressions,
      r.clicks,
      r.ctrPct.toFixed(2),
      r.drawerOpens,
      r.offeringClicks,
      r.sponsorClicks
    ].join(','));
  }
  return rows.join('\n') + '\n';
}

function toBase64Utf8(str) {
  const bytes = new TextEncoder().encode(str);
  let bin = '';
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin);
}

async function commitFileToGitHub(env, repoPath, content, message) {
  const repo = env.GITHUB_REPO;
  const branch = env.GITHUB_BRANCH || 'main';
  const token = env.GITHUB_TOKEN;
  if (!repo || !token) return { skipped: true };

  const apiBase = `https://api.github.com/repos/${repo}/contents/${repoPath}`;
  const headers = {
    Authorization: `Bearer ${token}`,
    Accept: 'application/vnd.github+json',
    'User-Agent': 'sounder-analytics-worker'
  };

  let existingSha = null;
  const getRes = await fetch(`${apiBase}?ref=${encodeURIComponent(branch)}`, { headers });
  if (getRes.ok) {
    const existing = await getRes.json();
    existingSha = existing.sha || null;
  }

  const putBody = {
    message,
    content: toBase64Utf8(content),
    branch,
    ...(existingSha ? { sha: existingSha } : {})
  };

  const putRes = await fetch(apiBase, {
    method: 'PUT',
    headers: { ...headers, 'Content-Type': 'application/json' },
    body: JSON.stringify(putBody)
  });

  if (!putRes.ok) {
    const errTxt = await putRes.text();
    throw new Error(`GitHub commit failed (${putRes.status}): ${errTxt.slice(0, 200)}`);
  }
  return { ok: true, path: repoPath };
}

export async function handleFetch(request, env) {
  const url = new URL(request.url);
  const pathname = url.pathname.replace(/\/+$/, '') || '/';

  if (request.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: corsHeaders(env) });
  }

  if (request.method === 'POST' && pathname === '/hit') {
    const rawText = await request.text();
    const check = validateHitPayload(rawText);
    if (!check.ok) {
      return new Response(JSON.stringify({ error: check.error }), {
        status: 400,
        headers: corsHeaders(env, { 'Content-Type': 'application/json' })
      });
    }

    const now = new Date();
    const dayKey = now.toISOString().slice(0, 10);
    const dayHourKey = now.toISOString().slice(0, 13);
    const limit = Math.max(1, Number(env.RATE_LIMIT_PER_HOUR) || 180);

    // Non-PII daily-salted hash rate limit
    const actorHash = await computeActorHash(request, dayKey, env);
    const rlRow = await env.SOUNDER_DB
      .prepare(
        `INSERT INTO rate_limits (day_hour, actor_hash, count)
         VALUES (?1, ?2, 1)
         ON CONFLICT(day_hour, actor_hash) DO UPDATE SET count = count + 1
         RETURNING count`
      )
      .bind(dayHourKey, actorHash)
      .first();

    if (rlRow && Number(rlRow.count) > limit) {
      return new Response(JSON.stringify({ error: 'Rate limit exceeded' }), {
        status: 429,
        headers: corsHeaders(env, { 'Content-Type': 'application/json' })
      });
    }

    // Normalize host (validated, not stored as PII)
    normalizeHost(request, check.data.host);

    const col = EVENT_COLUMN[check.data.event];
    await env.SOUNDER_DB
      .prepare(
        `INSERT INTO daily_stats (day, company_slug, tier, ${col})
         VALUES (?1, ?2, ?3, 1)
         ON CONFLICT(day, company_slug, tier) DO UPDATE SET
           ${col} = ${col} + 1,
           updated_at = datetime('now')`
      )
      .bind(dayKey, check.data.company, check.data.tier)
      .run();

    return new Response(null, { status: 204, headers: corsHeaders(env) });
  }

  if (request.method === 'GET' && pathname === '/stats.json') {
    const summary = await buildAggregatedStats(env.SOUNDER_DB);
    return new Response(JSON.stringify(summary, null, 2) + '\n', {
      status: 200,
      headers: corsHeaders(env, {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'public, max-age=60'
      })
    });
  }

  if (request.method === 'GET' && pathname === '/stats.csv') {
    const summary = await buildAggregatedStats(env.SOUNDER_DB);
    const csv = buildStatsCsv(summary);
    return new Response(csv, {
      status: 200,
      headers: corsHeaders(env, {
        'Content-Type': 'text/csv; charset=utf-8',
        'Cache-Control': 'public, max-age=60'
      })
    });
  }

  if (request.method === 'GET' && pathname === '/health') {
    return new Response(JSON.stringify({ ok: true }), {
      status: 200,
      headers: corsHeaders(env, { 'Content-Type': 'application/json' })
    });
  }

  return new Response('Not Found', { status: 404, headers: corsHeaders(env) });
}

export async function handleScheduled(event, env) {
  const todayPrefix = new Date().toISOString().slice(0, 10);
  // Prune expired rate-limit buckets from prior days
  await env.SOUNDER_DB
    .prepare(`DELETE FROM rate_limits WHERE day_hour < ?1`)
    .bind(`${todayPrefix}T00`)
    .run();

  const summary = await buildAggregatedStats(env.SOUNDER_DB);
  const summaryJson = JSON.stringify(summary, null, 2) + '\n';
  const summaryCsv = buildStatsCsv(summary);

  if (env.GITHUB_TOKEN && env.GITHUB_REPO) {
    await commitFileToGitHub(
      env,
      'data/stats/summary.json',
      summaryJson,
      `chore(stats): daily Sounder analytics rollup (${todayPrefix})`
    );
    await commitFileToGitHub(
      env,
      'data/stats/summary.csv',
      summaryCsv,
      `chore(stats): daily Sounder CSV rollup (${todayPrefix})`
    );
  }
  return { ok: true, generatedAt: summary.generatedAt, companies: Object.keys(summary.byCompany).length };
}

export default {
  fetch: handleFetch,
  scheduled: handleScheduled
};
