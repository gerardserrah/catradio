const SCOPE_PATH = new URL(self.registration.scope).pathname; // "/" o "/dev/"
const IS_DEV = SCOPE_PATH !== "/";
const APP_SHELL_CACHE = (IS_DEV ? "catradio-dev-shell-" : "catradio-shell-") + "v8";
const SHELL_PREFIX = IS_DEV ? "catradio-dev-shell-" : "catradio-shell-";
const THUMBS_CACHE = "catradio-thumbs-v1";
const SHELL_INDEX = SCOPE_PATH + "index.html";

const APP_SHELL_URLS = [
  SCOPE_PATH,
  SHELL_INDEX,
  SCOPE_PATH + "manifest.json",
  "/icona-catradio.png",
  "/icona-catradio-dark.png",
  "/splash-dark.png",
  "/fonts/Bw3Cat-Regular.woff",
  "/fonts/Bw3Cat-Bold.woff",
  "/fonts/Bw3Cat-Black.woff",
  "/fonts/Bw3Cat-Medium.woff",
  "/logos/catradio.svg",
  "/logos/catradio-horizontal.svg",
  "/logos/exclusiudigital.svg",
  "/logos/info.svg",
  "/logos/info-home.svg",
  "/logos/icat.svg",
  "/logos/catmus.svg"
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(APP_SHELL_CACHE)
      .then((cache) => Promise.allSettled(APP_SHELL_URLS.map((u) => cache.add(u))))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(
        keys
          .filter((k) => k.startsWith(SHELL_PREFIX) && k !== APP_SHELL_CACHE)
          .map((k) => caches.delete(k))
      ))
      .then(() => self.clients.claim())
  );
});

function isExternalThumbRequest(req, url) {
  if (!/(^|\.)(3cat\.cat|ccma\.cat)$/i.test(url.hostname)) return false;
  return req.destination === "image" || /\.(jpe?g|png|webp|gif|svg)(\?|$)/i.test(url.pathname);
}

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);

  // Miniatures externes de 3Cat/CCMA: Cache-First per mostrar-les també sense connexió
  if (url.origin !== self.location.origin) {
    if (isExternalThumbRequest(req, url)) {
      event.respondWith(
        caches.open(THUMBS_CACHE).then((cache) =>
          cache.match(req, { ignoreVary: true }).then((cached) => {
            if (cached) return cached;
            return fetch(req).then((resp) => {
              if (resp && (resp.ok || resp.type === "opaque")) {
                cache.put(req, resp.clone()).catch(() => {});
              }
              return resp;
            });
          })
        )
      );
    }
    return;
  }

  // El SW de producció no toca res de /dev
  if (!IS_DEV && (url.pathname === "/dev" || url.pathname.startsWith("/dev/"))) return;

  // Mai interceptem les APIs pròpies
  if (url.pathname.startsWith("/api/")) return;

  // Navegació principal (index.html): Network-First amb timeout de 2.5s (mode túnel/metro) i fallback offline a caché
  if (req.mode === "navigate" || url.pathname === SCOPE_PATH || url.pathname === SHELL_INDEX) {
    event.respondWith((async () => {
      const cache = await caches.open(APP_SHELL_CACHE);
      const cachedResp = (await cache.match(SHELL_INDEX)) || (await cache.match(SCOPE_PATH));
      const netPromise = fetch(req)
        .then((resp) => {
          if (resp && resp.ok) {
            const copy = resp.clone();
            cache.put(SCOPE_PATH, copy.clone()).catch(() => {});
            cache.put(SHELL_INDEX, copy).catch(() => {});
          }
          return resp;
        })
        .catch(() => null);

      if (!cachedResp) {
        const net = await netPromise;
        return net || new Response("Sense connexió", { status: 503 });
      }

      // Si la xarxa no respon en 2.5 segons (connexió molt lenta o "lie-fi"), servim la caché a l'instant
      const timeoutPromise = new Promise((resolve) => setTimeout(() => resolve("TIMEOUT"), 2500));
      const winner = await Promise.race([netPromise, timeoutPromise]);
      if (winner && winner !== "TIMEOUT" && winner.ok) {
        return winner;
      }
      return cachedResp;
    })());
    return;
  }

  // Recursos estàtics locals (fonts 3Cat, logos, icones, manifest): Cache-First
  event.respondWith(
    caches.match(req).then((cached) => {
      const net = fetch(req)
        .then((resp) => {
          if (resp && resp.ok) {
            const copy = resp.clone();
            caches.open(APP_SHELL_CACHE).then((c) => c.put(req, copy).catch(() => {}));
          }
          return resp;
        })
        .catch(() => cached);
      return cached || net;
    })
  );
});
