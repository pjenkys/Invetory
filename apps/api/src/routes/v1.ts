import {
  ApplyExtractionRequestSchema,
  CreateCategorySchema,
  CreateItemEventBodySchema,
  CreateItemSchema,
  CreatePersonSchema,
  CreatePlaceSchema,
  DeleteCascadeQuerySchema,
  ItemQuerySchema,
  PlacesQuerySchema,
  PresignAttachmentRequestSchema,
  RenewItemEventSchema,
  UpcomingEventsQuerySchema,
  UpdateCategorySchema,
  UpdateItemEventSchema,
  UpdateItemPeopleSchema,
  UpdateItemSchema,
  UpdatePlaceMembersSchema,
  UpdatePlaceSchema,
} from "@inventar/shared";
import { Hono } from "hono";
import { z } from "zod";
import { pool } from "../db/pool.js";
import {
  type AuthMiddlewareOptions,
  createAuthMiddleware,
} from "../middleware/auth.js";
import {
  applyExtractionV1,
  confirmAttachmentV1,
  deleteAttachmentV1,
  getAttachmentUrlsV1,
  presignAttachmentV1,
} from "../services/attachments.js";
import { getStorageDriver } from "../storage/index.js";
import { LocalStorageDriver } from "../storage/local.js";
import {
  createEventForItemV1,
  listUpcomingEventsV1,
  renewEventV1,
  updateEventV1,
} from "../services/events.js";
import {
  createItemV1,
  deleteItemV1,
  getAttachmentByIdV1,
  getItemDetailV1,
  listItemsV1,
  updateItemPeopleV1,
  updateItemV1,
} from "../services/items.js";
import { getOverviewV1 } from "../services/overview.js";
import {
  createCategoryV1,
  deleteCategoryV1,
  listCategoriesV1,
  updateCategoryV1,
} from "../services/categories.js";
import {
  createPersonV1,
  createPlaceV1,
  deletePersonV1,
  deletePlaceV1,
  listPeopleV1,
  listPlacesV1,
  updatePlaceMembersV1,
  updatePlaceV1,
} from "../services/people-places.js";

const UuidSchema = z.string().uuid();

export function createV1Router(authOptions: AuthMiddlewareOptions = {}): Hono {
  const v1 = new Hono();

  v1.get("/health", async (c) => {
    const dbCheck = await pool.query<{ ok: number }>("SELECT 1 AS ok");
    return c.json({
      status: "ok",
      database: dbCheck.rows[0]?.ok === 1 ? "connected" : "error",
      timestamp: new Date().toISOString(),
    });
  });

  // Signed local storage endpoints (authenticated by HMAC token, matching R2 presigned URL flow).
  v1.put("/storage/put/:token", async (c) => {
    const storage = getStorageDriver();
    if (!(storage instanceof LocalStorageDriver)) {
      return c.json({ error: "Lokální storage endpoint není aktivní." }, 404);
    }
    const token = c.req.param("token");
    const bodyBuf = new Uint8Array(await c.req.arrayBuffer());
    const result = await storage.handleSignedPut(
      token,
      c.req.header("Content-Type"),
      c.req.header("x-amz-checksum-sha256"),
      bodyBuf,
    );
    return c.json({ ok: true, ...result });
  });

  v1.get("/storage/get/:token", async (c) => {
    const storage = getStorageDriver();
    if (!(storage instanceof LocalStorageDriver)) {
      return c.json({ error: "Lokální storage endpoint není aktivní." }, 404);
    }
    const token = c.req.param("token");
    const file = await storage.handleSignedGet(token);
    const safeName = file.filename?.replace(/["\\/\r\n]/g, "_");
    c.header("Content-Type", file.contentType);
    c.header("Content-Length", String(file.data.byteLength));
    c.header("Cache-Control", "private, max-age=300");
    if (safeName) {
      c.header("Content-Disposition", `inline; filename="${safeName}"`);
    }
    return c.body(new Uint8Array(file.data));
  });

  v1.use("*", createAuthMiddleware(authOptions));

  v1.get("/overview", async (c) => {
    const auth = c.get("auth");
    const rawPersonId = c.req.query("person_id") || undefined;
    const personId = rawPersonId ? UuidSchema.parse(rawPersonId) : undefined;
    const overview = await getOverviewV1(auth, personId);
    return c.json({ ...overview, active_person: auth });
  });

  // 1. Inventář (Items)
  v1.get("/items", async (c) => {
    const auth = c.get("auth");
    const query = ItemQuerySchema.parse({
      person_id: c.req.query("person_id") || undefined,
      place_id: c.req.query("place_id") || undefined,
      category_id: c.req.query("category_id") || undefined,
      without_place: c.req.query("without_place") || undefined,
      include_subplaces: c.req.query("include_subplaces") || undefined,
      status: c.req.query("status") || undefined,
      needs_review: c.req.query("needs_review") || undefined,
      parent_item_id: c.req.query("parent_item_id") || undefined,
      q: c.req.query("q") || undefined,
    });
    const items = await listItemsV1(auth, query);
    return c.json({ items });
  });

  v1.post("/items", async (c) => {
    const auth = c.get("auth");
    const body = CreateItemSchema.parse(await c.req.json());
    const item = await createItemV1(auth, body);
    return c.json({ item }, 201);
  });

  v1.get("/items/:id", async (c) => {
    const auth = c.get("auth");
    const id = UuidSchema.parse(c.req.param("id"));
    const item = await getItemDetailV1(auth, id);
    if (!item) {
      return c.json({ error: "Položka nenalezena nebo k ní nemáte přístup." }, 404);
    }
    return c.json({ item });
  });

  v1.patch("/items/:id", async (c) => {
    const auth = c.get("auth");
    const id = UuidSchema.parse(c.req.param("id"));
    const body = UpdateItemSchema.parse(await c.req.json());
    const item = await updateItemV1(auth, id, body);
    if (!item) {
      return c.json({ error: "Položka nenalezena nebo k ní nemáte přístup." }, 404);
    }
    return c.json({ item });
  });

  v1.delete("/items/:id", async (c) => {
    const auth = c.get("auth");
    const id = UuidSchema.parse(c.req.param("id"));
    const deleted = await deleteItemV1(auth, id);
    if (!deleted) {
      return c.json({ error: "Položka nenalezena nebo k ní nemáte přístup." }, 404);
    }
    return c.json({ deleted: true, id });
  });

  v1.put("/items/:id/people", async (c) => {
    const auth = c.get("auth");
    const id = UuidSchema.parse(c.req.param("id"));
    const body = UpdateItemPeopleSchema.parse(await c.req.json());
    const result = await updateItemPeopleV1(auth, id, body);
    if (!result) {
      return c.json({ error: "Položka nenalezena nebo k ní nemáte přístup." }, 404);
    }
    return c.json(result);
  });

  // 2. Termíny / Radar (Events)
  v1.get("/events/upcoming", async (c) => {
    const auth = c.get("auth");
    const query = UpcomingEventsQuerySchema.parse({
      person_id: c.req.query("person_id") || undefined,
      days: c.req.query("days") || undefined,
      include_overdue: c.req.query("include_overdue") || undefined,
    });
    const events = await listUpcomingEventsV1(auth, query);
    return c.json({ events });
  });

  v1.post("/items/:id/events", async (c) => {
    const auth = c.get("auth");
    const itemId = UuidSchema.parse(c.req.param("id"));
    const body = CreateItemEventBodySchema.parse(await c.req.json());
    const event = await createEventForItemV1(auth, itemId, body);
    if (!event) {
      return c.json({ error: "Položka nenalezena nebo k ní nemáte přístup." }, 404);
    }
    return c.json({ event }, 201);
  });

  v1.patch("/events/:id", async (c) => {
    const auth = c.get("auth");
    const eventId = UuidSchema.parse(c.req.param("id"));
    const body = UpdateItemEventSchema.parse(await c.req.json());
    const event = await updateEventV1(auth, eventId, body);
    if (!event) {
      return c.json({ error: "Událost nenalezena nebo k ní nemáte přístup." }, 404);
    }
    return c.json({ event });
  });

  v1.post("/events/:id/renew", async (c) => {
    const auth = c.get("auth");
    const eventId = UuidSchema.parse(c.req.param("id"));
    const body = RenewItemEventSchema.parse(await c.req.json());
    const renewed = await renewEventV1(auth, eventId, body);
    if (!renewed) {
      return c.json({ error: "Událost nenalezena nebo k ní nemáte přístup." }, 404);
    }
    return c.json(renewed, 201);
  });

  // 3. Lidé a Místa
  v1.get("/people", async (c) => {
    const people = await listPeopleV1();
    return c.json({ people });
  });

  v1.post("/people", async (c) => {
    const body = CreatePersonSchema.parse(await c.req.json());
    const person = await createPersonV1(body);
    return c.json({ person }, 201);
  });

  v1.delete("/people/:id", async (c) => {
    const auth = c.get("auth");
    const id = UuidSchema.parse(c.req.param("id"));
    const query = DeleteCascadeQuerySchema.parse({
      items: c.req.query("items") || undefined,
    });
    const result = await deletePersonV1(auth, id, query.items);
    if (!result) {
      return c.json({ error: "Osoba nenalezena." }, 404);
    }
    return c.json(result);
  });

  v1.get("/places", async (c) => {
    const auth = c.get("auth");
    const query = PlacesQuerySchema.parse({
      tree: c.req.query("tree") || undefined,
      person_id: c.req.query("person_id") || undefined,
    });
    const places = await listPlacesV1(auth, query);
    return c.json({ places });
  });

  v1.post("/places", async (c) => {
    const auth = c.get("auth");
    const body = CreatePlaceSchema.parse(await c.req.json());
    const place = await createPlaceV1(auth, body);
    return c.json({ place }, 201);
  });

  v1.patch("/places/:id", async (c) => {
    const id = UuidSchema.parse(c.req.param("id"));
    const body = UpdatePlaceSchema.parse(await c.req.json());
    const place = await updatePlaceV1(id, body);
    if (!place) {
      return c.json({ error: "Místo nenalezeno." }, 404);
    }
    return c.json({ place });
  });

  v1.delete("/places/:id", async (c) => {
    const id = UuidSchema.parse(c.req.param("id"));
    const query = DeleteCascadeQuerySchema.parse({
      items: c.req.query("items") || undefined,
    });
    const result = await deletePlaceV1(id, query.items);
    if (!result) {
      return c.json({ error: "Místo nenalezeno." }, 404);
    }
    return c.json(result);
  });

  v1.put("/places/:id/members", async (c) => {
    const id = UuidSchema.parse(c.req.param("id"));
    const body = UpdatePlaceMembersSchema.parse(await c.req.json());
    const result = await updatePlaceMembersV1(id, body);
    if (!result) {
      return c.json({ error: "Místo nenalezeno." }, 404);
    }
    return c.json(result);
  });

  // 3b. Kategorie
  v1.get("/categories", async (c) => {
    const auth = c.get("auth");
    const rawPersonId = c.req.query("person_id") || undefined;
    const personId = rawPersonId ? UuidSchema.parse(rawPersonId) : undefined;
    const categories = await listCategoriesV1(auth, personId);
    return c.json({ categories });
  });

  v1.post("/categories", async (c) => {
    const body = CreateCategorySchema.parse(await c.req.json());
    const category = await createCategoryV1(body);
    return c.json({ category }, 201);
  });

  v1.patch("/categories/:id", async (c) => {
    const id = UuidSchema.parse(c.req.param("id"));
    const body = UpdateCategorySchema.parse(await c.req.json());
    const category = await updateCategoryV1(id, body);
    if (!category) {
      return c.json({ error: "Kategorie nenalezena." }, 404);
    }
    return c.json({ category });
  });

  v1.delete("/categories/:id", async (c) => {
    const id = UuidSchema.parse(c.req.param("id"));
    const deleted = await deleteCategoryV1(id);
    if (!deleted) {
      return c.json({ error: "Kategorie nenalezena." }, 404);
    }
    return c.json({ deleted: true, id });
  });

  v1.post("/attachments/presign", async (c) => {
    const auth = c.get("auth");
    const body = PresignAttachmentRequestSchema.parse(await c.req.json());
    const result = await presignAttachmentV1(auth, body);
    if (!result) {
      return c.json({ error: "Položka nenalezena nebo k ní nemáte přístup." }, 404);
    }
    return c.json(result, result.duplicate ? 200 : 201);
  });

  v1.post("/attachments/:id/confirm", async (c) => {
    const auth = c.get("auth");
    const id = UuidSchema.parse(c.req.param("id"));
    const result = await confirmAttachmentV1(auth, id);
    if (!result) {
      return c.json({ error: "Příloha nenalezena nebo k ní nemáte přístup." }, 404);
    }
    return c.json(result);
  });

  v1.post("/attachments/:id/apply-extraction", async (c) => {
    const auth = c.get("auth");
    const id = UuidSchema.parse(c.req.param("id"));
    const rawBody = await c.req.json().catch(() => ({}));
    const body = ApplyExtractionRequestSchema.parse(rawBody);
    const result = await applyExtractionV1(auth, id, body);
    if (!result) {
      return c.json({ error: "Příloha nenalezena nebo k ní nemáte přístup." }, 404);
    }
    return c.json(result);
  });

  v1.get("/attachments/:id/url", async (c) => {
    const auth = c.get("auth");
    const id = UuidSchema.parse(c.req.param("id"));
    const urls = await getAttachmentUrlsV1(auth, id);
    if (!urls) {
      return c.json({ error: "Příloha nenalezena nebo k ní nemáte přístup." }, 404);
    }
    return c.json(urls);
  });

  v1.get("/attachments/:id", async (c) => {
    const auth = c.get("auth");
    const id = UuidSchema.parse(c.req.param("id"));
    const attachment = await getAttachmentByIdV1(auth, id);
    if (!attachment) {
      return c.json({ error: "Příloha nenalezena nebo k ní nemáte přístup." }, 404);
    }
    return c.json({ attachment });
  });

  v1.delete("/attachments/:id", async (c) => {
    const auth = c.get("auth");
    const id = UuidSchema.parse(c.req.param("id"));
    const deleted = await deleteAttachmentV1(auth, id);
    if (!deleted) {
      return c.json({ error: "Příloha nenalezena nebo k ní nemáte přístup." }, 404);
    }
    return c.json({ deleted: true, id });
  });

  return v1;
}
