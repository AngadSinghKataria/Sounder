/**
 * SounderApp — Shared UI behaviors for public pages, interactive 3-Tier Banner &
 * 100-Spin Weighted Probability Simulator, Startup Marquee, Directory, Pricing,
 * and Auth pages (login/register).
 */
(function (global) {
  'use strict';

  function esc(str) {
    return String(str == null ? '' : str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function tierLabel(tier) {
    if (tier === 'matriarch') return 'Matriarchs (1.3×)';
    if (tier === 'dominant_hog') return 'Dominant Hogs (1.2×)';
    return 'Subordinate Hog (1×)';
  }

  function tierPillClass(tier) {
    if (tier === 'matriarch') return 'pill pill-matriarch';
    if (tier === 'dominant_hog') return 'pill pill-dominant';
    return 'pill pill-subordinate';
  }

  function initNavigation() {
    const menuBtn = document.getElementById('mobile-menu-btn');
    const drawer = document.getElementById('mobile-drawer');
    if (menuBtn && drawer) {
      menuBtn.addEventListener('click', () => {
        const open = drawer.classList.toggle('open');
        menuBtn.setAttribute('aria-expanded', open ? 'true' : 'false');
      });
    }

    // Update auth nav buttons when logged in
    if (global.SounderStore) {
      const sess = global.SounderStore.getSession();
      const authSlot = document.getElementById('nav-auth-slot');
      const mobileAuthSlot = document.getElementById('mobile-auth-slot');
      if (sess) {
        if (authSlot) {
          authSlot.innerHTML = `
            <a class="btn btn-sm btn-gold" href="./dashboard.html">Dashboard (${esc(sess.handle)})</a>
          `;
        }
        if (mobileAuthSlot) {
          mobileAuthSlot.innerHTML = `
            <a class="btn btn-gold" href="./dashboard.html">Open Dashboard (${esc(sess.handle)})</a>
          `;
        }
      }
    }
  }

  function initSpeechBubble() {
    const bubble = document.getElementById('boar-speech');
    const mascot = document.getElementById('boar-mascot-trigger');
    if (!bubble) return;
    const lines = [
      'Oink! Matriarchs get 1.3× weight & self-sold sponsor slots!',
      '$0 server cost forever — just pure HTML, CSS, JS & editable JSON!',
      'Hover any Dominant or Matriarch bar to open its Products Showcase!',
      'One Sounder account = unlimited indie websites in one JSON file!',
      'Host on GitHub Pages in 30 seconds with zero build step!'
    ];
    let idx = 0;
    const cycle = () => {
      idx = (idx + 1) % lines.length;
      bubble.textContent = lines[idx];
    };
    const timer = setInterval(cycle, 4200);
    if (mascot) {
      mascot.addEventListener('click', () => {
        cycle();
      });
    }
    return timer;
  }

  async function initMarquee() {
    const track = document.getElementById('sounder-marquee-track');
    if (!track || !global.SounderStore) return;
    try {
      const companies = await global.SounderStore.getAllActiveCompanies();
      if (!companies.length) return;
      const itemsHtml = companies.map(co => {
        const bg = co.tier === 'matriarch' ? '#FFB703' : (co.tier === 'dominant_hog' ? '#FF5A5F;color:#fff' : '#D9F5E5');
        const tag = co.tier === 'matriarch' ? '1.3× MATRIARCH' : (co.tier === 'dominant_hog' ? '1.2× DOMINANT' : '1× HOG');
        return `
          <a class="marquee-chip" href="./directory.html#${esc(co.slug)}">
            <img src="./assets/img/${esc(co.logo || 'boar.svg')}" alt="" width="20" height="20" />
            <span>${esc(co.name)}</span>
            <span class="tier-dot" style="background:${bg}">${tag}</span>
          </a>
        `;
      }).join('');
      // Duplicate once for seamless infinite CSS marquee loop
      track.innerHTML = itemsHtml + itemsHtml;
    } catch (err) {
      console.warn('[SounderApp] Marquee error:', err);
    }
  }

  async function initTierShowcaseAndSimulator() {
    const mountSub = document.getElementById('tier-mount-subordinate');
    const mountDom = document.getElementById('tier-mount-dominant');
    const mountMat = document.getElementById('tier-mount-matriarch');
    if (!mountSub && !mountDom && !mountMat) return;
    if (!global.SounderStore || !global.SounderWidget) return;

    const companies = await global.SounderStore.getAllActiveCompanies();
    const subs = companies.filter(c => c.tier === 'subordinate_hog');
    const doms = companies.filter(c => c.tier === 'dominant_hog');
    const mats = companies.filter(c => c.tier === 'matriarch');

    if (mountSub && subs.length) {
      global.SounderWidget.renderInto(mountSub, subs, {
        forceTier: 'subordinate_hog',
        theme: 'light',
        closable: false,
        silentStats: true
      });
    }
    if (mountDom && doms.length) {
      global.SounderWidget.renderInto(mountDom, doms, {
        forceTier: 'dominant_hog',
        theme: 'light',
        closable: false,
        silentStats: true
      });
    }
    let matInstance = null;
    if (mountMat && mats.length) {
      matInstance = global.SounderWidget.renderInto(mountMat, mats, {
        forceTier: 'matriarch',
        theme: 'woodland',
        closable: false,
        silentStats: true,
        defaultDrawerOpen: false
      });
    }

    const openDrawerBtn = document.getElementById('btn-toggle-matriarch-drawer');
    if (openDrawerBtn && matInstance) {
      let opened = false;
      openDrawerBtn.addEventListener('click', () => {
        opened = !opened;
        matInstance.setDrawer(opened);
        openDrawerBtn.textContent = opened ? 'Hide Matriarch Showcase Drawer' : 'Open Matriarch Showcase Drawer';
      });
    }

    // Weighted Probability 100-Spin Simulator
    const run100Btn = document.getElementById('btn-sim-100');
    const run1000Btn = document.getElementById('btn-sim-1000');
    const simSummary = document.getElementById('sim-summary');
    const simLog = document.getElementById('sim-log');

    function runSimulation(spins) {
      // Create a fair 1-company-per-tier cohort OR full pack cohort
      const modeSelect = document.getElementById('sim-mode');
      const mode = modeSelect ? modeSelect.value : 'equal-cohort';
      const cohort = mode === 'full-pack'
        ? companies
        : [subs[0], doms[0], mats[0]].filter(Boolean);

      const weights = global.SounderWidget.TIER_WEIGHTS;
      const expectedWeightSum = cohort.reduce((acc, c) => acc + (weights[c.tier] || 1), 0);
      const expectedByTier = { matriarch: 0, dominant_hog: 0, subordinate_hog: 0 };
      cohort.forEach(c => { expectedByTier[c.tier] += (weights[c.tier] || 1); });

      const counts = { matriarch: 0, dominant_hog: 0, subordinate_hog: 0 };
      const recent = [];
      for (let i = 0; i < spins; i++) {
        const picked = global.SounderWidget.pickWeighted(cohort);
        if (!picked) continue;
        counts[picked.tier] = (counts[picked.tier] || 0) + 1;
        if (i < 48) recent.push(picked);
      }

      ['matriarch', 'dominant_hog', 'subordinate_hog'].forEach(t => {
        const pct = spins > 0 ? ((counts[t] / spins) * 100).toFixed(1) : '0.0';
        const expPct = expectedWeightSum > 0 ? ((expectedByTier[t] / expectedWeightSum) * 100).toFixed(1) : '0.0';
        const bar = document.getElementById(`sim-bar-${t}`);
        const lbl = document.getElementById(`sim-val-${t}`);
        if (bar) bar.style.width = `${pct}%`;
        if (lbl) lbl.textContent = `${counts[t]} / ${spins} (${pct}% observed · ${expPct}% expected)`;
      });

      if (simSummary) {
        simSummary.textContent = `Completed ${spins.toLocaleString()} weighted draws using TIER_WEIGHTS { subordinate_hog: 1, dominant_hog: 1.2, matriarch: 1.3 } — Matriarchs (${counts.matriarch}) · Dominant Hogs (${counts.dominant_hog}) · Subordinate Hog (${counts.subordinate_hog}).`;
      }

      if (simLog) {
        simLog.innerHTML = recent.map((c, idx) => {
          const bg = c.tier === 'matriarch' ? '#FFB703' : (c.tier === 'dominant_hog' ? '#FF5A5F;color:#fff' : '#D9F5E5');
          return `<span class="sim-spin-chip" style="background:${bg}">#${idx + 1} ${esc(c.name)}</span>`;
        }).join('');
      }
    }

    if (run100Btn) run100Btn.addEventListener('click', () => runSimulation(100));
    if (run1000Btn) run1000Btn.addEventListener('click', () => runSimulation(1000));
    const modeSelect = document.getElementById('sim-mode');
    if (modeSelect) modeSelect.addEventListener('change', () => runSimulation(100));

    // Seed initial 100-spin view on page load
    if (run100Btn) runSimulation(100);
  }

  async function initDirectoryPage() {
    const grid = document.getElementById('directory-grid');
    if (!grid || !global.SounderStore) return;

    const searchInput = document.getElementById('dir-search');
    const tierSelect = document.getElementById('dir-tier');
    const catSelect = document.getElementById('dir-category');
    const countLabel = document.getElementById('dir-count');

    const [config, companies] = await Promise.all([
      global.SounderStore.loadConfig(),
      global.SounderStore.getAllActiveCompanies()
    ]);

    if (catSelect && Array.isArray(config.categories)) {
      config.categories.forEach(cat => {
        const opt = document.createElement('option');
        opt.value = cat;
        opt.textContent = cat;
        catSelect.appendChild(opt);
      });
    }

    function renderGrid() {
      const q = (searchInput?.value || '').trim().toLowerCase();
      const t = tierSelect?.value || 'all';
      const cat = catSelect?.value || 'all';

      const tierRank = { matriarch: 3, dominant_hog: 2, subordinate_hog: 1 };
      const list = companies
        .filter(co => {
          if (t !== 'all' && co.tier !== t) return false;
          if (cat !== 'all' && co.category !== cat) return false;
          if (q) {
            const hay = `${co.name} ${co.tagline} ${co.category} ${co.ownerName} ${co.perk || ''}`.toLowerCase();
            if (!hay.includes(q)) return false;
          }
          return true;
        })
        .sort((a, b) => (tierRank[b.tier] || 0) - (tierRank[a.tier] || 0));

      if (countLabel) {
        countLabel.textContent = `Showing ${list.length} active startup${list.length === 1 ? '' : 's'} in the Wild Boar Sounder`;
      }

      if (!list.length) {
        grid.innerHTML = `<div class="comic-card" style="grid-column:1/-1;text-align:center;"><h3>No matching critters found!</h3><p>Try clearing your filters or <a href="./register.html">add your startup</a> to the Sounder.</p></div>`;
        return;
      }

      grid.innerHTML = list.map(co => {
        const cardTint = co.tier === 'matriarch' ? 'comic-card-gold' : (co.tier === 'dominant_hog' ? 'comic-card-coral' : 'comic-card-emerald');
        const offeringsHtml = (co.offerings && co.offerings.length)
          ? `<div class="offerings-mini">
              ${co.offerings.slice(0, 3).map(o => `
                <a class="offering-mini-item" href="${esc(o.url || co.url)}" target="_blank" rel="noopener noreferrer">
                  <span>${esc(o.title)}</span>
                  <span style="color:#7A3E1D;">${esc(o.price || o.tag || '')}</span>
                </a>
              `).join('')}
            </div>`
          : '';

        const adBadge = co.tier === 'matriarch' && co.adSlot
          ? (co.adSlot.mode === 'sponsor'
              ? `<span class="pill pill-teal">Sponsor: ${esc(co.adSlot.sponsorName)}</span>`
              : `<span class="pill" style="background:#FFE8E9;">Open Ad Space · ${esc(co.adSlot.rate || 'Available')}</span>`)
          : '';

        return `
          <article class="comic-card hover-pop company-card ${cardTint}" id="${esc(co.slug)}">
            <div>
              <div class="company-card-top">
                <div class="company-logo-box">
                  <img src="./assets/img/${esc(co.logo || 'boar.svg')}" alt="${esc(co.name)}" width="30" height="30" />
                </div>
                <div>
                  <div style="display:flex;flex-wrap:wrap;gap:6px;margin-bottom:4px;">
                    <span class="${tierPillClass(co.tier)}">${esc(tierLabel(co.tier))}</span>
                    <span class="pill">${esc(co.category)}</span>
                  </div>
                  <h3 style="margin:0;">${esc(co.name)}</h3>
                </div>
              </div>
              <p style="margin:12px 0 8px;font-weight:700;color:var(--ink-muted);">${esc(co.tagline)}</p>
              <div style="display:flex;flex-wrap:wrap;gap:6px;margin-bottom:8px;">
                ${co.perk ? `<span class="pill pill-teal">Perk: ${esc(co.perk)}</span>` : ''}
                ${adBadge}
              </div>
              ${offeringsHtml}
            </div>
            <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;margin-top:8px;padding-top:10px;border-top:2px dashed var(--ink);">
              <span style="font-size:0.84rem;font-weight:800;color:var(--ink-muted);">Maker: ${esc(co.ownerName)}</span>
              <a class="btn btn-sm btn-primary" href="${esc(co.url)}" target="_blank" rel="noopener noreferrer">${esc(co.ctaLabel || 'Visit')} →</a>
            </div>
          </article>
        `;
      }).join('');
    }

    searchInput?.addEventListener('input', renderGrid);
    tierSelect?.addEventListener('change', renderGrid);
    catSelect?.addEventListener('change', renderGrid);
    renderGrid();
  }

  async function initPricingPayPalLinks() {
    if (!global.SounderStore) return;
    const domSub = document.querySelectorAll('[data-paypal="dominant_hog_sub"]');
    const domOne = document.querySelectorAll('[data-paypal="dominant_hog_one"]');
    const matSub = document.querySelectorAll('[data-paypal="matriarch_sub"]');
    const matOne = document.querySelectorAll('[data-paypal="matriarch_one"]');
    if (!domSub.length && !matSub.length) return;

    const config = await global.SounderStore.loadConfig();
    const dom = config.tiers?.dominant_hog || {};
    const mat = config.tiers?.matriarch || {};

    domSub.forEach(el => { if (dom.paypalSubscriptionUrl) el.href = dom.paypalSubscriptionUrl; });
    domOne.forEach(el => { if (dom.paypalOneTimeUrl) el.href = dom.paypalOneTimeUrl; });
    matSub.forEach(el => { if (mat.paypalSubscriptionUrl) el.href = mat.paypalSubscriptionUrl; });
    matOne.forEach(el => { if (mat.paypalOneTimeUrl) el.href = mat.paypalOneTimeUrl; });
  }

  function initLoginPage() {
    const form = document.getElementById('login-form');
    if (!form || !global.SounderStore) return;

    const msg = document.getElementById('login-msg');
    const demoBtn = document.getElementById('btn-fill-demo');

    if (demoBtn) {
      demoBtn.addEventListener('click', () => {
        const emailEl = document.getElementById('login-email');
        const passEl = document.getElementById('login-password');
        if (emailEl) emailEl.value = 'founder@sounder.demo';
        if (passEl) passEl.value = 'sounder-demo-pass';
      });
    }

    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (msg) {
        msg.className = 'alert alert-info';
        msg.textContent = 'Verifying PBKDF2-SHA256 hash locally in your browser...';
        msg.hidden = false;
      }
      const email = document.getElementById('login-email')?.value || '';
      const password = document.getElementById('login-password')?.value || '';
      const res = await global.SounderStore.login(email, password);
      if (!res.ok) {
        if (msg) {
          msg.className = 'alert alert-error';
          msg.textContent = res.error;
          msg.hidden = false;
        }
        return;
      }
      if (msg) {
        msg.className = 'alert alert-success';
        msg.textContent = `Welcome back, ${res.user.name}! Opening your Sounder dashboard...`;
      }
      global.location.href = './dashboard.html';
    });
  }

  function initRegisterPage() {
    const form = document.getElementById('register-form');
    if (!form || !global.SounderStore) return;
    const msg = document.getElementById('register-msg');

    // Preselect tier from query string if provided (?tier=dominant_hog)
    const params = new URLSearchParams(global.location.search);
    const qTier = params.get('tier');
    const tierEl = document.getElementById('reg-tier');
    if (qTier && tierEl && ['subordinate_hog', 'dominant_hog', 'matriarch'].includes(qTier)) {
      tierEl.value = qTier;
    }

    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (msg) {
        msg.className = 'alert alert-info';
        msg.textContent = 'Generating salted Web Crypto PBKDF2-SHA256 hash & creating your editable JSON profile...';
        msg.hidden = false;
      }
      const payload = {
        name: document.getElementById('reg-name')?.value || '',
        email: document.getElementById('reg-email')?.value || '',
        handle: document.getElementById('reg-handle')?.value || '',
        password: document.getElementById('reg-password')?.value || '',
        tier: document.getElementById('reg-tier')?.value || 'subordinate_hog',
        firstCompany: {
          name: document.getElementById('reg-co-name')?.value || '',
          url: document.getElementById('reg-co-url')?.value || '',
          category: document.getElementById('reg-co-cat')?.value || 'Developer Tools',
          tagline: document.getElementById('reg-co-tagline')?.value || '',
          logo: 'rocket.svg'
        }
      };

      const res = await global.SounderStore.register(payload);
      if (!res.ok) {
        if (msg) {
          msg.className = 'alert alert-error';
          msg.textContent = res.error;
          msg.hidden = false;
        }
        return;
      }
      if (msg) {
        msg.className = 'alert alert-success';
        msg.textContent = `Pack account @${res.user.handle} created! Redirecting to your dashboard...`;
      }
      global.location.href = './dashboard.html';
    });
  }

  document.addEventListener('DOMContentLoaded', () => {
    initNavigation();
    initSpeechBubble();
    initMarquee();
    initTierShowcaseAndSimulator();
    initDirectoryPage();
    initPricingPayPalLinks();
    initLoginPage();
    initRegisterPage();
  });
})(window);
