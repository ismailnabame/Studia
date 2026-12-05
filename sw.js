// Studia service worker: opens fast and survives weak networks.
const V = "studia-v6";
const SHELL = ["./", "index.html", "style.css?v=5", "config.js?v=5", "app.js?v=5", "manifest.webmanifest", "icon-192.png", "privacy.html", "terms.html", "support.html", "legal.css"];

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(V).then((c) => Promise.allSettled(SHELL.map((u) => c.add(u)))).then(() => self.skipWaiting()));
});
self.addEventListener("activate", (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== V).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener("fetch", (e) => {
  const req = e.request, url = new URL(req.url);
  if (req.method !== "GET" || !/^https?:$/.test(url.protocol)) return;
  if (/supabase\.co|paystack|groq/.test(url.hostname) || url.pathname.endsWith("admin.html") || url.pathname.endsWith("admin.js")) return;
  if (req.mode === "navigate") {
    e.respondWith(fetch(req).then((r) => { const c = r.clone(); caches.open(V).then((x) => x.put(req, c)); return r; }).catch(() => caches.match(req).then((r) => r || caches.match("index.html"))));
    return;
  }
  const cacheable = url.origin === location.origin || /fonts\.(googleapis|gstatic)\.com|cdn\.jsdelivr\.net|cdnjs\.cloudflare\.com/.test(url.hostname);
  if (!cacheable) return;
  e.respondWith(caches.match(req).then((hit) => {
    const net = fetch(req).then((r) => { if (r.ok || r.type === "opaque") { const c = r.clone(); caches.open(V).then((x) => x.put(req, c)); } return r; }).catch(() => hit);
    return hit || net;
  }));
});
