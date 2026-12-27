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
const MAX_WEBHOOK_SKEW_SEC = 300;
const RELEVANT_BILLING_EVENTS = new Set([
  'subscription.created',
  'subscription.updated',
  'subscription.active',
  'subscription.canceled',
  'subscription.revoked',
  'order.paid'
]);

function base64ToBytes(b64) {
  const bin = atob(String(b64 || '').trim());
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function timingSafeEqualBytes(a, b) {
  if (!(a instanceof Uint8Array) || !(b instanceof Uint8Array) || a.length !== b.length) {
    return false;
  }
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a[i] ^ b[i];
  }
  return diff === 0;
}

export function decodeWebhookSecret(secret) {
  const raw = String(secret || '').trim();
  if (!raw) return null;
  if (raw.startsWith('whsec_')) {
    try {
      return base64ToBytes(raw.slice('whsec_'.length));
    } catch {
      return null;
    }
  }
  try {
    return base64ToBytes(raw);
  } catch {
    return new TextEncoder().encode(raw);
  }
}

export async function verifyStandardWebhook({
  webhookId,
  webhookTimestamp,
  webhookSignature,
  rawBody,
  secret,
  nowMs = Date.now(),
  maxSkewSec = MAX_WEBHOOK_SKEW_SEC
}) {
  if (!webhookId || !webhookTimestamp || !webhookSignature || !secret) {
    return { ok: false, reason: 'Missing required Standard Webhooks headers or secret' };
  }

  const tsSec = Number(webhookTimestamp);
  if (!Number.isFinite(tsSec) || !Number.isInteger(tsSec)) {
    return { ok: false, reason: 'Invalid webhook-timestamp' };
  }

  const nowSec = Math.floor(nowMs / 1000);
  if (Math.abs(nowSec - tsSec) > maxSkewSec) {
    return { ok: false, reason: 'Stale webhook-timestamp outside 5-minute replay window' };
  }

  const keyBytes = decodeWebhookSecret(secret);
  if (!keyBytes || keyBytes.length === 0) {
    return { ok: false, reason: 'Invalid webhook signing secret' };
  }

  const key = await crypto.subtle.importKey(
    'raw',
    keyBytes,
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );

  const signedPayload = new TextEncoder().encode(`${webhookId}.${webhookTimestamp}.${rawBody}`);
  const expectedBuf = await crypto.subtle.sign('HMAC', key, signedPayload);
  const expectedBytes = new Uint8Array(expectedBuf);

  const parts = String(webhookSignature).trim().split(/\s+/).filter(Boolean);
  for (const part of parts) {
    const commaIdx = part.indexOf(',');
    if (commaIdx <= 0) continue;
    const version = part.slice(0, commaIdx);
    const sigB64 = part.slice(commaIdx + 1);
    if (version !== 'v1' || !sigB64) continue;
    try {
      const providedBytes = base64ToBytes(sigB64);
      if (timingSafeEqualBytes(expectedBytes, providedBytes)) {
        return { ok: true };
      }
    } catch {}
  }

  return { ok: false, reason: 'Signature mismatch' };
}

async function dispatchBillingSyncWorkflow(env, eventType) {
  const repo = env.GITHUB_REPO;
  const branch = env.GITHUB_BRANCH || 'main';
  const workflowFile = env.BILLING_WORKFLOW_FILE || 'sync-billing.yml';
  const token = env.GITHUB_ACTIONS_TOKEN;
  const fetchFn = env.__fetch || fetch;

  if (!repo || !token) {
    return { skipped: true };
  }

  const url = `https://api.github.com/repos/${repo}/actions/workflows/${encodeURIComponent(workflowFile)}/dispatches`;
  const res = await fetchFn(url, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: 'application/vnd.github+json',
      'Content-Type': 'application/json',
      'User-Agent': 'sounder-billing-webhook/1.0'
    },
    body: JSON.stringify({
      ref: branch,
      inputs: {
        reason: `webhook:${eventType}`
      }
    })
  });

  if (!res.ok) {
    const errTxt = await res.text();
    throw new Error(`GitHub workflow_dispatch failed (${res.status}): ${errTxt.slice(0, 200)}`);
  }
  return { dispatched: true, workflowFile };
}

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

  if (request.method === 'POST' && pathname === '/webhooks/billing') {
    const rawBody = await request.text();
    const webhookId = request.headers.get('webhook-id') || '';
    const webhookTimestamp = request.headers.get('webhook-timestamp') || '';
    const webhookSignature = request.headers.get('webhook-signature') || '';

    const verification = await verifyStandardWebhook({
      webhookId,
      webhookTimestamp,
      webhookSignature,
      rawBody,
      secret: env.POLAR_WEBHOOK_SECRET || '',
      nowMs: env.__nowMs || Date.now()
    });

    if (!verification.ok) {
      return new Response(JSON.stringify({ error: verification.reason }), {
        status: 401,
        headers: { 'Content-Type': 'application/json' }
      });
    }

    let payload;
    try {
      payload = JSON.parse(rawBody);
    } catch {
      return new Response(JSON.stringify({ error: 'Malformed webhook JSON' }), {
        status: 400,
        headers: { 'Content-Type': 'application/json' }
      });
    }

    const eventType = String(payload?.type || '').trim();

    // Deduplicate webhook-id in D1 so retries never double-dispatch
    if (env.SOUNDER_DB) {
      const existing = await env.SOUNDER_DB
        .prepare(`SELECT webhook_id FROM billing_webhook_events WHERE webhook_id = ?1`)
        .bind(webhookId)
        .first();
      if (existing) {
        return new Response(JSON.stringify({ ok: true, duplicate: true }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' }
        });
      }
      await env.SOUNDER_DB
        .prepare(`INSERT OR IGNORE INTO billing_webhook_events (webhook_id, event_type) VALUES (?1, ?2)`)
        .bind(webhookId, eventType || 'unknown')
        .run();
    }

    if (!RELEVANT_BILLING_EVENTS.has(eventType)) {
      return new Response(JSON.stringify({ ok: true, ignored: true, eventType }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' }
      });
    }

    const dispatchRes = await dispatchBillingSyncWorkflow(env, eventType);
    return new Response(JSON.stringify({ ok: true, eventType, ...dispatchRes }), {
      status: 202,
      headers: { 'Content-Type': 'application/json' }
    });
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
  // Prune expired rate-limit buckets from prior days and webhook dedupe rows older than 30 days
  await env.SOUNDER_DB
    .prepare(`DELETE FROM rate_limits WHERE day_hour < ?1`)
    .bind(`${todayPrefix}T00`)
    .run();
  await env.SOUNDER_DB
    .prepare(`DELETE FROM billing_webhook_events WHERE received_at < datetime('now', '-30 days')`)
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
