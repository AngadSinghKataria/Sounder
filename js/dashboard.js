/**
 * SounderDashboard — Multi-website manager, Category Targeting Picker,
 * Auto-updating Banner Embed Code, Live Auto-Rotating Preview,
 * PayPal Billing, and Friendly Banner Activity Summary.
 */
(function (global) {
  'use strict';

  const Store = global.SounderStore;
  const Widget = global.SounderWidget;

  let currentUser = null;
  let configData = null;
  let allActiveCompanies = [];
  let selectedCompanyId = null;
  let categoryChangeSeq = 0;

  function esc(str) {
    return String(str == null ? '' : str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function showToast(text, kind = 'success') {
    const el = document.getElementById('dash-toast');
    if (!el) return;
    el.className = `alert alert-${kind}`;
    el.textContent = text;
    el.hidden = false;
    clearTimeout(el._timer);
    el._timer = setTimeout(() => { el.hidden = true; }, 5000);
  }

  function getSelectedCompany() {
    if (!currentUser || !Array.isArray(currentUser.companies) || !currentUser.companies.length) return null;
    return currentUser.companies.find(c => c.id === selectedCompanyId) || currentUser.companies[0];
  }

  async function persistUser(toastMsg) {
    currentUser = Store.saveUserOverride(currentUser);
    allActiveCompanies = await Store.getAllActiveCompanies();
    syncAllViews();
    if (toastMsg) showToast(toastMsg, 'success');
  }

  function initTabs() {
    const btns = document.querySelectorAll('.tab-btn[data-tab]');
    const panels = document.querySelectorAll('.tab-panel[data-panel]');
    btns.forEach(btn => {
      btn.addEventListener('click', () => {
        const target = btn.getAttribute('data-tab');
        btns.forEach(b => b.classList.toggle('active', b === btn));
        panels.forEach(p => p.classList.toggle('active', p.getAttribute('data-panel') === target));
        if (target === 'analytics') renderAnalytics();
      });
    });
  }

  function renderHeader() {
    const nameEl = document.getElementById('dash-user-name');
    const metaEl = document.getElementById('dash-user-meta');
    const tierBadge = document.getElementById('dash-tier-badge');
    const tierInfo = configData?.tiers?.[currentUser.tier] || { name: currentUser.tier, weight: 1 };

    if (nameEl) nameEl.textContent = `${currentUser.name} (@${currentUser.handle})`;
    if (metaEl) metaEl.textContent = `${currentUser.email} · ${currentUser.companies.length} website${currentUser.companies.length === 1 ? '' : 's'} in your Sounder account`;
    if (tierBadge) {
      const cls = currentUser.tier === 'matriarch' ? 'pill pill-matriarch' : (currentUser.tier === 'dominant_hog' ? 'pill pill-dominant' : 'pill pill-subordinate');
      tierBadge.className = cls;
      tierBadge.textContent = `${tierInfo.name} · ${tierInfo.weight}× Share`;
    }
  }

  function renderCompanyPills() {
    const wrap = document.getElementById('company-pills');
    if (!wrap) return;
    if (!currentUser.companies.length) {
      wrap.innerHTML = `<span class="form-help">No websites yet — click "+ Add Website / Business" to create your first listing!</span>`;
      return;
    }
    const active = getSelectedCompany();
    selectedCompanyId = active ? active.id : null;

    wrap.innerHTML = currentUser.companies.map(co => `
      <button type="button"
        class="company-pill-btn ${co.id === selectedCompanyId ? 'active' : ''} ${co.status === 'paused' ? 'paused' : ''}"
        data-company-id="${esc(co.id)}">
        <img src="./assets/img/${esc(co.logo || 'boar.svg')}" alt="" width="20" height="20" />
        <span>${esc(co.name)}</span>
        ${co.status === 'paused' ? '<small>(Paused)</small>' : ''}
      </button>
    `).join('');

    wrap.querySelectorAll('.company-pill-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        selectedCompanyId = btn.getAttribute('data-company-id');
        renderCompanyPills();
        populateCompanyForm();
        renderCategoryPicker();
        renderLivePreviewAndEmbed();
      });
    });
  }

  /* ================= Interactive Category Picker & Live Snippet Updater ================= */
  function renderCategoryPicker() {
    const wrap = document.getElementById('dash-category-chips');
    const summaryEl = document.getElementById('dash-category-match-summary');
    const co = getSelectedCompany();
    if (!wrap || !co) return;

    const categories = Array.isArray(configData?.categories) ? configData.categories : [];
    const selected = Array.isArray(co.bannerConfig?.selectedCategories) ? co.bannerConfig.selectedCategories : [];
    const isAll = selected.length === 0;

    const chipsHtml = [
      `<label class="category-chip ${isAll ? 'selected-all' : ''}" data-cat-chip="__all__">
        <input type="checkbox" value="__all__" ${isAll ? 'checked' : ''} />
        <span>All Categories</span>
      </label>`,
      ...categories.map(cat => {
        const checked = selected.includes(cat);
        return `
          <label class="category-chip ${checked ? 'selected' : ''}" data-cat-chip="${esc(cat)}">
            <input type="checkbox" value="${esc(cat)}" ${checked ? 'checked' : ''} />
            <span>${esc(cat)}</span>
          </label>
        `;
      })
    ].join('');

    wrap.innerHTML = chipsHtml;

    wrap.querySelectorAll('input[type="checkbox"]').forEach(cb => {
      cb.addEventListener('change', async () => {
        const mySeq = ++categoryChangeSeq;
        co.bannerConfig = co.bannerConfig || {};
        if (cb.value === '__all__') {
          co.bannerConfig.selectedCategories = [];
        } else {
          const cur = new Set(co.bannerConfig.selectedCategories || []);
          if (cb.checked) cur.add(cb.value);
          else cur.delete(cb.value);
          co.bannerConfig.selectedCategories = Array.from(cur);
        }
        currentUser = Store.saveUserOverride(currentUser);
        const latestCompanies = await Store.getAllActiveCompanies();
        if (mySeq !== categoryChangeSeq) return;
        allActiveCompanies = latestCompanies;
        renderCategoryPicker();
        renderLivePreviewAndEmbed();
      });
    });

    if (summaryEl) {
      const matching = getPreviewPoolForCompany(co);
      const uniqueOwners = new Set(matching.map(c => c.ownerHandle)).size;
      const catLabel = selected.length ? selected.join(', ') : 'All Categories';
      summaryEl.textContent = `Showing ${matching.length} partner business${matching.length === 1 ? '' : 'es'} across ${uniqueOwners} pack member${uniqueOwners === 1 ? '' : 's'} for: ${catLabel}.`;
    }
  }

  function getPreviewPoolForCompany(co) {
    const selectedCats = Array.isArray(co.bannerConfig?.selectedCategories) ? co.bannerConfig.selectedCategories : [];
    let pool = Widget.filterByCategories(allActiveCompanies, selectedCats);
    const withoutSelf = pool.filter(c => c.slug !== co.slug);
    if (withoutSelf.length > 0) pool = withoutSelf;
    return pool.length ? pool : allActiveCompanies;
  }

  function renderOfferingsRows(co) {
    const container = document.getElementById('offerings-list');
    if (!container) return;
    const offerings = Array.isArray(co.offerings) ? co.offerings : [];
    const maxAllowed = currentUser.tier === 'matriarch' ? 4 : (currentUser.tier === 'dominant_hog' ? 3 : 4);
    const tierHint = currentUser.tier === 'subordinate_hog'
      ? 'Free Subordinate Hog banners keep things slim without a pop-down drawer, but your products still appear in the Pack Directory and unlock automatically if you upgrade.'
      : `Visitors can hover or tap your banner to browse up to ${maxAllowed} Products & Services.`;

    const hintEl = document.getElementById('offerings-tier-hint');
    if (hintEl) hintEl.textContent = tierHint;

    if (!offerings.length) {
      container.innerHTML = `<p class="form-help">No products or services added yet. Click "+ Add Product / Service" to showcase up to 4 items.</p>`;
      return;
    }

    container.innerHTML = offerings.map((o, idx) => `
      <div class="offering-editor-row" data-off-idx="${idx}">
        <div class="form-grid">
          <div class="form-field">
            <label>Item #${idx + 1} Name</label>
            <input type="text" class="off-title" value="${esc(o.title)}" placeholder="e.g. Starter Gift Box" />
          </div>
          <div class="form-field">
            <label>Price or Offer</label>
            <input type="text" class="off-price" value="${esc(o.price)}" placeholder="e.g. $19/mo or Free" />
          </div>
          <div class="form-field">
            <label>Short Benefit</label>
            <input type="text" class="off-sub" value="${esc(o.subtitle)}" placeholder="One quick line explaining why people love it" />
          </div>
          <div class="form-field">
            <label>Link Address</label>
            <input type="url" class="off-url" value="${esc(o.url)}" placeholder="https://..." />
          </div>
        </div>
        <div style="display:flex;justify-content:space-between;align-items:center;gap:10px;margin-top:4px;">
          <select class="off-tag" style="max-width:170px;">
            <option value="Product" ${o.tag === 'Product' ? 'selected' : ''}>Product</option>
            <option value="Service" ${o.tag === 'Service' ? 'selected' : ''}>Service</option>
            <option value="Feature" ${o.tag === 'Feature' ? 'selected' : ''}>Feature</option>
            <option value="Deal" ${o.tag === 'Deal' ? 'selected' : ''}>Deal</option>
          </select>
          <button type="button" class="btn btn-sm btn-coral off-remove" data-idx="${idx}">Remove</button>
        </div>
      </div>
    `).join('');

    container.querySelectorAll('.off-remove').forEach(btn => {
      btn.addEventListener('click', () => {
        const i = Number(btn.getAttribute('data-idx'));
        co.offerings.splice(i, 1);
        renderOfferingsRows(co);
      });
    });
  }

  function populateCompanyForm() {
    const editorWrap = document.getElementById('company-editor-wrap');
    const co = getSelectedCompany();
    if (!co) {
      if (editorWrap) editorWrap.hidden = true;
      return;
    }
    if (editorWrap) editorWrap.hidden = false;

    const setVal = (id, v) => { const el = document.getElementById(id); if (el) el.value = v == null ? '' : v; };
    const t = Array.isArray(co.taglines) ? co.taglines : [co.tagline || ''];
    const ad = co.adSlot || {};
    const cfg = co.bannerConfig || {};

    setVal('co-name', co.name);
    setVal('co-url', co.url);
    setVal('co-category', co.category);
    setVal('co-logo', co.logo || 'boar.svg');
    setVal('co-tagline-a', t[0] || co.tagline || '');
    setVal('co-tagline-b', t[1] || '');
    setVal('co-tagline-c', t[2] || '');
    setVal('co-perk', co.perk || '');
    setVal('co-cta', co.ctaLabel || 'Visit');
    setVal('co-badge', co.badgeText || '');

    setVal('ad-mode', ad.mode || 'open');
    setVal('ad-sponsor-name', ad.sponsorName || '');
    setVal('ad-headline', ad.headline || '');
    setVal('ad-cta', ad.ctaLabel || '');
    setVal('ad-url', ad.url || '');
    setVal('ad-rate', ad.rate || '$99/mo');
    setVal('ad-booking-url', ad.bookingUrl || '');

    setVal('cfg-position', cfg.position || 'top');
    setVal('cfg-theme', cfg.theme || 'auto');
    setVal('cfg-rotate-interval', String(cfg.rotateIntervalSec || 7));
    setVal('cfg-accent', cfg.accentColor || '#FF5A5F');
    setVal('cfg-bg', cfg.bgColor || '#FFF8E7');
    setVal('cfg-font', cfg.fontStyle || 'fredoka');
    setVal('cfg-hide-paths', (cfg.hidePaths || []).join(', '));
    setVal('cfg-announcement', cfg.announcement || '');
    setVal('cfg-sponsor-bar', cfg.sponsorBarUrl || '');

    const pauseBtn = document.getElementById('btn-toggle-pause');
    if (pauseBtn) {
      pauseBtn.textContent = co.status === 'paused' ? 'Resume Listing' : 'Pause Listing';
    }

    renderOfferingsRows(co);
  }

  function readOfferingsFromForm() {
    const rows = document.querySelectorAll('#offerings-list .offering-editor-row');
    const out = [];
    rows.forEach(row => {
      const title = row.querySelector('.off-title')?.value?.trim() || '';
      if (!title) return;
      out.push({
        title,
        price: row.querySelector('.off-price')?.value?.trim() || '',
        subtitle: row.querySelector('.off-sub')?.value?.trim() || '',
        url: row.querySelector('.off-url')?.value?.trim() || '',
        tag: row.querySelector('.off-tag')?.value || 'Product'
      });
    });
    return out.slice(0, 4);
  }

  async function saveCompanyForm(e) {
    if (e) e.preventDefault();
    const co = getSelectedCompany();
    if (!co) return;

    const getVal = id => (document.getElementById(id)?.value || '').trim();
    const taglines = [getVal('co-tagline-a'), getVal('co-tagline-b'), getVal('co-tagline-c')].filter(Boolean);

    const updated = Store.normalizeCompany({
      ...co,
      name: getVal('co-name') || co.name,
      slug: Store.slugify(getVal('co-name') || co.slug),
      url: getVal('co-url') || co.url,
      category: getVal('co-category') || co.category,
      logo: getVal('co-logo') || 'boar.svg',
      tagline: taglines[0] || co.tagline,
      taglines: taglines.length ? taglines : [co.tagline],
      perk: getVal('co-perk'),
      ctaLabel: getVal('co-cta') || 'Visit',
      badgeText: getVal('co-badge'),
      offerings: readOfferingsFromForm(),
      adSlot: {
        mode: getVal('ad-mode') === 'sponsor' ? 'sponsor' : 'open',
        sponsorName: getVal('ad-sponsor-name'),
        headline: getVal('ad-headline'),
        ctaLabel: getVal('ad-cta'),
        url: getVal('ad-url'),
        rate: getVal('ad-rate'),
        bookingUrl: getVal('ad-booking-url')
      },
      bannerConfig: {
        ...(co.bannerConfig || {}),
        position: getVal('cfg-position') || 'top',
        theme: getVal('cfg-theme') || 'auto',
        rotateIntervalSec: Number(getVal('cfg-rotate-interval')) || 7,
        accentColor: getVal('cfg-accent') || '#FF5A5F',
        bgColor: getVal('cfg-bg') || '#FFF8E7',
        fontStyle: getVal('cfg-font') || 'fredoka',
        hidePaths: getVal('cfg-hide-paths').split(',').map(s => s.trim()).filter(Boolean),
        announcement: getVal('cfg-announcement'),
        sponsorBarUrl: getVal('cfg-sponsor-bar')
      }
    });

    const idx = currentUser.companies.findIndex(c => c.id === co.id);
    if (idx >= 0) currentUser.companies[idx] = updated;
    selectedCompanyId = updated.id;
    await persistUser(`Saved updates for "${updated.name}"! Your website snippet and live preview are up to date.`);
  }

  function renderLivePreviewAndEmbed() {
    const co = getSelectedCompany();
    const mount = document.getElementById('dash-live-preview');
    const ownMount = document.getElementById('dash-own-card-preview');
    const codeEl = document.getElementById('dash-embed-code');
    if (!co) return;

    const cfg = co.bannerConfig || {};
    const selectedCats = Array.isArray(cfg.selectedCategories) ? cfg.selectedCategories : [];
    const rotateSec = Number(cfg.rotateIntervalSec) || 7;

    // Live auto-rotating partner banner preview matching selected categories across ALL pack users
    if (mount && Widget) {
      const pool = getPreviewPoolForCompany(co);
      Widget.renderInto(mount, pool, {
        theme: cfg.theme || 'auto',
        weightedInitial: true,
        autoRotate: true,
        rotateIntervalSec: rotateSec,
        closable: false,
        silentStats: true,
        defaultDrawerOpen: false
      });
    }

    // Preview of how THIS business looks on partner websites
    if (ownMount && Widget) {
      Widget.renderInto(ownMount, [{
        ...co,
        tier: currentUser.tier,
        ownerHandle: currentUser.handle,
        ownerName: currentUser.name
      }], {
        forceTier: currentUser.tier,
        theme: cfg.theme || 'auto',
        autoRotate: false,
        closable: false,
        silentStats: true,
        defaultDrawerOpen: false
      });
    }

    if (codeEl) {
      const publicBase = configData?.site?.publicBaseUrl || new URL('./', global.location.href).href;
      const scriptUrl = new URL('js/widget.js', publicBase).href;
      const attrs = [
        `src="${scriptUrl}"`,
        `data-company="${co.slug}"`,
        `data-position="${cfg.position || 'top'}"`,
        `data-theme="${cfg.theme || 'auto'}"`
      ];
      if (selectedCats.length > 0) {
        attrs.push(`data-categories="${selectedCats.join(',')}"`);
      }
      if (rotateSec !== 7) {
        attrs.push(`data-rotate-interval="${rotateSec}"`);
      }
      codeEl.textContent = `<script ${attrs.join(' ')} defer></script>`;
    }
  }

  /* ================= Pack Tiers Tab (Direct Selection, No Payment Required) ================= */
  function renderBilling() {
    document.querySelectorAll('[data-preview-tier]').forEach(btn => {
      const t = btn.getAttribute('data-preview-tier');
      const isCurrent = currentUser.tier === t;
      btn.classList.toggle('btn-primary', isCurrent);
      btn.classList.toggle('btn-ghost', !isCurrent);
      btn.textContent = isCurrent ? 'Active Tier ✓' : `Select ${t === 'matriarch' ? 'Matriarchs (3×)' : t === 'dominant_hog' ? 'Dominant Hogs (2×)' : 'Subordinate Hog (1×)'}`;
    });
  }

  /* ================= Friendly Banner Activity Tab ================= */
  let latestMergedStats = null;

  async function renderAnalytics() {
    const stats = await Store.loadNetworkStats(configData);
    latestMergedStats = stats;
    const setTxt = (id, v) => { const el = document.getElementById(id); if (el) el.textContent = v; };
    const imps = stats.totals.impressions || 0;
    const clicks = stats.totals.clicks || 0;
    const ctr = imps > 0 ? `${((clicks / imps) * 100).toFixed(1)}%` : '0.0%';

    const entries = Object.entries(stats.byCompany || {})
      .sort((a, b) => (b[1].impressions || 0) - (a[1].impressions || 0));

    setTxt('stat-impressions', imps.toLocaleString());
    setTxt('stat-clicks', clicks.toLocaleString());
    setTxt('stat-drawers', (stats.totals.drawerOpens || 0).toLocaleString());
    setTxt('stat-offerings', (stats.totals.offeringClicks || 0).toLocaleString());
    setTxt('stat-sponsors', (stats.totals.sponsorClicks || 0).toLocaleString());
    setTxt('stat-active-sites', entries.length.toLocaleString());
    setTxt('stat-ctr', ctr);

    const noteEl = document.getElementById('stat-source-note');
    if (noteEl) {
      noteEl.textContent = stats.source === 'live-network'
        ? 'Showing live pack-wide numbers combined with your current browser activity.'
        : 'Showing daily pack-wide totals combined with your current browser activity.';
    }

    const tbody = document.getElementById('analytics-table-body');
    if (tbody) {
      if (!entries.length) {
        tbody.innerHTML = `<tr><td colspan="8" style="padding:14px;text-align:center;font-weight:600;color:var(--ink-muted);">No banner activity recorded yet. Visit the <a href="./demo-host.html">Live Demo</a> or click "Add Sample Activity" above.</td></tr>`;
      } else {
        tbody.innerHTML = entries.map(([slug, r]) => {
          const rowCtr = r.impressions > 0 ? `${((r.clicks / r.impressions) * 100).toFixed(1)}%` : '0.0%';
          const tierName = r.tier === 'matriarch' ? 'Matriarchs' : r.tier === 'dominant_hog' ? 'Dominant Hogs' : 'Subordinate Hog';
          return `
            <tr>
              <td data-label="Business" style="font-weight:700;">${esc(r.name || slug)}</td>
              <td data-label="Tier">${esc(tierName)}</td>
              <td data-label="Views" style="font-weight:700;">${(r.impressions || 0).toLocaleString()}</td>
              <td data-label="Clicks" style="font-weight:700;">${(r.clicks || 0).toLocaleString()}</td>
              <td data-label="Click Rate" style="font-weight:700;">${rowCtr}</td>
              <td data-label="Showcase Opens">${(r.drawerOpens || 0).toLocaleString()}</td>
              <td data-label="Products">${(r.offeringClicks || 0).toLocaleString()}</td>
              <td data-label="Sponsors">${(r.sponsorClicks || 0).toLocaleString()}</td>
            </tr>
          `;
        }).join('');
      }
    }
  }

  function syncAllViews() {
    renderHeader();
    renderCompanyPills();
    populateCompanyForm();
    renderCategoryPicker();
    renderLivePreviewAndEmbed();
    renderBilling();
    renderAnalytics();
  }

  async function init() {
    configData = await Store.loadConfig();
    allActiveCompanies = await Store.getAllActiveCompanies();
    currentUser = await Store.getCurrentUser();

    const gate = document.getElementById('dash-auth-gate');
    const main = document.getElementById('dash-main');

    if (!currentUser) {
      if (gate) gate.hidden = false;
      if (main) main.hidden = true;
      document.getElementById('btn-quick-demo-login')?.addEventListener('click', async () => {
        const res = await Store.login('founder@sounder.demo', 'sounder-demo-pass');
        if (res.ok) global.location.reload();
      });
      return;
    }

    if (gate) gate.hidden = true;
    if (main) main.hidden = false;

    const catEl = document.getElementById('co-category');
    if (catEl && Array.isArray(configData.categories)) {
      catEl.innerHTML = configData.categories.map(c => `<option value="${esc(c)}">${esc(c)}</option>`).join('');
    }
    const logoEl = document.getElementById('co-logo');
    if (logoEl) {
      logoEl.innerHTML = Store.ALLOWED_LOGOS.map(l => `<option value="${esc(l)}">${esc(l.replace('.svg', ''))}</option>`).join('');
    }

    selectedCompanyId = currentUser.companies[0]?.id || null;
    initTabs();

    document.getElementById('company-edit-form')?.addEventListener('submit', saveCompanyForm);

    // Live-update embed code & preview immediately when rotation speed, position, or theme changes
    ['cfg-rotate-interval', 'cfg-position', 'cfg-theme'].forEach(id => {
      document.getElementById(id)?.addEventListener('change', async () => {
        const co = getSelectedCompany();
        if (!co) return;
        co.bannerConfig = co.bannerConfig || {};
        co.bannerConfig.position = document.getElementById('cfg-position')?.value || 'top';
        co.bannerConfig.theme = document.getElementById('cfg-theme')?.value || 'auto';
        co.bannerConfig.rotateIntervalSec = Number(document.getElementById('cfg-rotate-interval')?.value) || 7;
        currentUser = Store.saveUserOverride(currentUser);
        renderLivePreviewAndEmbed();
      });
    });

    document.getElementById('btn-add-company')?.addEventListener('click', async () => {
      const idx = currentUser.companies.length + 1;
      const newCo = Store.normalizeCompany({
        id: `co_site_${Date.now().toString(36)}`,
        slug: `new-business-${idx}`,
        name: `My Business #${idx}`,
        url: `https://mybusiness${idx}.demo`,
        logo: 'rocket.svg',
        category: 'Business & Productivity',
        tagline: 'A friendly new small business joining the Sounder wild boar pack!',
        taglines: ['A friendly new small business joining the Sounder wild boar pack!'],
        ctaLabel: 'Check It Out',
        status: 'active'
      });
      currentUser.companies.push(newCo);
      selectedCompanyId = newCo.id;
      await persistUser(`Added "${newCo.name}"! Customize its details and categories below.`);
    });

    document.getElementById('btn-add-offering')?.addEventListener('click', () => {
      const co = getSelectedCompany();
      if (!co) return;
      co.offerings = readOfferingsFromForm();
      if (co.offerings.length >= 4) {
        showToast('You can showcase up to 4 products or services per website.', 'warn');
        return;
      }
      co.offerings.push({
        title: `Featured Item ${co.offerings.length + 1}`,
        subtitle: 'Short description of what makes it special',
        price: '$19/mo',
        url: co.url,
        tag: 'Product'
      });
      renderOfferingsRows(co);
    });

    document.getElementById('btn-toggle-pause')?.addEventListener('click', async () => {
      const co = getSelectedCompany();
      if (!co) return;
      co.status = co.status === 'paused' ? 'active' : 'paused';
      await persistUser(`"${co.name}" is now ${co.status === 'paused' ? 'paused' : 'live'}.`);
    });

    document.getElementById('btn-delete-company')?.addEventListener('click', async () => {
      const co = getSelectedCompany();
      if (!co) return;
      currentUser.companies = currentUser.companies.filter(c => c.id !== co.id);
      selectedCompanyId = currentUser.companies[0]?.id || null;
      await persistUser(`Removed "${co.name}" from your Sounder account.`);
    });

    document.getElementById('btn-copy-embed')?.addEventListener('click', async () => {
      const code = document.getElementById('dash-embed-code')?.textContent || '';
      try {
        await navigator.clipboard.writeText(code);
        showToast('Website banner code copied! Paste it into your site header.', 'success');
      } catch {
        showToast('Select and copy the banner code box above.', 'info');
      }
    });

    document.querySelectorAll('[data-preview-tier]').forEach(btn => {
      btn.addEventListener('click', async () => {
        const tier = btn.getAttribute('data-preview-tier');
        if (Store.VALID_TIERS.includes(tier)) {
          currentUser.tier = tier;
          await persistUser(`Now previewing the "${tier === 'matriarch' ? 'Matriarchs' : tier === 'dominant_hog' ? 'Dominant Hogs' : 'Subordinate Hog'}" tier!`);
        }
      });
    });

    document.getElementById('btn-export-stats-csv')?.addEventListener('click', () => Store.exportLocalStatsCsv(latestMergedStats));
    document.getElementById('btn-clear-stats')?.addEventListener('click', async () => {
      Store.clearLocalStats();
      await renderAnalytics();
      showToast('Reset your current browser session activity numbers.', 'info');
    });
    document.getElementById('btn-sim-stats')?.addEventListener('click', async () => {
      const co = getSelectedCompany() || { slug: 'pinecone-mail', name: 'Pinecone Mail' };
      const variants = ['A', 'B', 'C'];
      for (let i = 0; i < 12; i++) {
        Store.recordLocalEvent({ type: 'impression', companySlug: co.slug, companyName: co.name, tier: currentUser.tier, variant: variants[i % 3] });
      }
      Store.recordLocalEvent({ type: 'click', companySlug: co.slug, companyName: co.name, tier: currentUser.tier, variant: 'A' });
      Store.recordLocalEvent({ type: 'click', companySlug: co.slug, companyName: co.name, tier: currentUser.tier, variant: 'B' });
      Store.recordLocalEvent({ type: 'drawer_open', companySlug: co.slug, companyName: co.name, tier: currentUser.tier, variant: 'A' });
      Store.recordLocalEvent({ type: 'offering_click', companySlug: co.slug, companyName: co.name, tier: currentUser.tier, variant: 'A', target: 'Email Template Pack' });
      Store.recordLocalEvent({ type: 'sponsor_click', companySlug: co.slug, companyName: co.name, tier: currentUser.tier, variant: 'A', target: 'Timber Cloud' });
      await renderAnalytics();
      showToast('Added sample views, clicks & showcase opens to your report!', 'success');
    });

    document.getElementById('btn-logout')?.addEventListener('click', () => {
      Store.clearSession();
      global.location.href = './login.html';
    });

    syncAllViews();
  }

  document.addEventListener('DOMContentLoaded', init);
})(window);
