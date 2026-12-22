import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

import {
  LOADER_VIDEO_SRC,
  LOADER_POSTER_SRC,
  renderVideoLoaderHtml,
} from '../web/src/ui/loader.js';

test('Stage 7: video loader assets exist in web/assets/ and reusable loader emits valid HTML', () => {
  assert.ok(fs.existsSync('web/assets/loading.mp4'), 'web/assets/loading.mp4 must exist');
  assert.ok(fs.existsSync('web/assets/loading-poster.jpg'), 'web/assets/loading-poster.jpg must exist');
  assert.equal(LOADER_VIDEO_SRC, './assets/loading.mp4');
  assert.equal(LOADER_POSTER_SRC, './assets/loading-poster.jpg');

  const html = renderVideoLoaderHtml({ size: 'md', label: 'در حال بارگذاری...' });
  assert.match(html, /emp-vloader is-md/);
  assert.match(html, /loading\.mp4/);
  assert.match(html, /loading-poster\.jpg/);
  assert.match(html, /muted loop playsinline autoplay/);
  assert.match(html, /در حال بارگذاری\.\.\./);

  // Verify index.html uses the loading video on splash
  const idx = fs.readFileSync('web/index.html', 'utf8');
  assert.match(idx, /loading\.mp4/);
  assert.match(idx, /loading-poster\.jpg/);
});
