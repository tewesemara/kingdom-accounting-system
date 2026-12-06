// Service worker KAS (cache v4, versi 0.18: beranda baru dan folder unduhan): aplikasi bisa dipasang dan tampilannya terbuka cepat.
// Hanya file KAS sendiri yang disimpan; permintaan ke Supabase (data akuntansi) selalu langsung ke server.
const CACHE = 'kas-shell-v4'
const SHELL = ['./', './manifest.webmanifest', './icons/kas-icon-192-v2.png', './icons/kas-icon-512-v2.png', './apple-touch-icon-v2.png']

self.addEventListener('install', event => {
  event.waitUntil(caches.open(CACHE).then(cache => cache.addAll(SHELL)).then(() => self.skipWaiting()))
})

self.addEventListener('activate', event => {
  event.waitUntil(caches.keys()
    .then(keys => Promise.all(keys.filter(key => key !== CACHE).map(key => caches.delete(key))))
    .then(() => self.clients.claim()))
})

self.addEventListener('fetch', event => {
  const request = event.request
  const url = new URL(request.url)
  if (request.method !== 'GET' || url.origin !== self.location.origin) return
  // File unduhan (pemasang Windows, PDF) diambil langsung dari server dan tidak disimpan di cache.
  if (url.pathname.includes('/unduh/')) return
  if (request.mode === 'navigate') {
    // Halaman: selalu coba versi terbaru dari server; tanpa sinyal pakai salinan terakhir.
    event.respondWith(fetch(request).then(response => {
      // Hanya halaman HTML yang disimpan sebagai salinan beranda untuk dibuka tanpa sinyal.
      if (response.ok && (response.headers.get('content-type') || '').includes('text/html')) {
        const copy = response.clone()
        caches.open(CACHE).then(cache => cache.put('./', copy))
      }
      return response
    }).catch(() => caches.match('./')))
    return
  }
  if (url.pathname.includes('/assets/')) {
    // File build bernama hash tidak pernah berubah isinya: ambil dari cache bila ada.
    event.respondWith(caches.match(request).then(hit => hit || fetch(request).then(response => {
      if (response.ok) { const copy = response.clone(); caches.open(CACHE).then(cache => cache.put(request, copy)) }
      return response
    })))
    return
  }
  event.respondWith(fetch(request).catch(() => caches.match(request)))
})
