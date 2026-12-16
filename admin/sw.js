// Admin portal's service worker: works offline + shows push notifications.
const VERSION = "topu-admin-v4";
const SHELL = [
  "./", "./index.html", "./admin.js", "./admin.css", "./manifest.webmanifest",
  "./icons/icon-180.png", "./icons/icon-192.png", "./icons/icon-512.png",
  "../shared/base.css", "../shared/trip.css", "../shared/trip.js", "../shared/nav.js", "../shared/spend.js", "../shared/spend.css", "../shared/vault.js", "../shared/vault.css", "../shared/cycle.css", "../shared/cycleview.js", "./hercycle.js", "../app/cycle.js", "../shared/core.js", "../shared/config.js", "../shared/vendor/supabase.js",
];

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(VERSION).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener("activate", (e) => {
  e.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.filter((k) => k.startsWith("topu-admin-") && k !== VERSION).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

// App files: network first (so updates show), cached copy when offline.
self.addEventListener("fetch", (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== "GET" || url.origin !== location.origin) return; // Supabase calls go straight to network
  e.respondWith(
    fetch(e.request)
      .then((res) => { const copy = res.clone(); caches.open(VERSION).then((c) => c.put(e.request, copy)); return res; })
      .catch(() => caches.match(e.request, { ignoreSearch: true }).then((r) => r || caches.match("./index.html"))),
  );
});

self.addEventListener("push", (e) => {
  let d = {};
  try { d = e.data ? e.data.json() : {}; } catch { d = { title: "Topu Admin", body: e.data?.text() }; }
  e.waitUntil(self.registration.showNotification(d.title || "Topu Admin", {
    body: d.body || "",
    tag: d.tag,
    icon: "./icons/icon-192.png",
    badge: "./icons/icon-192.png",
    data: { url: d.url || "./" },
  }));
});

self.addEventListener("notificationclick", (e) => {
  e.notification.close();
  const target = new URL(e.notification.data?.url || "./", self.registration.scope).href;
  e.waitUntil((async () => {
    const wins = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    for (const w of wins) { if ("focus" in w) { await w.navigate(target).catch(() => {}); return w.focus(); } }
    return self.clients.openWindow(target);
  })());
});
