/**
 * مودال پرونده مشترک گردش‌کار سفارش + مودال تنظیمات زمان مجاز (SLA)
 * -----------------------------------------------------------------
 * - بارگذاری تنبل (dynamic import) تا حجم شروع برنامه ثابت بماند
 * - رعایت کامل CSP (بدون style= یا اسکریپت درون‌خطی، همه‌ی متن‌ها با esc())
 * - پیوست‌های محرمانه با fetch + Bearer خوانده و هنگام بستن مودال آزاد (revoke) می‌شوند
 */

import { esc, sessionStore } from '../core/security.js';
import { faNumber, formatCodeFa, formatToman, parseAmount } from '../core/jalali.js';
import {
  WORKFLOW_STAGES,
  WORKFLOW_REJECT_REASONS,
  DEFAULT_SLA_CONFIG,
  SLA_LABELS,
  STAGE_ACCESS_LABELS,
  AUTOCLOSE_SCOPE_LABELS,
  ACTION_LABELS,
  ROLE_LABELS_FA,
  ATTACHMENT_KIND_LABELS,
  smsProviderAdapter,
  resolveClientWorkflowRole,
  deriveWorkflowStage,
  formatDurationHoursFa,
  buildCustomerFollowupText,
  buildWhatsappHref,
  buildSmsHref,
  workflowApi,
  fileToBase64,
} from '../core/orderWorkflow.js';
import { resolveServerApiBase } from '../ui/invitePage.js';
import { copyToClipboard } from '../services/messaging.js';
import { buildCarrierOptionsHtml } from '../ui/carrierUi.js';
import { deriveOrderLines, formatOrderColorSizeSummary } from '../core/orderLines.js';
import { openDialog, showToast, showBusy, hideBusy } from '../ui/feedback.js';

function formatEventTimeFa(ts) {
  try {
    return new Date(ts || Date.now()).toLocaleString('fa-IR', {
      dateStyle: 'short',
      timeStyle: 'short',
    });
  } catch {
    return '—';
  }
}

function syncOrderIntoStore(ctx, serverOrder) {
  if (!serverOrder || !serverOrder.id) return;
  ctx.store.update((s) => {
    const idx = s.orders.findIndex((x) => x.id === serverOrder.id);
    if (idx >= 0) {
      s.orders[idx] = { ...s.orders[idx], ...serverOrder };
    }
  }, '', { skipSync: true });
}

export async function loadAuthImageInto(imgEl, url, objectUrlsBag) {
  if (!imgEl || !url) return;
  try {
    const blob = await workflowApi.fetchAttachmentBlob(url);
    const objUrl = URL.createObjectURL(blob);
    objectUrlsBag.push(objUrl);
    imgEl.src = objUrl;
  } catch {
    imgEl.alt = 'عدم دسترسی به تصویر';
  }
}

async function uploadSelectedFiles(inputEl, { orderId, kind, hideFromPacker = false }) {
  const files = Array.from(inputEl?.files || []);
  if (!files.length) return [];
  const uploadedIds = [];
  for (const f of files.slice(0, 5)) {
    const dataBase64 = await fileToBase64(f);
    const res = await workflowApi.uploadAttachment({
      orderId,
      kind,
      fileName: f.name,
      dataBase64,
      hideFromPacker: Boolean(hideFromPacker),
    });
    if (!res.ok || !res.data?.attachment?.id) {
      throw new Error(res.data?.error || `آپلود ${f.name} ناموفق بود.`);
    }
    uploadedIds.push(res.data.attachment.id);
  }
  return uploadedIds;
}

export async function openOrderWorkflowModal(ctx, orderId, { onUpdated } = {}) {
  const roleState = ctx.store.getRoleState();
  const wfRole = resolveClientWorkflowRole(roleState);
  const localOrd = ctx.store.getState().orders.find((o) => o.id === orderId);

  if (!sessionStore.isAuthenticated()) {
    showToast('برای استفاده از گردش‌کار مشترک، ابتدا وارد حساب سرور شوید.', 'warn');
    return;
  }

  showBusy('در حال دریافت پرونده...');
  let serverData = null;
  try {
    const res = await workflowApi.getOrder(orderId);
    if (!res.ok) {
      showToast(res.data?.error || 'دریافت پرونده سفارش ناموفق بود.', 'bad');
      return;
    }
    serverData = res.data;
  } catch {
    showToast('خطا در ارتباط با سرور.', 'bad');
    return;
  } finally {
    hideBusy();
  }

  const ord = serverData?.order || localOrd;
  if (!ord) return;
  const wf = serverData?.workflow || ord.workflow || { stage: deriveWorkflowStage(ord), wfVersion: 1, events: [] };
  const overdue = serverData?.overdue || { overdue: false, ageHours: 0, limitHours: 0 };
  const stageMeta = WORKFLOW_STAGES[wf.stage] || WORKFLOW_STAGES.awaiting_warehouse;
  const isPacker = wfRole === 'packer';
  const isAdminOrAcc = wfRole === 'admin' || wfRole === 'accountant';
  const isSeller = wfRole === 'seller';
  const objectUrls = [];

  const canWarehouseAct = (wfRole === 'packer' || wfRole === 'admin') &&
    ['awaiting_warehouse', 'ready_to_pack', 'awaiting_warehouse_recheck', 'awaiting_seller_reply'].includes(wf.stage);
  const canDispatch = (wfRole === 'packer' || wfRole === 'admin') && wf.stage === 'ready_to_pack';
  const canAccVerify = isAdminOrAcc && wf.stage === 'awaiting_accounting_review';
  const canSellerAct = (isSeller || isAdminOrAcc) &&
    ['with_seller', 'awaiting_seller_reply'].includes(wf.stage);
  const canReleaseHold = (isSeller || isAdminOrAcc) && wf.stage === 'on_hold_deposit';
  const canAccApprove = isAdminOrAcc && wf.stage === 'pending_accounting_approval';
  const canAccReturn = isAdminOrAcc &&
    ['awaiting_accounting_review', 'pending_accounting_approval', 'awaiting_warehouse_recheck', 'shipped_awaiting_close'].includes(wf.stage);
  const canAccClose = isAdminOrAcc && wf.stage !== 'closed';
  const canAfterSales = ['shipped_awaiting_close', 'closed'].includes(wf.stage);
  const totals = serverData?.totals || null;
  const ex = wf.after_sales?.exchange || null;

  // نوار افقی ۴مرحله‌ای تک‌منبعی (ثبت -> انبار -> حسابداری -> ارسال) + نشانگر جداگانه مرحله ۴ (پیگیری پس از فروش)
  const stepIdx = (() => {
    const st = wf.stage;
    if (st === 'on_hold_deposit') return 0;
    if (st === 'awaiting_warehouse' || st === 'awaiting_warehouse_recheck' || st === 'with_seller' || st === 'awaiting_seller_reply') return 1;
    if (st === 'awaiting_accounting_review' || st === 'pending_accounting_approval') return 2;
    if (st === 'ready_to_pack') return 3;
    return 4; // shipped_awaiting_close | closed
  })();
  const stepperNodes = [
    { idx: 0, label: '۰. ثبت سفارش' },
    { idx: 1, label: '۱. بررسی انبار' },
    { idx: 2, label: '۲. تأیید مالی' },
    { idx: 3, label: '۳. بسته‌بندی و ارسال' },
  ];
  const stage4Active = wf.stage === 'shipped_awaiting_close' || wf.stage === 'closed';

  const rawPhone = String(ord.displayPhone || ord.phone || '').trim();
  const phoneMasked = isPacker || !rawPhone || rawPhone === '***';
  const followupText = buildCustomerFollowupText(ord, {
    reason: wf.rejectReason || wf.broadcast?.reason || '',
    note: wf.broadcast?.note || '',
    followUpDate: wf.followUpDate || '',
  });
  const waHref = phoneMasked ? '#' : buildWhatsappHref(rawPhone, followupText);
  const smsHref = phoneMasked ? '#' : buildSmsHref(rawPhone, followupText);
  const customCarriers = ctx.store.getState()?.settings?.carriers || [];
  const broadcastPhotos = Array.isArray(wf.broadcast?.photos) ? wf.broadcast.photos : [];
  const events = Array.isArray(wf.events) ? [...wf.events].reverse() : [];
  const pendingTr = wf.takeoverRequest?.status === 'pending' ? wf.takeoverRequest : null;

  openDialog({
    title: `📋 پرونده سفارش #${formatCodeFa(ord.oc || ord.code)} · ${ord.product || ''}`,
    html: `
      <div class="stack wf-modal">
        <div class="wf-v2-card">
          <div class="toolbar justify-between">
            <div class="toolbar gap-xs wrap">
              <span class="pill pill-${esc(stageMeta.tone)}">${esc(stageMeta.label)}</span>
              ${overdue.overdue ? `<span class="pill pill-bad">⏰ تأخیر (${formatDurationHoursFa(overdue.ageHours)})</span>` : `<span class="pill pill-muted">مدت در مرحله: ${formatDurationHoursFa(overdue.ageHours)}</span>`}
              <span class="pill pill-muted">نسخه ${faNumber(wf.wfVersion || 1)}</span>
            </div>
            <span class="small muted">مسئول: <strong>${esc(ord.seller || 'نامشخص')}</strong></span>
          </div>
          <div class="wf-stepper-4" aria-label="نوار مراحل سفارش">
            ${stepperNodes.map((n) => {
              const cls = stepIdx > n.idx ? 'is-done' : (stepIdx === n.idx ? 'is-active' : '');
              return `<div class="wf-step-node ${cls}">${stepIdx > n.idx ? '✓ ' : ''}${esc(n.label)}</div>`;
            }).join('')}
          </div>
          <div class="wf-stage4-strip ${stage4Active ? 'is-active' : ''}">
            <span><strong>مرحله ۴ (جداگانه):</strong> پیگیری پس از فروش ${wf.stage === 'closed' ? '· بسته‌شده' : (wf.stage === 'shipped_awaiting_close' ? '· فعال' : '· پس از ارسال')}</span>
            ${wf.after_sales?.rating ? `<span>امتیاز: ${'★'.repeat(wf.after_sales.rating)}</span>` : ''}
          </div>
          ${(() => {
            const wfLines = deriveOrderLines(ord);
            const wfQty = wfLines.reduce((s, l) => s + Math.max(1, Number(l.qty) || 1), 0);
            return `
              <div class="order-meta mt-1">
                <span><strong>محصول:</strong> ${esc(ord.product || '—')}</span>
                <span><strong>رنگ / سایز:</strong> ${esc(formatOrderColorSizeSummary(ord))}</span>
                <span><strong>تعداد:</strong> ${faNumber(wfQty)}</span>
                <span><strong>مشتری:</strong> ${esc(ord.customerName || '—')}</span>
                <span><strong>شهر:</strong> ${esc(ord.city || '—')}</span>
              </div>
              ${!isPacker && totals ? `
                <div class="wf-v2-summary-grid mt-1">
                  <div class="wf-v2-summary-item"><span class="lbl">جمع اقلام</span><span class="val">${formatToman(totals.subtotal)}</span></div>
                  <div class="wf-v2-summary-item"><span class="lbl">تخفیف</span><span class="val">${formatToman(totals.discount)}</span></div>
                  <div class="wf-v2-summary-item"><span class="lbl">مبلغ نهایی</span><span class="val">${formatToman(totals.finalAmount)}</span></div>
                  <div class="wf-v2-summary-item"><span class="lbl">پرداخت‌شده</span><span class="val">${formatToman(totals.paid)}</span></div>
                  <div class="wf-v2-summary-item is-remaining"><span class="lbl">مانده</span><span class="val">${formatToman(totals.remaining)}</span></div>
                </div>
              ` : ''}
              ${wfLines.length > 0
                ? `<div class="stack gap-xs small mt-1">
                     ${wfLines.map((ln) => {
                       const cs = [ln.color || '', ln.size ? `سایز ${faNumber(ln.size)}` : ''].filter(Boolean).join(' / ');
                       const supTxt = ln.supplier ? ` · تأمین‌کننده: <strong>${esc(ln.supplier)}</strong>` : '';
                       const noteTxt = ln.note ? ` · یادداشت: ${esc(ln.note)}` : '';
                       return `<div>• ${esc(ln.name)}${cs ? ` <span class="muted">(${esc(cs)})</span>` : ''} × ${faNumber(ln.qty)}${supTxt}${noteTxt}</div>`;
                     }).join('')}
                   </div>`
                : ''}
            `;
          })()}
          ${wf.rejectReason ? `<div class="wf-alert-line mt-1">⚠️ <strong>علت ارجاع:</strong> ${esc(wf.rejectReason)}</div>` : ''}
          ${wf.followUpDate ? `<div class="wf-alert-line mt-1">📅 <strong>تاریخ پیگیری:</strong> ${esc(wf.followUpDate)}</div>` : ''}
          ${wf.returnTo ? `<div class="small muted mt-1">↩ پس از پاسخ فروشنده، پرونده مستقیم به <strong>${esc(WORKFLOW_STAGES[wf.returnTo]?.label || wf.returnTo)}</strong> برمی‌گردد.</div>` : ''}
        </div>

        ${canReleaseHold ? `
          <div class="wf-v2-card stack gap-xs">
            <strong>⏳ سفارش در وضعیت «کنارگذاشته / منتظر تسویه» است</strong>
            <p class="small muted">پس از تسویه کامل یا آماده شدن برای بررسی موجودی، آن را به صف انبار ارسال کنید.</p>
            <div><button type="button" class="wf-v2-btn-leather" data-wf-act="release_deposit_hold">✓ تسویه شد → ارسال به بررسی انبار</button></div>
          </div>
        ` : ''}

        ${canAccVerify ? `
          <div class="wf-v2-card stack gap-xs">
            <strong>🧾 مرحله ۲: بررسی و تأیید مالی اولیه</strong>
            <p class="small muted">انبار موجودی را تأیید کرده است. پس از بررسی رسیدها و مانده، اجازه بسته‌بندی و ارسال صادر می‌شود.</p>
            <div class="field">
              <label for="wf-acc-verify-note">توضیح (در صورت برگشت به فروشنده الزامی است)</label>
              <input class="input" id="wf-acc-verify-note" placeholder="مثلاً رسید ناقص است یا مانده تسویه نشده..." />
            </div>
            <div class="toolbar gap-xs wrap">
              <button type="button" class="wf-v2-btn-leather" data-wf-act="accountant_verify_order">✓ تأیید مالی → صف بسته‌بندی و ارسال</button>
              <button type="button" class="btn btn-sm btn-danger" data-wf-act="accountant_return">↩ برگشت به فروشنده</button>
            </div>
          </div>
        ` : ''}

        ${pendingTr && isAdminOrAcc ? `
          <div class="panel pad-sm wf-takeover-box stack gap-xs">
            <strong>🙋 درخواست پیگیری («من پیگیری می‌کنم»)</strong>
            <p class="small">فروشنده <strong>${esc(pendingTr.requestedBy)}</strong> درخواست واگذاری این پرونده را ثبت کرده است.${pendingTr.note ? ` توضیح: «${esc(pendingTr.note)}»` : ''}</p>
            <div class="toolbar gap-xs">
              <button type="button" class="btn btn-sm btn-primary" id="wf-tr-approve">✓ تأیید و واگذاری</button>
              <button type="button" class="btn btn-sm btn-danger" id="wf-tr-reject">✕ رد درخواست</button>
            </div>
          </div>
        ` : ''}

        ${wf.proposedChange ? `
          <div class="panel pad-sm stack gap-xs wf-proposed-box">
            <strong>${wf.proposedChange.cancelRequested ? '🚫 درخواست لغو سفارش' : '🔄 پیشنهاد جایگزینی / تغییر مدل'}</strong>
            ${wf.proposedChange.cancelRequested
              ? `<p class="small">${esc(wf.proposedChange.reason || '')} ${wf.proposedChange.note ? `· ${esc(wf.proposedChange.note)}` : ''}</p>`
              : `<div class="order-meta small">
                   <span><strong>مدل جدید:</strong> ${esc(wf.proposedChange.product || ord.product)}</span>
                   <span><strong>رنگ/سایز:</strong> ${esc(wf.proposedChange.color || '—')} / ${esc(wf.proposedChange.size || '—')}</span>
                   ${!isPacker ? `<span><strong>${wf.proposedChange.diffKind === 'refund' || Number(wf.proposedChange.priceDiff) < 0 ? 'استرداد به مشتری' : wf.proposedChange.diffKind === 'extra' || Number(wf.proposedChange.priceDiff) > 0 ? 'مابه‌التفاوت (دریافت)' : 'اختلاف قیمت'}:</strong> ${formatToman(Math.abs(wf.proposedChange.priceDiff || 0))}</span>` : ''}
                 </div>
                 ${!isPacker && wf.proposedChange.note ? `<p class="small muted">${esc(wf.proposedChange.note)}</p>` : ''}`
            }
          </div>
        ` : ''}

        ${canWarehouseAct ? `
          <div class="panel pad-sm stack gap-sm">
            <strong>🏭 اقدام انبار / مسئول بسته‌بندی</strong>
            <div class="form-grid-2">
              <div class="field">
                <label for="wf-wh-reason">دلیل مشکل / موضوع</label>
                <select class="select" id="wf-wh-reason">
                  ${WORKFLOW_REJECT_REASONS.map((r) => `<option value="${esc(r)}">${esc(r)}</option>`).join('')}
                </select>
              </div>
              <div class="field">
                <label for="wf-wh-followup">تاریخ پیگیری (اختیاری - شمسی)</label>
                <input class="input ltr" id="wf-wh-followup" placeholder="مثلاً 1405/10/15" / data-jalali-date>
              </div>
            </div>
            <div class="field">
              <label for="wf-wh-note">توضیح انبار (برای رد یا یادداشت الزامی)</label>
              <textarea class="textarea" id="wf-wh-note" rows="2" placeholder="شرح وضعیت کالا یا زمان ارسال بعدی..."></textarea>
            </div>
            <div class="field">
              <label for="wf-wh-photo">عکس محصول (اختیاری — برای همه فروشنده‌ها نمایش داده می‌شود)</label>
              <input class="input" type="file" id="wf-wh-photo" accept="image/jpeg,image/png,image/webp" multiple />
            </div>
            <div class="toolbar gap-xs wrap">
              ${['awaiting_warehouse', 'awaiting_warehouse_recheck'].includes(wf.stage)
                ? '<button type="button" class="btn btn-sm btn-primary" data-wf-act="warehouse_approve">✓ تأیید کالا → در انتظار تأیید مالی</button>'
                : ''}
              <button type="button" class="btn btn-sm btn-danger" data-wf-act="warehouse_reject">✕ عدم تأیید → نزد فروشنده</button>
              <button type="button" class="btn btn-sm btn-gold" data-wf-act="warehouse_note">📝 یادداشت / تأخیر</button>
            </div>
          </div>
        ` : ''}

        ${canDispatch ? `
          <div class="panel pad-sm stack gap-sm">
            <strong>🚚 ثبت ارسال و بارنامه</strong>
            <div class="form-grid-2">
              <div class="field">
                <label for="wf-dp-carrier">شرکت ارسال</label>
                <select class="select" id="wf-dp-carrier">${buildCarrierOptionsHtml(ord.carrierId || 'post', customCarriers)}</select>
              </div>
              <div class="field">
                <label for="wf-dp-barcode">کد رهگیری پستی / تیپاکس</label>
                <input class="input ltr mono" id="wf-dp-barcode" value="${esc(ord.barcode || ord.parcel?.barcode || '')}" placeholder="کد رهگیری مرسوله" />
              </div>
              <div class="field">
                <label for="wf-dp-freight">نام باربری (در صورت ارسال با باربری)</label>
                <input class="input" id="wf-dp-freight" placeholder="مثلاً باربری نمونه" />
              </div>
              <div class="field">
                <label for="wf-dp-waybill">شماره بارنامه</label>
                <input class="input ltr mono" id="wf-dp-waybill" placeholder="شماره بارنامه" />
              </div>
              <div class="field">
                <label for="wf-dp-postage">هزینه پست / ارسال (تومان — خالی = بدون تغییر)</label>
                <input class="input ltr" id="wf-dp-postage" inputmode="numeric" placeholder="مثلاً 85000" />
              </div>
            </div>
            <div class="form-grid-2">
              <div class="field">
                <label for="wf-dp-receipt">تصویر رسید بارنامه / تحویل (اختیاری)</label>
                <input class="input" type="file" id="wf-dp-receipt" accept="image/jpeg,image/png,image/webp,application/pdf" multiple />
              </div>
              <div class="field">
                <label for="wf-dp-invoice">فاکتور فروش و خرید (اختیاری)</label>
                <input class="input" type="file" id="wf-dp-invoice" accept="image/jpeg,image/png,image/webp,application/pdf" multiple />
              </div>
            </div>
            <div class="toolbar justify-end">
              <button type="button" class="btn btn-sm btn-primary" data-wf-act="dispatch_ship">📮 ثبت نهایی ارسال</button>
            </div>
          </div>
        ` : ''}

        ${canSellerAct ? `
          <div class="panel pad-sm stack gap-sm">
            <strong>💬 هماهنگی با مشتری و پاسخ فروشنده</strong>
            <div class="toolbar gap-xs wrap">
              <button type="button" class="btn btn-sm" id="wf-copy-msg">📋 کپی متن آماده</button>
              ${!phoneMasked ? `<a class="btn btn-sm btn-primary" href="${waHref}" target="_blank" rel="noopener noreferrer">🟢 ارسال دستی واتساپ</a>` : ''}
              ${!phoneMasked ? `<a class="btn btn-sm" href="${smsHref}">✉️ ارسال دستی پیامک</a>` : ''}
              ${broadcastPhotos.length ? '<button type="button" class="btn btn-sm" id="wf-share-photo">📤 اشتراک‌گذاری عکس محصول</button>' : ''}
              <button type="button" class="btn btn-sm" disabled title="اتصال خودکار پیامک در نسخه آینده فعال می‌شود">⚡ پیامک خودکار (${esc(smsProviderAdapter.providerName)})</button>
            </div>
            <p class="small muted">عکس‌های محصول فقط به‌صورت دستی یا با دکمه اشتراک‌گذاری ارسال می‌شوند و هیچ لینک عمومی ایجاد نمی‌شود.</p>
            <div class="field">
              <label for="wf-sel-note">نتیجه هماهنگی با مشتری</label>
              <textarea class="textarea" id="wf-sel-note" rows="2" placeholder="مثلاً مشتری موافق تأخیر است / مدل جایگزین انتخاب کرد..."></textarea>
            </div>
            <div class="form-grid-2">
              <div class="field">
                <label for="wf-sel-prod">مدل جایگزین (در صورت تغییر)</label>
                <input class="input" id="wf-sel-prod" value="${esc(ord.product || '')}" />
              </div>
              <div class="field">
                <label for="wf-sel-color">رنگ / سایز جایگزین</label>
                <input class="input" id="wf-sel-color" placeholder="مثلاً مشکی / ۴۲" value="${esc([ord.color, ord.size].filter(Boolean).join(' / '))}" />
              </div>
              <div class="field">
                <label for="wf-sel-diff-kind">نوع اختلاف مالی</label>
                <select class="select" id="wf-sel-diff-kind">
                  <option value="none">بدون تغییر مبلغ</option>
                  <option value="extra">مابه‌التفاوت (دریافت از مشتری)</option>
                  <option value="refund">استرداد وجه (پرداخت به مشتری)</option>
                </select>
              </div>
              <div class="field">
                <label for="wf-sel-diff">مبلغ اختلاف (تومان)</label>
                <input class="input ltr" id="wf-sel-diff" value="0" />
              </div>
              <div class="field">
                <label for="wf-sel-receipt">رسید پرداخت مشتری (اختیاری)</label>
                <input class="input" type="file" id="wf-sel-receipt" accept="image/jpeg,image/png,image/webp,application/pdf" multiple />
              </div>
              <div class="field">
                <label for="wf-sel-invoice">فاکتور اصلاح‌شده (اختیاری)</label>
                <input class="input" type="file" id="wf-sel-invoice" accept="image/jpeg,image/png,image/webp,application/pdf" multiple />
                <label class="small toolbar gap-xs mt-1"><input type="checkbox" id="wf-sel-hide-packer" /> <span>مخفی از بسته‌بند (اطلاعات بانکی/نام کارت)</span></label>
              </div>
            </div>
            <div class="toolbar gap-xs wrap">
              <button type="button" class="btn btn-sm btn-primary" data-wf-act="seller_reply">✓ تأیید مشتری → بررسی مجدد انبار</button>
              <button type="button" class="btn btn-sm btn-gold" data-wf-act="seller_propose_change">🔄 ثبت جایگزینی → تأیید حسابدار</button>
              <button type="button" class="btn btn-sm btn-danger" data-wf-act="seller_request_cancel">🚫 درخواست لغو سفارش</button>
            </div>
          </div>
        ` : ''}

        ${isAdminOrAcc ? `
          <div class="panel pad-sm stack gap-sm">
            <strong>🧾 نظارت مدیر / حسابدار</strong>
            <div class="form-grid-2">
              <div class="field">
                <label for="wf-acc-note">توضیح حسابدار / مدیر</label>
                <input class="input" id="wf-acc-note" placeholder="دلیل برگشت یا یادداشت نظارت..." />
              </div>
              <div class="field">
                <label for="wf-acc-receipt">رسید استرداد / مدرک حسابدار (اختیاری)</label>
                <input class="input" type="file" id="wf-acc-receipt" accept="image/jpeg,image/png,image/webp,application/pdf" multiple />
                <label class="small toolbar gap-xs mt-1"><input type="checkbox" id="wf-acc-hide-packer" checked /> <span>مخفی از بسته‌بند</span></label>
              </div>
            </div>
            <div class="toolbar gap-xs wrap">
              ${canAccApprove ? '<button type="button" class="btn btn-sm btn-primary" data-wf-act="accountant_approve">✓ تأیید مالی / تغییر مدل</button>' : ''}
              ${canAccReturn ? '<button type="button" class="btn btn-sm btn-gold" data-wf-act="accountant_return">↩ برگشت به فروشنده</button>' : ''}
              ${canAccClose ? '<button type="button" class="btn btn-sm btn-danger" data-wf-act="accountant_close">🔒 بستن نهایی پرونده</button>' : ''}
            </div>
            <div class="form-grid-2 mt-1">
              <div class="field">
                <label for="wf-reassign-name">تغییر فروشنده مسئول</label>
                <input class="input" id="wf-reassign-name" value="${esc(ord.seller || '')}" placeholder="نام فروشنده جدید" />
              </div>
              <div class="field wf-align-end">
                <button type="button" class="btn btn-sm" data-wf-act="reassign_owner">👤 ثبت فروشنده جدید</button>
              </div>
            </div>
          </div>
        ` : ''}

        ${canAfterSales ? `
          <div class="wf-v2-card stack gap-sm">
            <strong>⭐ مرحله ۴: پیگیری پس از فروش، رضایت و تعویض</strong>
            <div class="wf-v2-grid-2">
              <div class="field">
                <label>امتیاز رضایت مشتری</label>
                <div class="wf-star-row" id="wf-as-stars">
                  ${[1, 2, 3, 4, 5].map((n) => `<button type="button" class="wf-star-btn ${(wf.after_sales?.rating || 0) >= n ? 'is-on' : ''}" data-star="${n}">★</button>`).join('')}
                </div>
                <input type="hidden" id="wf-as-rating" value="${esc(wf.after_sales?.rating || 0)}" />
              </div>
              <div class="field">
                <label for="wf-as-sat">نتیجه تماس پیگیری</label>
                <select class="select" id="wf-as-sat">
                  <option value="satisfied" ${wf.after_sales?.satisfaction === 'satisfied' ? 'selected' : ''}>راضی</option>
                  <option value="pending" ${wf.after_sales?.satisfaction === 'pending' ? 'selected' : ''}>منتظر پاسخ</option>
                  <option value="issue" ${wf.after_sales?.satisfaction === 'issue' ? 'selected' : ''}>دارای مشکل / نیاز به پیگیری</option>
                </select>
              </div>
            </div>
            <div class="field">
              <label for="wf-as-note">توضیح پیگیری / علت بازگشایی</label>
              <input class="input" id="wf-as-note" value="${esc(wf.after_sales?.note || '')}" placeholder="نظر مشتری یا علت بازگشایی..." />
            </div>
            <div class="toolbar gap-xs wrap">
              <button type="button" class="btn btn-sm btn-primary" data-wf-act="after_sales_update">💾 ثبت نتیجه رضایت</button>
              ${wf.stage === 'closed' ? '<button type="button" class="btn btn-sm btn-gold" data-wf-act="reopen_order">🔓 بازگشایی پرونده</button>' : ''}
            </div>
            ${ex ? `
              <div class="wf-v2-line-row mt-1">
                <strong>🔄 وضعیت تعویض ۴مرحله‌ای: ${esc(ex.status === 'requested' ? '۱. درخواست ثبت شد' : ex.status === 'warehouse_checked' ? '۲. بررسی انبار شد' : ex.status === 'accounting_approved' ? '۳. تأیید مالی شد' : '۴. ارسال مجدد انجام شد')}</strong>
                <div class="small muted">${esc(ex.reason || '')} · کالا: ${esc(ex.targetProduct || '')} ${esc(ex.targetColor || '')} ${esc(ex.targetSize || '')} ${ex.barcode ? `· بارکد: ${esc(ex.barcode)}` : ''}</div>
                <div class="toolbar gap-xs wrap">
                  ${ex.status === 'requested' && (isPacker || wfRole === 'admin') ? '<button type="button" class="btn btn-sm btn-primary" data-wf-act="exchange_warehouse_check">✓ تأیید بررسی انبار</button>' : ''}
                  ${ex.status === 'warehouse_checked' && isAdminOrAcc ? '<button type="button" class="btn btn-sm btn-primary" data-wf-act="exchange_accounting_approve">✓ تأیید مالی تعویض</button>' : ''}
                  ${ex.status === 'accounting_approved' && (isPacker || wfRole === 'admin') ? '<input class="input ltr" id="wf-ex-barcode" placeholder="بارکد ارسال مجدد" /><button type="button" class="btn btn-sm btn-primary" data-wf-act="exchange_reship">📮 ثبت بارکد ارسال مجدد</button>' : ''}
                </div>
              </div>
            ` : (!isPacker ? `
              <details class="mt-1">
                <summary class="small"><strong>🔄 ثبت درخواست تعویض جدید</strong></summary>
                <div class="wf-v2-grid-2 mt-1">
                  <div class="field"><label for="wf-ex-reason">دلیل تعویض</label><input class="input" id="wf-ex-reason" placeholder="مثلاً تعویض سایز" /></div>
                  <div class="field"><label for="wf-ex-size">سایز / رنگ جدید</label><input class="input" id="wf-ex-size" placeholder="مثلاً 43 / مشکی" /></div>
                  <div class="field"><label for="wf-ex-diff">مابه‌التفاوت (تومان — صفر اگر هم‌قیمت)</label><input class="input ltr" id="wf-ex-diff" value="0" /></div>
                </div>
                <button type="button" class="btn btn-sm btn-gold mt-1" data-wf-act="exchange_request">ارسال درخواست تعویض</button>
              </details>
            ` : '')}
          </div>
        ` : ''}

        <div class="panel pad-sm stack gap-xs">
          <strong>📝 افزودن یادداشت به پرونده</strong>
          <div class="toolbar gap-xs">
            <input class="input flex-1" id="wf-quick-note" placeholder="یادداشت کوتاه..." />
            <button type="button" class="btn btn-sm" data-wf-act="add_note">ثبت</button>
          </div>
        </div>

        <details class="panel pad-sm stack" open>
          <summary><strong>📜 تاریخچه تغییرناپذیر پرونده (${faNumber(events.length)} رویداد)</strong></summary>
          <div class="timeline-list mt-2">
            ${events.length ? events.map((ev) => `
              <div class="timeline-item">
                <div class="timeline-meta">
                  <span>${formatEventTimeFa(ev.at)}</span>
                  <strong>${esc(ev.actor || 'کاربر')} <span class="small muted">(${esc(ROLE_LABELS_FA[ev.actorRole] || ev.actorRole || '')})</span></strong>
                </div>
                <div class="small"><strong>${esc(ACTION_LABELS[ev.action] || ev.action)}</strong></div>
                ${ev.reason ? `<div class="small"><strong>دلیل:</strong> ${esc(ev.reason)}</div>` : ''}
                ${ev.note ? `<div class="small muted">${esc(ev.note)}</div>` : ''}
                ${ev.followUpDate ? `<div class="small">📅 پیگیری: ${esc(ev.followUpDate)}</div>` : ''}
                ${Array.isArray(ev.attachments) && ev.attachments.length ? `
                  <div class="wf-att-grid mt-1">
                    ${ev.attachments.map((att) => {
                      const hideBadge = !isPacker && att.hideFromPacker ? ' <span class="pill pill-warn">🔒 مخفی از بسته‌بند</span>' : '';
                      return att.mime?.startsWith('image/')
                        ? `<figure class="wf-att-thumb"><img data-wf-img="${esc(att.url)}" alt="${esc(att.fileName || 'پیوست')}" /><figcaption class="small muted">${esc(ATTACHMENT_KIND_LABELS[att.kind] || att.kind)}${hideBadge}</figcaption></figure>`
                        : `<button type="button" class="btn btn-sm" data-wf-dl="${esc(att.url)}" data-wf-fn="${esc(att.fileName || 'file.pdf')}">📄 ${esc(ATTACHMENT_KIND_LABELS[att.kind] || 'فایل')} (${esc(att.fileName || '')})${att.hideFromPacker && !isPacker ? ' 🔒' : ''}</button>`;
                    }).join('')}
                  </div>
                ` : ''}
              </div>
            `).join('') : '<p class="small muted">هنوز رویدادی در گردش‌کار جدید ثبت نشده است.</p>'}
          </div>
        </details>
      </div>
    `,
    onMount(body, close) {
      const dlgEl = document.getElementById('app-dialog');
      if (dlgEl) {
        const revokeAll = () => {
          for (const u of objectUrls) {
            try { URL.revokeObjectURL(u); } catch { /* ignore */ }
          }
          objectUrls.length = 0;
        };
        dlgEl.addEventListener('close', revokeAll, { once: true });
      }
      // بارگذاری تصاویر پیوست با هدر Bearer (بدون لینک عمومی)
      body.querySelectorAll('img[data-wf-img]').forEach((img) => {
        loadAuthImageInto(img, img.dataset.wfImg, objectUrls);
      });
      body.querySelectorAll('[data-wf-dl]').forEach((btn) => {
        btn.addEventListener('click', async () => {
          try {
            const blob = await workflowApi.fetchAttachmentBlob(btn.dataset.wfDl);
            const objUrl = URL.createObjectURL(blob);
            objectUrls.push(objUrl);
            const a = document.createElement('a');
            a.href = objUrl;
            a.download = btn.dataset.wfFn || 'attachment';
            a.click();
          } catch (err) {
            showToast(err?.message || 'دانلود فایل ناموفق بود.', 'bad');
          }
        });
      });

      body.querySelector('#wf-copy-msg')?.addEventListener('click', async () => {
        const ok = await copyToClipboard(followupText);
        showToast(ok ? 'متن آماده کپی شد ✔' : 'کپی انجام نشد.', ok ? 'ok' : 'warn');
      });

      body.querySelector('#wf-share-photo')?.addEventListener('click', async () => {
        const p = broadcastPhotos[0];
        if (!p?.url) return;
        try {
          const blob = await workflowApi.fetchAttachmentBlob(p.url);
          const file = new File([blob], p.fileName || 'product.jpg', { type: blob.type || 'image/jpeg' });
          if (navigator.canShare && navigator.canShare({ files: [file] })) {
            await navigator.share({ files: [file], title: ord.product || 'عکس محصول', text: followupText });
          } else {
            const objUrl = URL.createObjectURL(blob);
            objectUrls.push(objUrl);
            const a = document.createElement('a');
            a.href = objUrl;
            a.download = file.name;
            a.click();
            showToast('عکس روی دستگاه ذخیره شد؛ می‌توانید در واتساپ یا پیام‌رسان ارسال کنید.', 'ok');
          }
        } catch (err) {
          showToast(err?.message || 'اشتراک‌گذاری عکس ممکن نشد.', 'warn');
        }
      });

      const handleTakeoverDecide = async (approve) => {
        showBusy('در حال ثبت تصمیم...');
        try {
          const res = await workflowApi.decideTakeover(ord.id, approve, body.querySelector('#wf-acc-note')?.value || '');
          if (!res.ok) return showToast(res.data?.error || 'ثبت تصمیم ناموفق بود.', 'bad');
          syncOrderIntoStore(ctx, res.data?.order);
          showToast(approve ? 'مسئولیت سفارش واگذار شد ✔' : 'درخواست رد شد.', 'ok');
          close();
          onUpdated?.();
          openOrderWorkflowModal(ctx, ord.id, { onUpdated });
        } finally {
          hideBusy();
        }
      };
      body.querySelector('#wf-tr-approve')?.addEventListener('click', () => handleTakeoverDecide(true));
      body.querySelector('#wf-tr-reject')?.addEventListener('click', () => handleTakeoverDecide(false));

      body.querySelectorAll('#wf-as-stars .wf-star-btn').forEach((sb) => {
        sb.addEventListener('click', () => {
          const val = Number(sb.dataset.star) || 0;
          const hid = body.querySelector('#wf-as-rating');
          if (hid) hid.value = String(val);
          body.querySelectorAll('#wf-as-stars .wf-star-btn').forEach((x) => {
            x.classList.toggle('is-on', (Number(x.dataset.star) || 0) <= val);
          });
        });
      });

      body.querySelectorAll('[data-wf-act]').forEach((btn) => {
        btn.addEventListener('click', async () => {
          const action = btn.dataset.wfAct;
          btn.disabled = true;
          showBusy('در حال ثبت...');
          try {
            const payload = { action, expectedWfVersion: wf.wfVersion || 1 };
            const attachmentIds = [];

            if (action.startsWith('warehouse_')) {
              payload.reason = body.querySelector('#wf-wh-reason')?.value || '';
              payload.note = body.querySelector('#wf-wh-note')?.value || '';
              payload.followUpDate = body.querySelector('#wf-wh-followup')?.value || '';
              const ids = await uploadSelectedFiles(body.querySelector('#wf-wh-photo'), { orderId: ord.id, kind: 'product_photo' });
              attachmentIds.push(...ids);
            } else if (action === 'dispatch_ship') {
              payload.carrierId = body.querySelector('#wf-dp-carrier')?.value || 'post';
              payload.barcode = body.querySelector('#wf-dp-barcode')?.value?.trim() || '';
              payload.freightName = body.querySelector('#wf-dp-freight')?.value?.trim() || '';
              payload.freightWaybill = body.querySelector('#wf-dp-waybill')?.value?.trim() || '';
              const rawPost = body.querySelector('#wf-dp-postage')?.value?.trim() || '';
              if (rawPost) payload.postageCost = parseAmount(rawPost);
              const ids = await uploadSelectedFiles(body.querySelector('#wf-dp-receipt'), { orderId: ord.id, kind: 'freight_receipt' });
              const invIds = await uploadSelectedFiles(body.querySelector('#wf-dp-invoice'), { orderId: ord.id, kind: 'invoice' });
              attachmentIds.push(...ids, ...invIds);
            } else if (action === 'seller_reply' || action === 'seller_propose_change' || action === 'seller_request_cancel') {
              payload.note = body.querySelector('#wf-sel-note')?.value?.trim() || '';
              if (action === 'seller_propose_change') {
                const rawColorSize = String(body.querySelector('#wf-sel-color')?.value || '').trim();
                const [nextColor = '', nextSize = ''] = rawColorSize.split('/').map((x) => x.trim());
                const diffKind = body.querySelector('#wf-sel-diff-kind')?.value || 'none';
                const rawDiff = String(body.querySelector('#wf-sel-diff')?.value || '0').trim();
                const absDiff = parseAmount(rawDiff.replace(/^[-−+]/, ''));
                const explicitSign = rawDiff.startsWith('-') || rawDiff.startsWith('−') ? -1 : 1;
                const priceDiff =
                  diffKind === 'refund'
                    ? -absDiff
                    : diffKind === 'extra'
                      ? absDiff
                      : explicitSign * absDiff;
                payload.proposedChange = {
                  product: body.querySelector('#wf-sel-prod')?.value?.trim() || ord.product,
                  color: nextColor,
                  size: nextSize,
                  diffKind: diffKind === 'none' && absDiff > 0 ? (explicitSign < 0 ? 'refund' : 'extra') : diffKind,
                  priceDiff,
                };
                const hideFromPacker = Boolean(body.querySelector('#wf-sel-hide-packer')?.checked);
                const ids = await uploadSelectedFiles(body.querySelector('#wf-sel-receipt'), { orderId: ord.id, kind: 'payment_receipt', hideFromPacker });
                const invIds = await uploadSelectedFiles(body.querySelector('#wf-sel-invoice'), { orderId: ord.id, kind: 'invoice', hideFromPacker });
                attachmentIds.push(...ids, ...invIds);
              }
            } else if (action === 'accountant_approve' || action === 'accountant_return' || action === 'accountant_close' || action === 'accountant_verify_order') {
              payload.note = body.querySelector('#wf-acc-note')?.value?.trim() || body.querySelector('#wf-acc-verify-note')?.value?.trim() || '';
              if (action !== 'accountant_verify_order') {
                const accHide = Boolean(body.querySelector('#wf-acc-hide-packer')?.checked);
                const accRecIds = await uploadSelectedFiles(body.querySelector('#wf-acc-receipt'), { orderId: ord.id, kind: 'payment_receipt', hideFromPacker: accHide });
                attachmentIds.push(...accRecIds);
              }
            } else if (action === 'after_sales_update' || action === 'reopen_order') {
              payload.satisfaction = body.querySelector('#wf-as-sat')?.value || '';
              payload.rating = Number(body.querySelector('#wf-as-rating')?.value || 0);
              payload.note = body.querySelector('#wf-as-note')?.value?.trim() || '';
            } else if (action === 'exchange_request') {
              payload.reason = body.querySelector('#wf-ex-reason')?.value?.trim() || 'درخواست تعویض';
              payload.exchange = {
                reason: payload.reason,
                targetSize: body.querySelector('#wf-ex-size')?.value?.trim() || '',
                priceDiff: parseAmount(body.querySelector('#wf-ex-diff')?.value || '0'),
              };
            } else if (action === 'exchange_reship') {
              payload.barcode = body.querySelector('#wf-ex-barcode')?.value?.trim() || '';
            } else if (action === 'reassign_owner') {
              payload.seller = body.querySelector('#wf-reassign-name')?.value?.trim() || '';
            } else if (action === 'add_note') {
              payload.note = body.querySelector('#wf-quick-note')?.value?.trim() || '';
            }

            if (attachmentIds.length) payload.attachmentIds = attachmentIds;
            const res = await workflowApi.transition(ord.id, payload);
            if (!res.ok) {
              if (res.status === 409) {
                showToast('این پرونده هم‌زمان ویرایش شده است؛ در حال تازه‌سازی...', 'warn');
                close();
                openOrderWorkflowModal(ctx, ord.id, { onUpdated });
                return;
              }
              showToast(res.data?.error || 'ثبت عملیات ناموفق بود.', 'bad');
              return;
            }
            syncOrderIntoStore(ctx, res.data?.order);
            showToast('عملیات با موفقیت ثبت شد ✔', 'ok');
            close();
            onUpdated?.();
            openOrderWorkflowModal(ctx, ord.id, { onUpdated });
          } catch (err) {
            showToast(err?.message || 'خطا در ثبت عملیات.', 'bad');
          } finally {
            hideBusy();
            btn.disabled = false;
          }
        });
      });
    },
  });
}

export async function openWorkflowSlaSettingsModal(ctx, { onSaved } = {}) {
  const isAdmin = resolveClientWorkflowRole(ctx.store.getRoleState?.()) === 'admin';
  showBusy('در حال دریافت تنظیمات...');
  let sla = { ...DEFAULT_SLA_CONFIG };
  let autoClose = { enabled: true, scope: 'current_year', days: 7, sinceDate: '', envEnabled: false };
  let reminders = { appIntervalMinutes: 10, baleIntervalMinutes: 60, quietStartHour: 22, quietEndHour: 8 };
  let stageAccess = {};
  let unassignedStages = [];
  let teamUsers = [];
  try {
    const res = await workflowApi.getSettings();
    if (res.ok && res.data) {
      if (res.data.sla) sla = { ...DEFAULT_SLA_CONFIG, ...res.data.sla };
      if (res.data.autoClose) autoClose = { ...autoClose, ...res.data.autoClose };
      if (res.data.reminders) reminders = { ...reminders, ...res.data.reminders };
      if (res.data.stageAccess) stageAccess = res.data.stageAccess;
      if (Array.isArray(res.data.unassignedStages)) unassignedStages = res.data.unassignedStages;
    }
    if (isAdmin) {
      const tok = sessionStore.getToken();
      const base = resolveServerApiBase(ctx.store);
      const ur = await fetch(`${base}/admin/users`, {
        headers: { 'X-Requested-With': 'EmperorLeatherApp', ...(tok ? { Authorization: `Bearer ${tok}` } : {}) },
      });
      if (ur.ok) {
        const uJson = await ur.json();
        teamUsers = Array.isArray(uJson?.users) ? uJson.users.filter((u) => u && !u.disabled) : [];
      }
    }
  } catch { /* ignore team load error */ } finally {
    hideBusy();
  }

  const stageKeys = Object.keys(STAGE_ACCESS_LABELS);
  const defaultForRole = (role) => {
    const r = String(role || '').toLowerCase();
    if (r === 'admin') return stageKeys;
    if (r === 'accountant') return ['stage_2_accounting', 'stage_4_after_sales'];
    if (r === 'packer') return ['stage_1_warehouse', 'stage_3_shipping'];
    return ['stage_0_create', 'stage_4_after_sales'];
  };

  openDialog({
    title: '⚙️ تنظیمات گردش‌کار، دسترسی مراحل و بستن خودکار',
    html: `
      <form id="wf-sla-form" class="stack gap-sm">
        ${unassignedStages.length ? `
          <div class="wf-warn-box">⚠️ هشدار: مراحل بدون مسئول: ${unassignedStages.map((k) => esc(STAGE_ACCESS_LABELS[k] || k)).join('، ')}</div>
        ` : ''}

        <div class="wf-v2-card stack gap-xs">
          <strong>⏱ زمان مجاز مراحل (SLA)</strong>
          <div class="form-grid-2">
            ${Object.entries(SLA_LABELS).map(([k, lbl]) => `
              <div class="field">
                <label for="wf-sla-${esc(k)}">${esc(lbl)}</label>
                <input class="input ltr" type="text" inputmode="numeric" data-numeric="int" data-min="1" data-max="720" id="wf-sla-${esc(k)}" value="${esc(sla[k] ?? DEFAULT_SLA_CONFIG[k])}" required />
              </div>
            `).join('')}
          </div>
        </div>

        ${isAdmin ? `
          <div class="wf-v2-card stack gap-xs">
            <strong>⏳ بستن خودکار سفارش‌های ارسال‌کامل</strong>
            <div class="small muted">وضعیت کلید محیطی سرور (<code>WORKFLOW_AUTOCLOSE=1</code>): <strong>${autoClose.envEnabled ? 'روشن' : 'خاموش (پیش‌فرض امن)'}</strong></div>
            <label class="toolbar gap-xs small">
              <input type="checkbox" id="wf-ac-enabled" ${autoClose.enabled ? 'checked' : ''} />
              <span>فعال‌بودن قانون بستن خودکار (در صورت روشن‌شدن کلید سرور)</span>
            </label>
            <div class="form-grid-2">
              <div class="field">
                <label for="wf-ac-scope">محدوده سفارش‌های مشمول</label>
                <select class="select" id="wf-ac-scope">
                  ${Object.entries(AUTOCLOSE_SCOPE_LABELS).map(([k, lbl]) => `<option value="${esc(k)}" ${autoClose.scope === k ? 'selected' : ''}>${esc(lbl)}</option>`).join('')}
                </select>
              </div>
              <div class="field">
                <label for="wf-ac-days">تعداد روز پس از ارسال</label>
                <input class="input ltr" type="text" inputmode="numeric" data-numeric="int" data-min="1" data-max="90" id="wf-ac-days" value="${esc(autoClose.days)}" />
              </div>
              <div class="field">
                <label for="wf-ac-since">تاریخ شروع (فقط برای حالت «تاریخ دلخواه» — شمسی)</label>
                <input class="input ltr" data-jalali-date id="wf-ac-since" value="${esc(autoClose.sinceDate || '')}" placeholder="مثلاً 1405/01/01" />
              </div>
            </div>
          </div>

          <div class="wf-v2-card stack gap-xs">
            <strong>🔔 یادآوری‌ها و ساعات سکوت</strong>
            <div class="wf-v2-grid-2">
              <div class="field"><label for="wf-rem-app">فاصله یادآوری داخل برنامه (دقیقه)</label><input class="input ltr" type="text" inputmode="numeric" data-numeric="int" data-min="5" data-max="240" id="wf-rem-app" value="${esc(reminders.appIntervalMinutes)}" /></div>
              <div class="field"><label for="wf-rem-bale">فاصله یادآوری بله (دقیقه)</label><input class="input ltr" type="text" inputmode="numeric" data-numeric="int" data-min="10" data-max="720" id="wf-rem-bale" value="${esc(reminders.baleIntervalMinutes)}" /></div>
              <div class="field"><label for="wf-rem-qs">شروع ساعت سکوت (تهران)</label><input class="input ltr" type="text" inputmode="numeric" data-numeric="int" data-min="0" data-max="23" id="wf-rem-qs" value="${esc(reminders.quietStartHour)}" /></div>
              <div class="field"><label for="wf-rem-qe">پایان ساعت سکوت (تهران)</label><input class="input ltr" type="text" inputmode="numeric" data-numeric="int" data-min="0" data-max="23" id="wf-rem-qe" value="${esc(reminders.quietEndHour)}" /></div>
            </div>
          </div>

          <div class="wf-v2-card stack gap-xs">
            <strong>🔐 ماتریس دسترسی مراحل (قابل ویرایش برای مدیر)</strong>
            <p class="small muted">به‌صورت پیش‌فرض هر کارمند به مرحله نقش خودش وصل است و می‌توانید هر خانه را تغییر دهید.</p>
            <div class="wf-access-scroll">
              <table class="wf-access-matrix">
                <thead>
                  <tr>
                    <th>کاربر (نقش)</th>
                    ${stageKeys.map((k) => `<th>${esc((STAGE_ACCESS_LABELS[k] || k).replace(/^مرحله \S+: /, ''))}</th>`).join('')}
                  </tr>
                </thead>
                <tbody>
                  ${teamUsers.length ? teamUsers.map((u) => {
                    const uid = u.id || u.uid || u.email;
                    const assigned = Array.isArray(stageAccess[uid]) ? stageAccess[uid] : defaultForRole(u.role);
                    const lockedAdmin = String(u.role || '').toLowerCase() === 'admin';
                    return `
                      <tr data-sa-uid="${esc(uid)}">
                        <td>${esc(u.name || u.email)} <span class="small muted">(${esc(ROLE_LABELS_FA[u.role] || u.role)})</span></td>
                        ${stageKeys.map((k) => `
                          <td><input type="checkbox" data-sa-key="${esc(k)}" ${assigned.includes(k) || lockedAdmin ? 'checked' : ''} ${lockedAdmin ? 'disabled' : ''} /></td>
                        `).join('')}
                      </tr>
                    `;
                  }).join('') : '<tr><td colspan="7" class="muted">کاربر فعالی از سرور دریافت نشد.</td></tr>'}
                </tbody>
              </table>
            </div>
          </div>
        ` : ''}

        <div class="toolbar justify-end">
          <button type="submit" class="wf-v2-btn-leather">💾 ذخیره تنظیمات</button>
        </div>
      </form>
    `,
    onMount(body, close) {
      body.querySelector('#wf-sla-form')?.addEventListener('submit', async (e) => {
        e.preventDefault();
        const nextSla = {};
        for (const k of Object.keys(SLA_LABELS)) {
          nextSla[k] = parseAmount(body.querySelector(`#wf-sla-${k}`)?.value) || DEFAULT_SLA_CONFIG[k];
        }
        const payload = { sla: nextSla };
        if (isAdmin) {
          payload.autoClose = {
            enabled: Boolean(body.querySelector('#wf-ac-enabled')?.checked),
            scope: body.querySelector('#wf-ac-scope')?.value || 'current_year',
            days: parseAmount(body.querySelector('#wf-ac-days')?.value) || 7,
            sinceDate: body.querySelector('#wf-ac-since')?.value?.trim() || '',
          };
          const qsRaw = body.querySelector('#wf-rem-qs')?.value;
          const qeRaw = body.querySelector('#wf-rem-qe')?.value;
          payload.reminders = {
            appIntervalMinutes: parseAmount(body.querySelector('#wf-rem-app')?.value) || 10,
            baleIntervalMinutes: parseAmount(body.querySelector('#wf-rem-bale')?.value) || 60,
            quietStartHour: qsRaw !== '' && qsRaw != null ? parseAmount(qsRaw) : 22,
            quietEndHour: qeRaw !== '' && qeRaw != null ? parseAmount(qeRaw) : 8,
          };
          const nextAccess = { ...stageAccess };
          body.querySelectorAll('tr[data-sa-uid]').forEach((row) => {
            const uid = row.dataset.saUid;
            const checked = [];
            row.querySelectorAll('input[data-sa-key]:checked').forEach((ch) => checked.push(ch.dataset.saKey));
            if (uid && !row.querySelector('input[data-sa-key]')?.disabled) {
              nextAccess[uid] = checked;
            }
          });
          payload.stageAccess = nextAccess;
        }
        showBusy('در حال ذخیره...');
        try {
          const res = await workflowApi.saveSettings(payload);
          if (!res.ok) return showToast(res.data?.error || 'ذخیره تنظیمات ناموفق بود.', 'bad');
          showToast('تنظیمات گردش‌کار ذخیره شد ✔', 'ok');
          close();
          onSaved?.(res.data.sla);
        } finally {
          hideBusy();
        }
      });
    },
  });
}
