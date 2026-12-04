export async function resetApp() {
  // Offline: clearing the saved app would leave nothing to open until there's internet again.
  if (typeof navigator !== "undefined" && navigator.onLine === false) {
    window.location.reload();
    return;
  }
  try {
    if ("serviceWorker" in navigator) {
      const registrations = await navigator.serviceWorker.getRegistrations();
      await Promise.all(registrations.map((registration) => registration.unregister()));
    }
    if ("caches" in window) {
      const keys = await caches.keys();
      await Promise.all(keys.map((key) => caches.delete(key)));
    }
    window.localStorage.removeItem("cora-sw-build");
  } catch {
    // Reload even if a cache API is blocked.
  }
  window.location.reload();
}
