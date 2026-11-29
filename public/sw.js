/* Service worker do Plutus.
 * - A tela do app (index.html, ícones, manifesto) fica guardada no aparelho: abre na hora,
 *   mesmo enquanto o servidor gratuito ainda está acordando.
 * - Dados financeiros (/api) NUNCA são guardados aqui: sempre vêm do servidor.
 * - A cada publicação a versão muda; o app novo é baixado em segundo plano e vale na próxima abertura.
 */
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
    // abre com a versão guardada e atualiza em segundo plano
    e.respondWith(
      caches.open(CACHE).then(async (c) => {
        const cached = await c.match("/");
        const fresh = fetch(req).then((res) => { if (res.ok) c.put("/", res.clone()); return res; }).catch(() => null);
        if (cached) { e.waitUntil(fresh); return cached; }
        return (await fresh) ?? new Response("Sem conexão.", { status: 503, headers: { "Content-Type": "text/plain; charset=utf-8" } });
      }),
    );
    return;
  }

  if (SHELL.includes(url.pathname)) e.respondWith(caches.match(url.pathname).then((r) => r ?? fetch(req)));
});
