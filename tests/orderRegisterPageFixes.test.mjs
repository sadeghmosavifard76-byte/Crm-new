import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const src = fs.readFileSync(path.join(ROOT, 'web/src/modules/orderRegisterPage.js'), 'utf8');
const css = fs.readFileSync(path.join(ROOT, 'web/styles/components.css'), 'utf8');

test('صفحهٔ ثبت سفارش: گزینه‌های پرداخت از PAYMENT_METHODS و مقدار غلط snapppay حذف شده', () => {
  assert.doesNotMatch(src, /snapppay/);
  assert.match(src, /Object\.entries\(PAYMENT_METHODS\)/);
});

test('صفحهٔ ثبت سفارش: رنگ، سایز و تأمین‌کننده پیش‌فرض اولین گزینه نمی‌گیرند', () => {
  assert.doesNotMatch(src, /colors\[0\]|sizes\[0\]|suppliers\[0\]/);
  assert.match(src, /optionList\(colors, ln\.color, 'رنگ'\)/);
});

test('صفحهٔ ثبت سفارش: amount ناخالص ذخیره می‌شود (جلوگیری از کسر دوبارهٔ تخفیف در حسابداری)', () => {
  assert.match(src, /amount: totals\.subtotal/);
  assert.match(src, /amountToman: totals\.subtotal/);
  assert.doesNotMatch(src, /amount: totals\.finalAmount/);
});

test('صفحهٔ ثبت سفارش: تأیید سرور پیش از موفقیت، آپلود رسید با تلاش مجدد و عدم پاک‌شدن صفحه', () => {
  assert.match(src, /confirmOnServer/);
  assert.match(src, /workflowApi\.getOrder/);
  assert.match(src, /تلاش دوباره برای آپلود رسید/);
  assert.match(src, /attempt < 3/);
  // پیام «به انبار ارسال گردید» فقط وقتی سرور تأیید کرده
  assert.match(src, /finishSuccess\(true\)/);
  assert.match(src, /finishSuccess\(false\)/);
});

test('صفحهٔ ثبت سفارش: ردیف بی‌نامِ قیمت‌دار خطا می‌دهد و قیمت صفر تأیید می‌خواهد', () => {
  assert.match(src, /unnamedPriced/);
  assert.match(src, /zeroAck/);
});

test('صفحهٔ ثبت سفارش: خروج با فرم پر تأیید می‌گیرد و فروشنده فقط برای مدیر قابل تغییر است', () => {
  assert.match(src, /window\.confirm\('اطلاعات سفارش ذخیره نشده است/);
  assert.match(src, /popstate/);
  assert.match(src, /readonly/);
});

test('صفحهٔ ثبت سفارش: طرح‌های تخفیف پلتفرم برگشته و چیدمان دوستونه مستقل از قاعدهٔ تک‌ستونه است', () => {
  assert.match(src, /listSharedDiscountPlans/);
  assert.match(src, /platformDiscountShareBp/);
  assert.match(css, /\.rg-pair\s*\{[^}]*grid-template-columns: minmax\(0, 1fr\) minmax\(0, 1fr\)/);
  assert.match(css, /\.rg-prod\s*\{[^}]*grid-template-columns: 56px minmax\(0, 1fr\) 118px/);
});
