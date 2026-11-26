/**
 * Service Worker — IPL Warga Vancouver Ext (PWA)
 * • Aset tampilan di-cache → aplikasi terbuka instan & tetap tampil saat sinyal hilang.
 * • Data API (script.google.com) TIDAK pernah di-cache di sini (data dikelola app.js).
 * • Naikkan VERSI setiap kali mengubah berkas frontend agar pengguna mendapat tawaran "Versi baru".
 */
const VERSI = 'ipl-pro-2.0.0';
const ASET = [
  './',
  './index.html',
  './css/style.css',
  './css/icons.css',
  './fonts/bi-subset.woff2',
  './js/config.js',
  './js/app.js',
  './js/vendor/qrcode.js',
  './manifest.webmanifest',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/favicon-32.png'
];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(VERSI).then(c => c.addAll(ASET)));
});

self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k !== VERSI && k.indexOf('ipl-') === 0).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});

self.addEventListener('message', e => { if (e.data === 'SKIP_WAITING') self.skipWaiting(); });

self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  // API Apps Script & layanan Google lain: langsung ke jaringan
  if (/(^|\.)script\.google(usercontent)?\.com$/.test(url.hostname) || /googleapis\.com$/.test(url.hostname) && url.pathname.indexOf('/css') < 0) return;

  // Halaman (navigasi): jaringan dulu agar versi terbaru tampil; cadangan dari cache saat offline
  if (req.mode === 'navigate') {
    e.respondWith(fetch(req).then(res => { const c = res.clone(); caches.open(VERSI).then(x => x.put('./index.html', c)); return res; })
      .catch(() => caches.match('./index.html')));
    return;
  }
  // Font Google & aset sendiri: cache dulu, perbarui di latar (stale-while-revalidate)
  if (url.origin === location.origin || /fonts\.(googleapis|gstatic)\.com$/.test(url.hostname)) {
    e.respondWith(caches.open(VERSI).then(cache => cache.match(req, { ignoreSearch: url.origin === location.origin }).then(hit => {
      const net = fetch(req).then(res => { if (res && (res.ok || res.type === 'opaque')) cache.put(req, res.clone()); return res; }).catch(() => hit);
      return hit || net;
    })));
  }
});
