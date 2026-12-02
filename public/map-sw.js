/* Service worker mapy Lublina: pliki z /map/ serwowane z trwałego cache przeglądarki (Cache Storage).
 * Po jednorazowym pobraniu mapa ładuje się natychmiast i działa bez doczytywania z sieci. */
const CACHE = "lublin-map";

self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (e) => e.waitUntil(self.clients.claim()));

self.addEventListener("fetch", (e) => {
  const url = new URL(e.request.url);
  if (url.origin !== self.location.origin || !url.pathname.startsWith("/map/")) return;
  // pobieranie mapy z ekranu "Pobierz" zapisuje do cache samo (z postępem) – przepuść do sieci
  if (url.searchParams.has("dl")) return;
  // manifest zawsze z sieci (wykrywanie nowej wersji mapy), z cache tylko offline
  if (url.pathname === "/map/manifest.json") {
    e.respondWith(fetch(e.request).catch(() => caches.open(CACHE).then((c) => c.match(url.pathname))));
    return;
  }
  e.respondWith(
    (async () => {
      const cache = await caches.open(CACHE);
      const hit = await cache.match(url.pathname);
      if (hit) return hit;
      const res = await fetch(e.request);
      if (res.ok) cache.put(url.pathname, res.clone());
      return res;
    })()
  );
});
