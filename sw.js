const APP_SHELL_CACHE = "catradio-shell-v2";
const THUMBS_CACHE = "catradio-thumbs-v1";

const APP_SHELL_URLS = [
  "/",
  "/index.html",
  "/manifest.json",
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
          .filter((k) => k.startsWith("catradio-shell-") && k !== APP_SHELL_CACHE)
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

  // Mai interceptem les APIs pròpies
  if (url.pathname.startsWith("/api/")) return;

  // Navegació principal (index.html): Network-First amb fallback offline a caché
  if (req.mode === "navigate" || url.pathname === "/" || url.pathname === "/index.html") {
    event.respondWith(
      fetch(req)
        .then((resp) => {
          if (resp && resp.ok) {
            const copy = resp.clone();
            caches.open(APP_SHELL_CACHE).then((c) => {
              c.put("/", copy.clone()).catch(() => {});
              c.put("/index.html", copy).catch(() => {});
            });
          }
          return resp;
        })
        .catch(() =>
          caches.match("/index.html").then((hit) => hit || caches.match("/"))
        )
    );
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
