// Service Worker: App offline verfügbar machen und geteilte Dateien annehmen.
const CACHE = "belege-v5";
const DATEIEN = ["./", "index.html", "app.js?v=5", "config.js", "manifest.webmanifest", "icon-192.png", "icon-512.png",
  "https://cdnjs.cloudflare.com/ajax/libs/jspdf/2.5.1/jspdf.umd.min.js"];

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(DATEIEN)).then(() => self.skipWaiting()));
});
self.addEventListener("activate", (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE && k !== "share-inbox").map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});

self.addEventListener("fetch", (e) => {
  const url = new URL(e.request.url);
  // "Teilen mit Belege" aus WhatsApp, Mail, Dateien …
  if (e.request.method === "POST" && url.pathname.endsWith("/share")) {
    e.respondWith((async () => {
      const form = await e.request.formData();
      const c = await caches.open("share-inbox");
      let i = 0;
      for (const f of form.getAll("dateien")) {
        if (!(f instanceof File)) continue;
        await c.put(new Request("geteilt-" + Date.now() + "-" + i++), new Response(f, {
          headers: { "content-type": f.type || "application/octet-stream", "x-name": encodeURIComponent(f.name) } }));
      }
      return Response.redirect(new URL("./?share=1", self.registration.scope).href, 303);
    })());
    return;
  }
  if (e.request.method !== "GET") return;
  // Nur die App selbst cachen, API-Aufrufe (Dropbox, KI) immer live
  if (url.origin !== location.origin && !url.hostname.endsWith("cdnjs.cloudflare.com")) return;
  e.respondWith(
    fetch(e.request).then((r) => {
      if (r.ok) { const k = r.clone(); caches.open(CACHE).then((c) => c.put(e.request, k)); }
      return r;
    }).catch(() => caches.match(e.request, { ignoreSearch: true }))
  );
});
