// Digimest Payment Cashier Engine

let pollInterval = null;
let timerInterval = null;
let currentInvoice = '';
let currentClaimCode = '';
let deliveredKeys = [];
let currentOrderData = null;
let isTerminal = false;
let isServerTerminal = false;
let isPolling = false;
let statusErrorCount = 0;
let lastSyncedSignature = '';
let manualCheckTimer = null;
let currentPollRateMs = 3000;
let hasShownPaidToast = false;
let sawPendingInSession = false;

function formatIDR(num) {
  if (window.DigimestCurrency && typeof window.DigimestCurrency.format === 'function') {
    return window.DigimestCurrency.format(num);
  }
  return 'Rp ' + Number(num || 0).toLocaleString('id-ID');
}

function showToast(msg) {
  const toast = document.getElementById('toast');
  if (!toast) return;
  toast.textContent = msg;
  toast.classList.add('show');
  setTimeout(() => toast.classList.remove('show'), 2500);
}

function copyText(text) {
  if (window.DigimestUtils && typeof window.DigimestUtils.copyText === 'function') {
    window.DigimestUtils.copyText(text);
    return;
  }
  const isEn = document.documentElement.lang === 'en';
  if (!navigator.clipboard || !navigator.clipboard.writeText) {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    try { document.execCommand('copy'); } catch (e) {}
    document.body.removeChild(ta);
    showToast(isEn ? 'Copied to clipboard.' : 'Berhasil disalin ke clipboard.');
    return;
  }
  navigator.clipboard.writeText(text).then(() => {
    showToast(isEn ? 'Copied to clipboard.' : 'Berhasil disalin ke clipboard.');
  }).catch(() => {
    const ta = document.createElement('textarea');
    ta.value = text;
    document.body.appendChild(ta);
    ta.select();
    try { document.execCommand('copy'); } catch (e) {}
    document.body.removeChild(ta);
    showToast(isEn ? 'Copied to clipboard.' : 'Berhasil disalin ke clipboard.');
  });
}

function copyWithFeedback(text, btnEl) {
  if (!text) return;
  copyText(text);
  if (!btnEl) return;
  const originalText = btnEl.dataset.origLabel || btnEl.textContent;
  btnEl.dataset.origLabel = originalText;
  const isEn = document.documentElement.lang === 'en';
  btnEl.classList.add('copied');
  btnEl.textContent = isEn ? 'Copied' : 'Tersalin';
  setTimeout(() => {
    btnEl.classList.remove('copied');
    btnEl.textContent = originalText;
  }, 1500);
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

function getOrderHandler() {
  return window.DigimestOrders || window.DigihubOrders || window.StoreKuOrders;
}

function stopPolling() {
  clearInterval(pollInterval);
  clearInterval(timerInterval);
  pollInterval = null;
  timerInterval = null;
}

function resetPollingRate(ms) {
  if (isTerminal) return;
  if (pollInterval && currentPollRateMs === ms) return;
  currentPollRateMs = ms;
  clearInterval(pollInterval);
  pollInterval = setInterval(() => checkStatus(false), currentPollRateMs);
}

async function loadPaymentDetails() {
  const params = new URLSearchParams(window.location.search);
  currentInvoice = params.get('inv') || params.get('invoice');

  const isEn = (document.documentElement && document.documentElement.lang === 'en') || window.location.pathname.startsWith('/en');
  if (!currentInvoice) {
    showToast(isEn ? 'Invoice number not found. Redirecting...' : 'Nomor invoice tidak ditemukan. Mengalihkan...');
    setTimeout(() => {
      window.location.href = isEn ? '/en/' : '/';
    }, 1000);
    return;
  }

  const invEl = document.getElementById('invDisplay');
  if (invEl) invEl.textContent = currentInvoice;

  await checkStatus(false);

  if (!isTerminal && !pollInterval) {
    pollInterval = setInterval(() => checkStatus(false), currentPollRateMs);
  }
}

function updatePollStatusText(customText) {
  const el = document.getElementById('pollStatusText');
  if (!el) return;
  const isEn = document.documentElement.lang === 'en';
  if (customText) {
    el.textContent = customText;
    return;
  }
  const time = new Date().toLocaleTimeString(isEn ? 'en-GB' : 'id-ID', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit'
  });
  el.textContent = isEn ? `Auto-checked at ${time}` : `Dicek otomatis · ${time}`;
}

function showStatusErrorView() {
  const isEn = document.documentElement.lang === 'en';
  const view = document.getElementById('errorView');
  const msg = document.getElementById('errorViewMessage');
  if (msg) {
    msg.textContent = isEn
      ? 'We could not reach the payment server. Your order is safe — check your connection and try again.'
      : 'Kami tidak dapat menghubungi server pembayaran. Pesanan Anda aman — periksa koneksi lalu coba lagi.';
  }
  if (view) view.style.display = 'flex';
  updatePollStatusText(isEn ? 'Automatic checks paused' : 'Pemeriksaan otomatis berhenti');
}

function hideStatusErrorView() {
  const view = document.getElementById('errorView');
  if (view) view.style.display = 'none';
}

async function retryStatusCheck() {
  statusErrorCount = 0;
  isTerminal = false;
  hideStatusErrorView();
  await checkStatus(true);
  if (!isTerminal && !pollInterval) {
    pollInterval = setInterval(() => checkStatus(false), currentPollRateMs);
  }
}

function updateStatusBadge(order, isEn) {
  const statusBadge = document.getElementById('statusBadgeDisplay');
  if (!statusBadge) return;

  statusBadge.style.background = '';
  statusBadge.style.color = '';
  statusBadge.style.borderColor = '';

  const deliveredCount = Array.isArray(order.delivered_items) ? order.delivered_items.length : 0;
  const fStatus = order.fulfillment_status || '';

  if (fStatus === 'REFUNDED') {
    statusBadge.className = 'payment-meta-badge status-refunded';
    statusBadge.textContent = isEn ? 'Refunded' : 'Dana Direfund';
  } else if (order.payment_status === 'PAID') {
    if (fStatus === 'SUCCESS' || deliveredCount > 0) {
      statusBadge.className = 'payment-meta-badge status-paid';
      statusBadge.textContent = isEn ? 'Paid · Ready' : 'Lunas · Siap Dipakai';
    } else {
      statusBadge.className = 'payment-meta-badge status-processing';
      statusBadge.textContent = isEn ? 'Paid · Preparing Order' : 'Lunas · Menyiapkan Pesanan';
    }
  } else if (order.payment_status === 'EXPIRED') {
    statusBadge.className = 'payment-meta-badge status-expired';
    statusBadge.textContent = isEn ? 'Expired' : 'Kedaluwarsa';
  } else if (order.payment_status === 'CANCELLED') {
    statusBadge.className = 'payment-meta-badge status-cancelled';
    statusBadge.textContent = isEn ? 'Cancelled' : 'Dibatalkan';
  } else {
    statusBadge.className = 'payment-meta-badge status-pending';
    statusBadge.textContent = isEn ? 'Awaiting Payment' : 'Menunggu Pembayaran';
  }
}

function hideAllCashierViews() {
  const ids = ['pendingView', 'successView', 'expiredView', 'cancelledView', 'refundedView'];
  ids.forEach(id => {
    const el = document.getElementById(id);
    if (el) el.style.display = 'none';
  });
}

async function checkStatus(force = false) {
  if (!currentInvoice || isPolling || (!force && isTerminal)) return;
  isPolling = true;

  try {
    const statusUrl = window.digimestApi
      ? window.digimestApi(`/api/orders/${encodeURIComponent(currentInvoice)}/status`)
      : `/api/orders/${encodeURIComponent(currentInvoice)}/status`;
    const res = await fetch(statusUrl, { cache: 'no-store' });
    if (!res.ok) throw new Error('Status request failed: HTTP ' + res.status);

    const json = await res.json();
    if (!json.success || !json.data) throw new Error('Status response invalid');

    const order = json.data;
    currentOrderData = order;
    statusErrorCount = 0;
    hideStatusErrorView();
    updatePollStatusText();

    const isEn = document.documentElement.lang === 'en';
    currentClaimCode = order.claim_code || '';
    updateStatusBadge(order, isEn);

    // Sync order state into local history only when snapshot changed
    const handler = getOrderHandler();
    if (handler) {
      const signature = [
        order.invoice_number,
        order.payment_status,
        order.claim_code || '',
        order.fulfillment_status || '',
        (order.delivered_items || []).length
      ].join('|');

      if (signature !== lastSyncedSignature) {
        lastSyncedSignature = signature;
        handler.saveOrder({
          invoice_number: order.invoice_number,
          claim_code: order.claim_code || '',
          product_name: order.product_name,
          quantity: order.quantity,
          total_amount: order.total_amount,
          payment_gateway: order.payment_gateway || '',
          payment_method: order.payment_method || '',
          payment_channel: order.payment_channel || '',
          crypto_amount_str: order.crypto_amount_str || '',
          crypto_currency: order.crypto_currency || '',
          customer_email: order.customer_email || '',
          fulfillment_status: order.fulfillment_status || '',
          payment_status: order.payment_status,
          expires_at: order.expires_at,
          created_at: order.created_at
        });
      }
    }

    if (order.customer_email) {
      const emailNotice = document.getElementById('emailNotice');
      const emailDisplay = document.getElementById('buyerEmailDisplay');
      if (emailNotice && emailDisplay) {
        emailDisplay.textContent = order.customer_email;
        emailNotice.style.display = 'inline-flex';
      }
    }

    if (order.fulfillment_status === 'REFUNDED') {
      isTerminal = true;
      isServerTerminal = true;
      stopPolling();
      if (handler) handler.updateOrderStatus(order.invoice_number, 'PAID');
      showRefundedView(order);
      return;
    }

    if (order.payment_status === 'PAID') {
      clearInterval(timerInterval);
      timerInterval = null;
      if (handler) handler.updateOrderStatus(order.invoice_number, 'PAID');

      const items = Array.isArray(order.delivered_items) ? order.delivered_items : [];
      const fStatus = order.fulfillment_status || '';
      const isHoldOrManual = !!(
        order.is_quota_out ||
        fStatus === 'PENDING_MANUAL_DELIVERY' ||
        fStatus === 'HOLD_PRICE_SPIKE' ||
        fStatus === 'HOLD_INSUFFICIENT_BOT_BALANCE' ||
        fStatus === 'FAILED'
      );

      if (items.length > 0 || fStatus === 'SUCCESS') {
        isTerminal = true;
        isServerTerminal = true;
        stopPolling();
        showSuccessView(order);
      } else if (isHoldOrManual) {
        isTerminal = false;
        isServerTerminal = false;
        showSuccessView(order);
        resetPollingRate(10000);
      } else {
        isTerminal = false;
        isServerTerminal = false;
        showSuccessView(order);
        resetPollingRate(5000);
      }
      return;
    }

    if (order.payment_status === 'EXPIRED') {
      isTerminal = true;
      isServerTerminal = true;
      stopPolling();
      if (handler) handler.updateOrderStatus(order.invoice_number, 'EXPIRED');
      showExpiredView();
      return;
    }

    if (order.payment_status === 'CANCELLED') {
      isTerminal = true;
      isServerTerminal = true;
      stopPolling();
      if (handler) handler.updateOrderStatus(order.invoice_number, 'CANCELLED');
      showCancelledView();
      return;
    }

    // Active PENDING order
    sawPendingInSession = true;
    isTerminal = false;
    isServerTerminal = false;
    hideAllCashierViews();
    const pendingView = document.getElementById('pendingView');
    if (pendingView) pendingView.style.display = 'block';
    const timerBox = document.querySelector('.timer-box-inline');
    if (timerBox) timerBox.style.display = '';
    renderPendingView(order);
  } catch (err) {
    console.warn('Poll error:', err);
    statusErrorCount++;
    if (statusErrorCount >= 2 && !isTerminal) {
      clearInterval(pollInterval);
      pollInterval = null;
      showStatusErrorView();
    }
  } finally {
    isPolling = false;
  }
}

function renderPendingView(order) {
  currentOrderData = order;
  const isBinance = (order.payment_method === 'BINANCE_PAY' || order.payment_gateway === 'BINANCE');
  const isBEP20 = (
    order.payment_gateway === 'USDT_BEP20' ||
    order.payment_channel === 'BEP20' ||
    order.payment_gateway === 'PAYMENTG_BEP20' ||
    (order.payment_method === 'CRYPTO' && !isBinance)
  );

  const qrisBox = document.getElementById('qrisPendingContainer');
  const binanceBox = document.getElementById('binancePendingContainer');
  const bep20Box = document.getElementById('bep20PendingContainer');

  const qrisVisual = document.getElementById('qrisVisualBox');
  const binanceVisual = document.getElementById('binanceVisualBox');
  const bep20Visual = document.getElementById('bep20VisualBox');

  const prodNameEl = document.getElementById('pendingProductName');
  if (prodNameEl && order.product_name) {
    prodNameEl.textContent = order.product_name;
  }
  const prodQtyEl = document.getElementById('pendingProductQty');
  if (prodQtyEl && order.quantity) {
    prodQtyEl.textContent = `${order.quantity}x`;
  }

  if (isBEP20) {
    if (qrisBox) qrisBox.style.display = 'none';
    if (binanceBox) binanceBox.style.display = 'none';
    if (bep20Box) bep20Box.style.display = 'flex';

    if (qrisVisual) qrisVisual.style.display = 'none';
    if (binanceVisual) binanceVisual.style.display = 'none';
    if (bep20Visual) bep20Visual.style.display = 'flex';

    if (order.qr_url) {
      const qrImg = document.getElementById('bep20QrCode');
      const safeQr = window.DigimestUtils?.safeUrl ? window.DigimestUtils.safeUrl(order.qr_url) : order.qr_url;
      if (qrImg && safeQr && qrImg.src !== safeQr) {
        qrImg.src = safeQr;
      }
    }

    const bepAmount = document.getElementById('bep20AmountDisplay');
    if (bepAmount && order.crypto_amount_str) {
      bepAmount.textContent = order.crypto_amount_str;
    }
    const bepCexAmount = document.getElementById('bep20CexAmount');
    if (bepCexAmount && order.crypto_amount_str) {
      bepCexAmount.textContent = order.crypto_amount_str;
    }
    const bepWallet = document.getElementById('bep20WalletDisplay');
    if (bepWallet && order.wallet_address) {
      bepWallet.textContent = order.wallet_address;
    }
  } else if (isBinance) {
    if (qrisBox) qrisBox.style.display = 'none';
    if (bep20Box) bep20Box.style.display = 'none';
    if (binanceBox) binanceBox.style.display = 'flex';

    if (qrisVisual) qrisVisual.style.display = 'none';
    if (bep20Visual) bep20Visual.style.display = 'none';
    if (binanceVisual) binanceVisual.style.display = 'flex';

    if (order.qr_url) {
      const qrImg = document.getElementById('binanceQrCode');
      const safeQr = window.DigimestUtils?.safeUrl ? window.DigimestUtils.safeUrl(order.qr_url) : order.qr_url;
      if (qrImg && safeQr && qrImg.src !== safeQr) {
        qrImg.src = safeQr;
      }
    }

    const cryptoAmt = document.getElementById('cryptoAmountDisplay');
    if (cryptoAmt && order.crypto_amount_str) {
      cryptoAmt.textContent = order.crypto_amount_str;
    }
    const cryptoCurr = document.getElementById('cryptoCurrencyDisplay');
    if (cryptoCurr && order.crypto_currency) {
      cryptoCurr.textContent = order.crypto_currency;
    }
    const payId = document.getElementById('binancePayIdDisplay');
    if (payId && order.binance_pay_id) {
      payId.textContent = order.binance_pay_id;
    }
    const accName = document.getElementById('binanceAccountNameDisplay');
    if (accName && order.binance_account_name) {
      accName.textContent = order.binance_account_name;
    }
  } else {
    if (binanceBox) binanceBox.style.display = 'none';
    if (bep20Box) bep20Box.style.display = 'none';
    if (qrisBox) qrisBox.style.display = 'flex';

    if (binanceVisual) binanceVisual.style.display = 'none';
    if (bep20Visual) bep20Visual.style.display = 'none';
    if (qrisVisual) qrisVisual.style.display = 'flex';

    const amtText = document.getElementById('totalAmountText');
    if (amtText) {
      const cur = window.DigimestCurrency ? window.DigimestCurrency.getCurrency() : 'IDR';
      const idrFormatted = 'Rp ' + Number(order.total_amount || 0).toLocaleString('id-ID');
      if (cur === 'USD' && window.DigimestCurrency) {
        const rate = window.DigimestCurrency.getRate();
        const usdVal = (Number(order.total_amount || 0) / rate).toFixed(2);
        amtText.textContent = `${idrFormatted} (~$${usdVal})`;
      } else {
        amtText.textContent = idrFormatted;
      }
    }

    if (order.qr_url) {
      const qrisImg = document.getElementById('qrisImage');
      const safeQr = window.DigimestUtils?.safeUrl ? window.DigimestUtils.safeUrl(order.qr_url) : order.qr_url;
      if (qrisImg && safeQr && qrisImg.src !== safeQr) {
        qrisImg.src = safeQr;
      }
    }
  }

  // Setup countdown timer
  if (!timerInterval) {
    let targetTime = parseTimestamp(order.expires_at);
    if (!targetTime && order.created_at) {
      const createdTime = parseTimestamp(order.created_at);
      if (createdTime) targetTime = createdTime + 15 * 60 * 1000;
    }
    if (!targetTime) {
      targetTime = Date.now() + 15 * 60 * 1000;
    }
    startCountdown(targetTime);
  }
}

function startCountdown(targetTime) {
  const timerText = document.getElementById('timerText');

  function update() {
    const now = Date.now();
    const distance = targetTime - now;

    if (distance <= 0) {
      isTerminal = true;
      stopPolling();
      const handler = getOrderHandler();
      if (handler) handler.updateOrderStatus(currentInvoice, 'EXPIRED');
      showExpiredView();
      return;
    }

    const minutes = Math.floor((distance % (1000 * 60 * 60)) / (1000 * 60));
    const seconds = Math.floor((distance % (1000 * 60)) / 1000);

    if (timerText) {
      timerText.textContent = `${minutes < 10 ? '0' : ''}${minutes}:${seconds < 10 ? '0' : ''}${seconds}`;
    }
  }

  update();
  if (!isTerminal) {
    timerInterval = setInterval(update, 1000);
  }
}

function showSuccessView(order) {
  clearInterval(timerInterval);
  timerInterval = null;
  hideAllCashierViews();

  const successView = document.getElementById('successView');
  if (successView) successView.style.display = 'block';
  const timerBox = document.querySelector('.timer-box-inline');
  if (timerBox) timerBox.style.display = 'none';

  const isEn = document.documentElement.lang === 'en';
  updateStatusBadge(order, isEn);

  const prodNameEl = document.getElementById('sProdName');
  if (prodNameEl) prodNameEl.textContent = order.product_name || '-';

  const warrantyEl = document.getElementById('sProdWarranty');
  if (warrantyEl) {
    warrantyEl.textContent = order.warranty_info || (isEn ? 'Store Warranty' : 'Garansi Toko');
  }

  currentClaimCode = order.claim_code || '';

  const paidCodeEl = document.getElementById('paidClaimCodeDisplay');
  if (paidCodeEl) {
    paidCodeEl.textContent = currentClaimCode || '-';
  }

  const directLinkEl = document.getElementById('paidDirectClaimLink');
  if (directLinkEl && currentClaimCode) {
    const claimPath = isEn ? '/en/claim' : '/claim';
    directLinkEl.href = `${window.location.origin}${claimPath}?code=${encodeURIComponent(currentClaimCode)}`;
  }

  const copyClaimBtn = document.getElementById('btnCopyClaimCode');
  if (copyClaimBtn && currentClaimCode) {
    copyClaimBtn.onclick = (e) => {
      copyWithFeedback(currentClaimCode, e.currentTarget);
    };
  }

  if (order.customer_email) {
    const emailNotice = document.getElementById('emailNotice');
    if (emailNotice) {
      emailNotice.classList.add('is-paid');
      emailNotice.style.background = '';
      emailNotice.style.borderColor = '';
      emailNotice.style.color = '';
      emailNotice.innerHTML = isEn
        ? `<span>Access code &amp; details sent to:</span> <strong>${escapeHtml(order.customer_email)}</strong>`
        : `<span>Kode akses &amp; rincian dikirim ke:</span> <strong>${escapeHtml(order.customer_email)}</strong>`;
      emailNotice.style.display = 'inline-flex';
    }
  }

  deliveredKeys = Array.isArray(order.delivered_items) ? order.delivered_items : [];
  const itemsContainer = document.getElementById('itemsContainer');
  const copyAllBtn = document.getElementById('copyAllKeysBtn');
  const headerTitleEl = document.getElementById('successHeaderTitle');
  const headerSubEl = document.getElementById('successHeaderSub');
  const fStatus = order.fulfillment_status || '';
  const isManualOrHold = !!(
    order.is_quota_out ||
    fStatus === 'PENDING_MANUAL_DELIVERY' ||
    fStatus === 'HOLD_PRICE_SPIKE' ||
    fStatus === 'HOLD_INSUFFICIENT_BOT_BALANCE' ||
    fStatus === 'FAILED'
  );

  if (isManualOrHold && deliveredKeys.length === 0) {
    if (copyAllBtn) copyAllBtn.style.display = 'none';

    if (headerTitleEl) {
      headerTitleEl.textContent = isEn
        ? 'Payment Verified — Order Being Prepared'
        : 'Pembayaran Diterima — Pesanan Sedang Disiapkan';
    }
    if (headerSubEl) {
      headerSubEl.textContent = isEn
        ? 'Our support team handles manual allocation directly. Save your Access Code or contact support below.'
        : 'Tim CS membantu penyiapan produk ini secara langsung. Simpan Kode Akses atau hubungi CS di bawah.';
    }

    const title = isEn
      ? (fStatus === 'PENDING_MANUAL_DELIVERY' ? 'Manual Order Queue' : 'Waiting for Admin Allocation')
      : (fStatus === 'PENDING_MANUAL_DELIVERY' ? 'Antrean Proses Admin' : 'Menunggu Alokasi Stok Admin');
    const defaultMsg = isEn
      ? `Your payment for Invoice ${currentInvoice} has been confirmed. Admin will deliver your digital item shortly (typically 5–15 minutes). Contact Customer Support below if you need urgent help.`
      : `Pembayaran untuk Invoice ${currentInvoice} sudah kami terima. Admin sedang menyiapkan produk Anda (umumnya 5–15 menit). Anda dapat langsung menghubungi CS di bawah.`;

    const supportMessage = isEn
      ? `Hello Digimest Support, I have completed payment for invoice ${currentInvoice} (${order.product_name || 'Product'}). Please assist with my order.`
      : `Halo Admin Digimest, saya sudah bayar Invoice ${currentInvoice} (${order.product_name || 'Produk'}). Mohon bantuan penyiapan pesanan saya.`;

    if (itemsContainer) {
      itemsContainer.innerHTML = `
        <div class="state-callout-box state-callout-warn">
          <h3 class="state-callout-title">${title}</h3>
          <p class="state-callout-body">${escapeHtml(order.quota_out_message || defaultMsg)}</p>
          <div class="state-callout-actions">
            <a href="#" target="_blank" rel="noopener noreferrer" class="btn-whatsapp-support" data-tele-cs data-support-message="${escapeHtml(supportMessage)}">
              ${isEn ? 'Contact Support via WhatsApp' : 'Hubungi CS via WhatsApp'}
            </a>
          </div>
        </div>
      `;
    }

    window.DigimestSupport?.refresh?.();

    if (!hasShownPaidToast && sawPendingInSession) {
      hasShownPaidToast = true;
      showToast(isEn ? 'Payment confirmed — preparing order.' : 'Pembayaran diterima — pesanan sedang disiapkan.');
    }
    return;
  }

  if (deliveredKeys.length === 0) {
    if (copyAllBtn) copyAllBtn.style.display = 'none';
    if (headerTitleEl) {
      headerTitleEl.textContent = isEn
        ? 'Payment Verified — Preparing Credentials'
        : 'Pembayaran Diterima — Menyiapkan Lisensi';
    }
    if (headerSubEl) {
      headerSubEl.textContent = isEn
        ? 'This page automatically checks for delivery every few seconds.'
        : 'Halaman ini memeriksa ketersediaan lisensi secara otomatis.';
    }
    if (itemsContainer) {
      itemsContainer.innerHTML = `
        <div class="state-callout-box state-callout-warn">
          <h3 class="state-callout-title">${isEn ? 'Processing System Queue' : 'Memproses Antrean Pengiriman'}</h3>
          <p class="state-callout-body">
            ${isEn
              ? 'Payment verified. Your license is being generated in the delivery queue (usually 1–2 minutes). Keep this tab open or save your Access Code.'
              : 'Pembayaran telah terverifikasi. Lisensi Anda sedang diambil dari antrean sistem (1–2 menit). Anda dapat menunggu di halaman ini atau simpan Kode Akses di samping.'}
          </p>
        </div>
      `;
    }
  } else {
    if (headerTitleEl) {
      headerTitleEl.textContent = isEn
        ? 'Payment Successful — Your Order is Ready'
        : 'Pembayaran Berhasil — Pesanan Anda Siap';
    }
    if (headerSubEl) {
      headerSubEl.textContent = isEn
        ? 'Copy your delivered credentials below and store them in a safe place.'
        : 'Salin rincian lisensi di bawah dan simpan data akses Anda.';
    }
    if (copyAllBtn) copyAllBtn.style.display = 'inline-flex';
    if (itemsContainer) {
      itemsContainer.innerHTML = `<div class="license-list-stack">${deliveredKeys.map(item => `
        <div class="license-item-box">
          <span>${escapeHtml(item)}</span>
          <button type="button" class="copy-mini-btn" data-copy="${escapeHtml(item)}">${isEn ? 'Copy' : 'Salin'}</button>
        </div>
      `).join('')}</div>`;
    }
  }

  const existingTx = document.getElementById('successTxHashRow');
  if (existingTx) existingTx.remove();

  const isBinanceOrder = (order.payment_method === 'BINANCE_PAY' || order.payment_gateway === 'BINANCE');
  const isBEP20Order = (
    order.payment_gateway === 'USDT_BEP20' ||
    order.payment_channel === 'BEP20' ||
    order.payment_gateway === 'PAYMENTG_BEP20' ||
    order.payment_method === 'USDT' ||
    (order.payment_method === 'CRYPTO' && !isBinanceOrder)
  );

  if (itemsContainer && itemsContainer.parentNode) {
    if (isBEP20Order && order.tx_hash && typeof order.tx_hash === 'string' && order.tx_hash.toLowerCase().startsWith('0x') && order.tx_hash.length >= 60) {
      const txRow = document.createElement('div');
      txRow.id = 'successTxHashRow';
      txRow.className = 'tx-hash-row';
      txRow.innerHTML = `
        <span>${isEn ? 'Blockchain Tx Hash (BSC):' : 'Hash Transaksi Blockchain (BSC):'}</span>
        <a href="https://bscscan.com/tx/${encodeURIComponent(order.tx_hash)}" target="_blank" rel="noopener noreferrer" title="${escapeHtml(order.tx_hash)}">
          ${escapeHtml(order.tx_hash.slice(0, 10))}...${escapeHtml(order.tx_hash.slice(-8))}
        </a>
      `;
      itemsContainer.parentNode.appendChild(txRow);
    } else if (isBinanceOrder && order.binance_tx_id && order.binance_tx_id !== 'MANUAL_ADMIN_CONFIRMATION' && !order.binance_tx_id.startsWith('sbx_')) {
      const txRow = document.createElement('div');
      txRow.id = 'successTxHashRow';
      txRow.className = 'tx-hash-row';
      txRow.innerHTML = `
        <span>${isEn ? 'Binance Order Ref:' : 'Referensi Transaksi Binance:'}</span>
        <span style="font-family: var(--font-mono); font-weight: 700;">${escapeHtml(order.binance_tx_id)}</span>
      `;
      itemsContainer.parentNode.appendChild(txRow);
    }
  }

  if (!hasShownPaidToast && sawPendingInSession && deliveredKeys.length > 0) {
    hasShownPaidToast = true;
    showToast(isEn ? 'Payment successful. License ready.' : 'Pembayaran berhasil. Lisensi siap digunakan.');
  }
}

function showRefundedView(order) {
  isTerminal = true;
  isServerTerminal = true;
  stopPolling();
  hideAllCashierViews();

  const isEn = document.documentElement.lang === 'en';
  updateStatusBadge(order, isEn);

  const timerBox = document.querySelector('.timer-box-inline');
  if (timerBox) timerBox.style.display = 'none';

  const refundedView = document.getElementById('refundedView');
  if (refundedView) {
    const csLink = refundedView.querySelector('[data-tele-cs]');
    if (csLink) {
      const msg = isEn
        ? `Hello Digimest, I have a question regarding refunded order ${currentInvoice}.`
        : `Halo Digimest, saya ingin bertanya mengenai dana refund pesanan ${currentInvoice}.`;
      csLink.setAttribute('data-support-message', msg);
    }
    refundedView.style.display = 'flex';
  }
  window.DigimestSupport?.refresh?.();
}

function showExpiredView() {
  isTerminal = true;
  stopPolling();
  hideAllCashierViews();
  const isEn = document.documentElement.lang === 'en';
  updateStatusBadge({ payment_status: 'EXPIRED' }, isEn);
  const expView = document.getElementById('expiredView');
  if (expView) expView.style.display = 'flex';
  const timerText = document.getElementById('timerText');
  if (timerText) timerText.textContent = '00:00';
}

function showCancelledView() {
  isTerminal = true;
  isServerTerminal = true;
  stopPolling();
  hideAllCashierViews();
  const isEn = document.documentElement.lang === 'en';
  updateStatusBadge({ payment_status: 'CANCELLED' }, isEn);
  const canView = document.getElementById('cancelledView');
  if (canView) canView.style.display = 'flex';
  const timerBox = document.querySelector('.timer-box-inline');
  if (timerBox) timerBox.style.display = 'none';
}

function openCancelModal() {
  document.getElementById('cancelConfirmModal')?.classList.add('open');
}

function closeCancelModal() {
  document.getElementById('cancelConfirmModal')?.classList.remove('open');
}

async function confirmCancelOrder() {
  const isEn = document.documentElement.lang === 'en';
  const btn = document.getElementById('btnConfirmCancelAction');
  if (btn) {
    btn.disabled = true;
    btn.textContent = isEn ? 'Cancelling...' : 'Membatalkan...';
  }

  try {
    const cancelUrl = window.digimestApi
      ? window.digimestApi(`/api/orders/${encodeURIComponent(currentInvoice)}/cancel`)
      : `/api/orders/${encodeURIComponent(currentInvoice)}/cancel`;
    const res = await fetch(cancelUrl, { method: 'POST' });
    const json = await res.json();

    if (!json.success) {
      showToast(json.error || (isEn ? 'Failed to cancel order.' : 'Gagal membatalkan pesanan.'));
      if (btn) {
        btn.disabled = false;
        btn.textContent = isEn ? 'Yes, Cancel' : 'Ya, Batalkan';
      }
      return;
    }

    closeCancelModal();
    isTerminal = true;
    isServerTerminal = true;
    stopPolling();

    const handler = getOrderHandler();
    if (handler) {
      handler.updateOrderStatus(currentInvoice, 'CANCELLED');
    }

    showCancelledView();
    showToast(isEn ? 'Order cancelled.' : 'Pesanan berhasil dibatalkan.');
  } catch (err) {
    showToast((isEn ? 'Connection error: ' : 'Koneksi terputus: ') + err.message);
    if (btn) {
      btn.disabled = false;
      btn.textContent = isEn ? 'Yes, Cancel' : 'Ya, Batalkan';
    }
  }
}

async function triggerManualCheck(e) {
  const isEn = document.documentElement.lang === 'en';
  const targetBtn = (e && e.currentTarget) ? e.currentTarget : document.getElementById('btnManualCheck');
  if (!currentInvoice) return;

  const isMainCheckBtn = targetBtn && targetBtn.id === 'btnManualCheck';
  const spinner = isMainCheckBtn ? document.getElementById('manualCheckSpinner') : null;
  const icon = isMainCheckBtn ? document.getElementById('manualCheckIcon') : null;
  const textEl = isMainCheckBtn ? document.getElementById('manualCheckText') : null;

  if (targetBtn && !targetBtn.dataset.origLabel) {
    targetBtn.dataset.origLabel = textEl ? textEl.textContent : targetBtn.textContent.trim();
  }

  if (spinner) spinner.style.display = 'inline-block';
  if (icon) icon.style.display = 'none';
  if (textEl) {
    textEl.textContent = isEn ? 'Checking payment status...' : 'Memeriksa status pembayaran...';
  } else if (targetBtn) {
    targetBtn.textContent = isEn ? 'Checking payment status...' : 'Memeriksa status pembayaran...';
  }

  if (targetBtn) {
    targetBtn.disabled = true;
  }

  try {
    const checkUrl = window.digimestApi
      ? window.digimestApi(`/api/orders/${encodeURIComponent(currentInvoice)}/check`)
      : `/api/orders/${encodeURIComponent(currentInvoice)}/check`;
    const res = await fetch(checkUrl, { method: 'POST' });
    const json = await res.json();

    await checkStatus(true);

    if (json.success && json.data && json.data.payment_status === 'PAID') {
      return;
    }

    showToast(
      json.message ||
        (isEn
          ? 'Payment not detected yet. Please wait 10–30 seconds and try again.'
          : 'Pembayaran belum terdeteksi. Silakan tunggu 10–30 detik lalu coba lagi.')
    );
  } catch (err) {
    showToast((isEn ? 'Failed to check payment: ' : 'Gagal memeriksa status: ') + err.message);
  } finally {
    clearTimeout(manualCheckTimer);
    manualCheckTimer = setTimeout(() => {
      if (spinner) spinner.style.display = 'none';
      if (icon) icon.style.display = 'inline-block';
      const restoreLabel =
        (targetBtn && targetBtn.dataset.origLabel) ||
        (isEn ? 'I Have Paid (Check Status)' : 'Saya Sudah Bayar (Cek Status)');
      if (textEl) {
        textEl.textContent = restoreLabel;
      } else if (targetBtn) {
        targetBtn.textContent = restoreLabel;
      }
      if (targetBtn) {
        targetBtn.disabled = false;
      }
    }, 4000);
  }
}

function downloadQrisImage() {
  const qrisImg = document.getElementById('qrisImage');
  const isEn = document.documentElement.lang === 'en';
  if (!qrisImg || !qrisImg.src) {
    showToast(isEn ? 'QR image not ready yet.' : 'Gambar QR belum siap diunduh.');
    return;
  }

  fetch(qrisImg.src, { mode: 'cors' })
    .then(res => {
      if (!res.ok) throw new Error('Network error: ' + res.status);
      return res.blob();
    })
    .then(blob => {
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `QRIS-${currentInvoice || 'Digimest'}.png`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      showToast(isEn ? 'QRIS image downloaded.' : 'Gambar QRIS berhasil diunduh.');
    })
    .catch(() => {
      try {
        const canvas = document.createElement('canvas');
        canvas.width = qrisImg.naturalWidth || 250;
        canvas.height = qrisImg.naturalHeight || 250;
        const ctx = canvas.getContext('2d');
        ctx.drawImage(qrisImg, 0, 0);
        canvas.toBlob(blob => {
          if (blob) {
            const url = URL.createObjectURL(blob);
            const a = document.createElement('a');
            a.href = url;
            a.download = `QRIS-${currentInvoice || 'Digimest'}.png`;
            document.body.appendChild(a);
            a.click();
            document.body.removeChild(a);
            URL.revokeObjectURL(url);
            showToast(isEn ? 'QRIS image downloaded.' : 'Gambar QRIS berhasil diunduh.');
          } else {
            window.open(qrisImg.src, '_blank');
          }
        });
      } catch (e) {
        window.open(qrisImg.src, '_blank');
      }
    });
}

function copyAllKeys() {
  if (deliveredKeys.length === 0) return;
  copyText(deliveredKeys.join('\n'));
}

function escapeHtml(str) {
  if (!str) return '';
  return String(str).replace(/[&<>'"]/g, tag => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    "'": '&#39;',
    '"': '&quot;'
  }[tag] || tag));
}

document.addEventListener('DOMContentLoaded', () => {
  loadPaymentDetails();

  document.getElementById('btnManualCheck')?.addEventListener('click', triggerManualCheck);
  document.getElementById('btnCheckExpiredLate')?.addEventListener('click', triggerManualCheck);
  document.getElementById('copyAllKeysBtn')?.addEventListener('click', copyAllKeys);
  document.getElementById('btnDownloadQris')?.addEventListener('click', downloadQrisImage);

  document.getElementById('btnCopyQrisAmount')?.addEventListener('click', (e) => {
    const el = document.getElementById('totalAmountText');
    if (el) {
      const rawText = el.textContent.trim();
      const match = rawText.match(/Rp\s*([\d\.,]+)/i);
      const cleanVal = match ? match[1].replace(/\./g, '') : rawText.replace(/[^\d]/g, '');
      copyWithFeedback(cleanVal || rawText, e.currentTarget);
    }
  });

  document.getElementById('btnCopyCryptoAmount')?.addEventListener('click', (e) => {
    const el = document.getElementById('cryptoAmountDisplay');
    if (el) copyWithFeedback(el.textContent.trim(), e.currentTarget);
  });
  document.getElementById('btnCopyPayId')?.addEventListener('click', (e) => {
    const el = document.getElementById('binancePayIdDisplay');
    if (el) copyWithFeedback(el.textContent.trim(), e.currentTarget);
  });

  document.getElementById('btnCopyBep20Amount')?.addEventListener('click', (e) => {
    const el = document.getElementById('bep20AmountDisplay');
    if (el) copyWithFeedback(el.textContent.trim(), e.currentTarget);
  });
  document.getElementById('btnCopyBep20Wallet')?.addEventListener('click', (e) => {
    const el = document.getElementById('bep20WalletDisplay');
    if (el) copyWithFeedback(el.textContent.trim(), e.currentTarget);
  });

  document.getElementById('btnCancelOrder')?.addEventListener('click', openCancelModal);
  document.getElementById('btnDismissCancelModal')?.addEventListener('click', closeCancelModal);
  document.getElementById('btnConfirmCancelAction')?.addEventListener('click', confirmCancelOrder);
  document.getElementById('cancelConfirmModal')?.addEventListener('click', (e) => {
    if (e.target.id === 'cancelConfirmModal') closeCancelModal();
  });

  // Pause polling when tab is hidden; check once immediately on return when not finalized on server
  document.addEventListener('visibilitychange', async () => {
    if (document.hidden) {
      clearInterval(pollInterval);
      pollInterval = null;
      return;
    }
    if (currentInvoice && !isServerTerminal) {
      clearInterval(pollInterval);
      pollInterval = null;
      await checkStatus(true);
      if (!isTerminal && !pollInterval) {
        pollInterval = setInterval(() => checkStatus(false), currentPollRateMs);
      }
    }
  });

  document.getElementById('itemsContainer')?.addEventListener('click', (e) => {
    const btn = e.target.closest('.copy-mini-btn[data-copy]');
    if (!btn) return;
    copyWithFeedback(btn.getAttribute('data-copy'), btn);
  });

  document.getElementById('btnRetryStatus')?.addEventListener('click', retryStatusCheck);

  window.addEventListener('currencychange', () => {
    if (currentOrderData) {
      renderPendingView(currentOrderData);
    }
  });
});
