/*
 * Service worker de School ERP.
 *
 * - Les réponses de l'API (/api/*) ne sont JAMAIS mises en cache : aucune
 *   donnée d'école ne reste sur l'appareil par ce biais.
 * - Fichiers de l'application (/_next/static, versionnés) : cache d'abord.
 * - Pages : réseau d'abord ; hors ligne, la dernière version de la page
 *   (une coquille sans données : les données viennent de l'API), sinon la
 *   page « Saisie hors ligne », préchargée à l'installation.
 */
const VERSION = 'v1';
const STATIC = `erp-static-${VERSION}`;
const PAGES = `erp-pages-${VERSION}`;
const OFFLINE_URL = '/hors-ligne';
const SHELL = ['/icon.svg', '/icon-192.png', '/icon-512.png', '/manifest.webmanifest'];

async function precache() {
  const statics = await caches.open(STATIC);
  await Promise.all(SHELL.map((u) => statics.add(u).catch(() => undefined)));
  const res = await fetch(OFFLINE_URL, { cache: 'no-store', credentials: 'same-origin' });
  if (!res.ok) return;
  await (await caches.open(PAGES)).put(OFFLINE_URL, res.clone());
  // Scripts et styles de la page hors ligne, pour qu'elle fonctionne sans réseau.
  const html = await res.text();
  const assets = [...new Set(html.match(/\/_next\/static\/[^"'\s\\)]+/g) || [])];
  await Promise.all(assets.map((a) => statics.add(a).catch(() => undefined)));
}

self.addEventListener('install', (event) => {
  event.waitUntil(precache().then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    for (const k of await caches.keys()) if (k !== STATIC && k !== PAGES) await caches.delete(k);
    await self.clients.claim();
  })());
});

async function cacheFirst(request) {
  const hit = await caches.match(request, { cacheName: STATIC });
  if (hit) return hit;
  const res = await fetch(request);
  if (res.ok) (await caches.open(STATIC)).put(request, res.clone());
  return res;
}

async function networkFirst(request, key, fallback) {
  try {
    const res = await fetch(request);
    if (res.ok && res.type === 'basic' && !res.redirected) (await caches.open(PAGES)).put(key, res.clone());
    return res;
  } catch {
    const hit = await caches.match(key, { cacheName: PAGES, ignoreVary: true });
    if (hit) return hit;
    if (fallback) {
      const off = await caches.match(fallback, { cacheName: PAGES });
      if (off) return off;
    }
    return Response.error();
  }
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith('/api/')) return; // jamais de cache pour l'API
  if (url.pathname === '/sw.js' || url.pathname.startsWith('/verifier/')) return;
  if (url.pathname.startsWith('/_next/static/')) {
    event.respondWith(cacheFirst(request));
    return;
  }
  if (request.mode === 'navigate') {
    event.respondWith(networkFirst(request, url.pathname, OFFLINE_URL));
    return;
  }
  // Données de navigation de Next.js (RSC) et autres fichiers publics.
  const rsc = request.headers.get('RSC') === '1' || url.searchParams.has('_rsc');
  event.respondWith(networkFirst(request, rsc ? `${url.pathname}?rsc` : url.pathname + url.search, null));
});
