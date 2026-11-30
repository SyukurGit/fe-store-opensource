/**
 * Digimest Frontend API Configuration
 * Production VPS Endpoint: https://digimest.syukurapi.online
 */

// Global USD Rate & Config Cache
window.digimestUSDRate = parseFloat(sessionStorage.getItem('digimest_usd_rate')) || 18000.0;
window.digimestClientCountry = sessionStorage.getItem('digimest_client_country') || '';

// Immediate Theme Preference Initialization (Zero-FOUC, runs in <head> before page rendering)
(function initThemePreference() {
  if (typeof window === 'undefined') return;
  try {
    const path = window.location.pathname || '';
    // 1. ATURAN MUTLAK: Seluruh halaman admin SELALU dipaksa Mode Gelap (Dark Mode)!
    if (path.startsWith('/admin') || path.includes('/admin/')) {
      document.documentElement.removeAttribute('data-theme');
      document.documentElement.setAttribute('data-admin', 'true');
      return;
    }
    document.documentElement.removeAttribute('data-admin');

    // 2. DEFAULT UTAMA TOKO ADALAH GELAP (Hanya aktifkan light jika tersimpan 'light')
    const savedTheme = localStorage.getItem('digimest_theme');
    if (savedTheme === 'light') {
      document.documentElement.setAttribute('data-theme', 'light');
    } else {
      document.documentElement.removeAttribute('data-theme');
    }
  } catch (e) {}
})();

// Immediate Language & Currency Preference Sync & Routing (runs before page rendering)
(function initLocaleAndCurrencyPreference() {
  if (typeof window === 'undefined') return;
  const path = window.location.pathname;
  if (path.startsWith('/admin') || path.startsWith('/api')) return;

  const urlParams = new URLSearchParams(window.location.search);
  const simulateCountry = (urlParams.get('simulate_country') || '').toUpperCase();
  if (simulateCountry) {
    try {
      sessionStorage.setItem('digimest_client_country', simulateCountry);
      window.digimestClientCountry = simulateCountry;
    } catch (e) {}
  }

  const cleanRoute = path.replace(/^\/+/, '').replace(/\.html$/, '');
  const isEnCurrent = cleanRoute === 'en' || cleanRoute.startsWith('en/');
  const savedLang = localStorage.getItem('digimest_lang');
  const savedCur = localStorage.getItem('digimest_currency');

  // Detect Country (Simulation URL -> Session Storage -> Timezone -> Navigator Languages)
  let detectedCountry = simulateCountry || sessionStorage.getItem('digimest_client_country');
  if (!detectedCountry) {
    try {
      const tz = Intl.DateTimeFormat().resolvedOptions().timeZone || '';
      if (/Jakarta|Pontianak|Makassar|Jayapura/i.test(tz)) {
        detectedCountry = 'ID';
      }
    } catch (e) {}
  }
  if (!detectedCountry && typeof navigator !== 'undefined') {
    const langs = navigator.languages || [navigator.language || ''];
    for (const l of langs) {
      if (/^id\b/i.test(l)) {
        detectedCountry = 'ID';
        break;
      }
    }
  }

  // 1. FIRST TIME VISITOR (No saved language preference yet)
  if (!savedLang) {
    // Respect explicit /en/ entry URLs instead of bouncing buyers away from English pages
    const isIndo = !isEnCurrent && (detectedCountry === 'ID');
    const initialLang = (isEnCurrent || !isIndo) ? 'en' : 'id';
    const initialCur = (initialLang === 'id') ? 'IDR' : 'USD';

    try {
      localStorage.setItem('digimest_lang', initialLang);
      document.cookie = `digimest_lang=${initialLang}; path=/; max-age=31536000; SameSite=Lax`;
      if (!savedCur) {
        localStorage.setItem('digimest_currency', initialCur);
      }
    } catch (e) {}

    if (initialLang === 'en' && !isEnCurrent) {
      const baseRoute = (cleanRoute === 'index' || cleanRoute === '') ? '' : cleanRoute;
      const search = window.location.search || '';
      const hash = window.location.hash || '';
      const target = baseRoute ? ('/en/' + baseRoute + search + hash) : ('/en/' + search + hash);
      window.location.replace(target);
      return;
    }
  } else {
    // 2. RETURNING VISITOR (Respect user's stored language choice!)
    if (isEnCurrent && savedLang !== 'en') {
      try {
        localStorage.setItem('digimest_lang', 'en');
        document.cookie = "digimest_lang=en; path=/; max-age=31536000; SameSite=Lax";
      } catch (e) {}
    } else if (!isEnCurrent && savedLang === 'en') {
      const baseRoute = (cleanRoute === 'index' || cleanRoute === '') ? '' : cleanRoute;
      const search = window.location.search || '';
      const hash = window.location.hash || '';
      const target = baseRoute ? ('/en/' + baseRoute + search + hash) : ('/en/' + search + hash);
      window.location.replace(target);
      return;
    }
  }

  // Ensure default currency is set if not present
  if (!localStorage.getItem('digimest_currency')) {
    const defaultCur = (isEnCurrent || (savedLang === 'en')) ? 'USD' : 'IDR';
    try {
      localStorage.setItem('digimest_currency', defaultCur);
    } catch (e) {}
  }
})();

(function() {
  const host = window.location.hostname;
  const isLocalDev = host === 'localhost' || host === '127.0.0.1' || host === '0.0.0.0' ||
                     host.endsWith('.test') || host.endsWith('.local') ||
                     window.location.port === '8080' || window.location.port === '3000';
  // Default API VPS: https://digimest.syukurapi.online
  const defaultApi = isLocalDev ? '' : 'https://digimest.syukurapi.online';
  
  window.DIGIMEST_API_BASE = window.DIGIMEST_API_BASE || window.API_BASE || defaultApi;
})();

/**
 * Helper untuk menyusun URL endpoint API secara aman.
 * @param {string} endpoint - Path endpoint (misal: '/api/products' atau 'api/products')
 * @returns {string} Full URL atau relative path
 */
window.digimestApi = function(endpoint) {
  const base = (window.DIGIMEST_API_BASE || '').replace(/\/+$/, '');
  let path = '/' + (endpoint || '').replace(/^\/+/, '');

  // Auto-detect English language context
  const isEn = (typeof document !== 'undefined' && document.documentElement && document.documentElement.lang === 'en') ||
               (typeof window !== 'undefined' && window.location && window.location.pathname.startsWith('/en'));

  if (isEn && (path.startsWith('/api/products') || path.startsWith('/api/public/products'))) {
    if (!path.includes('lang=')) {
      const sep = path.includes('?') ? '&' : '?';
      path = path + sep + 'lang=en';
    }
  }

  return base ? base + path : path;
};

// Fetch latest dynamic /api/config (usd_rate & country) in background
(function fetchAppConfigAsync() {
  if (typeof window === 'undefined') return;
  const sim = (new URLSearchParams(window.location.search)).get('simulate_country');
  const queryStr = sim ? `?simulate_country=${encodeURIComponent(sim)}` : '';
  const url = (window.digimestApi ? window.digimestApi('/api/config') : '/api/config') + queryStr;

  fetch(url)
    .then(r => r.json())
    .then(data => {
      if (data && (data.success || data.data)) {
        const d = data.data || data;
        if (d.usd_rate) {
          window.digimestUSDRate = parseFloat(d.usd_rate);
          try { sessionStorage.setItem('digimest_usd_rate', d.usd_rate); } catch (e) {}
        }
        if (d.client_country) {
          window.digimestClientCountry = d.client_country;
          try { sessionStorage.setItem('digimest_client_country', d.client_country); } catch (e) {}
        }
        window.dispatchEvent(new CustomEvent('appconfigloaded', { detail: d }));
      }
    })
    .catch(() => {});
})();

// Current App Build Version (Synchronized with /version.json)
window.STOREKU_BUILD_VERSION = '6.4.0';

// Background Auto-Reload Checker when user returns to tab
(function initVersionWatcher() {
  if (typeof window === 'undefined' || !window.addEventListener) return;

  // Never auto-reload admin pages to prevent wiping unsaved edits/forms
  if (window.location.pathname.includes('/admin')) return;

  let isChecking = false;
  let lastCheckedTime = 0;

  function checkLatestVersion() {
    const now = Date.now();
    // Throttle check to at most once per 60 seconds
    if (isChecking || (now - lastCheckedTime < 60000)) return;

    isChecking = true;
    lastCheckedTime = now;

    fetch('/version.json?t=' + now, {
      cache: 'no-store',
      headers: { 'Cache-Control': 'no-cache', 'Pragma': 'no-cache' }
    })
      .then(res => {
        if (!res.ok) throw new Error('version check failed');
        return res.json();
      })
      .then(data => {
        if (data && data.version && data.version !== window.STOREKU_BUILD_VERSION) {
          // Never reload automatically: it can wipe checkout forms and paid license screens.
          showVersionUpdateBanner(data.version);
        }
      })
      .catch(() => {})
      .finally(() => {
        isChecking = false;
      });
  }

  function isPageBusy() {
    if (document.body && document.body.classList.contains('modal-open')) return true;
    if (document.querySelector('#checkoutModal.open, #historyModal.open, .modal-overlay.open')) return true;
    if (window.__digimestCheckoutInFlight) return true;
    const el = document.activeElement;
    return !!(el && /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName));
  }

  function showVersionUpdateBanner(newVersion) {
    if (!document.body || document.getElementById('digimestVersionBanner')) return;
    if (isPageBusy()) return;

    const isEn = document.documentElement.lang === 'en';
    const banner = document.createElement('div');
    banner.id = 'digimestVersionBanner';
    banner.className = 'version-update-banner';
    banner.setAttribute('role', 'status');
    banner.innerHTML = `
      <span>${isEn ? 'A new version of the store is available.' : 'Versi baru toko sudah tersedia.'}</span>
      <button type="button">${isEn ? 'Reload' : 'Muat Ulang'}</button>
    `;
    banner.querySelector('button').addEventListener('click', () => window.location.reload());
    document.body.appendChild(banner);
    requestAnimationFrame(() => banner.classList.add('show'));
    console.log('[Storeku] Versi baru terdeteksi:', newVersion, '(Versi saat ini:', window.STOREKU_BUILD_VERSION, ')');
  }

  // Check when tab becomes visible again
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') {
      checkLatestVersion();
    }
  });

  // Check on window focus
  window.addEventListener('focus', checkLatestVersion);
})();

// ==========================================================================
// DIGIMEST THEME SWITCHER ENGINE (LIGHT & DARK DUAL MODE)
// ==========================================================================

/**
 * Synchronize UI state across Desktop single-click icon & Mobile drawer buttons
 */
window.updateDigimestThemeUI = function() {
  if (typeof document === 'undefined') return;
  const path = (typeof window !== 'undefined' && window.location) ? (window.location.pathname || '') : '';
  if (path.startsWith('/admin') || path.includes('/admin/')) {
    document.documentElement.removeAttribute('data-theme');
    document.documentElement.setAttribute('data-admin', 'true');
    return;
  }

  const isLight = document.documentElement.getAttribute('data-theme') === 'light';
  const isEn = (document.documentElement && document.documentElement.lang === 'en') ||
               (typeof window !== 'undefined' && window.location && window.location.pathname.startsWith('/en'));

  // 1. Desktop Single-Click Icon Button
  const desktopIcon = document.getElementById('desktopThemeIcon');
  const desktopBtn = document.getElementById('desktopThemeToggleBtn');
  if (desktopIcon) {
    desktopIcon.innerHTML = isLight
      ? '<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/></svg>'
      : '<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="4"/><path d="M12 2v2m0 16v2M4.93 4.93l1.41 1.41m11.32 11.32 1.41 1.41M2 12h2m16 0h2M4.93 19.07l1.41-1.41m11.32-11.32 1.41-1.41"/></svg>';
  }
  if (desktopBtn) {
    const titleText = isLight
      ? (isEn ? 'Switch to Dark Mode' : 'Beralih ke Mode Gelap')
      : (isEn ? 'Switch to Light Mode' : 'Beralih ke Mode Terang');
    desktopBtn.title = titleText;
    desktopBtn.setAttribute('aria-label', titleText);
  }

  // 2. Mobile Drawer Buttons (Matching drawer-currency-btn style)
  const drawerThemeBtns = document.querySelectorAll('.drawer-theme-btn');
  drawerThemeBtns.forEach(btn => {
    const val = btn.dataset.themeVal;
    const isActive = (isLight && val === 'light') || (!isLight && val === 'dark');
    btn.classList.toggle('active', isActive);
    const check = btn.querySelector('.theme-check');
    if (check) {
      check.style.visibility = isActive ? 'visible' : 'hidden';
    }
  });
};

/**
 * Set theme explicitly ('light' or 'dark')
 */
window.setDigimestTheme = function(theme) {
  const path = (typeof window !== 'undefined' && window.location) ? (window.location.pathname || '') : '';
  if (path.startsWith('/admin') || path.includes('/admin/')) {
    document.documentElement.removeAttribute('data-theme');
    document.documentElement.setAttribute('data-admin', 'true');
    return;
  }

  const isLight = theme === 'light';
  if (isLight) {
    document.documentElement.setAttribute('data-theme', 'light');
    try { localStorage.setItem('digimest_theme', 'light'); } catch (e) {}
  } else {
    document.documentElement.removeAttribute('data-theme');
    try { localStorage.setItem('digimest_theme', 'dark'); } catch (e) {}
  }
  window.updateDigimestThemeUI();
  window.dispatchEvent(new CustomEvent('themechange', { detail: { theme: isLight ? 'light' : 'dark' } }));
};

/**
 * Toggle theme between 'light' and 'dark' (Single Click)
 */
window.toggleDigimestTheme = function() {
  const path = (typeof window !== 'undefined' && window.location) ? (window.location.pathname || '') : '';
  if (path.startsWith('/admin') || path.includes('/admin/')) {
    document.documentElement.removeAttribute('data-theme');
    document.documentElement.setAttribute('data-admin', 'true');
    return;
  }

  const current = document.documentElement.getAttribute('data-theme');
  const nextTheme = current === 'light' ? 'dark' : 'light';
  window.setDigimestTheme(nextTheme);
};

// Cross-tab theme sync with admin safety check
if (typeof window !== 'undefined') {
  window.addEventListener('storage', function(e) {
    if (e.key === 'digimest_theme') {
      const path = window.location.pathname || '';
      if (path.startsWith('/admin') || path.includes('/admin/')) {
        document.documentElement.removeAttribute('data-theme');
        document.documentElement.setAttribute('data-admin', 'true');
        return;
      }
      if (e.newValue === 'light') {
        document.documentElement.setAttribute('data-theme', 'light');
      } else {
        document.documentElement.removeAttribute('data-theme');
      }
      if (typeof window.updateDigimestThemeUI === 'function') {
        window.updateDigimestThemeUI();
      }
    }
  });
}

// Auto-sync Theme UI when DOM loads
if (typeof document !== 'undefined') {
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', window.updateDigimestThemeUI);
  } else {
    window.updateDigimestThemeUI();
  }
}

