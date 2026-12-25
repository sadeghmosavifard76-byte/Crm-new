/**
 * صفحه مستقل ثبت سفارش جدید (مرحله ۰ — سریع و کامل)
 * - طراحی موبایل‌اول با چارچوب چرم و کرم امپراطور چرم، راست‌به‌چپ فارسی
 * - محاسبه لحظه‌ای هماهنگ با سرور: نهایی = جمع (تعداد × قیمت) − تخفیف | مانده = نهایی − پرداختی
 * - پشتیبانی از رنگ، سایز، تأمین‌کننده و یادداشت هر ردیف، تخفیف مبلغی/درصدی، کنارگذاشتن بیعانه و آپلود چند رسید
 * - بارگذاری تنبل (lazy dynamic import) تا حجم بارگذاری اولیه ثابت بماند
 */

import { esc, sessionStore } from '../core/security.js';
import { faNumber, formatToman, parseAmount, toJalaliISO } from '../core/jalali.js';
import { toCanonicalPhone, buildAllCustomerProfiles } from '../core/crmEngine.js';
import { workflowApi, fileToBase64 } from '../core/orderWorkflow.js';
import { showToast, showBusy, hideBusy } from '../ui/feedback.js';
import { PAYMENT_METHODS } from '../core/store.js';
import { accRepo } from '../core/accountingEngine.js';
import { getActiveAdapter } from '../services/backendAdapter.js';

const ICON_BACK = '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><line x1="19" y1="12" x2="5" y2="12"/><polyline points="12 19 5 12 12 5"/></svg>';
const ICON_CART = '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="9" cy="21" r="1"/><circle cx="20" cy="21" r="1"/><path d="M1 1h4l2.7 13.4a2 2 0 0 0 2 1.6h9.7a2 2 0 0 0 2-1.6L23 6H6"/></svg>';
const ICON_USER = '<svg width="24" height="24" viewBox="0 0 24 24" fill="currentColor"><path d="M12 12a4.5 4.5 0 1 0 0-9 4.5 4.5 0 0 0 0 9zm0 2c-4.4 0-8 2.2-8 5v1h16v-1c0-2.8-3.6-5-8-5z"/></svg>';
const ICON_BAG = '<svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M6 2L3 6v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V6l-3-4z"/><line x1="3" y1="6" x2="21" y2="6"/><path d="M16 10a4 4 0 0 1-8 0"/></svg>';
const ICON_TRASH = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/><path d="M10 11v6"/><path d="M14 11v6"/></svg>';
const ICON_CAM = '<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z"/><circle cx="12" cy="13" r="4"/></svg>';


const svg = (d, w = 18) => `<svg width="${w}" height="${w}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
const ICON_PIN = svg('<path d="M12 21s-7-6.2-7-11a7 7 0 0 1 14 0c0 4.8-7 11-7 11z"/><circle cx="12" cy="10" r="2.5"/>');
const ICON_PHONE = svg('<path d="M22 16.9v3a2 2 0 0 1-2.2 2 19.8 19.8 0 0 1-8.6-3.1 19.5 19.5 0 0 1-6-6A19.8 19.8 0 0 1 2.1 4.2 2 2 0 0 1 4.1 2h3a2 2 0 0 1 2 1.7c.1 1 .4 1.9.7 2.8a2 2 0 0 1-.5 2.1L8.1 9.9a16 16 0 0 0 6 6l1.3-1.3a2 2 0 0 1 2.1-.4c.9.3 1.8.6 2.8.7a2 2 0 0 1 1.7 2z"/>');
const ICON_MAIL = svg('<rect x="3" y="5" width="18" height="14" rx="2"/><polyline points="3 7 12 13 21 7"/>');
const ICON_PLUS = svg('<line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/>', 16);
const ICON_PEN = svg('<path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z"/>', 16);
const ICON_WALLET = svg('<path d="M3 7a2 2 0 0 1 2-2h13v4"/><path d="M3 7v11a2 2 0 0 0 2 2h15V9H5a2 2 0 0 1-2-2z"/><circle cx="16.5" cy="14.5" r="1"/>');
const ICON_TAG = svg('<path d="M20.6 13.4 13.4 20.6a2 2 0 0 1-2.8 0L3 13V3h10l7.6 7.6a2 2 0 0 1 0 2.8z"/><circle cx="7.5" cy="7.5" r="1"/>');
const ICON_IMG = svg('<rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="8.5" cy="8.5" r="1.5"/><polyline points="21 15 16 10 5 21"/>');
const ICON_CHEV = svg('<polyline points="6 9 12 15 18 9"/>', 16);
const ICON_CHECK = svg('<polyline points="20 6 9 17 4 12"/>', 20);
const ICON_CALC = svg('<rect x="4" y="2" width="16" height="20" rx="2"/><line x1="8" y1="6" x2="16" y2="6"/><line x1="8" y1="11" x2="8.01" y2="11"/><line x1="12" y1="11" x2="12.01" y2="11"/><line x1="16" y1="11" x2="16.01" y2="11"/><line x1="8" y1="16" x2="8.01" y2="16"/><line x1="12" y1="16" x2="12.01" y2="16"/><line x1="16" y1="16" x2="16.01" y2="16"/>', 22);
const ICON_LOCK = svg('<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/>', 14);

function calcTotals(lines, discountInput, discountType, paidVal) {
  let subtotal = 0;
  for (const ln of lines) {
    const qty = Math.max(0, Number(ln.qty) || 0);
    const unit = Math.max(0, Number(ln.unitPrice) || 0);
    subtotal += Math.round(qty * unit);
  }
  const rawDisc = Math.max(0, Number(discountInput) || 0);
  const discount = discountType === 'percent'
    ? Math.min(subtotal, Math.round(subtotal * (Math.min(100, rawDisc) / 100)))
    : Math.min(subtotal, Math.round(rawDisc));
  const finalAmount = Math.max(0, subtotal - discount);
  const paid = Math.max(0, Math.round(Number(paidVal) || 0));
  const remaining = Math.max(0, finalAmount - paid);
  return { subtotal, discount, finalAmount, paid, remaining };
}

function cleanLine(ln, idx, newId) {
  return {
    lineId: `${newId}_ln_${idx + 1}`,
    name: String(ln.name || '').trim(),
    color: String(ln.color || '').trim(),
    size: String(ln.size || '').trim(),
    qty: Math.max(1, Number(ln.qty) || 1),
    unitPrice: Math.max(0, Number(ln.unitPrice) || 0),
    supplier: String(ln.supplier || '').trim(),
    note: String(ln.note || '').trim(),
  };
}

export function openOrderRegisterPage(ctx, { linkOrder = null, prefill = null, onSaved = null } = {}) {
  const existingOverlay = document.getElementById('wf-v2-register-page');
  if (existingOverlay) existingOverlay.remove();

  const state = ctx.store.getState();
  const colors = Array.isArray(state.lists?.colors) && state.lists.colors.length ? state.lists.colors : ['مشکی', 'قهوه‌ای', 'عسلی'];
  const sizes = Array.isArray(state.lists?.sizes) && state.lists.sizes.length ? state.lists.sizes : ['تک‌سایز', '38', '39', '40', '41', '42', '43', '44'];
  const sellers = Array.isArray(state.lists?.sellers) && state.lists.sellers.length ? state.lists.sellers : [''];
  const suppliers = Array.isArray(state.lists?.suppliers) ? state.lists.suppliers : [];
  const allProfiles = buildAllCustomerProfiles(state);
  const user = sessionStore.getUser?.() || null;
  const isAdmin = String(user?.role || '').toLowerCase() === 'admin';
  let discountPlans = [];
  try { discountPlans = accRepo.listSharedDiscountPlans?.() || []; } catch { discountPlans = []; }

  const newLine = (seed = {}) => ({
    lineId: `ln_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    name: seed.name || '',
    color: seed.color || '',
    size: seed.size || '',
    qty: 1,
    unitPrice: Number(seed.unitPrice || 0) || 0,
    supplier: seed.supplier || '',
    note: '',
    showNote: false,
  });
  const lines = [newLine({
    name: linkOrder?.product || prefill?.product || '',
    color: prefill?.color || '',
    size: prefill?.size || '',
    unitPrice: Number(linkOrder?.amount || prefill?.amount || 0) || 0,
  })];
  const receiptFiles = [];
  const previewUrls = [];

  const overlay = document.createElement('div');
  overlay.id = 'wf-v2-register-page';
  overlay.className = 'wf-v2-overlay rg-page';
  overlay.setAttribute('role', 'dialog');
  overlay.setAttribute('aria-modal', 'true');
  overlay.setAttribute('aria-label', 'ثبت سفارش جدید');

  const optionList = (list, current, emptyLabel) => {
    const arr = Array.from(new Set([...(list || []), ...(current ? [current] : [])]));
    return `<option value="">${esc(emptyLabel)}</option>${arr.map((x) => `<option value="${esc(x)}" ${x === current ? 'selected' : ''}>${esc(x)}</option>`).join('')}`;
  };

  const renderLinesHtml = () => lines.map((ln, idx) => `
    <div class="rg-prod" data-reg-line="${idx}">
      <div class="rg-prod-thumb" aria-hidden="true">${ICON_BAG}</div>
      <div class="rg-prod-main">
        <input class="input rg-in" data-ln-f="name" data-idx="${idx}" value="${esc(ln.name)}" placeholder="نام محصول *" aria-label="نام محصول" />
        <input class="input rg-in rg-in-sm" list="reg-sups-list" data-ln-f="supplier" data-idx="${idx}" value="${esc(ln.supplier)}" placeholder="تأمین‌کننده / انبار خودمان" aria-label="تأمین‌کننده" />
        <div class="rg-prod-opts">
          <select class="select rg-sel" data-ln-f="color" data-idx="${idx}" aria-label="رنگ">${optionList(colors, ln.color, 'رنگ')}</select>
          <select class="select rg-sel" data-ln-f="size" data-idx="${idx}" aria-label="سایز">${optionList(sizes, ln.size, 'سایز')}</select>
          <button type="button" class="rg-chip" data-ln-note-toggle="${idx}" title="افزودن یادداشت برای این کالا" aria-label="افزودن یادداشت برای این کالا">${ICON_PEN}</button>
        </div>
        <input class="input rg-in rg-in-sm" data-ln-f="note" data-idx="${idx}" value="${esc(ln.note)}" placeholder="یادداشت کالا" ${ln.showNote || ln.note ? '' : 'hidden'} />
      </div>
      <div class="rg-prod-side">
        <button type="button" class="wf-l-trash-btn" data-reg-rm="${idx}" aria-label="حذف محصول" ${lines.length > 1 ? '' : 'disabled'}>${ICON_TRASH}</button>
        <input class="input rg-in rg-price ltr" type="text" inputmode="numeric" data-toman-input data-ln-f="unitPrice" data-idx="${idx}" value="${ln.unitPrice ? esc(ln.unitPrice) : ''}" placeholder="قیمت (تومان)" aria-label="قیمت فروش واحد" />
        <div class="wf-l-qty-step" aria-label="تعداد">
          <button type="button" class="wf-l-qty-btn" data-qty-dec="${idx}" aria-label="کاهش تعداد">−</button>
          <input class="wf-l-qty-val ltr" type="text" inputmode="numeric" data-numeric="int" data-min="1" data-max="999" data-ln-f="qty" data-idx="${idx}" value="${esc(ln.qty)}" aria-label="تعداد" />
          <button type="button" class="wf-l-qty-btn" data-qty-inc="${idx}" aria-label="افزایش تعداد">+</button>
        </div>
      </div>
    </div>
  `).join('');

  const discountOptions = `
    <option value="amount">مبلغی (تومان)</option>
    <option value="percent">درصدی (٪)</option>
    ${discountPlans.map((pl) => `<option value="plan:${esc(pl.id)}" data-share-bp="${Number(pl.platformShareBp) || 0}">${esc(pl.name)} (${faNumber((Number(pl.platformShareBp) || 0) / 100)}٪)</option>`).join('')}`;

  overlay.innerHTML = `
    <datalist id="reg-sups-list">${suppliers.map((x) => `<option value="${esc(x)}"></option>`).join('')}</datalist>

    <header class="wf-l-header">
      <div class="wf-l-status-wrap">
        <span class="wf-l-cart-badge" aria-hidden="true">${ICON_CART}<span class="wf-l-cart-count" id="reg-cart-count">${faNumber(lines.length)}</span></span>
        <span class="wf-l-status-pill"><span class="wf-l-status-dot is-warn"></span>در حال ثبت</span>
      </div>
      <div class="wf-l-header-center">
        <h2 class="wf-v2-header-title">ثبت سفارش</h2>
        <div class="wf-v2-header-sub">سریع و کامل</div>
      </div>
      <button type="button" class="wf-l-back-btn" id="reg-close-btn" aria-label="بازگشت">${ICON_BACK}</button>
    </header>

    <form id="reg-order-form" class="wf-v2-body rg-body" novalidate>
      <button type="button" class="rg-cust" id="reg-cust-card" aria-haspopup="dialog">
        <span class="rg-cust-empty" id="reg-cust-empty">${ICON_USER}<strong>انتخاب یا افزودن مشتری</strong></span>
        <span class="rg-cust-grid" id="reg-cust-grid" hidden>
          <span class="rg-cust-col">
            <span class="rg-cust-row"><b id="reg-cc-name"></b></span>
            <span class="rg-cust-row ltr-text">${ICON_PHONE}<span id="reg-cc-phone"></span></span>
          </span>
          <span class="rg-cust-col">
            <span class="rg-cust-row">${ICON_PIN}<span id="reg-cc-addr"></span></span>
            <span class="rg-cust-row ltr-text">${ICON_MAIL}<span id="reg-cc-postal"></span></span>
          </span>
        </span>
      </button>
      <div class="small muted rg-match" id="reg-cust-match"></div>

      <details class="rg-sec" open>
        <summary class="rg-sec-head"><span class="rg-sec-title">${ICON_BAG.replace('width="26" height="26"', 'width="18" height="18"')} محصولات سفارش (<span id="reg-lines-count">${faNumber(lines.length)}</span>)</span><span class="rg-chev">${ICON_CHEV}</span></summary>
        <div class="rg-sec-body">
          <div id="reg-lines-wrap" class="rg-lines">${renderLinesHtml()}</div>
          <button type="button" class="wf-l-add-prod-btn" id="reg-add-line">${ICON_PLUS} افزودن محصول</button>
        </div>
      </details>

      <div class="rg-pair">
        <section class="rg-box">
          <div class="rg-box-head">${ICON_WALLET} مبلغ پرداختی</div>
          <input class="input rg-big ltr" id="reg-paid" type="text" inputmode="numeric" data-toman-input value="${esc(linkOrder?.amount || '')}" placeholder="0" aria-label="پرداخت‌شده / بیعانه (تومان)" />
          <select class="select rg-sel" id="reg-pay-method" aria-label="روش پرداخت">
            ${Object.entries(PAYMENT_METHODS).map(([k, lbl]) => `<option value="${esc(k)}">${esc(lbl)}</option>`).join('')}
          </select>
        </section>
        <section class="rg-box">
          <div class="rg-box-head">${ICON_TAG} تخفیف</div>
          <select class="select rg-sel" id="reg-discount-type" aria-label="نوع تخفیف">${discountOptions}</select>
          <input class="input rg-big ltr" id="reg-discount" type="text" inputmode="numeric" data-toman-input value="" placeholder="0" aria-label="مقدار تخفیف" />
        </section>
      </div>

      <section class="rg-box rg-wide">
        <div class="rg-box-head">${ICON_IMG} رسید و پرداخت</div>
        <div class="rg-rcpt" id="reg-receipt-row">
          <div id="reg-receipt-thumbs" class="rg-rcpt-thumbs"></div>
          <label class="wf-l-upload-tile" for="reg-receipt">
            ${ICON_CAM}
            <span>افزودن عکس</span>
            <input type="file" id="reg-receipt" accept="image/jpeg,image/png,image/webp,application/pdf" multiple />
          </label>
        </div>
        <label class="wf-l-check small">
          <input type="checkbox" id="reg-hold-deposit" />
          <span><strong>کنارگذاشته / منتظر تسویه</strong> (تا تسویه کامل به انبار نرود)</span>
        </label>
      </section>

      <section class="rg-box rg-wide">
        <div class="rg-box-head">${ICON_PEN} توضیحات سفارش</div>
        <textarea class="textarea rg-note" id="reg-note" rows="2" placeholder="توضیحات تکمیلی را اینجا بنویسید..." aria-label="توضیحات تکمیلی">${esc(linkOrder ? 'ثبت‌شده از سفارش لینکی' : '')}</textarea>
        <div class="rg-seller">
          <span class="small muted">${isAdmin ? '' : ICON_LOCK + ' '}فروشنده:</span>
          <input class="input rg-in rg-in-sm" list="reg-sellers-list" id="reg-seller" value="${esc(linkOrder?.seller || user?.name || sellers[0] || '')}" ${isAdmin ? '' : 'readonly'} aria-label="فروشنده مسئول" />
          <datalist id="reg-sellers-list">${sellers.map((x) => `<option value="${esc(x)}"></option>`).join('')}</datalist>
        </div>
      </section>

      <div class="rg-sum" id="reg-summary">
        <span>جمع: <b id="reg-sum-sub">۰</b></span>
        <span>تخفیف: <b id="reg-sum-disc">۰</b></span>
        <span class="is-remaining">مانده: <b id="reg-sum-rem">۰</b></span>
        <span class="rg-sum-hidden" hidden><b id="reg-sum-final"></b><b id="reg-sum-paid"></b></span>
      </div>
    </form>

    <div class="rg-sheet-wrap" id="reg-cust-sheet" hidden>
      <div class="rg-backdrop" data-sheet-close></div>
      <div class="rg-sheet" role="dialog" aria-modal="true" aria-label="اطلاعات مشتری">
        <div class="rg-sheet-title">اطلاعات مشتری و ارسال</div>
        <div class="small muted">با وارد کردن شماره، سوابق مشتری خودکار پر می‌شود.</div>
        <div class="rg-sheet-grid">
          <div class="field"><label for="reg-phone">شماره تماس *</label>
            <input class="input ltr" id="reg-phone" inputmode="tel" value="${esc(linkOrder?.phone || prefill?.phone || '')}" placeholder="0912..." /></div>
          <div class="field"><label for="reg-name">نام و نام خانوادگی *</label>
            <input class="input" id="reg-name" value="${esc(linkOrder?.name || prefill?.customerName || '')}" placeholder="نام مشتری" /></div>
          <div class="field"><label for="reg-city">شهر *</label>
            <input class="input" id="reg-city" value="${esc(linkOrder?.city || prefill?.city || '')}" placeholder="مثلاً تهران" /></div>
          <div class="field"><label for="reg-postal">کد پستی</label>
            <input class="input ltr" id="reg-postal" inputmode="numeric" maxlength="10" value="${esc(linkOrder?.postal_code || prefill?.postal_code || '')}" placeholder="10 رقم" /></div>
        </div>
        <div class="field"><label for="reg-address">آدرس کامل</label>
          <textarea class="textarea" id="reg-address" rows="2" placeholder="خیابان، کوچه، پلاک، واحد...">${esc(linkOrder?.address || prefill?.address || '')}</textarea></div>
        <button type="button" class="wf-v2-btn-leather rg-sheet-ok" id="reg-sheet-ok">تأیید</button>
      </div>
    </div>

    <footer class="wf-v2-footer">
      <div class="wf-v2-footer-inner">
        <button type="submit" form="reg-order-form" class="wf-v2-btn-leather" id="reg-submit-btn">${ICON_CHECK} ثبت سفارش نهایی</button>
        <div class="wf-l-footer-total">
          <span class="lbl">جمع کل</span>
          <span class="val" id="reg-foot-final">۰ تومان</span>
        </div>
      </div>
    </footer>
  `;

  document.body.appendChild(overlay);
  const wireNumeric = (root = overlay) => {
    import('../ui/numericInput.js').then((m) => m.enhanceNumericInputs(root)).catch(() => {});
    import('../ui/jalaliPicker.js').then((m) => m.attachTomanFormatter(root)).catch(() => {});
  };
  wireNumeric();

  const $ = (sel) => overlay.querySelector(sel);
  const linesWrap = $('#reg-lines-wrap');
  const discountEl = $('#reg-discount');
  const discountTypeEl = $('#reg-discount-type');
  const paidEl = $('#reg-paid');
  const payMethodEl = $('#reg-pay-method');
  const holdEl = $('#reg-hold-deposit');
  const phoneEl = $('#reg-phone');
  const nameEl = $('#reg-name');
  const cityEl = $('#reg-city');
  const postalEl = $('#reg-postal');
  const addrEl = $('#reg-address');
  const matchEl = $('#reg-cust-match');
  const rcptInput = $('#reg-receipt');
  const rcptThumbs = $('#reg-receipt-thumbs');
  const sheetEl = $('#reg-cust-sheet');

  const discountMode = () => {
    const v = String(discountTypeEl.value || 'amount');
    if (v.startsWith('plan:')) {
      const opt = discountTypeEl.selectedOptions?.[0];
      return { kind: 'amount', planId: v.slice(5), shareBp: Math.max(0, Math.min(10000, Math.trunc(Number(opt?.dataset?.shareBp) || 0))) };
    }
    return { kind: v === 'percent' ? 'percent' : 'amount', planId: '', shareBp: 0 };
  };
  const currentTotals = () => calcTotals(lines, parseAmount(discountEl.value), discountMode().kind, parseAmount(paidEl.value));

  const refreshCustCard = () => {
    const name = nameEl.value.trim();
    const phone = phoneEl.value.trim();
    const has = Boolean(name || phone);
    $('#reg-cust-empty').hidden = has;
    $('#reg-cust-grid').hidden = !has;
    $('#reg-cc-name').textContent = name || 'بدون نام';
    $('#reg-cc-phone').textContent = phone || '—';
    const addr = [cityEl.value.trim(), addrEl.value.trim()].filter(Boolean).join('، ');
    $('#reg-cc-addr').textContent = addr || 'آدرس ثبت نشده';
    $('#reg-cc-postal').textContent = postalEl.value.trim() || '—';
  };
  const openSheet = () => { sheetEl.hidden = false; setTimeout(() => (phoneEl.value ? nameEl : phoneEl).focus(), 30); };
  const closeSheet = () => { sheetEl.hidden = true; refreshCustCard(); };
  $('#reg-cust-card').addEventListener('click', openSheet);
  $('#reg-sheet-ok').addEventListener('click', closeSheet);
  sheetEl.querySelectorAll('[data-sheet-close]').forEach((el) => el.addEventListener('click', closeSheet));
  [phoneEl, nameEl, cityEl, postalEl, addrEl].forEach((el) => el.addEventListener('input', refreshCustCard));

  const updateCounters = () => {
    const cnt = faNumber(lines.length);
    const lc = $('#reg-lines-count');
    const cc = $('#reg-cart-count');
    if (lc) lc.textContent = cnt;
    if (cc) cc.textContent = cnt;
  };

  const updateSummary = () => {
    const t = currentTotals();
    $('#reg-sum-sub').textContent = formatToman(t.subtotal);
    $('#reg-sum-disc').textContent = formatToman(t.discount);
    $('#reg-sum-final').textContent = formatToman(t.finalAmount);
    $('#reg-foot-final').textContent = formatToman(t.finalAmount);
    $('#reg-sum-paid').textContent = formatToman(t.paid);
    $('#reg-sum-rem').textContent = formatToman(t.remaining);
  };

  const revokePreviews = () => {
    while (previewUrls.length) {
      try { URL.revokeObjectURL(previewUrls.pop()); } catch { /* ignore */ }
    }
  };
  const renderReceipts = () => {
    revokePreviews();
    rcptThumbs.innerHTML = receiptFiles.map((file, idx) => {
      if (file.type?.startsWith('image/')) {
        const u = URL.createObjectURL(file);
        previewUrls.push(u);
        return `<div class="wf-l-rcpt-thumb"><img src="${u}" alt="${esc(file.name)}" /><button type="button" class="wf-l-rcpt-rm" data-rcpt-rm="${idx}" aria-label="حذف عکس">×</button></div>`;
      }
      return `<div class="wf-l-rcpt-thumb"><span>${esc(file.name)}</span><button type="button" class="wf-l-rcpt-rm" data-rcpt-rm="${idx}" aria-label="حذف فایل">×</button></div>`;
    }).join('');
    rcptThumbs.querySelectorAll('[data-rcpt-rm]').forEach((btn) => {
      btn.addEventListener('click', () => {
        if (orderSaved) return;
        receiptFiles.splice(Number(btn.dataset.rcptRm), 1);
        renderReceipts();
      });
    });
  };
  rcptInput.addEventListener('change', () => {
    for (const f of Array.from(rcptInput.files || [])) {
      if (receiptFiles.length >= 6) break;
      receiptFiles.push(f);
    }
    rcptInput.value = '';
    renderReceipts();
  });

  const rerenderLines = () => {
    linesWrap.innerHTML = renderLinesHtml();
    bindLineInputs();
    wireNumeric(linesWrap);
    updateCounters();
    updateSummary();
  };
  function bindLineInputs() {
    linesWrap.querySelectorAll('[data-ln-f]').forEach((inp) => {
      const handler = () => {
        const idx = Number(inp.dataset.idx);
        const f = inp.dataset.lnF;
        if (!lines[idx]) return;
        lines[idx][f] = f === 'unitPrice' ? parseAmount(inp.value) : (f === 'qty' ? Math.max(1, parseAmount(inp.value) || 1) : inp.value);
        if (f === 'unitPrice' || f === 'qty') { zeroAck = false; updateSummary(); }
      };
      inp.addEventListener('input', handler);
      if (inp.tagName === 'SELECT') inp.addEventListener('change', handler);
    });
    const stepQty = (idx, delta) => {
      if (!lines[idx]) return;
      lines[idx].qty = Math.max(1, Math.min(999, (Number(lines[idx].qty) || 1) + delta));
      const inp = linesWrap.querySelector(`[data-ln-f="qty"][data-idx="${idx}"]`);
      if (inp) inp.value = String(lines[idx].qty);
      updateSummary();
    };
    linesWrap.querySelectorAll('[data-qty-inc]').forEach((b) => b.addEventListener('click', () => stepQty(Number(b.dataset.qtyInc), 1)));
    linesWrap.querySelectorAll('[data-qty-dec]').forEach((b) => b.addEventListener('click', () => stepQty(Number(b.dataset.qtyDec), -1)));
    linesWrap.querySelectorAll('[data-ln-note-toggle]').forEach((b) => b.addEventListener('click', () => {
      const idx = Number(b.dataset.lnNoteToggle);
      const inp = linesWrap.querySelector(`[data-ln-f="note"][data-idx="${idx}"]`);
      if (!inp || !lines[idx]) return;
      lines[idx].showNote = true;
      inp.hidden = false;
      inp.focus();
    }));
    linesWrap.querySelectorAll('[data-reg-rm]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const idx = Number(btn.dataset.regRm);
        if (lines.length > 1) { lines.splice(idx, 1); rerenderLines(); }
      });
    });
  }

  $('#reg-add-line').addEventListener('click', () => {
    lines.push(newLine());
    rerenderLines();
    const last = linesWrap.querySelector(`[data-ln-f="name"][data-idx="${lines.length - 1}"]`);
    if (last) last.focus();
  });

  phoneEl.addEventListener('input', () => {
    const canon = toCanonicalPhone(phoneEl.value);
    const prof = canon ? allProfiles.find((pf) => pf.phone === canon) : null;
    if (prof) {
      matchEl.textContent = `مشتری قبلی پیدا شد: ${prof.name || ''} (${prof.city || ''})`;
      if (!nameEl.value.trim() && prof.name) nameEl.value = prof.name;
      if (!cityEl.value.trim() && prof.city) cityEl.value = prof.city;
      if (!postalEl.value.trim() && prof.postal_code) postalEl.value = prof.postal_code;
      if (!addrEl.value.trim() && prof.address) addrEl.value = prof.address;
      refreshCustCard();
    } else {
      matchEl.textContent = '';
    }
  });

  payMethodEl.addEventListener('change', () => {
    if (payMethodEl.value === 'deposit') holdEl.checked = true;
  });
  discountEl.addEventListener('input', updateSummary);
  discountTypeEl.addEventListener('change', updateSummary);
  paidEl.addEventListener('input', updateSummary);

  let isSubmitting = false;
  let submittedDone = false;
  let orderSaved = false;
  let savedOrder = null;
  let pendingUploads = [];
  let zeroAck = false;
  let popGuard = false;
  let pushedState = false;

  const isDirty = () => {
    if (orderSaved) return true;
    if ([phoneEl, nameEl, cityEl, postalEl, addrEl].some((el) => el.value.trim())) return true;
    if (lines.some((ln) => String(ln.name || '').trim() || Number(ln.unitPrice) > 0)) return true;
    if (receiptFiles.length || parseAmount(paidEl.value) > 0 || $('#reg-note').value.trim()) return true;
    return false;
  };

  const onKeyDown = (ev) => {
    if (ev.key === 'Escape') {
      ev.preventDefault();
      if (!sheetEl.hidden) closeSheet();
      else requestClose();
    }
  };
  const onPopState = () => {
    if (!overlay.isConnected || popGuard) return;
    pushedState = false;
    if (!sheetEl.hidden) { closeSheet(); pushState(); return; }
    if (isDirty() && !submittedDone && !window.confirm('اطلاعات سفارش ذخیره نشده است. خارج می‌شوید؟')) { pushState(); return; }
    closePage(true);
  };
  function pushState() {
    try { history.pushState({ regPage: 1 }, ''); pushedState = true; } catch { pushedState = false; }
  }
  function closePage(fromPop = false) {
    document.removeEventListener('keydown', onKeyDown);
    window.removeEventListener('popstate', onPopState);
    revokePreviews();
    overlay.remove();
    if (!fromPop && pushedState) {
      popGuard = true;
      window.__regPageClosing = true;
      try { history.back(); } catch { window.__regPageClosing = false; }
      pushedState = false;
    }
  }
  function requestClose() {
    if (isDirty() && !submittedDone && !window.confirm('اطلاعات سفارش ذخیره نشده است. خارج می‌شوید؟')) return;
    closePage();
  }
  document.addEventListener('keydown', onKeyDown);
  pushState();
  window.addEventListener('popstate', onPopState);
  $('#reg-close-btn').addEventListener('click', requestClose);

  const submitBtn = $('#reg-submit-btn');
  const setSubmitLabel = (txt) => { submitBtn.innerHTML = `${ICON_CHECK} ${esc(txt)}`; };

  async function uploadPendingReceipts() {
    const failed = [];
    for (const recFile of pendingUploads) {
      let ok = false;
      for (let attempt = 0; attempt < 3 && !ok; attempt += 1) {
        try {
          const dataBase64 = await fileToBase64(recFile);
          const res = await workflowApi.uploadAttachment({
            orderId: savedOrder.id, kind: 'payment_receipt', fileName: recFile.name, dataBase64, hideFromPacker: true,
          }, ctx.store);
          ok = Boolean(res?.ok);
        } catch { ok = false; }
        if (!ok) await new Promise((r) => setTimeout(r, 900 * (attempt + 1)));
      }
      if (!ok) failed.push(recFile);
    }
    pendingUploads = failed;
    return failed.length === 0;
  }

  function finishSuccess(serverConfirmed) {
    submittedDone = true;
    const hold = Boolean(savedOrder?.holdForDeposit);
    if (serverConfirmed) {
      showToast(hold ? 'سفارش در وضعیت «منتظر تسویه» ثبت شد ✔' : 'سفارش ثبت شد و به انبار ارسال گردید ✔', 'ok');
    } else {
      showToast('سفارش فقط روی همین دستگاه ذخیره شد و هنوز به سرور/انبار نرسیده است. پس از ورود و اتصال، همگام‌سازی کنید.', 'warn');
    }
    closePage();
    onSaved?.(savedOrder);
  }

  async function confirmOnServer() {
    if (ctx.store.getState().settings.backendMode !== 'rest' || !sessionStore.isAuthenticated()) return false;
    const adapter = getActiveAdapter();
    await adapter.push();
    const r = await workflowApi.getOrder(savedOrder.id, ctx.store);
    if (!r?.ok || !r?.data?.order) throw new Error('تأیید سرور دریافت نشد.');
    const srvOc = Number(r.data.order.oc || r.data.order.code || 0);
    if (srvOc && srvOc !== Number(savedOrder.oc)) {
      ctx.store.update((s) => {
        const o = (s.orders || []).find((x) => x.id === savedOrder.id);
        if (o) { o.oc = srvOc; o.code = srvOc; }
      }, 'هماهنگ‌سازی شمارهٔ سفارش با سرور');
      savedOrder = { ...savedOrder, oc: srvOc, code: srvOc };
    }
    return true;
  }

  $('#reg-order-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    if (isSubmitting || submittedDone || !overlay.isConnected) return;
    isSubmitting = true;
    submitBtn.disabled = true;
    try {
      if (!orderSaved) {
        const customerName = nameEl.value.trim();
        const phone = phoneEl.value.trim();
        const city = cityEl.value.trim();
        if (!customerName || !phone || !city) {
          showToast('نام، شماره تماس و شهر مشتری الزامی است.', 'warn');
          openSheet();
          return;
        }
        const canonPhone = toCanonicalPhone(phone);
        if (!canonPhone || canonPhone.length < 10) {
          showToast('شماره موبایل / تلفن مشتری معتبر نیست.', 'warn');
          openSheet();
          phoneEl.focus();
          return;
        }
        const isNeg = (raw) => /^-/.test(String(raw || '').trim());
        if (isNeg(discountEl.value) || isNeg(paidEl.value)) {
          showToast('مبلغ پرداختی یا تخفیف نمی‌تواند منفی باشد.', 'warn');
          return;
        }
        if (Array.from(linesWrap.querySelectorAll('[data-ln-f="unitPrice"]')).some((el) => isNeg(el.value))) {
          showToast('قیمت کالا نمی‌تواند منفی باشد.', 'warn');
          return;
        }
        const unnamedPriced = lines.findIndex((ln) => !String(ln.name || '').trim() && Number(ln.unitPrice) > 0);
        if (unnamedPriced >= 0) {
          showToast(`برای کالای ${faNumber(unnamedPriced + 1)} قیمت وارد شده ولی نام ندارد.`, 'warn');
          linesWrap.querySelector(`[data-ln-f="name"][data-idx="${unnamedPriced}"]`)?.focus();
          return;
        }
        const validLines = lines.filter((ln) => String(ln.name || '').trim());
        if (!validLines.length) {
          showToast('حداقل یک کالا وارد کنید.', 'warn');
          return;
        }
        if (validLines.some((ln) => !(Number(ln.unitPrice) > 0)) && !zeroAck) {
          zeroAck = true;
          showToast('قیمت یکی از کالاها صفر است. اگر درست است دوباره «ثبت سفارش نهایی» را بزنید.', 'warn');
          return;
        }
        const dm = discountMode();
        const totals = calcTotals(validLines, parseAmount(discountEl.value), dm.kind, parseAmount(paidEl.value));
        const holdForDeposit = Boolean(holdEl.checked);
        const nowTs = Date.now();
        const newId = `ord_${nowTs}_${Math.random().toString(36).slice(2, 7)}`;
        const firstLn = validLines[0];
        const orderCode = ctx.store.nextOrderCode ? ctx.store.nextOrderCode() : 0;
        const planOk = dm.planId && totals.discount > 0;
        savedOrder = {
          id: newId,
          oc: orderCode,
          code: orderCode,
          date: toJalaliISO(),
          customerName,
          phone,
          displayPhone: phone,
          city,
          postal_code: postalEl.value.trim(),
          postalCode: postalEl.value.trim(),
          address: addrEl.value.trim(),
          product: validLines.length === 1 ? firstLn.name.trim() : `${firstLn.name.trim()} و ${faNumber(validLines.length - 1)} قلم دیگر`,
          color: firstLn.color || '',
          size: firstLn.size || '',
          qty: validLines.reduce((sum, l) => sum + Math.max(1, Number(l.qty) || 1), 0),
          // قرارداد حسابداری: amount = مبلغ قبل از تخفیف (ناخالص)، تخفیف جدا ثبت می‌شود
          grossPrice: totals.subtotal,
          amount: totals.subtotal,
          amountToman: totals.subtotal,
          discountAmount: totals.discount,
          discountMode: planOk ? 'plan' : 'cash',
          discountPlanId: planOk ? dm.planId : '',
          platformDiscountShareBp: planOk ? dm.shareBp : 0,
          paidAmount: totals.paid,
          deposit: totals.paid,
          remaining: totals.remaining,
          paymentMethod: payMethodEl.value,
          seller: ($('#reg-seller').value.trim() || user?.name || ''),
          sellerUserId: String(user?.uid || user?.id || ''),
          status: 'pending',
          packed: false,
          shipStatus: 'unshipped',
          holdForDeposit,
          notes: $('#reg-note').value.trim(),
          lines: validLines.map((ln, idx) => cleanLine(ln, idx, newId)),
          workflow: {
            stage: holdForDeposit ? 'on_hold_deposit' : 'awaiting_warehouse',
            wfVersion: 1,
            stageEnteredAt: nowTs,
            events: [{
              id: `wfe_${nowTs}`,
              at: nowTs,
              actor: String(user?.name || user?.email || 'فروشنده'),
              actorRole: 'seller',
              action: 'order_created',
              fromStage: '',
              toStage: holdForDeposit ? 'on_hold_deposit' : 'awaiting_warehouse',
              reason: holdForDeposit ? 'ثبت با بیعانه / منتظر تسویه' : 'ثبت سفارش جدید',
              note: '',
              attachments: [],
            }],
          },
          createdAt: nowTs,
          updatedAt: nowTs,
        };
        showBusy('در حال ثبت سفارش...');
        try {
          ctx.store.update((s) => {
            if (!Array.isArray(s.orders)) s.orders = [];
            s.orders.unshift(savedOrder);
          }, `ثبت سفارش جدید برای ${customerName}`);
          orderSaved = true;
          pendingUploads = [...receiptFiles];
          let serverOk = false;
          try {
            serverOk = await confirmOnServer();
          } catch (err) {
            hideBusy();
            setSubmitLabel('تلاش دوباره برای ارسال به سرور');
            showToast(`ارتباط با سرور برقرار نشد: ${err?.message || 'خطا'}. سفارش روی این دستگاه ذخیره است؛ دوباره تلاش کنید.`, 'bad');
            return;
          }
          if (!serverOk) { finishSuccess(false); return; }
        } finally {
          hideBusy();
        }
      } else {
        showBusy('در حال تلاش دوباره...');
        try {
          const ok = await confirmOnServer().catch(() => false);
          if (!ok) {
            setSubmitLabel('تلاش دوباره برای ارسال به سرور');
            showToast('هنوز به سرور وصل نشد. اینترنت را بررسی و دوباره تلاش کنید.', 'bad');
            return;
          }
        } finally {
          hideBusy();
        }
      }

      if (pendingUploads.length) {
        showBusy('در حال آپلود رسیدها...');
        let allOk = false;
        try { allOk = await uploadPendingReceipts(); } finally { hideBusy(); }
        if (!allOk) {
          setSubmitLabel(`تلاش دوباره برای آپلود رسید (${faNumber(pendingUploads.length)})`);
          showToast('سفارش ثبت شد ولی آپلود رسید کامل نشد. دوباره تلاش کنید؛ صفحه بسته نمی‌شود.', 'warn');
          return;
        }
      }
      finishSuccess(true);
    } finally {
      isSubmitting = false;
      if (overlay.isConnected) submitBtn.disabled = false;
    }
  });

  bindLineInputs();
  refreshCustCard();
  updateCounters();
  updateSummary();
}
