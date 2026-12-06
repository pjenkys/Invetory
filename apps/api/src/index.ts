import { serve } from "@hono/node-server";
import { createApp } from "./app.js";
import { env } from "./config.js";
import { pool } from "./db/pool.js";
import { stopBoss } from "./queue/boss.js";
import { startWorker } from "./worker.js";

const app = createApp();

const shouldRunInlineWorker =
  env.WORKER_INLINE === "true" ||
  (env.WORKER_INLINE === undefined && process.env.NODE_ENV !== "production");

const server = serve(
  {
    fetch: app.fetch,
    port: env.API_PORT,
    hostname: env.API_HOST,
  },
  (info) => {
    console.log(`Inventář API naslouchá na http://${info.address}:${info.port}`);
  },
);

if (shouldRunInlineWorker) {
  startWorker().catch((err) => {
    console.error("[api] Nepodařilo se spustit vestavěný pg-boss worker:", err);
  });
}

const shutdown = async (signal: string) => {
  console.log(`[api] Ukončuji server (${signal})...`);
  server.close();
  await stopBoss();
  await pool.end();
  process.exit(0);
};

process.on("SIGINT", () => void shutdown("SIGINT"));
process.on("SIGTERM", () => void shutdown("SIGTERM"));
