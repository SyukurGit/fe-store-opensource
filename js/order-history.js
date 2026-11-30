// Digimest Unified Order History Engine
// Manages local order storage, real-time server status sync, and UI rendering

const DigimestOrders = (() => {
  const PRIMARY_STORAGE_KEY = 'digimest_orders';
  const LEGACY_STORAGE_KEYS = ['digihub_orders', 'diginest_orders', 'storeku_orders', 'storeku_history'];

  function formatIDR(num) {
    if (window.DigimestCurrency && typeof window.DigimestCurrency.format === 'function') {
      return window.DigimestCurrency.format(num);
    }
    return 'Rp ' + Number(num || 0).toLocaleString('id-ID');
  }

  function escapeHtml(str) {
    if (!str) return '';
    return String(str).replace(/[&<>'"]/g, tag => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', "'": '&#39;', '"': '&quot;'
    }[tag] || tag));
  }

  function parseTimestamp(dateStr) {
    if (!dateStr) return null;
    if (typeof dateStr === 'number') return isNaN(dateStr) ? null : dateStr;
    let clean = String(dateStr).trim();
    if (/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}/.test(clean)) {
      clean = clean.replace(' ', 'T') + 'Z';
    } else if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?$/.test(clean)) {
      clean = clean + 'Z';
    }
    const t = new Date(clean).getTime();
    return isNaN(t) ? null : t;
  }

  // Only treat an order as expired when it is PENDING (never flag PAID or CANCELLED as expired)
  function isExpired(target) {
    if (!target) return false;

    if (typeof target === 'object') {
      if (target.payment_status === 'EXPIRED') return true;
      if (target.payment_status && target.payment_status !== 'PENDING') return false;

      if (target.expires_at) {
        const expTime = parseTimestamp(target.expires_at);
        if (expTime) return Date.now() > expTime;
      }

      if (target.created_at) {
        const createTime = parseTimestamp(target.created_at);
        if (createTime) return Date.now() > (createTime + 15 * 60 * 1000);
      }

      return false;
    }

    const expTime = parseTimestamp(target);
    if (!expTime) return false;
    return Date.now() > expTime;
  }

  function readOrdersKey(key) {
    try {
      const parsed = JSON.parse(localStorage.getItem(key) || '[]');
      return Array.isArray(parsed) ? parsed : [];
    } catch (e) {
      return [];
    }
  }

  function getOrders() {
    try {
      const orders = readOrdersKey(PRIMARY_STORAGE_KEY);
      let merged = false;
      const existingInv = new Set(orders.map(o => o.invoice_number));

      for (const legKey of LEGACY_STORAGE_KEYS) {
        const legacy = readOrdersKey(legKey);
        if (Array.isArray(legacy) && legacy.length > 0) {
          for (const item of legacy) {
            if (item && item.invoice_number && !existingInv.has(item.invoice_number)) {
              orders.push({
                ...item,
                invoice_number: item.invoice_number,
                claim_code: item.claim_code || '',
                product_name: item.product_name || 'Produk Digital',
                quantity: item.quantity || 1,
                total_amount: item.total_amount || 0,
                payment_status: item.payment_status || 'PENDING',
                expires_at: item.expires_at || null,
                created_at: item.created_at || new Date().toISOString()
              });
              existingInv.add(item.invoice_number);
              merged = true;
            }
          }
        }
      }

      if (merged) {
        localStorage.setItem(PRIMARY_STORAGE_KEY, JSON.stringify(orders));
      }

      return Array.isArray(orders) ? orders : [];
    } catch (e) {
      return [];
    }
  }

  function saveOrder(orderData) {
    if (!orderData || !orderData.invoice_number) return;

    try {
      let list = getOrders();
      const existingIdx = list.findIndex(o => o.invoice_number === orderData.invoice_number);

      if (existingIdx >= 0) {
        list[existingIdx] = {
          ...list[existingIdx],
          ...orderData,
          claim_code: orderData.claim_code || list[existingIdx].claim_code || '',
          payment_status: orderData.payment_status || list[existingIdx].payment_status || 'PENDING',
          expires_at: orderData.expires_at || list[existingIdx].expires_at || null
        };
      } else {
        list.unshift({
          ...orderData,
          invoice_number: orderData.invoice_number,
          claim_code: orderData.claim_code || '',
          product_name: orderData.product_name || 'Produk Digital',
          quantity: orderData.quantity || 1,
          total_amount: orderData.total_amount || 0,
          payment_status: orderData.payment_status || 'PENDING',
          expires_at: orderData.expires_at || null,
          created_at: orderData.created_at || new Date().toISOString()
        });
      }

      if (list.length > 50) list = list.slice(0, 50);
      localStorage.setItem(PRIMARY_STORAGE_KEY, JSON.stringify(list));
      localStorage.setItem('storeku_orders', JSON.stringify(list));
      updateBadge();
    } catch (e) {}
  }

  function updateOrderStatus(invoiceNumber, status) {
    if (!invoiceNumber) return;
    try {
      const list = getOrders();
      let changed = false;
      for (const item of list) {
        if (item.invoice_number === invoiceNumber) {
          item.payment_status = status;
          changed = true;
        }
      }
      if (changed) {
        localStorage.setItem(PRIMARY_STORAGE_KEY, JSON.stringify(list));
        localStorage.setItem('storeku_orders', JSON.stringify(list));
        updateBadge();
      }
    } catch (e) {}
  }

  // Count only active orders (PAID + unexpired PENDING); exclude EXPIRED & CANCELLED
  function updateBadge() {
    const list = getOrders();
    const activeCount = list.filter(o => {
      const st = o.payment_status || 'PENDING';
      if (st === 'PAID') return true;
      if (st === 'PENDING' && !isExpired(o)) return true;
      return false;
    }).length;

    const badges = document.querySelectorAll('#historyBadge, .history-badge-count');
    badges.forEach(badge => {
      if (activeCount > 0) {
        if (badge.classList.contains('hamburger-badge-dot')) {
          badge.style.display = 'block';
        } else {
          badge.textContent = String(activeCount);
          badge.style.display = 'inline-flex';
        }
      } else {
        badge.style.display = 'none';
      }
    });
  }

  function removeOrder(invoiceNumber, containerId) {
    if (!invoiceNumber) return;
    try {
      let list = getOrders().filter(o => o.invoice_number !== invoiceNumber);
      localStorage.setItem(PRIMARY_STORAGE_KEY, JSON.stringify(list));
      for (const legKey of LEGACY_STORAGE_KEYS) {
        try {
          let legacy = JSON.parse(localStorage.getItem(legKey) || '[]');
          if (Array.isArray(legacy)) {
            legacy = legacy.filter(o => o.invoice_number !== invoiceNumber);
            localStorage.setItem(legKey, JSON.stringify(legacy));
          }
        } catch (e) {}
      }
      updateBadge();
      if (containerId) {
        renderHistoryList(containerId, true);
      }
    } catch (e) {}
  }

  function clearExpiredOrders(containerId) {
    try {
      const keepActive = o => {
        if (o.payment_status === 'EXPIRED' || o.payment_status === 'CANCELLED') return false;
        if ((!o.payment_status || o.payment_status === 'PENDING') && isExpired(o)) return false;
        return true;
      };
      const list = getOrders().filter(keepActive);
      localStorage.setItem(PRIMARY_STORAGE_KEY, JSON.stringify(list));
      for (const legKey of LEGACY_STORAGE_KEYS) {
        try {
          const legacy = JSON.parse(localStorage.getItem(legKey) || '[]');
          if (Array.isArray(legacy)) {
            localStorage.setItem(legKey, JSON.stringify(legacy.filter(keepActive)));
          }
        } catch (e) {}
      }
      updateBadge();
      if (containerId) {
        renderHistoryList(containerId, true);
      }
    } catch (e) {}
  }

  let isSyncing = false;
  let lastSyncTime = 0;

  async function syncPendingOrders(containerId) {
    const now = Date.now();
    if (isSyncing || (now - lastSyncTime < 5000)) return;
    isSyncing = true;
    lastSyncTime = now;

    try {
      const list = getOrders();
      const pendingOrders = list.filter(o => !o.payment_status || o.payment_status === 'PENDING');
      if (pendingOrders.length === 0) {
        isSyncing = false;
        return;
      }

      let changed = false;
      await Promise.all(pendingOrders.slice(0, 10).map(async (order) => {
        try {
          const inv = encodeURIComponent(order.invoice_number);
          const statusUrl = window.digimestApi ? window.digimestApi(`/api/orders/${inv}/status`) : `/api/orders/${inv}/status`;
          const res = await fetch(statusUrl);
          if (!res.ok) return;
          const json = await res.json();
          if (json.success && json.data) {
            const s = json.data.payment_status;
            if (s && s !== order.payment_status) {
              order.payment_status = s;
              changed = true;
            }
            if (json.data.claim_code && json.data.claim_code !== order.claim_code) {
              order.claim_code = json.data.claim_code;
              changed = true;
            }
            if (json.data.expires_at && json.data.expires_at !== order.expires_at) {
              order.expires_at = json.data.expires_at;
              changed = true;
            }
            ['payment_gateway', 'payment_method', 'payment_channel', 'crypto_amount_str', 'crypto_currency'].forEach(key => {
              if (json.data[key] && !order[key]) {
                order[key] = json.data[key];
                changed = true;
              }
            });
            if (json.data.total_amount && !order.total_amount) {
              order.total_amount = json.data.total_amount;
              changed = true;
            }
          }
        } catch (err) {}
      }));

      if (changed) {
        localStorage.setItem(PRIMARY_STORAGE_KEY, JSON.stringify(list));
        localStorage.setItem('storeku_orders', JSON.stringify(list));
        updateBadge();
        if (containerId) {
          renderHistoryList(containerId, true);
        }
      }
    } finally {
      isSyncing = false;
    }
  }

  function renderHistoryList(containerId = 'historyListContainer', skipSync = false) {
    const targetId = containerId || 'historyListContainer';
    const container = document.getElementById(targetId);
    if (!container) return;

    const isEn = (typeof document !== 'undefined' && document.documentElement && document.documentElement.lang === 'en') ||
                 (typeof window !== 'undefined' && window.location && window.location.pathname.startsWith('/en'));

    const list = getOrders();

    if (list.length === 0) {
      const emptyTitle = isEn ? 'No Order History Yet' : 'Belum Ada Riwayat Pesanan';
      const emptyDesc = isEn
        ? 'Orders you place are saved in this browser so you can track payment or view licenses anytime.'
        : 'Pesanan yang Anda buat otomatis tersimpan di browser ini tanpa perlu akun login.';
      const exploreBtnText = isEn ? 'Browse Catalog' : 'Jelajahi Katalog';
      const catalogHref = isEn ? '/en/' : '/';

      container.innerHTML = `
        <div class="catalog-state-box">
          <svg width="30" height="30" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true">
            <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"></path>
            <polyline points="14 2 14 8 20 8"></polyline>
            <line x1="8" y1="13" x2="16" y2="13"></line>
            <line x1="8" y1="17" x2="13" y2="17"></line>
          </svg>
          <strong>${emptyTitle}</strong>
          <p style="margin:0; font-size:0.875rem;">${emptyDesc}</p>
          <a href="${catalogHref}" class="btn-buy" onclick="document.getElementById('historyModal')?.classList.remove('open'); document.body.classList.remove('modal-open'); document.body.style.overflow = '';">
            ${exploreBtnText}
          </a>
        </div>
      `;
      return;
    }

    const hasExpiredOrCancelled = list.some(item =>
      item.payment_status === 'EXPIRED' ||
      item.payment_status === 'CANCELLED' ||
      ((!item.payment_status || item.payment_status === 'PENDING') && isExpired(item))
    );

    let html = '';
    if (hasExpiredOrCancelled) {
      const bannerText = isEn ? 'Expired or cancelled orders present' : 'Terdapat pesanan kedaluwarsa / dibatalkan';
      const clearBtnText = isEn ? 'Clear Expired' : 'Bersihkan';
      html += `
        <div class="history-clear-bar">
          <span>${bannerText}</span>
          <button type="button" class="btn-clear-expired" onclick="DigimestOrders.clearExpiredOrders('${escapeHtml(targetId)}')">${clearBtnText}</button>
        </div>
      `;
    }

    html += list.map(item => {
      const inv = escapeHtml(item.invoice_number);
      const claim = escapeHtml(item.claim_code);
      const name = escapeHtml(item.product_name);
      const qty = item.quantity || 1;

      const isBinanceOrder = (item.payment_gateway === 'BINANCE' || item.payment_method === 'BINANCE_PAY');
      const isBep20Order = (item.payment_gateway === 'USDT_BEP20' || item.payment_method === 'CRYPTO' || item.payment_channel === 'BEP20');
      let amountStr;
      if (isBinanceOrder && item.crypto_amount_str) {
        amountStr = `${item.crypto_amount_str} ${item.crypto_currency || 'USDT'}`;
      } else if (isBep20Order && item.crypto_amount_str) {
        amountStr = `${item.crypto_amount_str} USDT (BEP-20)`;
      } else {
        amountStr = formatIDR(item.total_amount);
      }

      const effectiveStatus = item.payment_status || 'PENDING';
      const pendingTimedOut = effectiveStatus === 'PENDING' && isExpired(item);

      if (effectiveStatus === 'PAID') {
        const claimUrl = isEn ? `/en/claim?code=${encodeURIComponent(item.claim_code || item.invoice_number)}` : `/claim?code=${encodeURIComponent(item.claim_code || item.invoice_number)}`;
        const paidBadge = isEn ? 'Paid' : 'Lunas';
        const claimLabel = isEn ? 'Access Code:' : 'Kode Akses:';
        const claimBtn = isEn ? 'View Order' : 'Lihat Pesanan';

        return `
          <div class="order-history-card active-card" onclick="window.location.href='${claimUrl}'">
            <div class="order-card-main">
              <div class="order-card-header">
                <span class="order-card-title">${name}</span>
                <span class="badge-history badge-history-paid">${paidBadge}</span>
              </div>
              <div class="order-card-meta">
                <span>${inv}</span>
                <span>·</span>
                <span>Qty ${qty}</span>
                <span>·</span>
                <strong>${amountStr}</strong>
              </div>
              <div class="order-card-sub">
                ${claimLabel} <code class="code-pill">${claim || '-'}</code>
              </div>
            </div>
            <div class="order-card-action">
              <a href="${claimUrl}" class="btn-history-action" onclick="event.stopPropagation();">${claimBtn}</a>
            </div>
          </div>
        `;
      } else if (effectiveStatus === 'CANCELLED') {
        const cancelledBadge = isEn ? 'Cancelled' : 'Dibatalkan';
        const cancelledSub = isEn ? 'Order was cancelled by buyer' : 'Pesanan dibatalkan pembeli';
        const deleteTitle = isEn ? 'Remove from history' : 'Hapus dari riwayat';

        return `
          <div class="order-history-card order-card-disabled">
            <div class="order-card-main">
              <div class="order-card-header">
                <span class="order-card-title">${name}</span>
                <span class="badge-history badge-history-cancelled">${cancelledBadge}</span>
              </div>
              <div class="order-card-meta">
                <span>${inv}</span>
                <span>·</span>
                <span>Qty ${qty}</span>
                <span>·</span>
                <span>${amountStr}</span>
              </div>
              <div class="order-card-sub">${cancelledSub}</div>
            </div>
            <div class="order-card-action">
              <span class="btn-history-disabled">${cancelledBadge}</span>
              <button type="button" class="btn-history-delete" title="${deleteTitle}" aria-label="${deleteTitle}" onclick="event.stopPropagation(); DigimestOrders.removeOrder('${inv}', '${escapeHtml(targetId)}');">✕</button>
            </div>
          </div>
        `;
      } else if (effectiveStatus === 'EXPIRED') {
        const expiredBadge = isEn ? 'Expired' : 'Kedaluwarsa';
        const expiredSub = isEn ? 'Payment window has expired' : 'Batas waktu pembayaran telah habis';
        const deleteTitle = isEn ? 'Remove from history' : 'Hapus dari riwayat';

        return `
          <div class="order-history-card order-card-disabled">
            <div class="order-card-main">
              <div class="order-card-header">
                <span class="order-card-title">${name}</span>
                <span class="badge-history badge-history-expired">${expiredBadge}</span>
              </div>
              <div class="order-card-meta">
                <span>${inv}</span>
                <span>·</span>
                <span>Qty ${qty}</span>
                <span>·</span>
                <span>${amountStr}</span>
              </div>
              <div class="order-card-sub">${expiredSub}</div>
            </div>
            <div class="order-card-action">
              <span class="btn-history-disabled">${expiredBadge}</span>
              <button type="button" class="btn-history-delete" title="${deleteTitle}" aria-label="${deleteTitle}" onclick="event.stopPropagation(); DigimestOrders.removeOrder('${inv}', '${escapeHtml(targetId)}');">✕</button>
            </div>
          </div>
        `;
      } else {
        const payUrl = isEn ? `/en/payment?inv=${encodeURIComponent(item.invoice_number)}` : `/payment?inv=${encodeURIComponent(item.invoice_number)}`;
        const pendingBadge = pendingTimedOut
          ? (isEn ? 'Verify Status' : 'Cek Status')
          : (isEn ? 'Unpaid' : 'Belum Bayar');
        let pendingSub;
        let payBtn;
        if (pendingTimedOut) {
          pendingSub = isEn ? 'Check payment status on cashier page' : 'Periksa status pembayaran terbaru';
          payBtn = isEn ? 'Check Status' : 'Cek Status';
        } else if (isBinanceOrder) {
          pendingSub = isEn ? 'Complete payment via Binance Pay' : 'Lanjutkan pembayaran Binance Pay';
          payBtn = isEn ? 'Pay Binance' : 'Bayar Binance';
        } else if (isBep20Order) {
          pendingSub = isEn ? 'Complete payment via USDT (BEP-20)' : 'Lanjutkan pembayaran USDT (BEP-20)';
          payBtn = isEn ? 'Pay USDT' : 'Bayar USDT';
        } else {
          pendingSub = isEn ? 'Complete payment via QRIS' : 'Lanjutkan pembayaran QRIS';
          payBtn = isEn ? 'Pay QRIS' : 'Bayar QRIS';
        }

        return `
          <div class="order-history-card active-card" onclick="window.location.href='${payUrl}'">
            <div class="order-card-main">
              <div class="order-card-header">
                <span class="order-card-title">${name}</span>
                <span class="badge-history badge-history-unpaid">${pendingBadge}</span>
              </div>
              <div class="order-card-meta">
                <span>${inv}</span>
                <span>·</span>
                <span>Qty ${qty}</span>
                <span>·</span>
                <strong>${amountStr}</strong>
              </div>
              <div class="order-card-sub">${pendingSub}</div>
            </div>
            <div class="order-card-action">
              <a href="${payUrl}" class="btn-history-action" onclick="event.stopPropagation();">${payBtn}</a>
            </div>
          </div>
        `;
      }
    }).join('');

    container.innerHTML = html;

    if (!skipSync) {
      syncPendingOrders(targetId);
    }
  }

  function openHistoryModal(containerId = 'historyListContainer', modalId = 'historyModal') {
    const targetContainerId = containerId || 'historyListContainer';
    const targetModalId = modalId || 'historyModal';
    renderHistoryList(targetContainerId);
    const modal = document.getElementById(targetModalId);
    if (modal) {
      modal.classList.add('open');
      document.body.classList.add('modal-open');
      document.body.style.overflow = 'hidden';
    }
  }

  function closeHistoryModal(modalId = 'historyModal') {
    const targetModalId = modalId || 'historyModal';
    const modal = document.getElementById(targetModalId);
    if (modal) {
      modal.classList.remove('open');
      document.body.classList.remove('modal-open');
      document.body.style.overflow = '';
    }
  }

  return {
    getOrders,
    saveOrder,
    updateOrderStatus,
    isExpired,
    removeOrder,
    clearExpiredOrders,
    syncPendingOrders,
    updateBadge,
    renderHistoryList,
    renderHistoryUI: (containerId = 'historyListContainer') => renderHistoryList(containerId || 'historyListContainer'),
    openModal: openHistoryModal,
    closeModal: closeHistoryModal
  };
})();

window.DigimestOrders = DigimestOrders;
window.DigihubOrders = DigimestOrders;
window.StoreKuOrders = DigimestOrders;

document.addEventListener('DOMContentLoaded', () => {
  DigimestOrders.updateBadge();
});
