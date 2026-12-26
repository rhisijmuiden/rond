import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { brotliCompressSync, gzipSync } from "node:zlib";
import { defineConfig, type Plugin } from "vite";
import { brandDir } from "../../branding/brand.mjs";

/** Puts a .br and a .gz next to every text file. The server sends those, so it never compresses while someone waits. */
function precompress(): Plugin {
  let dir = "";
  return {
    name: "precompress",
    apply: "build",
    configResolved: (config) => void (dir = resolve(config.root, config.build.outDir)),
    closeBundle() {
      for (const name of readdirSync(dir, { recursive: true, encoding: "utf8" })) {
        if (!/\.(html|js|css|svg|json)$/.test(name)) continue;
        const data = readFileSync(join(dir, name));
        writeFileSync(join(dir, `${name}.br`), brotliCompressSync(data));
        writeFileSync(join(dir, `${name}.gz`), gzipSync(data, { level: 9 }));
      }
    },
  };
}

export default defineConfig({
  root: "web",
  plugins: [react(), tailwindcss(), precompress()],
  resolve: { alias: { "@brand": brandDir() } },
  // The same as in build-server.mjs, so a page can tell that the server is another version. Not in development: there it has none.
  define: { __ROND_VERSION__: JSON.stringify(process.env.ROND_VERSION) },
  // No preload links: Safari never asks again for a file that got lost on its way through one, not even after loading the page again.
  build: { outDir: "../dist/web", emptyOutDir: true, modulePreload: false },
  server: {
    port: 5173,
    proxy: { "/api": "http://127.0.0.1:8080" },
    fs: { allow: ["../.."] },
  },
});
