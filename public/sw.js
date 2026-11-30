/* Service worker do Plutus.
 * - Ao abrir, busca primeiro a versão mais nova da tela no servidor. Se não houver internet,
 *   ou o servidor gratuito estiver demorando para acordar, usa a cópia guardada no aparelho.
 * - Dados financeiros (/api) NUNCA são guardados aqui: sempre vêm do servidor.
 * - A cada publicação a versão muda; além disso o app compara a versão dele com a do servidor
 *   e oferece "Atualizar" se ficou para trás (ui/pwa.ts).
 */
const NETWORK_TIMEOUT = 3500; // ms
const VERSION = "__VERSION__";
const CACHE = `plutus-${VERSION}`;
const SHELL = ["/", "/manifest.webmanifest", "/icons/icon.svg", "/icons/icon-192.png", "/icons/icon-512.png", "/icons/maskable-512.png", "/icons/apple-touch-icon.png"];

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL.map((u) => new Request(u, { cache: "reload" })))).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith("plutus-") && k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("fetch", (e) => {
  const req = e.request;
  const url = new URL(req.url);
  if (req.method !== "GET" || url.origin !== self.location.origin || url.pathname.startsWith("/api/")) return;

  if (req.mode === "navigate") {
    // rede primeiro (versão mais nova); cópia guardada se estiver sem internet ou lento demais
    e.respondWith((async () => {
      const c = await caches.open(CACHE);
      const net = fetch(req).then(async (res) => { if (res.ok) await c.put("/", res.clone()); return res; });
      const slow = new Promise((resolve) => setTimeout(() => resolve(null), NETWORK_TIMEOUT));
      try {
        const res = await Promise.race([net, slow]);
        if (res) return res;
      } catch { /* sem internet: cai para a cópia */ }
      const cached = await c.match("/");
      if (cached) { e.waitUntil(net.catch(() => null)); return cached; }
      try { return await net; } catch {
        return new Response("Sem conexão.", { status: 503, headers: { "Content-Type": "text/plain; charset=utf-8" } });
      }
    })());
    return;
  }

  if (SHELL.includes(url.pathname)) e.respondWith(caches.match(url.pathname).then((r) => r ?? fetch(req)));
});
