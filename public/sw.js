/* Chogul service worker: нужен, чтобы приложение можно было установить на главный экран,
   чтобы системные уведомления работали на Android и чтобы приходили push-уведомления,
   когда Chogul закрыт. Хранит копию приложения (на случай медленной сети), страницу «Нет интернета» и картинки эмодзи; данные всегда с сервера. */
const OFF = "ku-offline-v2";
self.addEventListener("install", (e) => {
  self.skipWaiting();
  e.waitUntil(caches.open(OFF).then((c) => c.add("/offline.html")));
});
self.addEventListener("activate", (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k.startsWith("ku-offline") && k !== OFF).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
/* только открытие страниц: если интернета нет — показываем «Нет интернета». Запросы к /api и файлы не трогаем */
/* картинки эмодзи (Google Noto) не меняются — храним на устройстве: реакции и эмодзи видны сразу, без ожидания интернета */
const EMC = "ku-emoji-v1";
async function emo(url) {
  const c = await caches.open(EMC), h = await c.match(url);
  if (h) return h;
  const r = await fetch(url, { mode: "cors", credentials: "omit" });
  if (r.ok) { try { await c.put(url, r.clone()); if (Math.random() < 0.05) { const ks = await c.keys(); if (ks.length > 500) await Promise.all(ks.slice(0, 120).map((k) => c.delete(k))); } } catch {} }
  return r;
}
/* само приложение: обычно берём свежее с сервера, но если сеть думает дольше 1,2 с (или её нет) — открываем сохранённую копию,
   а свежая тихо ложится на устройство к следующему открытию. Кнопка «Обновить» (reload) всегда ждёт сервер */
const SHL = "ku-shell-v1";
async function shell(e, key, nav) {
  const c = await caches.open(SHL), old = await c.match(key), force = e.request.cache === "no-cache" || e.request.cache === "reload";
  const net = fetch(e.request).then(async (r) => { if (r.ok && !r.redirected && r.type === "basic") { try { await c.put(key, r.clone()); } catch {} } return r; });
  e.waitUntil(net.catch(() => {}));
  const last = () => old || (nav ? caches.match("/offline.html") : Response.error());
  if (!old) return net.catch(last);
  return Promise.race([net.catch(last), new Promise((ok) => setTimeout(() => ok(old), force ? 8000 : 1200))]);
}
self.addEventListener("fetch", (e) => {
  if (e.request.method === "GET" && (e.request.url.startsWith("https://fonts.gstatic.com/s/e/notoemoji/") || e.request.url.startsWith("https://fonts.gstatic.com/s/montserrat/"))) { e.respondWith(emo(e.request.url).catch(() => fetch(e.request))); return; }
  const U = new URL(e.request.url), nav = e.request.mode === "navigate";
  if (e.request.method === "GET" && U.origin === self.location.origin && (nav ? U.pathname === "/" || U.pathname === "/index.html" : U.pathname === "/kurulush-ui.js" && e.request.destination === "script")) { e.respondWith(shell(e, nav ? "/" : U.pathname, nav)); return; }
  if (!nav) return;
  e.respondWith(fetch(e.request).catch(() => caches.match("/offline.html")));
});
const APPLE = /iPhone|iPad|Macintosh/.test(self.navigator.userAgent || "");
/* число на значке приложения: сколько было при закрытии + новые уведомления */
async function badge() {
  try {
    const c = await caches.open("ku-badge"), r = await c.match("/__badge"), n = (r ? Number(await r.text()) || 0 : 0) + 1;
    await c.put("/__badge", new Response(String(n)));
    if (self.navigator.setAppBadge) await self.navigator.setAppBadge(n);
  } catch {}
}
/* push с сервера: {t: заголовок, b: текст, u: куда открыть, c: раздел} */
self.addEventListener("push", (e) => {
  let d = {};
  try { d = e.data ? e.data.json() : {}; } catch { d = { b: e.data ? e.data.text() : "" }; }
  e.waitUntil((async () => {
    const ws = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    const live = ws.find((w) => w.visibilityState === "visible" && w.focused);
    // приложение открыто и на экране — оно само покажет полоску сверху (на iPhone показывать обязательно, иначе Apple отключит push)
    if (live && !APPLE) { live.postMessage({ kpush: 1 }); return; }
    if (!live) await badge();
    await self.registration.showNotification(d.t || "Chogul", {
      body: d.b || "", icon: "/icon-192.png", badge: "/icon-192.png",
      tag: d.u || "ku", renotify: true, data: { u: d.u || "/" },
    });
  })());
});
/* нажатие на системное уведомление — открыть Chogul на нужном экране */
self.addEventListener("notificationclick", (e) => {
  e.notification.close();
  const u = (e.notification.data && e.notification.data.u) || "/";
  // приложение открывается — остальные уведомления Chogul в шторке тоже убираем, история есть внутри приложения
  const clear = self.registration.getNotifications().then((ns) => ns.forEach((n) => n.close())).catch(() => {});
  e.waitUntil(clear);
  e.waitUntil(self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((ws) => {
    for (const w of ws) if ("focus" in w) { w.postMessage({ kgo: u }); return w.focus(); }
    return self.clients.openWindow(u);
  }));
});
