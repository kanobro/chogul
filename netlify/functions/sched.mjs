// Фоновая функция Netlify: раз в 5 минут отправляет отложенные сообщения, время которых пришло.
// Обращается к /api/_sch с секретом SESSION_SECRET (он уже задан в Netlify).
export default async () => {
  const base = process.env.URL || "https://kurulush.netlify.app";
  try { await fetch(base + "/api/_sch", { method: "POST", headers: { "x-sch": process.env.SESSION_SECRET || "" } }); } catch {}
  return new Response("ok");
};
export const config = { schedule: "*/5 * * * *" };
