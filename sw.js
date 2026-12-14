// 오프라인 캐시: 앱 파일만 기기에 보관. 같은 주소(앱 자신)의 파일만 다루고, 사진은 IndexedDB에 따로 있음.
const VERSION = 'photocal-v2';
const CORE = [
  './', 'index.html', 'styles.css', 'manifest.webmanifest', 'js/app.js',
  'icons/apple-touch-icon.png', 'icons/icon-192.png', 'icons/icon-512.png',
];
const LIBS = ['vendor/jszip.min.js', 'vendor/jspdf.umd.min.js', 'vendor/exifr.lite.umd.js'];
self.addEventListener('install', e => {
  e.waitUntil((async () => {
    const c = await caches.open(VERSION);
    await c.addAll(CORE);
    await Promise.allSettled(LIBS.map(u => c.add(u)));
    self.skipWaiting();
  })());
});
self.addEventListener('activate', e => {
  e.waitUntil((async () => {
    for (const k of await caches.keys()) if (k !== VERSION) await caches.delete(k);
    self.clients.claim();
  })());
});
// 캐시 먼저 보여주고 뒤에서 새 버전 받아두기 → 앱을 두 번 껐다 켜면 업데이트 반영
self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return;
  e.respondWith((async () => {
    const c = await caches.open(VERSION);
    const hit = await c.match(e.request, { ignoreSearch: true });
    const net = fetch(e.request).then(r => { if (r.ok) c.put(e.request, r.clone()); return r; }).catch(() => null);
    return hit || (await net) || new Response('오프라인', { status: 503 });
  })());
});
