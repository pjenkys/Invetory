import type {
  Attachment,
  ChildItemSummary,
  CreateItemInput,
  ItemDetail,
  ItemEvent,
  ItemListEntry,
  ItemPersonSummary,
  ItemQuery,
  NextDeadlineSummary,
  UpdateItemInput,
  UpdateItemPeopleInput,
} from "@inventar/shared";
import { pool, withTransaction } from "../db/pool.js";
import {
  buildAccessiblePlacesCte,
  buildItemVisibilityPredicate,
  buildPlacePathsCte,
  buildPlaceSubtreeCte,
} from "../db/visibility.js";
import { type AuthContext, resolvePersonScope } from "../middleware/auth.js";
import { getStorageDriver } from "../storage/index.js";
import {
  type RawAttachmentRow,
  type RawChildItemRow,
  type RawEventRow,
  type RawItemRow,
  fetchDirectItemPeople,
  fetchVisiblePeopleByItem,
  mapAttachmentRow,
  mapCategoryRef,
  mapChildItemRow,
  mapEventRow,
  mapItemBase,
} from "./mappers.js";

export class ValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ValidationError";
  }
}

interface ItemListQueryRow extends RawItemRow {
  attachments_count: string;
  primary_thumb_key: string | null;
  children_count: string;
  next_deadline_id: string | null;
  next_deadline_type: ItemEvent["type"] | null;
  next_deadline_title: string | null;
  next_deadline_valid_until: string | null;
  next_deadline_days_remaining: number | null;
  match_snippet: string | null;
}

export async function canPersonViewItem(
  personId: string,
  itemId: string,
  scope: "person" | "family" = "person",
): Promise<boolean> {
  const res = await pool.query<{ id: string }>(
    `
    WITH RECURSIVE ${buildAccessiblePlacesCte("$1")}
    SELECT i.id
    FROM items i
    WHERE i.id = $2
      AND ${buildItemVisibilityPredicate("i", "$1", "accessible_places", scope)}
    LIMIT 1
    `,
    [personId, itemId],
  );
  return res.rows.length > 0;
}

export async function listItemsV1(
  auth: AuthContext,
  query: ItemQuery,
): Promise<ItemListEntry[]> {
  const scope = resolvePersonScope(auth, query.person_id);
  const visibilityScope = query.person_id ? "person" : auth.scope;
  const params: unknown[] = [];
  const cteParts: string[] = [buildPlacePathsCte("place_paths")];
  const whereClauses: string[] = [];

  params.push(scope.viewerPersonId);
  const viewerIdx = params.length;
  cteParts.push(buildAccessiblePlacesCte(`$${viewerIdx}`, "accessible_places"));
  whereClauses.push(
    buildItemVisibilityPredicate(
      "i",
      `$${viewerIdx}`,
      "accessible_places",
      visibilityScope,
    ),
  );

  if (scope.filterPersonId) {
    params.push(scope.filterPersonId);
    const filterIdx = params.length;
    cteParts.push(buildAccessiblePlacesCte(`$${filterIdx}`, "filter_person_places"));
    whereClauses.push(
      buildItemVisibilityPredicate("i", `$${filterIdx}`, "filter_person_places"),
    );
  }

  if (query.without_place) {
    whereClauses.push(`i.place_id IS NULL`);
  } else if (query.place_id) {
    params.push(query.place_id);
    const placeIdx = params.length;
    cteParts.push(
      buildPlaceSubtreeCte(`$${placeIdx}`, query.include_subplaces, "filter_places"),
    );
    whereClauses.push(`i.place_id IN (SELECT id FROM filter_places)`);
  }

  if (query.status) {
    params.push(query.status);
    whereClauses.push(`i.status = $${params.length}`);
  }

  if (query.needs_review !== undefined) {
    params.push(query.needs_review);
    whereClauses.push(`i.needs_review = $${params.length}`);
  }

  if (query.parent_item_id) {
    params.push(query.parent_item_id);
    whereClauses.push(`i.parent_item_id = $${params.length}`);
  }

  if (query.category_id) {
    params.push(query.category_id);
    whereClauses.push(`i.category_id = $${params.length}`);
  }

  let matchSnippetSql = "NULL::text AS match_snippet";
  const trimmedQ = query.q?.trim();
  if (trimmedQ && trimmedQ.length > 0) {
    params.push(trimmedQ);
    const qIdx = params.length;
    whereClauses.push(`
      (
        immutable_unaccent(
          coalesce(i.name, '') || ' ' ||
          coalesce(cat.name, '') || ' ' ||
          coalesce(i.manufacturer, '') || ' ' ||
          coalesce(i.model, '') || ' ' ||
          coalesce(i.serial_number, '') || ' ' ||
          coalesce(i.note, '')
        ) ILIKE '%' || immutable_unaccent($${qIdx}) || '%'
        OR immutable_unaccent(i.custom_fields::text) ILIKE '%' || immutable_unaccent($${qIdx}) || '%'
        OR similarity(immutable_unaccent(i.name), immutable_unaccent($${qIdx})) > 0.22
        OR EXISTS (
          SELECT 1
          FROM attachments a
          WHERE a.item_id = i.id
            AND a.search_vector @@ plainto_tsquery('simple', immutable_unaccent($${qIdx}))
        )
      )
    `);

    matchSnippetSql = `
      (
        SELECT ts_headline(
          'public.cs_unaccent',
          coalesce(a.extracted_text, a.filename),
          plainto_tsquery('public.cs_unaccent', $${qIdx}),
          'StartSel=<mark>, StopSel=</mark>, MaxFragments=2, MinWords=4, MaxWords=24, ShortWord=2'
        )
        FROM attachments a
        WHERE a.item_id = i.id
          AND a.search_vector @@ plainto_tsquery('simple', immutable_unaccent($${qIdx}))
        ORDER BY
          ts_rank(a.search_vector, plainto_tsquery('simple', immutable_unaccent($${qIdx}))) DESC,
          a.created_at ASC
        LIMIT 1
      ) AS match_snippet
    `;
  }

  const res = await pool.query<ItemListQueryRow>(
    `
    WITH RECURSIVE ${cteParts.join(",\n")}
    SELECT
      i.id, i.place_id, i.parent_item_id, i.category_id, i.name, i.manufacturer,
      cat.slug AS category_slug, cat.name AS category_name, cat.icon AS category_icon,
      i.model, i.serial_number, i.purchased_at, i.purchase_price, i.currency,
      i.status, i.is_private, i.needs_review, i.custom_fields, i.note,
      i.created_at, i.updated_at,
      pp.name AS place_name,
      pp.place_path AS place_path,
      parent.name AS parent_item_name,
      (SELECT COUNT(*)::text FROM attachments a WHERE a.item_id = i.id) AS attachments_count,
      (
        SELECT a.thumb_key
        FROM attachments a
        WHERE a.item_id = i.id
          AND a.thumb_key IS NOT NULL
          AND a.thumb_key NOT LIKE 'seed/%'
        ORDER BY a.created_at DESC
        LIMIT 1
      ) AS primary_thumb_key,
      (
        SELECT COUNT(*)::text
        FROM items c
        WHERE c.parent_item_id = i.id
          AND ${buildItemVisibilityPredicate("c", `$${viewerIdx}`, "accessible_places", visibilityScope)}
      ) AS children_count,
      nd.id AS next_deadline_id,
      nd.type AS next_deadline_type,
      nd.title AS next_deadline_title,
      nd.valid_until AS next_deadline_valid_until,
      nd.days_remaining AS next_deadline_days_remaining,
      ${matchSnippetSql}
    FROM items i
    LEFT JOIN categories cat ON cat.id = i.category_id
    LEFT JOIN place_paths pp ON pp.id = i.place_id
    LEFT JOIN items parent ON parent.id = i.parent_item_id
    LEFT JOIN LATERAL (
      SELECT
        e.id,
        e.type,
        e.title,
        e.valid_until,
        (e.valid_until - CURRENT_DATE)::int AS days_remaining
      FROM item_events e
      WHERE e.item_id = i.id
        AND e.is_resolved = FALSE
        AND e.valid_until IS NOT NULL
      ORDER BY e.valid_until ASC
      LIMIT 1
    ) nd ON TRUE
    WHERE ${whereClauses.join(" AND ")}
    ORDER BY i.is_private ASC, i.created_at ASC
    `,
    params,
  );

  const itemIds = res.rows.map((r) => r.id);
  const visiblePeopleByItem = await fetchVisiblePeopleByItem(itemIds);
  const storage = getStorageDriver();

  return Promise.all(
    res.rows.map(async (row) => {
      const nextDeadline: NextDeadlineSummary | null =
        row.next_deadline_id &&
        row.next_deadline_type &&
        row.next_deadline_title &&
        row.next_deadline_valid_until !== null &&
        row.next_deadline_days_remaining !== null
          ? {
              id: row.next_deadline_id,
              type: row.next_deadline_type,
              title: row.next_deadline_title,
              valid_until: row.next_deadline_valid_until,
              days_remaining: Number(row.next_deadline_days_remaining),
              is_overdue: Number(row.next_deadline_days_remaining) < 0,
            }
          : null;

      const primaryThumbUrl = row.primary_thumb_key
        ? (
            await storage.presignGet(row.primary_thumb_key, {
              expiresInSeconds: 900,
              contentType: "image/webp",
            })
          ).url
        : null;

      return {
        ...mapItemBase(row),
        category: mapCategoryRef(row),
        place_name: row.place_name,
        place_path: row.place_path,
        parent_item_name: row.parent_item_name,
        attachments_count: Number(row.attachments_count),
        primary_thumb_url: primaryThumbUrl,
        children_count: Number(row.children_count),
        next_deadline: nextDeadline,
        visible_people: visiblePeopleByItem.get(row.id) ?? [],
        match_snippet: row.match_snippet,
      };
    }),
  );
}

export async function getItemDetailV1(
  auth: AuthContext,
  id: string,
): Promise<ItemDetail | null> {
  const res = await pool.query<RawItemRow>(
    `
    WITH RECURSIVE
      ${buildPlacePathsCte("place_paths")},
      ${buildAccessiblePlacesCte("$2", "accessible_places")}
    SELECT
      i.id, i.place_id, i.parent_item_id, i.category_id, i.name, i.manufacturer,
      cat.slug AS category_slug, cat.name AS category_name, cat.icon AS category_icon,
      i.model, i.serial_number, i.purchased_at, i.purchase_price, i.currency,
      i.status, i.is_private, i.needs_review, i.custom_fields, i.note,
      i.created_at, i.updated_at,
      pp.name AS place_name,
      pp.place_path AS place_path,
      parent.name AS parent_item_name
    FROM items i
    LEFT JOIN categories cat ON cat.id = i.category_id
    LEFT JOIN place_paths pp ON pp.id = i.place_id
    LEFT JOIN items parent ON parent.id = i.parent_item_id
    WHERE i.id = $1
      AND ${buildItemVisibilityPredicate("i", "$2", "accessible_places", auth.scope)}
    LIMIT 1
    `,
    [id, auth.personId],
  );

  const row = res.rows[0];
  if (!row) {
    return null;
  }

  const [directPeopleMap, visiblePeopleMap, eventsRes, attachmentsRes, childrenRes] =
    await Promise.all([
      fetchDirectItemPeople([row.id]),
      fetchVisiblePeopleByItem([row.id]),
      pool.query<RawEventRow>(
        `
        SELECT id, item_id, type, title, starts_at, valid_until, notify_days_before,
               is_resolved, cost, currency, note, created_at
        FROM item_events
        WHERE item_id = $1
        ORDER BY is_resolved ASC, valid_until ASC NULLS LAST, created_at DESC
        `,
        [row.id],
      ),
      pool.query<RawAttachmentRow>(
        `
        SELECT id, item_id, event_id, place_id, type, filename, mime_type,
               size_bytes, sha256, storage_key, thumb_key, extracted_text,
               ai_extraction, ocr_status, extraction_state, created_at
        FROM attachments
        WHERE item_id = $1
        ORDER BY created_at ASC
        `,
        [row.id],
      ),
      pool.query<RawChildItemRow>(
        `
        WITH RECURSIVE
          ${buildPlacePathsCte("place_paths")},
          ${buildAccessiblePlacesCte("$2", "accessible_places")}
        SELECT
          c.id,
          c.name,
          c.category_id,
          cat.slug AS category_slug,
          cat.name AS category_name,
          cat.icon AS category_icon,
          c.status,
          c.place_id,
          pp.name AS place_name,
          pp.place_path AS place_path,
          c.is_private
        FROM items c
        LEFT JOIN categories cat ON cat.id = c.category_id
        LEFT JOIN place_paths pp ON pp.id = c.place_id
        WHERE c.parent_item_id = $1
          AND ${buildItemVisibilityPredicate("c", "$2", "accessible_places", auth.scope)}
        ORDER BY c.name ASC
        `,
        [row.id, auth.personId],
      ),
    ]);

  const storage = getStorageDriver();
  const events: ItemEvent[] = eventsRes.rows.map(mapEventRow);
  const attachments: Attachment[] = await Promise.all(
    attachmentsRes.rows.map(async (attRow) => {
      const base = mapAttachmentRow(attRow);
      const thumbUrl =
        base.thumb_key && !base.thumb_key.startsWith("seed/")
          ? (
              await storage.presignGet(base.thumb_key, {
                expiresInSeconds: 900,
                contentType: "image/webp",
              })
            ).url
          : null;
      return { ...base, thumb_url: thumbUrl };
    }),
  );

  return {
    ...mapItemBase(row),
    category: mapCategoryRef(row),
    place_name: row.place_name,
    place_path: row.place_path,
    parent_item_name: row.parent_item_name,
    people: directPeopleMap.get(row.id) ?? [],
    visible_people: visiblePeopleMap.get(row.id) ?? [],
    events,
    attachments,
    children: childrenRes.rows.map(mapChildItemRow),
  };
}

export async function createItemV1(
  auth: AuthContext,
  input: CreateItemInput,
): Promise<ItemDetail> {
  const ownerPersonIds =
    input.owner_person_ids !== undefined
      ? [...new Set(input.owner_person_ids)]
      : [auth.personId];

  const createdId = await withTransaction(async (client) => {
    const res = await client.query<{ id: string }>(
      `
      INSERT INTO items (
        place_id, parent_item_id, category_id, name, manufacturer, model,
        serial_number, purchased_at, purchase_price, currency, status,
        is_private, needs_review, custom_fields, note
      )
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14::jsonb, $15)
      RETURNING id
      `,
      [
        input.place_id ?? null,
        input.parent_item_id ?? null,
        input.category_id ?? null,
        input.name,
        input.manufacturer ?? null,
        input.model ?? null,
        input.serial_number ?? null,
        input.purchased_at ?? null,
        input.purchase_price ?? null,
        input.currency,
        input.status,
        input.is_private,
        input.needs_review,
        JSON.stringify(input.custom_fields),
        input.note ?? null,
      ],
    );

    const itemId = res.rows[0]!.id;

    for (const personId of ownerPersonIds) {
      await client.query(
        `
        INSERT INTO person_items (person_id, item_id, role)
        VALUES ($1, $2, 'owner')
        ON CONFLICT (person_id, item_id) DO UPDATE SET role = 'owner'
        `,
        [personId, itemId],
      );
    }

    if (input.initial_event) {
      const ev = input.initial_event;
      await client.query(
        `
        INSERT INTO item_events (
          item_id, type, title, starts_at, valid_until,
          notify_days_before, is_resolved, cost, currency, note
        )
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
        `,
        [
          itemId,
          ev.type,
          ev.title,
          ev.starts_at ?? null,
          ev.valid_until ?? null,
          ev.notify_days_before,
          ev.is_resolved,
          ev.cost ?? null,
          ev.currency ?? "CZK",
          ev.note ?? null,
        ],
      );
    }

    return itemId;
  });

  // Read back detail (creator or place member; fallback direct lookup if owner_person_ids excluded auth.personId).
  const detail = await getItemDetailV1(auth, createdId);
  if (detail) {
    return detail;
  }

  const fallbackViewer = ownerPersonIds[0] ?? auth.personId;
  const ownerDetail = await getItemDetailV1(
    { ...auth, personId: fallbackViewer },
    createdId,
  );
  if (!ownerDetail) {
    throw new Error("Nově vytvořená položka nebyla nalezena.");
  }
  return ownerDetail;
}

export async function updateItemV1(
  auth: AuthContext,
  id: string,
  input: UpdateItemInput,
): Promise<ItemDetail | null> {
  const visible = await canPersonViewItem(auth.personId, id, auth.scope);
  if (!visible) {
    return null;
  }

  if (input.parent_item_id !== undefined && input.parent_item_id !== null) {
    if (input.parent_item_id === id) {
      throw new ValidationError("Položka nemůže být nadřazená sama sobě.");
    }
    const cycleRes = await pool.query<{ id: string }>(
      `
      WITH RECURSIVE ancestors AS (
        SELECT id, parent_item_id
        FROM items
        WHERE id = $1
        UNION ALL
        SELECT p.id, p.parent_item_id
        FROM items p
        JOIN ancestors a ON p.id = a.parent_item_id
      )
      SELECT id FROM ancestors WHERE id = $2 LIMIT 1
      `,
      [input.parent_item_id, id],
    );
    if (cycleRes.rows.length > 0) {
      throw new ValidationError("Nelze vytvořit cyklickou vazbu v parent_item_id.");
    }
  }

  const sets: string[] = [];
  const params: unknown[] = [];
  const assign = (column: string, expression: string, value: unknown) => {
    params.push(value);
    sets.push(`${column} = ${expression.replace("$VAL", `$${params.length}`)}`);
  };

  if (input.place_id !== undefined) assign("place_id", "$VAL", input.place_id);
  if (input.parent_item_id !== undefined) assign("parent_item_id", "$VAL", input.parent_item_id);
  if (input.category_id !== undefined) assign("category_id", "$VAL", input.category_id);
  if (input.name !== undefined) assign("name", "$VAL", input.name);
  if (input.manufacturer !== undefined) assign("manufacturer", "$VAL", input.manufacturer);
  if (input.model !== undefined) assign("model", "$VAL", input.model);
  if (input.serial_number !== undefined) assign("serial_number", "$VAL", input.serial_number);
  if (input.purchased_at !== undefined) assign("purchased_at", "$VAL", input.purchased_at);
  if (input.purchase_price !== undefined) assign("purchase_price", "$VAL", input.purchase_price);
  if (input.currency !== undefined) assign("currency", "$VAL", input.currency);
  if (input.status !== undefined) assign("status", "$VAL", input.status);
  if (input.is_private !== undefined) assign("is_private", "$VAL", input.is_private);
  if (input.needs_review !== undefined) assign("needs_review", "$VAL", input.needs_review);
  if (input.note !== undefined) assign("note", "$VAL", input.note);
  if (input.custom_fields !== undefined) {
    assign(
      "custom_fields",
      "jsonb_strip_nulls(coalesce(custom_fields, '{}'::jsonb) || $VAL::jsonb)",
      JSON.stringify(input.custom_fields),
    );
  }

  if (sets.length > 0) {
    params.push(id);
    await pool.query(
      `UPDATE items SET ${sets.join(", ")} WHERE id = $${params.length}`,
      params,
    );
  }

  return getItemDetailV1(auth, id);
}

export async function updateItemPeopleV1(
  auth: AuthContext,
  id: string,
  input: UpdateItemPeopleInput,
): Promise<{
  item_id: string;
  people: ItemPersonSummary[];
  item: ItemDetail | null;
} | null> {
  const visible = await canPersonViewItem(auth.personId, id, auth.scope);
  if (!visible) {
    return null;
  }

  await withTransaction(async (client) => {
    const itemRes = await client.query<{ is_private: boolean }>(
      "SELECT is_private FROM items WHERE id = $1 LIMIT 1 FOR UPDATE",
      [id],
    );
    const row = itemRes.rows[0];
    if (!row) {
      return;
    }
    if (row.is_private && input.people.length === 0) {
      throw new ValidationError(
        "Soukromá položka musí mít přiřazenou alespoň jednu osobu.",
      );
    }

    await client.query("DELETE FROM person_items WHERE item_id = $1", [id]);
    for (const member of input.people) {
      await client.query(
        `
        INSERT INTO person_items (person_id, item_id, role)
        VALUES ($1, $2, $3)
        `,
        [member.person_id, id, member.role],
      );
    }
  });

  const directMap = await fetchDirectItemPeople([id]);
  const updatedDetail = await getItemDetailV1(auth, id);

  return {
    item_id: id,
    people: directMap.get(id) ?? [],
    item: updatedDetail,
  };
}

export async function deleteItemV1(
  auth: AuthContext,
  id: string,
): Promise<boolean> {
  const visible = await canPersonViewItem(auth.personId, id, auth.scope);
  if (!visible) {
    return false;
  }

  const res = await pool.query<{ id: string }>(
    "DELETE FROM items WHERE id = $1 RETURNING id",
    [id],
  );
  return res.rows.length > 0;
}

export async function getAttachmentByIdV1(
  auth: AuthContext,
  id: string,
): Promise<(Attachment & { item_name: string | null }) | null> {
  const res = await pool.query<RawAttachmentRow & { item_name: string | null }>(
    `
    WITH RECURSIVE ${buildAccessiblePlacesCte("$2", "accessible_places")}
    SELECT
      a.id, a.item_id, a.event_id, a.place_id, a.type, a.filename, a.mime_type,
      a.size_bytes, a.sha256, a.storage_key, a.thumb_key, a.extracted_text,
      a.ai_extraction, a.ocr_status, a.extraction_state, a.created_at,
      i.name AS item_name
    FROM attachments a
    LEFT JOIN items i ON i.id = a.item_id
    WHERE a.id = $1
      AND (
        (a.item_id IS NOT NULL AND ${buildItemVisibilityPredicate("i", "$2", "accessible_places", auth.scope)})
        OR (a.item_id IS NULL AND a.place_id IN (SELECT id FROM accessible_places))
      )
    LIMIT 1
    `,
    [id, auth.personId],
  );

  const row = res.rows[0];
  if (!row) {
    return null;
  }

  const base = mapAttachmentRow(row);
  const thumbUrl =
    base.thumb_key && !base.thumb_key.startsWith("seed/")
      ? (
          await getStorageDriver().presignGet(base.thumb_key, {
            expiresInSeconds: 900,
            contentType: "image/webp",
          })
        ).url
      : null;

  return {
    ...base,
    thumb_url: thumbUrl,
    item_name: row.item_name,
  };
}
