const SHELL = "outreach-shell-__BUILD_ID__";

const PRECACHE = [
  "/offline",
  "/icons/icon-192.png",
  "/icons/icon-512.png",
  "/icons/apple-touch-icon.png",
  "/manifest.webmanifest",
  "/brand/cora-logo.png",
  "/brand/cora-connect-logo.png",
  "/770-bg-mobile.webp",
  "/770-bg.webp",
];

// Offline mode: how long a page may take before the saved copy is shown instead (weak rural signal).
// Long enough that a slow server answer on good internet is never mistaken for "no signal"
// (10 s used to send people with fast internet to the offline copy).
const NAV_TIMEOUT_MS = 25000;
// In-app page changes (Next.js RSC requests): a bit longer, then the browser falls back to a full page load (and so to the saved copy).
const RSC_TIMEOUT_MS = 30000;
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
      .then(async (cache) => {
        await Promise.all(PRECACHE.map((url) => cache.add(url).catch(() => undefined)));
        await precacheOfflineApp(cache);
        // Don't take over until this version's offline copy is complete; otherwise keep the old one working.
        if (!(await cache.match("/offline"))) throw new Error("Offline copy incomplete");
      })
      .then(() => self.skipWaiting()),
  );
});

// The version before this one is kept too, so a page still open from it can load its chunks offline.
const META = "cora-sw-meta";

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      const meta = await caches.open(META);
      const last = await meta.match("/__active");
      const previous = last ? await last.text() : "";
      const keep = new Set([SHELL, META, previous]);
      const keys = await caches.keys();
      await Promise.all(keys.filter((key) => !keep.has(key)).map((key) => caches.delete(key)));
      await meta.put("/__active", new Response(SHELL));
      // Start page requests while the worker wakes up, so it adds no delay to opening a page.
      if (self.registration.navigationPreload) await self.registration.navigationPreload.enable().catch(() => undefined);
      await self.clients.claim();
    })(),
  );
});

/** A friendly page when even the saved copy is missing (the phone cleared it). */
function missingCopyPage() {
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover"><title>Cora Connect</title>
<style>body{font-family:-apple-system,system-ui,sans-serif;background:#f3efe8;color:#12110f;margin:0;display:flex;min-height:100vh;align-items:center;justify-content:center;padding:24px}main{max-width:420px;background:#fff;border-radius:24px;padding:28px}h1{font-size:24px;margin:0 0 8px}p{color:#555;font-size:15px;line-height:1.45}button{margin-top:12px;height:44px;border:0;border-radius:22px;padding:0 20px;background:#0f766e;color:#fff;font-size:15px}</style></head>
<body><main><h1>You're offline</h1><p>Cora Connect's saved copy isn't on this device right now (the phone may have cleared it to free up space). Visits waiting to sync are kept separately.</p><p>Open Cora Connect once with internet and it saves everything again.</p><button onclick="location.reload()">Try again</button></main></body></html>`;
  return new Response(html, { status: 503, headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" } });
}

/** Network, but give up after NAV_TIMEOUT_MS so weak signal falls back to the saved copy. */
function fetchWithTimeout(request, ms) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("timeout")), ms);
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
  });
}

function withTimeout(promise, ms) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("timeout")), ms);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error) => {
        clearTimeout(timer);
        reject(error);
      },
    );
  });
}

function isStaticAsset(url) {
  return (
    url.pathname.startsWith("/_next/static/") ||
    url.pathname.startsWith("/icons/") ||
    url.pathname.startsWith("/brand/") ||
    url.pathname.startsWith("/770-bg") ||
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
  if (request.headers.has("Next-Router-Prefetch")) return;
  if (url.searchParams.has("_rsc") || request.headers.has("RSC")) {
    // Weak signal: don't let an in-app page change hang forever.
    event.respondWith(fetchWithTimeout(request, RSC_TIMEOUT_MS).catch(() => Response.error()));
    return;
  }

  if (request.mode === "navigate") {
    if (url.pathname.startsWith("/api/")) return;
    if (url.pathname === "/offline") {
      // The saved copy is fixed per version: open it straight away, no waiting on a weak connection.
      event.respondWith(
        caches.open(SHELL).then((cache) => cache.match("/offline", { ignoreSearch: true })).then((hit) => hit || fetchWithTimeout(request, NAV_TIMEOUT_MS)).catch(async () => (await caches.match("/offline", { ignoreSearch: true })) || missingCopyPage()),
      );
      return;
    }
    const preloaded = event.preloadResponse ? Promise.resolve(event.preloadResponse).catch(() => undefined) : Promise.resolve(undefined);
    event.respondWith(
      withTimeout(preloaded, NAV_TIMEOUT_MS).then((response) => response || fetchWithTimeout(request, NAV_TIMEOUT_MS)).catch(async () => {
        // No connection (or it timed out): open the saved copy of the app, which shows the data kept on this device.
        const current = await caches.open(SHELL);
        const saved = (await current.match("/offline", { ignoreSearch: true })) || (await caches.match("/offline", { ignoreSearch: true }));
        if (!saved) return missingCopyPage();
        if (url.pathname === "/offline") return saved;
        return Response.redirect(new URL(`/offline?to=${encodeURIComponent(url.pathname + url.search)}`, self.location.origin).href, 302);
      }),
    );
    return;
  }

  if (!isStaticAsset(url)) return;

  // Chunks are content-hashed: any version's cached copy is the right file.
  event.respondWith(
    caches.open(SHELL).then((current) => current.match(request)).then((hit) => hit || caches.match(request)).then((cached) => {
      if (cached) return cached;
      return fetch(request).then((response) => {
        if (response.ok) {
          const copy = response.clone();
          caches.open(SHELL).then((cache) => cache.put(request, copy)).catch(() => undefined);
        }
        return response;
      });
    }),
  );
});
