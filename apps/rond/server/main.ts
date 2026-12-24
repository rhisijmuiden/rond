import { runAdminCommand, startPlatform } from "@rond/platform";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { APP, MIGRATIONS, registerApp } from "./app.js";

const [mode, ...args] = process.argv.slice(2);

if (mode === "admin") {
  // `rond-admin ...` in the installed package.
  process.exitCode = await runAdminCommand(APP, args);
} else {
  await startPlatform({
    app: APP,
    // Packaged: /usr/lib/rond/{server.mjs,web/}. Dev: built UI in dist/web (or use Vite on :5173).
    webDir: process.env.ROND_WEB_DIR ?? join(dirname(fileURLToPath(import.meta.url)), "web"),
    migrations: MIGRATIONS,
    register: registerApp,
  });
}
