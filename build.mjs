// Build do Plutus com esbuild.
//   node build.mjs          -> dist/index.html (um arquivo só, com JS e CSS embutidos)
//   node build.mjs --serve  -> desenvolvimento em http://localhost:5173: esbuild com recarregamento
//                              automático + servidor da API (reinicia sozinho ao mudar server/)
import * as esbuild from "esbuild";
import { spawn } from "node:child_process";
import { readFile, writeFile, mkdir, cp } from "node:fs/promises";

const serve = process.argv.includes("--serve");
// desenvolvimento e produção em pastas separadas: um build de produção não atrapalha o dev aberto
const OUT = serve ? "dist-dev" : "dist";
// identificador desta compilação: o app compara o dele com o do servidor para saber se está desatualizado
const pkg = JSON.parse(await readFile("package.json", "utf8"));
const BUILD = serve ? "dev" : new Date().toISOString();
const BUILD_DEFINES = { __APP_VERSION__: JSON.stringify(pkg.version), __BUILD__: JSON.stringify(BUILD) };
const options = {
  entryPoints: ["src/main.tsx"],
  bundle: true,
  minify: !serve,
  sourcemap: serve,
  format: "iife",
  target: ["es2022"],
  jsx: "automatic",
  define: { "process.env.NODE_ENV": serve ? '"development"' : '"production"', ...BUILD_DEFINES },
  outdir: `${OUT}/assets`,
  logLevel: "info",
};

async function writeHtml(inline) {
  const tpl = await readFile("index.html", "utf8");
  let html;
  if (inline) {
    const js = (await readFile(`${OUT}/assets/main.js`, "utf8")).replace(/<\/script/gi, "<\\/script");
    const css = await readFile(`${OUT}/assets/main.css`, "utf8");
    html = tpl.replace("<!--CSS-->", () => `<style>${css}</style>`).replace("<!--JS-->", () => `<script>${js}</script>`);
  } else {
    html = tpl.replace("<!--CSS-->", '<link rel="stylesheet" href="/assets/main.css" />').replace("<!--JS-->", '<script src="/assets/main.js"></script><script>new EventSource("/esbuild").addEventListener("change",()=>location.reload())</script>');
  }
  await mkdir(OUT, { recursive: true });
  await writeFile(`${OUT}/index.html`, html);
  await copyPublic();
}

/** public/ -> dist/ (ícones, manifesto, service worker com a versão desta compilação). */
async function copyPublic() {
  await cp("public", OUT, { recursive: true });
  const sw = await readFile("public/sw.js", "utf8");
  await writeFile(`${OUT}/sw.js`, sw.replace("__VERSION__", BUILD));
}

if (serve) {
  const ctx = await esbuild.context(options);
  await ctx.watch();
  await writeHtml(false);
  // o esbuild fica numa porta interna; o servidor da API atende em 5173 e repassa o resto para ele,
  // assim front e API têm a mesma origem (o cookie de sessão funciona igual à produção)
  const { port: esPort } = await ctx.serve({ servedir: OUT, port: 5174, host: "127.0.0.1" });
  const api = spawn(process.execPath, ["--import", "tsx", "--watch-path=server", "--watch-path=src/store", "--watch-path=src/domain", "server/index.ts"], {
    stdio: "inherit",
    env: { ...process.env, PORT: process.env.PORT ?? "5173", DEV_PROXY: `http://127.0.0.1:${esPort}` },
  });
  const stop = () => { api.kill(); process.exit(0); };
  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);
  api.on("exit", (code) => { if (code) console.error(`servidor da API saiu com código ${code}`); });
} else {
  await esbuild.build(options);
  await writeHtml(true);
  // servidor empacotado: em produção basta `node dist/server.mjs` (sem tsx); o cliente do banco
  // tem partes nativas e fica de fora, vindo do node_modules
  await esbuild.build({
    entryPoints: ["server/index.ts"],
    bundle: true,
    packages: "external",
    platform: "node",
    format: "esm",
    target: ["node22"],
    define: BUILD_DEFINES,
    outfile: "dist/server.mjs",
    logLevel: "warning",
  });
  console.log("dist/index.html e dist/server.mjs prontos");
}
