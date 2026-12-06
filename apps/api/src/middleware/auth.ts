import type { MiddlewareHandler } from "hono";
import { z } from "zod";
import { pool } from "../db/pool.js";

export const DEFAULT_DEV_PERSON_ID = "10000000-0000-4000-8000-000000000001";

export interface AuthContext {
  personId: string;
  personName: string;
  authUserId: string | null;
  mode: "jwt" | "dev-header" | "dev-default";
  scope: "person" | "family";
}

export interface BearerTokenVerifier {
  verify(token: string): Promise<{ authUserId: string } | null>;
}

export interface AuthMiddlewareOptions {
  bearerVerifier?: BearerTokenVerifier;
}

const UuidHeaderSchema = z.string().uuid();

declare module "hono" {
  interface ContextVariableMap {
    auth: AuthContext;
  }
}

export function createAuthMiddleware(
  options: AuthMiddlewareOptions = {},
): MiddlewareHandler {
  return async (c, next) => {
    const authHeader = c.req.header("Authorization");
    if (authHeader?.startsWith("Bearer ")) {
      const token = authHeader.slice("Bearer ".length).trim();
      if (!options.bearerVerifier) {
        return c.json(
          {
            error:
              "JWT autentizace není v tomto prostředí nakonfigurována. Pro vývoj použijte hlavičku X-Dev-Person-Id.",
          },
          401,
        );
      }

      const verified = await options.bearerVerifier.verify(token);
      if (!verified) {
        return c.json({ error: "Neplatný nebo expirovaný přístupový token." }, 401);
      }

      const personRes = await pool.query<{
        id: string;
        name: string;
        auth_user_id: string | null;
      }>(
        "SELECT id, name, auth_user_id FROM people WHERE auth_user_id = $1 LIMIT 1",
        [verified.authUserId],
      );

      const person = personRes.rows[0];
      if (!person) {
        return c.json({ error: "Pro tento účet neexistuje záznam osoby." }, 403);
      }

      c.set("auth", {
        personId: person.id,
        personName: person.name,
        authUserId: person.auth_user_id,
        mode: "jwt",
        scope: "person",
      });
      await next();
      return;
    }

    const requestedScope =
      c.req.header("X-Dev-Scope")?.trim().toLowerCase() === "family"
        ? "family"
        : "person";

    const devHeaderRaw = c.req.header("X-Dev-Person-Id")?.trim();
    if (devHeaderRaw) {
      const parsed = UuidHeaderSchema.safeParse(devHeaderRaw);
      if (!parsed.success) {
        return c.json(
          { error: "Hlavička X-Dev-Person-Id musí obsahovat platné UUID." },
          400,
        );
      }

      const personRes = await pool.query<{
        id: string;
        name: string;
        auth_user_id: string | null;
      }>(
        "SELECT id, name, auth_user_id FROM people WHERE id = $1 LIMIT 1",
        [parsed.data],
      );

      const person = personRes.rows[0];
      if (!person) {
        return c.json(
          { error: "Osoba zadaná v hlavičce X-Dev-Person-Id nebyla nalezena." },
          401,
        );
      }

      c.set("auth", {
        personId: person.id,
        personName: person.name,
        authUserId: person.auth_user_id,
        mode: "dev-header",
        scope: requestedScope,
      });
      await next();
      return;
    }

    // Fallback to default "Já" person (or first remaining person) in dev mode when no auth/header is supplied.
    const defaultRes = await pool.query<{
      id: string;
      name: string;
      auth_user_id: string | null;
    }>(
      `
      SELECT id, name, auth_user_id
      FROM people
      ORDER BY (id = $1) DESC, (name = 'Já') DESC, created_at ASC
      LIMIT 1
      `,
      [DEFAULT_DEV_PERSON_ID],
    );

    const fallback = defaultRes.rows[0];
    if (!fallback) {
      return c.json(
        { error: "V databázi neexistuje výchozí osoba. Spusťte seed databáze." },
        503,
      );
    }

    c.set("auth", {
      personId: fallback.id,
      personName: fallback.name,
      authUserId: fallback.auth_user_id,
      mode: "dev-default",
      scope: requestedScope,
    });
    await next();
  };
}

/**
 * Determines which person_id controls visibility and whether an additional
 * requested person filter narrows results inside the caller's visibility scope.
 */
export function resolvePersonScope(
  auth: AuthContext,
  requestedPersonId?: string,
): { viewerPersonId: string; filterPersonId?: string } {
  if (!requestedPersonId) {
    return { viewerPersonId: auth.personId };
  }
  if (auth.mode === "dev-default") {
    return { viewerPersonId: requestedPersonId };
  }
  if (requestedPersonId === auth.personId) {
    return { viewerPersonId: auth.personId };
  }
  return {
    viewerPersonId: auth.personId,
    filterPersonId: requestedPersonId,
  };
}
