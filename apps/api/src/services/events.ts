import type {
  CreateItemEventBody,
  ItemEvent,
  RenewItemEventInput,
  UpcomingEvent,
  UpcomingEventsQuery,
  UpdateItemEventInput,
} from "@inventar/shared";
import { pool, withTransaction } from "../db/pool.js";
import {
  buildAccessiblePlacesCte,
  buildItemVisibilityPredicate,
  buildPlacePathsCte,
} from "../db/visibility.js";
import { type AuthContext, resolvePersonScope } from "../middleware/auth.js";
import { canPersonViewItem } from "./items.js";
import { type RawEventRow, mapEventRow } from "./mappers.js";

interface UpcomingEventRow extends RawEventRow {
  item_name: string;
  item_place_id: string | null;
  item_place_name: string | null;
  item_place_path: string | null;
  item_is_private: boolean;
  days_remaining: number | null;
  primary_attachment_id: string | null;
}

async function canPersonViewEvent(
  personId: string,
  eventId: string,
  scope: "person" | "family" = "person",
): Promise<RawEventRow | null> {
  const res = await pool.query<RawEventRow>(
    `
    WITH RECURSIVE ${buildAccessiblePlacesCte("$1", "accessible_places")}
    SELECT
      e.id, e.item_id, e.type, e.title, e.starts_at, e.valid_until,
      e.notify_days_before, e.is_resolved, e.cost, e.currency, e.note, e.created_at
    FROM item_events e
    JOIN items i ON i.id = e.item_id
    WHERE e.id = $2
      AND ${buildItemVisibilityPredicate("i", "$1", "accessible_places", scope)}
    LIMIT 1
    `,
    [personId, eventId],
  );
  return res.rows[0] ?? null;
}

export async function listUpcomingEventsV1(
  auth: AuthContext,
  query: UpcomingEventsQuery,
): Promise<UpcomingEvent[]> {
  const scope = resolvePersonScope(auth, query.person_id);
  const visibilityScope = query.person_id ? "person" : auth.scope;
  const params: unknown[] = [scope.viewerPersonId, query.days];
  const cteParts: string[] = [
    buildPlacePathsCte("place_paths"),
    buildAccessiblePlacesCte("$1", "accessible_places"),
  ];
  const whereClauses: string[] = [
    "e.is_resolved = FALSE",
    "e.valid_until IS NOT NULL",
    "e.valid_until <= (CURRENT_DATE + ($2::int * INTERVAL '1 day'))::date",
    buildItemVisibilityPredicate("i", "$1", "accessible_places", visibilityScope),
  ];

  if (!query.include_overdue) {
    whereClauses.push("e.valid_until >= CURRENT_DATE");
  }

  if (scope.filterPersonId) {
    params.push(scope.filterPersonId);
    const filterIdx = params.length;
    cteParts.push(buildAccessiblePlacesCte(`$${filterIdx}`, "filter_person_places"));
    whereClauses.push(
      buildItemVisibilityPredicate("i", `$${filterIdx}`, "filter_person_places"),
    );
  }

  const res = await pool.query<UpcomingEventRow>(
    `
    WITH RECURSIVE ${cteParts.join(",\n")}
    SELECT
      e.id, e.item_id, e.type, e.title, e.starts_at, e.valid_until,
      e.notify_days_before, e.is_resolved, e.cost, e.currency, e.note, e.created_at,
      i.name AS item_name,
      i.place_id AS item_place_id,
      pp.name AS item_place_name,
      pp.place_path AS item_place_path,
      i.is_private AS item_is_private,
      (e.valid_until - CURRENT_DATE)::int AS days_remaining,
      (
        SELECT a.id
        FROM attachments a
        WHERE a.event_id = e.id
           OR (a.item_id = e.item_id AND a.type IN ('receipt', 'warranty'))
        ORDER BY
          (a.event_id = e.id) DESC,
          CASE a.type WHEN 'warranty' THEN 1 WHEN 'receipt' THEN 2 ELSE 3 END,
          a.created_at DESC
        LIMIT 1
      ) AS primary_attachment_id
    FROM item_events e
    JOIN items i ON i.id = e.item_id
    LEFT JOIN place_paths pp ON pp.id = i.place_id
    WHERE ${whereClauses.join(" AND ")}
    ORDER BY e.valid_until ASC, e.created_at ASC
    `,
    params,
  );

  return res.rows.map((row) => {
    const days = row.days_remaining === null ? null : Number(row.days_remaining);
    return {
      ...mapEventRow(row),
      item_name: row.item_name,
      item_place_id: row.item_place_id,
      item_place_name: row.item_place_name,
      item_place_path: row.item_place_path,
      item_is_private: row.item_is_private,
      days_remaining: days,
      is_overdue: days !== null && days < 0,
      primary_attachment_id: row.primary_attachment_id,
    };
  });
}

export async function createEventForItemV1(
  auth: AuthContext,
  itemId: string,
  input: CreateItemEventBody,
): Promise<ItemEvent | null> {
  const visible = await canPersonViewItem(auth.personId, itemId, auth.scope);
  if (!visible) {
    return null;
  }

  const res = await pool.query<RawEventRow>(
    `
    INSERT INTO item_events (
      item_id, type, title, starts_at, valid_until,
      notify_days_before, is_resolved, cost, currency, note
    )
    VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
    RETURNING id, item_id, type, title, starts_at, valid_until,
              notify_days_before, is_resolved, cost, currency, note, created_at
    `,
    [
      itemId,
      input.type,
      input.title,
      input.starts_at ?? null,
      input.valid_until ?? null,
      input.notify_days_before,
      input.is_resolved,
      input.cost ?? null,
      input.currency ?? "CZK",
      input.note ?? null,
    ],
  );
  return mapEventRow(res.rows[0]!);
}

export async function updateEventV1(
  auth: AuthContext,
  eventId: string,
  input: UpdateItemEventInput,
): Promise<ItemEvent | null> {
  const existing = await canPersonViewEvent(auth.personId, eventId, auth.scope);
  if (!existing) {
    return null;
  }

  const sets: string[] = [];
  const params: unknown[] = [];
  const assign = (col: string, val: unknown) => {
    params.push(val);
    sets.push(`${col} = $${params.length}`);
  };

  if (input.type !== undefined) assign("type", input.type);
  if (input.title !== undefined) assign("title", input.title);
  if (input.starts_at !== undefined) assign("starts_at", input.starts_at);
  if (input.valid_until !== undefined) assign("valid_until", input.valid_until);
  if (input.notify_days_before !== undefined) {
    assign("notify_days_before", input.notify_days_before);
  }
  if (input.is_resolved !== undefined) assign("is_resolved", input.is_resolved);
  if (input.cost !== undefined) assign("cost", input.cost);
  if (input.currency !== undefined) assign("currency", input.currency);
  if (input.note !== undefined) assign("note", input.note);

  if (sets.length === 0) {
    return mapEventRow(existing);
  }

  params.push(eventId);
  const res = await pool.query<RawEventRow>(
    `
    UPDATE item_events
    SET ${sets.join(", ")}
    WHERE id = $${params.length}
    RETURNING id, item_id, type, title, starts_at, valid_until,
              notify_days_before, is_resolved, cost, currency, note, created_at
    `,
    params,
  );
  return res.rows[0] ? mapEventRow(res.rows[0]) : null;
}

export async function renewEventV1(
  auth: AuthContext,
  eventId: string,
  input: RenewItemEventInput,
): Promise<{ previous_event: ItemEvent; renewed_event: ItemEvent } | null> {
  const existing = await canPersonViewEvent(auth.personId, eventId, auth.scope);
  if (!existing) {
    return null;
  }

  return withTransaction(async (client) => {
    const prevRes = await client.query<RawEventRow>(
      `
      UPDATE item_events
      SET is_resolved = TRUE
      WHERE id = $1
      RETURNING id, item_id, type, title, starts_at, valid_until,
                notify_days_before, is_resolved, cost, currency, note, created_at
      `,
      [eventId],
    );
    const prev = prevRes.rows[0]!;

    const nextStartsAt =
      input.starts_at !== undefined
        ? input.starts_at
        : (prev.valid_until ?? new Date().toISOString().slice(0, 10));

    const renewedRes = await client.query<RawEventRow>(
      `
      INSERT INTO item_events (
        item_id, type, title, starts_at, valid_until,
        notify_days_before, is_resolved, cost, currency, note
      )
      VALUES ($1, $2, $3, $4, $5, $6, FALSE, $7, $8, $9)
      RETURNING id, item_id, type, title, starts_at, valid_until,
                notify_days_before, is_resolved, cost, currency, note, created_at
      `,
      [
        prev.item_id,
        input.type ?? prev.type,
        input.title ?? prev.title,
        nextStartsAt,
        input.valid_until,
        input.notify_days_before ?? Number(prev.notify_days_before),
        input.cost !== undefined ? input.cost : prev.cost,
        input.currency !== undefined ? input.currency : (prev.currency ?? "CZK"),
        input.note !== undefined ? input.note : prev.note,
      ],
    );

    return {
      previous_event: mapEventRow(prev),
      renewed_event: mapEventRow(renewedRes.rows[0]!),
    };
  });
}
