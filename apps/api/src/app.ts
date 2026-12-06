import { Hono } from "hono";
import { cors } from "hono/cors";
import { ZodError } from "zod";
import { env } from "./config.js";
import { pool } from "./db/pool.js";
import type { AuthMiddlewareOptions } from "./middleware/auth.js";
import { createV1Router } from "./routes/v1.js";
import { ValidationError } from "./services/items.js";
import { LocalStorageError } from "./storage/local.js";

export interface AppOptions {
  auth?: AuthMiddlewareOptions;
}

export function createApp(options: AppOptions = {}): Hono {
  const app = new Hono();

  app.use(
    "/api/*",
    cors({
      origin: env.CORS_ORIGIN,
      allowMethods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
      allowHeaders: [
        "Content-Type",
        "Authorization",
        "X-Dev-Person-Id",
        "X-Dev-Scope",
        "x-amz-checksum-sha256",
      ],
    }),
  );

  app.get("/api/health", async (c) => {
    const dbCheck = await pool.query<{ ok: number }>("SELECT 1 AS ok");
    return c.json({
      status: "ok",
      database: dbCheck.rows[0]?.ok === 1 ? "connected" : "error",
      timestamp: new Date().toISOString(),
    });
  });

  app.route("/api/v1", createV1Router(options.auth));

  app.onError((err, c) => {
    if (err instanceof ZodError) {
      return c.json(
        {
          error: "Neplatná vstupní data.",
          details: err.issues,
        },
        400,
      );
    }

    if (err instanceof ValidationError) {
      return c.json({ error: err.message }, 400);
    }

    if (err instanceof LocalStorageError) {
      return c.json({ error: err.message }, err.status as 400 | 403 | 404);
    }

    const pgCode =
      typeof err === "object" && err !== null && "code" in err
        ? String((err as { code?: unknown }).code)
        : undefined;

    if (pgCode === "23505") {
      return c.json({ error: "Záznam s tímto unikátním klíčem již existuje." }, 409);
    }
    if (pgCode === "23503" || pgCode === "23514") {
      return c.json(
        { error: "Porušení referenčního nebo kontrolního omezení v databázi." },
        400,
      );
    }

    console.error("Unhandled API error:", err);
    return c.json({ error: "Interní chyba serveru." }, 500);
  });

  return app;
}
