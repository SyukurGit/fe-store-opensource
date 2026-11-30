// Digimest Frontend Catalog, Quick Lookup & Announcement Engine

let allProducts = [];

// Format Currency
function formatCurrency(amountIDR, amountUSD = 0) {
  if (window.DigimestCurrency && typeof window.DigimestCurrency.format === 'function') {
    return window.DigimestCurrency.format(amountIDR, amountUSD);
  }
  return 'Rp ' + Number(amountIDR || 0).toLocaleString('id-ID');
}

function formatIDR(num) {
  return formatCurrency(num, 0);
}

// Toast helper
function showToast(msg) {
  if (window.DigimestUtils && typeof window.DigimestUtils.showToast === 'function') {
    window.DigimestUtils.showToast(msg);
    return;
  }
  const toast = document.getElementById('toast');
  if (!toast) return;
  toast.textContent = msg;
  toast.classList.add('show');
  setTimeout(() => toast.classList.remove('show'), 2500);
}

// LocalStorage History Helpers
function getHistory() {
  const handler = window.DigimestOrders || window.DigihubOrders || window.StoreKuOrders;
  return handler ? handler.getOrders() : [];
}

function saveHistoryItem(item) {
  const handler = window.DigimestOrders || window.DigihubOrders || window.StoreKuOrders;
  if (handler) handler.saveOrder(item);
}

function updateHistoryBadge() {
  const handler = window.DigimestOrders || window.DigihubOrders || window.StoreKuOrders;
  if (handler) {
    handler.updateBadge();
    return;
  }
  const badge = document.getElementById('heroHistoryBadge');
  if (!badge) return;
  const count = getHistory().length;
  if (count > 0) {
    badge.textContent = String(count);
    badge.style.display = 'inline-flex';
  } else {
    badge.style.display = 'none';
  }
}

function escapeHtml(str) {
  if (!str) return '';
  return String(str).replace(/[&<>'"]/g, tag => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', "'": '&#39;', '"': '&quot;'
  }[tag] || tag));
}

// Quick Order Lookup Hero Controller
function initHeroLookup() {
  const form = document.getElementById('heroLookupForm');
  const input = document.getElementById('heroLookupInput');
  const historyBtn = document.getElementById('heroHistoryBtn');
  const isEn = document.documentElement.lang === 'en' || window.location.pathname.startsWith('/en');

  if (form && input) {
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      const code = input.value.trim();
      if (!code) {
        input.focus();
        showToast(isEn ? 'Enter your invoice number or claim code first.' : 'Masukkan nomor invoice atau kode klaim terlebih dahulu.');
        return;
      }
      const targetUrl = (isEn ? '/en/claim?code=' : '/claim?code=') + encodeURIComponent(code);
      window.location.href = targetUrl;
    });
  }

  historyBtn?.addEventListener('click', openHistoryModal);
}

// Render Products Grid
function renderProducts(products) {
  const grid = document.getElementById('productsGrid');
  const empty = document.getElementById('emptyCatalog');
  const loading = document.getElementById('loadingCatalog');
  const countBadge = document.getElementById('catalogCountBadge');
  const isEn = document.documentElement.lang === 'en' || window.location.pathname.startsWith('/en');

  if (loading) loading.style.display = 'none';

  if (countBadge) {
    const count = Array.isArray(products) ? products.length : 0;
    countBadge.textContent = isEn ? `${count} Products` : `${count} Produk`;
  }

  if (!products || products.length === 0) {
    if (grid) grid.style.display = 'none';
    if (empty) empty.style.display = 'flex';
    return;
  }

  if (empty) empty.style.display = 'none';
  if (grid) grid.style.display = 'grid';

  const prodBaseUrl = isEn ? '/en/product?slug=' : '/product?slug=';

  grid.innerHTML = products.map(p => {
    const isOut = p.stock <= 0 || !!p.isForceOutOfStock;
    const stockDisplay = isOut
      ? (isEn ? 'Sold Out' : 'Habis')
      : (p.stockCapped ? (isEn ? '>1000 Stock' : 'Stok >1000') : (isEn ? `${p.stock} Stock` : `Stok ${p.stock}`));
    const logoSrc = window.DigimestUtils?.safeUrl
      ? window.DigimestUtils.safeUrl(p.logo, '/logo/digimest_icon.png')
      : (p.logo || '/logo/digimest_icon.png');
    const rawSold = (p.salesCount !== undefined && p.salesCount !== null)
      ? p.salesCount
      : p.sales_count;
    const soldCount = Number(rawSold) || 0;
    const prodLink = prodBaseUrl + encodeURIComponent(p.slug || '');

    return `
      <article class="product-card ${isOut ? 'out-of-stock' : ''}">
        <a class="prod-card-link" href="${prodLink}">
          <div class="prod-media-head">
            <img src="${escapeHtml(logoSrc)}" alt="${escapeHtml(p.name)}" class="prod-logo" loading="lazy" onerror="this.onerror=null;this.src='/logo/digimest_icon.png'">
            <div class="prod-media-badges">
              ${p.hasPromo ? `<span class="promo-stamp tabular-num">-${p.discountPercent}%</span>` : ''}
              <span class="badge badge-stock ${isOut ? 'empty' : ''}">${stockDisplay}</span>
            </div>
          </div>

          <div class="prod-card-body">
            <div class="prod-header-meta">
              <span class="prod-category">${escapeHtml(p.type || (isEn ? 'Digital License' : 'Lisensi Digital'))}</span>
              ${soldCount > 0 ? `<span class="prod-sold-badge tabular-num">${soldCount} ${isEn ? 'sold' : 'terjual'}</span>` : ''}
            </div>
            <h3 class="prod-title" title="${escapeHtml(p.name)}">${escapeHtml(p.name)}</h3>
            <p class="prod-desc">${escapeHtml(p.description || (isEn ? 'Verified digital license with guided activation.' : 'Lisensi digital terverifikasi siap pakai.'))}</p>
            <div class="prod-tags-row">
              ${p.warranty ? `<span class="badge badge-warranty">${escapeHtml(p.warranty)}</span>` : ''}
              ${p.region ? `<span class="badge badge-region">${escapeHtml(p.region)}</span>` : ''}
            </div>
          </div>

          <div class="prod-footer">
            <div class="price-wrap">
              ${p.hasPromo ? `<span class="price-original-striked">${formatCurrency(p.referencePriceIDR)}</span>` : ''}
              <span class="price-amount">${formatCurrency(p.priceIDR)}</span>
            </div>
            <span class="btn-buy-catalog ${isOut ? 'btn-buy-out' : ''}">
              ${isOut ? (isEn ? 'Sold Out' : 'Habis') : (isEn ? 'Buy Now' : 'Beli')}
            </span>
          </div>
        </a>
      </article>
    `;
  }).join('');
}

// Filter and Search
function applyFilterAndSearch() {
  const query = (document.getElementById('searchInput')?.value || '').trim().toLowerCase();
  const activeFilterBtn = document.querySelector('.tag-btn.active');
  const filterCat = activeFilterBtn?.dataset?.filter || 'all';

  const filtered = allProducts.filter(p => {
    const fullSearchText = `${p.name || ''} ${p.description || ''} ${p.type || ''} ${p.category || ''}`.toLowerCase();
    const nameMatch = !query || fullSearchText.includes(query);
    if (!nameMatch) return false;

    if (filterCat === 'all') return true;
    if (filterCat === 'ai') return /(^|\W)(ai|artificial intelligence|gpt|gemini|chatgpt|claude|lovable|elevenlabs|midjourney|perplexity|cursor|deepseek|copilot|openai|anthropic)(\W|$)/i.test(fullSearchText);
    if (filterCat === 'vpn') return /(^|\W)(vpn|nord|shield|surfshark|express|cyberghost|mullvad|proxy|wireguard)(\W|$)/i.test(fullSearchText);
    if (filterCat === 'stream') return /(^|\W)(stream|streaming|youtube|netflix|spotify|media|disney|prime|hbo|apple tv|deezer|vidio|wetv)(\W|$)/i.test(fullSearchText);
    if (filterCat === 'edu') return /(^|\W)(edu|education|edukasi|coursera|duolingo|adobe|notion|canva|skillshare|udemy|grammarly|microsoft)(\W|$)/i.test(fullSearchText);

    return true;
  });

  renderProducts(filtered);
}

// History Modal Helpers
function openHistoryModal() {
  const orderHandler = window.DigimestOrders || window.DigihubOrders || window.StoreKuOrders;
  if (orderHandler && typeof orderHandler.openModal === 'function') {
    orderHandler.openModal('historyListContainer', 'historyModal');
    return;
  }
  const modal = document.getElementById('historyModal');
  if (modal) {
    modal.classList.add('open');
    document.body.classList.add('modal-open');
  }
}

function closeHistoryModal() {
  const orderHandler = window.DigimestOrders || window.DigihubOrders || window.StoreKuOrders;
  if (orderHandler && typeof orderHandler.closeModal === 'function') {
    orderHandler.closeModal('historyModal');
    return;
  }
  const modal = document.getElementById('historyModal');
  if (modal) {
    modal.classList.remove('open');
    document.body.classList.remove('modal-open');
  }
}

// Enhanced Search Controller
function initEnhancedSearch() {
  const searchInput = document.getElementById('searchInput');
  const searchClearBtn = document.getElementById('searchClearBtn');
  const searchSubmitBtn = document.getElementById('searchSubmitBtn');
  if (!searchInput) return;

  function handleSearchInput() {
    const val = searchInput.value.trim();
    if (searchClearBtn) {
      searchClearBtn.style.display = val.length > 0 ? 'inline-flex' : 'none';
    }
    applyFilterAndSearch();
  }

  function handleSearchSubmit() {
    applyFilterAndSearch();
    const target = document.getElementById('productsGrid') || document.getElementById('loadingCatalog');
    if (target) {
      const rect = target.getBoundingClientRect();
      if (rect.top < 72 || rect.top > window.innerHeight * 0.65) {
        const topOffset = rect.top + window.pageYOffset - 84;
        window.scrollTo({ top: topOffset, behavior: 'smooth' });
      }
    }
  }

  searchInput.addEventListener('input', handleSearchInput);
  searchInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      handleSearchSubmit();
    }
  });
  searchSubmitBtn?.addEventListener('click', (e) => {
    e.preventDefault();
    handleSearchSubmit();
  });
  searchClearBtn?.addEventListener('click', (e) => {
    e.preventDefault();
    searchInput.value = '';
    searchClearBtn.style.display = 'none';
    searchInput.focus();
    applyFilterAndSearch();
  });
}

function showCatalogError(isEn) {
  const loadingEl = document.getElementById('loadingCatalog');
  if (!loadingEl) return;
  loadingEl.innerHTML = `
    <div class="catalog-error-state">
      <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
        <circle cx="12" cy="12" r="10"></circle>
        <line x1="12" y1="8" x2="12" y2="12"></line>
        <line x1="12" y1="16" x2="12.01" y2="16"></line>
      </svg>
      <strong>${isEn ? 'Catalog is temporarily unavailable' : 'Katalog sedang tidak dapat dimuat'}</strong>
      <p>${isEn ? 'Please check your connection and try again.' : 'Silakan periksa koneksi Anda lalu coba lagi.'}</p>
      <a href="">${isEn ? 'Reload Page' : 'Muat Ulang Halaman'}</a>
    </div>
  `;
}

// Lifecycle Init
document.addEventListener('DOMContentLoaded', async () => {
  initHeroLookup();
  updateHistoryBadge();
  initEnhancedSearch();

  const isEn = document.documentElement.lang === 'en' || window.location.pathname.startsWith('/en');

  try {
    const productsUrl = window.digimestApi ? window.digimestApi('/api/products') : '/api/products';
    const res = await fetch(productsUrl);
    const data = await res.json();
    if (data.success && data.data) {
      allProducts = data.data;
      renderProducts(allProducts);
    } else {
      showCatalogError(isEn);
    }
  } catch (e) {
    showCatalogError(isEn);
  }

  document.querySelectorAll('.tag-btn').forEach(btn => {
    btn.addEventListener('click', (e) => {
      document.querySelectorAll('.tag-btn').forEach(b => b.classList.remove('active'));
      e.currentTarget.classList.add('active');
      applyFilterAndSearch();
    });
  });

  document.getElementById('openHistoryBtn')?.addEventListener('click', openHistoryModal);
  document.getElementById('closeHistoryBtn')?.addEventListener('click', closeHistoryModal);

  window.addEventListener('click', (e) => {
    if (e.target.id === 'historyModal') {
      closeHistoryModal();
    }
  });

  function refreshPrices() {
    if (allProducts && allProducts.length > 0) {
      applyFilterAndSearch();
    }
  }

  window.addEventListener('currencychange', refreshPrices);
  window.addEventListener('appconfigloaded', refreshPrices);

  initStoreAnnouncement();
});

// Store Announcement Popup Engine
async function initStoreAnnouncement() {
  const modal = document.getElementById('announcementModal');
  if (!modal) return;

  let annVersion = '1';

  function closeModal(actionType) {
    modal.classList.remove('open');
    document.body.classList.remove('modal-open');
    setTimeout(() => {
      modal.style.display = 'none';
    }, 200);

    try {
      sessionStorage.setItem('digimest_announcement_session_closed', annVersion);
      if (actionType === 'never') {
        localStorage.setItem('digimest_announcement_dismissed_ver', annVersion);
      }
    } catch (e) {}
  }

  document.getElementById('btnAnnouncementNever')?.addEventListener('click', () => closeModal('never'));
  document.getElementById('btnAnnouncementOk')?.addEventListener('click', () => closeModal('ok'));
  document.getElementById('btnAnnouncementClose')?.addEventListener('click', () => closeModal('close'));

  modal.addEventListener('click', (e) => {
    if (e.target === modal) closeModal('close');
  });

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && modal.classList.contains('open')) {
      closeModal('close');
    }
  });

  const path = window.location.pathname.replace(/\/+$/, '') || '/';
  const isRoot = path === '/' || path === '/index.html' || path === '/en' || path === '/en/index.html';
  if (!isRoot) return;

  const isEn = (document.documentElement && document.documentElement.lang === 'en') || path.startsWith('/en');

  try {
    const apiUrl = window.digimestApi ? window.digimestApi('/api/announcement') : '/api/announcement';
    const res = await fetch(apiUrl);
    if (!res.ok) return;
    const json = await res.json();
    if (!json.success || !json.data) return;

    const ann = json.data;
    if (!ann.is_active || !ann.title) return;

    annVersion = String(ann.updated_at || '1');
    const dismissedVer = localStorage.getItem('digimest_announcement_dismissed_ver');
    const sessionClosedVer = sessionStorage.getItem('digimest_announcement_session_closed');
    if (dismissedVer === annVersion || sessionClosedVer === annVersion) return;

    const titleEl = document.getElementById('announcementTitle');
    const bodyEl = document.getElementById('announcementBody');
    const bannerEl = document.getElementById('announcementBannerImg');
    const bannerWrap = bannerEl?.closest('.announcement-banner-wrap');
    const dateTextEl = document.getElementById('announcementDateText');
    const actionWrap = document.getElementById('announcementActionWrap');
    const actionLink = document.getElementById('announcementActionLink');

    const displayTitle = (isEn && ann.title_en) ? ann.title_en : ann.title;
    const displayContent = (isEn && ann.content_en) ? ann.content_en : (ann.content || '');
    const displayActionText = (isEn && ann.action_text_en) ? ann.action_text_en : (ann.action_text || (isEn ? 'Learn More' : 'Lihat Selengkapnya'));

    if (titleEl) titleEl.textContent = displayTitle;
    if (bodyEl) bodyEl.textContent = displayContent;

    const btnDismiss = document.getElementById('btnAnnouncementNever');
    const btnOk = document.getElementById('btnAnnouncementOk');
    if (btnDismiss) btnDismiss.textContent = isEn ? "Don't show again" : 'Jangan tampilkan lagi';
    if (btnOk) btnOk.textContent = isEn ? 'OK, Understood' : 'OK, Mengerti';

    if (bannerEl && ann.banner_url) {
      const safeBanner = window.DigimestUtils?.safeUrl
        ? window.DigimestUtils.safeUrl(ann.banner_url)
        : ann.banner_url;
      if (safeBanner) {
        bannerEl.src = safeBanner;
        if (bannerWrap) bannerWrap.style.display = 'block';
      } else if (bannerWrap) {
        bannerWrap.style.display = 'none';
      }
    } else if (bannerWrap) {
      bannerWrap.style.display = 'none';
    }

    if (dateTextEl && ann.updated_at) {
      try {
        const d = new Date(ann.updated_at * 1000);
        dateTextEl.textContent = d.toLocaleDateString(isEn ? 'en-US' : 'id-ID', {
          day: 'numeric',
          month: 'long',
          year: 'numeric'
        });
      } catch (e) {
        dateTextEl.textContent = '-';
      }
    }

    if (actionWrap && actionLink) {
      const safeAction = ann.action_url && window.DigimestUtils?.safeUrl
        ? window.DigimestUtils.safeUrl(ann.action_url)
        : '';
      if (safeAction) {
        actionLink.href = safeAction;
        actionLink.textContent = displayActionText;
        actionWrap.style.display = 'block';
      } else {
        actionWrap.style.display = 'none';
      }
    }

    modal.style.display = 'flex';
    void modal.offsetWidth;
    modal.classList.add('open');
    document.body.classList.add('modal-open');
  } catch (err) {
    console.debug('Announcement check skipped:', err);
  }
}
