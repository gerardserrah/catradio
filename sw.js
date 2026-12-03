const APP_SHELL_CACHE = "catradio-shell-v1";
const APP_SHELL_URLS = [
  "/",
  "/index.html",
  "/manifest.json",
  "/icona-catradio.png",
  "/icona-catradio-dark.png",
  "/splash-dark.png",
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
      .then((cache) => cache.addAll(APP_SHELL_URLS).catch(() => {}))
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

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);

  // Mai interceptem APIs ni streams/fitxers externs (3Cat, CCMA, MP4, MP3, HLS)
  if (url.origin !== self.location.origin) return;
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

  // Recursos estàtics locals (logos, fonts, icones, manifest): Cache-First amb actualització en segon pla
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
