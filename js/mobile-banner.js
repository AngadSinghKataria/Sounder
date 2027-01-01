/**
 * Sounder mobile-app banner. Same listing rotation as the website banner,
 * and it reports a heartbeat so an unpaid account stays active when the app banner is live.
 */
(function (global) {
  'use strict';

  const scriptEl = document.currentScript ||
    Array.from(document.querySelectorAll('script[src]')).find(s => /mobile-banner\.js(\?|#|$)/i.test(s.getAttribute('src') || ''));

  function deriveBaseUrl() {
    try {
      const u = new URL(scriptEl && scriptEl.src ? scriptEl.src : global.location.href, global.location.href);
      u.pathname = u.pathname.replace(/\/js\/mobile-banner\.js$/i, '/');
      u.search = '';
      u.hash = '';
      return u.href;
    } catch {
      return new URL('./', global.location.href).href;
    }
  }

  const BASE = deriveBaseUrl();
  const company = (scriptEl && scriptEl.getAttribute('data-company')) || '';
  const username = (scriptEl && scriptEl.getAttribute('data-username')) || '';
  const appId = (scriptEl && scriptEl.getAttribute('data-app')) || (company ? company + '-app' : 'mobile-app');
  const heartbeatToken = (scriptEl && scriptEl.getAttribute('data-heartbeat-token')) || '';

  function asset(path) {
    return new URL(path, BASE).href;
  }

  async function loadPool() {
    const idx = await fetch(asset('data/users/index.json')).then(r => r.json());
    const users = await Promise.all((idx.users || []).map(f => fetch(asset('data/users/' + f)).then(r => r.ok ? r.json() : null)));
    let listings = [];
    try {
      const cfg = await fetch(asset('data/config.json')).then(r => r.json());
      const accounts = String(cfg?.workers?.accounts || '').replace(/\/+$/, '');
      if (accounts) {
        const live = await fetch(accounts + '/listings').then(r => r.json());
        listings = live.listings || [];
        if (username) {
          const headers = { 'Content-Type': 'application/json' };
          try {
            const sess = JSON.parse(localStorage.getItem('sounder_session_v2') || 'null');
            if (sess && sess.token) headers.Authorization = 'Bearer ' + sess.token;
          } catch {}
          fetch(accounts + '/banner/mobile-heartbeat', {
            method: 'POST',
            headers,
            body: JSON.stringify({ username, appId, company, heartbeatToken })
          }).catch(() => {});
        }
      }
    } catch {}
    const byHandle = new Map();
    for (const u of users.filter(Boolean)) byHandle.set(String(u.handle).toLowerCase(), u);
    for (const u of listings) if (u && u.handle) byHandle.set(String(u.handle).toLowerCase(), u);
    const pool = [];
    for (const u of byHandle.values()) {
      const paid = u.tier === 'dominant_hog' || u.tier === 'matriarch' || u.founder;
      if (!paid && (u.listingStatus || 'active') !== 'active') continue;
      for (const co of u.companies || []) {
        if ((co.status || 'active') !== 'active') continue;
        if (company && co.slug === company) continue;
        pool.push({ ...co, tier: u.tier || 'subordinate_hog' });
      }
    }
    return pool;
  }

  function mount(pool) {
    const host = document.createElement('div');
    host.id = 'sounder-mobile-banner';
    host.setAttribute('data-sounder-mobile', 'true');
    host.style.cssText = 'font-family:Georgia,serif;background:#F6F1E7;color:#1F1B16;border:2px solid #1B4332;padding:10px 12px;margin:0 0 12px;';
    document.body.insertBefore(host, document.body.firstChild);
    if (!pool.length) {
      host.textContent = 'Sounder pack partners will appear here.';
      return;
    }
    let idx = 0;
    const draw = () => {
      const co = pool[idx % pool.length];
      idx += 1;
      host.innerHTML = '<strong>Sounder pack</strong> · ' + (co.name || '') +
        '<div style="margin-top:4px;">' + (co.tagline || '') + '</div>' +
        '<a href="' + (co.url || '#') + '" target="_blank" rel="noopener" style="color:#C4553A;font-weight:700;">' + (co.ctaLabel || 'Visit') + '</a>';
    };
    draw();
    setInterval(draw, 7000);
  }

  async function start() {
    try {
      mount(await loadPool());
    } catch (err) {
      console.warn('[Sounder mobile banner]', err);
    }
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
  else start();
})(window);
