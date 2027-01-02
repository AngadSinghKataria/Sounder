/**
 * Sounder PayPal Worker (self-contained; paste this whole file into the Cloudflare dashboard).
 * Starts PayPal subscriptions, verifies webhooks, and reconciles tiers.
 * Secrets are read only from Cloudflare bindings.
 */

const DEFAULT_ORIGIN = 'https://frolicking-piggy.github.io';
const DEFAULT_SITE = 'https://frolicking-piggy.github.io/Sounder/';
const PLAN_DOMINANT = 'P-93U55999T55554645NM3WMQQ';
const PLAN_MATRIARCH = 'P-3HT93280YR9552538NM3WRDA';
const WEBHOOK_ID_DEFAULT = '8F0379735M305664V';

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
  return extra[0] || DEFAULT_ORIGIN;
}

function corsHeaders(request, env) {
  return {
    'Access-Control-Allow-Origin': allowedOrigin(request, env),
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization',
    'Access-Control-Max-Age': '86400',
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

function paypalBase(env) {
  return String(env.PAYPAL_API_BASE || 'https://api-m.sandbox.paypal.com').replace(/\/+$/, '');
}

function planForTier(env, tier) {
  if (tier === 'matriarch') return String(env.PAYPAL_PLAN_MATRIARCH || PLAN_MATRIARCH);
  if (tier === 'dominant_hog') return String(env.PAYPAL_PLAN_DOMINANT || PLAN_DOMINANT);
  return '';
}

function tierForPlan(env, planId) {
  if (planId && planId === String(env.PAYPAL_PLAN_MATRIARCH || PLAN_MATRIARCH)) return 'matriarch';
  if (planId && planId === String(env.PAYPAL_PLAN_DOMINANT || PLAN_DOMINANT)) return 'dominant_hog';
  return '';
}

async function paypalToken(env) {
  const id = String(env.PAYPAL_CLIENT_ID || '');
  const secret = String(env.PAYPAL_CLIENT_SECRET || '');
  const res = await fetch(paypalBase(env) + '/v1/oauth2/token', {
    method: 'POST',
    headers: {
      Authorization: 'Basic ' + btoa(id + ':' + secret),
      'Content-Type': 'application/x-www-form-urlencoded'
    },
    body: 'grant_type=client_credentials'
  });
  const data = await res.json();
  if (!data.access_token) throw new Error('PayPal token failed');
  return data.access_token;
}

async function paypalApi(env, path, method, body) {
  const token = await paypalToken(env);
  const res = await fetch(paypalBase(env) + path, {
    method: method || 'GET',
    headers: {
      Authorization: 'Bearer ' + token,
      'Content-Type': 'application/json'
    },
    body: body ? JSON.stringify(body) : undefined
  });
  const text = await res.text();
  let data = {};
  try { data = text ? JSON.parse(text) : {}; } catch { data = { raw: text }; }
  return { ok: res.ok, status: res.status, data };
}

function accountsFetch(env, path, init) {
  const route = path.startsWith('/') ? path : '/' + path;
  if (env.ACCOUNTS && typeof env.ACCOUNTS.fetch === 'function') {
    return env.ACCOUNTS.fetch(new Request('https://sounder-accounts.internal' + route, init));
  }
  const base = String(env.ACCOUNTS_WORKER_URL || 'https://sounder-accounts.frolickingpiggy.workers.dev').replace(/\/+$/, '');
  return fetch(base + route, init);
}

async function accountsCall(env, path, method, body) {
  const res = await accountsFetch(env, path, {
    method: method || 'GET',
    headers: {
      'Content-Type': 'application/json',
      'X-Sounder-Internal': String(env.INTERNAL_SECRET || '')
    },
    body: body ? JSON.stringify(body) : undefined
  });
  const data = await res.json().catch(() => ({}));
  return { ok: res.ok, status: res.status, data };
}

async function rememberEvent(env, eventId) {
  if (!env.SOUNDER_KV || !eventId) return false;
  const key = 'paypal:event:' + eventId;
  const existing = await env.SOUNDER_KV.get(key);
  if (existing) return true;
  await env.SOUNDER_KV.put(key, '1', { expirationTtl: 60 * 60 * 24 * 30 });
  return false;
}

async function savePending(env, username, payload) {
  if (!env.SOUNDER_KV) return;
  await env.SOUNDER_KV.put('paypal:pending:' + username.toLowerCase(), JSON.stringify(payload));
}

async function clearPending(env, username) {
  if (!env.SOUNDER_KV) return;
  await env.SOUNDER_KV.delete('paypal:pending:' + username.toLowerCase());
}

async function applyTier(env, payload) {
  await savePending(env, payload.username, payload);
  const result = await accountsCall(env, '/internal/set-tier', 'POST', payload);
  if (result.ok) await clearPending(env, payload.username);
  return result;
}

async function verifyWebhook(env, request, rawBody) {
  const transmissionId = request.headers.get('paypal-transmission-id') || '';
  const timestamp = request.headers.get('paypal-transmission-time') || '';
  const certUrl = request.headers.get('paypal-cert-url') || '';
  const authAlgo = request.headers.get('paypal-auth-algo') || '';
  const transmissionSig = request.headers.get('paypal-transmission-sig') || '';
  const webhookId = String(env.PAYPAL_WEBHOOK_ID || WEBHOOK_ID_DEFAULT);
  const verify = await paypalApi(env, '/v1/notifications/verify-webhook-signature', 'POST', {
    transmission_id: transmissionId,
    transmission_time: timestamp,
    cert_url: certUrl,
    auth_algo: authAlgo,
    transmission_sig: transmissionSig,
    webhook_id: webhookId,
    webhook_event: JSON.parse(rawBody)
  });
  return verify.data && verify.data.verification_status === 'SUCCESS';
}

function usernameFromResource(resource) {
  return String(
    resource?.custom_id ||
    resource?.subscriber?.custom_id ||
    resource?.custom ||
    ''
  ).trim();
}

async function handleWebhook(request, env, rawBody) {
  const ok = await verifyWebhook(env, request, rawBody);
  if (!ok) return json({ error: 'Invalid PayPal webhook signature' }, 401);

  const event = JSON.parse(rawBody);
  const eventId = String(event.id || '');
  if (await rememberEvent(env, eventId)) return json({ ok: true, duplicate: true });

  const type = String(event.event_type || '');
  const resource = event.resource || {};
  const username = usernameFromResource(resource);
  const planId = String(resource.plan_id || resource.plan?.id || '');
  const subId = String(resource.id || '');
  const status = String(resource.status || '').toUpperCase();

  const relevant = new Set([
    'BILLING.SUBSCRIPTION.ACTIVATED',
    'BILLING.SUBSCRIPTION.CANCELLED',
    'BILLING.SUBSCRIPTION.EXPIRED',
    'BILLING.SUBSCRIPTION.SUSPENDED',
    'BILLING.SUBSCRIPTION.UPDATED',
    'BILLING.SUBSCRIPTION.RE-ACTIVATED'
  ]);
  if (!relevant.has(type)) return json({ ok: true, ignored: true, type });
  if (!username) return json({ ok: true, ignored: true, reason: 'missing username' });

  let tier = 'subordinate_hog';
  let confirmed = false;
  let payStatus = status.toLowerCase() || 'unknown';
  if (type === 'BILLING.SUBSCRIPTION.ACTIVATED' || type === 'BILLING.SUBSCRIPTION.RE-ACTIVATED' || status === 'ACTIVE') {
    tier = tierForPlan(env, planId) || 'dominant_hog';
    confirmed = true;
    payStatus = 'active';
  }
  if (type === 'BILLING.SUBSCRIPTION.UPDATED' && status === 'ACTIVE') {
    tier = tierForPlan(env, planId) || 'dominant_hog';
    confirmed = true;
    payStatus = 'active';
  }
  if (['BILLING.SUBSCRIPTION.CANCELLED', 'BILLING.SUBSCRIPTION.EXPIRED', 'BILLING.SUBSCRIPTION.SUSPENDED'].includes(type)) {
    const live = subId ? await paypalApi(env, '/v1/billing/subscriptions/' + subId) : { data: {} };
    const liveStatus = String(live.data?.status || status).toUpperCase();
    if (liveStatus === 'ACTIVE') {
      tier = tierForPlan(env, live.data?.plan_id || planId) || 'dominant_hog';
      confirmed = true;
      payStatus = 'active';
    } else {
      tier = 'subordinate_hog';
      confirmed = false;
      payStatus = liveStatus.toLowerCase();
    }
  }

  const applied = await applyTier(env, {
    username,
    tier,
    confirmed: tier !== 'subordinate_hog' ? confirmed : false,
    provider: 'paypal',
    subscriptionId: subId,
    status: payStatus
  });
  if (!applied.ok) return json({ error: 'Tier update pending reconciliation', detail: applied.data }, 500);
  return json({ ok: true, type, username, tier });
}

async function signedInUser(request, env) {
  const auth = request.headers.get('Authorization') || '';
  if (!auth) return null;
  const res = await accountsFetch(env, '/me', { headers: { Authorization: auth } });
  if (!res.ok) return null;
  const data = await res.json();
  return data.user || null;
}

async function startCheckout(request, env) {
  const signedIn = await signedInUser(request, env);
  if (!signedIn) return json({ error: 'Please sign in before changing membership.' }, 401, corsHeaders(request, env));
  const body = await request.json();
  const username = String(signedIn.username || '').trim();
  const tier = String(body.tier || '');
  const action = String(body.action || 'subscribe');
  if (!username) return json({ error: 'Username is required for payment.' }, 400, corsHeaders(request, env));

  const userRes = await accountsCall(env, '/internal/user?username=' + encodeURIComponent(username));
  if (!userRes.ok) return json({ error: 'Please sign in before changing membership.' }, 401, corsHeaders(request, env));

  if (action === 'cancel' || tier === 'subordinate_hog') {
    const subId = userRes.data?.payment?.subscriptionId;
    if (subId) {
      await paypalApi(env, '/v1/billing/subscriptions/' + subId + '/cancel', 'POST', { reason: 'Sounder downgrade' });
    }
    const live = subId ? await paypalApi(env, '/v1/billing/subscriptions/' + subId) : { data: { status: 'CANCELLED' } };
    const liveStatus = String(live.data?.status || 'CANCELLED').toUpperCase();
    if (liveStatus === 'ACTIVE') {
      return json({ error: 'PayPal still shows this subscription as active. Membership stays paid until PayPal confirms cancellation.' }, 409, corsHeaders(request, env));
    }
    await applyTier(env, {
      username,
      tier: 'subordinate_hog',
      confirmed: false,
      provider: 'paypal',
      subscriptionId: subId || '',
      status: 'canceled'
    });
    return json({ ok: true, downgraded: true }, 200, corsHeaders(request, env));
  }

  const planId = planForTier(env, tier);
  if (!planId) return json({ error: 'Unknown paid tier.' }, 400, corsHeaders(request, env));

  const existingId = userRes.data?.payment?.subscriptionId;
  if (existingId && userRes.data?.payment?.provider === 'paypal') {
    const revised = await paypalApi(env, '/v1/billing/subscriptions/' + existingId + '/revise', 'POST', { plan_id: planId });
    const approve = (revised.data?.links || []).find(l => l.rel === 'approve');
    if (revised.ok && approve) {
      return json({ ok: true, checkoutUrl: approve.href, subscriptionId: existingId }, 200, corsHeaders(request, env));
    }
  }

  const site = String(env.PUBLIC_SITE_URL || DEFAULT_SITE);
  const created = await paypalApi(env, '/v1/billing/subscriptions', 'POST', {
    plan_id: planId,
    custom_id: username,
    application_context: {
      brand_name: 'Sounder',
      user_action: 'SUBSCRIBE_NOW',
      return_url: site + 'dashboard.html?paid=paypal',
      cancel_url: site + 'dashboard.html?tab=billing'
    }
  });
  const approve = (created.data?.links || []).find(l => l.rel === 'approve');
  if (!created.ok || !approve) {
    return json({ error: 'PayPal could not start checkout.', detail: created.data }, 502, corsHeaders(request, env));
  }
  await savePending(env, username, {
    username,
    tier,
    confirmed: false,
    provider: 'paypal',
    subscriptionId: created.data.id,
    status: 'approval_pending'
  });
  return json({ ok: true, checkoutUrl: approve.href, subscriptionId: created.data.id }, 200, corsHeaders(request, env));
}

async function reconcile(env) {
  if (!env.SOUNDER_KV) return;
  const list = await env.SOUNDER_KV.list({ prefix: 'paypal:pending:' });
  for (const key of list.keys || []) {
    const raw = await env.SOUNDER_KV.get(key.name);
    if (!raw) continue;
    const pending = JSON.parse(raw);
    const subId = pending.subscriptionId;
    if (!subId) continue;
    const live = await paypalApi(env, '/v1/billing/subscriptions/' + subId);
    const status = String(live.data?.status || '').toUpperCase();
    if (status === 'ACTIVE') {
      await applyTier(env, {
        username: pending.username,
        tier: tierForPlan(env, live.data.plan_id) || pending.tier,
        confirmed: true,
        provider: 'paypal',
        subscriptionId: subId,
        status: 'active'
      });
    } else if (['CANCELLED', 'EXPIRED', 'SUSPENDED'].includes(status)) {
      await applyTier(env, {
        username: pending.username,
        tier: 'subordinate_hog',
        confirmed: false,
        provider: 'paypal',
        subscriptionId: subId,
        status: status.toLowerCase()
      });
    }
  }
}

async function handleFetch(request, env) {
  githubOwnerRepo(env);
  const url = new URL(request.url);
  const path = url.pathname.replace(/\/+$/, '') || '/';
  const cors = corsHeaders(request, env);

  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
  if (request.method === 'GET' && (path === '/' || path === '/health')) {
    return json({ ok: true, service: 'sounder-paypal', accountsBinding: !!env.ACCOUNTS }, 200, cors);
  }
  if (request.method === 'POST' && (path === '/checkout' || path === '/subscribe')) {
    const res = await startCheckout(request, env);
    const headers = new Headers(res.headers);
    Object.entries(cors).forEach(([k, v]) => headers.set(k, v));
    return new Response(res.body, { status: res.status, headers });
  }
  if (request.method === 'POST' && (path === '/' || path === '/webhook' || path === '/webhooks/paypal')) {
    const rawBody = await request.text();
    try {
      const res = await handleWebhook(request, env, rawBody);
      return res;
    } catch (err) {
      return json({ error: 'Webhook handling failed; PayPal will retry.' }, 500);
    }
  }
  return json({ error: 'Not found' }, 404, cors);
}

export default {
  fetch: handleFetch,
  scheduled: async (event, env) => reconcile(env)
};
