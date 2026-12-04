const SHELL = "outreach-shell-__BUILD_ID__";

const PRECACHE = [
  "/offline",
  "/icons/icon-192.png",
  "/icons/icon-512.png",
  "/icons/apple-touch-icon.png",
  "/manifest.webmanifest",
  "/brand/cora-logo.png",
  "/brand/cora-connect-logo.png",
];

// Offline mode: how long a page may take before the saved copy is shown instead (weak rural signal).
const NAV_TIMEOUT_MS = 15000;
const ASSET = /\/_next\/static\/[^"'\s)\\<>]+/g;
const LAZY = /static\/chunks\/[\w.-]+\.(?:js|css)/g;

/** Cache the offline page and every script, style and font it needs, so it opens with no connection. */
async function precacheOfflineApp(cache) {
  const response = await fetch("/offline", { cache: "no-store", credentials: "same-origin" });
  if (!response.ok) return;
  const html = await response.clone().text();
  await cache.put("/offline", response);
  // Scripts load more chunks on demand (map, dialogs) as "static/chunks/…" strings; follow them too.
  const seen = new Set();
  let queue = [...new Set(html.match(ASSET) || [])];
  while (queue.length && seen.size < 400) {
    const batch = queue.filter((url) => !seen.has(url));
    queue = [];
    batch.forEach((url) => seen.add(url));
    await Promise.all(
      batch.map(async (url) => {
        try {
          const response = await fetch(url);
          if (!response.ok) return;
          await cache.put(url, response.clone());
          if (!url.endsWith(".js")) return;
          const text = await response.text();
          for (const match of text.match(LAZY) || []) {
            const next = `/_next/${match}`;
            if (!seen.has(next)) queue.push(next);
          }
        } catch {
          // Skip one missing chunk; the rest still works.
        }
      }),
    );
  }
  const css = [...seen].filter((url) => url.endsWith(".css"));
  for (const url of css) {
    const hit = await cache.match(url);
    if (!hit) continue;
    const text = await hit.text();
    const fonts = [...text.matchAll(/url\(\s*['"]?([^'")]+)['"]?\s*\)/g)]
      .map((match) => {
        try {
          return new URL(match[1], self.location.origin + url).pathname;
        } catch {
          return "";
        }
      })
      .filter((path) => path.startsWith("/_next/static/"));
    await Promise.all(fonts.map((font) => cache.add(font).catch(() => undefined)));
  }
}

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(SHELL)
      .then((cache) =>
        Promise.all(PRECACHE.map((url) => cache.add(url).catch(() => undefined))).then(() => precacheOfflineApp(cache).catch(() => undefined)),
      )
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((key) => key !== SHELL).map((key) => caches.delete(key))))
      .then(() => self.clients.claim()),
  );
});

function isStaticAsset(url) {
  return (
    url.pathname.startsWith("/_next/static/") ||
    url.pathname.startsWith("/icons/") ||
    url.pathname.startsWith("/brand/") ||
    url.pathname === "/icon.svg" ||
    url.pathname === "/manifest.webmanifest"
  );
}

self.addEventListener("message", (event) => {
  const data = event.data;
  if (data && typeof data === "object" && data.type === "SKIP_WAITING") {
    self.skipWaiting();
    return;
  }
  if (data !== "reset") return;
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.map((key) => caches.delete(key))))
      .then(() => self.registration.unregister()),
  );
});

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET") return;
  if (request.headers.get("authorization")) return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith("/auth/")) return;
  if (url.searchParams.has("_rsc") || request.headers.has("RSC") || request.headers.has("Next-Router-Prefetch")) return;

  if (request.mode === "navigate") {
    event.respondWith(
      new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error("timeout")), NAV_TIMEOUT_MS);
        fetch(request, { cache: "no-store" }).then(
          (response) => {
            clearTimeout(timer);
            resolve(response);
          },
          (error) => {
            clearTimeout(timer);
            reject(error);
          },
        );
      }).catch(async () => {
        // No connection: open the saved copy of the app, which shows the data kept on this device.
        const cache = await caches.open(SHELL);
        const saved = await cache.match("/offline", { ignoreSearch: true });
        if (!saved) return new Response("You're offline. Open Cora Connect once with internet so it can save your contacts.", { status: 503, headers: { "Content-Type": "text/plain; charset=utf-8" } });
        if (url.pathname === "/offline") return saved;
        return Response.redirect(new URL(`/offline?to=${encodeURIComponent(url.pathname + url.search)}`, self.location.origin).href, 302);
      }),
    );
    return;
  }

  if (!isStaticAsset(url)) return;

  event.respondWith(
    caches.open(SHELL).then(async (cache) => {
      const cached = await cache.match(request);
      const fresh = fetch(request)
        .then((response) => {
          if (response.ok) cache.put(request, response.clone());
          return response;
        })
        .catch(() => cached);
      return cached || fresh;
    }),
  );
});
