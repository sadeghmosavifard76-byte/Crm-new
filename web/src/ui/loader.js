/** کامپوننت مشترک لودینگ ویدیویی بدون بک‌گراند (VP9 Alpha WebM + Fallback MP4) */
import { esc } from '../core/security.js';

export const LOADER_VIDEO_WEBM_SRC = './assets/loading.webm';
export const LOADER_VIDEO_SRC = './assets/loading.mp4';
export const LOADER_POSTER_WEBP_SRC = './assets/loading-poster.webp';
export const LOADER_POSTER_SRC = './assets/loading-poster.jpg';

let _vp9AlphaCache = null;
export function supportsTransparentWebm() {
  if (_vp9AlphaCache !== null) return _vp9AlphaCache;
  try {
    if (typeof document === 'undefined') return true;
    const v = document.createElement('video');
    const can = v.canPlayType?.('video/webm; codecs="vp9"') || '';
    _vp9AlphaCache = can === 'probably' || can === 'maybe';
    return _vp9AlphaCache;
  } catch {
    return false;
  }
}

export function prefersReducedMotion() {
  try { return Boolean(globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches); } catch { return false; }
}

export function renderVideoLoaderHtml({ size = 'md', label = '', inline = false } = {}) {
  const cls = `emp-vloader is-${size}${inline ? ' is-inline' : ''}`;
  const useWebm = supportsTransparentWebm();
  const mediaCls = `emp-vloader-media${useWebm ? '' : ' is-mp4-fallback'}`;
  const media = prefersReducedMotion()
    ? `<img src="${LOADER_POSTER_WEBP_SRC}" alt="" class="${mediaCls}" decoding="async" />`
    : `<video poster="${LOADER_POSTER_WEBP_SRC}" class="${mediaCls}" muted loop playsinline autoplay preload="auto" aria-hidden="true">${
        useWebm ? `<source src="${LOADER_VIDEO_WEBM_SRC}" type="video/webm" />` : ''
      }<source src="${LOADER_VIDEO_SRC}" type="video/mp4" /></video>`;
  return `<span class="${cls}" role="status" aria-live="polite">${media}${label ? `<span class="emp-vloader-lbl">${esc(label)}</span>` : ''}</span>`;
}
