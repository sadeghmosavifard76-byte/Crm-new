/** کامپوننت مشترک لودینگ ویدیویی کم‌حجم (مرحله ۷) */
import { esc } from '../core/security.js';
export const LOADER_VIDEO_SRC = './assets/loading.mp4';
export const LOADER_POSTER_SRC = './assets/loading-poster.jpg';
export function prefersReducedMotion() {
  try { return Boolean(globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches); } catch { return false; }
}
export function renderVideoLoaderHtml({ size = 'md', label = '', inline = false } = {}) {
  const cls = `emp-vloader is-${size}${inline ? ' is-inline' : ''}`;
  const media = prefersReducedMotion()
    ? `<img src="${LOADER_POSTER_SRC}" alt="" class="emp-vloader-media" decoding="async" />`
    : `<video src="${LOADER_VIDEO_SRC}" poster="${LOADER_POSTER_SRC}" class="emp-vloader-media" muted loop playsinline autoplay preload="metadata" aria-hidden="true"></video>`;
  return `<span class="${cls}" role="status" aria-live="polite">${media}${label ? `<span class="emp-vloader-lbl">${esc(label)}</span>` : ''}</span>`;
}
