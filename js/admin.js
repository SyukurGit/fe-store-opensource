// Digimest Admin Panel Controller v6.5.0
// Clean ES6+ modular architecture — UTF-8, zero globals leak, delegated events, deterministic sorting & zero-jump pagination

(function () {
  'use strict';

  const TOKEN_KEYS = ['digimest_admin_token', 'Digimest_admin_token', 'storeku_admin_token'];
  const BALANCE_CACHE_KEY = 'digimest_admin_balances';
  const BALANCE_CACHE_TTL_MS = 60 * 1000;
  const ADMIN_FALLBACK_LOGO = '/logo/digimest_icon.png';

  let toastTimer = null;
  let activePageRefresh = null;
  let lastStatsFetchAt = 0;
  let redirectingToLogin = false;

  // =========================================================================
  // 1. AUTH & NETWORK HELPERS
  // =========================================================================

  function getToken() {
    for (let i = 0; i < TOKEN_KEYS.length; i += 1) {
      const val = localStorage.getItem(TOKEN_KEYS[i]);
      if (val) return val;
    }
    return '';
  }

  function clearAdminSession() {
    TOKEN_KEYS.forEach((k) => {
      try {
        localStorage.removeItem(k);
      } catch (_) {}
    });
    try {
      sessionStorage.removeItem(BALANCE_CACHE_KEY);
    } catch (_) {}
  }

  function redirectToLogin() {
    if (redirectingToLogin) return;
    clearAdminSession();
    if (!window.location.pathname.includes('/admin/login')) {
      redirectingToLogin = true;
      window.location.href = '/admin/login';
    }
  }

  function apiUrl(path) {
    if (typeof window.digimestApi === 'function') {
      return window.digimestApi(path);
    }
    return path;
  }

  async function adminFetch(path, options = {}) {
    const token = getToken();
    if (!token) {
      redirectToLogin();
      return null;
    }

    const headers = Object.assign({}, options.headers || {});
    headers['Authorization'] = `Bearer ${token}`;

    const isFormData = typeof FormData !== 'undefined' && options.body instanceof FormData;
    if (isFormData) {
      delete headers['Content-Type'];
    }

    const res = await fetch(apiUrl(path), Object.assign({}, options, { headers }));
    if (res.status === 401) {
      redirectToLogin();
      return null;
    }
    return res;
  }

  async function parseApiJson(res) {
    const text = await res.text();
    try {
      return JSON.parse(text);
    } catch (_) {
      return {
        success: false,
        error:
          res.status === 404
            ? 'Endpoint Freeze API belum ada di server API (HTTP 404). Pastikan backend sudah di-update atau terhubung ke server lokal.'
            : `Server mengembalikan respons non-JSON (HTTP ${res.status}).`,
      };
    }
  }

  window.adminFetch = adminFetch;

  // =========================================================================
  // 2. ESCAPING, FORMATTING, TOAST, MODAL & SCROLL/SORT HELPERS
  // =========================================================================

  function escapeHtml(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function escapeAttr(str) {
    return escapeHtml(str);
  }

  function safeLogoUrl(url, fallback = ADMIN_FALLBACK_LOGO) {
    const clean = String(url || '').trim();
    if (!clean) return fallback;
    const lower = clean.toLowerCase();
    if (
      lower.startsWith('javascript:') ||
      lower.includes('via.placeholder.com') ||
      lower.includes('/icons/package.svg')
    ) {
      return fallback;
    }
    return clean;
  }

  function formatIDR(amount) {
    const num = Math.round(Number(amount) || 0);
    return `Rp ${num.toLocaleString('id-ID')}`;
  }

  function formatUSD(amount) {
    const num = Number(amount) || 0;
    return `$${num.toFixed(2)}`;
  }

  function formatDateWIB(iso, withSeconds = false) {
    if (!iso) return '-';
    const d = typeof iso === 'number' ? new Date(iso * 1000) : new Date(iso);
    if (Number.isNaN(d.getTime())) return '-';
    try {
      return d.toLocaleString('id-ID', {
        timeZone: 'Asia/Jakarta',
        day: '2-digit',
        month: 'short',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
        second: withSeconds ? '2-digit' : undefined,
        hour12: false,
      }) + ' WIB';
    } catch (_) {
      return d.toISOString();
    }
  }

  function formatShortTimeWIB(iso) {
    if (!iso) return '-';
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '-';
    try {
      return d.toLocaleTimeString('id-ID', {
        timeZone: 'Asia/Jakarta',
        hour: '2-digit',
        minute: '2-digit',
        hour12: false,
      }) + ' WIB';
    } catch (_) {
      return '-';
    }
  }

  function showToast(msg, type = 'success') {
    const el = document.getElementById('toast');
    if (!el) return;
    if (toastTimer) {
      clearTimeout(toastTimer);
      toastTimer = null;
    }
    const validTypes = ['success', 'error', 'warning', 'info'];
    const safeType = validTypes.includes(type) ? type : 'success';
    el.className = `toast-notice toast-${safeType} show`;
    el.textContent = String(msg || '');
    toastTimer = setTimeout(() => {
      el.classList.remove('show');
    }, 3400);
  }

  window.showToast = showToast;

  async function copyToClipboard(text, successMsg = 'Berhasil disalin ke clipboard') {
    const val = String(text ?? '');
    if (!val) return;
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(val);
        showToast(successMsg, 'info');
        return;
      }
    } catch (_) {}

    const ta = document.createElement('textarea');
    ta.value = val;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    try {
      document.execCommand('copy');
      showToast(successMsg, 'info');
    } catch (_) {
      showToast('Gagal menyalin teks secara otomatis', 'warning');
    }
    document.body.removeChild(ta);
  }

  // Non-blocking 2-step arming for destructive buttons (no native confirm/alert)
  function armConfirm(btn, armText, timeoutMs = 4000) {
    if (!btn) return false;
    if (btn.dataset.armed === '1') {
      if (btn._armTimer) clearTimeout(btn._armTimer);
      btn.dataset.armed = '0';
      if (btn.dataset.origLabel) {
        btn.textContent = btn.dataset.origLabel;
      }
      return true;
    }
    btn.dataset.armed = '1';
    btn.dataset.origLabel = btn.textContent;
    btn.textContent = armText;
    btn._armTimer = setTimeout(() => {
      btn.dataset.armed = '0';
      if (btn.dataset.origLabel) {
        btn.textContent = btn.dataset.origLabel;
      }
    }, timeoutMs);
    return false;
  }

  function resetArmState(btn) {
    if (!btn) return;
    if (btn._armTimer) clearTimeout(btn._armTimer);
    btn.dataset.armed = '0';
    if (btn.dataset.origLabel) {
      btn.textContent = btn.dataset.origLabel;
    }
  }

  function openModal(modalEl) {
    if (!modalEl) return;
    if (modalEl.id === 'announcementTestModal') {
      modalEl.style.display = 'flex';
    }
    modalEl.classList.add('open');
    document.body.style.overflow = 'hidden';
  }

  function closeModal(modalEl) {
    if (!modalEl) return;
    modalEl.classList.remove('open');
    if (modalEl.id === 'announcementTestModal') {
      modalEl.style.display = 'none';
    }
    const stillOpen = document.querySelector('.modal-overlay.open');
    if (!stillOpen) {
      document.body.style.overflow = '';
    }
  }

  function setupGlobalModalDismiss() {
    document.addEventListener('click', (e) => {
      const overlay = e.target && e.target.classList && e.target.classList.contains('modal-overlay')
        ? e.target
        : null;
      if (overlay && overlay.classList.contains('open')) {
        closeModal(overlay);
      }
    });

    document.addEventListener('keydown', (e) => {
      if (e.key !== 'Escape') return;
      const openModals = Array.from(document.querySelectorAll('.modal-overlay.open'));
      if (openModals.length > 0) {
        closeModal(openModals[openModals.length - 1]);
        return;
      }
      const sidebar = document.getElementById('adminSidebar');
      const drawerOverlay = document.getElementById('adminDrawerOverlay');
      if (sidebar && sidebar.classList.contains('open')) {
        sidebar.classList.remove('open');
        if (drawerOverlay) drawerOverlay.classList.remove('active');
        document.body.style.overflow = '';
      }
    });
  }

  function stableCompareText(a, b) {
    return String(a || '').toLowerCase().localeCompare(String(b || '').toLowerCase(), 'id', {
      sensitivity: 'base',
      numeric: true,
    });
  }

  function sortItemsByMode(list, mode, accessors) {
    const arr = Array.isArray(list) ? list.slice() : [];
    const getName = accessors.getName || ((x) => x.name || '');
    const getKey = accessors.getKey || ((x) => x.slug || x.id || '');
    const getPrice = accessors.getPrice || ((x) => Number(x.price_idr) || 0);
    const getStock = accessors.getStock || ((x) => Number(x.stock) || 0);
    const isCustom = accessors.isCustom || ((x) => Boolean(x.is_customized));
    const isPending = accessors.isPending || ((x) => !x.is_translated);

    arr.sort((a, b) => {
      let diff = 0;
      switch (mode) {
        case 'name-desc':
          diff = stableCompareText(getName(b), getName(a));
          break;
        case 'price-asc':
          diff = getPrice(a) - getPrice(b);
          break;
        case 'price-desc':
          diff = getPrice(b) - getPrice(a);
          break;
        case 'stock-asc':
          diff = getStock(a) - getStock(b);
          break;
        case 'stock-desc':
        case 'keys-desc':
          diff = getStock(b) - getStock(a);
          break;
        case 'keys-asc':
          diff = getStock(a) - getStock(b);
          break;
        case 'custom-first':
          diff = (isCustom(b) ? 1 : 0) - (isCustom(a) ? 1 : 0);
          break;
        case 'pending-first':
          diff = (isPending(b) ? 1 : 0) - (isPending(a) ? 1 : 0);
          break;
        case 'name-asc':
        default:
          diff = stableCompareText(getName(a), getName(b));
          break;
      }
      if (diff !== 0) return diff;
      const nameDiff = stableCompareText(getName(a), getName(b));
      if (nameDiff !== 0) return nameDiff;
      return stableCompareText(getKey(a), getKey(b));
    });
    return arr;
  }

  function paginateList(items, page, perPage) {
    const list = Array.isArray(items) ? items : [];
    const total = list.length;
    const size = Math.max(1, Number(perPage) || 25);
    const totalPages = Math.max(1, Math.ceil(total / size));
    const safePage = Math.min(Math.max(1, Number(page) || 1), totalPages);
    const startIdx = total === 0 ? 0 : (safePage - 1) * size;
    const slice = list.slice(startIdx, startIdx + size);
    return {
      slice,
      page: safePage,
      perPage: size,
      total,
      totalPages,
      startIdx,
      endIdx: Math.min(startIdx + slice.length, total),
    };
  }

  function renderPaginationBar(container, pageInfo, totalItems, onUpdate, options = {}) {
    if (!container) return;
    const total = Number(totalItems ?? pageInfo.total) || 0;
    if (total === 0) {
      container.innerHTML = '';
      return;
    }

    const size = Math.max(1, Number(pageInfo.perPage) || 25);
    const totalPages = Math.max(1, Math.ceil(total / size));
    const page = Math.min(Math.max(1, Number(pageInfo.page) || 1), totalPages);
    const startIdx = (page - 1) * size + 1;
    const endIdx = Math.min(page * size, total);
    const perPageOptions = options.perPageOptions || [25, 50, 100];

    const optsHtml = perPageOptions
      .map((val) => `<option value="${val}"${val === size ? ' selected' : ''}>${val}</option>`)
      .join('');

    container.className = 'admin-pagination';
    container.innerHTML = `
      <div class="admin-pagination-info">
        Menampilkan <strong>${startIdx}–${endIdx}</strong> dari <strong>${total}</strong> data
      </div>
      <div class="admin-pagination-controls">
        ${
          perPageOptions.length > 1
            ? `<label style="display:inline-flex;align-items:center;gap:6px;font-size:0.78rem;color:var(--text-muted);margin-right:4px;">
                <span>Baris:</span>
                <select class="admin-page-select" data-pg-size aria-label="Baris per halaman">${optsHtml}</select>
              </label>`
            : ''
        }
        <button type="button" class="btn-nav" data-pg-act="prev" ${page <= 1 ? 'disabled' : ''}>‹ Sebelumnya</button>
        <span class="admin-page-indicator">Hal ${page} / ${totalPages}</span>
        <button type="button" class="btn-nav" data-pg-act="next" ${page >= totalPages ? 'disabled' : ''}>Berikutnya ›</button>
      </div>
    `;

    const prevBtn = container.querySelector('[data-pg-act="prev"]');
    const nextBtn = container.querySelector('[data-pg-act="next"]');
    const sizeSelect = container.querySelector('[data-pg-size]');

    if (prevBtn) {
      prevBtn.addEventListener('click', () => {
        if (page > 1) onUpdate({ page: page - 1, perPage: size });
      });
    }
    if (nextBtn) {
      nextBtn.addEventListener('click', () => {
        if (page < totalPages) onUpdate({ page: page + 1, perPage: size });
      });
    }
    if (sizeSelect) {
      sizeSelect.addEventListener('change', () => {
        const nextSize = parseInt(sizeSelect.value, 10) || 25;
        onUpdate({ page: 1, perPage: nextSize });
      });
    }
  }

  function restoreScrollAndFocusRow(tbody, focusKey, savedScrollY) {
    requestAnimationFrame(() => {
      if (typeof savedScrollY === 'number' && !Number.isNaN(savedScrollY)) {
        window.scrollTo(0, savedScrollY);
      }
      if (!tbody || !focusKey) return;
      const rows = Array.from(tbody.querySelectorAll('tr[data-row-key]'));
      const row = rows.find((r) => r.getAttribute('data-row-key') === String(focusKey));
      if (!row) return;

      const rect = row.getBoundingClientRect();
      if (rect.top < 76 || rect.bottom > window.innerHeight - 24) {
        row.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      }
      row.classList.remove('row-just-saved');
      void row.offsetWidth;
      row.classList.add('row-just-saved');
      setTimeout(() => row.classList.remove('row-just-saved'), 1950);
    });
  }

  function registerPageRefresh(fn) {
    activePageRefresh = fn;
  }

  // =========================================================================
  // 3. APP SHELL NAVIGATION, LIVE TOPBAR BALANCES & CONNECTION CHECKS
  // =========================================================================

  function hydrateTopbarBalances(dcBalance, silvexBalance) {
    const dcTop = document.getElementById('statDcBalanceTop');
    const silTop = document.getElementById('statSilvexBalanceTop');
    if (dcTop && dcBalance !== undefined && dcBalance !== null) {
      dcTop.textContent = formatUSD(dcBalance);
    }
    if (silTop && silvexBalance !== undefined && silvexBalance !== null) {
      silTop.textContent = formatUSD(silvexBalance);
    }
    const silCard = document.getElementById('cntSilvexBalance');
    if (silCard && silvexBalance !== undefined && silvexBalance !== null) {
      silCard.textContent = formatUSD(silvexBalance);
    }
    try {
      sessionStorage.setItem(
        BALANCE_CACHE_KEY,
        JSON.stringify({
          dc: Number(dcBalance) || 0,
          silvex: Number(silvexBalance) || 0,
          ts: Date.now(),
        })
      );
    } catch (_) {}
  }

  function restoreCachedTopbarBalances() {
    try {
      const raw = sessionStorage.getItem(BALANCE_CACHE_KEY);
      if (!raw) return false;
      const parsed = JSON.parse(raw);
      if (!parsed || Date.now() - (parsed.ts || 0) > BALANCE_CACHE_TTL_MS) return false;
      const dcTop = document.getElementById('statDcBalanceTop');
      const silTop = document.getElementById('statSilvexBalanceTop');
      const silCard = document.getElementById('cntSilvexBalance');
      if (dcTop && parsed.dc !== undefined) dcTop.textContent = formatUSD(parsed.dc);
      if (silTop && parsed.silvex !== undefined) silTop.textContent = formatUSD(parsed.silvex);
      if (silCard && parsed.silvex !== undefined) silCard.textContent = formatUSD(parsed.silvex);
      return true;
    } catch (_) {
      return false;
    }
  }

  async function loadLastLoginTopbar() {
    const el = document.getElementById('topbarLastLoginLoc');
    if (!el) return;
    try {
      const res = await adminFetch('/api/admin/last-login');
      if (!res) return;
      const json = await res.json();
      if (!json.success || !json.data) return;
      const info = json.data.last_login || json.data.current_login;
      if (!info) return;
      const ip = info.ip_address || '-';
      const loc = info.location || '';
      const timeStr = info.login_at ? formatShortTimeWIB(info.login_at) : '';
      el.textContent = `Sesi: ${ip}${loc ? ` (${loc})` : ''}${timeStr ? ` · ${timeStr}` : ''}`;
    } catch (_) {
      el.textContent = 'Sesi admin aktif';
    }
  }

  async function loadStats({ force = false } = {}) {
    if (!getToken()) return;
    if (!force) {
      restoreCachedTopbarBalances();
    }
    if (!force && Date.now() - lastStatsFetchAt < 8000) return;
    lastStatsFetchAt = Date.now();

    try {
      const res = await adminFetch('/api/admin/stats');
      if (!res) return;
      const json = await res.json();
      if (!json.success || !json.data) return;
      const d = json.data;

      hydrateTopbarBalances(d.digitalcore_balance, d.silvex_balance);

      const revEl = document.getElementById('statRevenue');
      if (revEl) revEl.textContent = formatIDR(d.total_revenue_idr);
      const paidEl = document.getElementById('statPaidCount');
      if (paidEl) paidEl.textContent = String(Number(d.paid_orders) || 0);

      const dcBalEl = document.getElementById('statDcBalance');
      if (dcBalEl) dcBalEl.textContent = formatUSD(d.digitalcore_balance);
      const dcOrdEl = document.getElementById('statDcOrders');
      if (dcOrdEl) {
        dcOrdEl.textContent = d.digitalcore_connected
          ? `${d.digitalcore_orders || '0'} (Online)`
          : `Offline (${d.digitalcore_error || 'tidak terhubung'})`;
      }

      const silBalEl = document.getElementById('statSilvexBalance');
      if (silBalEl) silBalEl.textContent = formatUSD(d.silvex_balance);
      const silStatEl = document.getElementById('statSilvexStatus');
      if (silStatEl) {
        silStatEl.textContent = d.silvex_connected
          ? 'Online · Aktif'
          : `Offline (${d.silvex_error || 'periksa konfigurasi'})`;
      }

      const todayRevEl = document.getElementById('statTodayRevenue');
      if (todayRevEl) todayRevEl.textContent = formatIDR(d.today_revenue_idr);
      const todayOrdEl = document.getElementById('statTodayOrders');
      if (todayOrdEl) todayOrdEl.textContent = String(Number(d.today_orders) || 0);

      const pendEl = document.getElementById('statPendingCount');
      if (pendEl) pendEl.textContent = String(Number(d.pending_orders) || 0);
      const failEl = document.getElementById('statFailedCount');
      if (failEl) failEl.textContent = String(Number(d.failed_orders) || 0);

      const statusBadge = document.getElementById('apiStatusBadge');
      if (statusBadge) {
        if (d.digitalcore_connected || d.silvex_connected) {
          statusBadge.className = 'badge badge-stock';
          statusBadge.textContent = '● Upstream Terhubung';
        } else {
          statusBadge.className = 'badge badge-sold';
          statusBadge.textContent = '● Periksa Koneksi API';
        }
      }
    } catch (_) {}
  }

  function renderConnectionModal(title, json) {
    const modal = document.getElementById('dcCheckModal');
    const titleEl = document.getElementById('dcModalTitle');
    const bodyEl = document.getElementById('dcModalBody');
    if (!modal || !bodyEl) return;

    if (titleEl) titleEl.textContent = title;
    const d = (json && json.data) || {};
    const ok = Boolean(json && json.success && d.success !== false);
    const statusPill = ok
      ? '<span class="status-pill paid">● Terhubung</span>'
      : '<span class="status-pill failed">● Gagal Terhubung</span>';

    bodyEl.innerHTML = `
      <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;padding:12px;border-radius:10px;background:rgba(255,255,255,0.03);border:1px solid var(--admin-border);margin-bottom:12px;">
        <span style="color:#94a3b8;font-size:0.82rem;">Status Koneksi</span>
        ${statusPill}
      </div>
      <div style="display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px;margin-bottom:12px;">
        <div style="background:rgba(255,255,255,0.025);border:1px solid var(--admin-border);border-radius:8px;padding:10px;">
          <div style="font-size:0.72rem;color:var(--text-muted);">Saldo Upstream</div>
          <div class="mono-code" style="font-size:1.1rem;font-weight:700;color:#34d399;">${formatUSD(d.balance)}</div>
        </div>
        <div style="background:rgba(255,255,255,0.025);border:1px solid var(--admin-border);border-radius:8px;padding:10px;">
          <div style="font-size:0.72rem;color:var(--text-muted);">HTTP Status / Orders</div>
          <div class="mono-code" style="font-size:1.05rem;font-weight:700;color:#93c5fd;">${d.http_status || '-'} ${d.total_orders ? `· ${escapeHtml(d.total_orders)}` : ''}</div>
        </div>
      </div>
      <div style="font-size:0.8rem;color:#cbd5e1;line-height:1.55;">
        <div><strong>Endpoint:</strong> <span class="mono-code">${escapeHtml(d.base_url || '-')}</span></div>
        <div><strong>API Key:</strong> <span class="mono-code">${escapeHtml(d.api_key_masked || '***')}</span></div>
        <div><strong>Pesan:</strong> ${escapeHtml(d.message || json?.error || '-')}</div>
      </div>
    `;
    openModal(modal);
  }

  async function runProviderConnectionCheck(provider) {
    const isSilvex = provider === 'SILVEX';
    const endpoint = isSilvex ? '/api/admin/silvex/check' : '/api/admin/digitalcore/check';
    const title = isSilvex ? '🤖 Hasil Cek Koneksi Silvex AI' : '⚡ Hasil Cek Koneksi DigitalCore API';

    const modal = document.getElementById('dcCheckModal');
    const titleEl = document.getElementById('dcModalTitle');
    const bodyEl = document.getElementById('dcModalBody');
    if (modal && bodyEl) {
      if (titleEl) titleEl.textContent = title;
      bodyEl.innerHTML = '<div style="padding:1.25rem;text-align:center;color:#94a3b8;">Memeriksa koneksi ke API upstream...</div>';
      openModal(modal);
    }

    try {
      const res = await adminFetch(endpoint);
      if (!res) return;
      const json = await res.json();
      renderConnectionModal(title, json);
      const d = json.data || {};
      if (json.success && d.balance !== undefined) {
        if (isSilvex) {
          const silTop = document.getElementById('statSilvexBalanceTop');
          const silBal = document.getElementById('statSilvexBalance');
          const silCard = document.getElementById('cntSilvexBalance');
          const silSetting = document.getElementById('settingsSilvexStatus');
          if (silTop) silTop.textContent = formatUSD(d.balance);
          if (silBal) silBal.textContent = formatUSD(d.balance);
          if (silCard) silCard.textContent = formatUSD(d.balance);
          if (silSetting) silSetting.textContent = `● Terhubung (${formatUSD(d.balance)})`;
        } else {
          const dcTop = document.getElementById('statDcBalanceTop');
          const dcBal = document.getElementById('statDcBalance');
          const dcSetting = document.getElementById('settingsDcStatus');
          if (dcTop) dcTop.textContent = formatUSD(d.balance);
          if (dcBal) dcBal.textContent = formatUSD(d.balance);
          if (dcSetting) dcSetting.textContent = `● Terhubung (${formatUSD(d.balance)})`;
        }
      }
    } catch (err) {
      if (modal && bodyEl) {
        bodyEl.innerHTML = `<div style="color:#f87171;">Gagal mengecek koneksi: ${escapeHtml(err.message)}</div>`;
      } else {
        showToast('Gagal mengecek koneksi: ' + err.message, 'error');
      }
    }
  }

  function setupAppShellNavigation() {
    const sidebar = document.getElementById('adminSidebar');
    const overlay = document.getElementById('adminDrawerOverlay');
    const hamburger = document.getElementById('adminHamburgerBtn');
    const bottomMenuBtn = document.getElementById('btnBottomNavMenu');

    function toggleDrawer(forceState) {
      if (!sidebar || !overlay) return;
      const willOpen = typeof forceState === 'boolean' ? forceState : !sidebar.classList.contains('open');
      sidebar.classList.toggle('open', willOpen);
      overlay.classList.toggle('active', willOpen);
      document.body.style.overflow = willOpen ? 'hidden' : '';
    }

    if (hamburger) hamburger.addEventListener('click', () => toggleDrawer());
    if (bottomMenuBtn) bottomMenuBtn.addEventListener('click', () => toggleDrawer());
    if (overlay) overlay.addEventListener('click', () => toggleDrawer(false));

    // Highlight mobile bottom nav accurately
    const path = window.location.pathname.replace(/\/+$/, '') || '/admin';
    document.querySelectorAll('.admin-bottom-nav .bottom-nav-item[href]').forEach((item) => {
      const href = (item.getAttribute('href') || '').replace(/\/+$/, '');
      const isCatalog =
        href === '/admin/products' &&
        ['/admin/products', '/admin/silvex-products', '/admin/custom-products', '/admin/reviews', '/admin/translations'].includes(path);
      const isMatch = href === path || isCatalog;
      item.classList.toggle('active', isMatch);
    });

    // Logout buttons
    ['btnLogout', 'btnLogoutSidebar'].forEach((id) => {
      const btn = document.getElementById(id);
      if (btn) {
        btn.addEventListener('click', () => {
          redirectToLogin();
        });
      }
    });

    // Global refresh button
    const refreshBtn = document.getElementById('btnRefreshStats');
    if (refreshBtn) {
      refreshBtn.addEventListener('click', async () => {
        refreshBtn.disabled = true;
        try {
          await loadStats({ force: true });
          if (typeof activePageRefresh === 'function') {
            await activePageRefresh();
          }
          window.dispatchEvent(new CustomEvent('admin:refresh'));
          showToast('Data panel berhasil diperbarui', 'info');
        } finally {
          refreshBtn.disabled = false;
        }
      });
    }

    // Connection checks & modal close buttons
    ['btnCheckDcTop', 'btnCheckDcCard', 'btnCheckDcSettings'].forEach((id) => {
      const btn = document.getElementById(id);
      if (btn) btn.addEventListener('click', () => runProviderConnectionCheck('DIGITALCORE'));
    });

    ['btnCheckSilvexTop', 'btnCheckSilvexCard', 'btnCheckSilvexPage', 'btnCheckSilvexSettings'].forEach((id) => {
      const btn = document.getElementById(id);
      if (btn) btn.addEventListener('click', () => runProviderConnectionCheck('SILVEX'));
    });

    ['closeDcModalBtn', 'closeDcModalBtn2'].forEach((id) => {
      const btn = document.getElementById(id);
      if (btn) btn.addEventListener('click', () => closeModal(document.getElementById('dcCheckModal')));
    });

    loadLastLoginTopbar();
    loadStats({ force: false });
  }

  // =========================================================================
  // 4. SHARED UPSTREAM PRODUCT CONTROLLER (DIGITALCORE & SILVEX AI)
  // =========================================================================

  function makeSvgMonogram(bg, fg, text) {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 40"><rect width="40" height="40" rx="10" fill="${bg}"/><text x="50%" y="54%" dominant-baseline="middle" text-anchor="middle" fill="${fg}" font-family="system-ui,sans-serif" font-weight="800" font-size="14">${text}</text></svg>`;
    return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  }

  const SILVEX_LOGO_PRESETS = [
    { label: 'Digimest Petak', url: '/logo/digimest_petak.png' },
    { label: 'Digimest Icon', url: '/logo/digimest_icon.png' },
    { label: 'OpenAI / ChatGPT', url: makeSvgMonogram('#10a37f', '#ffffff', 'AI') },
    { label: 'Claude AI', url: makeSvgMonogram('#d97757', '#ffffff', 'CL') },
    { label: 'Gemini AI', url: makeSvgMonogram('#4f46e5', '#ffffff', 'GM') },
    { label: 'Cursor IDE', url: makeSvgMonogram('#0f172a', '#38bdf8', 'CR') },
    { label: 'Perplexity', url: makeSvgMonogram('#0d9488', '#ffffff', 'PX') },
    { label: 'Midjourney', url: makeSvgMonogram('#1e293b', '#f8fafc', 'MJ') },
    { label: 'Copilot', url: makeSvgMonogram('#2563eb', '#ffffff', 'CP') },
    { label: 'DeepSeek', url: makeSvgMonogram('#3b82f6', '#ffffff', 'DS') },
    { label: 'ElevenLabs', url: makeSvgMonogram('#18181b', '#facc15', '11') },
    { label: 'Grok xAI', url: makeSvgMonogram('#09090b', '#e4e4e7', 'GK') },
  ];

  function initUpstreamCatalogController(cfg) {
    const tbody = document.getElementById(cfg.tbodyId);
    if (!tbody) return false;

    const searchInput = document.getElementById(cfg.searchId);
    const sortSelect = document.getElementById(cfg.sortId);
    const paginationEl = document.getElementById(cfg.paginationId);
    const filterButtons = Array.from(document.querySelectorAll(`[${cfg.filterAttr}]`));
    const modal = document.getElementById(cfg.modalId);

    const isSilvex = cfg.tbodyId === 'adminSilvexTableBody';
    const providerId = cfg.providerId || (isSilvex ? 'SILVEX' : 'DIGITALCORE');
    const freezeIds = cfg.freezeIds || (isSilvex
      ? {
          banner: 'silvexFreezeBanner',
          desc: 'silvexFreezeDesc',
          badge: 'silvexFreezeBadge',
          approveAllBtn: 'btnApproveAllSilvexPending',
          toggleBtn: 'btnToggleSilvexFreeze',
          pendingBadge: 'cntPendingSilvexBadge',
        }
      : {
          banner: 'dcFreezeBanner',
          desc: 'dcFreezeDesc',
          badge: 'dcFreezeBadge',
          approveAllBtn: 'btnApproveAllDcPending',
          toggleBtn: 'btnToggleDcFreeze',
          pendingBadge: 'cntPendingDcBadge',
        });

    const state = {
      all: [],
      filtered: [],
      filter: 'ALL',
      sort: 'name-asc',
      page: 1,
      perPage: 25,
      editingSlug: null,
      presetsRendered: false,
      freezeEnabled: false,
      pendingCount: 0,
    };

    function renderFreezeBanner() {
      const banner = document.getElementById(freezeIds.banner);
      const badge = document.getElementById(freezeIds.badge);
      const desc = document.getElementById(freezeIds.desc);
      const toggleBtn = document.getElementById(freezeIds.toggleBtn);
      const approveAllBtn = document.getElementById(freezeIds.approveAllBtn);
      const pendingBadge = document.getElementById(freezeIds.pendingBadge);

      const pendingCount = Number(state.pendingCount) || 0;
      if (pendingBadge) {
        pendingBadge.textContent = `(${pendingCount})`;
      }
      if (banner) {
        banner.classList.toggle('is-frozen', Boolean(state.freezeEnabled));
      }
      if (badge) {
        badge.className = state.freezeEnabled ? 'status-pill frozen' : 'status-pill muted';
        badge.textContent = state.freezeEnabled ? '❄️ FROZEN' : '○ Nonaktif';
      }
      if (desc) {
        const providerLabel = isSilvex ? 'Silvex AI' : 'DigitalCore';
        if (state.freezeEnabled) {
          desc.textContent = pendingCount > 0
            ? `Freeze API aktif — produk baru dari ${providerLabel} otomatis ditahan. Saat ini ada ${pendingCount} produk menunggu izin sebelum tampil ke pembeli.`
            : `Freeze API aktif — hanya produk berizin yang tampil di toko. Produk baru dari ${providerLabel} akan masuk daftar Menunggu Izin.`;
        } else {
          desc.textContent = `Freeze API nonaktif — produk baru dari ${providerLabel} otomatis tampil sesuai status aktif dan stok upstream.`;
        }
      }
      if (toggleBtn) {
        toggleBtn.classList.toggle('is-frozen', Boolean(state.freezeEnabled));
        toggleBtn.textContent = state.freezeEnabled ? '🔓 Nonaktifkan Freeze' : '❄️ Aktifkan Freeze API';
      }
      if (approveAllBtn) {
        resetArmState(approveAllBtn);
        approveAllBtn.hidden = pendingCount <= 0;
        approveAllBtn.textContent = `✅ Izinkan Semua (${pendingCount})`;
      }
    }

    function isCustomStockActive(p) {
      if (!cfg.smartSilvexStock) {
        return p.custom_stock !== undefined && p.custom_stock !== null && Number(p.custom_stock) >= 0;
      }
      const backendSupportsMinusOne = state.all.some((x) => Number(x.custom_stock) === -1);
      if (backendSupportsMinusOne) {
        return p.custom_stock !== undefined && p.custom_stock !== null && Number(p.custom_stock) >= 0;
      }
      return Boolean(p.is_customized && Number(p.custom_stock) >= 0 && Number(p.custom_stock) !== Number(p.original_stock));
    }

    function updateCounters() {
      const total = state.all.length;
      const activeCount = state.all.filter((p) => p.is_active).length;
      const hiddenCount = state.all.filter((p) => !p.is_active).length;
      const customCount = state.all.filter((p) => p.is_customized).length;

      if (cfg.badgeTotalId) {
        const b = document.getElementById(cfg.badgeTotalId);
        if (b) b.textContent = `${total} Produk`;
      }
      const elTotal = document.getElementById(cfg.cntTotalId);
      const elActive = document.getElementById(cfg.cntActiveId);
      const elHidden = document.getElementById(cfg.cntHiddenId);
      const elCustom = cfg.cntCustomId ? document.getElementById(cfg.cntCustomId) : null;
      if (elTotal) elTotal.textContent = String(total);
      if (elActive) elActive.textContent = String(activeCount);
      if (elHidden) elHidden.textContent = String(hiddenCount);
      if (elCustom) elCustom.textContent = String(customCount);
    }

    function applyFilterAndRender({ resetPage = false, focusKey = null, savedScrollY = null } = {}) {
      const q = (searchInput ? searchInput.value : '').trim().toLowerCase();
      let list = state.all.filter((p) => {
        if (state.filter === 'ACTIVE' && !p.is_active) return false;
        if (state.filter === 'HIDDEN' && p.is_active) return false;
        if (state.filter === 'CUSTOM' && !p.is_customized) return false;
        if (state.filter === 'FORCED' && !p.is_force_out_of_stock) return false;
        if (state.filter === 'PENDING_APPROVAL' && !p.is_pending_approval) return false;
        if (state.filter === 'APPROVED' && !p.is_approved) return false;
        if (!q) return true;
        return (
          String(p.name || '').toLowerCase().includes(q) ||
          String(p.original_name || '').toLowerCase().includes(q) ||
          String(p.slug || '').toLowerCase().includes(q) ||
          String(p.type || '').toLowerCase().includes(q)
        );
      });

      list = sortItemsByMode(list, state.sort, {
        getName: (p) => p.name || p.original_name || p.slug,
        getKey: (p) => p.slug,
        getPrice: (p) => Number(p.has_promo && p.promo_price_idr > 0 ? p.promo_price_idr : p.price_idr) || 0,
        getStock: (p) => Number(p.stock) || 0,
        isCustom: (p) => Boolean(p.is_customized),
      });

      state.filtered = list;
      if (resetPage) state.page = 1;

      if (focusKey) {
        const idx = list.findIndex((p) => p.slug === focusKey);
        if (idx >= 0) {
          state.page = Math.floor(idx / state.perPage) + 1;
        }
      }

      renderTable();
      if (focusKey || typeof savedScrollY === 'number') {
        restoreScrollAndFocusRow(tbody, focusKey, savedScrollY);
      }
    }

    function renderTable() {
      const pageInfo = paginateList(state.filtered, state.page, state.perPage);
      state.page = pageInfo.page;

      if (pageInfo.total === 0) {
        tbody.innerHTML = `
          <tr>
            <td colspan="7" style="text-align:center;padding:2.5rem;color:var(--text-muted);">
              Tidak ada produk yang cocok dengan filter saat ini.
            </td>
          </tr>
        `;
        renderPaginationBar(paginationEl, pageInfo, 0, () => {});
        return;
      }

      tbody.innerHTML = pageInfo.slice
        .map((p) => {
          const logoUrl = escapeAttr(safeLogoUrl(p.custom_logo || p.logo));
          const displayName = escapeHtml(p.name || p.original_name || p.slug);
          const origName = p.original_name && p.name !== p.original_name ? `Asli: ${escapeHtml(p.original_name)} · ` : '';
          const customTag = p.is_customized ? '<span class="badge-custom-tag">Kustom</span>' : '';
          const surgeTag = p.is_auto_suspended
            ? `<span class="status-pill failed">Suspend (+${Math.round(p.surge_percent || 0)}%)</span>`
            : '';

          const envPrice = p.env_price_idr || p.calculated_price_idr || 0;
          const activePrice = p.custom_price_idr > 0 ? p.custom_price_idr : envPrice;
          const promoHtml =
            p.promo_price_idr > 0
              ? `<div class="money-cell" style="color:#fbbf24;">${formatIDR(p.promo_price_idr)}</div>
                 <div style="font-size:0.72rem;color:#fca5a5;">${p.discount_percent ? `Hemat ${p.discount_percent}%` : 'Harga Promo'}</div>`
              : '<span style="font-size:0.78rem;color:var(--text-muted);">—</span>';

          const customStockBadge = isCustomStockActive(p) ? '<span class="badge-custom-tag">Kustom</span>' : '';
          const stockNum = Number(p.stock) || 0;
          const stockPill = p.is_force_out_of_stock
            ? '<span class="status-pill warning">Habis (Paksa)</span>'
            : stockNum > 0
            ? `<span class="status-pill paid">Stok ${stockNum}</span>`
            : '<span class="status-pill failed">Habis (0)</span>';
          let visibilityPill = '';
          if (p.is_pending_approval) {
            visibilityPill = '<span class="status-pill frozen">❄️ Menunggu Izin</span>';
          } else if (!p.is_active) {
            visibilityPill = '<span class="status-pill muted">○ Tersembunyi</span>';
          } else if (state.freezeEnabled && !p.is_approved) {
            visibilityPill = '<span class="status-pill frozen">🔒 Cabut Izin</span>';
          } else if (state.freezeEnabled && p.is_approved) {
            visibilityPill = '<span class="status-pill paid">✅ Tampil (Berizin)</span>';
          } else {
            visibilityPill = '<span class="status-pill paid">● Tampil</span>';
          }

          const canApprove = Boolean(p.is_pending_approval || (state.freezeEnabled && !p.is_approved));
          const canRevoke = Boolean(state.freezeEnabled && p.is_approved && !p.is_pending_approval);
          const approvalBtn = canApprove
            ? `<button type="button" class="btn-action-mini btn-approve-mini" data-approve-slug="${escapeAttr(p.slug)}" title="Izinkan tampil di toko">✅ Izinkan</button>`
            : canRevoke
            ? `<button type="button" class="btn-action-mini" data-revoke-slug="${escapeAttr(p.slug)}" title="Cabut izin tampil di toko" aria-label="Cabut izin produk">🔒</button>`
            : '';

          return `
            <tr data-row-key="${escapeAttr(p.slug)}">
              <td>
                <div style="display:flex;align-items:center;gap:10px;min-width:190px;">
                  <img src="${logoUrl}" alt="" class="prod-thumb ${cfg.containLogo ? 'prod-thumb-contain' : ''}" onerror="this.onerror=null;this.src='${ADMIN_FALLBACK_LOGO}';">
                  <div style="min-width:0;">
                    <div style="font-weight:700;color:#fff;display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
                      <span>${displayName}</span>
                      ${customTag}${surgeTag}
                    </div>
                    <div style="font-size:0.73rem;color:var(--text-muted);margin-top:2px;">
                      ${origName}<span class="mono-code">${escapeHtml(p.slug)}</span> · ${escapeHtml(p.type || '-')}
                    </div>
                  </div>
                </div>
              </td>
              <td>
                <div style="display:flex;align-items:center;gap:4px;flex-wrap:wrap;">${stockPill}${customStockBadge}</div>
                <div style="font-size:0.73rem;color:var(--text-muted);margin-top:3px;">${escapeHtml(p.region || '-')}</div>
              </td>
              <td>
                <div class="mono-code" style="font-weight:700;color:#fbbf24;">${formatUSD(p.original_price_usd)}</div>
                <div style="font-size:0.73rem;color:#38bdf8;">Modal: ${formatIDR(p.modal_idr)}</div>
                <div style="font-size:0.72rem;color:var(--text-muted);">Formula: ${formatIDR(envPrice)}</div>
              </td>
              <td>
                <div class="money-cell" style="color:${p.custom_price_idr > 0 ? '#93c5fd' : '#e2e8f0'};">${formatIDR(activePrice)}</div>
                <div style="font-size:0.72rem;color:var(--text-muted);">${p.custom_price_idr > 0 ? 'Harga Kustom' : 'Formula Env'}</div>
              </td>
              <td>${promoHtml}</td>
              <td>${visibilityPill}</td>
              <td style="text-align:right;">
                <div style="display:inline-flex;align-items:center;justify-content:flex-end;gap:6px;flex-wrap:wrap;">
                  ${approvalBtn}
                  <button type="button" class="btn-table-action" data-edit-slug="${escapeAttr(p.slug)}">✏️ Edit</button>
                </div>
              </td>
            </tr>
          `;
        })
        .join('');

      renderPaginationBar(
        paginationEl,
        pageInfo,
        state.filtered.length,
        ({ page, perPage }) => {
          state.page = page;
          state.perPage = perPage;
          renderTable();
          window.scrollTo({ top: 0, behavior: 'smooth' });
        }
      );
    }

    function ensureSilvexPresetsRendered() {
      if (!cfg.enableLogoPicker || state.presetsRendered) return;
      const container = document.getElementById(cfg.ids.logoPresetContainer);
      if (!container) return;
      state.presetsRendered = true;
      container.innerHTML = SILVEX_LOGO_PRESETS.map(
        (preset) => `
          <button type="button" class="btn-action-mini" data-logo-preset="${escapeAttr(preset.url)}" style="gap:6px;">
            <img src="${escapeAttr(preset.url)}" alt="" style="width:16px;height:16px;border-radius:4px;object-fit:contain;" loading="lazy" onerror="this.style.display='none'">
            <span>${escapeHtml(preset.label)}</span>
          </button>
        `
      ).join('');
    }

    function openEdit(slug) {
      const p = state.all.find((x) => x.slug === slug);
      if (!p || !modal) return;
      state.editingSlug = slug;

      const ids = cfg.ids;
      const logoImg = document.getElementById(ids.logoPreview);
      if (logoImg) {
        logoImg.src = safeLogoUrl(p.custom_logo || p.logo);
        logoImg.onerror = function () {
          this.onerror = null;
          this.src = ADMIN_FALLBACK_LOGO;
        };
      }

      document.getElementById(ids.origName).textContent = p.original_name || p.name || p.slug;
      document.getElementById(ids.slug).textContent = p.slug;
      document.getElementById(ids.usd).textContent = formatUSD(p.original_price_usd);
      document.getElementById(ids.modalIdr).textContent = formatIDR(p.modal_idr);
      document.getElementById(ids.envPrice).textContent = formatIDR(p.env_price_idr || p.calculated_price_idr || 0);

      document.getElementById(ids.isActive).checked = Boolean(p.is_active);
      document.getElementById(ids.isForceOut).checked = Boolean(p.is_force_out_of_stock);
      document.getElementById(ids.customName).value = p.custom_name || '';
      document.getElementById(ids.customType).value = p.custom_type || '';
      document.getElementById(ids.defaultTypeNotice).textContent = p.original_type || '-';
      document.getElementById(ids.customRegion).value = p.custom_region || '';
      document.getElementById(ids.defaultRegionNotice).textContent = p.original_region || '-';
      document.getElementById(ids.customWarranty).value = p.custom_warranty || '';
      document.getElementById(ids.defaultWarrantyNotice).textContent = p.original_warranty || '-';

      const stockInput = document.getElementById(ids.customStock);
      stockInput.value = isCustomStockActive(p) ? String(p.custom_stock) : '';
      document.getElementById(ids.defaultStockNotice).textContent = String(p.original_stock ?? 0);

      // Keep custom price & terms empty unless explicitly customized
      document.getElementById(ids.customPrice).value = Number(p.custom_price_idr) > 0 ? String(p.custom_price_idr) : '';
      document.getElementById(ids.minPriceNotice).textContent = formatIDR(p.modal_idr || 0);
      document.getElementById(ids.promoPrice).value = Number(p.promo_price_idr) > 0 ? String(p.promo_price_idr) : '';
      document.getElementById(ids.minPromoNotice).textContent = formatIDR(p.modal_idr || 0);
      document.getElementById(ids.customDesc).value = p.custom_description || '';
      document.getElementById(ids.customTerms).value = p.custom_terms || '';

      if (cfg.enableLogoPicker) {
        ensureSilvexPresetsRendered();
        const logoInput = document.getElementById(ids.customLogoInput);
        if (logoInput) logoInput.value = p.custom_logo || '';
      }

      const resetBtn = document.getElementById(ids.resetBtn);
      resetArmState(resetBtn);
      openModal(modal);
    }

    async function saveProduct() {
      if (!state.editingSlug) return;
      const slug = state.editingSlug;
      const existing = state.all.find((x) => x.slug === slug);
      const ids = cfg.ids;

      const stockRaw = document.getElementById(ids.customStock).value.trim();
      const customStock = stockRaw === '' ? -1 : Math.max(-1, parseInt(stockRaw, 10) || 0);
      const customPrice = Math.max(0, parseInt(document.getElementById(ids.customPrice).value, 10) || 0);
      const promoPrice = Math.max(0, parseInt(document.getElementById(ids.promoPrice).value, 10) || 0);

      if (existing && existing.modal_idr > 0) {
        if (customPrice > 0 && customPrice < existing.modal_idr) {
          showToast(`Harga acuan (${formatIDR(customPrice)}) tidak boleh di bawah modal (${formatIDR(existing.modal_idr)})`, 'warning');
          return;
        }
        if (promoPrice > 0 && promoPrice < existing.modal_idr) {
          showToast(`Harga promo (${formatIDR(promoPrice)}) tidak boleh di bawah modal (${formatIDR(existing.modal_idr)})`, 'warning');
          return;
        }
      }

      const payload = {
        is_active: document.getElementById(ids.isActive).checked,
        is_force_out_of_stock: document.getElementById(ids.isForceOut).checked,
        custom_name: document.getElementById(ids.customName).value.trim(),
        custom_type: document.getElementById(ids.customType).value.trim(),
        custom_region: document.getElementById(ids.customRegion).value.trim(),
        custom_warranty: document.getElementById(ids.customWarranty).value.trim(),
        custom_stock: customStock,
        custom_price_idr: customPrice,
        promo_price_idr: promoPrice,
        custom_description: document.getElementById(ids.customDesc).value.trim(),
        custom_terms: document.getElementById(ids.customTerms).value.trim(),
      };

      if (cfg.enableLogoPicker) {
        const logoInput = document.getElementById(ids.customLogoInput);
        payload.custom_logo = logoInput ? logoInput.value.trim() : '';
      }

      const saveBtn = document.getElementById(ids.saveBtn);
      const origText = saveBtn ? saveBtn.textContent : '';
      if (saveBtn) {
        saveBtn.disabled = true;
        saveBtn.textContent = 'Menyimpan...';
      }

      const savedScrollY = window.scrollY;
      try {
        const res = await adminFetch(`/api/admin/products/${encodeURIComponent(slug)}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        });
        if (!res) return;
        const json = await res.json();
        if (!json.success) {
          showToast(json.error || 'Gagal menyimpan kustomisasi produk', 'error');
          return;
        }
        closeModal(modal);
        showToast('Kustomisasi produk berhasil disimpan', 'success');
        await loadProducts({ silent: true, focusKey: slug, savedScrollY });
      } catch (err) {
        showToast('Terjadi kesalahan: ' + err.message, 'error');
      } finally {
        if (saveBtn) {
          saveBtn.disabled = false;
          saveBtn.textContent = origText;
        }
      }
    }

    async function resetProduct() {
      if (!state.editingSlug) return;
      const resetBtn = document.getElementById(cfg.ids.resetBtn);
      if (!armConfirm(resetBtn, '⚠️ Klik Sekali Lagi untuk Reset')) return;

      const slug = state.editingSlug;
      const savedScrollY = window.scrollY;
      resetBtn.disabled = true;
      resetBtn.textContent = 'Mereset...';
      try {
        const res = await adminFetch(`/api/admin/products/${encodeURIComponent(slug)}/reset`, {
          method: 'POST',
        });
        if (!res) return;
        const json = await res.json();
        if (!json.success) {
          showToast(json.error || 'Gagal mereset kustomisasi produk', 'error');
          return;
        }
        closeModal(modal);
        showToast('Produk dikembalikan ke konfigurasi bawaan API', 'success');
        await loadProducts({ silent: true, focusKey: slug, savedScrollY });
      } catch (err) {
        showToast('Terjadi kesalahan: ' + err.message, 'error');
      } finally {
        resetBtn.disabled = false;
        resetBtn.textContent = '↺ Reset ke Bawaan';
      }
    }

    async function toggleProviderFreeze() {
      const toggleBtn = document.getElementById(freezeIds.toggleBtn);
      const nextFrozen = !state.freezeEnabled;
      if (toggleBtn) {
        toggleBtn.disabled = true;
        toggleBtn.textContent = nextFrozen ? 'Mengaktifkan...' : 'Menonaktifkan...';
      }
      const savedScrollY = window.scrollY;
      try {
        const res = await adminFetch(`/api/admin/providers/${encodeURIComponent(providerId)}/freeze`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ frozen: nextFrozen }),
        });
        if (!res) return;
        const json = await parseApiJson(res);
        if (!json.success) {
          showToast(json.error || 'Gagal mengubah status Freeze API', 'error');
          return;
        }
        showToast(
          json.message || (nextFrozen ? 'Freeze API diaktifkan' : 'Freeze API dinonaktifkan'),
          'success'
        );
        await loadProducts({ silent: true, savedScrollY });
      } catch (err) {
        showToast('Terjadi kesalahan: ' + err.message, 'error');
      } finally {
        if (toggleBtn) toggleBtn.disabled = false;
        renderFreezeBanner();
      }
    }

    async function approveAllPending() {
      const approveAllBtn = document.getElementById(freezeIds.approveAllBtn);
      if (!approveAllBtn || state.pendingCount <= 0) return;
      if (!armConfirm(approveAllBtn, `⚠️ Klik Lagi untuk Izinkan (${state.pendingCount})`)) return;

      approveAllBtn.disabled = true;
      approveAllBtn.textContent = 'Mengizinkan...';
      const savedScrollY = window.scrollY;
      try {
        const res = await adminFetch(`/api/admin/providers/${encodeURIComponent(providerId)}/approve-pending`, {
          method: 'POST',
        });
        if (!res) return;
        const json = await parseApiJson(res);
        if (!json.success) {
          showToast(json.error || 'Gagal mengizinkan produk menunggu izin', 'error');
          return;
        }
        showToast(json.message || 'Semua produk menunggu izin telah diizinkan', 'success');
        await loadProducts({ silent: true, savedScrollY });
      } catch (err) {
        showToast('Terjadi kesalahan: ' + err.message, 'error');
      } finally {
        approveAllBtn.disabled = false;
        renderFreezeBanner();
      }
    }

    async function setProductApproval(slug, approved, triggerBtn) {
      if (!slug) return;
      const savedScrollY = window.scrollY;
      const origText = triggerBtn ? triggerBtn.textContent : '';
      if (triggerBtn) {
        triggerBtn.disabled = true;
        triggerBtn.textContent = approved ? 'Mengizinkan...' : 'Menahan...';
      }
      try {
        const res = await adminFetch(`/api/admin/products/${encodeURIComponent(slug)}/approval`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ approved: Boolean(approved), provider: providerId }),
        });
        if (!res) return;
        const json = await parseApiJson(res);
        if (!json.success) {
          showToast(json.error || 'Gagal memperbarui izin produk', 'error');
          return;
        }
        showToast(
          json.message || (approved ? 'Produk diizinkan tampil di etalase' : 'Izin tampil produk dicabut'),
          'success'
        );
        await loadProducts({ silent: true, focusKey: slug, savedScrollY });
      } catch (err) {
        showToast('Terjadi kesalahan: ' + err.message, 'error');
      } finally {
        if (triggerBtn && triggerBtn.isConnected) {
          triggerBtn.disabled = false;
          triggerBtn.textContent = origText;
        }
      }
    }

    async function loadProducts({ silent = false, focusKey = null, savedScrollY = null } = {}) {
      if (!silent) {
        tbody.innerHTML = '<tr><td colspan="7" style="text-align:center;padding:2.5rem;color:var(--text-muted);">Memuat katalog produk...</td></tr>';
      }
      try {
        const res = await adminFetch(cfg.apiEndpoint);
        if (!res) return;
        const json = await res.json();
        if (!json.success) {
          if (!silent) {
            tbody.innerHTML = `<tr><td colspan="7" style="text-align:center;padding:2.5rem;color:#f87171;">${escapeHtml(json.error || 'Gagal memuat katalog')}</td></tr>`;
          }
          return;
        }
        state.all = Array.isArray(json.data) ? json.data : [];
        state.freezeEnabled = Boolean(json.freeze_enabled);
        state.pendingCount = typeof json.pending_count === 'number'
          ? json.pending_count
          : state.all.filter((p) => Boolean(p.is_pending_approval)).length;
        updateCounters();
        renderFreezeBanner();
        applyFilterAndRender({ resetPage: !silent && !focusKey, focusKey, savedScrollY });
      } catch (err) {
        if (!silent) {
          tbody.innerHTML = `<tr><td colspan="7" style="text-align:center;padding:2.5rem;color:#f87171;">Error koneksi: ${escapeHtml(err.message)}</td></tr>`;
        }
      }
    }

    // Event wiring
    tbody.addEventListener('click', (e) => {
      const approveBtn = e.target.closest('[data-approve-slug]');
      if (approveBtn) {
        setProductApproval(approveBtn.dataset.approveSlug, true, approveBtn);
        return;
      }
      const revokeBtn = e.target.closest('[data-revoke-slug]');
      if (revokeBtn) {
        setProductApproval(revokeBtn.dataset.revokeSlug, false, revokeBtn);
        return;
      }
      const btn = e.target.closest('[data-edit-slug]');
      if (btn) openEdit(btn.dataset.editSlug);
    });

    const toggleFreezeBtn = document.getElementById(freezeIds.toggleBtn);
    const approveAllBtn = document.getElementById(freezeIds.approveAllBtn);
    if (toggleFreezeBtn) toggleFreezeBtn.addEventListener('click', toggleProviderFreeze);
    if (approveAllBtn) approveAllBtn.addEventListener('click', approveAllPending);

    if (searchInput) {
      searchInput.addEventListener('input', () => applyFilterAndRender({ resetPage: true }));
    }
    if (sortSelect) {
      sortSelect.addEventListener('change', () => {
        state.sort = sortSelect.value || 'name-asc';
        applyFilterAndRender({ resetPage: true });
      });
    }
    filterButtons.forEach((btn) => {
      btn.addEventListener('click', (e) => {
        const current = e.currentTarget;
        const val = current.getAttribute(cfg.filterAttr) || 'ALL';
        state.filter = val;
        filterButtons.forEach((b) => b.classList.toggle('active', b === current));
        applyFilterAndRender({ resetPage: true });
      });
    });

    const closeBtn = document.getElementById(cfg.ids.closeBtn);
    const cancelBtn = document.getElementById(cfg.ids.cancelBtn);
    const saveBtn = document.getElementById(cfg.ids.saveBtn);
    const resetBtn = document.getElementById(cfg.ids.resetBtn);

    if (closeBtn) closeBtn.addEventListener('click', () => closeModal(modal));
    if (cancelBtn) cancelBtn.addEventListener('click', () => closeModal(modal));
    if (saveBtn) saveBtn.addEventListener('click', saveProduct);
    if (resetBtn) resetBtn.addEventListener('click', resetProduct);

    if (cfg.enableLogoPicker) {
      const presetWrap = document.getElementById(cfg.ids.logoPresetContainer);
      const logoInput = document.getElementById(cfg.ids.customLogoInput);
      const clearBtn = document.getElementById(cfg.ids.clearLogoBtn);
      const preview = document.getElementById(cfg.ids.logoPreview);

      if (presetWrap) {
        presetWrap.addEventListener('click', (e) => {
          const btn = e.target.closest('[data-logo-preset]');
          if (!btn) return;
          const url = btn.dataset.logoPreset || '';
          if (logoInput) logoInput.value = url;
          if (preview) preview.src = safeLogoUrl(url);
        });
      }
      if (logoInput) {
        logoInput.addEventListener('input', () => {
          const existing = state.all.find((x) => x.slug === state.editingSlug);
          const fallback = existing ? safeLogoUrl(existing.logo) : ADMIN_FALLBACK_LOGO;
          if (preview) preview.src = safeLogoUrl(logoInput.value.trim(), fallback);
        });
      }
      if (clearBtn) {
        clearBtn.addEventListener('click', () => {
          const existing = state.all.find((x) => x.slug === state.editingSlug);
          if (logoInput) logoInput.value = '';
          if (preview) preview.src = existing ? safeLogoUrl(existing.logo) : ADMIN_FALLBACK_LOGO;
        });
      }
    }

    registerPageRefresh(() => loadProducts({ silent: true }));
    loadProducts({ silent: false });
    return true;
  }

  // =========================================================================
  // 5. LOCAL PRODUCTS CONTROLLER (custom-products.html)
  // =========================================================================

  function initLocalProductsController() {
    const tbody = document.getElementById('localProductsTableBody');
    if (!tbody) return false;

    const searchInput = document.getElementById('searchLocalProdInput');
    const sortSelect = document.getElementById('sortLocalProdSelect');
    const paginationEl = document.getElementById('localProductsPagination');
    const filterButtons = Array.from(document.querySelectorAll('[data-lpfilter]'));
    const lpModal = document.getElementById('localProductModal');
    const qkModal = document.getElementById('quickKeysModal');

    const state = {
      all: [],
      filtered: [],
      filter: 'ALL',
      sort: 'name-asc',
      page: 1,
      perPage: 25,
      quickEditId: null,
    };

    function parseKeysText(raw) {
      return String(raw || '')
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter(Boolean);
    }

    function updateKeyCounters() {
      const lpKeysEl = document.getElementById('lpStockKeys');
      const lpCounter = document.getElementById('lpKeyCounter');
      const lpStockEl = document.getElementById('lpStock');
      const lpUnlimEl = document.getElementById('lpIsUnlimitedStock');
      if (lpKeysEl && lpCounter) {
        const count = parseKeysText(lpKeysEl.value).length;
        lpCounter.textContent = `${count} serial key siap pakai`;
        if (lpStockEl && lpUnlimEl && !lpUnlimEl.checked) {
          lpStockEl.value = String(count);
        }
      }

      const qkEl = document.getElementById('quickKeysTextarea');
      const qkCounter = document.getElementById('quickKeysCounter');
      if (qkEl && qkCounter) {
        const count = parseKeysText(qkEl.value).length;
        qkCounter.textContent = `${count} serial key siap pakai`;
      }
    }

    function updateCounters() {
      const total = state.all.length;
      const active = state.all.filter((p) => p.is_active).length;
      let totalKeys = 0;
      let emptyCount = 0;
      state.all.forEach((p) => {
        const keysLen = Array.isArray(p.stock_keys) ? p.stock_keys.length : Number(p.stock) || 0;
        totalKeys += keysLen;
        if (!p.is_unlimited_stock && keysLen === 0) emptyCount += 1;
      });

      const elTotal = document.getElementById('cntTotalLocalProds');
      const elActive = document.getElementById('cntActiveLocalProds');
      const elKeys = document.getElementById('cntTotalStockKeys');
      const elEmpty = document.getElementById('cntEmptyStockKeys');
      if (elTotal) elTotal.textContent = String(total);
      if (elActive) elActive.textContent = String(active);
      if (elKeys) elKeys.textContent = String(totalKeys);
      if (elEmpty) elEmpty.textContent = String(emptyCount);
    }

    function applyFilterAndRender({ resetPage = false, focusKey = null, savedScrollY = null } = {}) {
      const q = (searchInput ? searchInput.value : '').trim().toLowerCase();
      let list = state.all.filter((p) => {
        const keysLen = Array.isArray(p.stock_keys) ? p.stock_keys.length : Number(p.stock) || 0;
        const available = p.is_unlimited_stock || keysLen > 0;
        if (state.filter === 'ACTIVE' && !p.is_active) return false;
        if (state.filter === 'READY' && (!p.is_active || !available || p.is_force_out_of_stock)) return false;
        if (state.filter === 'EMPTY' && available) return false;
        if (state.filter === 'PROMO' && !p.has_promo) return false;
        if (!q) return true;
        return (
          String(p.name || '').toLowerCase().includes(q) ||
          String(p.slug || '').toLowerCase().includes(q) ||
          String(p.type || '').toLowerCase().includes(q)
        );
      });

      list = sortItemsByMode(list, state.sort, {
        getName: (p) => p.name || p.slug,
        getKey: (p) => String(p.id),
        getPrice: (p) => Number(p.has_promo && p.promo_price_idr > 0 ? p.promo_price_idr : p.price_idr) || 0,
        getStock: (p) => (p.is_unlimited_stock ? 999999 : Array.isArray(p.stock_keys) ? p.stock_keys.length : Number(p.stock) || 0),
      });

      state.filtered = list;
      if (resetPage) state.page = 1;

      if (focusKey) {
        const idx = list.findIndex((p) => `local-${p.id}` === focusKey);
        if (idx >= 0) {
          state.page = Math.floor(idx / state.perPage) + 1;
        }
      }

      renderTable();
      if (focusKey || typeof savedScrollY === 'number') {
        restoreScrollAndFocusRow(tbody, focusKey, savedScrollY);
      }
    }

    function renderTable() {
      const pageInfo = paginateList(state.filtered, state.page, state.perPage);
      state.page = pageInfo.page;

      if (pageInfo.total === 0) {
        tbody.innerHTML = '<tr><td colspan="6" style="text-align:center;padding:2.5rem;color:var(--text-muted);">Belum ada produk lokal yang cocok dengan filter.</td></tr>';
        renderPaginationBar(paginationEl, pageInfo, 0, () => {});
        return;
      }

      tbody.innerHTML = pageInfo.slice
        .map((p) => {
          const keysLen = Array.isArray(p.stock_keys) ? p.stock_keys.length : Number(p.stock) || 0;
          const logoUrl = escapeAttr(safeLogoUrl(p.logo));
          const priceHtml =
            p.has_promo && p.promo_price_idr > 0
              ? `<div class="money-cell" style="color:#fbbf24;">${formatIDR(p.promo_price_idr)}</div>
                 <div style="font-size:0.74rem;color:var(--text-muted);text-decoration:line-through;">${formatIDR(p.price_idr)}</div>`
              : `<div class="money-cell">${formatIDR(p.price_idr)}</div>
                 <div style="font-size:0.72rem;color:var(--text-muted);">Harga Normal</div>`;

          const stockBadge = p.is_force_out_of_stock
            ? '<span class="status-pill warning">Habis (Paksa)</span>'
            : p.is_unlimited_stock
            ? '<span class="status-pill paid">∞ Unlimited</span>'
            : keysLen > 0
            ? `<span class="status-pill paid">${keysLen} Key Tersedia</span>`
            : '<span class="status-pill failed">Stok Kosong (0)</span>';

          const visPill = p.is_active
            ? '<span class="status-pill paid">● Tampil</span>'
            : '<span class="status-pill muted">○ Tersembunyi</span>';

          return `
            <tr data-row-key="local-${p.id}">
              <td>
                <div style="display:flex;align-items:center;gap:10px;min-width:190px;">
                  <img src="${logoUrl}" alt="" class="prod-thumb" onerror="this.onerror=null;this.src='${ADMIN_FALLBACK_LOGO}';">
                  <div style="min-width:0;">
                    <div style="font-weight:700;color:#fff;">${escapeHtml(p.name)}</div>
                    <div style="font-size:0.73rem;color:var(--text-muted);margin-top:2px;">
                      <span class="mono-code">${escapeHtml(p.slug)}</span> · ${escapeHtml(p.type || '-')}
                    </div>
                  </div>
                </div>
              </td>
              <td>
                <div style="font-weight:600;color:#e2e8f0;font-size:0.82rem;">${escapeHtml(p.region || '-')}</div>
                <div style="font-size:0.73rem;color:var(--text-muted);">${escapeHtml(p.warranty || '-')}</div>
              </td>
              <td>${priceHtml}</td>
              <td>${stockBadge}</td>
              <td>${visPill}</td>
              <td style="text-align:right;">
                <div class="action-group">
                  <button type="button" class="btn-table-action" data-lp-keys="${p.id}">🔑 Key (${keysLen})</button>
                  <button type="button" class="btn-table-action" data-lp-edit="${p.id}">✏️ Edit</button>
                  <button type="button" class="btn-table-action btn-del-review" data-lp-del="${p.id}">🗑️</button>
                </div>
              </td>
            </tr>
          `;
        })
        .join('');

      renderPaginationBar(
        paginationEl,
        pageInfo,
        state.filtered.length,
        ({ page, perPage }) => {
          state.page = page;
          state.perPage = perPage;
          renderTable();
          window.scrollTo({ top: 0, behavior: 'smooth' });
        }
      );
    }

    function togglePromoSection() {
      const hasPromo = document.getElementById('lpHasPromo');
      const wrap = document.getElementById('lpPromoOptions');
      if (wrap && hasPromo) {
        wrap.style.display = hasPromo.checked ? 'block' : 'none';
      }
    }

    function toggleUnlimitedStock() {
      const unlim = document.getElementById('lpIsUnlimitedStock');
      const stockInput = document.getElementById('lpStock');
      if (stockInput && unlim) {
        stockInput.disabled = unlim.checked;
        if (unlim.checked) {
          stockInput.value = '999';
        } else {
          updateKeyCounters();
        }
      }
    }

    function openCreateOrEditModal(id = null) {
      if (!lpModal) return;
      const p = id ? state.all.find((x) => x.id === Number(id)) : null;
      document.getElementById('lpEditId').value = p ? String(p.id) : '';
      document.getElementById('localProdModalTitle').textContent = p ? `✏️ Edit Produk Lokal: ${p.name}` : '✨ Tambah Produk Lokal Baru';
      document.getElementById('lpName').value = p ? p.name || '' : '';
      document.getElementById('lpSlug').value = p ? p.slug || '' : '';
      document.getElementById('lpType').value = p ? p.type || 'Digital License' : 'Digital License';
      document.getElementById('lpLogo').value = p ? p.logo || '' : '';
      document.getElementById('lpRegion').value = p ? p.region || 'Global' : 'Global';
      document.getElementById('lpWarranty').value = p ? p.warranty || 'Garansi Full' : 'Garansi Full';
      document.getElementById('lpPriceIDR').value = p ? String(p.price_idr || 0) : '';
      document.getElementById('lpRefPriceIDR').value = p ? String(p.reference_price_idr || 0) : '';
      document.getElementById('lpHasPromo').checked = p ? Boolean(p.has_promo) : false;
      document.getElementById('lpPromoPriceIDR').value = p && p.promo_price_idr > 0 ? String(p.promo_price_idr) : '';
      document.getElementById('lpIsUnlimitedStock').checked = p ? Boolean(p.is_unlimited_stock) : false;
      document.getElementById('lpStockKeys').value = p && Array.isArray(p.stock_keys) ? p.stock_keys.join('\n') : '';
      document.getElementById('lpStock').value = p ? String(p.stock || 0) : '0';
      document.getElementById('lpDescription').value = p ? p.description || '' : '';
      document.getElementById('lpTerms').value = p ? p.terms || '' : '';
      document.getElementById('lpIsActive').checked = p ? Boolean(p.is_active) : true;
      document.getElementById('lpIsForceOut').checked = p ? Boolean(p.is_force_out_of_stock) : false;

      togglePromoSection();
      toggleUnlimitedStock();
      updateKeyCounters();
      openModal(lpModal);
    }

    function openQuickKeys(id) {
      const p = state.all.find((x) => x.id === Number(id));
      if (!p || !qkModal) return;
      state.quickEditId = p.id;
      document.getElementById('quickKeysModalTitle').textContent = `🔑 Kelola Serial Key: ${p.name}`;
      document.getElementById('quickKeysModalDesc').textContent = `Produk: ${p.slug} (${p.is_unlimited_stock ? 'Mode Unlimited' : 'Stok terhitung dari jumlah baris'})`;
      document.getElementById('quickKeysTextarea').value = Array.isArray(p.stock_keys) ? p.stock_keys.join('\n') : '';
      updateKeyCounters();
      openModal(qkModal);
    }

    async function saveLocalProduct(e) {
      if (e) e.preventDefault();
      const editIdRaw = document.getElementById('lpEditId').value.trim();
      const existing = editIdRaw ? state.all.find((x) => x.id === Number(editIdRaw)) : null;

      const keys = parseKeysText(document.getElementById('lpStockKeys').value);
      const isUnlimited = document.getElementById('lpIsUnlimitedStock').checked;
      const hasPromo = document.getElementById('lpHasPromo').checked;
      const promoPrice = hasPromo ? Math.max(0, parseInt(document.getElementById('lpPromoPriceIDR').value, 10) || 0) : 0;
      const priceIdr = Math.max(0, parseInt(document.getElementById('lpPriceIDR').value, 10) || 0);
      const refPriceInput = Math.max(0, parseInt(document.getElementById('lpRefPriceIDR').value, 10) || 0);

      if (!document.getElementById('lpName').value.trim()) {
        showToast('Nama produk wajib diisi', 'warning');
        return;
      }
      if (priceIdr <= 0) {
        showToast('Harga jual produk wajib lebih dari Rp 0', 'warning');
        return;
      }

      // Preserve etalase ordering, sales_count, and existing reference_price_idr
      const payload = {
        name: document.getElementById('lpName').value.trim(),
        slug: document.getElementById('lpSlug').value.trim(),
        type: document.getElementById('lpType').value.trim() || 'Digital License',
        logo: document.getElementById('lpLogo').value.trim(),
        region: document.getElementById('lpRegion').value.trim() || 'Global',
        warranty: document.getElementById('lpWarranty').value.trim() || 'Garansi Full',
        description: document.getElementById('lpDescription').value.trim(),
        terms: document.getElementById('lpTerms').value.trim(),
        price_idr: priceIdr,
        reference_price_idr: refPriceInput || (existing ? Number(existing.reference_price_idr) || 0 : 0),
        promo_price_idr: promoPrice,
        has_promo: hasPromo && promoPrice > 0,
        stock: isUnlimited ? Math.max(1, parseInt(document.getElementById('lpStock').value, 10) || 999) : keys.length,
        is_unlimited_stock: isUnlimited,
        stock_keys: keys,
        is_active: document.getElementById('lpIsActive').checked,
        is_force_out_of_stock: document.getElementById('lpIsForceOut').checked,
        display_order: existing ? Number(existing.display_order) || 0 : 0,
        sales_count: existing ? Number(existing.sales_count ?? 10) : 10,
      };

      const btn = document.getElementById('btnSaveLocalProd');
      const orig = btn ? btn.textContent : '';
      if (btn) {
        btn.disabled = true;
        btn.textContent = 'Menyimpan...';
      }

      const savedScrollY = window.scrollY;
      try {
        const endpoint = existing ? `/api/admin/custom-products/${existing.id}` : '/api/admin/custom-products';
        const method = existing ? 'PUT' : 'POST';
        const res = await adminFetch(endpoint, {
          method,
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        });
        if (!res) return;
        const json = await res.json();
        if (!json.success) {
          showToast(json.error || 'Gagal menyimpan produk lokal', 'error');
          return;
        }
        const savedId = (json.data && json.data.id) || (existing ? existing.id : null);
        closeModal(lpModal);
        showToast(existing ? 'Produk lokal berhasil diperbarui' : 'Produk lokal baru berhasil ditambahkan', 'success');
        await loadLocalProducts({
          silent: true,
          focusKey: savedId ? `local-${savedId}` : null,
          savedScrollY,
        });
      } catch (err) {
        showToast('Terjadi kesalahan: ' + err.message, 'error');
      } finally {
        if (btn) {
          btn.disabled = false;
          btn.textContent = orig;
        }
      }
    }

    async function saveQuickKeys() {
      if (!state.quickEditId) return;
      const existing = state.all.find((x) => x.id === state.quickEditId);
      if (!existing) return;

      const keys = parseKeysText(document.getElementById('quickKeysTextarea').value);
      const payload = {
        name: existing.name,
        slug: existing.slug,
        type: existing.type,
        logo: existing.logo,
        region: existing.region,
        warranty: existing.warranty,
        description: existing.description,
        terms: existing.terms,
        price_idr: existing.price_idr,
        reference_price_idr: Number(existing.reference_price_idr) || 0,
        promo_price_idr: existing.promo_price_idr || 0,
        has_promo: Boolean(existing.has_promo),
        stock: existing.is_unlimited_stock ? existing.stock : keys.length,
        is_unlimited_stock: Boolean(existing.is_unlimited_stock),
        stock_keys: keys,
        is_active: Boolean(existing.is_active),
        is_force_out_of_stock: Boolean(existing.is_force_out_of_stock),
        display_order: Number(existing.display_order) || 0,
        sales_count: Number(existing.sales_count ?? 10),
      };

      const btn = document.getElementById('btnSaveQuickKeys');
      const orig = btn ? btn.textContent : '';
      if (btn) {
        btn.disabled = true;
        btn.textContent = 'Menyimpan...';
      }

      const savedScrollY = window.scrollY;
      try {
        const res = await adminFetch(`/api/admin/custom-products/${existing.id}`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        });
        if (!res) return;
        const json = await res.json();
        if (!json.success) {
          showToast(json.error || 'Gagal menyimpan serial key', 'error');
          return;
        }
        closeModal(qkModal);
        showToast(`Stok serial key diperbarui (${keys.length} key)`, 'success');
        await loadLocalProducts({
          silent: true,
          focusKey: `local-${existing.id}`,
          savedScrollY,
        });
      } catch (err) {
        showToast('Terjadi kesalahan: ' + err.message, 'error');
      } finally {
        if (btn) {
          btn.disabled = false;
          btn.textContent = orig;
        }
      }
    }

    async function deleteLocalProduct(id, btn) {
      if (!armConfirm(btn, '⚠️ Yakin Hapus?')) return;
      const savedScrollY = window.scrollY;
      btn.disabled = true;
      try {
        const res = await adminFetch(`/api/admin/custom-products/${id}`, { method: 'DELETE' });
        if (!res) return;
        const json = await res.json();
        if (!json.success) {
          showToast(json.error || 'Gagal menghapus produk lokal', 'error');
          return;
        }
        showToast('Produk lokal berhasil dihapus', 'success');
        await loadLocalProducts({ silent: true, savedScrollY });
      } catch (err) {
        showToast('Terjadi kesalahan: ' + err.message, 'error');
      }
    }

    async function loadLocalProducts({ silent = false, focusKey = null, savedScrollY = null } = {}) {
      if (!silent) {
        tbody.innerHTML = '<tr><td colspan="6" style="text-align:center;padding:2.5rem;color:var(--text-muted);">Memuat produk lokal...</td></tr>';
      }
      try {
        const res = await adminFetch('/api/admin/custom-products');
        if (!res) return;
        const json = await res.json();
        if (!json.success) {
          if (!silent) {
            tbody.innerHTML = `<tr><td colspan="6" style="text-align:center;padding:2.5rem;color:#f87171;">${escapeHtml(json.error || 'Gagal memuat')}</td></tr>`;
          }
          return;
        }
        state.all = Array.isArray(json.data) ? json.data : [];
        updateCounters();
        applyFilterAndRender({ resetPage: !silent && !focusKey, focusKey, savedScrollY });
      } catch (err) {
        if (!silent) {
          tbody.innerHTML = `<tr><td colspan="6" style="text-align:center;padding:2.5rem;color:#f87171;">Error koneksi: ${escapeHtml(err.message)}</td></tr>`;
        }
      }
    }

    // Bind table actions & toolbar
    tbody.addEventListener('click', (e) => {
      const keysBtn = e.target.closest('[data-lp-keys]');
      if (keysBtn) {
        openQuickKeys(keysBtn.dataset.lpKeys);
        return;
      }
      const editBtn = e.target.closest('[data-lp-edit]');
      if (editBtn) {
        openCreateOrEditModal(editBtn.dataset.lpEdit);
        return;
      }
      const delBtn = e.target.closest('[data-lp-del]');
      if (delBtn) {
        deleteLocalProduct(delBtn.dataset.lpDel, delBtn);
      }
    });

    const refreshBtn = document.getElementById('btnRefreshLocalProds');
    if (refreshBtn) {
      refreshBtn.addEventListener('click', async () => {
        refreshBtn.disabled = true;
        await loadLocalProducts({ silent: true });
        refreshBtn.disabled = false;
        showToast('Daftar produk lokal diperbarui', 'info');
      });
    }

    const createBtn = document.getElementById('btnOpenCreateLocalProd');
    if (createBtn) createBtn.addEventListener('click', () => openCreateOrEditModal(null));

    const lpForm = document.getElementById('localProductForm');
    if (lpForm) lpForm.addEventListener('submit', saveLocalProduct);

    const hasPromoEl = document.getElementById('lpHasPromo');
    if (hasPromoEl) hasPromoEl.addEventListener('change', togglePromoSection);

    const unlimEl = document.getElementById('lpIsUnlimitedStock');
    if (unlimEl) unlimEl.addEventListener('change', toggleUnlimitedStock);

    const lpKeysEl = document.getElementById('lpStockKeys');
    if (lpKeysEl) lpKeysEl.addEventListener('input', updateKeyCounters);

    const qkEl = document.getElementById('quickKeysTextarea');
    if (qkEl) qkEl.addEventListener('input', updateKeyCounters);

    const closeLpBtn = document.getElementById('closeLocalProdModalBtn');
    const cancelLpBtn = document.getElementById('cancelLocalProdBtn');
    if (closeLpBtn) closeLpBtn.addEventListener('click', () => closeModal(lpModal));
    if (cancelLpBtn) cancelLpBtn.addEventListener('click', () => closeModal(lpModal));

    const closeQkBtn = document.getElementById('closeQuickKeysModalBtn');
    const cancelQkBtn = document.getElementById('cancelQuickKeysBtn');
    const saveQkBtn = document.getElementById('btnSaveQuickKeys');
    if (closeQkBtn) closeQkBtn.addEventListener('click', () => closeModal(qkModal));
    if (cancelQkBtn) cancelQkBtn.addEventListener('click', () => closeModal(qkModal));
    if (saveQkBtn) saveQkBtn.addEventListener('click', saveQuickKeys);

    if (searchInput) searchInput.addEventListener('input', () => applyFilterAndRender({ resetPage: true }));
    if (sortSelect) {
      sortSelect.addEventListener('change', () => {
        state.sort = sortSelect.value || 'name-asc';
        applyFilterAndRender({ resetPage: true });
      });
    }
    filterButtons.forEach((btn) => {
      btn.addEventListener('click', (e) => {
        const current = e.currentTarget;
        state.filter = current.dataset.lpfilter || 'ALL';
        filterButtons.forEach((b) => b.classList.toggle('active', b === current));
        applyFilterAndRender({ resetPage: true });
      });
    });

    registerPageRefresh(() => loadLocalProducts({ silent: true }));
    loadLocalProducts({ silent: false });
    return true;
  }

  // =========================================================================
  // 6. ORDERS & DASHBOARD RECENT ORDERS CONTROLLER (orders.html + index.html)
  // =========================================================================

  function initOrdersController() {
    const tbody = document.getElementById('ordersTableBody');
    if (!tbody) return false;

    const paginationEl = document.getElementById('ordersPagination');
    const isOrdersPage = Boolean(paginationEl);
    const colCount = isOrdersPage ? 8 : 7;
    const searchInput = document.getElementById('searchOrderInput');
    const filterButtons = Array.from(document.querySelectorAll('[data-order-filter]'));
    const detailModal = document.getElementById('orderDetailModal');
    const detailContent = document.getElementById('modalDetailContent');
    const manualModal = document.getElementById('manualDeliverModal');

    const state = {
      orders: [],
      filter: 'ALL',
      page: 1,
      perPage: isOrdersPage ? 25 : 12,
      total: 0,
      manualInvoice: null,
    };

    function parseDeliveredKeys(raw) {
      if (!raw) return [];
      if (Array.isArray(raw)) {
        return raw.map((x) => (typeof x === 'string' ? x : x?.item || x?.key || x?.value || x?.code || JSON.stringify(x))).filter(Boolean);
      }
      try {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) {
          return parsed.map((x) => (typeof x === 'string' ? x : x?.item || x?.key || x?.value || x?.code || JSON.stringify(x))).filter(Boolean);
        }
      } catch (_) {}
      return String(raw)
        .split(/\r?\n/)
        .map((x) => x.trim())
        .filter(Boolean);
    }

    function renderGatewayCell(o) {
      const gw = String(o.payment_gateway || '').toUpperCase();
      const method = String(o.payment_method || '').toUpperCase();
      const channel = String(o.payment_channel || '').toUpperCase();

      let badge = '<span class="pay-badge pay-badge-qris">QRIS</span>';
      if (gw === 'BINANCE' || method === 'BINANCE_PAY') {
        badge = '<span class="pay-badge pay-badge-binance">Binance Pay</span>';
      } else if (gw === 'BEP20' || gw === 'USDT_BEP20' || method === 'USDT' || channel === 'USDT') {
        badge = '<span class="pay-badge pay-badge-bep20">USDT BEP-20</span>';
      } else if (channel && channel !== 'QRIS') {
        badge = `<span class="pay-badge pay-badge-qris">${escapeHtml(channel)}</span>`;
      }

      const subParts = [];
      if (o.crypto_amount_str) {
        subParts.push(`<span class="mono-code">${escapeHtml(o.crypto_amount_str)} ${escapeHtml(o.crypto_currency || 'USDT')}</span>`);
      } else if (o.unique_code > 0) {
        subParts.push(`Kode +${o.unique_code}`);
      }
      if (o.discount_idr > 0) {
        subParts.push(`Diskon ${formatIDR(o.discount_idr)}`);
      }

      return `
        <div class="money-cell">${formatIDR(o.total_amount)}</div>
        <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;margin-top:3px;">
          ${badge}
          ${subParts.length ? `<span style="font-size:0.72rem;color:var(--text-muted);">${subParts.join(' · ')}</span>` : ''}
        </div>
      `;
    }

    function renderPaymentBadge(o) {
      const s = String(o.payment_status || 'PENDING').toUpperCase();
      if (s === 'PAID') return '<span class="status-pill paid">Lunas</span>';
      if (s === 'EXPIRED' || s === 'CANCELLED') return `<span class="status-pill muted">${escapeHtml(s)}</span>`;
      if (s === 'REFUNDED') return '<span class="status-pill muted">Refunded</span>';
      if (s === 'FAILED') return '<span class="status-pill failed">Gagal</span>';
      return '<span class="status-pill pending">Menunggu</span>';
    }

    function renderFulfillmentBadge(o) {
      const f = String(o.fulfillment_status || 'PENDING').toUpperCase();
      if (f === 'SUCCESS') return '<span class="status-pill paid">✅ Terkirim</span>';
      if (f === 'FAILED') return '<span class="status-pill failed">❌ Gagal</span>';
      if (f === 'PENDING_MANUAL_DELIVERY') return '<span class="status-pill manual">🖐️ Manual</span>';
      if (f === 'HOLD_PRICE_SPIKE') return '<span class="status-pill warning">⚠️ Harga Naik</span>';
      if (f === 'HOLD_INSUFFICIENT_BOT_BALANCE') return '<span class="status-pill warning">⚠️ Saldo Kurang</span>';
      if (f.startsWith('HOLD_')) return `<span class="status-pill warning">⚠️ ${escapeHtml(f)}</span>`;
      if (o.payment_status === 'EXPIRED' || o.payment_status === 'CANCELLED') {
        return '<span class="status-pill muted">—</span>';
      }
      return `<span class="status-pill muted">⏳ ${escapeHtml(f)}</span>`;
    }

    function filterOrdersClientSide(list) {
      const q = (searchInput ? searchInput.value : '').trim().toLowerCase();
      return list.filter((o) => {
        if (state.filter === 'PAID' && o.payment_status !== 'PAID') return false;
        if (state.filter === 'PENDING' && o.payment_status !== 'PENDING') return false;
        if (state.filter === 'EXPIRED' && o.payment_status !== 'EXPIRED' && o.payment_status !== 'CANCELLED') return false;
        if (state.filter === 'FAILED' && o.payment_status !== 'FAILED' && o.fulfillment_status !== 'FAILED') return false;
        if (state.filter === 'HOLD' && !String(o.fulfillment_status || '').startsWith('HOLD_')) return false;
        if (state.filter === 'MANUAL' && o.fulfillment_status !== 'PENDING_MANUAL_DELIVERY') return false;
        if (!q) return true;
        return (
          String(o.invoice_number || '').toLowerCase().includes(q) ||
          String(o.product_name || '').toLowerCase().includes(q) ||
          String(o.product_slug || '').toLowerCase().includes(q) ||
          String(o.claim_code || '').toLowerCase().includes(q) ||
          String(o.customer_contact || '').toLowerCase().includes(q) ||
          String(o.customer_email || '').toLowerCase().includes(q) ||
          String(o.payment_gateway || '').toLowerCase().includes(q) ||
          String(o.payment_method || '').toLowerCase().includes(q) ||
          String(o.tx_hash || '').toLowerCase().includes(q) ||
          String(o.binance_tx_id || '').toLowerCase().includes(q)
        );
      });
    }

    function renderRows(rowsToRender, totalCount, isClientPaginated) {
      let displayRows = rowsToRender;
      let pageInfo = { page: state.page, perPage: state.perPage };

      if (isClientPaginated) {
        pageInfo = paginateList(rowsToRender, state.page, state.perPage);
        state.page = pageInfo.page;
        displayRows = pageInfo.slice;
        totalCount = pageInfo.total;
      }

      if (!displayRows.length) {
        tbody.innerHTML = `<tr><td colspan="${colCount}" style="text-align:center;padding:2.5rem;color:var(--text-muted);">Tidak ada pesanan yang cocok dengan filter saat ini.</td></tr>`;
        if (paginationEl) renderPaginationBar(paginationEl, pageInfo, 0, () => {});
        return;
      }

      tbody.innerHTML = displayRows
        .map((o) => {
          const canRetry = o.payment_status === 'PAID' && (o.fulfillment_status === 'FAILED' || String(o.fulfillment_status || '').startsWith('HOLD_'));
          const canManual = o.payment_status === 'PAID' && o.fulfillment_status !== 'SUCCESS';
          const claimText = o.claim_code ? `<span class="mono-code" style="color:#93c5fd;font-weight:700;">${escapeHtml(o.claim_code)}</span>` : '-';
          const actionsHtml = `
            <div class="action-group">
              ${canRetry ? `<button type="button" class="btn-retry" data-order-act="retry" data-inv="${escapeAttr(o.invoice_number)}" title="Proses ulang fulfillment">↻ Retry</button>` : ''}
              ${canManual ? `<button type="button" class="btn-table-action" data-order-act="manual" data-inv="${escapeAttr(o.invoice_number)}" title="Kirim key manual" aria-label="Kirim key manual">🔑</button>` : ''}
              <button type="button" class="btn-table-action" data-order-act="detail" data-inv="${escapeAttr(o.invoice_number)}">👁️ Detail</button>
            </div>
          `;

          if (!isOrdersPage) {
            // 7-column Dashboard table matching index.html thead:
            // Invoice & Waktu | Produk & Qty | Total & Metode | Status Bayar | Status Pengiriman | Kode Klaim | Aksi
            return `
              <tr data-row-key="${escapeAttr(o.invoice_number)}">
                <td>
                  <div class="mono-code" style="font-weight:700;color:#fff;font-size:0.82rem;">${escapeHtml(o.invoice_number)}</div>
                  <div style="font-size:0.72rem;color:var(--text-muted);">${escapeHtml(formatDateWIB(o.created_at))}</div>
                  <div style="font-size:0.72rem;color:#94a3b8;">${escapeHtml(o.customer_contact || o.customer_email || '-')}</div>
                </td>
                <td>
                  <div style="font-weight:600;color:#fff;">${escapeHtml(o.product_name || o.product_slug)}</div>
                  <div style="font-size:0.72rem;color:var(--text-muted);">Qty: <strong>${Number(o.quantity) || 1}</strong></div>
                </td>
                <td>${renderGatewayCell(o)}</td>
                <td>${renderPaymentBadge(o)}</td>
                <td>${renderFulfillmentBadge(o)}</td>
                <td>${claimText}</td>
                <td style="text-align:right;">${actionsHtml}</td>
              </tr>
            `;
          }

          // 8-column Orders table matching orders.html thead:
          // Invoice & Waktu | Pembeli | Produk & Qty | Total & Metode | Status Bayar | Pengiriman | Kode Klaim | Aksi
          return `
            <tr data-row-key="${escapeAttr(o.invoice_number)}">
              <td>
                <div class="mono-code" style="font-weight:700;color:#fff;font-size:0.81rem;">${escapeHtml(o.invoice_number)}</div>
                <div style="font-size:0.72rem;color:var(--text-muted);">${escapeHtml(formatDateWIB(o.created_at))}</div>
              </td>
              <td>
                <div style="font-size:0.81rem;color:#e2e8f0;">${escapeHtml(o.customer_contact || '-')}</div>
                <div style="font-size:0.72rem;color:var(--text-muted);">${escapeHtml(o.customer_email || '-')}</div>
              </td>
              <td>
                <div style="font-weight:600;color:#fff;">${escapeHtml(o.product_name || o.product_slug)}</div>
                <div style="font-size:0.72rem;color:var(--text-muted);">Qty: <strong>${Number(o.quantity) || 1}</strong></div>
              </td>
              <td>${renderGatewayCell(o)}</td>
              <td>${renderPaymentBadge(o)}</td>
              <td>${renderFulfillmentBadge(o)}</td>
              <td>${claimText}</td>
              <td style="text-align:right;">${actionsHtml}</td>
            </tr>
          `;
        })
        .join('');

      if (paginationEl) {
        renderPaginationBar(
          paginationEl,
          { page: state.page, perPage: state.perPage },
          totalCount,
          ({ page, perPage }) => {
            state.page = page;
            state.perPage = perPage;
            loadOrders({ silent: false });
            window.scrollTo({ top: 0, behavior: 'smooth' });
          }
        );
      }
    }

    function openOrderDetail(invoice) {
      const o = state.orders.find((x) => x.invoice_number === invoice);
      if (!o || !detailModal || !detailContent) return;

      const keys = parseDeliveredKeys(o.delivered_items);
      const keysHtml = keys.length
        ? keys
            .map(
              (k, i) => `
              <div class="license-item-box" style="margin-bottom:6px;display:flex;justify-content:space-between;align-items:center;gap:10px;">
                <code class="mono-code" style="font-size:0.82rem;color:#34d399;word-break:break-all;">${i + 1}. ${escapeHtml(k)}</code>
                <button type="button" class="btn-action-mini" data-copy-val="${escapeAttr(k)}">Salin</button>
              </div>
            `
            )
            .join('')
        : '<div style="font-size:0.82rem;color:var(--text-muted);">Belum ada lisensi/key yang dikirimkan.</div>';

      const cryptoDetails = [];
      if (o.payment_gateway) cryptoDetails.push(`Gateway: <strong>${escapeHtml(o.payment_gateway)}</strong> (${escapeHtml(o.payment_method || '-')})`);
      if (o.gateway_order_id) cryptoDetails.push(`Ref Gateway: <span class="mono-code">${escapeHtml(o.gateway_order_id)}</span>`);
      if (o.crypto_amount_str) cryptoDetails.push(`Nominal Kripto: <span class="mono-code">${escapeHtml(o.crypto_amount_str)} ${escapeHtml(o.crypto_currency || 'USDT')}</span>`);
      if (o.binance_tx_id) cryptoDetails.push(`Binance Tx ID: <span class="mono-code">${escapeHtml(o.binance_tx_id)}</span>`);
      if (o.tx_hash) cryptoDetails.push(`Tx Hash (${escapeHtml(o.network || 'BSC')}): <span class="mono-code">${escapeHtml(o.tx_hash)}</span>`);

      const canRetry = o.payment_status === 'PAID' && (o.fulfillment_status === 'FAILED' || String(o.fulfillment_status || '').startsWith('HOLD_'));
      const canForce = o.payment_status === 'PAID' && o.fulfillment_status !== 'SUCCESS';
      const canManual = o.payment_status !== 'CANCELLED' && o.fulfillment_status !== 'SUCCESS';
      const canRefund = o.payment_status === 'PAID';

      detailContent.innerHTML = `
        <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:10px;margin-bottom:14px;">
          <div style="background:rgba(255,255,255,0.03);border:1px solid var(--admin-border);border-radius:10px;padding:12px;">
            <div style="font-size:0.72rem;color:var(--text-muted);text-transform:uppercase;">Invoice &amp; Klaim</div>
            <div class="mono-code" style="font-weight:700;color:#fff;margin-top:4px;display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
              <span>${escapeHtml(o.invoice_number)}</span>
              <button type="button" class="btn-action-mini" data-copy-val="${escapeAttr(o.invoice_number)}">Salin</button>
            </div>
            <div style="font-size:0.78rem;color:#93c5fd;margin-top:4px;">
              Kode Klaim: <span class="mono-code">${escapeHtml(o.claim_code || '-')}</span>
              ${o.claim_code ? `<button type="button" class="btn-action-mini" style="margin-left:4px;" data-copy-val="${escapeAttr(o.claim_code)}">Salin</button>` : ''}
            </div>
          </div>
          <div style="background:rgba(255,255,255,0.03);border:1px solid var(--admin-border);border-radius:10px;padding:12px;">
            <div style="font-size:0.72rem;color:var(--text-muted);text-transform:uppercase;">Pembeli</div>
            <div style="font-weight:600;color:#fff;margin-top:4px;">${escapeHtml(o.customer_contact || '-')}</div>
            <div style="font-size:0.78rem;color:var(--text-muted);margin-top:2px;">${escapeHtml(o.customer_email || '-')}</div>
          </div>
        </div>

        <div style="background:rgba(255,255,255,0.025);border:1px solid var(--admin-border);border-radius:10px;padding:12px;margin-bottom:14px;font-size:0.83rem;line-height:1.6;">
          <div><strong>Produk:</strong> ${escapeHtml(o.product_name || o.product_slug)} × <strong>${Number(o.quantity) || 1}</strong></div>
          <div><strong>Total Tagihan:</strong> ${formatIDR(o.total_amount)} ${o.voucher_code ? `(Voucher <code class="mono-code">${escapeHtml(o.voucher_code)}</code> -${formatIDR(o.discount_idr)})` : ''}</div>
          <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin-top:4px;">
            <strong>Status:</strong> ${renderPaymentBadge(o)} ${renderFulfillmentBadge(o)}
          </div>
          ${cryptoDetails.length ? `<div style="margin-top:6px;color:#cbd5e1;">${cryptoDetails.join(' · ')}</div>` : ''}
          ${o.digitalcore_order_id ? `<div style="margin-top:4px;"><strong>Upstream ID:</strong> <span class="mono-code">${escapeHtml(o.digitalcore_order_id)}</span></div>` : ''}
          <div style="margin-top:4px;font-size:0.76rem;color:var(--text-muted);">Dibuat: ${escapeHtml(formatDateWIB(o.created_at, true))} ${o.paid_at ? `· Lunas: ${escapeHtml(formatDateWIB(o.paid_at, true))}` : ''}</div>
        </div>

        ${
          o.fulfillment_error
            ? `<div style="background:rgba(239,68,68,0.12);border:1px solid rgba(239,68,68,0.32);color:#fca5a5;padding:10px 12px;border-radius:8px;font-size:0.8rem;margin-bottom:14px;">
                <strong>Catatan Error:</strong> ${escapeHtml(o.fulfillment_error)}
               </div>`
            : ''
        }

        <div style="margin-bottom:14px;">
          <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px;">
            <strong style="font-size:0.84rem;color:#fff;">🔑 Lisensi / Kredensial Terkirim (${keys.length})</strong>
            ${keys.length > 1 ? `<button type="button" class="btn-action-mini" data-copy-val="${escapeAttr(keys.join('\n'))}">Salin Semua Key</button>` : ''}
          </div>
          ${keysHtml}
        </div>

        <div style="display:flex;gap:8px;flex-wrap:wrap;justify-content:flex-end;border-top:1px solid var(--admin-border);padding-top:12px;">
          ${canRetry ? `<button type="button" class="btn-retry" data-detail-act="retry" data-inv="${escapeAttr(o.invoice_number)}">↻ Proses Ulang Fulfillment</button>` : ''}
          ${canForce ? `<button type="button" class="btn-nav" data-detail-act="force" data-inv="${escapeAttr(o.invoice_number)}">⚡ Force Fulfill</button>` : ''}
          ${canManual ? `<button type="button" class="btn-buy" data-detail-act="manual" data-inv="${escapeAttr(o.invoice_number)}">🔑 Kirim Key Manual</button>` : ''}
          ${canRefund ? `<button type="button" class="btn-nav" data-detail-act="refund" data-inv="${escapeAttr(o.invoice_number)}">↺ Tandai Refund</button>` : ''}
          <button type="button" class="btn-nav" style="color:#f87171;border-color:rgba(239,68,68,0.35);" data-detail-act="delete" data-inv="${escapeAttr(o.invoice_number)}">🗑️ Hapus Pesanan</button>
        </div>
      `;

      openModal(detailModal);
    }

    function openManualDeliverModal(invoice) {
      if (!manualModal) return;
      state.manualInvoice = invoice;
      const invEl = document.getElementById('mdInvoiceText');
      const keysEl = document.getElementById('mdKeysInput');
      if (invEl) invEl.textContent = invoice;
      if (keysEl) keysEl.value = '';
      openModal(manualModal);
    }

    async function executeOrderAction(action, invoice, btn = null) {
      const savedScrollY = window.scrollY;
      if (action === 'detail') {
        openOrderDetail(invoice);
        return;
      }
      if (action === 'manual') {
        closeModal(detailModal);
        openManualDeliverModal(invoice);
        return;
      }
      if (action === 'delete' && btn && !armConfirm(btn, '⚠️ Klik Sekali Lagi Hapus')) {
        return;
      }
      if (action === 'refund' && btn && !armConfirm(btn, '⚠️ Konfirmasi Refund?')) {
        return;
      }

      if (btn) btn.disabled = true;
      try {
        let res = null;
        if (action === 'retry') {
          res = await adminFetch('/api/admin/retry', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ invoice }),
          });
        } else if (action === 'force') {
          res = await adminFetch(`/api/admin/orders/${encodeURIComponent(invoice)}/force-fulfill`, { method: 'POST' });
        } else if (action === 'refund') {
          res = await adminFetch(`/api/admin/orders/${encodeURIComponent(invoice)}/mark-refunded`, { method: 'POST' });
        } else if (action === 'delete') {
          res = await adminFetch(`/api/admin/orders/${encodeURIComponent(invoice)}`, { method: 'DELETE' });
        }
        if (!res) return;
        const json = await res.json();
        if (!json.success) {
          showToast(json.error || 'Aksi pesanan gagal dijalankan', 'error');
          return;
        }
        closeModal(detailModal);
        showToast(json.message || 'Status pesanan berhasil diperbarui', 'success');
        await loadOrders({
          silent: true,
          focusKey: action === 'delete' ? null : invoice,
          savedScrollY,
        });
        loadStats({ force: true });
      } catch (err) {
        showToast('Terjadi kesalahan: ' + err.message, 'error');
      } finally {
        if (btn) btn.disabled = false;
      }
    }

    async function submitManualDeliver() {
      if (!state.manualInvoice) return;
      const invoice = state.manualInvoice;
      const raw = (document.getElementById('mdKeysInput')?.value || '').trim();
      const keys = raw.split(/\r?\n/).map((x) => x.trim()).filter(Boolean);
      if (keys.length === 0) {
        showToast('Masukkan minimal satu lisensi / serial key', 'warning');
        return;
      }

      const btn = document.getElementById('btnSubmitManualDeliver');
      const orig = btn ? btn.textContent : '';
      if (btn) {
        btn.disabled = true;
        btn.textContent = 'Mengirim...';
      }

      const savedScrollY = window.scrollY;
      try {
        const res = await adminFetch(`/api/admin/orders/${encodeURIComponent(invoice)}/manual-deliver-keys`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ keys }),
        });
        if (!res) return;
        const json = await res.json();
        if (!json.success) {
          showToast(json.error || 'Gagal mengirim lisensi manual', 'error');
          return;
        }
        closeModal(manualModal);
        showToast(json.message || 'Lisensi manual berhasil dikirim ke pembeli', 'success');
        await loadOrders({ silent: true, focusKey: invoice, savedScrollY });
        loadStats({ force: true });
      } catch (err) {
        showToast('Terjadi kesalahan: ' + err.message, 'error');
      } finally {
        if (btn) {
          btn.disabled = false;
          btn.textContent = orig;
        }
      }
    }

    async function loadOrders({ silent = false, focusKey = null, savedScrollY = null } = {}) {
      if (!silent) {
        tbody.innerHTML = `<tr><td colspan="${colCount}" style="text-align:center;padding:2.5rem;color:var(--text-muted);">Memuat data pesanan...</td></tr>`;
      }

      const searchTerm = (searchInput ? searchInput.value : '').trim();
      const needsClientFilter =
        !isOrdersPage ||
        searchTerm !== '' ||
        ['FAILED', 'HOLD', 'MANUAL'].includes(state.filter);

      const serverStatus = ['FAILED', 'HOLD', 'MANUAL'].includes(state.filter)
        ? ''
        : state.filter === 'ALL'
        ? ''
        : state.filter;
      const reqLimit = needsClientFilter ? (isOrdersPage ? 100 : 25) : state.perPage;
      const reqPage = needsClientFilter ? 1 : state.page;

      const qs = new URLSearchParams({
        page: String(reqPage),
        limit: String(reqLimit),
        status: serverStatus,
      });

      try {
        const res = await adminFetch(`/api/admin/orders?${qs.toString()}`);
        if (!res) return;
        const json = await res.json();
        if (!json.success) {
          if (!silent) {
            tbody.innerHTML = `<tr><td colspan="${colCount}" style="text-align:center;padding:2.5rem;color:#f87171;">${escapeHtml(json.error || 'Gagal memuat pesanan')}</td></tr>`;
          }
          return;
        }

        const rawList = Array.isArray(json.data) ? json.data : [];
        state.orders = rawList;
        state.total = Number(json.total ?? rawList.length) || rawList.length;

        const badge = document.getElementById('totalOrdersBadge');
        if (badge) {
          badge.textContent = `${state.total} Transaksi`;
        }

        if (needsClientFilter) {
          const filtered = filterOrdersClientSide(rawList);
          renderRows(isOrdersPage ? filtered : filtered.slice(0, 12), filtered.length, isOrdersPage);
        } else {
          renderRows(rawList, state.total, false);
        }

        if (focusKey || typeof savedScrollY === 'number') {
          restoreScrollAndFocusRow(tbody, focusKey, savedScrollY);
        }
      } catch (err) {
        if (!silent) {
          tbody.innerHTML = `<tr><td colspan="${colCount}" style="text-align:center;padding:2.5rem;color:#f87171;">Error koneksi: ${escapeHtml(err.message)}</td></tr>`;
        }
      }
    }

    tbody.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-order-act]');
      if (!btn) return;
      executeOrderAction(btn.dataset.orderAct, btn.dataset.inv, btn);
    });

    if (detailContent) {
      detailContent.addEventListener('click', (e) => {
        const copyBtn = e.target.closest('[data-copy-val]');
        if (copyBtn) {
          copyToClipboard(copyBtn.dataset.copyVal);
          return;
        }
        const actBtn = e.target.closest('[data-detail-act]');
        if (actBtn) {
          executeOrderAction(actBtn.dataset.detailAct, actBtn.dataset.inv, actBtn);
        }
      });
    }

    if (searchInput) {
      let searchTimer = null;
      searchInput.addEventListener('input', () => {
        if (searchTimer) clearTimeout(searchTimer);
        searchTimer = setTimeout(() => {
          state.page = 1;
          loadOrders({ silent: true });
        }, 220);
      });
    }

    filterButtons.forEach((btn) => {
      btn.addEventListener('click', (e) => {
        const current = e.currentTarget;
        state.filter = current.dataset.orderFilter || 'ALL';
        state.page = 1;
        filterButtons.forEach((b) => b.classList.toggle('active', b === current));
        loadOrders({ silent: false });
      });
    });

    const closeDetailBtn = document.getElementById('closeDetailModalBtn');
    if (closeDetailBtn) closeDetailBtn.addEventListener('click', () => closeModal(detailModal));

    ['closeManualDeliverModalBtn', 'cancelManualDeliverBtn'].forEach((id) => {
      const b = document.getElementById(id);
      if (b) b.addEventListener('click', () => closeModal(manualModal));
    });
    const submitMdBtn = document.getElementById('btnSubmitManualDeliver');
    if (submitMdBtn) submitMdBtn.addEventListener('click', submitManualDeliver);

    registerPageRefresh(() => loadOrders({ silent: true }));
    loadOrders({ silent: false });
    return true;
  }

  // =========================================================================
  // 7. REVIEWS & ETALASE CONTROLLER (reviews.html)
  // =========================================================================

  function initReviewsAndEtalaseController() {
    const wrap = document.getElementById('reviewsPageWrap');
    if (!wrap) return false;

    const tabEtalaseBtn = document.getElementById('tabBtnEtalase');
    const tabReviewsBtn = document.getElementById('tabBtnReviews');
    const sectionEtalase = document.getElementById('sectionEtalase');
    const sectionReviews = document.getElementById('sectionReviews');

    const etalaseTbody = document.getElementById('etalaseTableBody');
    const etalaseSearch = document.getElementById('searchEtalaseInput');
    const etalasePagination = document.getElementById('etalasePagination');

    const reviewsTbody = document.getElementById('reviewsTableBody');
    const reviewSearch = document.getElementById('searchReviewInput');
    const reviewProdFilter = document.getElementById('filterReviewProductSelect');
    const reviewsPagination = document.getElementById('reviewsPagination');

    const createModal = document.getElementById('createReviewModal');
    const editModal = document.getElementById('editReviewModal');

    const state = {
      etalase: [],
      etalaseFiltered: [],
      etalasePage: 1,
      etalasePerPage: 25,
      reviews: [],
      reviewsFiltered: [],
      reviewsPage: 1,
      reviewsPerPage: 25,
      activeTab: 'etalase',
    };

    function sortEtalaseDeterministic(list) {
      return list.slice().sort((a, b) => {
        const ao = Number(a.display_order) || 0;
        const bo = Number(b.display_order) || 0;
        if (ao > 0 && bo > 0 && ao !== bo) return ao - bo;
        if (ao > 0 && bo === 0) return -1;
        if (ao === 0 && bo > 0) return 1;
        const salesDiff = (Number(b.sales_count) || 0) - (Number(a.sales_count) || 0);
        if (salesDiff !== 0) return salesDiff;
        const nameDiff = stableCompareText(a.name || a.slug, b.name || b.slug);
        if (nameDiff !== 0) return nameDiff;
        return stableCompareText(a.slug, b.slug);
      });
    }

    function populateProductDropdowns() {
      const sorted = state.etalase.slice().sort((a, b) => stableCompareText(a.name || a.slug, b.name || b.slug));
      if (reviewProdFilter) {
        const current = reviewProdFilter.value;
        reviewProdFilter.innerHTML =
          '<option value="">Semua Produk</option>' +
          sorted.map((p) => `<option value="${escapeAttr(p.slug)}">${escapeHtml(p.name || p.slug)}</option>`).join('');
        reviewProdFilter.value = current;
      }
      const crSelect = document.getElementById('crProductSlug');
      if (crSelect) {
        const current = crSelect.value;
        crSelect.innerHTML =
          '<option value="">-- Pilih Produk --</option>' +
          sorted.map((p) => `<option value="${escapeAttr(p.slug)}">${escapeHtml(p.name || p.slug)}</option>`).join('');
        if (current) crSelect.value = current;
      }
    }

    function applyEtalaseFilterAndRender({ resetPage = false, focusKey = null, savedScrollY = null } = {}) {
      const q = (etalaseSearch ? etalaseSearch.value : '').trim().toLowerCase();
      const sorted = sortEtalaseDeterministic(state.etalase);
      state.etalaseFiltered = q
        ? sorted.filter((p) => String(p.name || '').toLowerCase().includes(q) || String(p.slug || '').toLowerCase().includes(q))
        : sorted;

      if (resetPage) state.etalasePage = 1;
      if (focusKey) {
        const idx = state.etalaseFiltered.findIndex((p) => `etalase-${p.slug}` === focusKey);
        if (idx >= 0) {
          state.etalasePage = Math.floor(idx / state.etalasePerPage) + 1;
        }
      }

      const cntPrio = document.getElementById('cntPrioritizedProds');
      if (cntPrio) cntPrio.textContent = String(state.etalase.filter((p) => Number(p.display_order) > 0).length);

      const countText = document.getElementById('etalaseProdCountText');
      if (countText) countText.textContent = `${state.etalaseFiltered.length} produk etalase`;

      renderEtalaseTable();
      if (focusKey || typeof savedScrollY === 'number') {
        restoreScrollAndFocusRow(etalaseTbody, focusKey, savedScrollY);
      }
    }

    function renderEtalaseTable() {
      if (!etalaseTbody) return;
      const pageInfo = paginateList(state.etalaseFiltered, state.etalasePage, state.etalasePerPage);
      state.etalasePage = pageInfo.page;

      if (pageInfo.total === 0) {
        etalaseTbody.innerHTML = '<tr><td colspan="6" style="text-align:center;padding:2.5rem;color:var(--text-muted);">Tidak ada produk etalase ditemukan.</td></tr>';
        renderPaginationBar(etalasePagination, pageInfo, 0, () => {});
        return;
      }

      etalaseTbody.innerHTML = pageInfo.slice
        .map((p) => {
          const logoUrl = escapeAttr(safeLogoUrl(p.logo));
          const sourceBadge =
            p.source === 'LOCAL'
              ? '<span class="status-pill paid">LOKAL</span>'
              : p.source === 'SILVEX'
              ? '<span class="status-pill warning">SILVEX</span>'
              : '<span class="pay-badge pay-badge-qris">DIGITALCORE</span>';
          const visBadge = p.is_active
            ? '<span class="status-pill paid">● Tampil</span>'
            : '<span class="status-pill muted">○ Tersembunyi</span>';

          return `
            <tr data-row-key="etalase-${escapeAttr(p.slug)}">
              <td>
                <div style="display:flex;align-items:center;gap:10px;min-width:200px;">
                  <img src="${logoUrl}" alt="" class="prod-thumb" onerror="this.onerror=null;this.src='${ADMIN_FALLBACK_LOGO}';">
                  <div style="min-width:0;">
                    <div style="font-weight:700;color:#fff;">${escapeHtml(p.name || p.slug)}</div>
                    <div class="mono-code" style="font-size:0.73rem;color:var(--text-muted);">${escapeHtml(p.slug)}</div>
                  </div>
                </div>
              </td>
              <td>
                <div style="display:flex;flex-direction:column;gap:4px;align-items:flex-start;">
                  ${sourceBadge}
                  <span style="font-size:0.74rem;color:var(--text-muted);">${escapeHtml(p.type || '-')}</span>
                </div>
              </td>
              <td>${visBadge}</td>
              <td style="text-align:center;">
                <input type="number" class="stat-input-num input-display-order" min="0" value="${Number(p.display_order) || 0}" aria-label="Prioritas tampil ${escapeAttr(p.name || p.slug)}">
              </td>
              <td style="text-align:center;">
                <input type="number" class="stat-input-num input-sales-count" min="0" value="${Number(p.sales_count) || 0}" aria-label="Jumlah terjual ${escapeAttr(p.name || p.slug)}">
              </td>
              <td style="text-align:right;">
                <button type="button" class="btn-table-action" data-etalase-save="${escapeAttr(p.slug)}">💾 Simpan</button>
              </td>
            </tr>
          `;
        })
        .join('');

      renderPaginationBar(
        etalasePagination,
        pageInfo,
        state.etalaseFiltered.length,
        ({ page, perPage }) => {
          state.etalasePage = page;
          state.etalasePerPage = perPage;
          renderEtalaseTable();
          window.scrollTo({ top: 0, behavior: 'smooth' });
        }
      );
    }

    async function saveEtalaseRow(tr, btn) {
      if (!tr) return;
      const rowKey = tr.getAttribute('data-row-key') || '';
      const slug = rowKey.replace(/^etalase-/, '');
      if (!slug) return;

      const orderInput = tr.querySelector('.input-display-order');
      const salesInput = tr.querySelector('.input-sales-count');
      const display_order = Math.max(0, parseInt(orderInput ? orderInput.value : '0', 10) || 0);
      const sales_count = Math.max(0, parseInt(salesInput ? salesInput.value : '0', 10) || 0);

      const origText = btn ? btn.textContent : '';
      if (btn) {
        btn.disabled = true;
        btn.textContent = '...';
      }

      const savedScrollY = window.scrollY;
      try {
        const res = await adminFetch(`/api/admin/products/${encodeURIComponent(slug)}/display-stats`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ display_order, sales_count }),
        });
        if (!res) return;
        const json = await res.json();
        if (!json.success) {
          showToast(json.error || 'Gagal menyimpan urutan etalase', 'error');
          return;
        }
        showToast('Prioritas etalase & terjual berhasil disimpan', 'success');
        await loadEtalaseProducts({
          silent: true,
          focusKey: `etalase-${slug}`,
          savedScrollY,
        });
      } catch (err) {
        showToast('Terjadi kesalahan: ' + err.message, 'error');
      } finally {
        if (btn) {
          btn.disabled = false;
          btn.textContent = origText;
        }
      }
    }

    async function loadEtalaseProducts({ silent = false, focusKey = null, savedScrollY = null } = {}) {
      if (!silent && etalaseTbody) {
        etalaseTbody.innerHTML = '<tr><td colspan="6" style="text-align:center;padding:2.5rem;color:var(--text-muted);">Memuat daftar produk etalase...</td></tr>';
      }
      try {
        const res = await adminFetch('/api/admin/etalase-products');
        let items = [];
        if (res) {
          const json = await res.json();
          if (json.success && Array.isArray(json.data) && json.data.length > 0) {
            items = json.data;
          }
        }
        if (items.length === 0) {
          const [dcRes, silRes, locRes] = await Promise.all([
            adminFetch('/api/admin/products'),
            adminFetch('/api/admin/silvex/products'),
            adminFetch('/api/admin/custom-products'),
          ]);
          const merged = [];
          for (const pair of [
            [dcRes, 'DIGITALCORE'],
            [silRes, 'SILVEX'],
            [locRes, 'LOCAL'],
          ]) {
            if (!pair[0]) continue;
            try {
              const j = await pair[0].json();
              if (j.success && Array.isArray(j.data)) {
                j.data.forEach((item) => {
                  merged.push({
                    slug: item.slug,
                    name: item.name,
                    original_name: item.original_name || item.name,
                    type: item.type,
                    logo: item.logo,
                    region: item.region,
                    is_active: item.is_active,
                    display_order: item.display_order || 0,
                    sales_count: item.sales_count || 0,
                    source: item.source || pair[1],
                  });
                });
              }
            } catch (_) {}
          }
          items = merged;
        }
        state.etalase = items;
        populateProductDropdowns();
        applyEtalaseFilterAndRender({ resetPage: !silent && !focusKey, focusKey, savedScrollY });
      } catch (err) {
        if (!silent && etalaseTbody) {
          etalaseTbody.innerHTML = `<tr><td colspan="6" style="text-align:center;padding:2.5rem;color:#f87171;">Error koneksi: ${escapeHtml(err.message)}</td></tr>`;
        }
      }
    }

    function applyReviewsFilterAndRender({ resetPage = false, focusKey = null, savedScrollY = null } = {}) {
      const q = (reviewSearch ? reviewSearch.value : '').trim().toLowerCase();
      const slugFilter = reviewProdFilter ? reviewProdFilter.value : '';

      state.reviewsFiltered = state.reviews.filter((r) => {
        if (slugFilter && r.product_slug !== slugFilter) return false;
        if (!q) return true;
        return (
          String(r.author_name || '').toLowerCase().includes(q) ||
          String(r.review_text || '').toLowerCase().includes(q) ||
          String(r.product_slug || '').toLowerCase().includes(q) ||
          String(r.order_invoice || '').toLowerCase().includes(q)
        );
      });

      if (resetPage) state.reviewsPage = 1;
      if (focusKey) {
        const idx = state.reviewsFiltered.findIndex((r) => `review-${r.id}` === focusKey);
        if (idx >= 0) {
          state.reviewsPage = Math.floor(idx / state.reviewsPerPage) + 1;
        }
      }

      const cntTotal = document.getElementById('cntTotalReviews');
      const cntVisible = document.getElementById('cntVisibleReviews');
      const countText = document.getElementById('reviewsCountText');
      if (cntTotal) cntTotal.textContent = String(state.reviews.length);
      if (cntVisible) cntVisible.textContent = String(state.reviews.filter((r) => r.is_visible).length);
      if (countText) countText.textContent = `${state.reviewsFiltered.length} ulasan`;

      renderReviewsTable();
      if (focusKey || typeof savedScrollY === 'number') {
        restoreScrollAndFocusRow(reviewsTbody, focusKey, savedScrollY);
      }
    }

    function renderReviewsTable() {
      if (!reviewsTbody) return;
      const pageInfo = paginateList(state.reviewsFiltered, state.reviewsPage, state.reviewsPerPage);
      state.reviewsPage = pageInfo.page;

      if (pageInfo.total === 0) {
        reviewsTbody.innerHTML = '<tr><td colspan="8" style="text-align:center;padding:2.5rem;color:var(--text-muted);">Belum ada ulasan yang cocok dengan filter.</td></tr>';
        renderPaginationBar(reviewsPagination, pageInfo, 0, () => {});
        return;
      }

      reviewsTbody.innerHTML = pageInfo.slice
        .map((r) => {
          const stars = '★'.repeat(Math.max(1, Math.min(5, Number(r.rating) || 5)));
          const prodItem = state.etalase.find((p) => p.slug === r.product_slug);
          const prodName = prodItem ? prodItem.name : r.product_slug;
          const visBadge = r.is_visible
            ? '<span class="status-pill paid">● Tampil</span>'
            : '<span class="status-pill muted">○ Disembunyikan</span>';

          return `
            <tr data-row-key="review-${r.id}">
              <td class="mono-code">#${r.id}</td>
              <td>
                <div style="font-weight:600;color:#fff;">${escapeHtml(prodName)}</div>
                <div class="mono-code" style="font-size:0.72rem;color:var(--text-muted);">${escapeHtml(r.product_slug)}</div>
              </td>
              <td>
                <div style="font-weight:600;">${escapeHtml(r.author_name || 'Anonim')}</div>
                ${r.order_invoice ? `<div class="mono-code" style="font-size:0.72rem;color:var(--text-muted);">${escapeHtml(r.order_invoice)}</div>` : ''}
              </td>
              <td style="color:#fbbf24;white-space:nowrap;">${stars} (${r.rating})</td>
              <td style="max-width:280px;line-height:1.45;">${escapeHtml(r.review_text || '-')}</td>
              <td>${visBadge}</td>
              <td style="font-size:0.76rem;color:var(--text-muted);">${escapeHtml(formatDateWIB(r.created_at))}</td>
              <td style="text-align:right;">
                <div class="action-group">
                  <button type="button" class="btn-table-action" data-rev-toggle="${r.id}">${r.is_visible ? '🙈 Sembunyikan' : '👁️ Tampilkan'}</button>
                  <button type="button" class="btn-table-action" data-rev-edit="${r.id}">✏️ Edit</button>
                  <button type="button" class="btn-table-action btn-del-review" data-rev-del="${r.id}">🗑️</button>
                </div>
              </td>
            </tr>
          `;
        })
        .join('');

      renderPaginationBar(
        reviewsPagination,
        pageInfo,
        state.reviewsFiltered.length,
        ({ page, perPage }) => {
          state.reviewsPage = page;
          state.reviewsPerPage = perPage;
          renderReviewsTable();
          window.scrollTo({ top: 0, behavior: 'smooth' });
        }
      );
    }

    async function loadReviews({ silent = false, focusKey = null, savedScrollY = null } = {}) {
      if (!silent && reviewsTbody) {
        reviewsTbody.innerHTML = '<tr><td colspan="8" style="text-align:center;padding:2.5rem;color:var(--text-muted);">Memuat daftar ulasan...</td></tr>';
      }
      try {
        const res = await adminFetch('/api/admin/reviews?limit=300');
        if (!res) return;
        const json = await res.json();
        if (!json.success) return;
        state.reviews = Array.isArray(json.data) ? json.data : [];
        applyReviewsFilterAndRender({ resetPage: !silent && !focusKey, focusKey, savedScrollY });
      } catch (_) {}
    }

    async function toggleReviewVisibility(id, btn) {
      const r = state.reviews.find((x) => x.id === Number(id));
      if (!r) return;
      const savedScrollY = window.scrollY;
      btn.disabled = true;
      try {
        const res = await adminFetch(`/api/admin/reviews/${r.id}`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            author_name: r.author_name,
            rating: r.rating,
            review_text: r.review_text,
            is_visible: !r.is_visible,
          }),
        });
        if (!res) return;
        const json = await res.json();
        if (!json.success) {
          showToast(json.error || 'Gagal memperbarui visibilitas ulasan', 'error');
          return;
        }
        showToast(r.is_visible ? 'Ulasan disembunyikan' : 'Ulasan ditampilkan', 'success');
        await loadReviews({ silent: true, focusKey: `review-${r.id}`, savedScrollY });
      } catch (err) {
        showToast('Terjadi kesalahan: ' + err.message, 'error');
      } finally {
        btn.disabled = false;
      }
    }

    async function deleteReview(id, btn) {
      if (!armConfirm(btn, '⚠️ Yakin?')) return;
      const savedScrollY = window.scrollY;
      btn.disabled = true;
      try {
        const res = await adminFetch(`/api/admin/reviews/${id}`, { method: 'DELETE' });
        if (!res) return;
        const json = await res.json();
        if (!json.success) {
          showToast(json.error || 'Gagal menghapus ulasan', 'error');
          return;
        }
        showToast('Ulasan berhasil dihapus', 'success');
        await loadReviews({ silent: true, savedScrollY });
      } catch (err) {
        showToast('Terjadi kesalahan: ' + err.message, 'error');
      }
    }

    function openEditReviewModal(id) {
      const r = state.reviews.find((x) => x.id === Number(id));
      if (!r || !editModal) return;
      const prod = state.etalase.find((p) => p.slug === r.product_slug);
      document.getElementById('erReviewId').value = String(r.id);
      document.getElementById('erProductTitle').value = prod ? `${prod.name} (${r.product_slug})` : r.product_slug;
      document.getElementById('erAuthorName').value = r.author_name || '';
      document.getElementById('erRating').value = String(r.rating || 5);
      document.getElementById('erReviewText').value = r.review_text || '';
      document.getElementById('erIsVisible').checked = Boolean(r.is_visible);
      openModal(editModal);
    }

    function switchTab(tabName) {
      state.activeTab = tabName;
      const isEtalase = tabName === 'etalase';
      if (tabEtalaseBtn) tabEtalaseBtn.classList.toggle('active', isEtalase);
      if (tabReviewsBtn) tabReviewsBtn.classList.toggle('active', !isEtalase);
      if (sectionEtalase) sectionEtalase.style.display = isEtalase ? 'block' : 'none';
      if (sectionReviews) sectionReviews.style.display = isEtalase ? 'none' : 'block';
    }

    if (tabEtalaseBtn) tabEtalaseBtn.addEventListener('click', () => switchTab('etalase'));
    if (tabReviewsBtn) tabReviewsBtn.addEventListener('click', () => switchTab('reviews'));

    if (etalaseTbody) {
      etalaseTbody.addEventListener('click', (e) => {
        const btn = e.target.closest('[data-etalase-save]');
        if (btn) saveEtalaseRow(btn.closest('tr'), btn);
      });
      etalaseTbody.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' && (e.target.classList.contains('input-display-order') || e.target.classList.contains('input-sales-count'))) {
          e.preventDefault();
          const tr = e.target.closest('tr');
          const btn = tr ? tr.querySelector('[data-etalase-save]') : null;
          saveEtalaseRow(tr, btn);
        }
      });
    }

    if (reviewsTbody) {
      reviewsTbody.addEventListener('click', (e) => {
        const tog = e.target.closest('[data-rev-toggle]');
        if (tog) return toggleReviewVisibility(tog.dataset.revToggle, tog);
        const edit = e.target.closest('[data-rev-edit]');
        if (edit) return openEditReviewModal(edit.dataset.revEdit);
        const del = e.target.closest('[data-rev-del]');
        if (del) return deleteReview(del.dataset.revDel, del);
      });
    }

    if (etalaseSearch) etalaseSearch.addEventListener('input', () => applyEtalaseFilterAndRender({ resetPage: true }));
    if (reviewSearch) reviewSearch.addEventListener('input', () => applyReviewsFilterAndRender({ resetPage: true }));
    if (reviewProdFilter) reviewProdFilter.addEventListener('change', () => applyReviewsFilterAndRender({ resetPage: true }));

    const openCreateBtn = document.getElementById('btnOpenCreateReviewModal');
    if (openCreateBtn) openCreateBtn.addEventListener('click', () => openModal(createModal));
    ['closeCreateReviewBtn', 'cancelCreateReviewBtn'].forEach((id) => {
      const b = document.getElementById(id);
      if (b) b.addEventListener('click', () => closeModal(createModal));
    });
    ['closeEditReviewBtn', 'cancelEditReviewBtn'].forEach((id) => {
      const b = document.getElementById(id);
      if (b) b.addEventListener('click', () => closeModal(editModal));
    });

    const createForm = document.getElementById('createReviewForm');
    if (createForm) {
      createForm.addEventListener('submit', async (e) => {
        e.preventDefault();
        const btn = document.getElementById('submitCreateReviewBtn');
        const orig = btn ? btn.textContent : '';
        if (btn) {
          btn.disabled = true;
          btn.textContent = 'Menyimpan...';
        }
        const savedScrollY = window.scrollY;
        try {
          const payload = {
            product_slug: document.getElementById('crProductSlug').value,
            author_name: document.getElementById('crAuthorName').value.trim(),
            rating: parseInt(document.getElementById('crRating').value, 10) || 5,
            review_text: document.getElementById('crReviewText').value.trim(),
            is_visible: document.getElementById('crIsVisible').checked,
          };
          const res = await adminFetch('/api/admin/reviews', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload),
          });
          if (!res) return;
          const json = await res.json();
          if (!json.success) {
            showToast(json.error || 'Gagal menyimpan ulasan', 'error');
            return;
          }
          createForm.reset();
          closeModal(createModal);
          switchTab('reviews');
          showToast('Ulasan manual berhasil ditambahkan', 'success');
          const createdId = json.data && json.data.id;
          await loadReviews({ silent: true, focusKey: createdId ? `review-${createdId}` : null, savedScrollY });
        } catch (err) {
          showToast('Terjadi kesalahan: ' + err.message, 'error');
        } finally {
          if (btn) {
            btn.disabled = false;
            btn.textContent = orig;
          }
        }
      });
    }

    const editForm = document.getElementById('editReviewForm');
    if (editForm) {
      editForm.addEventListener('submit', async (e) => {
        e.preventDefault();
        const id = document.getElementById('erReviewId').value;
        const btn = document.getElementById('submitEditReviewBtn');
        const orig = btn ? btn.textContent : '';
        if (btn) {
          btn.disabled = true;
          btn.textContent = 'Menyimpan...';
        }
        const savedScrollY = window.scrollY;
        try {
          const payload = {
            author_name: document.getElementById('erAuthorName').value.trim(),
            rating: parseInt(document.getElementById('erRating').value, 10) || 5,
            review_text: document.getElementById('erReviewText').value.trim(),
            is_visible: document.getElementById('erIsVisible').checked,
          };
          const res = await adminFetch(`/api/admin/reviews/${encodeURIComponent(id)}`, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload),
          });
          if (!res) return;
          const json = await res.json();
          if (!json.success) {
            showToast(json.error || 'Gagal memperbarui ulasan', 'error');
            return;
          }
          closeModal(editModal);
          showToast('Ulasan berhasil diperbarui', 'success');
          await loadReviews({ silent: true, focusKey: `review-${id}`, savedScrollY });
        } catch (err) {
          showToast('Terjadi kesalahan: ' + err.message, 'error');
        } finally {
          if (btn) {
            btn.disabled = false;
            btn.textContent = orig;
          }
        }
      });
    }

    const refreshBtn = document.getElementById('btnRefreshReviewsPage');
    if (refreshBtn) {
      refreshBtn.addEventListener('click', async () => {
        refreshBtn.disabled = true;
        await Promise.all([loadEtalaseProducts({ silent: true }), loadReviews({ silent: true })]);
        refreshBtn.disabled = false;
        showToast('Data etalase & ulasan diperbarui', 'info');
      });
    }

    registerPageRefresh(async () => {
      await Promise.all([loadEtalaseProducts({ silent: true }), loadReviews({ silent: true })]);
    });
    loadEtalaseProducts({ silent: false });
    loadReviews({ silent: false });
    return true;
  }

  // =========================================================================
  // 8. TRANSLATIONS CONTROLLER (translations.html)
  // =========================================================================

  function initTranslationsController() {
    const tbody = document.getElementById('translationsTableBody');
    if (!tbody) return false;

    const searchInput = document.getElementById('searchTransInput');
    const sortSelect = document.getElementById('sortTransSelect');
    const paginationEl = document.getElementById('translationsPagination');
    const filterButtons = Array.from(document.querySelectorAll('[data-tfilter]'));
    const modal = document.getElementById('editTransModal');

    const state = {
      all: [],
      filtered: [],
      filter: 'ALL',
      sort: 'name-asc',
      page: 1,
      perPage: 25,
    };

    function updateCounters() {
      const total = state.all.length;
      const translated = state.all.filter((x) => x.is_translated).length;
      const elTotal = document.getElementById('cntTotalProds');
      const elTrans = document.getElementById('cntTranslatedProds');
      const elPend = document.getElementById('cntPendingProds');
      if (elTotal) elTotal.textContent = String(total);
      if (elTrans) elTrans.textContent = String(translated);
      if (elPend) elPend.textContent = String(total - translated);
    }

    function applyFilterAndRender({ resetPage = false, focusKey = null, savedScrollY = null } = {}) {
      const q = (searchInput ? searchInput.value : '').trim().toLowerCase();
      let list = state.all.filter((p) => {
        if (state.filter === 'TRANSLATED' && !p.is_translated) return false;
        if (state.filter === 'PENDING' && p.is_translated) return false;
        if (!q) return true;
        return (
          String(p.name_id || '').toLowerCase().includes(q) ||
          String(p.name_en || '').toLowerCase().includes(q) ||
          String(p.slug || '').toLowerCase().includes(q) ||
          String(p.type_id || '').toLowerCase().includes(q)
        );
      });

      list = sortItemsByMode(list, state.sort, {
        getName: (p) => p.name_id || p.slug,
        getKey: (p) => p.slug,
        isPending: (p) => !p.is_translated,
      });

      state.filtered = list;
      if (resetPage) state.page = 1;
      if (focusKey) {
        const idx = list.findIndex((p) => p.slug === focusKey);
        if (idx >= 0) {
          state.page = Math.floor(idx / state.perPage) + 1;
        }
      }

      renderTable();
      if (focusKey || typeof savedScrollY === 'number') {
        restoreScrollAndFocusRow(tbody, focusKey, savedScrollY);
      }
    }

    function renderTable() {
      const pageInfo = paginateList(state.filtered, state.page, state.perPage);
      state.page = pageInfo.page;

      if (pageInfo.total === 0) {
        tbody.innerHTML = '<tr><td colspan="6" style="text-align:center;padding:2.5rem;color:var(--text-muted);">Tidak ada produk yang cocok dengan filter terjemahan.</td></tr>';
        renderPaginationBar(paginationEl, pageInfo, 0, () => {});
        return;
      }

      tbody.innerHTML = pageInfo.slice
        .map((p, idx) => {
          const rowNum = pageInfo.startIdx + idx + 1;
          const badge = p.is_translated
            ? '<span class="trans-status-badge badge-trans-done">● Terjemahan Siap</span>'
            : '<span class="trans-status-badge badge-trans-pending">○ Fallback ID</span>';

          return `
            <tr data-row-key="${escapeAttr(p.slug)}">
              <td class="mono-code" style="color:var(--text-muted);">${rowNum}</td>
              <td>
                <div style="font-weight:700;color:#fff;">${escapeHtml(p.name_id || p.slug)}</div>
                <div class="mono-code" style="font-size:0.73rem;color:var(--text-muted);">${escapeHtml(p.slug)} · ${escapeHtml(p.source || 'UPSTREAM')}</div>
              </td>
              <td>${escapeHtml(p.type_id || '-')}</td>
              <td>${badge}</td>
              <td style="color:${p.name_en ? '#a5b4fc' : 'var(--text-muted)'};">${escapeHtml(p.name_en || '(Belum diisi)')}</td>
              <td style="text-align:right;">
                <button type="button" class="btn-table-action" data-trans-edit="${escapeAttr(p.slug)}">🌐 Edit EN</button>
              </td>
            </tr>
          `;
        })
        .join('');

      renderPaginationBar(
        paginationEl,
        pageInfo,
        state.filtered.length,
        ({ page, perPage }) => {
          state.page = page;
          state.perPage = perPage;
          renderTable();
          window.scrollTo({ top: 0, behavior: 'smooth' });
        }
      );
    }

    function openEditTrans(slug) {
      const p = state.all.find((x) => x.slug === slug);
      if (!p || !modal) return;
      document.getElementById('modalProductSlugBadge').textContent = `slug: ${p.slug}`;
      document.getElementById('transProductSlug').value = p.slug;
      document.getElementById('origNameID').value = p.name_id || '';
      document.getElementById('origTypeID').value = p.type_id || '';
      document.getElementById('origRegionID').value = p.region_id || '';
      document.getElementById('origWarrantyID').value = p.warranty_id || '';
      document.getElementById('origDescID').value = p.description_id || '';
      document.getElementById('origTermsID').value = p.terms_id || '';

      document.getElementById('transNameEN').value = p.name_en || '';
      document.getElementById('transTypeEN').value = p.type_en || '';
      document.getElementById('transRegionEN').value = p.region_en || '';
      document.getElementById('transWarrantyEN').value = p.warranty_en || '';
      document.getElementById('transDescEN').value = p.description_en || '';
      document.getElementById('transTermsEN').value = p.terms_en || '';

      openModal(modal);
    }

    async function autoDraftEN() {
      const btn = document.getElementById('btnAutoDraft');
      const orig = btn ? btn.textContent : '';
      if (btn) {
        btn.disabled = true;
        btn.textContent = '✨ Menerjemahkan...';
      }
      try {
        const res = await adminFetch('/api/admin/translations/auto-draft', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            texts: {
              name: document.getElementById('origNameID').value.trim(),
              type: document.getElementById('origTypeID').value.trim(),
              region: document.getElementById('origRegionID').value.trim(),
              warranty: document.getElementById('origWarrantyID').value.trim(),
              description: document.getElementById('origDescID').value.trim(),
              terms: document.getElementById('origTermsID').value.trim(),
            },
          }),
        });
        if (!res) return;
        const json = await res.json();
        if (!json.success || !json.data) {
          showToast(json.error || 'Gagal membuat auto-draft EN', 'error');
          return;
        }
        const d = json.data;
        if (d.name) document.getElementById('transNameEN').value = d.name;
        if (d.type) document.getElementById('transTypeEN').value = d.type;
        if (d.region) document.getElementById('transRegionEN').value = d.region;
        if (d.warranty) document.getElementById('transWarrantyEN').value = d.warranty;
        if (d.description) document.getElementById('transDescEN').value = d.description;
        if (d.terms) document.getElementById('transTermsEN').value = d.terms;
        showToast('Draf terjemahan Bahasa Inggris berhasil disusun', 'success');
      } catch (err) {
        showToast('Terjadi kesalahan: ' + err.message, 'error');
      } finally {
        if (btn) {
          btn.disabled = false;
          btn.textContent = orig;
        }
      }
    }

    async function saveTranslation(e) {
      if (e) e.preventDefault();
      const slug = document.getElementById('transProductSlug').value;
      if (!slug) return;
      const btn = document.getElementById('btnSaveTranslation');
      const orig = btn ? btn.textContent : '';
      if (btn) {
        btn.disabled = true;
        btn.textContent = 'Menyimpan...';
      }

      const savedScrollY = window.scrollY;
      try {
        const res = await adminFetch(`/api/admin/translations/${encodeURIComponent(slug)}`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            name_en: document.getElementById('transNameEN').value.trim(),
            type_en: document.getElementById('transTypeEN').value.trim(),
            region_en: document.getElementById('transRegionEN').value.trim(),
            warranty_en: document.getElementById('transWarrantyEN').value.trim(),
            description_en: document.getElementById('transDescEN').value.trim(),
            terms_en: document.getElementById('transTermsEN').value.trim(),
          }),
        });
        if (!res) return;
        const json = await res.json();
        if (!json.success) {
          showToast(json.error || 'Gagal menyimpan terjemahan', 'error');
          return;
        }
        closeModal(modal);
        showToast('Terjemahan produk berhasil disimpan', 'success');
        await loadTranslations({ silent: true, focusKey: slug, savedScrollY });
      } catch (err) {
        showToast('Terjadi kesalahan: ' + err.message, 'error');
      } finally {
        if (btn) {
          btn.disabled = false;
          btn.textContent = orig;
        }
      }
    }

    async function loadTranslations({ silent = false, focusKey = null, savedScrollY = null } = {}) {
      if (!silent) {
        tbody.innerHTML = '<tr><td colspan="6" style="text-align:center;padding:2.5rem;color:var(--text-muted);">Memuat data terjemahan produk...</td></tr>';
      }
      try {
        const res = await adminFetch('/api/admin/translations');
        if (!res) return;
        const json = await res.json();
        if (!json.success) {
          if (!silent) {
            tbody.innerHTML = `<tr><td colspan="6" style="text-align:center;padding:2.5rem;color:#f87171;">${escapeHtml(json.error || 'Gagal memuat')}</td></tr>`;
          }
          return;
        }
        state.all = Array.isArray(json.data) ? json.data : [];
        updateCounters();
        applyFilterAndRender({ resetPage: !silent && !focusKey, focusKey, savedScrollY });
      } catch (err) {
        if (!silent) {
          tbody.innerHTML = `<tr><td colspan="6" style="text-align:center;padding:2.5rem;color:#f87171;">Error koneksi: ${escapeHtml(err.message)}</td></tr>`;
        }
      }
    }

    tbody.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-trans-edit]');
      if (btn) openEditTrans(btn.dataset.transEdit);
    });

    if (searchInput) searchInput.addEventListener('input', () => applyFilterAndRender({ resetPage: true }));
    if (sortSelect) {
      sortSelect.addEventListener('change', () => {
        state.sort = sortSelect.value || 'name-asc';
        applyFilterAndRender({ resetPage: true });
      });
    }
    filterButtons.forEach((btn) => {
      btn.addEventListener('click', (e) => {
        const current = e.currentTarget;
        state.filter = current.dataset.tfilter || 'ALL';
        filterButtons.forEach((b) => b.classList.toggle('active', b === current));
        applyFilterAndRender({ resetPage: true });
      });
    });

    const refreshBtn = document.getElementById('btnRefreshTranslations');
    if (refreshBtn) {
      refreshBtn.addEventListener('click', async () => {
        refreshBtn.disabled = true;
        await loadTranslations({ silent: true });
        refreshBtn.disabled = false;
        showToast('Daftar terjemahan diperbarui', 'info');
      });
    }

    ['btnCloseEditTransModal', 'btnCancelTransModal'].forEach((id) => {
      const b = document.getElementById(id);
      if (b) b.addEventListener('click', () => closeModal(modal));
    });

    const autoBtn = document.getElementById('btnAutoDraft');
    if (autoBtn) autoBtn.addEventListener('click', autoDraftEN);

    const form = document.getElementById('transForm');
    if (form) form.addEventListener('submit', saveTranslation);

    registerPageRefresh(() => loadTranslations({ silent: true }));
    loadTranslations({ silent: false });
    return true;
  }

  // =========================================================================
  // 9. VOUCHERS CONTROLLER (vouchers.html)
  // =========================================================================

  function initVouchersController() {
    const tbody = document.getElementById('vouchersTableBody');
    if (!tbody) return false;

    const searchInput = document.getElementById('searchVoucherInput');
    const paginationEl = document.getElementById('vouchersPagination');
    const form = document.getElementById('createVoucherForm');
    const genBtn = document.getElementById('btnGenCode');
    const refreshBtn = document.getElementById('btnRefreshVouchers');

    const state = {
      all: [],
      filtered: [],
      page: 1,
      perPage: 25,
    };

    function updateCounters() {
      const total = state.all.length;
      const active = state.all.filter((v) => v.is_active && (!v.max_usage || v.used_count < v.max_usage)).length;
      const used = state.all.reduce((acc, v) => acc + (Number(v.used_count) || 0), 0);

      const elTotal = document.getElementById('statTotalVouchers');
      const elActive = document.getElementById('statActiveVouchers');
      const elUsed = document.getElementById('statUsedVouchers');
      if (elTotal) elTotal.textContent = String(total);
      if (elActive) elActive.textContent = String(active);
      if (elUsed) elUsed.textContent = String(used);
    }

    function applyFilterAndRender({ resetPage = false, focusKey = null, savedScrollY = null } = {}) {
      const q = (searchInput ? searchInput.value : '').trim().toLowerCase();
      state.filtered = q
        ? state.all.filter(
            (v) =>
              String(v.code || '').toLowerCase().includes(q) ||
              String(v.note || '').toLowerCase().includes(q)
          )
        : state.all.slice();

      if (resetPage) state.page = 1;
      if (focusKey) {
        const idx = state.filtered.findIndex((v) => String(v.id) === String(focusKey) || v.code === focusKey);
        if (idx >= 0) {
          state.page = Math.floor(idx / state.perPage) + 1;
        }
      }

      renderTable();
      if (focusKey || typeof savedScrollY === 'number') {
        restoreScrollAndFocusRow(tbody, focusKey, savedScrollY);
      }
    }

    function renderTable() {
      const pageInfo = paginateList(state.filtered, state.page, state.perPage);
      state.page = pageInfo.page;

      if (pageInfo.total === 0) {
        tbody.innerHTML = '<tr><td colspan="8" style="text-align:center;padding:2.5rem;color:var(--text-muted);">Belum ada voucher yang diterbitkan.</td></tr>';
        renderPaginationBar(paginationEl, pageInfo, 0, () => {});
        return;
      }

      tbody.innerHTML = pageInfo.slice
        .map((v) => {
          const isExpired = v.expires_at && new Date(v.expires_at).getTime() < Date.now();
          const isExhausted = v.max_usage > 0 && v.used_count >= v.max_usage;
          let statusPill = '<span class="status-pill paid">● Aktif</span>';
          if (!v.is_active) statusPill = '<span class="status-pill muted">○ Nonaktif</span>';
          else if (isExpired) statusPill = '<span class="status-pill warning">⏰ Kedaluwarsa</span>';
          else if (isExhausted) statusPill = '<span class="status-pill failed">Habis Kuota</span>';

          const sigPill =
            v.signature_valid !== false
              ? '<span class="status-pill paid">✓ HMAC Valid</span>'
              : '<span class="status-pill failed">⚠️ Invalid</span>';

          return `
            <tr data-row-key="voucher-${v.id}">
              <td>
                <div class="mono-code" style="font-weight:700;color:#fff;">${escapeHtml(v.code)}</div>
                ${v.note ? `<div style="font-size:0.72rem;color:var(--text-muted);">${escapeHtml(v.note)}</div>` : ''}
              </td>
              <td class="money-cell" style="color:#34d399;">-${formatIDR(v.discount_idr)}</td>
              <td class="mono-code">${v.used_count || 0} / ${v.max_usage || '∞'}</td>
              <td class="money-cell">${v.min_spend_idr > 0 ? formatIDR(v.min_spend_idr) : 'Tanpa minimal'}</td>
              <td style="font-size:0.78rem;color:var(--text-muted);">${v.expires_at ? escapeHtml(formatDateWIB(v.expires_at)) : 'Selamanya'}</td>
              <td>${sigPill}</td>
              <td>${statusPill}</td>
              <td style="text-align:right;">
                <div class="action-group">
                  <button type="button" class="btn-table-action" data-voucher-toggle="${v.id}">${v.is_active ? '⏸️ Nonaktifkan' : '▶️ Aktifkan'}</button>
                  <button type="button" class="btn-table-action btn-del-review" data-voucher-del="${v.id}">🗑️</button>
                </div>
              </td>
            </tr>
          `;
        })
        .join('');

      renderPaginationBar(
        paginationEl,
        pageInfo,
        state.filtered.length,
        ({ page, perPage }) => {
          state.page = page;
          state.perPage = perPage;
          renderTable();
          window.scrollTo({ top: 0, behavior: 'smooth' });
        }
      );
    }

    async function loadVouchers({ silent = false, focusKey = null, savedScrollY = null } = {}) {
      if (!silent) {
        tbody.innerHTML = '<tr><td colspan="8" style="text-align:center;padding:2.5rem;color:var(--text-muted);">Memuat daftar voucher...</td></tr>';
      }
      try {
        const res = await adminFetch('/api/admin/vouchers');
        if (!res) return;
        const json = await res.json();
        if (!json.success) return;
        state.all = Array.isArray(json.data) ? json.data : [];
        updateCounters();
        applyFilterAndRender({ resetPage: !silent && !focusKey, focusKey, savedScrollY });
      } catch (_) {}
    }

    if (genBtn) {
      genBtn.addEventListener('click', () => {
        const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
        let rand = '';
        for (let i = 0; i < 6; i += 1) {
          rand += chars.charAt(Math.floor(Math.random() * chars.length));
        }
        const vCode = document.getElementById('vCode');
        if (vCode) vCode.value = `DIGI-${rand}`;
      });
    }

    if (form) {
      form.addEventListener('submit', async (e) => {
        e.preventDefault();
        const btn = document.getElementById('btnSubmitVoucher');
        const orig = btn ? btn.textContent : '';
        if (btn) {
          btn.disabled = true;
          btn.textContent = 'Menerbitkan...';
        }
        const expiresVal = document.getElementById('vExpiresAt')?.value;
        const payload = {
          code: document.getElementById('vCode').value.trim().toUpperCase(),
          discount_idr: parseInt(document.getElementById('vDiscount').value, 10) || 0,
          max_usage: parseInt(document.getElementById('vMaxUsage').value, 10) || 10,
          min_spend_idr: parseInt(document.getElementById('vMinSpend').value, 10) || 0,
          expires_at: expiresVal ? new Date(expiresVal).toISOString() : '',
          note: document.getElementById('vNote').value.trim(),
          admin_password: document.getElementById('vAdminPassword').value,
        };

        const savedScrollY = window.scrollY;
        try {
          const res = await adminFetch('/api/admin/vouchers', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload),
          });
          if (!res) return;
          const json = await res.json();
          if (!json.success) {
            showToast(json.error || 'Gagal menerbitkan voucher', 'error');
            return;
          }
          form.reset();
          document.getElementById('vMaxUsage').value = '10';
          document.getElementById('vMinSpend').value = '0';
          showToast(json.message || 'Voucher berhasil diterbitkan', 'success');
          const createdId = json.data && json.data.id;
          await loadVouchers({
            silent: true,
            focusKey: createdId ? `voucher-${createdId}` : null,
            savedScrollY,
          });
        } catch (err) {
          showToast('Terjadi kesalahan: ' + err.message, 'error');
        } finally {
          if (btn) {
            btn.disabled = false;
            btn.textContent = orig;
          }
        }
      });
    }

    tbody.addEventListener('click', async (e) => {
      const togBtn = e.target.closest('[data-voucher-toggle]');
      if (togBtn) {
        const id = togBtn.dataset.voucherToggle;
        const savedScrollY = window.scrollY;
        togBtn.disabled = true;
        try {
          const res = await adminFetch(`/api/admin/vouchers/${id}/toggle`, { method: 'POST' });
          if (!res) return;
          const json = await res.json();
          if (!json.success) {
            showToast(json.error || 'Gagal mengubah status voucher', 'error');
            return;
          }
          showToast('Status voucher diperbarui', 'success');
          await loadVouchers({ silent: true, focusKey: `voucher-${id}`, savedScrollY });
        } catch (err) {
          showToast('Terjadi kesalahan: ' + err.message, 'error');
        } finally {
          togBtn.disabled = false;
        }
        return;
      }

      const delBtn = e.target.closest('[data-voucher-del]');
      if (delBtn) {
        if (!armConfirm(delBtn, '⚠️ Yakin?')) return;
        const id = delBtn.dataset.voucherDel;
        const savedScrollY = window.scrollY;
        delBtn.disabled = true;
        try {
          const res = await adminFetch(`/api/admin/vouchers/${id}`, { method: 'DELETE' });
          if (!res) return;
          const json = await res.json();
          if (!json.success) {
            showToast(json.error || 'Gagal menghapus voucher', 'error');
            return;
          }
          showToast('Voucher berhasil dihapus', 'success');
          await loadVouchers({ silent: true, savedScrollY });
        } catch (err) {
          showToast('Terjadi kesalahan: ' + err.message, 'error');
        }
      }
    });

    if (searchInput) searchInput.addEventListener('input', () => applyFilterAndRender({ resetPage: true }));
    if (refreshBtn) {
      refreshBtn.addEventListener('click', async () => {
        refreshBtn.disabled = true;
        await loadVouchers({ silent: true });
        refreshBtn.disabled = false;
        showToast('Daftar voucher diperbarui', 'info');
      });
    }

    registerPageRefresh(() => loadVouchers({ silent: true }));
    loadVouchers({ silent: false });
    return true;
  }

  // =========================================================================
  // 10. ANNOUNCEMENT POPUP CONTROLLER (announcement.html)
  // =========================================================================

  function initAnnouncementController() {
    const titleIdInput = document.getElementById('announcementTitleID');
    if (!titleIdInput) return false;

    const activeSwitch = document.getElementById('announcementIsActive');
    const statusWrap = document.getElementById('statusHeaderWrap');
    const statusPill = document.getElementById('statusBadgePill');
    const statusDesc = document.getElementById('statusDescText');
    const bannerPreview = document.getElementById('announcementBannerPreview');
    const bannerUrlInput = document.getElementById('announcementBannerUrl');
    const fileInput = document.getElementById('announcementFileInput');
    const uploadStatus = document.getElementById('uploadStatusText');
    const presetChips = Array.from(document.querySelectorAll('.preset-chip'));
    const englishToggleBtn = document.getElementById('btnToggleEnglishSection');
    const englishAccordion = document.getElementById('englishAccordionContent');
    const accordionArrow = document.getElementById('accordionArrow');
    const testModal = document.getElementById('announcementTestModal');

    function syncStatusBanner() {
      const on = Boolean(activeSwitch && activeSwitch.checked);
      if (statusWrap) {
        statusWrap.classList.toggle('is-active', on);
        statusWrap.classList.toggle('is-inactive', !on);
      }
      if (statusPill) {
        statusPill.className = `status-badge-pill ${on ? 'active' : 'inactive'}`;
        statusPill.textContent = on ? '● AKTIF' : '○ NONAKTIF';
      }
      if (statusDesc) {
        statusDesc.textContent = on
          ? 'Popup pengumuman AKTIF dan akan ditampilkan kepada pengunjung baru toko.'
          : 'Saat ini popup pengumuman disembunyikan dan tidak akan muncul di toko.';
      }
    }

    function syncBannerPreview(url) {
      const clean = safeLogoUrl(url, '/logo/gambar/alert.png');
      if (bannerPreview) bannerPreview.src = clean;
      presetChips.forEach((chip) => {
        chip.classList.toggle('active', (chip.dataset.url || '') === url);
      });
    }

    async function loadAnnouncement() {
      try {
        const res = await adminFetch('/api/admin/announcement');
        if (!res) return;
        const json = await res.json();
        if (!json.success || !json.data) return;
        const d = json.data;

        if (activeSwitch) activeSwitch.checked = Boolean(d.is_active);
        titleIdInput.value = d.title || '';
        document.getElementById('announcementContentID').value = d.content || '';
        document.getElementById('announcementTitleEN').value = d.title_en || '';
        document.getElementById('announcementContentEN').value = d.content_en || '';
        document.getElementById('announcementActionTextID').value = d.action_text || '';
        document.getElementById('announcementActionTextEN').value = d.action_text_en || '';
        document.getElementById('announcementActionUrl').value = d.action_url || '';

        const url = d.banner_url || '/logo/gambar/alert.png';
        if (bannerUrlInput) bannerUrlInput.value = url;
        syncBannerPreview(url);
        syncStatusBanner();

        const lastEl = document.getElementById('announcementLastUpdatedText');
        if (lastEl) {
          lastEl.textContent = d.updated_at ? `Diperbarui: ${formatDateWIB(d.updated_at)}` : 'Tersinkron dengan server';
        }
      } catch (_) {}
    }

    async function saveAnnouncement() {
      const isActive = Boolean(activeSwitch && activeSwitch.checked);
      const title = titleIdInput.value.trim();
      const content = document.getElementById('announcementContentID').value.trim();
      if (isActive && !title) {
        showToast('Judul pengumuman wajib diisi jika status aktif', 'warning');
        return;
      }

      const payload = {
        is_active: isActive,
        title,
        content,
        title_en: document.getElementById('announcementTitleEN').value.trim(),
        content_en: document.getElementById('announcementContentEN').value.trim(),
        action_text: document.getElementById('announcementActionTextID').value.trim(),
        action_text_en: document.getElementById('announcementActionTextEN').value.trim(),
        action_url: document.getElementById('announcementActionUrl').value.trim(),
        banner_url: (bannerUrlInput ? bannerUrlInput.value.trim() : '') || '/logo/gambar/alert.png',
      };

      const btns = ['btnSaveAnnouncementTop', 'btnSaveAnnouncementBottom']
        .map((id) => document.getElementById(id))
        .filter(Boolean);
      btns.forEach((b) => {
        b.disabled = true;
      });

      try {
        const res = await adminFetch('/api/admin/announcement', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        });
        if (!res) return;
        const json = await res.json();
        if (!json.success) {
          showToast(json.error || 'Gagal menyimpan pengumuman', 'error');
          return;
        }
        const lastEl = document.getElementById('announcementLastUpdatedText');
        if (lastEl) lastEl.textContent = `Diperbarui: ${formatDateWIB(Date.now())}`;
        showToast('Pengumuman toko berhasil disimpan', 'success');
      } catch (err) {
        showToast('Terjadi kesalahan: ' + err.message, 'error');
      } finally {
        btns.forEach((b) => {
          b.disabled = false;
        });
      }
    }

    function openPreviewModal() {
      if (!testModal) return;
      const bannerUrl = safeLogoUrl(bannerUrlInput ? bannerUrlInput.value.trim() : '', '/logo/gambar/alert.png');
      document.getElementById('testModalBannerImg').src = bannerUrl;
      document.getElementById('testModalTitle').textContent = titleIdInput.value.trim() || 'PENGUMUMAN TOKO';
      document.getElementById('testModalDateText').textContent = formatDateWIB(Date.now());
      document.getElementById('testModalBody').textContent =
        document.getElementById('announcementContentID').value.trim() || 'Isi pengumuman toko akan tampil di sini.';

      const actWrap = document.getElementById('testModalActionWrap');
      const actLink = document.getElementById('testModalActionLink');
      const actText = document.getElementById('announcementActionTextID').value.trim();
      const actUrl = document.getElementById('announcementActionUrl').value.trim();
      if (actWrap && actLink) {
        if (actUrl) {
          actWrap.style.display = 'block';
          actLink.textContent = actText || 'Lihat Selengkapnya ➔';
        } else {
          actWrap.style.display = 'none';
        }
      }
      openModal(testModal);
    }

    if (activeSwitch) activeSwitch.addEventListener('change', syncStatusBanner);
    presetChips.forEach((chip) => {
      chip.addEventListener('click', () => {
        const url = chip.dataset.url || '/logo/gambar/alert.png';
        if (bannerUrlInput) bannerUrlInput.value = url;
        syncBannerPreview(url);
      });
    });
    if (bannerUrlInput) {
      bannerUrlInput.addEventListener('input', () => syncBannerPreview(bannerUrlInput.value.trim()));
    }

    if (fileInput) {
      fileInput.addEventListener('change', async () => {
        const file = fileInput.files && fileInput.files[0];
        if (!file) return;
        const fd = new FormData();
        fd.append('banner', file);
        if (uploadStatus) {
          uploadStatus.style.display = 'block';
          uploadStatus.style.color = '#93c5fd';
          uploadStatus.textContent = 'Mengupload gambar banner...';
        }
        try {
          const res = await adminFetch('/api/admin/announcement/upload', { method: 'POST', body: fd });
          if (!res) return;
          const json = await res.json();
          if (!json.success || !json.url) {
            if (uploadStatus) {
              uploadStatus.style.color = '#f87171';
              uploadStatus.textContent = json.error || 'Upload banner gagal';
            }
            showToast(json.error || 'Upload banner gagal', 'error');
            return;
          }
          if (bannerUrlInput) bannerUrlInput.value = json.url;
          syncBannerPreview(json.url);
          if (uploadStatus) {
            uploadStatus.style.color = '#34d399';
            uploadStatus.textContent = `Banner terunggah: ${json.url}`;
          }
          showToast('Gambar banner berhasil diunggah', 'success');
        } catch (err) {
          showToast('Gagal upload banner: ' + err.message, 'error');
        }
      });
    }

    if (englishToggleBtn && englishAccordion) {
      englishToggleBtn.addEventListener('click', () => {
        const willOpen = !englishAccordion.classList.contains('open');
        englishAccordion.classList.toggle('open', willOpen);
        if (accordionArrow) accordionArrow.textContent = willOpen ? '▲ Tutup' : '▼ Klik untuk Buka';
      });
    }

    ['btnSaveAnnouncementTop', 'btnSaveAnnouncementBottom'].forEach((id) => {
      const b = document.getElementById(id);
      if (b) b.addEventListener('click', saveAnnouncement);
    });
    ['btnTestModalTop', 'btnTestModalBottom'].forEach((id) => {
      const b = document.getElementById(id);
      if (b) b.addEventListener('click', openPreviewModal);
    });
    ['btnTestModalClose', 'btnTestModalNever', 'btnTestModalOk'].forEach((id) => {
      const b = document.getElementById(id);
      if (b) b.addEventListener('click', () => closeModal(testModal));
    });

    registerPageRefresh(loadAnnouncement);
    loadAnnouncement();
    return true;
  }

  // =========================================================================
  // 11. SETTINGS & DATABASE MAINTENANCE CONTROLLER (settings.html)
  // =========================================================================

  function initSettingsController() {
    const rateInput = document.getElementById('cfgUsdRate');
    if (!rateInput) return false;

    const dcToggle = document.getElementById('cfgDigitalCoreEnabled');
    const dcBadge = document.getElementById('badgeDcSwitchState');
    const silToggle = document.getElementById('cfgSilvexEnabled');
    const silBadge = document.getElementById('badgeSilvexSwitchState');
    const dcFreezeToggle = document.getElementById('cfgDigitalCoreFreeze');
    const dcFreezeBadge = document.getElementById('badgeDcFreezeState');
    const silFreezeToggle = document.getElementById('cfgSilvexFreeze');
    const silFreezeBadge = document.getElementById('badgeSilvexFreezeState');
    const dbModal = document.getElementById('dbMaintenanceModal');

    function syncSwitchBadge(input, badge) {
      if (!input || !badge) return;
      const on = Boolean(input.checked);
      badge.textContent = on ? '● ON (AKTIF)' : '○ OFF (NONAKTIF)';
      badge.style.background = on ? 'rgba(16, 185, 129, 0.2)' : 'rgba(148, 163, 184, 0.16)';
      badge.style.color = on ? '#34d399' : '#94a3b8';
    }

    function syncFreezeBadge(input, badge) {
      if (!input || !badge) return;
      const on = Boolean(input.checked);
      badge.textContent = on ? '❄️ FROZEN (AKTIF)' : '○ OFF (NONAKTIF)';
      badge.style.background = on ? 'rgba(56, 189, 248, 0.2)' : 'rgba(148, 163, 184, 0.16)';
      badge.style.color = on ? '#38bdf8' : '#94a3b8';
    }

    async function loadSettings() {
      try {
        const res = await adminFetch('/api/admin/settings');
        if (!res) return;
        const json = await res.json();
        if (!json.success || !json.data) return;
        const d = json.data;

        rateInput.value = d.usd_rate || '18000';
        document.getElementById('cfgMarginPct').value = d.margin_percent || '25';
        document.getElementById('cfgMarginFixed').value = d.margin_fixed || '2000';
        document.getElementById('cfgMaxSurgePct').value = d.max_surge_disable_percent || '50';
        if (dcToggle) dcToggle.checked = d.digitalcore_enabled !== 'false';
        if (silToggle) silToggle.checked = d.silvex_enabled !== 'false';
        if (dcFreezeToggle) dcFreezeToggle.checked = d.digitalcore_freeze_new === 'true';
        if (silFreezeToggle) silFreezeToggle.checked = d.silvex_freeze_new === 'true';
        syncSwitchBadge(dcToggle, dcBadge);
        syncSwitchBadge(silToggle, silBadge);
        syncFreezeBadge(dcFreezeToggle, dcFreezeBadge);
        syncFreezeBadge(silFreezeToggle, silFreezeBadge);
      } catch (_) {}
    }

    async function saveSettings() {
      const rateNum = parseFloat(rateInput.value || '0');
      if (Number.isNaN(rateNum) || rateNum < 16000) {
        showToast('Kurs USD/USDT minimal Rp 16.000 untuk keamanan modal toko', 'warning');
        return;
      }

      const btn = document.getElementById('btnSaveSettings');
      const orig = btn ? btn.textContent : '';
      if (btn) {
        btn.disabled = true;
        btn.textContent = 'Menyimpan...';
      }

      try {
        const payload = {
          usd_rate: String(rateNum),
          margin_percent: String(document.getElementById('cfgMarginPct').value || '25'),
          margin_fixed: String(document.getElementById('cfgMarginFixed').value || '2000'),
          max_surge_disable_percent: String(document.getElementById('cfgMaxSurgePct').value || '50'),
          digitalcore_enabled: dcToggle && dcToggle.checked ? 'true' : 'false',
          silvex_enabled: silToggle && silToggle.checked ? 'true' : 'false',
          digitalcore_freeze_new: dcFreezeToggle && dcFreezeToggle.checked ? 'true' : 'false',
          silvex_freeze_new: silFreezeToggle && silFreezeToggle.checked ? 'true' : 'false',
        };
        const res = await adminFetch('/api/admin/settings', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        });
        if (!res) return;
        const json = await parseApiJson(res);
        if (!json.success) {
          showToast(json.error || 'Gagal menyimpan pengaturan', 'error');
          return;
        }
        showToast('Pengaturan harga & provider berhasil disimpan', 'success');
      } catch (err) {
        showToast('Terjadi kesalahan: ' + err.message, 'error');
      } finally {
        if (btn) {
          btn.disabled = false;
          btn.textContent = orig;
        }
      }
    }

    async function loadDbMaintenanceStats() {
      try {
        const res = await adminFetch('/api/admin/maintenance/stats');
        if (!res) return;
        const json = await res.json();
        if (!json.success || !json.data) return;
        const s = json.data;

        const sizeStr = s.database_size_formatted || '-';
        const elBadge = document.getElementById('dbSizeBadge');
        const elModalSize = document.getElementById('modalCurrentDbSize');
        if (elBadge) elBadge.textContent = `💾 Ukuran: ${sizeStr}`;
        if (elModalSize) elModalSize.textContent = sizeStr;

        const map = {
          dbStatsTotalOrders: s.total_orders,
          dbStatsExpiredOrders: s.expired_cancelled_orders,
          dbStatsOrdersWithKeys: s.paid_orders,
          dbStatsOldKeysCount: s.orders_with_keys_older_3_days,
          dbStatsAdminLogs: s.total_login_logs,
          dbStatsFailedLogs: s.failed_login_logs,
          dbStatsCachedProducts: s.cached_products_count,
          dbStatsVouchers: s.total_vouchers,
        };
        Object.keys(map).forEach((id) => {
          const el = document.getElementById(id);
          if (el) el.textContent = String(map[id] ?? 0);
        });
      } catch (_) {}
    }

    function syncDbCheckboxes() {
      const toggles = [
        ['cleanOrdersCheck', 'cleanOrdersOptions', 'flex'],
        ['cleanKeysCheck', 'cleanKeysOptions', 'block'],
        ['cleanLogsCheck', 'cleanLogsOptions', 'block'],
        ['cleanVouchersCheck', 'cleanVouchersOptions', 'block'],
      ];
      toggles.forEach(([chkId, optId, mode]) => {
        const chk = document.getElementById(chkId);
        const opt = document.getElementById(optId);
        if (chk && opt) opt.style.display = chk.checked ? mode : 'none';
      });
      const ordersScope = document.getElementById('cleanOrdersScope');
      const ordersDays = document.getElementById('cleanOrdersDays');
      if (ordersScope && ordersDays) {
        ordersDays.style.display = ordersScope.value === 'older_than' ? 'inline-block' : 'none';
      }
    }

    async function submitDatabaseClean() {
      const password = (document.getElementById('cleanAdminPassword')?.value || '').trim();
      if (!password) {
        showToast('Masukkan password admin untuk konfirmasi', 'warning');
        return;
      }

      const payload = {
        admin_password: password,
        clean_orders: Boolean(document.getElementById('cleanOrdersCheck')?.checked),
        orders_scope: document.getElementById('cleanOrdersScope')?.value || 'expired',
        orders_older_than_days: parseInt(document.getElementById('cleanOrdersDays')?.value || '7', 10) || 7,
        clean_delivered_keys: Boolean(document.getElementById('cleanKeysCheck')?.checked),
        delivered_keys_older_than_days: parseInt(document.getElementById('cleanKeysDays')?.value || '7', 10) || 7,
        clean_login_logs: Boolean(document.getElementById('cleanLogsCheck')?.checked),
        login_logs_scope: document.getElementById('cleanLogsScope')?.value || 'older_than_7',
        clean_vouchers: Boolean(document.getElementById('cleanVouchersCheck')?.checked),
        vouchers_scope: document.getElementById('cleanVouchersScope')?.value || 'expired_or_used',
        clean_cached_products: Boolean(document.getElementById('cleanCachedProductsCheck')?.checked),
        vacuum: Boolean(document.getElementById('vacuumDbCheck')?.checked),
      };

      const btn = document.getElementById('btnSubmitDbClean');
      const orig = btn ? btn.textContent : '';
      if (btn) {
        btn.disabled = true;
        btn.textContent = 'Membersihkan...';
      }

      try {
        const res = await adminFetch('/api/admin/maintenance/clean', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        });
        if (!res) return;
        const json = await res.json();
        if (!json.success) {
          showToast(json.error || 'Pembersihan database gagal', 'error');
          return;
        }
        document.getElementById('cleanAdminPassword').value = '';
        closeModal(dbModal);
        showToast(json.message || 'Pembersihan database selesai dijalankan', 'success');
        await loadDbMaintenanceStats();
      } catch (err) {
        showToast('Terjadi kesalahan: ' + err.message, 'error');
      } finally {
        if (btn) {
          btn.disabled = false;
          btn.textContent = orig;
        }
      }
    }

    if (dcToggle) dcToggle.addEventListener('change', () => syncSwitchBadge(dcToggle, dcBadge));
    if (silToggle) silToggle.addEventListener('change', () => syncSwitchBadge(silToggle, silBadge));
    if (dcFreezeToggle) dcFreezeToggle.addEventListener('change', () => syncFreezeBadge(dcFreezeToggle, dcFreezeBadge));
    if (silFreezeToggle) silFreezeToggle.addEventListener('change', () => syncFreezeBadge(silFreezeToggle, silFreezeBadge));

    const saveBtn = document.getElementById('btnSaveSettings');
    if (saveBtn) saveBtn.addEventListener('click', saveSettings);

    const openDbBtn = document.getElementById('btnOpenDbMaintenance');
    if (openDbBtn) {
      openDbBtn.addEventListener('click', () => {
        syncDbCheckboxes();
        loadDbMaintenanceStats();
        openModal(dbModal);
      });
    }
    ['closeDbMaintenanceModalBtn', 'closeDbMaintenanceModalBtn2'].forEach((id) => {
      const b = document.getElementById(id);
      if (b) b.addEventListener('click', () => closeModal(dbModal));
    });
    ['cleanOrdersCheck', 'cleanKeysCheck', 'cleanLogsCheck', 'cleanVouchersCheck', 'cleanOrdersScope'].forEach((id) => {
      const el = document.getElementById(id);
      if (el) el.addEventListener('change', syncDbCheckboxes);
    });
    const cleanSubmitBtn = document.getElementById('btnSubmitDbClean');
    if (cleanSubmitBtn) cleanSubmitBtn.addEventListener('click', submitDatabaseClean);

    registerPageRefresh(async () => {
      await Promise.all([loadSettings(), loadDbMaintenanceStats()]);
    });
    loadSettings();
    loadDbMaintenanceStats();
    return true;
  }

  // =========================================================================
  // 12. SECURITY LOGS CONTROLLER (security.html)
  // =========================================================================

  function initSecurityController() {
    const tbody = document.getElementById('secLogsTableBody');
    if (!tbody) return false;

    const filterButtons = Array.from(document.querySelectorAll('[data-sec-filter]'));
    const sortDescBtn = document.getElementById('btnSecOrderDesc');
    const sortAscBtn = document.getElementById('btnSecOrderAsc');
    const limitSelect = document.getElementById('secLimitSelect');
    const searchInput = document.getElementById('secSearchInput');
    const prevBtn = document.getElementById('btnSecPrev');
    const nextBtn = document.getElementById('btnSecNext');

    const state = {
      status: 'ALL',
      order: 'DESC',
      limit: 50,
      page: 1,
      total: 0,
      search: '',
    };

    function syncOrderButtons() {
      const isDesc = state.order === 'DESC';
      if (sortDescBtn) {
        sortDescBtn.style.background = isDesc ? 'rgba(99, 102, 241, 0.28)' : 'transparent';
        sortDescBtn.style.borderColor = isDesc ? 'rgba(129, 140, 248, 0.4)' : 'transparent';
        sortDescBtn.style.color = isDesc ? '#fff' : 'var(--text-muted)';
      }
      if (sortAscBtn) {
        sortAscBtn.style.background = !isDesc ? 'rgba(99, 102, 241, 0.28)' : 'transparent';
        sortAscBtn.style.borderColor = !isDesc ? 'rgba(129, 140, 248, 0.4)' : 'transparent';
        sortAscBtn.style.color = !isDesc ? '#fff' : 'var(--text-muted)';
      }
    }

    async function loadSecurityStats() {
      try {
        const res = await adminFetch('/api/admin/security/stats');
        if (!res) return;
        const json = await res.json();
        if (!json.success || !json.data) return;
        const d = json.data;

        const successTotal = Number(d.total_success) || 0;
        const failedTotal = Number(d.total_failed) || 0;

        document.getElementById('secStatSuccess').textContent = String(successTotal);
        document.getElementById('secStatFailed').textContent = String(failedTotal);
        document.getElementById('countAllLogs').textContent = String(successTotal + failedTotal);
        document.getElementById('countSuccessLogs').textContent = String(successTotal);
        document.getElementById('countFailedLogs').textContent = String(failedTotal);

        const lastIp = document.getElementById('secStatLastFailedIP');
        const lastMeta = document.getElementById('secStatLastFailedMeta');
        if (lastIp) lastIp.textContent = d.last_failed_ip || '-';
        if (lastMeta) {
          lastMeta.textContent = d.last_failed_at
            ? `User "${d.last_failed_user || '-'}" · ${formatDateWIB(d.last_failed_at)}`
            : 'Tidak ada upaya gagal tercatat';
        }

        const cur = d.current_session || {};
        const curIp = document.getElementById('secStatCurrentIP');
        const curMeta = document.getElementById('secStatCurrentMeta');
        if (curIp) curIp.textContent = cur.ip_address || '-';
        if (curMeta) {
          curMeta.textContent = `${cur.location || 'Lokasi tidak diketahui'} · ${cur.device_info || 'Browser Admin'}`;
        }
      } catch (_) {}
    }

    async function loadSecurityLogs() {
      const offset = (state.page - 1) * state.limit;
      const qs = new URLSearchParams({
        status: state.status === 'ALL' ? '' : state.status,
        order: state.order,
        limit: String(state.limit),
        offset: String(offset),
        search: state.search,
      });

      try {
        const res = await adminFetch(`/api/admin/security/logs?${qs.toString()}`);
        if (!res) return;
        const json = await res.json();
        if (!json.success || !json.data) return;

        const logs = Array.isArray(json.data.logs) ? json.data.logs : [];
        state.total = Number(json.data.total) || 0;
        const totalPages = Math.max(1, Math.ceil(state.total / state.limit));

        if (logs.length === 0) {
          tbody.innerHTML = '<tr><td colspan="7" style="text-align:center;padding:2.5rem;color:var(--text-muted);">Tidak ada log keamanan ditemukan.</td></tr>';
        } else {
          tbody.innerHTML = logs
            .map((l) => {
              const isOk = String(l.status || '').toUpperCase() === 'SUCCESS';
              const statusPill = isOk
                ? '<span class="status-pill paid">Berhasil</span>'
                : '<span class="status-pill failed">Ditolak</span>';
              return `
                <tr>
                  <td style="white-space:nowrap;font-size:0.8rem;">${escapeHtml(formatDateWIB(l.login_at, true))}</td>
                  <td class="mono-code" style="font-weight:600;color:#fff;">${escapeHtml(l.username || '-')}</td>
                  <td>${statusPill}</td>
                  <td class="mono-code" style="color:#93c5fd;">${escapeHtml(l.ip_address || '-')}</td>
                  <td>${escapeHtml(l.location || '-')}</td>
                  <td style="font-size:0.78rem;color:#cbd5e1;">${escapeHtml(l.device_info || l.user_agent || '-')}</td>
                  <td style="font-size:0.78rem;color:${isOk ? 'var(--text-muted)' : '#fca5a5'};">${escapeHtml(l.failure_reason || (isOk ? 'Login sukses' : '-'))}</td>
                </tr>
              `;
            })
            .join('');
        }

        const infoEl = document.getElementById('secPaginationInfo');
        const indEl = document.getElementById('secPageIndicator');
        if (infoEl) {
          const start = state.total === 0 ? 0 : offset + 1;
          const end = Math.min(offset + logs.length, state.total);
          infoEl.textContent = `Menampilkan ${start}–${end} dari ${state.total} log`;
        }
        if (indEl) indEl.textContent = `Hal ${state.page} / ${totalPages}`;
        if (prevBtn) prevBtn.disabled = state.page <= 1;
        if (nextBtn) nextBtn.disabled = state.page >= totalPages;
      } catch (err) {
        tbody.innerHTML = `<tr><td colspan="7" style="text-align:center;padding:2.5rem;color:#f87171;">Gagal memuat log keamanan: ${escapeHtml(err.message)}</td></tr>`;
      }
    }

    // Use e.currentTarget so clicks on child <span id="countFailedLogs"> work properly
    filterButtons.forEach((btn) => {
      btn.addEventListener('click', (e) => {
        const current = e.currentTarget;
        state.status = current.dataset.secFilter || 'ALL';
        state.page = 1;
        filterButtons.forEach((b) => b.classList.toggle('active', b === current));
        loadSecurityLogs();
      });
    });

    if (sortDescBtn) {
      sortDescBtn.addEventListener('click', () => {
        state.order = 'DESC';
        state.page = 1;
        syncOrderButtons();
        loadSecurityLogs();
      });
    }
    if (sortAscBtn) {
      sortAscBtn.addEventListener('click', () => {
        state.order = 'ASC';
        state.page = 1;
        syncOrderButtons();
        loadSecurityLogs();
      });
    }
    if (limitSelect) {
      limitSelect.addEventListener('change', () => {
        state.limit = parseInt(limitSelect.value, 10) || 50;
        state.page = 1;
        loadSecurityLogs();
      });
    }
    if (searchInput) {
      let timer = null;
      searchInput.addEventListener('input', () => {
        if (timer) clearTimeout(timer);
        timer = setTimeout(() => {
          state.search = searchInput.value.trim();
          state.page = 1;
          loadSecurityLogs();
        }, 250);
      });
    }
    if (prevBtn) {
      prevBtn.addEventListener('click', () => {
        if (state.page > 1) {
          state.page -= 1;
          loadSecurityLogs();
        }
      });
    }
    if (nextBtn) {
      nextBtn.addEventListener('click', () => {
        const totalPages = Math.max(1, Math.ceil(state.total / state.limit));
        if (state.page < totalPages) {
          state.page += 1;
          loadSecurityLogs();
        }
      });
    }

    const refreshBtn = document.getElementById('btnRefreshSecurity');
    if (refreshBtn) {
      refreshBtn.addEventListener('click', async () => {
        refreshBtn.disabled = true;
        await Promise.all([loadSecurityStats(), loadSecurityLogs()]);
        refreshBtn.disabled = false;
        showToast('Log keamanan diperbarui', 'info');
      });
    }

    syncOrderButtons();
    registerPageRefresh(async () => {
      await Promise.all([loadSecurityStats(), loadSecurityLogs()]);
    });
    loadSecurityStats();
    loadSecurityLogs();
    return true;
  }

  // =========================================================================
  // 13. BOOTSTRAP ON DOM READY
  // =========================================================================

  document.addEventListener('DOMContentLoaded', () => {
    // Redirect unauthenticated visitors (all admin pages except login)
    if (!window.location.pathname.includes('/admin/login') && !getToken()) {
      redirectToLogin();
      return;
    }

    setupGlobalModalDismiss();
    setupAppShellNavigation();

    // DigitalCore Catalog (products.html)
    initUpstreamCatalogController({
      tbodyId: 'adminProductsTableBody',
      apiEndpoint: '/api/admin/products',
      searchId: 'searchProdInput',
      sortId: 'sortProdSelect',
      paginationId: 'productsPagination',
      filterAttr: 'data-pfilter',
      modalId: 'editProductModal',
      badgeTotalId: 'totalProdsBadge',
      cntTotalId: 'cntTotalProds',
      cntActiveId: 'cntActiveProds',
      cntHiddenId: 'cntHiddenProds',
      cntCustomId: 'cntCustomProds',
      containLogo: false,
      enableLogoPicker: false,
      smartSilvexStock: false,
      ids: {
        logoPreview: 'edProdLogo',
        origName: 'edOriginalName',
        slug: 'edProdSlug',
        usd: 'edProdUSD',
        modalIdr: 'edProdModalIDR',
        envPrice: 'edProdEnvPrice',
        isActive: 'edIsActive',
        isForceOut: 'edIsForceOutOfStock',
        customName: 'edCustomName',
        customType: 'edCustomType',
        defaultTypeNotice: 'edDefaultTypeNotice',
        customRegion: 'edCustomRegion',
        defaultRegionNotice: 'edDefaultRegionNotice',
        customWarranty: 'edCustomWarranty',
        defaultWarrantyNotice: 'edDefaultWarrantyNotice',
        customStock: 'edCustomStock',
        defaultStockNotice: 'edDefaultStockNotice',
        customPrice: 'edCustomPrice',
        minPriceNotice: 'edMinPriceNotice',
        promoPrice: 'edPromoPrice',
        minPromoNotice: 'edMinPromoNotice',
        customDesc: 'edCustomDesc',
        customTerms: 'edCustomTerms',
        closeBtn: 'closeEditModalBtn',
        cancelBtn: 'btnCancelEdit',
        saveBtn: 'btnSaveProduct',
        resetBtn: 'btnResetProduct',
      },
    });

    // Silvex AI Catalog (silvex-products.html)
    initUpstreamCatalogController({
      tbodyId: 'adminSilvexTableBody',
      apiEndpoint: '/api/admin/silvex/products',
      searchId: 'searchSilvexInput',
      sortId: 'sortSilvexSelect',
      paginationId: 'silvexPagination',
      filterAttr: 'data-sfilter',
      modalId: 'editSilvexModal',
      badgeTotalId: 'totalSilvexBadge',
      cntTotalId: 'cntTotalSilvex',
      cntActiveId: 'cntActiveSilvex',
      cntHiddenId: 'cntHiddenSilvex',
      cntCustomId: null,
      containLogo: true,
      enableLogoPicker: true,
      smartSilvexStock: true,
      ids: {
        logoPreview: 'edSilvexLogoPreview',
        logoPresetContainer: 'silvexLogoPresetButtons',
        customLogoInput: 'edSilvexCustomLogo',
        clearLogoBtn: 'btnClearSilvexLogo',
        origName: 'edSilvexOriginalName',
        slug: 'edSilvexSlug',
        usd: 'edSilvexUSD',
        modalIdr: 'edSilvexModalIDR',
        envPrice: 'edSilvexEnvPrice',
        isActive: 'edSilvexIsActive',
        isForceOut: 'edSilvexIsForceOutOfStock',
        customName: 'edSilvexCustomName',
        customType: 'edSilvexCustomType',
        defaultTypeNotice: 'edSilvexDefaultTypeNotice',
        customRegion: 'edSilvexCustomRegion',
        defaultRegionNotice: 'edSilvexDefaultRegionNotice',
        customWarranty: 'edSilvexCustomWarranty',
        defaultWarrantyNotice: 'edSilvexDefaultWarrantyNotice',
        customStock: 'edSilvexCustomStock',
        defaultStockNotice: 'edSilvexDefaultStockNotice',
        customPrice: 'edSilvexCustomPrice',
        minPriceNotice: 'edSilvexMinPriceNotice',
        promoPrice: 'edSilvexPromoPrice',
        minPromoNotice: 'edSilvexMinPromoNotice',
        customDesc: 'edSilvexCustomDesc',
        customTerms: 'edSilvexCustomTerms',
        closeBtn: 'closeSilvexModalBtn',
        cancelBtn: 'btnCancelSilvexEdit',
        saveBtn: 'btnSaveSilvexProduct',
        resetBtn: 'btnResetSilvexProduct',
      },
    });

    initLocalProductsController();
    initOrdersController();
    initReviewsAndEtalaseController();
    initTranslationsController();
    initVouchersController();
    initAnnouncementController();
    initSettingsController();
    initSecurityController();
  });
})();
