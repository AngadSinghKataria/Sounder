/**
 * SounderDashboard — Multi-company management, Offerings & Ad Slot editors,
 * Live Shadow DOM preview, "My Editable JSON File" panel (schema validation,
 * Download, Import, File System Access API Save), PayPal Billing & Local Analytics.
 */
(function (global) {
  'use strict';

  const Store = global.SounderStore;
  const Widget = global.SounderWidget;

  let currentUser = null;
  let configData = null;
  let selectedCompanyId = null;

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

  function persistUser(toastMsg) {
    currentUser = Store.saveUserOverride(currentUser);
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
        if (target === 'json') syncJsonEditor();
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
    if (metaEl) metaEl.textContent = `${currentUser.email} · ${currentUser.companies.length} website${currentUser.companies.length === 1 ? '' : 's'} · Editable file: data/users/${currentUser.handle}.json`;
    if (tierBadge) {
      const cls = currentUser.tier === 'matriarch' ? 'pill pill-matriarch' : (currentUser.tier === 'dominant_hog' ? 'pill pill-dominant' : 'pill pill-subordinate');
      tierBadge.className = cls;
      tierBadge.textContent = `${tierInfo.name} · ${tierInfo.weight}× Weight`;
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
        renderLivePreviewAndEmbed();
      });
    });
  }

  function renderOfferingsRows(co) {
    const container = document.getElementById('offerings-list');
    if (!container) return;
    const offerings = Array.isArray(co.offerings) ? co.offerings : [];
    const maxAllowed = currentUser.tier === 'matriarch' ? 4 : (currentUser.tier === 'dominant_hog' ? 3 : 4);
    const tierHint = currentUser.tier === 'subordinate_hog'
      ? 'Subordinate Hog banners hide the showcase drawer, but you can pre-fill offerings now for your directory card & future upgrade.'
      : `Showing up to ${maxAllowed} Products & Services inside your hover/tap Showcase Drawer.`;

    const hintEl = document.getElementById('offerings-tier-hint');
    if (hintEl) hintEl.textContent = tierHint;

    if (!offerings.length) {
      container.innerHTML = `<p class="form-help">No offerings added yet. Click "+ Add Offering" to showcase up to 4 products or services.</p>`;
      return;
    }

    container.innerHTML = offerings.map((o, idx) => `
      <div class="offering-editor-row" data-off-idx="${idx}">
        <div class="form-grid">
          <div class="form-field">
            <label>Title #${idx + 1}</label>
            <input type="text" class="off-title" value="${esc(o.title)}" placeholder="e.g. Visual Template Kit" />
          </div>
          <div class="form-field">
            <label>Price / Badge</label>
            <input type="text" class="off-price" value="${esc(o.price)}" placeholder="e.g. $19/mo or Free" />
          </div>
          <div class="form-field">
            <label>Short Subtitle</label>
            <input type="text" class="off-sub" value="${esc(o.subtitle)}" placeholder="One punchy benefit" />
          </div>
          <div class="form-field">
            <label>Link URL</label>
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
    setVal('cfg-accent', cfg.accentColor || '#FF5A5F');
    setVal('cfg-bg', cfg.bgColor || '#FFF8E7');
    setVal('cfg-font', cfg.fontStyle || 'fredoka');
    setVal('cfg-excl-cats', (cfg.excludeCategories || []).join(', '));
    setVal('cfg-hide-paths', (cfg.hidePaths || []).join(', '));
    setVal('cfg-delay', cfg.delayMs || 0);
    setVal('cfg-scroll', cfg.scrollPx || 0);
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

  function saveCompanyForm(e) {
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
        position: getVal('cfg-position') || 'top',
        theme: getVal('cfg-theme') || 'auto',
        accentColor: getVal('cfg-accent') || '#FF5A5F',
        bgColor: getVal('cfg-bg') || '#FFF8E7',
        fontStyle: getVal('cfg-font') || 'fredoka',
        excludeCategories: getVal('cfg-excl-cats').split(',').map(s => s.trim()).filter(Boolean),
        excludeCompanies: co.bannerConfig?.excludeCompanies || [],
        hidePaths: getVal('cfg-hide-paths').split(',').map(s => s.trim()).filter(Boolean),
        delayMs: Number(getVal('cfg-delay')) || 0,
        scrollPx: Number(getVal('cfg-scroll')) || 0,
        announcement: getVal('cfg-announcement'),
        sponsorBarUrl: getVal('cfg-sponsor-bar')
      }
    });

    const idx = currentUser.companies.findIndex(c => c.id === co.id);
    if (idx >= 0) currentUser.companies[idx] = updated;
    selectedCompanyId = updated.id;
    persistUser(`Saved changes for "${updated.name}" to browser storage & synced your editable JSON file!`);
  }

  function renderLivePreviewAndEmbed() {
    const co = getSelectedCompany();
    const mount = document.getElementById('dash-live-preview');
    const codeEl = document.getElementById('dash-embed-code');
    if (!co) return;

    if (mount && Widget) {
      Widget.renderInto(mount, [{
        ...co,
        tier: currentUser.tier,
        ownerHandle: currentUser.handle,
        ownerName: currentUser.name
      }], {
        forceTier: currentUser.tier,
        theme: co.bannerConfig?.theme || 'auto',
        closable: false,
        silentStats: true,
        defaultDrawerOpen: false
      });
    }

    if (codeEl) {
      const publicBase = configData?.site?.publicBaseUrl || new URL('./', global.location.href).href;
      const scriptUrl = new URL('js/widget.js', publicBase).href;
      const cfg = co.bannerConfig || {};
      const snippet = `<script src="${scriptUrl}" data-company="${co.slug}" data-position="${cfg.position || 'top'}" data-theme="${cfg.theme || 'auto'}" defer></script>`;
      codeEl.textContent = snippet;
    }
  }

  /* ================= My Editable JSON File Panel ================= */
  function syncJsonEditor() {
    const ta = document.getElementById('editable-json-textarea');
    const fnameEl = document.getElementById('json-filename-label');
    if (fnameEl) fnameEl.textContent = `data/users/${currentUser.handle}.json`;
    if (ta) {
      ta.value = JSON.stringify(Store.cleanUserForExport(currentUser), null, 2);
    }
    validateJsonTextarea();
  }

  function validateJsonTextarea() {
    const ta = document.getElementById('editable-json-textarea');
    const status = document.getElementById('json-validation-status');
    if (!ta || !status) return { valid: false, doc: null };

    try {
      const parsed = JSON.parse(ta.value);
      const check = Store.validateUserSchema(parsed);
      if (check.valid) {
        status.className = 'alert alert-success';
        status.textContent = `Valid Sounder User JSON (schema v${parsed.schemaVersion || 1}) · ${parsed.companies.length} website(s) · Tier: ${parsed.tier}`;
        return { valid: true, doc: parsed };
      } else {
        status.className = 'alert alert-error';
        status.textContent = `Schema issues: ${check.errors.join(' | ')}`;
        return { valid: false, doc: null };
      }
    } catch (err) {
      status.className = 'alert alert-error';
      status.textContent = `JSON syntax error: ${err.message}`;
      return { valid: false, doc: null };
    }
  }

  function wireJsonFileActions() {
    const ta = document.getElementById('editable-json-textarea');
    const applyBtn = document.getElementById('btn-json-apply');
    const downloadBtn = document.getElementById('btn-json-download');
    const saveLocalBtn = document.getElementById('btn-json-save-fs');
    const importInput = document.getElementById('input-json-import');
    const resetBtn = document.getElementById('btn-json-reset');

    ta?.addEventListener('input', validateJsonTextarea);

    applyBtn?.addEventListener('click', () => {
      const res = validateJsonTextarea();
      if (!res.valid || !res.doc) {
        showToast('Fix the JSON validation errors before applying.', 'error');
        return;
      }
      currentUser = res.doc;
      selectedCompanyId = currentUser.companies[0]?.id || null;
      persistUser('Applied your edited JSON directly to your active profile!');
    });

    downloadBtn?.addEventListener('click', () => {
      const res = validateJsonTextarea();
      const docToSave = res.valid && res.doc ? res.doc : currentUser;
      const out = Store.downloadJsonFile(docToSave);
      showToast(`Downloaded ${out.filename} — commit it to data/users/ on GitHub Pages to publish globally!`, 'success');
    });

    saveLocalBtn?.addEventListener('click', async () => {
      const res = validateJsonTextarea();
      const docToSave = res.valid && res.doc ? res.doc : currentUser;
      const out = await Store.saveToLocalFile(docToSave);
      if (out.method === 'fs-api') {
        showToast(`Saved ${out.filename} directly to your local disk via File System Access API!`, 'success');
      } else if (out.method === 'download') {
        showToast(`Saved ${out.filename} via automatic browser download fallback!`, 'success');
      }
    });

    importInput?.addEventListener('change', async (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      try {
        const text = await file.text();
        const parsed = JSON.parse(text);
        const check = Store.validateUserSchema(parsed);
        if (!check.valid) {
          showToast(`Import rejected: ${check.errors.join(' | ')}`, 'error');
          return;
        }
        currentUser = parsed;
        selectedCompanyId = currentUser.companies[0]?.id || null;
        persistUser(`Imported ${file.name} (${parsed.companies.length} website(s)) and updated your dashboard!`);
      } catch (err) {
        showToast(`Could not parse imported JSON: ${err.message}`, 'error');
      } finally {
        importInput.value = '';
      }
    });

    resetBtn?.addEventListener('click', async () => {
      const restored = await Store.resetUserOverride(currentUser.handle);
      if (restored) {
        currentUser = restored;
        selectedCompanyId = currentUser.companies[0]?.id || null;
        syncAllViews();
        showToast(`Restored original data/users/${currentUser.handle}.json from static repo defaults.`, 'info');
      } else {
        showToast('This account was created locally and has no static repo default file to reset to.', 'warn');
      }
    });
  }

  /* ================= Billing Tab (PayPal One-Time + Monthly + Local Tier Preview) ================= */
  function renderBilling() {
    const dom = configData?.tiers?.dominant_hog || {};
    const mat = configData?.tiers?.matriarch || {};
    const setHref = (id, url) => { const el = document.getElementById(id); if (el && url) el.href = url; };

    setHref('dash-paypal-dom-sub', dom.paypalSubscriptionUrl);
    setHref('dash-paypal-dom-one', dom.paypalOneTimeUrl);
    setHref('dash-paypal-mat-sub', mat.paypalSubscriptionUrl);
    setHref('dash-paypal-mat-one', mat.paypalOneTimeUrl);

    document.querySelectorAll('[data-preview-tier]').forEach(btn => {
      const t = btn.getAttribute('data-preview-tier');
      btn.classList.toggle('btn-gold', currentUser.tier === t);
      btn.classList.toggle('btn-ghost', currentUser.tier !== t);
    });
  }

  /* ================= Local-Session Analytics Tab ================= */
  function renderAnalytics() {
    const stats = Store.getLocalStats();
    const setTxt = (id, v) => { const el = document.getElementById(id); if (el) el.textContent = v; };
    const imps = stats.totals.impressions || 0;
    const clicks = stats.totals.clicks || 0;
    const ctr = imps > 0 ? `${((clicks / imps) * 100).toFixed(1)}%` : '0.0%';

    setTxt('stat-impressions', imps);
    setTxt('stat-clicks', clicks);
    setTxt('stat-offerings', stats.totals.offeringClicks || 0);
    setTxt('stat-sponsors', stats.totals.sponsorClicks || 0);
    setTxt('stat-ctr', ctr);
    setTxt('stat-variants', `A: ${stats.variants.A || 0} · B: ${stats.variants.B || 0} · C: ${stats.variants.C || 0}`);

    const tbody = document.getElementById('analytics-table-body');
    if (tbody) {
      const entries = Object.entries(stats.byCompany || {});
      if (!entries.length) {
        tbody.innerHTML = `<tr><td colspan="6" style="padding:14px;text-align:center;font-weight:700;color:var(--ink-muted);">No local-session events recorded yet. Visit <a href="./demo-host.html">Demo Host</a> or click "Simulate Local Events" below!</td></tr>`;
      } else {
        tbody.innerHTML = entries.map(([slug, r]) => {
          const rowCtr = r.impressions > 0 ? `${((r.clicks / r.impressions) * 100).toFixed(1)}%` : '0.0%';
          return `
            <tr style="border-bottom:1.5px solid var(--ink);">
              <td style="padding:9px;font-weight:800;">${esc(r.name)} <small style="color:var(--ink-muted);">(${esc(slug)})</small></td>
              <td style="padding:9px;">${esc(r.tier)}</td>
              <td style="padding:9px;text-align:right;font-weight:800;">${r.impressions}</td>
              <td style="padding:9px;text-align:right;font-weight:800;">${r.clicks}</td>
              <td style="padding:9px;text-align:right;">${r.offeringClicks} / ${r.sponsorClicks}</td>
              <td style="padding:9px;text-align:right;font-weight:800;">${rowCtr}</td>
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
    renderLivePreviewAndEmbed();
    syncJsonEditor();
    renderBilling();
    renderAnalytics();
  }

  async function init() {
    configData = await Store.loadConfig();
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

    // Populate category dropdown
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
    wireJsonFileActions();

    document.getElementById('company-edit-form')?.addEventListener('submit', saveCompanyForm);

    document.getElementById('btn-add-company')?.addEventListener('click', () => {
      const idx = currentUser.companies.length + 1;
      const newCo = Store.normalizeCompany({
        id: `co_site_${Date.now().toString(36)}`,
        slug: `new-startup-${idx}`,
        name: `New Startup #${idx}`,
        url: `https://startup${idx}.demo`,
        logo: 'rocket.svg',
        category: 'Developer Tools',
        tagline: 'Fresh indie product joining the Sounder wild boar pack!',
        taglines: ['Fresh indie product joining the Sounder wild boar pack!'],
        ctaLabel: 'Check It Out',
        status: 'active'
      });
      currentUser.companies.push(newCo);
      selectedCompanyId = newCo.id;
      persistUser(`Added "${newCo.name}"! Customize its details below.`);
    });

    document.getElementById('btn-add-offering')?.addEventListener('click', () => {
      const co = getSelectedCompany();
      if (!co) return;
      co.offerings = readOfferingsFromForm();
      if (co.offerings.length >= 4) {
        showToast('Maximum 4 Products & Services offerings per company.', 'warn');
        return;
      }
      co.offerings.push({
        title: `New Offering ${co.offerings.length + 1}`,
        subtitle: 'Short value proposition',
        price: '$19/mo',
        url: co.url,
        tag: 'Product'
      });
      renderOfferingsRows(co);
    });

    document.getElementById('btn-toggle-pause')?.addEventListener('click', () => {
      const co = getSelectedCompany();
      if (!co) return;
      co.status = co.status === 'paused' ? 'active' : 'paused';
      persistUser(`"${co.name}" is now ${co.status}.`);
    });

    document.getElementById('btn-delete-company')?.addEventListener('click', () => {
      const co = getSelectedCompany();
      if (!co) return;
      currentUser.companies = currentUser.companies.filter(c => c.id !== co.id);
      selectedCompanyId = currentUser.companies[0]?.id || null;
      persistUser(`Removed "${co.name}" from your Sounder account.`);
    });

    document.getElementById('btn-copy-embed')?.addEventListener('click', async () => {
      const code = document.getElementById('dash-embed-code')?.textContent || '';
      try {
        await navigator.clipboard.writeText(code);
        showToast('Embed <script> copied to clipboard!', 'success');
      } catch {
        showToast('Select and copy the snippet box above.', 'info');
      }
    });

    document.querySelectorAll('[data-preview-tier]').forEach(btn => {
      btn.addEventListener('click', () => {
        const tier = btn.getAttribute('data-preview-tier');
        if (Store.VALID_TIERS.includes(tier)) {
          currentUser.tier = tier;
          persistUser(`Switched local tier preview to "${tier}" — check the live banner preview & your editable JSON!`);
        }
      });
    });

    document.getElementById('btn-export-stats-json')?.addEventListener('click', () => Store.exportLocalStatsJson());
    document.getElementById('btn-export-stats-csv')?.addEventListener('click', () => Store.exportLocalStatsCsv());
    document.getElementById('btn-clear-stats')?.addEventListener('click', () => {
      Store.clearLocalStats();
      renderAnalytics();
      showToast('Cleared host-local interaction stats.', 'info');
    });
    document.getElementById('btn-sim-stats')?.addEventListener('click', () => {
      const co = getSelectedCompany() || { slug: 'pinecone-mail', name: 'Pinecone Mail' };
      const variants = ['A', 'B', 'C'];
      for (let i = 0; i < 12; i++) {
        Store.recordLocalEvent({ type: 'impression', companySlug: co.slug, companyName: co.name, tier: currentUser.tier, variant: variants[i % 3] });
      }
      Store.recordLocalEvent({ type: 'click', companySlug: co.slug, companyName: co.name, tier: currentUser.tier, variant: 'A' });
      Store.recordLocalEvent({ type: 'click', companySlug: co.slug, companyName: co.name, tier: currentUser.tier, variant: 'B' });
      Store.recordLocalEvent({ type: 'offering_click', companySlug: co.slug, companyName: co.name, tier: currentUser.tier, variant: 'A', target: 'SMTP & REST Relay' });
      Store.recordLocalEvent({ type: 'sponsor_click', companySlug: co.slug, companyName: co.name, tier: currentUser.tier, variant: 'A', target: 'Timber Cloud' });
      renderAnalytics();
      showToast('Recorded sample host-local interaction events into localStorage!', 'success');
    });

    document.getElementById('btn-logout')?.addEventListener('click', () => {
      Store.clearSession();
      global.location.href = './login.html';
    });

    syncAllViews();
  }

  document.addEventListener('DOMContentLoaded', init);
})(window);
