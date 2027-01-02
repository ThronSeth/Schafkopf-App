const CACHE = "schafkopf-v25";
const ASSETS = [
  "./",
  "./index.html",
  "./styles.css",
  "./accounting.js",
  "./persistence.js",
  "./app.js?v=contextual-ux-10",
  "./firebase-config.js",
  "./firebase-store.js",
  "./manifest.webmanifest",
  "./icons/icon-192.png",
  "./icons/icon-512.png",
  "./icons/apple-touch-icon.png"
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE)
      .then((cache) => cache.addAll(ASSETS.map((asset) => new Request(asset, { cache: "reload" }))))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((key) => key !== CACHE).map((key) => caches.delete(key)))
    ).then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (event) => {
  if (event.request.method !== "GET" || new URL(event.request.url).origin !== self.location.origin) return;

  const networkResponse = fetch(event.request, { cache: "no-cache" });
  const updateCache = networkResponse.then((response) => {
    if (response.ok) {
      return caches.open(CACHE).then((cache) => cache.put(event.request, response.clone()));
    }
    return undefined;
  });
  event.waitUntil(updateCache);
  event.respondWith(
    networkResponse.catch((error) =>
      caches.match(event.request).then((cached) => {
        if (cached) return cached;
        throw error;
      })
    )
  );
});
