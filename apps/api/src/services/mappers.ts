import type {
  Attachment,
  CategoryRef,
  ChildItemSummary,
  Item,
  ItemEvent,
  ItemPersonSummary,
  PersonItemRole,
  PersonPlaceRole,
  VisiblePersonSummary,
} from "@inventar/shared";
import { pool } from "../db/pool.js";

export interface RawItemRow {
  id: string;
  place_id: string | null;
  parent_item_id: string | null;
  category_id: string | null;
  category_slug: string | null;
  category_name: string | null;
  category_icon: string | null;
  name: string;
  manufacturer: string | null;
  model: string | null;
  serial_number: string | null;
  purchased_at: string | null;
  purchase_price: string | number | null;
  currency: string;
  status: Item["status"];
  is_private: boolean;
  needs_review: boolean;
  custom_fields: Record<string, unknown>;
  note: string | null;
  created_at: Date | string;
  updated_at: Date | string;
  place_name: string | null;
  place_path: string | null;
  parent_item_name: string | null;
}

export interface RawEventRow {
  id: string;
  item_id: string;
  type: ItemEvent["type"];
  title: string;
  starts_at: string | null;
  valid_until: string | null;
  notify_days_before: number;
  is_resolved: boolean;
  cost: string | number | null;
  currency: string | null;
  note: string | null;
  created_at: Date | string;
}

export interface RawAttachmentRow {
  id: string;
  item_id: string | null;
  event_id: string | null;
  place_id: string | null;
  type: Attachment["type"];
  filename: string;
  mime_type: string;
  size_bytes: string | number;
  sha256: string | null;
  storage_key: string;
  thumb_key: string | null;
  extracted_text: string | null;
  ai_extraction: Record<string, unknown> | null;
  ocr_status: Attachment["ocr_status"];
  extraction_state: Attachment["extraction_state"];
  created_at: Date | string;
}

export function toIsoTimestamp(value: Date | string): string {
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

export function mapCategoryRef(row: {
  category_id: string | null;
  category_slug: string | null;
  category_name: string | null;
  category_icon: string | null;
}): CategoryRef | null {
  if (!row.category_id || !row.category_slug || !row.category_name || !row.category_icon) {
    return null;
  }
  return {
    id: row.category_id,
    slug: row.category_slug,
    name: row.category_name,
    icon: row.category_icon,
  };
}

export function mapItemBase(row: RawItemRow): Item {
  return {
    id: row.id,
    place_id: row.place_id,
    parent_item_id: row.parent_item_id,
    category_id: row.category_id,
    name: row.name,
    manufacturer: row.manufacturer,
    model: row.model,
    serial_number: row.serial_number,
    purchased_at: row.purchased_at,
    purchase_price: row.purchase_price === null ? null : Number(row.purchase_price),
    currency: row.currency,
    status: row.status,
    is_private: row.is_private,
    needs_review: row.needs_review,
    custom_fields: row.custom_fields ?? {},
    note: row.note,
    created_at: toIsoTimestamp(row.created_at),
    updated_at: toIsoTimestamp(row.updated_at),
  };
}

export function mapEventRow(row: RawEventRow): ItemEvent {
  return {
    id: row.id,
    item_id: row.item_id,
    type: row.type,
    title: row.title,
    starts_at: row.starts_at,
    valid_until: row.valid_until,
    notify_days_before: Number(row.notify_days_before),
    is_resolved: row.is_resolved,
    cost: row.cost === null ? null : Number(row.cost),
    currency: row.currency,
    note: row.note,
    created_at: toIsoTimestamp(row.created_at),
  };
}

export function mapAttachmentRow(row: RawAttachmentRow): Attachment {
  return {
    id: row.id,
    item_id: row.item_id,
    event_id: row.event_id,
    place_id: row.place_id,
    type: row.type,
    filename: row.filename,
    mime_type: row.mime_type,
    size_bytes: Number(row.size_bytes),
    sha256: row.sha256,
    storage_key: row.storage_key,
    thumb_key: row.thumb_key,
    extracted_text: row.extracted_text,
    ai_extraction: row.ai_extraction,
    ocr_status: row.ocr_status,
    extraction_state: row.extraction_state ?? "pending",
    created_at: toIsoTimestamp(row.created_at),
  };
}

export async function fetchVisiblePeopleByItem(
  itemIds: string[],
): Promise<Map<string, VisiblePersonSummary[]>> {
  const result = new Map<string, VisiblePersonSummary[]>();
  if (itemIds.length === 0) {
    return result;
  }

  // Compute everyone who can see each item via direct person_items OR (when public) recursive place ancestors.
  const res = await pool.query<{
    item_id: string;
    person_id: string;
    name: string;
    nickname: string | null;
    item_role: PersonItemRole | null;
    place_role: PersonPlaceRole | null;
  }>(
    `
    WITH RECURSIVE place_ancestors AS (
      SELECT i.id AS item_id, i.place_id AS ancestor_place_id, 0 AS depth
      FROM items i
      WHERE i.id = ANY($1::uuid[])
        AND i.is_private = FALSE
        AND i.place_id IS NOT NULL
      UNION ALL
      SELECT pa.item_id, p.parent_place_id AS ancestor_place_id, pa.depth + 1
      FROM place_ancestors pa
      JOIN places p ON p.id = pa.ancestor_place_id
      WHERE p.parent_place_id IS NOT NULL
    ),
    place_access AS (
      SELECT DISTINCT ON (pa.item_id, pp.person_id)
        pa.item_id,
        pp.person_id,
        pp.role AS place_role
      FROM place_ancestors pa
      JOIN person_places pp ON pp.place_id = pa.ancestor_place_id
      ORDER BY
        pa.item_id,
        pp.person_id,
        pa.depth ASC,
        CASE pp.role WHEN 'owner' THEN 1 WHEN 'resident' THEN 2 WHEN 'member' THEN 3 ELSE 4 END
    ),
    combined AS (
      SELECT
        coalesce(pi.item_id, pa.item_id) AS item_id,
        coalesce(pi.person_id, pa.person_id) AS person_id,
        pi.role AS item_role,
        pa.place_role
      FROM (
        SELECT item_id, person_id, role
        FROM person_items
        WHERE item_id = ANY($1::uuid[])
      ) pi
      FULL OUTER JOIN place_access pa
        ON pa.item_id = pi.item_id AND pa.person_id = pi.person_id
    )
    SELECT
      c.item_id,
      c.person_id,
      p.name,
      p.nickname,
      c.item_role,
      c.place_role
    FROM combined c
    JOIN people p ON p.id = c.person_id
    ORDER BY
      CASE c.item_role WHEN 'owner' THEN 1 WHEN 'primary_user' THEN 2 WHEN 'borrower' THEN 3 ELSE 4 END,
      CASE c.place_role WHEN 'owner' THEN 1 WHEN 'resident' THEN 2 WHEN 'member' THEN 3 WHEN 'viewer' THEN 4 ELSE 5 END,
      p.name ASC
    `,
    [itemIds],
  );

  for (const row of res.rows) {
    const list = result.get(row.item_id) ?? [];
    list.push({
      person_id: row.person_id,
      name: row.name,
      nickname: row.nickname,
      item_role: row.item_role,
      place_role: row.place_role,
    });
    result.set(row.item_id, list);
  }

  return result;
}

export async function fetchDirectItemPeople(
  itemIds: string[],
): Promise<Map<string, ItemPersonSummary[]>> {
  const result = new Map<string, ItemPersonSummary[]>();
  if (itemIds.length === 0) {
    return result;
  }

  const res = await pool.query<ItemPersonSummary & { item_id: string }>(
    `
    SELECT pi.item_id, pi.person_id, p.name, p.nickname, pi.role
    FROM person_items pi
    JOIN people p ON p.id = pi.person_id
    WHERE pi.item_id = ANY($1::uuid[])
    ORDER BY CASE pi.role WHEN 'owner' THEN 1 WHEN 'primary_user' THEN 2 ELSE 3 END, p.name ASC
    `,
    [itemIds],
  );

  for (const row of res.rows) {
    const list = result.get(row.item_id) ?? [];
    list.push({
      person_id: row.person_id,
      name: row.name,
      nickname: row.nickname,
      role: row.role,
    });
    result.set(row.item_id, list);
  }

  return result;
}

export interface RawChildItemRow {
  id: string;
  name: string;
  category_id: string | null;
  category_slug: string | null;
  category_name: string | null;
  category_icon: string | null;
  status: Item["status"];
  place_id: string | null;
  place_name: string | null;
  place_path: string | null;
  is_private: boolean;
}

export function mapChildItemRow(row: RawChildItemRow): ChildItemSummary {
  return {
    id: row.id,
    name: row.name,
    category: mapCategoryRef(row),
    status: row.status,
    place_id: row.place_id,
    place_name: row.place_name,
    place_path: row.place_path,
    is_private: row.is_private,
  };
}

export type ChildItemRow = ChildItemSummary & { parent_item_id: string };
