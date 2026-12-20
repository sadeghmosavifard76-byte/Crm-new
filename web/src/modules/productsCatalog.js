/**
 * لایه کاتالوگ محصولات — ذخیره صرفاً داخل accData.productCatalog (بدون هیچ کلید سطح‌بالای جدید)
 * شامل: تاریخچه‌ی قیمت خرید/فروش carry-forward، ادغام (aliases)، غیرفعال‌سازی، ثبت لاگ ممیزی
 * و به‌روزرسانی دسته‌جمعی درصد قیمت تأمین‌کننده.
 */
import { toJalaliISO } from '../core/jalali.js';
import { accRepo, Money } from '../core/accountingEngine.js';
import {
  normalizeJalaliDate,
  normalizeProductText,
  resolveCatalogCostAtDate,
  resolveCatalogPriceAtDate,
  clearProductStatsCache,
  parseProduct,
} from './productsEngine.js';

const ACC_STORAGE_KEY = 'emperor_acc_v6';

let catalogVersion = 0;

export function getCatalogVersion() {
  return catalogVersion;
}

function makeCatalogId() {
  if (globalThis.crypto?.randomUUID) return `prod_${globalThis.crypto.randomUUID().slice(0, 12)}`;
  return `prod_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

function persistAccData(accData, auditEntry = null) {
  if (!accData || typeof accData !== 'object') return;
  if (auditEntry) {
    if (!Array.isArray(accData.audit)) accData.audit = [];
    accData.audit.unshift({
      id: `aud_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
      at: Date.now(),
      by: String(auditEntry.by || 'کاربر').slice(0, 60),
      action: auditEntry.action,
      entity: auditEntry.entity || 'productCatalog',
      entityId: String(auditEntry.entityId || ''),
      before: auditEntry.before ? JSON.parse(JSON.stringify(auditEntry.before)) : null,
      after: auditEntry.after ? JSON.parse(JSON.stringify(auditEntry.after)) : null,
    });
  }
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(ACC_STORAGE_KEY, JSON.stringify(accData));
    }
  } catch {
    // ignore storage quota errors
  }
  if (accRepo && typeof accRepo.version === 'number') {
    accRepo.version += 1;
  }
  catalogVersion += 1;
  clearProductStatsCache();
}

export function loadCatalog(accDataOverride = null) {
  const accData = accDataOverride || accRepo.getData();
  if (!accData || typeof accData !== 'object') return [];
  if (!Array.isArray(accData.productCatalog)) {
    accData.productCatalog = [];
  }
  return accData.productCatalog;
}

export function validatePriceInput(raw, { required = true, allowZero = false } = {}) {
  const str = String(raw ?? '').trim();
  if (!str) {
    if (required) return { ok: false, error: 'مبلغ را وارد کنید.' };
    return { ok: true, value: null };
  }
  const parsed = Money.parseToman(str, { allowNegative: false });
  if (!parsed.ok) return parsed;
  if (!allowZero && parsed.value <= 0) {
    return { ok: false, error: 'مبلغ باید عدد صحیح بزرگ‌تر از صفر تومان باشد.' };
  }
  return { ok: true, value: parsed.value };
}

function sortHistory(arr) {
  return [...arr].sort((a, b) => (normalizeJalaliDate(a.from) || '').localeCompare(normalizeJalaliDate(b.from) || ''));
}

export function getCostDiffPreview(item, newCost, fromDate = '') {
  const refDate = normalizeJalaliDate(fromDate) || normalizeJalaliDate(toJalaliISO());
  const prev = resolveCatalogCostAtDate(item, refDate);
  const nextVal = Money.roundMoney(newCost);
  if (!prev) {
    return { prevCost: null, prevFrom: '', nextCost: nextVal, delta: null, deltaPct: null, isBackdated: false };
  }
  const delta = nextVal - prev.cost;
  const deltaPct = prev.cost > 0 ? Math.round((delta / prev.cost) * 100) : null;
  const today = normalizeJalaliDate(toJalaliISO());
  return {
    prevCost: prev.cost,
    prevFrom: prev.from,
    nextCost: nextVal,
    delta,
    deltaPct,
    isBackdated: Boolean(refDate && today && refDate < today),
  };
}

/** ساخت یا به‌روزرسانی آیتم در کاتالوگ (بدون حذف؛ فقط غیرفعال) */
export function upsertCatalogItem(input, { actor = 'کاربر', accDataOverride = null } = {}) {
  const accData = accDataOverride || accRepo.getData();
  const catalog = loadCatalog(accData);
  const name = String(input?.name || '').trim();
  if (!name) throw new Error('نام محصول الزامی است.');

  const key = String(input?.key || '').trim()
    || (input?.code ? `code:${normalizeProductText(input.code).replace(/\s+/g, '')}` : `model:${normalizeProductText(name)}`);

  const existingIdx = catalog.findIndex((x) => (input?.id && x.id === input.id) || x.key === key);
  const before = existingIdx >= 0 ? JSON.parse(JSON.stringify(catalog[existingIdx])) : null;
  const now = Date.now();

  if (existingIdx >= 0) {
    const cur = catalog[existingIdx];
    const next = {
      ...cur,
      name,
      category: input.category ?? cur.category ?? 'کفش',
      code: input.code ?? cur.code ?? '',
      supplier: input.supplier ?? cur.supplier ?? '',
      note: input.note ?? cur.note ?? '',
      active: input.active !== undefined ? Boolean(input.active) : cur.active !== false,
      aliases: Array.isArray(input.aliases) ? [...new Set(input.aliases.map((a) => String(a).trim()).filter(Boolean))] : (cur.aliases || []),
      costHistory: Array.isArray(input.costHistory) ? sortHistory(input.costHistory) : (cur.costHistory || []),
      priceHistory: Array.isArray(input.priceHistory) ? sortHistory(input.priceHistory) : (cur.priceHistory || []),
      updatedAt: now,
      updatedBy: actor,
    };
    catalog[existingIdx] = next;
    persistAccData(accData, { by: actor, action: 'update', entity: 'productCatalog', entityId: next.id, before, after: next });
    return next;
  }

  const created = {
    id: makeCatalogId(),
    key,
    name,
    aliases: Array.isArray(input.aliases) ? [...new Set(input.aliases.map((a) => String(a).trim()).filter(Boolean))] : [],
    category: String(input.category || 'کفش').trim(),
    code: String(input.code || '').trim(),
    supplier: String(input.supplier || '').trim(),
    note: String(input.note || '').trim(),
    active: input.active !== false,
    costHistory: Array.isArray(input.costHistory) ? sortHistory(input.costHistory) : [],
    priceHistory: Array.isArray(input.priceHistory) ? sortHistory(input.priceHistory) : [],
    createdAt: now,
    updatedAt: now,
    updatedBy: actor,
  };
  catalog.push(created);
  persistAccData(accData, { by: actor, action: 'create', entity: 'productCatalog', entityId: created.id, before: null, after: created });
  return created;
}

/** افزودن ردیف جدید به تاریخچه قیمت خرید (carry-forward) */
export function addCostHistoryEntry(itemOrKey, { cost, from = '', note = '', actor = 'کاربر', accDataOverride = null } = {}) {
  const check = validatePriceInput(cost, { required: true, allowZero: false });
  if (!check.ok) throw new Error(check.error);

  const accData = accDataOverride || accRepo.getData();
  const catalog = loadCatalog(accData);
  const key = typeof itemOrKey === 'string' ? itemOrKey : itemOrKey?.key || itemOrKey?.id;
  let idx = catalog.findIndex((x) => x.id === key || x.key === key);

  if (idx < 0) {
    const inferredName = typeof itemOrKey === 'object' && itemOrKey?.name
      ? itemOrKey.name
      : String(key || '').replace(/^(model|code|generic|bag):/, '');
    const created = upsertCatalogItem({
      key: String(key || '').includes(':') ? key : `model:${normalizeProductText(inferredName)}`,
      name: inferredName || 'محصول جدید',
      category: typeof itemOrKey === 'object' ? itemOrKey.category : 'کفش',
      code: typeof itemOrKey === 'object' ? itemOrKey.code : '',
      supplier: typeof itemOrKey === 'object' ? itemOrKey.supplier : '',
    }, { actor, accDataOverride: accData });
    idx = catalog.findIndex((x) => x.id === created.id);
  }

  const target = catalog[idx];
  const fromNorm = normalizeJalaliDate(from) || normalizeJalaliDate(toJalaliISO());
  const before = JSON.parse(JSON.stringify({ costHistory: target.costHistory }));
  const prevAtDate = resolveCatalogCostAtDate(target, fromNorm);

  const nextEntry = {
    from: fromNorm,
    cost: check.value,
    by: actor,
    note: String(note || '').trim(),
    at: Date.now(),
  };

  // اگر دقیقاً در همین تاریخ ردیف ثبت شده، همان را جایگزین کن
  const hist = Array.isArray(target.costHistory) ? [...target.costHistory] : [];
  const sameDateIdx = hist.findIndex((h) => normalizeJalaliDate(h.from) === fromNorm);
  if (sameDateIdx >= 0) hist[sameDateIdx] = nextEntry;
  else hist.push(nextEntry);

  target.costHistory = sortHistory(hist);
  target.updatedAt = Date.now();
  target.updatedBy = actor;

  persistAccData(accData, {
    by: actor,
    action: 'cost_change',
    entity: 'productCatalog',
    entityId: target.id,
    before: { ...before, prevCost: prevAtDate?.cost ?? null, name: target.name },
    after: { from: fromNorm, cost: check.value, name: target.name, note: nextEntry.note },
  });
  return { item: target, entry: nextEntry, prev: prevAtDate };
}

/** افزودن ردیف جدید به تاریخچه قیمت فروش */
export function addPriceHistoryEntry(itemOrKey, { price, from = '', note = '', actor = 'کاربر', accDataOverride = null } = {}) {
  const check = validatePriceInput(price, { required: true, allowZero: false });
  if (!check.ok) throw new Error(check.error);

  const accData = accDataOverride || accRepo.getData();
  const catalog = loadCatalog(accData);
  const key = typeof itemOrKey === 'string' ? itemOrKey : itemOrKey?.key || itemOrKey?.id;
  let idx = catalog.findIndex((x) => x.id === key || x.key === key);
  if (idx < 0) {
    throw new Error('محصول در کاتالوگ پیدا نشد.');
  }

  const target = catalog[idx];
  const fromNorm = normalizeJalaliDate(from) || normalizeJalaliDate(toJalaliISO());
  const prevAtDate = resolveCatalogPriceAtDate(target, fromNorm);
  const hist = Array.isArray(target.priceHistory) ? [...target.priceHistory] : [];
  const nextEntry = { from: fromNorm, price: check.value, by: actor, note: String(note || '').trim(), at: Date.now() };
  const sameIdx = hist.findIndex((h) => normalizeJalaliDate(h.from) === fromNorm);
  if (sameIdx >= 0) hist[sameIdx] = nextEntry;
  else hist.push(nextEntry);

  target.priceHistory = sortHistory(hist);
  target.updatedAt = Date.now();
  target.updatedBy = actor;

  persistAccData(accData, {
    by: actor,
    action: 'price_change',
    entity: 'productCatalog',
    entityId: target.id,
    before: { name: target.name, prevPrice: prevAtDate?.price ?? null },
    after: { from: fromNorm, price: check.value, name: target.name },
  });
  return { item: target, entry: nextEntry, prev: prevAtDate };
}

/** ادغام چند محصول/نام در یک محصول هدف (نام‌های دیگر می‌شوند aliases) */
export function mergeCatalogItems(targetKeyOrName, sourceKeysOrNames, { actor = 'کاربر', accDataOverride = null } = {}) {
  const accData = accDataOverride || accRepo.getData();
  const catalog = loadCatalog(accData);
  const tKey = String(targetKeyOrName || '').trim();
  if (!tKey) throw new Error('محصول مقصد نامعتبر است.');

  let target = catalog.find((x) => x.id === tKey || x.key === tKey);
  if (!target) {
    const cleanName = tKey.replace(/^(model|code|generic|bag):/, '');
    target = upsertCatalogItem({
      key: tKey.includes(':') ? tKey : `model:${normalizeProductText(cleanName)}`,
      name: cleanName,
    }, { actor, accDataOverride: accData });
  }

  const aliasSet = new Set([...(target.aliases || [])]);
  const mergedNames = [];
  for (const rawSrc of sourceKeysOrNames || []) {
    const sKey = String(rawSrc || '').trim();
    if (!sKey || sKey === target.key || sKey === target.id) continue;
    const srcIdx = catalog.findIndex((x) => x.id === sKey || x.key === sKey);
    if (srcIdx >= 0) {
      const src = catalog[srcIdx];
      aliasSet.add(src.name);
      aliasSet.add(src.key);
      for (const a of src.aliases || []) aliasSet.add(a);
      mergedNames.push(src.name);
      // حذف نمی‌شود؛ فقط غیرفعال تا سابقه حفظ بماند
      src.active = false;
      src.mergedInto = target.key;
      src.updatedAt = Date.now();
      src.updatedBy = actor;
    } else {
      const cleanAlias = sKey.replace(/^(model|code|generic|bag):/, '');
      if (cleanAlias) {
        aliasSet.add(cleanAlias);
        mergedNames.push(cleanAlias);
      }
    }
  }

  const beforeAliases = [...(target.aliases || [])];
  target.aliases = [...aliasSet].filter((a) => a && normalizeProductText(a) !== normalizeProductText(target.name));
  target.updatedAt = Date.now();
  target.updatedBy = actor;

  persistAccData(accData, {
    by: actor,
    action: 'merge',
    entity: 'productCatalog',
    entityId: target.id,
    before: { name: target.name, aliases: beforeAliases },
    after: { name: target.name, merged: mergedNames, aliases: target.aliases },
  });
  return target;
}

/** غیرفعال‌سازی محصول (حذف فیزیکی ممنوع است) */
export function deactivateCatalogItem(idOrKey, { actor = 'کاربر', accDataOverride = null } = {}) {
  const accData = accDataOverride || accRepo.getData();
  const catalog = loadCatalog(accData);
  const item = catalog.find((x) => x.id === idOrKey || x.key === idOrKey);
  if (!item) return null;
  item.active = false;
  item.updatedAt = Date.now();
  item.updatedBy = actor;
  persistAccData(accData, {
    by: actor,
    action: 'deactivate',
    entity: 'productCatalog',
    entityId: item.id,
    before: { name: item.name, active: true },
    after: { name: item.name, active: false },
  });
  return item;
}

/** پیش‌نمایش تغییر درصدی دسته‌جمعی قیمت خرید برای محصولات یک تأمین‌کننده */
export function previewBulkSupplierCostPct(supplierName, pct, fromDate = '', accDataOverride = null) {
  const normSup = normalizeProductText(supplierName);
  const rate = Number(pct);
  if (!normSup || !Number.isFinite(rate) || rate === 0) return [];
  const catalog = loadCatalog(accDataOverride);
  const refDate = normalizeJalaliDate(fromDate) || normalizeJalaliDate(toJalaliISO());
  const rows = [];
  for (const item of catalog) {
    if (!item || item.active === false) continue;
    if (normalizeProductText(item.supplier || '') !== normSup) continue;
    const prev = resolveCatalogCostAtDate(item, refDate);
    if (!prev || prev.cost <= 0) continue;
    const nextCost = Math.max(1, Money.roundMoney(prev.cost * (1 + rate / 100)));
    rows.push({
      id: item.id,
      key: item.key,
      name: item.name,
      prevCost: prev.cost,
      prevFrom: prev.from,
      nextCost,
      deltaPct: Math.round(((nextCost - prev.cost) / prev.cost) * 100),
      from: refDate,
    });
  }
  return rows;
}

/** اعمال تغییر درصدی دسته‌جمعی قیمت خرید تأمین‌کننده */
export function applyBulkSupplierCostPct(supplierName, pct, fromDate = '', { actor = 'کاربر', note = '', accDataOverride = null } = {}) {
  const preview = previewBulkSupplierCostPct(supplierName, pct, fromDate, accDataOverride);
  const updated = [];
  for (const row of preview) {
    const res = addCostHistoryEntry(row.id, {
      cost: row.nextCost,
      from: row.from,
      note: note || `تغییر دسته‌جمعی ${supplierName} (${pct > 0 ? '+' : ''}${pct}٪)`,
      actor,
      accDataOverride,
    });
    updated.push(res.item);
  }
  return { count: updated.length, rows: preview };
}

/** پیشنهاد خودکار کاتالوگ اولیه از سفارش‌ها (فقط پیش‌نمایش، بدون نوشتن خودکار) */
export function buildInitialCatalogSuggestions(orders, { colorsList = [], existingCatalog = [] } = {}) {
  const existingKeys = new Set((existingCatalog || []).filter((x) => x && x.active !== false).map((x) => x.key));
  const counts = new Map();
  for (const o of orders || []) {
    if (!o || o.archived || !o.product) continue;
    const p = parseProduct(o.product, { colorsList, catalog: existingCatalog });
    if (p.kind === 'generic' || p.kind === 'unknown') continue;
    if (existingKeys.has(p.key)) continue;
    const cur = counts.get(p.key) || {
      key: p.key,
      name: p.displayName,
      code: p.code || '',
      category: p.category || 'کفش',
      supplier: o.supplier || '',
      count: 0,
    };
    cur.count += 1;
    if (!cur.supplier && o.supplier) cur.supplier = o.supplier;
    counts.set(p.key, cur);
  }
  return Array.from(counts.values()).sort((a, b) => b.count - a.count);
}
