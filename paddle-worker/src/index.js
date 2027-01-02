/**
 * Sounder Paddle Worker (self-contained; paste this whole file into the Cloudflare dashboard).
 * Starts Paddle checkout, verifies webhooks, and reconciles tiers.
 * Secrets are read only from Cloudflare bindings.
 */

const DEFAULT_ORIGIN = 'https://frolicking-piggy.github.io';
const DEFAULT_SITE = 'https://frolicking-piggy.github.io/Sounder/';
const PRICE_DOMINANT_DEFAULT = 'pri_01mb8dzcbk4ag42088hxy7kxpa';
const PRICE_MATRIARCH_DEFAULT = 'pri_01mb8e938g7c1es2xc4t2nm68n';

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

function paddleBase(env) {
  return String(env.PADDLE_API_BASE || 'https://sandbox-api.paddle.com').replace(/\/+$/, '');
}

function priceForTier(env, tier) {
  if (tier === 'matriarch') return String(env.PRICE_MATRIARCH || PRICE_MATRIARCH_DEFAULT);
  if (tier === 'dominant_hog') return String(env.PRICE_DOMINANT_HOG || PRICE_DOMINANT_DEFAULT);
  return '';
}

function tierForPrice(env, priceId) {
  if (priceId && priceId === String(env.PRICE_MATRIARCH || PRICE_MATRIARCH_DEFAULT)) return 'matriarch';
  if (priceId && priceId === String(env.PRICE_DOMINANT_HOG || PRICE_DOMINANT_DEFAULT)) return 'dominant_hog';
  return '';
}

async function paddleApi(env, path, method, body) {
  const res = await fetch(paddleBase(env) + path, {
    method: method || 'GET',
    headers: {
      Authorization: 'Bearer ' + String(env.PADDLE_API_KEY || ''),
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

async function verifyPaddleSignature(env, header, rawBody) {
  const secret = String(env.PADDLE_WEBHOOK_SECRET || '');
  if (!secret || !header) return false;
  const parts = Object.fromEntries(
    String(header).split(';').map(p => {
      const i = p.indexOf('=');
      return i > 0 ? [p.slice(0, i).trim(), p.slice(i + 1).trim()] : [p, ''];
    })
  );
  const ts = parts.ts || '';
  const h1 = parts.h1 || '';
  if (!ts || !h1) return false;
  const age = Math.abs(Math.floor(Date.now() / 1000) - Number(ts));
  if (!Number.isFinite(age) || age > 300) return false;
  const expected = await hmacHex(secret, ts + ':' + rawBody);
  return timingSafeEqual(expected, h1);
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

async function eventAlreadyHandled(env, eventId) {
  if (!env.SOUNDER_KV || !eventId) return false;
  return !!(await env.SOUNDER_KV.get('paddle:event:' + eventId));
}

async function rememberEvent(env, eventId) {
  if (!env.SOUNDER_KV || !eventId) return;
  await env.SOUNDER_KV.put('paddle:event:' + eventId, '1', { expirationTtl: 60 * 60 * 24 * 30 });
}

async function applyTier(env, payload) {
  if (env.SOUNDER_KV) {
    await env.SOUNDER_KV.put('paddle:pending:' + payload.username.toLowerCase(), JSON.stringify(payload));
  }
  const result = await accountsCall(env, '/internal/set-tier', 'POST', payload);
  if (result.ok && env.SOUNDER_KV) await env.SOUNDER_KV.delete('paddle:pending:' + payload.username.toLowerCase());
  return result;
}

function usernameFrom(data) {
  const custom = data?.custom_data;
  const parsed = typeof custom === 'string' ? (() => { try { return JSON.parse(custom); } catch { return {}; } })() : (custom || {});
  return String(
    parsed.username ||
    parsed.sounder_username ||
    data?.customer?.custom_data?.username ||
    ''
  ).trim();
}

async function resolveUsername(env, data) {
  const direct = usernameFrom(data);
  if (direct) return direct;
  const subId = String(data?.subscription_id || (String(data?.id || '').startsWith('sub_') ? data.id : '') || '');
  if (subId) {
    const fetched = await paddleApi(env, '/subscriptions/' + subId);
    const fromSub = usernameFrom(fetched.data?.data || {});
    if (fromSub) return fromSub;
  }
  const txnId = String(data?.transaction_id || (String(data?.id || '').startsWith('txn_') ? data.id : '') || '');
  if (txnId) {
    const fetched = await paddleApi(env, '/transactions/' + txnId);
    const fromTxn = usernameFrom(fetched.data?.data || {});
    if (fromTxn) return fromTxn;
  }
  return '';
}

async function handleWebhook(env, request, rawBody) {
  const header = request.headers.get('paddle-signature') || '';
  if (!(await verifyPaddleSignature(env, header, rawBody))) {
    return json({ error: 'Invalid Paddle signature' }, 401);
  }
  const event = JSON.parse(rawBody);
  const eventId = String(event.event_id || event.notification_id || '');
  if (await eventAlreadyHandled(env, eventId)) return json({ ok: true, duplicate: true });

  const type = String(event.event_type || '');
  const subscriptionEvents = new Set([
    'subscription.activated',
    'subscription.updated',
    'subscription.canceled',
    'subscription.cancelled',
    'subscription.past_due'
  ]);
  const transactionEvents = new Set([
    'transaction.completed',
    'transaction.paid'
  ]);
  if (!subscriptionEvents.has(type) && !transactionEvents.has(type)) {
    await rememberEvent(env, eventId);
    return json({ ok: true, ignored: true, type });
  }

  let data = event.data || {};
  let subId = String(data.subscription_id || (String(data.id || '').startsWith('sub_') ? data.id : '') || '');
  if (transactionEvents.has(type) && data.id) {
    const fetchedTxn = await paddleApi(env, '/transactions/' + data.id);
    if (fetchedTxn.ok && fetchedTxn.data?.data) data = { ...data, ...fetchedTxn.data.data };
    subId = String(data.subscription_id || subId || '');
  }

  const username = await resolveUsername(env, data);
  if (!username) return json({ error: 'Paddle payment is missing the Sounder username.' }, 500);

  let live = data;
  if (subId) {
    const fetched = await paddleApi(env, '/subscriptions/' + subId);
    if (fetched.ok && fetched.data?.data) live = fetched.data.data;
  }
  const status = String(live.status || data.status || '');
  const priceId = String(live.items?.[0]?.price?.id || data.items?.[0]?.price?.id || '');
  const paidTransaction = transactionEvents.has(type) && ['completed', 'paid', 'billed'].includes(status);

  let tier = 'subordinate_hog';
  let confirmed = false;
  if ((status === 'active' && (type === 'subscription.activated' || type === 'subscription.updated')) || paidTransaction) {
    tier = tierForPrice(env, priceId) || 'dominant_hog';
    confirmed = true;
  } else if (['canceled', 'cancelled', 'past_due'].includes(status) || type === 'subscription.canceled' || type === 'subscription.past_due') {
    if (status === 'active') {
      tier = tierForPrice(env, priceId) || 'dominant_hog';
      confirmed = true;
    } else if (status === 'past_due') {
      // Keep paid access during past_due until a later canceled/expired confirmation.
      const current = await accountsCall(env, '/internal/user?username=' + encodeURIComponent(username));
      if (current.ok && (current.data.tier === 'dominant_hog' || current.data.tier === 'matriarch')) {
        await rememberEvent(env, eventId);
        return json({ ok: true, held: true, reason: 'past_due' });
      }
    } else {
      tier = 'subordinate_hog';
    }
  } else if (transactionEvents.has(type)) {
    return json({ error: 'Paddle transaction is not paid yet.' }, 500);
  }

  const applied = await applyTier(env, {
    username,
    tier,
    confirmed: tier !== 'subordinate_hog' ? confirmed : false,
    provider: 'paddle',
    subscriptionId: subId || String(data.id || ''),
    customerId: String(live.customer_id || data.customer_id || ''),
    status: confirmed ? 'active' : status
  });
  if (!applied.ok) return json({ error: 'Tier update pending reconciliation' }, 500);
  await rememberEvent(env, eventId);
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
  const email = String(signedIn.email || body.email || '');
  if (!username) return json({ error: 'Username is required for payment.' }, 400, corsHeaders(request, env));

  const userRes = await accountsCall(env, '/internal/user?username=' + encodeURIComponent(username));
  if (!userRes.ok) return json({ error: 'Please sign in before changing membership.' }, 401, corsHeaders(request, env));

  if (action === 'cancel' || tier === 'subordinate_hog') {
    const subId = userRes.data?.payment?.subscriptionId;
    if (subId) {
      await paddleApi(env, '/subscriptions/' + subId + '/cancel', 'POST', { effective_from: 'immediately' });
    }
    const live = subId ? await paddleApi(env, '/subscriptions/' + subId) : { data: { data: { status: 'canceled' } } };
    const status = String(live.data?.data?.status || live.data?.status || 'canceled');
    if (status === 'active') {
      return json({ error: 'Paddle still shows this subscription as active. Membership stays paid until cancellation is confirmed.' }, 409, corsHeaders(request, env));
    }
    await applyTier(env, {
      username,
      tier: 'subordinate_hog',
      confirmed: false,
      provider: 'paddle',
      subscriptionId: subId || '',
      status: 'canceled'
    });
    return json({ ok: true, downgraded: true }, 200, corsHeaders(request, env));
  }

  const priceId = priceForTier(env, tier);
  if (!priceId) return json({ error: 'Unknown paid tier.' }, 400, corsHeaders(request, env));

  const existingId = userRes.data?.payment?.subscriptionId;
  if (existingId && userRes.data?.payment?.provider === 'paddle') {
    const updated = await paddleApi(env, '/subscriptions/' + existingId, 'PATCH', {
      items: [{ price_id: priceId, quantity: 1 }],
      proration_billing_mode: 'prorated_immediately'
    });
    if (updated.ok) {
      const live = await paddleApi(env, '/subscriptions/' + existingId);
      if (String(live.data?.data?.status) === 'active') {
        await applyTier(env, {
          username,
          tier,
          confirmed: true,
          provider: 'paddle',
          subscriptionId: existingId,
          status: 'active'
        });
        return json({ ok: true, updated: true }, 200, corsHeaders(request, env));
      }
    }
  }

  const created = await paddleApi(env, '/transactions', 'POST', {
    items: [{ price_id: priceId, quantity: 1 }],
    custom_data: { username, sounder_username: username },
    customer: email ? { email } : undefined,
    checkout: { url: String(env.PUBLIC_SITE_URL || DEFAULT_SITE) + 'dashboard.html?paid=paddle' }
  });
  const checkoutUrl = created.data?.data?.checkout?.url || created.data?.data?.checkout_url;
  if (!created.ok || !checkoutUrl) {
    return json({ error: 'Paddle could not start checkout.', detail: created.data }, 502, corsHeaders(request, env));
  }
  if (env.SOUNDER_KV) {
    await env.SOUNDER_KV.put('paddle:pending:' + username.toLowerCase(), JSON.stringify({
      username,
      tier,
      confirmed: false,
      provider: 'paddle',
      transactionId: created.data?.data?.id || '',
      subscriptionId: created.data?.data?.subscription_id || '',
      status: 'pending'
    }));
  }
  return json({ ok: true, checkoutUrl, transactionId: created.data?.data?.id }, 200, corsHeaders(request, env));
}

async function reconcile(env) {
  if (!env.SOUNDER_KV) return;
  const list = await env.SOUNDER_KV.list({ prefix: 'paddle:pending:' });
  for (const key of list.keys || []) {
    const raw = await env.SOUNDER_KV.get(key.name);
    if (!raw) continue;
    const pending = JSON.parse(raw);
    let subscriptionId = String(pending.subscriptionId || '');
    const transactionId = String(pending.transactionId || (subscriptionId.startsWith('txn_') ? subscriptionId : ''));
    if ((!subscriptionId || subscriptionId.startsWith('txn_')) && transactionId) {
      const txn = await paddleApi(env, '/transactions/' + transactionId);
      subscriptionId = String(txn.data?.data?.subscription_id || '');
      const txnStatus = String(txn.data?.data?.status || '');
      const priceId = String(txn.data?.data?.items?.[0]?.price?.id || '');
      if (!subscriptionId && ['completed', 'paid'].includes(txnStatus)) {
        await applyTier(env, {
          username: pending.username,
          tier: tierForPrice(env, priceId) || pending.tier,
          confirmed: true,
          provider: 'paddle',
          subscriptionId: transactionId,
          status: 'active'
        });
        continue;
      }
    }
    if (!subscriptionId || subscriptionId.startsWith('txn_')) continue;
    const live = await paddleApi(env, '/subscriptions/' + subscriptionId);
    const status = String(live.data?.data?.status || '');
    const priceId = String(live.data?.data?.items?.[0]?.price?.id || '');
    if (status === 'active') {
      await applyTier(env, {
        username: pending.username,
        tier: tierForPrice(env, priceId) || pending.tier,
        confirmed: true,
        provider: 'paddle',
        subscriptionId,
        status
      });
    } else if (['canceled', 'cancelled'].includes(status)) {
      await applyTier(env, {
        username: pending.username,
        tier: 'subordinate_hog',
        confirmed: false,
        provider: 'paddle',
        subscriptionId,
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
    return json({ ok: true, service: 'sounder-paddle', accountsBinding: !!env.ACCOUNTS }, 200, cors);
  }
  if (request.method === 'POST' && (path === '/checkout' || path === '/subscribe')) {
    const res = await startCheckout(request, env);
    const headers = new Headers(res.headers);
    Object.entries(cors).forEach(([k, v]) => headers.set(k, v));
    return new Response(res.body, { status: res.status, headers });
  }
  if (request.method === 'POST' && (path === '/' || path === '/webhook' || path === '/webhooks/paddle')) {
    const rawBody = await request.text();
    try {
      return await handleWebhook(env, request, rawBody);
    } catch {
      return json({ error: 'Webhook handling failed; Paddle will retry.' }, 500);
    }
  }
  return json({ error: 'Not found' }, 404, cors);
}

export default {
  fetch: handleFetch,
  scheduled: async (event, env) => reconcile(env)
};
