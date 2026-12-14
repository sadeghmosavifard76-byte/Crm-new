/**
 * شیت پایینی فشرده و پین‌پذیر «بیشتر» (۳ ستونه + پرکاربردها + گروه‌های آکاردئونی)
 * و بنر هشدارهای فوری — بارگذاری تنبل (Lazy) برای حفظ حجم جاوااسکریپت شروع برنامه زیر ۱۸۰KB
 */
import { esc, hasPermission } from '../core/security.js';
import { faNumber } from '../core/jalali.js';
import { openDialog, showToast } from './feedback.js';

const MORE_PINS_KEY = 'emperor_more_pins_v1';
export const DEFAULT_MORE_PINS = ['phone-lookup', 'accounting', 'customers', 'import-receipt', 'analytics'];

export function loadMorePins() {
  try {
    const raw = window.localStorage.getItem(MORE_PINS_KEY);
    if (!raw) return [...DEFAULT_MORE_PINS];
    const arr = JSON.parse(raw);
    return Array.isArray(arr) ? arr.filter((x) => typeof x === 'string') : [...DEFAULT_MORE_PINS];
  } catch {
    return [...DEFAULT_MORE_PINS];
  }
}

export function saveMorePins(pins) {
  try {
    window.localStorage.setItem(MORE_PINS_KEY, JSON.stringify(pins));
  } catch {
    // ignore storage errors
  }
}

export function renderMobileMoreSheet(
  {
    catalog,
    groups,
    dialPerms,
    store,
    ctx,
    navigate,
    currentRoute = '',
    gridClass = 'old-menu-grid',
    headClass = 'old-cat-head',
  },
  editMode = false
) {
  const role = store.getRoleState();
  const visible = (catalog || []).filter((it) => it.ok);
  const pins = loadMorePins();
  const pinSet = new Set(pins);
  const byKey = new Map(visible.map((it) => [it.key, it]));
  const favItems = pins.map((k) => byKey.get(k)).filter(Boolean);
  const groupList =
    Array.isArray(groups) && groups.length
      ? groups
      : [
          { key: 'orders', icon: '📦', title: 'سفارش‌ها و ارسال' },
          { key: 'customers', icon: '👥', title: 'مشتری‌ها' },
          { key: 'finance', icon: '🧮', title: 'مالی' },
          { key: 'settings', icon: '⚙️', title: 'تنظیمات، سرور و پشتیبان' },
        ];

  const tileBtn = (it, inFav = false) => {
    const pinned = pinSet.has(it.key);
    const isCurrent = Boolean(currentRoute && it.route && it.route === currentRoute);
    const icTone = it.grp ? `ic-${esc(it.grp)}` : 'ic-settings';
    const badgeHtml =
      !editMode && Number(it.badge) > 0
        ? `<span class="old-menu-badge">${Number(it.badge) > 99 ? '۹۹+' : faNumber(Number(it.badge))}</span>`
        : '';

    if (editMode) {
      return `
        <button type="button" class="old-menu-tile is-edit-tile ${pinned ? 'is-pinned' : ''}" data-pin-toggle="${esc(it.key)}" aria-pressed="${pinned ? 'true' : 'false'}">
          <span class="more-pin-mark" aria-hidden="true">${pinned ? '⭐' : '＋'}</span>
          <span class="old-menu-ic ${icTone}" aria-hidden="true">${it.icon}</span>
          <span class="old-menu-lbl">${esc(it.title)}</span>
        </button>
      `;
    }
    return `
      <button type="button" class="old-menu-tile ${inFav ? 'is-fav-tile' : ''} ${isCurrent ? 'is-current-tile' : ''}" ${it.id ? `id="${it.id}"` : ''} ${it.attr || ''}>
        ${badgeHtml}
        <span class="old-menu-ic ${icTone}" aria-hidden="true">${it.icon}</span>
        <span class="old-menu-lbl">${esc(it.title)}</span>
      </button>
    `;
  };

  const renderGroup = (grpKey, icon, title, openByDefault = false) => {
    const items = visible.filter((it) => it.grp === grpKey && (editMode || !pinSet.has(it.key)));
    if (!items.length) return '';
    return `
      <details class="more-group-acc" ${openByDefault || editMode ? 'open' : ''}>
        <summary class="${headClass}">
          <span class="old-cat-gem" aria-hidden="true">◆</span>
          <span class="old-cat-ic" aria-hidden="true">${icon}</span>
          <span class="old-cat-lbl">${esc(title)}</span>
          <span class="old-cat-count">${faNumber(items.length)}</span>
          <span class="old-cat-line" aria-hidden="true"></span>
          <span class="more-acc-chev" aria-hidden="true">▾</span>
        </summary>
        <div class="${gridClass}">${items.map((it) => tileBtn(it, false)).join('')}</div>
      </details>
    `;
  };

  const reopen = (nextEdit) =>
    renderMobileMoreSheet(
      { catalog, groups: groupList, dialPerms, store, ctx, navigate, currentRoute, gridClass, headClass },
      nextEdit
    );

  const moreBtn = document.getElementById('bnav-more-btn');
  if (moreBtn) moreBtn.setAttribute('aria-expanded', 'true');

  openDialog({
    title: editMode ? '📌 چیدمان پرکاربردها' : '☰ بیشتر',
    bottomSheet: true,
    html: `
      <div class="old-menu-sheet ${editMode ? 'is-pin-edit' : ''}" data-more-sheet="1">
        <div class="more-fav-bar">
          <div class="more-fav-title"><span>⭐</span><strong>پرکاربردها</strong></div>
          <div class="more-fav-actions">
            ${
              editMode
                ? '<button type="button" class="btn btn-ghost btn-xs more-pin-reset-btn" id="more-pin-reset-btn">بازگردانی</button>'
                : ''
            }
            <button type="button" class="btn btn-ghost btn-xs more-pin-edit-btn" id="more-pin-edit-btn">
              ${editMode ? '✔ ذخیره' : '📌 سنجاق'}
            </button>
          </div>
        </div>
        ${
          editMode
            ? '<p class="small muted more-edit-hint">روی هر گزینه بزنید تا به بخش «پرکاربردها» سنجاق یا از آن جدا شود.</p>'
            : favItems.length
              ? `<div class="${gridClass} more-fav-grid">${favItems.map((it) => tileBtn(it, true)).join('')}</div>`
              : '<p class="small muted more-edit-hint">برای دسترسی سریع، با دکمه «سنجاق» گزینه‌های پرکاربرد را اینجا بگذارید.</p>'
        }
        ${groupList.map((g, idx) => renderGroup(g.key, g.icon, g.title, idx === 0 && !favItems.length)).join('')}
      </div>
    `,
    onMount(body, close) {
      body.querySelector('#more-pin-edit-btn')?.addEventListener('click', () => {
        reopen(!editMode);
      });
      body.querySelector('#more-pin-reset-btn')?.addEventListener('click', () => {
        saveMorePins([...DEFAULT_MORE_PINS]);
        showToast('چیدمان پرکاربردها به حالت پیش‌فرض برگشت.', 'ok');
        reopen(true);
      });
      if (editMode) {
        body.querySelectorAll('[data-pin-toggle]').forEach((btn) => {
          btn.addEventListener('click', () => {
            const key = btn.dataset.pinToggle;
            const cur = loadMorePins();
            const idx = cur.indexOf(key);
            if (idx >= 0) cur.splice(idx, 1);
            else cur.push(key);
            saveMorePins(cur);
            reopen(true);
          });
        });
        return;
      }
      body.querySelectorAll('[data-more-dial]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const act = btn.dataset.moreDial;
          close();
          if (dialPerms?.[act] && !hasPermission(role, dialPerms[act])) {
            showToast('سطح دسترسی فعلی اجازه این عملیات را ندارد.', 'warn');
            return;
          }
          if (act === 'phone-lookup') ctx.actions.openPhoneLookup();
          else if (act === 'new-order') ctx.actions.openOrderForm();
          else if (act === 'import-excel') ctx.actions.openExcelImport();
          else if (act === 'new-call') ctx.actions.openCallForm();
          else if (act === 'import-receipt') ctx.actions.openReceiptImport();
          else if (act === 'bulk-msg') ctx.actions.openBulkMessaging();
          else if (act === 'support-chat') ctx.actions.openSupportChat();
          else if (act === 'team-chat') ctx.actions.openTeamChat();
        });
      });
      body.querySelectorAll('[data-more-go]').forEach((btn) => {
        btn.addEventListener('click', () => {
          close();
          navigate(btn.dataset.moreGo);
        });
      });
      body.querySelector('#more-link-orders')?.addEventListener('click', () => {
        close();
        ctx.actions.openLinkOrdersModal();
      });
      body.querySelector('#more-notes')?.addEventListener('click', () => {
        close();
        if (!hasPermission(role, 'customers.view')) {
          showToast('سطح دسترسی فعلی اجازه مشاهده یادداشت‌ها را ندارد.', 'warn');
          return;
        }
        ctx.actions.openCustomerNotes?.();
      });
      body.querySelector('#more-flagged')?.addEventListener('click', () => {
        close();
        if (!hasPermission(role, 'orders.view')) {
          showToast('سطح دسترسی فعلی اجازه مشاهده سفارش‌ها را ندارد.', 'warn');
          return;
        }
        ctx.actions.openOrdersFiltered?.({ onlyFlagged: true });
      });
      body.querySelector('#more-archive')?.addEventListener('click', () => {
        close();
        if (!hasPermission(role, 'o.listdel')) {
          showToast('سطح دسترسی فعلی اجازه مشاهده بایگانی را ندارد.', 'warn');
          return;
        }
        ctx.actions.openOrdersFiltered?.({ showArchived: true });
      });
      body.querySelector('#more-widget-cfg')?.addEventListener('click', () => {
        close();
        ctx.actions.openWidgetSettings('icons');
      });
      body.querySelector('#more-theme-toggle')?.addEventListener('click', () => {
        store.update((s) => {
          s.settings.theme = s.settings.theme === 'dark' ? 'light' : 'dark';
        });
        close();
      });
    },
  });
}

export function renderUrgentBannerDom({ el, cfg, counts, role, navigate, ctx, onDismiss }) {
  const chips = [];
  if (cfg.showUnshipped && counts.unshipped > 0 && hasPermission(role, 'packing.view')) {
    chips.push(`<button type="button" class="pill pill-warn" data-urg-go="packing">📦 ${faNumber(counts.unshipped)} سفارش ارسال‌نشده</button>`);
  }
  if (cfg.showMissed && counts.missed > 0 && hasPermission(role, 'crm.view')) {
    chips.push(`<button type="button" class="pill pill-bad" data-urg-queue="pbx_missed">📵 ${faNumber(counts.missed)} تماس از دست رفته</button>`);
  }
  if (cfg.showBirthdays && counts.bdays > 0 && hasPermission(role, 'crm.view')) {
    chips.push(`<button type="button" class="pill pill-gold" data-urg-queue="birthday">🎂 ${faNumber(counts.bdays)} تولد نزدیک</button>`);
  }
  if (!chips.length) {
    el.hidden = true;
    return false;
  }
  el.hidden = false;
  el.innerHTML = `
    <div class="toolbar urgent-chips">
      <strong>🔔 یادآور فوری:</strong>
      ${chips.join('')}
    </div>
    <button type="button" class="btn btn-sm" id="urg-dismiss" aria-label="بستن یادآور">بستن ✕</button>
  `;
  el.querySelectorAll('[data-urg-go]').forEach((btn) => {
    btn.addEventListener('click', () => navigate(btn.dataset.urgGo));
  });
  el.querySelectorAll('[data-urg-queue]').forEach((btn) => {
    btn.addEventListener('click', () => ctx.actions.openCrmQueueBucket(btn.dataset.urgQueue));
  });
  el.querySelector('#urg-dismiss')?.addEventListener('click', () => {
    onDismiss?.();
    el.hidden = true;
  });
  return true;
}
