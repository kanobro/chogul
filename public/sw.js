/* Chogul service worker: нужен, чтобы приложение можно было установить на главный экран,
   чтобы системные уведомления работали на Android и чтобы приходили push-уведомления,
   когда Chogul закрыт. Хранит копию приложения (на случай медленной сети), страницу «Нет интернета» и картинки эмодзи; данные всегда с сервера. */
const OFF = "ku-offline-v3";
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
/* само приложение: сразу открываем копию с телефона (ждать сеть не нужно), а свежая тихо ложится на устройство к следующему открытию;
   если она отличается — говорим приложению, оно покажет «Доступна новая версия». Кнопка «Обновить» (reload) всегда ждёт сервер */
const SHL = "ku-shell-v1";
async function shell(e, key, nav) {
  const c = await caches.open(SHL), old = await c.match(key), force = e.request.cache === "no-cache" || e.request.cache === "reload", tag = old && old.headers.get("etag");
  let gave = false;
  const net = fetch(e.request).then(async (r) => {
    if (r.ok && !r.redirected && r.type === "basic") {
      try { await c.put(key, r.clone()); } catch {}
      const t2 = r.headers.get("etag");
      if (gave && tag && t2 && t2.replace(/^W\//, "") !== tag.replace(/^W\//, "")) setTimeout(async () => { for (const w of await self.clients.matchAll({ type: "window" })) w.postMessage({ chogulNew: 1 }); }, 2500);
    }
    return r;
  });
  e.waitUntil(net.then(() => new Promise((ok) => setTimeout(ok, gave ? 3000 : 0))).catch(() => {}));
  if (!old) return net.catch(() => (nav ? caches.match("/offline.html") : Response.error()));
  if (!force) { gave = true; return old; }
  return Promise.race([net.catch(() => old), new Promise((ok) => setTimeout(() => ok(old), 8000))]);
}
self.addEventListener("fetch", (e) => {
  if (e.request.method === "GET" && (e.request.url.startsWith("https://fonts.gstatic.com/s/e/notoemoji/") || e.request.url.startsWith("https://fonts.gstatic.com/s/montserrat/"))) { e.respondWith(emo(e.request.url).catch(() => fetch(e.request))); return; }
  const U = new URL(e.request.url), nav = e.request.mode === "navigate";
  if (e.request.method === "GET" && U.origin === self.location.origin && (nav ? U.pathname === "/" || U.pathname === "/index.html" : U.pathname === "/chogul-ui.js" && e.request.destination === "script")) { e.respondWith(shell(e, nav ? "/" : U.pathname, nav)); return; }
  if (!nav) return;
  e.respondWith(fetch(e.request).catch(() => caches.match("/offline.html")));
});
const APPLE = /iPhone|iPad|Macintosh/.test(self.navigator.userAgent || "");
/* число на значке приложения: сколько было при закрытии + новые уведомления */
async function badge(add = 1) {
  try {
    const c = await caches.open("ku-badge"), r = await c.match("/__badge"), n = Math.max(0, (r ? Number(await r.text()) || 0 : 0) + add);
    await c.put("/__badge", new Response(String(n)));
    if (self.navigator.setAppBadge) await (n ? self.navigator.setAppBadge(n) : self.navigator.clearAppBadge());
  } catch {}
}
/* приложение правда на экране? Спрашиваем его самого: у заблокированного телефона окно ещё числится открытым,
   и уведомление приходило без звука (или не приходило). Не ответило за 0,7 с — значит, человек его не видит */
const ping = (c) => new Promise((ok) => {
  try { const ch = new MessageChannel(); ch.port1.onmessage = (e) => ok(!!(e.data && e.data.v)); c.postMessage({ kping: 1 }, [ch.port2]); } catch { ok(false); }
  setTimeout(() => ok(false), 700);
});
/* push с сервера: {t: заголовок, b: текст, u: куда открыть, c: раздел}; у сообщений ещё m: 1, p: фото, a: названия кнопок, k: ключ к ним */
self.addEventListener("push", (e) => {
  let d = {};
  try { d = e.data ? e.data.json() : {}; } catch { d = { b: e.data ? e.data.text() : "" }; }
  e.waitUntil((async () => {
    const ws = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    let live = ws.find((w) => w.visibilityState === "visible" && w.focused);
    if (live && !(await ping(live))) live = null;
    // приложение открыто и на экране — оно само покажет полоску сверху (на iPhone показывать обязательно, иначе Apple отключит push)
    if (live && !APPLE) { live.postMessage({ kpush: 1 }); return; }
    if (!live) await badge();
    let title = d.t || "Chogul", body = d.b || "", tag = d.u || "ku", L = null;
    if (d.m && APPLE) tag += "|" + (d.ts || Date.now()); // iPhone: каждое сообщение отдельной строкой, телефон сам складывает их стопкой
    else if (d.m) {
      // Android и компьютер: одно уведомление на чат, внутри последние сообщения
      let old = null; try { old = (await self.registration.getNotifications({ tag }))[0]; } catch {}
      const o = old && old.data; L = [...((o && o.L) || []), body]; const n = ((o && o.n) || 0) + 1;
      L = L.slice(-6); body = L.join("\n"); if (n > 1) title += " (" + n + ")"; L.n = n;
    }
    const a = d.m && d.k && !APPLE && Array.isArray(d.a) ? d.a : null;
    await self.registration.showNotification(title, {
      body, icon: (!APPLE && d.p) || "/icon-192.png", badge: "/badge-96.png", tag, renotify: !live && !d.sil,
      silent: !!live || !!d.sil /* приложение на экране само подаёт звук — второй не нужен */, timestamp: d.ts || Date.now(),
      ...(a ? { actions: [{ action: "reply", type: "text", title: a[0], placeholder: a[0] }, { action: "read", title: a[1] }] } : {}),
      data: { u: d.u || "/", ...(L ? { L: [...L], n: L.n } : {}), ...(a ? { k: d.k, a, t: d.t } : {}) },
    });
  })());
});
/* нажатие на системное уведомление — открыть Chogul на нужном экране; «Ответить» и «Прочитано» приложение не открывают */
self.addEventListener("notificationclick", (e) => {
  e.notification.close();
  const D = e.notification.data || {}, u = D.u || "/", txt = String(e.reply || "").trim();
  if (D.k && (e.action === "read" || (e.action === "reply" && txt))) {
    e.waitUntil((async () => {
      const rq = "nt-" + Date.now().toString(36) + Math.random().toString(36).slice(2, 10); // один на все попытки: сервер узнаёт повтор и не пишет второй раз
      const body = (i) => JSON.stringify({ k: D.k, op: e.action, ...(i ? { t: i } : {}), ...(txt && e.action === "reply" ? { text: txt, rq } : {}) });
      let ok = false;
      for (let i = 0; i < 3 && !ok; i++) {
        if (i) await new Promise((f) => setTimeout(f, 1500 * i));
        try { const r = await fetch("/api/pushact", { method: "POST", headers: { "content-type": "application/json" }, body: body(i) }); ok = r.ok; if (!ok && r.status < 500) break; } catch {}
      }
      if (ok) await badge(-(D.n || 1)); // «Прочитано» и «Ответить» убирают эти сообщения и из числа на значке
      if (!ok && e.action === "reply") await self.registration.showNotification(D.t || "Chogul", { body: D.a[2] + "\n" + txt, icon: "/icon-192.png", badge: "/badge-96.png", tag: u, data: { u } });
    })());
    return;
  }
  // приложение открывается — остальные уведомления Chogul в шторке тоже убираем, история есть внутри приложения
  const clear = self.registration.getNotifications().then((ns) => ns.forEach((n) => n.close())).catch(() => {});
  e.waitUntil(clear);
  e.waitUntil(self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((ws) => {
    for (const w of ws) if ("focus" in w) { w.postMessage({ kgo: u }); return w.focus(); }
    return self.clients.openWindow(u);
  }));
});
