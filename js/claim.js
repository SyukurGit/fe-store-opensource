// Digimest Order Tracker & License Claim Engine

function showToast(msg) {
  const toast = document.getElementById('toast');
  if (!toast) return;
  toast.textContent = msg;
  toast.classList.add('show');
  setTimeout(() => toast.classList.remove('show'), 2500);
}

function copyText(text, btnEl) {
  const isEn = (document.documentElement && document.documentElement.lang === 'en') || (window.location.pathname.startsWith('/en'));
  if (window.DigimestUtils && typeof window.DigimestUtils.copyText === 'function') {
    window.DigimestUtils.copyText(text);
  } else if (navigator.clipboard && navigator.clipboard.writeText) {
    navigator.clipboard.writeText(text).then(() => {
      showToast(isEn ? 'Copied to clipboard.' : 'Berhasil disalin ke clipboard.');
    }).catch(() => {
      showToast(isEn ? 'Failed to copy.' : 'Gagal menyalin.');
    });
  } else {
    try {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      document.body.removeChild(ta);
      showToast(isEn ? 'Copied to clipboard.' : 'Berhasil disalin ke clipboard.');
    } catch (e) {
      showToast(isEn ? 'Failed to copy.' : 'Gagal menyalin.');
    }
  }

  if (btnEl) {
    const orig = btnEl.dataset.origLabel || btnEl.textContent;
    btnEl.dataset.origLabel = orig;
    btnEl.classList.add('copied');
    btnEl.textContent = isEn ? 'Copied' : 'Tersalin';
    setTimeout(() => {
      btnEl.classList.remove('copied');
      btnEl.textContent = orig;
    }, 1500);
  }
}

async function doClaim(queryCode) {
  const loading = document.getElementById('claimLoading');
  const errBox = document.getElementById('claimError');
  const resultBox = document.getElementById('claimResult');

  const isEn = (document.documentElement && document.documentElement.lang === 'en') || (window.location.pathname.startsWith('/en'));
  const catalogUrl = isEn ? '/en/' : '/';

  if (loading) loading.style.display = 'block';
  if (errBox) errBox.style.display = 'none';
  if (resultBox) resultBox.style.display = 'none';

  try {
    const claimUrl = window.digimestApi
      ? window.digimestApi(`/api/claim?code=${encodeURIComponent(queryCode)}`)
      : `/api/claim?code=${encodeURIComponent(queryCode)}`;
    const res = await fetch(claimUrl);
    const data = await res.json();

    if (loading) loading.style.display = 'none';

    if (!res.ok || !data.success) {
      if (errBox) {
        const notFoundText = isEn ? 'Order with that code was not found.' : 'Pesanan dengan kode tersebut tidak ditemukan.';
        const backText = isEn ? 'Back to Store Catalog' : 'Kembali ke Katalog Toko';
        errBox.innerHTML = `
          <div>${escapeHtml(data.error || notFoundText)}</div>
          <div style="margin-top: 8px;">
            <a href="${catalogUrl}">${backText}</a>
          </div>
        `;
        errBox.style.display = 'block';
      }
      return;
    }

    renderClaimResult(data);
  } catch (err) {
    if (loading) loading.style.display = 'none';
    if (errBox) {
      const connFailText = isEn ? 'Connection failed: ' : 'Koneksi gagal: ';
      const backText = isEn ? 'Back to Store Catalog' : 'Kembali ke Katalog Toko';
      errBox.innerHTML = `
        <div>${connFailText}${escapeHtml(err.message)}</div>
        <div style="margin-top: 8px;">
          <a href="${catalogUrl}">${backText}</a>
        </div>
      `;
      errBox.style.display = 'block';
    }
  }
}

function renderClaimResult(data) {
  const resultBox = document.getElementById('claimResult');
  if (resultBox) resultBox.style.display = 'flex';

  const orderHandler = window.DigimestOrders || window.StoreKuOrders || window.DigihubOrders;
  if (orderHandler && data.invoice_number) {
    try {
      orderHandler.saveOrder({
        invoice_number: data.invoice_number,
        claim_code: data.claim_code,
        product_name: data.product_name,
        quantity: data.quantity,
        total_amount: data.total_amount,
        payment_gateway: data.payment_gateway,
        payment_method: data.payment_method,
        payment_channel: data.payment_channel,
        crypto_amount_str: data.crypto_amount_str,
        crypto_currency: data.crypto_currency,
        payment_status: data.payment_status,
        created_at: data.created_at
      });
    } catch (e) {
      console.warn('Failed to save order to history:', e);
    }
  }

  const isEn = (document.documentElement && document.documentElement.lang === 'en') || (window.location.pathname.startsWith('/en'));
  const catalogUrl = isEn ? '/en/' : '/';
  const paymentPath = isEn ? '/en/payment' : '/payment';

  const prodNameEl = document.getElementById('resProductName');
  if (prodNameEl) {
    prodNameEl.textContent = `${data.product_name || (isEn ? 'Digital Product' : 'Produk Digital')} (${data.quantity || 1} item)`;
  }

  const invoiceEl = document.getElementById('resInvoice');
  if (invoiceEl) {
    invoiceEl.textContent = data.claim_code
      ? `Invoice: ${data.invoice_number} · ${isEn ? 'Access Code' : 'Kode Akses'}: ${data.claim_code}`
      : `Invoice: ${data.invoice_number}`;
  }

  const statusBadge = document.getElementById('resStatusBadge');
  const items = Array.isArray(data.delivered_items) ? data.delivered_items : [];
  const fStatus = data.fulfillment_status || '';
  const isRefunded = fStatus === 'REFUNDED';
  const isExpired = data.payment_status === 'EXPIRED';
  const isCancelled = data.payment_status === 'CANCELLED';
  const isCrypto = (data.payment_gateway === 'BINANCE_PAY' || data.payment_gateway === 'USDT_BEP20' || data.payment_method === 'CRYPTO' || data.payment_method === 'BINANCE_PAY');
  const isHoldOrManual = !!(
    data.is_quota_out ||
    fStatus === 'PENDING_MANUAL_DELIVERY' ||
    fStatus === 'HOLD_PRICE_SPIKE' ||
    fStatus === 'HOLD_INSUFFICIENT_BOT_BALANCE' ||
    fStatus === 'FAILED'
  );

  if (statusBadge) {
    statusBadge.style.color = '';
    statusBadge.style.borderColor = '';
    statusBadge.style.background = '';

    if (isRefunded) {
      statusBadge.className = 'payment-meta-badge status-refunded';
      statusBadge.textContent = isEn ? 'Refunded' : 'Dana Direfund';
    } else if (isExpired) {
      statusBadge.className = 'payment-meta-badge status-expired';
      statusBadge.textContent = isEn ? 'Expired' : 'Kedaluwarsa';
    } else if (isCancelled) {
      statusBadge.className = 'payment-meta-badge status-cancelled';
      statusBadge.textContent = isEn ? 'Cancelled' : 'Dibatalkan';
    } else if (data.payment_status === 'PAID') {
      if (fStatus === 'SUCCESS' || (items.length > 0 && !isHoldOrManual)) {
        statusBadge.className = 'payment-meta-badge status-paid';
        statusBadge.textContent = isEn ? 'Paid · Ready' : 'Lunas · Siap Dipakai';
      } else {
        statusBadge.className = 'payment-meta-badge status-processing';
        statusBadge.textContent = isEn ? 'Paid · Preparing Order' : 'Lunas · Menyiapkan Pesanan';
      }
    } else {
      statusBadge.className = 'payment-meta-badge status-pending';
      statusBadge.textContent = isEn ? 'Awaiting Payment' : 'Menunggu Pembayaran';
    }
  }

  const itemsContainer = document.getElementById('resItemsContainer');
  if (itemsContainer) {
    if (isRefunded) {
      const msg = isEn
        ? `Hello Digimest Support, I have a question about refunded order ${data.invoice_number || ''}.`
        : `Halo Digimest, saya ingin menanyakan pesanan refund ${data.invoice_number || ''}.`;
      itemsContainer.innerHTML = `
        <div class="state-callout-box state-callout-neutral">
          <h3 class="state-callout-title">${isEn ? 'Order Refunded' : 'Dana Pesanan Telah Direfund'}</h3>
          <p class="state-callout-body">
            ${isEn
              ? 'This order was resolved with a refund by our admin team. Contact Customer Support below if you need more information.'
              : 'Pesanan ini telah diselesaikan dengan pengembalian dana (refund) oleh tim admin. Hubungi CS bila membutuhkan bantuan.'}
          </p>
          <div class="state-callout-actions">
            <a href="${catalogUrl}" class="btn-buy">${isEn ? 'Store Catalog' : 'Katalog Toko'}</a>
            <a href="#" target="_blank" rel="noopener noreferrer" class="btn-secondary-ink" data-tele-cs data-support-message="${escapeHtml(msg)}">${isEn ? 'WhatsApp Support' : 'Hubungi CS'}</a>
          </div>
        </div>
      `;
    } else if (isExpired) {
      itemsContainer.innerHTML = `
        <div class="state-callout-box state-callout-danger">
          <h3 class="state-callout-title">${isEn ? 'Payment Window Expired' : 'Batas Waktu Pembayaran Habis'}</h3>
          <p class="state-callout-body">
            ${isEn
              ? `The ${isCrypto ? 'crypto' : '15-minute QRIS'} payment window for this order has expired. Please place a new order from the catalog.`
              : `Batas waktu pembayaran ${isCrypto ? 'Crypto' : 'QRIS 15 menit'} telah habis. Silakan buat pesanan baru di katalog toko.`}
          </p>
          <div class="state-callout-actions">
            <a href="${catalogUrl}" class="btn-buy">${isEn ? 'Order from Catalog' : 'Pesan Ulang di Katalog'}</a>
          </div>
        </div>
      `;
    } else if (isCancelled) {
      itemsContainer.innerHTML = `
        <div class="state-callout-box state-callout-neutral">
          <h3 class="state-callout-title">${isEn ? 'Order Cancelled' : 'Pesanan Dibatalkan'}</h3>
          <p class="state-callout-body">
            ${isEn
              ? 'This transaction was cancelled and its payment invoice is inactive. You can place a new order anytime.'
              : 'Transaksi ini telah dibatalkan dan tagihannya tidak aktif. Anda dapat membuat pesanan baru kapan saja.'}
          </p>
          <div class="state-callout-actions">
            <a href="${catalogUrl}" class="btn-buy">${isEn ? 'Back to Catalog' : 'Kembali ke Katalog'}</a>
          </div>
        </div>
      `;
    } else if (fStatus === 'PENDING_MANUAL_DELIVERY') {
      const supportMessage = isEn
        ? `Hello Digimest, I need help with order ${data.invoice_number || ''} (${data.product_name || 'Product'}).`
        : `Halo Digimest, saya butuh bantuan untuk pesanan ${data.invoice_number || ''} (${data.product_name || 'Produk'}).`;
      itemsContainer.innerHTML = `
        <div class="state-callout-box state-callout-warn">
          <h3 class="state-callout-title">${isEn ? 'Payment Verified — Manual Order Queue' : 'Pembayaran Diterima — Antrean Proses Admin'}</h3>
          <p class="state-callout-body">
            ${isEn
              ? `We have received your payment for Invoice <strong>${escapeHtml(data.invoice_number)}</strong>. Our admin team is preparing your digital item. Contact Customer Support below or wait for email delivery.`
              : `Pembayaran Invoice <strong>${escapeHtml(data.invoice_number)}</strong> sudah kami terima. Produk ini disiapkan secara manual oleh admin (atau hubungi CS di bawah dengan menyebut Invoice Anda).`}
          </p>
          <div class="state-callout-actions">
            <a href="#" target="_blank" rel="noopener noreferrer" class="btn-whatsapp-support" data-tele-cs data-support-message="${escapeHtml(supportMessage)}">
              ${isEn ? 'Contact Support via WhatsApp' : 'Hubungi CS via WhatsApp'}
            </a>
          </div>
        </div>
      `;
    } else if (isHoldOrManual) {
      const title = isEn
        ? (fStatus === 'FAILED' || fStatus === 'HOLD_INSUFFICIENT_BOT_BALANCE'
            ? 'Payment Verified — Preparing Product Allocation'
            : 'Payment Verified — Waiting for Stock')
        : (fStatus === 'FAILED' || fStatus === 'HOLD_INSUFFICIENT_BOT_BALANCE'
            ? 'Pembayaran Diterima — Menunggu Penyiapan Admin'
            : 'Pembayaran Diterima — Menunggu Alokasi Stok');
      const defaultMsg = isEn
        ? 'Your payment has been received. Our admin team is allocating stock for this order (typically 5–15 minutes). Contact Customer Support below for direct assistance.'
        : 'Pembayaran Anda telah kami terima. Tim admin sedang menyiapkan dan mengalokasikan stok pesanan ini (biasanya 5–15 menit). Hubungi CS di bawah jika butuh bantuan cepat.';
      const supportMessage = isEn
        ? `Hello Admin Digimest, I need assistance with my order ${data.invoice_number || ''} (${data.product_name || 'Product'}).`
        : `Halo Admin Digimest, saya ingin konfirmasi pesanan Invoice ${data.invoice_number || ''} (${data.product_name || 'Produk'}).`;

      itemsContainer.innerHTML = `
        <div class="state-callout-box state-callout-warn">
          <h3 class="state-callout-title">${title}</h3>
          <p class="state-callout-body">${escapeHtml(data.quota_out_message || defaultMsg)}</p>
          <div class="state-callout-actions">
            <a href="#" target="_blank" rel="noopener noreferrer" class="btn-whatsapp-support" data-tele-cs data-support-message="${escapeHtml(supportMessage)}">
              ${isEn ? 'Contact Support via WhatsApp' : 'Hubungi CS via WhatsApp'}
            </a>
          </div>
        </div>
      `;
    } else if (items.length === 0) {
      if (data.payment_status === 'PAID') {
        itemsContainer.innerHTML = `
          <div class="state-callout-box state-callout-warn">
            <h3 class="state-callout-title">${isEn ? 'Processing Order Queue' : 'Memproses Pengiriman Lisensi'}</h3>
            <p class="state-callout-body">
              ${isEn
                ? 'Your payment has been confirmed. Your digital item is currently being processed (1–2 minutes). Refresh this page shortly.'
                : 'Pembayaran Anda telah diterima. Rincian lisensi sedang diproses sistem (1–2 menit). Muat ulang halaman sebentar lagi.'}
            </p>
          </div>
        `;
      } else {
        const isBinanceOrder = (data.payment_method === 'BINANCE_PAY' || (data.payment_channel && data.payment_channel.toUpperCase().includes('BINANCE')));
        const isBEP20Order = (data.payment_gateway === 'USDT_BEP20' || data.payment_channel === 'BEP20' || (data.payment_method === 'CRYPTO' && !isBinanceOrder));
        let payBtnText;
        if (isBEP20Order) {
          payBtnText = isEn ? 'Pay via USDT (BEP-20)' : 'Bayar via USDT (BEP-20)';
        } else if (isBinanceOrder) {
          payBtnText = isEn ? 'Pay via Binance Pay' : 'Bayar via Binance Pay';
        } else {
          payBtnText = isEn ? 'Complete Payment via QRIS' : 'Lanjutkan Bayar QRIS';
        }
        itemsContainer.innerHTML = `
          <div class="state-callout-box state-callout-neutral">
            <h3 class="state-callout-title">${isEn ? 'Awaiting Payment' : 'Pesanan Belum Dibayar'}</h3>
            <p class="state-callout-body">
              ${isEn
                ? 'Complete your payment on the cashier page to unlock your digital item.'
                : 'Selesaikan pembayaran di halaman kasir agar rincian lisensi dapat diakses.'}
            </p>
            <div class="state-callout-actions">
              <a href="${paymentPath}?inv=${encodeURIComponent(data.invoice_number)}" class="btn-buy">${payBtnText}</a>
            </div>
          </div>
        `;
      }
    } else {
      itemsContainer.innerHTML = `<div class="license-list-stack">${items.map(item => `
        <div class="license-item-box">
          <span>${escapeHtml(item)}</span>
          <button type="button" class="copy-mini-btn" data-copy="${escapeHtml(item)}">${isEn ? 'Copy' : 'Salin'}</button>
        </div>
      `).join('')}</div>`;
    }
  }

  const warrantyTextEl = document.getElementById('resWarrantyText');
  if (warrantyTextEl) {
    warrantyTextEl.textContent = data.warranty_info || (isEn ? 'Official store warranty active.' : 'Garansi toko resmi aktif.');
  }

  const createdAtEl = document.getElementById('resCreatedAt');
  if (createdAtEl) {
    const parseTs = window.DigimestUtils?.parseTimestamp || window.parseTimestamp;
    const createdTs = parseTs ? parseTs(data.created_at) : null;
    createdAtEl.textContent = createdTs
      ? new Date(createdTs).toLocaleString(isEn ? 'en-GB' : 'id-ID', { dateStyle: 'medium', timeStyle: 'short' })
      : (data.created_at || '-');
  }

  const viewUrlWrap = document.getElementById('resViewUrlWrap');
  if (viewUrlWrap) {
    if (data.digitalcore_view_url) {
      viewUrlWrap.style.display = 'inline';
      const viewUrl = document.getElementById('resViewUrl');
      const safeViewUrl = window.DigimestUtils?.safeUrl ? window.DigimestUtils.safeUrl(data.digitalcore_view_url) : '';
      if (viewUrl && safeViewUrl) viewUrl.href = safeViewUrl;
    } else {
      viewUrlWrap.style.display = 'none';
    }
  }

  setupClaimReviewUI(data);
  window.DigimestSupport?.refresh?.();
}

let selectedStarRating = 5;

const starLabelsID = {
  1: '1.0 - Kurang Puas',
  2: '2.0 - Cukup',
  3: '3.0 - Baik',
  4: '4.0 - Puas',
  5: '5.0 - Sangat Puas'
};

const starLabelsEN = {
  1: '1.0 - Very Dissatisfied',
  2: '2.0 - Dissatisfied',
  3: '3.0 - Good',
  4: '4.0 - Satisfied',
  5: '5.0 - Very Satisfied'
};

function setupClaimReviewUI(order) {
  const isEn = (document.documentElement && document.documentElement.lang === 'en') || (window.location.pathname.startsWith('/en'));
  const card = document.getElementById('claimReviewCard');
  if (!card) return;

  const items = Array.isArray(order.delivered_items) ? order.delivered_items : [];
  const fStatus = order.fulfillment_status || '';
  const isReadyForReview =
    order.payment_status === 'PAID' &&
    fStatus !== 'REFUNDED' &&
    fStatus !== 'FAILED' &&
    fStatus !== 'PENDING_MANUAL_DELIVERY' &&
    !order.is_quota_out &&
    (fStatus === 'SUCCESS' || items.length > 0);

  if (!isReadyForReview) {
    card.style.display = 'none';
    return;
  }

  const storageKey = `reviewed_${order.invoice_number}`;
  if (localStorage.getItem(storageKey) === 'true') {
    card.style.display = 'flex';
    const form = document.getElementById('claimReviewForm');
    const succMsg = document.getElementById('claimReviewSuccessMsg');
    if (form) form.style.display = 'none';
    if (succMsg) succMsg.style.display = 'block';
    return;
  }

  card.style.display = 'flex';
  const form = document.getElementById('claimReviewForm');
  const succMsg = document.getElementById('claimReviewSuccessMsg');
  if (form) form.style.display = 'block';
  if (succMsg) succMsg.style.display = 'none';

  selectedStarRating = 5;
  updateStarPickerDisplay(5);

  const starBtns = document.querySelectorAll('#starPicker .star-btn');
  starBtns.forEach(btn => {
    btn.onclick = () => {
      const r = parseInt(btn.dataset.rating, 10);
      selectedStarRating = r;
      updateStarPickerDisplay(r);
    };
    btn.onmouseenter = () => {
      const r = parseInt(btn.dataset.rating, 10);
      previewStarPickerDisplay(r);
    };
  });

  const pickerEl = document.getElementById('starPicker');
  if (pickerEl) {
    pickerEl.onmouseleave = () => {
      updateStarPickerDisplay(selectedStarRating);
    };
  }

  if (form) {
    form.onsubmit = async (e) => {
      e.preventDefault();
      const btn = document.getElementById('btnSubmitReview');
      btn.disabled = true;
      btn.textContent = isEn ? 'Submitting...' : 'Mengirim...';

      const authorName = (document.getElementById('reviewAuthorInput')?.value || '').trim();
      const reviewText = (document.getElementById('reviewTextInput')?.value || '').trim();

      try {
        const url = window.digimestApi ? window.digimestApi('/api/reviews') : '/api/reviews';
        const res = await fetch(url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            invoice_number: order.invoice_number,
            claim_code: order.claim_code,
            rating: selectedStarRating,
            author_name: authorName,
            review_text: reviewText
          })
        });

        const json = await res.json();
        if (res.ok && json.success) {
          localStorage.setItem(storageKey, 'true');
          showToast(isEn ? 'Your review has been submitted.' : 'Ulasan Anda berhasil dikirim.');
          form.style.display = 'none';
          if (succMsg) succMsg.style.display = 'block';
        } else {
          showToast(json.error || (isEn ? 'Failed to submit review.' : 'Gagal mengirimkan ulasan.'));
        }
      } catch (err) {
        showToast((isEn ? 'Connection error: ' : 'Koneksi gagal: ') + err.message);
      } finally {
        btn.disabled = false;
        btn.textContent = isEn ? 'Submit Review' : 'Kirim Ulasan';
      }
    };
  }
}

function getStarLabel(rating) {
  const isEn = (document.documentElement && document.documentElement.lang === 'en') || (window.location.pathname.startsWith('/en'));
  const labels = isEn ? starLabelsEN : starLabelsID;
  return labels[rating] || `${rating}.0`;
}

function updateStarPickerDisplay(rating) {
  const btns = document.querySelectorAll('#starPicker .star-btn');
  btns.forEach(btn => {
    const val = parseInt(btn.dataset.rating, 10);
    btn.classList.toggle('active', val <= rating);
    btn.classList.remove('hovered');
  });
  const label = document.getElementById('starPickerLabel');
  if (label) label.textContent = getStarLabel(rating);
}

function previewStarPickerDisplay(rating) {
  const btns = document.querySelectorAll('#starPicker .star-btn');
  btns.forEach(btn => {
    const val = parseInt(btn.dataset.rating, 10);
    btn.classList.toggle('hovered', val <= rating);
  });
  const label = document.getElementById('starPickerLabel');
  if (label) label.textContent = getStarLabel(rating);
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
  const params = new URLSearchParams(window.location.search);
  const codeParam = params.get('code') || params.get('invoice');

  if (codeParam) {
    const inputEl = document.getElementById('claimInput');
    if (inputEl) inputEl.value = codeParam;
    doClaim(codeParam);
  }

  document.getElementById('claimForm')?.addEventListener('submit', (e) => {
    e.preventDefault();
    const q = (document.getElementById('claimInput')?.value || '').trim();
    if (q) doClaim(q);
  });

  document.getElementById('resItemsContainer')?.addEventListener('click', (e) => {
    const btn = e.target.closest('.copy-mini-btn[data-copy]');
    if (!btn) return;
    copyText(btn.getAttribute('data-copy'), btn);
  });
});
