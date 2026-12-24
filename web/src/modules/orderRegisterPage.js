/**
 * صفحه مستقل ثبت سفارش جدید (مرحله ۰ — سریع و کامل)
 * - طراحی موبایل‌اول با تم چرم گرم و کرم، راست‌به‌چپ فارسی
 * - محاسبه لحظه‌ای هماهنگ با سرور: نهایی = جمع (تعداد × قیمت) − تخفیف | مانده = نهایی − پرداختی
 * - پشتیبانی از رنگ، سایز و یادداشت هر ردیف کالا، کنارگذاشتن برای بیعانه و آپلود رسید پرداخت
 * - بارگذاری تنبل (lazy dynamic import) تا حجم بارگذاری اولیه ثابت بماند
 */

import { esc, sessionStore } from '../core/security.js';
import { faNumber, formatToman, parseAmount, toJalaliISO } from '../core/jalali.js';
import { toCanonicalPhone, buildAllCustomerProfiles } from '../core/crmEngine.js';
import { workflowApi, fileToBase64 } from '../core/orderWorkflow.js';
import { showToast, showBusy, hideBusy } from '../ui/feedback.js';

function calcTotals(lines, discountVal, paidVal) {
  let subtotal = 0;
  for (const ln of lines) {
    const qty = Math.max(0, Number(ln.qty) || 0);
    const unit = Math.max(0, Number(ln.unitPrice) || 0);
    subtotal += Math.round(qty * unit);
  }
  const discount = Math.max(0, Math.round(Number(discountVal) || 0));
  const finalAmount = Math.max(0, subtotal - discount);
  const paid = Math.max(0, Math.round(Number(paidVal) || 0));
  const remaining = Math.max(0, finalAmount - paid);
  return { subtotal, discount, finalAmount, paid, remaining };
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

  const lines = [
    {
      lineId: `ln_${Date.now()}_0`,
      name: linkOrder?.product || prefill?.product || '',
      color: prefill?.color || colors[0] || '',
      size: prefill?.size || sizes[0] || '',
      qty: 1,
      unitPrice: Number(linkOrder?.amount || prefill?.amount || 0) || 0,
      supplier: suppliers[0] || '',
      note: '',
    },
  ];

  const overlay = document.createElement('div');
  overlay.id = 'wf-v2-register-page';
  overlay.className = 'wf-v2-overlay';
  overlay.setAttribute('role', 'dialog');
  overlay.setAttribute('aria-modal', 'true');
  overlay.setAttribute('aria-label', 'ثبت سفارش جدید');

  const onKeyDown = (ev) => {
    if (ev.key === 'Escape') {
      ev.preventDefault();
      closePage();
    }
  };
  const closePage = () => {
    document.removeEventListener('keydown', onKeyDown);
    overlay.remove();
  };
  document.addEventListener('keydown', onKeyDown);

  const renderLinesHtml = () => lines.map((ln, idx) => `
    <div class="wf-v2-line-row" data-reg-line="${idx}">
      <div class="toolbar justify-between">
        <strong class="small">کالای ${faNumber(idx + 1)}</strong>
        ${lines.length > 1 ? `<button type="button" class="btn btn-sm btn-danger" data-reg-rm="${idx}">حذف</button>` : ''}
      </div>
      <div class="wf-v2-grid-3">
        <div class="field">
          <label>نام کالا *</label>
          <input class="input" data-ln-f="name" data-idx="${idx}" value="${esc(ln.name)}" placeholder="مثلاً کفش کلاسیک چرم" required />
        </div>
        <div class="field">
          <label>رنگ</label>
          <input class="input" list="reg-colors-list" data-ln-f="color" data-idx="${idx}" value="${esc(ln.color)}" placeholder="مثلاً مشکی" />
        </div>
        <div class="field">
          <label>سایز</label>
          <input class="input" list="reg-sizes-list" data-ln-f="size" data-idx="${idx}" value="${esc(ln.size)}" placeholder="مثلاً 42" />
        </div>
      </div>
      <div class="wf-v2-grid-3">
        <div class="field">
          <label>تعداد</label>
          <input class="input ltr" type="text" inputmode="numeric" data-numeric="int" data-min="1" data-max="999" data-ln-f="qty" data-idx="${idx}" value="${esc(ln.qty)}" />
        </div>
        <div class="field">
          <label>قیمت واحد (تومان)</label>
          <input class="input ltr" type="text" inputmode="numeric" data-numeric="int" data-ln-f="unitPrice" data-idx="${idx}" value="${ln.unitPrice ? esc(ln.unitPrice) : ''}" placeholder="0" />
        </div>
        <div class="field">
          <label>تأمین‌کننده (برای انبار)</label>
          <input class="input" list="reg-sups-list" data-ln-f="supplier" data-idx="${idx}" value="${esc(ln.supplier)}" placeholder="انبار خودمان یا نام کارگاه" />
        </div>
      </div>
      <div class="field">
        <label>یادداشت این کالا (اختیاری)</label>
        <input class="input" data-ln-f="note" data-idx="${idx}" value="${esc(ln.note)}" placeholder="مثلاً بند اضافه یا بسته‌بندی کادویی" />
      </div>
    </div>
  `).join('');

  overlay.innerHTML = `
    <datalist id="reg-colors-list">${colors.map((c) => `<option value="${esc(c)}"></option>`).join('')}</datalist>
    <datalist id="reg-sizes-list">${sizes.map((s) => `<option value="${esc(s)}"></option>`).join('')}</datalist>
    <datalist id="reg-sups-list">${suppliers.map((s) => `<option value="${esc(s)}"></option>`).join('')}</datalist>

    <header class="wf-v2-header">
      <div>
        <h2 class="wf-v2-header-title">ثبت سفارش — سریع و کامل</h2>
        <div class="wf-v2-header-sub">مرحله ۰ · محاسبه نهایی و مانده با سرور هماهنگ است</div>
      </div>
      <button type="button" class="btn btn-sm" id="reg-close-btn">✕ بستن</button>
    </header>

    <form id="reg-order-form" class="wf-v2-body">
      <section class="wf-v2-card">
        <h3 class="wf-v2-card-title">۱) اطلاعات مشتری</h3>
        <div class="wf-v2-grid-2">
          <div class="field">
            <label for="reg-phone">شماره تماس مشتری *</label>
            <input class="input ltr" id="reg-phone" inputmode="tel" value="${esc(linkOrder?.phone || prefill?.phone || '')}" placeholder="0912..." required />
            <div class="small muted" id="reg-cust-match"></div>
          </div>
          <div class="field">
            <label for="reg-name">نام و نام خانوادگی *</label>
            <input class="input" id="reg-name" value="${esc(linkOrder?.name || prefill?.customerName || '')}" placeholder="نام مشتری" required />
          </div>
          <div class="field">
            <label for="reg-city">شهر *</label>
            <input class="input" id="reg-city" value="${esc(linkOrder?.city || prefill?.city || '')}" placeholder="مثلاً تهران" required />
          </div>
          <div class="field">
            <label for="reg-postal">کد پستی</label>
            <input class="input ltr" id="reg-postal" inputmode="numeric" value="${esc(linkOrder?.postal_code || prefill?.postal_code || '')}" placeholder="10 رقم" />
          </div>
        </div>
        <div class="field mt-1">
          <label for="reg-address">آدرس کامل</label>
          <textarea class="textarea" id="reg-address" rows="2" placeholder="خیابان، کوچه، پلاک، واحد...">${esc(linkOrder?.address || prefill?.address || '')}</textarea>
        </div>
      </section>

      <section class="wf-v2-card">
        <div class="wf-v2-card-title">
          <span>۲) اقلام سفارش</span>
          <button type="button" class="btn btn-sm btn-primary" id="reg-add-line">＋ افزودن کالا</button>
        </div>
        <div id="reg-lines-wrap" class="stack gap-sm">${renderLinesHtml()}</div>
      </section>

      <section class="wf-v2-card">
        <h3 class="wf-v2-card-title">۳) پرداخت، رسید و خلاصه مالی</h3>
        <div class="wf-v2-grid-3">
          <div class="field">
            <label for="reg-discount">تخفیف (تومان)</label>
            <input class="input ltr" id="reg-discount" type="text" inputmode="numeric" data-numeric="int" value="0" />
          </div>
          <div class="field">
            <label for="reg-paid">مبلغ پرداخت‌شده / بیعانه (تومان)</label>
            <input class="input ltr" id="reg-paid" type="text" inputmode="numeric" data-numeric="int" value="${esc(linkOrder?.amount || '')}" placeholder="0" />
          </div>
          <div class="field">
            <label for="reg-pay-method">روش پرداخت</label>
            <select class="select" id="reg-pay-method">
              <option value="card">کارت‌به‌کارت / واریز</option>
              <option value="gateway">درگاه پرداخت</option>
              <option value="snapppay">اقساطی پلتفرم (اسنپ‌پی/تارا/...)</option>
              <option value="deposit">بیعانه / قسط غیرازپلتفرم</option>
              <option value="cod">پرداخت در محل</option>
            </select>
          </div>
        </div>
        <div class="wf-v2-grid-2 mt-1">
          <div class="field">
            <label for="reg-seller">فروشنده مسئول</label>
            <input class="input" list="reg-sellers-list" id="reg-seller" value="${esc(linkOrder?.seller || user?.name || sellers[0] || '')}" />
            <datalist id="reg-sellers-list">${sellers.map((s) => `<option value="${esc(s)}"></option>`).join('')}</datalist>
          </div>
          <div class="field">
            <label for="reg-receipt">تصویر رسید پرداخت (مخفی از بسته‌بند)</label>
            <input class="input" type="file" id="reg-receipt" accept="image/jpeg,image/png,image/webp,application/pdf" />
          </div>
        </div>
        <label class="toolbar gap-xs mt-1 small">
          <input type="checkbox" id="reg-hold-deposit" />
          <span><strong>کنارگذاشته / منتظر تسویه</strong> (تا تکمیل تسویه به صف فوری انبار نرود)</span>
        </label>
        <div class="field mt-1">
          <label for="reg-note">یادداشت کلی سفارش</label>
          <textarea class="textarea" id="reg-note" rows="2" placeholder="توضیحات ارسال یا هماهنگی مشتری...">${esc(linkOrder ? 'ثبت‌شده از سفارش لینکی' : '')}</textarea>
        </div>

        <div class="wf-v2-summary-grid mt-2" id="reg-summary">
          <div class="wf-v2-summary-item"><span class="lbl">جمع اقلام</span><span class="val" id="reg-sum-sub">۰ تومان</span></div>
          <div class="wf-v2-summary-item"><span class="lbl">تخفیف</span><span class="val" id="reg-sum-disc">۰ تومان</span></div>
          <div class="wf-v2-summary-item"><span class="lbl">مبلغ نهایی</span><span class="val" id="reg-sum-final">۰ تومان</span></div>
          <div class="wf-v2-summary-item"><span class="lbl">پرداخت‌شده</span><span class="val" id="reg-sum-paid">۰ تومان</span></div>
          <div class="wf-v2-summary-item is-remaining"><span class="lbl">مانده قابل پرداخت</span><span class="val" id="reg-sum-rem">۰ تومان</span></div>
        </div>
      </section>
    </form>

    <footer class="wf-v2-footer">
      <button type="button" class="btn" id="reg-cancel-btn">انصراف</button>
      <button type="submit" form="reg-order-form" class="wf-v2-btn-leather" id="reg-submit-btn">✓ ثبت سفارش و ارسال به گردش‌کار</button>
    </footer>
  `;

  document.body.appendChild(overlay);
  const wireNumeric = () => {
    import('../ui/numericInput.js').then((m) => m.enhanceNumericInputs(overlay)).catch(() => {});
  };
  wireNumeric();

  const linesWrap = overlay.querySelector('#reg-lines-wrap');
  const discountEl = overlay.querySelector('#reg-discount');
  const paidEl = overlay.querySelector('#reg-paid');
  const payMethodEl = overlay.querySelector('#reg-pay-method');
  const holdEl = overlay.querySelector('#reg-hold-deposit');
  const phoneEl = overlay.querySelector('#reg-phone');
  const nameEl = overlay.querySelector('#reg-name');
  const cityEl = overlay.querySelector('#reg-city');
  const postalEl = overlay.querySelector('#reg-postal');
  const addrEl = overlay.querySelector('#reg-address');
  const matchEl = overlay.querySelector('#reg-cust-match');

  const updateSummary = () => {
    const t = calcTotals(lines, parseAmount(discountEl.value), parseAmount(paidEl.value));
    overlay.querySelector('#reg-sum-sub').textContent = formatToman(t.subtotal);
    overlay.querySelector('#reg-sum-disc').textContent = formatToman(t.discount);
    overlay.querySelector('#reg-sum-final').textContent = formatToman(t.finalAmount);
    overlay.querySelector('#reg-sum-paid').textContent = formatToman(t.paid);
    overlay.querySelector('#reg-sum-rem').textContent = formatToman(t.remaining);
  };

  const bindLineInputs = () => {
    linesWrap.querySelectorAll('[data-ln-f]').forEach((inp) => {
      inp.addEventListener('input', () => {
        const idx = Number(inp.dataset.idx);
        const f = inp.dataset.lnF;
        if (!lines[idx]) return;
        lines[idx][f] = f === 'unitPrice' ? parseAmount(inp.value) : (f === 'qty' ? Math.max(1, parseAmount(inp.value) || 1) : inp.value);
        if (f === 'unitPrice' || f === 'qty') updateSummary();
      });
    });
    linesWrap.querySelectorAll('[data-reg-rm]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const idx = Number(btn.dataset.regRm);
        if (lines.length > 1) {
          lines.splice(idx, 1);
          linesWrap.innerHTML = renderLinesHtml();
          bindLineInputs();
          wireNumeric();
          updateSummary();
        }
      });
    });
  };

  overlay.querySelector('#reg-add-line').addEventListener('click', () => {
    lines.push({
      lineId: `ln_${Date.now()}_${lines.length}`,
      name: '',
      color: colors[0] || '',
      size: sizes[0] || '',
      qty: 1,
      unitPrice: 0,
      supplier: suppliers[0] || '',
      note: '',
    });
    linesWrap.innerHTML = renderLinesHtml();
    bindLineInputs();
    wireNumeric();
    updateSummary();
  });

  phoneEl.addEventListener('input', () => {
    const canon = toCanonicalPhone(phoneEl.value);
    const prof = canon ? allProfiles.find((p) => p.phone === canon) : null;
    if (prof) {
      matchEl.textContent = `مشتری قبلی پیدا شد: ${prof.name || ''} (${prof.city || ''})`;
      if (!nameEl.value.trim() && prof.name) nameEl.value = prof.name;
      if (!cityEl.value.trim() && prof.city) cityEl.value = prof.city;
      if (!postalEl.value.trim() && prof.postal_code) postalEl.value = prof.postal_code;
      if (!addrEl.value.trim() && prof.address) addrEl.value = prof.address;
    } else {
      matchEl.textContent = '';
    }
  });

  payMethodEl.addEventListener('change', () => {
    if (payMethodEl.value === 'deposit') holdEl.checked = true;
  });

  discountEl.addEventListener('input', updateSummary);
  paidEl.addEventListener('input', updateSummary);
  overlay.querySelector('#reg-close-btn').addEventListener('click', closePage);
  overlay.querySelector('#reg-cancel-btn').addEventListener('click', closePage);

  let isSubmitting = false;
  let submittedDone = false;
  overlay.querySelector('#reg-order-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    if (isSubmitting || submittedDone || !overlay.isConnected) return;
    const customerName = nameEl.value.trim();
    const phone = phoneEl.value.trim();
    const city = cityEl.value.trim();
    const validLines = lines.filter((ln) => String(ln.name || '').trim());
    if (!customerName || !phone || !city) {
      showToast('نام، شماره تماس و شهر مشتری الزامی است.', 'warn');
      return;
    }
    const canonPhone = toCanonicalPhone(phone);
    if (!canonPhone || canonPhone.length < 10) {
      showToast('شماره موبایل / تلفن مشتری معتبر نیست.', 'warn');
      phoneEl.focus();
      return;
    }
    if (!validLines.length) {
      showToast('حداقل یک کالا وارد کنید.', 'warn');
      return;
    }
    const isNeg = (raw) => /^-/.test(String(raw || '').trim());
    if (isNeg(discountEl.value) || isNeg(paidEl.value)) {
      showToast('مبلغ پرداختی یا تخفیف نمی‌تواند منفی باشد.', 'warn');
      return;
    }
    const hasNegLine = Array.from(linesWrap.querySelectorAll('[data-ln-f="unitPrice"]')).some((el) => isNeg(el.value));
    if (hasNegLine) {
      showToast('قیمت کالا نمی‌تواند منفی باشد.', 'warn');
      return;
    }
    isSubmitting = true;
    const totals = calcTotals(validLines, parseAmount(discountEl.value), parseAmount(paidEl.value));
    const holdForDeposit = Boolean(holdEl.checked);
    const nowTs = Date.now();
    const newId = `ord_${nowTs}_${Math.random().toString(36).slice(2, 7)}`;
    const firstLn = validLines[0];
    const orderCode = ctx.store.nextOrderCode ? ctx.store.nextOrderCode() : 0;
    const orderObj = {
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
      qty: validLines.reduce((s, l) => s + Math.max(1, Number(l.qty) || 1), 0),
      amount: totals.finalAmount,
      amountToman: totals.finalAmount,
      discountAmount: totals.discount,
      paidAmount: totals.paid,
      deposit: totals.paid,
      remaining: totals.remaining,
      paymentMethod: payMethodEl.value,
      seller: overlay.querySelector('#reg-seller').value.trim() || user?.name || '',
      sellerUserId: String(user?.uid || user?.id || ''),
      status: 'pending',
      packed: false,
      shipStatus: 'unshipped',
      holdForDeposit,
      notes: overlay.querySelector('#reg-note').value.trim(),
      lines: validLines.map((ln, idx) => ({
        lineId: `${newId}_ln_${idx + 1}`,
        name: ln.name.trim(),
        color: String(ln.color || '').trim(),
        size: String(ln.size || '').trim(),
        qty: Math.max(1, Number(ln.qty) || 1),
        unitPrice: Math.max(0, Number(ln.unitPrice) || 0),
        supplier: String(ln.supplier || '').trim(),
        note: String(ln.note || '').trim(),
      })),
      workflow: {
        stage: holdForDeposit ? 'on_hold_deposit' : 'awaiting_warehouse',
        wfVersion: 1,
        stageEnteredAt: nowTs,
        events: [
          {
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
          },
        ],
      },
      createdAt: nowTs,
      updatedAt: nowTs,
    };

    const submitBtn = overlay.querySelector('#reg-submit-btn');
    submitBtn.disabled = true;
    showBusy('در حال ثبت سفارش...');
    try {
      ctx.store.update((s) => {
        if (!Array.isArray(s.orders)) s.orders = [];
        s.orders.unshift(orderObj);
      }, `ثبت سفارش جدید برای ${customerName}`);

      // آپلود رسید پرداخت روی سرور (کاملاً مخفی از بسته‌بند)
      const recInput = overlay.querySelector('#reg-receipt');
      const recFile = recInput?.files?.[0];
      if (recFile && sessionStore.isAuthenticated()) {
        try {
          const dataBase64 = await fileToBase64(recFile);
          const payload = {
            orderId: newId,
            kind: 'payment_receipt',
            fileName: recFile.name,
            dataBase64,
            hideFromPacker: true,
          };
          const upRes = await workflowApi.uploadAttachment(payload, ctx.store);
          if (!upRes?.ok && upRes?.status === 404) {
            await new Promise((r) => setTimeout(r, 1200));
            const retryRes = await workflowApi.uploadAttachment(payload, ctx.store);
            if (!retryRes?.ok) {
              showToast('سفارش ثبت شد؛ آپلود رسید انجام نشد و می‌توانید از پرونده سفارش دوباره آپلود کنید.', 'warn');
            }
          } else if (!upRes?.ok) {
            showToast('سفارش ثبت شد؛ آپلود رسید انجام نشد و می‌توانید از پرونده سفارش دوباره آپلود کنید.', 'warn');
          }
        } catch {
          showToast('سفارش ثبت شد؛ آپلود رسید انجام نشد و می‌توانید از پرونده سفارش دوباره آپلود کنید.', 'warn');
        }
      }

      submittedDone = true;
      showToast(holdForDeposit ? 'سفارش در وضعیت «منتظر تسویه» ثبت شد ✔' : 'سفارش ثبت شد و به انبار ارسال گردید ✔', 'ok');
      closePage();
      onSaved?.(orderObj);
    } finally {
      hideBusy();
      isSubmitting = false;
      submitBtn.disabled = false;
    }
  });

  bindLineInputs();
  updateSummary();
}
