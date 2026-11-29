// Build do Plutus com esbuild.
//   node build.mjs          -> dist/index.html (um arquivo só, com JS e CSS embutidos)
//   node build.mjs --serve  -> servidor local com rebuild automático em http://localhost:5173
import * as esbuild from "esbuild";
import { readFile, writeFile, mkdir } from "node:fs/promises";

const serve = process.argv.includes("--serve");
const options = {
  entryPoints: ["src/main.tsx"],
  bundle: true,
  minify: !serve,
  sourcemap: serve,
  format: "iife",
  target: ["es2022"],
  jsx: "automatic",
  define: { "process.env.NODE_ENV": serve ? '"development"' : '"production"' },
  outdir: "dist/assets",
  logLevel: "info",
};

async function writeHtml(inline) {
  const tpl = await readFile("index.html", "utf8");
  let html;
  if (inline) {
    const js = (await readFile("dist/assets/main.js", "utf8")).replace(/<\/script/gi, "<\\/script");
    const css = await readFile("dist/assets/main.css", "utf8");
    html = tpl.replace("<!--CSS-->", () => `<style>${css}</style>`).replace("<!--JS-->", () => `<script>${js}</script>`);
  } else {
    html = tpl.replace("<!--CSS-->", '<link rel="stylesheet" href="/assets/main.css" />').replace("<!--JS-->", '<script src="/assets/main.js"></script><script>new EventSource("/esbuild").addEventListener("change",()=>location.reload())</script>');
  }
  await mkdir("dist", { recursive: true });
  await writeFile("dist/index.html", html);
}

if (serve) {
  const ctx = await esbuild.context(options);
  await ctx.watch();
  await writeHtml(false);
  const { port } = await ctx.serve({ servedir: "dist", port: 5173 });
  console.log(`\n  Plutus rodando em http://localhost:${port}\n`);
} else {
  await esbuild.build(options);
  await writeHtml(true);
  console.log("dist/index.html pronto");
}
