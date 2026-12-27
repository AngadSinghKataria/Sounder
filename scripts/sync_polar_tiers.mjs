/**
 * Tamper-Proof Polar.sh -> Sounder Static User Tier Sync Script (Pure Node 20+ ESM, Zero Dependencies)
 *
 * Reads authoritative subscriptions from Polar API, maps verified Product IDs strictly to
 * Sounder tiers (`dominant_hog`, `matriarch`, or `subordinate_hog`), binds `subscriptionId`
 * inside `data/users/<handle>.json` to prevent competitor downgrade hijacking, preserves all
 * other account fields (`auth`, `companies`, `offerings`, etc.), and skips unchanged writes.
 */
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

export const ACTIVE_STATUSES = new Set(['active', 'trialing']);
export const TERMINAL_STATUSES = new Set([
  'canceled',
  'cancelled',
  'revoked',
  'unpaid',
  'past_due',
  'incomplete_expired',
  'ended'
]);

const TIER_PRIORITY = {
  subordinate_hog: 0,
  dominant_hog: 1,
  matriarch: 2
};

export function mapProductToTier(sub, { dominantProductId, matriarchProductId } = {}) {
  const pid = String(sub?.product_id || sub?.product?.id || '').trim();
  if (!pid) return null;
  if (matriarchProductId && pid === matriarchProductId) return 'matriarch';
  if (dominantProductId && pid === dominantProductId) return 'dominant_hog';
  return null;
}

export function extractSounderHandle(sub) {
  const candidates = [
    sub?.metadata?.sounder_handle,
    sub?.metadata?.reference_id,
    sub?.customer?.external_id,
    sub?.reference_id,
    sub?.checkout?.metadata?.sounder_handle,
    sub?.checkout?.metadata?.reference_id
  ];
  for (const raw of candidates) {
    const clean = String(raw || '').trim().toLowerCase();
    if (clean) return clean;
  }
  return '';
}

export function extractCustomerEmail(sub) {
  return String(sub?.customer?.email || sub?.customer_email || sub?.user?.email || '')
    .trim()
    .toLowerCase();
}

export function subscriptionMatchesUser(sub, userDoc) {
  const handle = String(userDoc?.handle || '').trim().toLowerCase();
  const subHandle = extractSounderHandle(sub);
  if (subHandle) {
    return subHandle === handle;
  }
  // Fall back to verified account email ONLY when no handle/reference metadata is present
  const userEmail = String(userDoc?.email || '').trim().toLowerCase();
  const subEmail = extractCustomerEmail(sub);
  return Boolean(userEmail && subEmail && userEmail === subEmail);
}

/**
 * Pure reconciliation logic for a single user document.
 * Enforces strict `subscriptionId` binding so an attacker's unrelated canceled checkout
 * can NEVER downgrade a user whose bound subscription is still active.
 */
export function reconcileUserBilling(userDoc, allSubscriptions, opts = {}) {
  const {
    dominantProductId = '',
    matriarchProductId = '',
    nowIso = new Date().toISOString()
  } = opts;

  const updated = structuredClone(userDoc);
  const currentBilling = updated.billing && typeof updated.billing === 'object' ? updated.billing : null;
  const boundSubId = currentBilling?.subscriptionId ? String(currentBilling.subscriptionId) : '';

  const matching = (Array.isArray(allSubscriptions) ? allSubscriptions : []).filter(sub =>
    subscriptionMatchesUser(sub, userDoc)
  );

  // Separate verified active/trialing paid subscriptions from terminal ones
  const activePaid = [];
  for (const sub of matching) {
    const status = String(sub?.status || '').toLowerCase();
    const mappedTier = mapProductToTier(sub, { dominantProductId, matriarchProductId });
    if (mappedTier && ACTIVE_STATUSES.has(status)) {
      activePaid.push({ sub, mappedTier, status });
    }
  }

  let nextTier = updated.tier || 'subordinate_hog';
  let nextBilling = currentBilling ? structuredClone(currentBilling) : null;

  if (activePaid.length > 0) {
    // Pick highest paid tier (matriarch > dominant_hog), preferring bound subscription on tie
    activePaid.sort((a, b) => {
      const diff = (TIER_PRIORITY[b.mappedTier] || 0) - (TIER_PRIORITY[a.mappedTier] || 0);
      if (diff !== 0) return diff;
      if (a.sub.id === boundSubId) return -1;
      if (b.sub.id === boundSubId) return 1;
      return String(b.sub.current_period_end || '').localeCompare(String(a.sub.current_period_end || ''));
    });

    const winner = activePaid[0];
    nextTier = winner.mappedTier;
    nextBilling = {
      provider: 'polar',
      status: winner.status,
      subscriptionId: String(winner.sub.id),
      verifiedAt: nowIso,
      currentPeriodEnd: winner.sub.current_period_end || null
    };
  } else if (boundSubId) {
    // No active paid subscription matched — ONLY downgrade if the user's BOUND subscriptionId
    // is explicitly terminal (canceled/revoked/unpaid/expired). An unrelated stranger checkout
    // with a different subscriptionId cannot downgrade this account!
    const boundSub = matching.find(s => String(s?.id || '') === boundSubId);
    const boundStatus = String(boundSub?.status || '').toLowerCase();
    if (boundSub && TERMINAL_STATUSES.has(boundStatus)) {
      nextTier = 'subordinate_hog';
      nextBilling = {
        provider: 'polar',
        status: boundStatus,
        subscriptionId: boundSubId,
        verifiedAt: nowIso,
        currentPeriodEnd: boundSub.current_period_end || currentBilling?.currentPeriodEnd || null
      };
    }
  }

  // Idempotency check: only mark changed if tier or meaningful billing fields actually changed
  const prevB = currentBilling || {};
  const nextB = nextBilling || {};
  const meaningfulChange =
    nextTier !== (userDoc.tier || 'subordinate_hog') ||
    (nextB.provider || null) !== (prevB.provider || null) ||
    (nextB.status || null) !== (prevB.status || null) ||
    (nextB.subscriptionId || null) !== (prevB.subscriptionId || null) ||
    (nextB.currentPeriodEnd || null) !== (prevB.currentPeriodEnd || null);

  if (!meaningfulChange) {
    return { changed: false, userDoc };
  }

  updated.tier = nextTier;
  if (nextBilling) {
    updated.billing = nextBilling;
  }
  return { changed: true, userDoc: updated };
}

export async function fetchAllPolarSubscriptions({
  apiBase = 'https://api.polar.sh',
  accessToken,
  fetchImpl = fetch
}) {
  if (!accessToken) {
    throw new Error('POLAR_ACCESS_TOKEN is required to fetch subscriptions from Polar API.');
  }
  const base = String(apiBase || 'https://api.polar.sh').replace(/\/+$/, '');
  const items = [];
  let page = 1;
  const limit = 100;

  while (page <= 100) {
    const url = `${base}/v1/subscriptions/?page=${page}&limit=${limit}`;
    const res = await fetchImpl(url, {
      headers: {
        Authorization: `Bearer ${accessToken}`,
        Accept: 'application/json',
        'User-Agent': 'sounder-billing-sync/1.0'
      }
    });
    if (!res.ok) {
      const txt = await res.text();
      throw new Error(`Polar API error (${res.status}): ${txt.slice(0, 240)}`);
    }
    const data = await res.json();
    const batch = Array.isArray(data.items) ? data.items : [];
    items.push(...batch);
    const maxPage = Number(data?.pagination?.max_page) || 1;
    if (page >= maxPage || batch.length === 0) break;
    page++;
  }
  return items;
}

export function syncUsersDirectory({
  usersDir,
  subscriptions,
  dominantProductId,
  matriarchProductId,
  nowIso = new Date().toISOString()
}) {
  const files = fs.readdirSync(usersDir).filter(f => f.endsWith('.json') && f !== 'index.json').sort();
  const updated = [];
  const unchanged = [];

  for (const fname of files) {
    const fullPath = path.join(usersDir, fname);
    const userDoc = JSON.parse(fs.readFileSync(fullPath, 'utf8'));
    const res = reconcileUserBilling(userDoc, subscriptions, {
      dominantProductId,
      matriarchProductId,
      nowIso
    });
    if (res.changed) {
      fs.writeFileSync(fullPath, JSON.stringify(res.userDoc, null, 2) + '\n');
      updated.push({
        file: fname,
        handle: res.userDoc.handle,
        fromTier: userDoc.tier,
        toTier: res.userDoc.tier,
        status: res.userDoc.billing?.status || null
      });
    } else {
      unchanged.push(fname);
    }
  }
  return { updated, unchanged };
}

async function main() {
  const accessToken = process.env.POLAR_ACCESS_TOKEN || '';
  const dominantProductId = process.env.POLAR_DOMINANT_PRODUCT_ID || '';
  const matriarchProductId = process.env.POLAR_MATRIARCH_PRODUCT_ID || '';
  const apiBase = process.env.POLAR_API_BASE || 'https://api.polar.sh';
  const usersDir = path.resolve(process.cwd(), 'data/users');

  if (!accessToken) {
    console.log('[sync_polar_tiers] POLAR_ACCESS_TOKEN not configured; skipping sync cleanly.');
    return;
  }

  const subscriptions = await fetchAllPolarSubscriptions({ apiBase, accessToken });
  const result = syncUsersDirectory({
    usersDir,
    subscriptions,
    dominantProductId,
    matriarchProductId
  });

  console.log(`[sync_polar_tiers] Checked ${subscriptions.length} Polar subscriptions across ${result.updated.length + result.unchanged.length} user files.`);
  if (result.updated.length) {
    console.log('[sync_polar_tiers] Updated:', JSON.stringify(result.updated));
  } else {
    console.log('[sync_polar_tiers] All user tiers already up to date (no file changes).');
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main().catch(err => {
    console.error('[sync_polar_tiers] Failed:', err.message);
    process.exit(1);
  });
}
