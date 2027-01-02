/**
 * Sounder Razorpay Worker (self-contained; paste this whole file into the Cloudflare dashboard).
 * Starts Razorpay subscriptions, verifies webhooks, and reconciles tiers.
 * Secrets are read only from Cloudflare bindings.
 */

const DEFAULT_ORIGIN = 'https://frolicking-piggy.github.io';
const DEFAULT_SITE = 'https://frolicking-piggy.github.io/Sounder/';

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

function planForTier(env, tier) {
  if (tier === 'matriarch') return String(env.MATRIARCH_PLAN || '');
  if (tier === 'dominant_hog') return String(env.DOMINANT_HOG_PLAN || '');
  return '';
}

function tierForPlan(env, planId) {
  if (planId && planId === String(env.MATRIARCH_PLAN || '')) return 'matriarch';
  if (planId && planId === String(env.DOMINANT_HOG_PLAN || '')) return 'dominant_hog';
  return '';
}

function razorAuth(env) {
  return 'Basic ' + btoa(String(env.RAZORPAY_KEY_ID || '') + ':' + String(env.RAZORPAY_KEY_SECRET || ''));
}

async function razorApi(env, path, method, body) {
  const res = await fetch('https://api.razorpay.com/v1' + path, {
    method: method || 'GET',
    headers: {
      Authorization: razorAuth(env),
      'Content-Type': 'application/json'
    },
    body: body ? JSON.stringify(body) : undefined
  });
  const data = await res.json().catch(() => ({}));
  return { ok: res.ok, status: res.status, data };
}

async function hmacHex(secret, text) {
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const sig = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(text));
  return Array.from(new Uint8Array(sig)).map(b => b.toString(16).padStart(2, '0')).join('');
}

function timingSafeEqual(a, b) {
  const aa = String(a || '');
  const bb = String(b || '');
  if (aa.length !== bb.length) return false;
  let diff = 0;
  for (let i = 0; i < aa.length; i++) diff |= aa.charCodeAt(i) ^ bb.charCodeAt(i);
  return diff === 0;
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
  const key = 'razorpay:event:' + eventId;
  if (await env.SOUNDER_KV.get(key)) return true;
  await env.SOUNDER_KV.put(key, '1', { expirationTtl: 60 * 60 * 24 * 30 });
  return false;
}

async function applyTier(env, payload) {
  if (env.SOUNDER_KV) {
    await env.SOUNDER_KV.put('razorpay:pending:' + payload.username.toLowerCase(), JSON.stringify(payload));
  }
  const result = await accountsCall(env, '/internal/set-tier', 'POST', payload);
  if (result.ok && env.SOUNDER_KV) await env.SOUNDER_KV.delete('razorpay:pending:' + payload.username.toLowerCase());
  return result;
}

async function razorpayEventId(request, rawBody, event) {
  const headerId = String(request.headers.get('x-razorpay-event-id') || '').trim();
  if (headerId) return headerId;
  const bodyId = String(event?.id || event?.event_id || '').trim();
  if (bodyId) return bodyId;
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(rawBody));
  return Array.from(new Uint8Array(digest)).map(b => b.toString(16).padStart(2, '0')).join('');
}

async function handleWebhook(env, request, rawBody) {
  const signature = request.headers.get('x-razorpay-signature') || '';
  const expected = await hmacHex(String(env.RAZORPAY_WEBHOOK_SECRET || ''), rawBody);
  if (!timingSafeEqual(expected, signature)) return json({ error: 'Invalid Razorpay signature' }, 401);

  const event = JSON.parse(rawBody);
  const eventId = await razorpayEventId(request, rawBody, event);
  if (await rememberEvent(env, eventId)) return json({ ok: true, duplicate: true });

  const type = String(event.event || '');
  const relevant = new Set([
    'subscription.activated',
    'subscription.halted',
    'subscription.cancelled',
    'subscription.completed',
    'subscription.updated',
    'subscription.charged'
  ]);
  if (!relevant.has(type)) return json({ ok: true, ignored: true, type });

  const entity = event.payload?.subscription?.entity || {};
  const username = String(entity.notes?.username || entity.notes?.sounder_username || '').trim();
  const subId = String(entity.id || '');
  if (!username) return json({ ok: true, ignored: true, reason: 'missing username' });

  let live = entity;
  if (subId) {
    const fetched = await razorApi(env, '/subscriptions/' + subId);
    if (fetched.ok) live = fetched.data;
  }
  const status = String(live.status || entity.status || '');
  const planId = String(live.plan_id || entity.plan_id || '');

  let tier = 'subordinate_hog';
  let confirmed = false;
  if (['active', 'authenticated'].includes(status) && ['subscription.activated', 'subscription.updated', 'subscription.charged'].includes(type)) {
    tier = tierForPlan(env, planId) || 'dominant_hog';
    confirmed = true;
  } else if (['cancelled', 'completed', 'expired', 'halted'].includes(status) || ['subscription.cancelled', 'subscription.completed', 'subscription.halted'].includes(type)) {
    if (status === 'active') {
      tier = tierForPlan(env, planId) || 'dominant_hog';
      confirmed = true;
    } else {
      tier = 'subordinate_hog';
      confirmed = false;
    }
  }

  const applied = await applyTier(env, {
    username,
    tier,
    confirmed: tier !== 'subordinate_hog' ? confirmed : false,
    provider: 'razorpay',
    subscriptionId: subId,
    status
  });
  if (!applied.ok) return json({ error: 'Tier update pending reconciliation' }, 500);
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
    if (subId) await razorApi(env, '/subscriptions/' + subId + '/cancel', 'POST', { cancel_at_cycle_end: 0 });
    const live = subId ? await razorApi(env, '/subscriptions/' + subId) : { data: { status: 'cancelled' } };
    if (String(live.data?.status || '') === 'active') {
      return json({ error: 'Razorpay still shows this subscription as active. Membership stays paid until cancellation is confirmed.' }, 409, corsHeaders(request, env));
    }
    await applyTier(env, {
      username,
      tier: 'subordinate_hog',
      confirmed: false,
      provider: 'razorpay',
      subscriptionId: subId || '',
      status: 'cancelled'
    });
    return json({ ok: true, downgraded: true }, 200, corsHeaders(request, env));
  }

  const planId = planForTier(env, tier);
  if (!planId) return json({ error: 'Razorpay plan IDs are not configured on this Worker.' }, 503, corsHeaders(request, env));

  const existingId = userRes.data?.payment?.subscriptionId;
  if (existingId && userRes.data?.payment?.provider === 'razorpay') {
    const updated = await razorApi(env, '/subscriptions/' + existingId, 'PATCH', { plan_id: planId });
    if (updated.ok) {
      const live = await razorApi(env, '/subscriptions/' + existingId);
      if (String(live.data?.status) === 'active') {
        await applyTier(env, {
          username,
          tier,
          confirmed: true,
          provider: 'razorpay',
          subscriptionId: existingId,
          status: 'active'
        });
        return json({ ok: true, updated: true }, 200, corsHeaders(request, env));
      }
    }
  }

  const created = await razorApi(env, '/subscriptions', 'POST', {
    plan_id: planId,
    total_count: 120,
    customer_notify: 1,
    notes: { username, sounder_username: username }
  });
  if (!created.ok || !created.data?.id) {
    return json({ error: 'Razorpay could not start checkout.', detail: created.data }, 502, corsHeaders(request, env));
  }
  if (env.SOUNDER_KV) {
    await env.SOUNDER_KV.put('razorpay:pending:' + username.toLowerCase(), JSON.stringify({
      username, tier, confirmed: false, provider: 'razorpay', subscriptionId: created.data.id, status: 'created'
    }));
  }
  const checkoutUrl = created.data.short_url || (String(env.PUBLIC_SITE_URL || DEFAULT_SITE) + 'dashboard.html?razorpay=' + created.data.id);
  return json({
    ok: true,
    checkoutUrl,
    subscriptionId: created.data.id,
    keyId: String(env.RAZORPAY_KEY_ID || '')
  }, 200, corsHeaders(request, env));
}

async function reconcile(env) {
  if (!env.SOUNDER_KV) return;
  const list = await env.SOUNDER_KV.list({ prefix: 'razorpay:pending:' });
  for (const key of list.keys || []) {
    const raw = await env.SOUNDER_KV.get(key.name);
    if (!raw) continue;
    const pending = JSON.parse(raw);
    if (!pending.subscriptionId) continue;
    const live = await razorApi(env, '/subscriptions/' + pending.subscriptionId);
    const status = String(live.data?.status || '');
    if (status === 'active') {
      await applyTier(env, {
        username: pending.username,
        tier: tierForPlan(env, live.data.plan_id) || pending.tier,
        confirmed: true,
        provider: 'razorpay',
        subscriptionId: pending.subscriptionId,
        status
      });
    } else if (['cancelled', 'completed', 'expired', 'halted'].includes(status)) {
      await applyTier(env, {
        username: pending.username,
        tier: 'subordinate_hog',
        confirmed: false,
        provider: 'razorpay',
        subscriptionId: pending.subscriptionId,
        status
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
    return json({ ok: true, service: 'sounder-razorpay', accountsBinding: !!env.ACCOUNTS }, 200, cors);
  }
  if (request.method === 'POST' && (path === '/checkout' || path === '/subscribe')) {
    const res = await startCheckout(request, env);
    const headers = new Headers(res.headers);
    Object.entries(cors).forEach(([k, v]) => headers.set(k, v));
    return new Response(res.body, { status: res.status, headers });
  }
  if (request.method === 'POST' && (path === '/' || path === '/webhook' || path === '/webhooks/razorpay')) {
    const rawBody = await request.text();
    try {
      return await handleWebhook(env, request, rawBody);
    } catch {
      return json({ error: 'Webhook handling failed; Razorpay will retry.' }, 500);
    }
  }
  return json({ error: 'Not found' }, 404, cors);
}

export default {
  fetch: handleFetch,
  scheduled: async (event, env) => reconcile(env)
};
