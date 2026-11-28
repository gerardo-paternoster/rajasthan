// Service worker: tiene app e contenuti sul dispositivo, così l'app si apre senza rete.
// Strategia: prima la copia locale. I file dell'app non si riscaricano da soli in background (GitHub Pages
// può dare per 10 minuti una copia vecchia e sovrascriverebbe quella nuova): la versione nuova la scarica
// e controlla l'app (scaricaVersione in app.js), poi la mette in questa cache.
const CACHE = 'rajasthan-v10';
const FOTO = 'rajasthan-foto';
const SHELL = [
  './',
  'index.html',
  'app.css',
  'app.js',
  'manifest.webmanifest',
  'data/tappe.json',
  'icons/icon-192.png',
  'icons/icon-512.png',
  'font/rozha.woff2',
  'font/mukta-400.woff2',
  'font/mukta-600.woff2',
  'font/mukta-700.woff2'
];

self.addEventListener('install', (e) => {
  e.waitUntil(
    caches.open(CACHE).then((c) => Promise.all(SHELL.map((f) =>
      // Indirizzo con un numero in più per saltare la cache di GitHub Pages; si salva sotto quello normale.
      fetch(f + (f.indexOf('?') < 0 ? '?' : '&') + 'sw=' + Date.now(), { cache: 'no-store' }).then((r) => { if (!r.ok) throw new Error(f); return c.put(f, r); })
    ))).then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE && k !== FOTO).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);

  // Foto delle tappe (Wikimedia Commons): prima la copia sul dispositivo, poi la rete.
  if (/(^|\.)wikimedia\.org$/.test(url.hostname)) {
    e.respondWith((async () => {
      const cache = await caches.open(FOTO);
      const cached = await cache.match(req.url);
      if (cached) return cached;
      const res = await fetch(req);
      if (res && res.ok) cache.put(req.url, res.clone());
      return res;
    })());
    return;
  }

  // Meteo e sincronizzazione con GitHub non passano mai dalla cache.
  if (url.origin !== self.location.origin) return;

  // Controllo della versione e richieste "fresche": sempre dalla rete.
  if (url.pathname.endsWith('/versione.json') || url.searchParams.has('fresco')) {
    e.respondWith(fetch(req, { cache: 'no-store' }));
    return;
  }

  e.respondWith((async () => {
    const cache = await caches.open(CACHE);
    const key = req.mode === 'navigate' ? 'index.html' : req;
    const cached = await cache.match(key, { ignoreSearch: true });
    if (cached) return cached;
    const res = await fetch(req, { cache: 'no-cache' })
      .then((r) => { if (r && r.ok) cache.put(key, r.clone()); return r; })
      .catch(() => null);
    return res || new Response('Non disponibile offline', { status: 503, headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
  })());
});
