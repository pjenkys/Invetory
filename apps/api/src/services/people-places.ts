import type {
  CreatePersonInput,
  CreatePlaceInput,
  DeleteItemsMode,
  Person,
  PersonWithCounts,
  Place,
  PlaceMemberSummary,
  PlaceSummary,
  PlaceTreeNode,
  PlacesQuery,
  UpdatePlaceInput,
  UpdatePlaceMembersInput,
} from "@inventar/shared";
import { pool, withTransaction } from "../db/pool.js";
import {
  buildAccessiblePlacesCte,
  buildItemVisibilityPredicate,
  buildPlacePathsCte,
} from "../db/visibility.js";
import type { AuthContext } from "../middleware/auth.js";
import { getStorageDriver } from "../storage/index.js";
import { ValidationError } from "./items.js";
import { toIsoTimestamp } from "./mappers.js";

async function cleanupStorageKeys(
  attachments: Array<{ storage_key: string; thumb_key: string | null }>,
): Promise<void> {
  if (attachments.length === 0) return;
  const storage = getStorageDriver();
  for (const att of attachments) {
    if (!att.storage_key.startsWith("seed/")) {
      await storage.deleteObject(att.storage_key).catch(() => {});
    }
    if (att.thumb_key && !att.thumb_key.startsWith("seed/")) {
      await storage.deleteObject(att.thumb_key).catch(() => {});
    }
  }
}

export async function listPeopleV1(): Promise<PersonWithCounts[]> {
  const res = await pool.query<
    Omit<Person, "created_at" | "updated_at"> & {
      created_at: Date | string;
      updated_at: Date | string;
      places_count: string;
      direct_items_count: string;
    }
  >(
    `
    SELECT
      p.id, p.name, p.nickname, p.email, p.auth_user_id, p.note,
      p.created_at, p.updated_at,
      COUNT(DISTINCT pp.place_id)::text AS places_count,
      COUNT(DISTINCT pi.item_id)::text AS direct_items_count
    FROM people p
    LEFT JOIN person_places pp ON pp.person_id = p.id
    LEFT JOIN person_items pi ON pi.person_id = p.id
    GROUP BY p.id
    ORDER BY p.created_at ASC, p.name ASC
    `,
  );

  return res.rows.map((row) => ({
    id: row.id,
    name: row.name,
    nickname: row.nickname,
    email: row.email,
    auth_user_id: row.auth_user_id,
    note: row.note,
    created_at: toIsoTimestamp(row.created_at),
    updated_at: toIsoTimestamp(row.updated_at),
    places_count: Number(row.places_count),
    direct_items_count: Number(row.direct_items_count),
  }));
}

export async function createPersonV1(input: CreatePersonInput): Promise<Person> {
  const res = await pool.query<
    Omit<Person, "created_at" | "updated_at"> & {
      created_at: Date | string;
      updated_at: Date | string;
    }
  >(
    `
    INSERT INTO people (name, nickname, email, auth_user_id, note)
    VALUES ($1, $2, $3, $4, $5)
    RETURNING id, name, nickname, email, auth_user_id, note, created_at, updated_at
    `,
    [
      input.name,
      input.nickname ?? null,
      input.email ?? null,
      input.auth_user_id ?? null,
      input.note ?? null,
    ],
  );
  const row = res.rows[0]!;
  return {
    ...row,
    created_at: toIsoTimestamp(row.created_at),
    updated_at: toIsoTimestamp(row.updated_at),
  };
}

export async function deletePersonV1(
  auth: AuthContext,
  id: string,
  itemsMode: DeleteItemsMode = "keep",
): Promise<{ deleted: true; id: string; deleted_items_count: number } | null> {
  if (auth.mode === "jwt" && id === auth.personId) {
    throw new ValidationError("Nelze smazat aktuálně přihlášený uživatelský účet.");
  }

  const keysToDelete: Array<{ storage_key: string; thumb_key: string | null }> = [];

  const result = await withTransaction(async (client) => {
    const existsRes = await client.query<{ id: string }>(
      "SELECT id FROM people WHERE id = $1 LIMIT 1",
      [id],
    );
    if (existsRes.rows.length === 0) {
      return null;
    }

    const countRes = await client.query<{ cnt: string }>(
      "SELECT COUNT(*)::text AS cnt FROM people",
    );
    if (Number(countRes.rows[0]?.cnt ?? 0) <= 1) {
      throw new ValidationError("Nelze smazat poslední zbývající osobu v evidenci.");
    }

    let deletedItemsCount = 0;

    if (itemsMode === "delete") {
      // Delete items exclusively owned by this person (no other co-owner in person_items).
      const ownedRes = await client.query<{ id: string }>(
        `
        SELECT i.id
        FROM items i
        WHERE EXISTS (
          SELECT 1
          FROM person_items pi
          WHERE pi.item_id = i.id AND pi.person_id = $1 AND pi.role = 'owner'
        )
        AND NOT EXISTS (
          SELECT 1
          FROM person_items pi2
          WHERE pi2.item_id = i.id AND pi2.person_id <> $1 AND pi2.role = 'owner'
        )
        `,
        [id],
      );
      const itemIds = ownedRes.rows.map((r) => r.id);

      if (itemIds.length > 0) {
        const attRes = await client.query<{
          storage_key: string;
          thumb_key: string | null;
        }>(
          `SELECT storage_key, thumb_key FROM attachments WHERE item_id = ANY($1::uuid[])`,
          [itemIds],
        );
        keysToDelete.push(...attRes.rows);

        const delRes = await client.query(
          `DELETE FROM items WHERE id = ANY($1::uuid[])`,
          [itemIds],
        );
        deletedItemsCount = delRes.rowCount ?? itemIds.length;
      }
    }

    await client.query("DELETE FROM people WHERE id = $1", [id]);

    if (itemsMode === "keep") {
      // Preserved private items whose sole direct owner was just removed would become invisible;
      // switch orphaned private items to non-private so they remain accessible.
      await client.query(
        `
        UPDATE items
        SET is_private = FALSE
        WHERE is_private = TRUE
          AND NOT EXISTS (
            SELECT 1 FROM person_items pi WHERE pi.item_id = items.id
          )
        `,
      );
    }

    return {
      deleted: true as const,
      id,
      deleted_items_count: deletedItemsCount,
    };
  });

  if (result) {
    await cleanupStorageKeys(keysToDelete);
  }

  return result;
}

export async function listPlacesV1(
  auth: AuthContext,
  query: PlacesQuery,
): Promise<PlaceSummary[] | PlaceTreeNode[]> {
  const params: unknown[] = [auth.personId];
  const cteParts: string[] = [
    buildPlacePathsCte("place_paths"),
    buildAccessiblePlacesCte("$1", "accessible_places"),
  ];

  let placeWhere = "";
  if (query.person_id) {
    params.push(query.person_id);
    cteParts.push(buildAccessiblePlacesCte(`$${params.length}`, "filtered_places"));
    placeWhere = "WHERE pl.id IN (SELECT id FROM filtered_places)";
  }

  const res = await pool.query<
    Omit<Place, "created_at" | "updated_at"> & {
      created_at: Date | string;
      updated_at: Date | string;
      parent_place_name: string | null;
      place_path: string;
      item_count: string;
    }
  >(
    `
    WITH RECURSIVE ${cteParts.join(",\n")}
    SELECT
      pl.id,
      pl.parent_place_id,
      pl.name,
      pl.address,
      pl.note,
      pl.created_at,
      pl.updated_at,
      parent_pl.name AS parent_place_name,
      pp_path.place_path,
      COUNT(i.id) FILTER (
        WHERE ${buildItemVisibilityPredicate("i", "$1", "accessible_places", query.person_id ? "person" : auth.scope)}
      )::text AS item_count
    FROM places pl
    JOIN place_paths pp_path ON pp_path.id = pl.id
    LEFT JOIN places parent_pl ON parent_pl.id = pl.parent_place_id
    LEFT JOIN items i ON i.place_id = pl.id
    ${placeWhere}
    GROUP BY pl.id, parent_pl.name, pp_path.place_path, pp_path.depth
    ORDER BY pp_path.depth ASC, pl.name ASC
    `,
    params,
  );

  if (res.rows.length === 0) {
    return [];
  }

  const placeIds = res.rows.map((r) => r.id);
  const membersRes = await pool.query<PlaceMemberSummary & { place_id: string }>(
    `
    SELECT pp.place_id, pp.person_id, p.name, p.nickname, pp.role
    FROM person_places pp
    JOIN people p ON p.id = pp.person_id
    WHERE pp.place_id = ANY($1::uuid[])
    ORDER BY
      CASE pp.role WHEN 'owner' THEN 1 WHEN 'resident' THEN 2 WHEN 'member' THEN 3 ELSE 4 END,
      p.name ASC
    `,
    [placeIds],
  );

  const membersByPlace = new Map<string, PlaceMemberSummary[]>();
  for (const row of membersRes.rows) {
    const list = membersByPlace.get(row.place_id) ?? [];
    list.push({
      person_id: row.person_id,
      name: row.name,
      nickname: row.nickname,
      role: row.role,
    });
    membersByPlace.set(row.place_id, list);
  }

  const flatPlaces: PlaceSummary[] = res.rows.map((row) => ({
    id: row.id,
    parent_place_id: row.parent_place_id,
    name: row.name,
    address: row.address,
    note: row.note,
    created_at: toIsoTimestamp(row.created_at),
    updated_at: toIsoTimestamp(row.updated_at),
    parent_place_name: row.parent_place_name,
    place_path: row.place_path,
    members: membersByPlace.get(row.id) ?? [],
    item_count: Number(row.item_count),
  }));

  if (!query.tree) {
    return flatPlaces;
  }

  const nodesById = new Map<string, PlaceTreeNode>();
  for (const place of flatPlaces) {
    nodesById.set(place.id, { ...place, children: [] });
  }

  const roots: PlaceTreeNode[] = [];
  for (const place of flatPlaces) {
    const node = nodesById.get(place.id)!;
    if (place.parent_place_id && nodesById.has(place.parent_place_id)) {
      nodesById.get(place.parent_place_id)!.children.push(node);
    } else {
      roots.push(node);
    }
  }

  return roots;
}

export async function createPlaceV1(
  auth: AuthContext,
  input: CreatePlaceInput,
): Promise<PlaceSummary> {
  const createdId = await withTransaction(async (client) => {
    const res = await client.query<{ id: string }>(
      `
      INSERT INTO places (parent_place_id, name, address, note)
      VALUES ($1, $2, $3, $4)
      RETURNING id
      `,
      [
        input.parent_place_id ?? null,
        input.name,
        input.address ?? null,
        input.note ?? null,
      ],
    );
    const placeId = res.rows[0]!.id;

    if (input.members && input.members.length > 0) {
      for (const m of input.members) {
        await client.query(
          `
          INSERT INTO person_places (person_id, place_id, role)
          VALUES ($1, $2, $3)
          ON CONFLICT (person_id, place_id) DO UPDATE SET role = EXCLUDED.role
          `,
          [m.person_id, placeId, m.role],
        );
      }
    }

    return placeId;
  });

  const all = (await listPlacesV1(auth, { tree: false })) as PlaceSummary[];
  const found = all.find((p) => p.id === createdId);
  if (!found) {
    throw new Error("Nově vytvořené místo nebylo nalezeno.");
  }
  return found;
}

export async function updatePlaceV1(
  id: string,
  input: UpdatePlaceInput,
): Promise<Place | null> {
  if (input.parent_place_id !== undefined && input.parent_place_id !== null) {
    if (input.parent_place_id === id) {
      throw new ValidationError("Místo nemůže být nadřazené samo sobě.");
    }
    const cycleRes = await pool.query<{ id: string }>(
      `
      WITH RECURSIVE ancestors AS (
        SELECT id, parent_place_id
        FROM places
        WHERE id = $1
        UNION ALL
        SELECT p.id, p.parent_place_id
        FROM places p
        JOIN ancestors a ON p.id = a.parent_place_id
      )
      SELECT id FROM ancestors WHERE id = $2 LIMIT 1
      `,
      [input.parent_place_id, id],
    );
    if (cycleRes.rows.length > 0) {
      throw new ValidationError("Nelze vytvořit cyklickou vazbu v hierarchii míst.");
    }
  }

  const sets: string[] = [];
  const params: unknown[] = [];
  const assign = (col: string, val: unknown) => {
    params.push(val);
    sets.push(`${col} = $${params.length}`);
  };

  if (input.parent_place_id !== undefined) assign("parent_place_id", input.parent_place_id);
  if (input.name !== undefined) assign("name", input.name);
  if (input.address !== undefined) assign("address", input.address);
  if (input.note !== undefined) assign("note", input.note);

  if (sets.length === 0) {
    const existingRes = await pool.query<
      Omit<Place, "created_at" | "updated_at"> & {
        created_at: Date | string;
        updated_at: Date | string;
      }
    >(
      "SELECT id, parent_place_id, name, address, note, created_at, updated_at FROM places WHERE id = $1",
      [id],
    );
    const existing = existingRes.rows[0];
    return existing
      ? {
          ...existing,
          created_at: toIsoTimestamp(existing.created_at),
          updated_at: toIsoTimestamp(existing.updated_at),
        }
      : null;
  }

  params.push(id);
  const res = await pool.query<
    Omit<Place, "created_at" | "updated_at"> & {
      created_at: Date | string;
      updated_at: Date | string;
    }
  >(
    `
    UPDATE places
    SET ${sets.join(", ")}
    WHERE id = $${params.length}
    RETURNING id, parent_place_id, name, address, note, created_at, updated_at
    `,
    params,
  );
  const row = res.rows[0];
  return row
    ? {
        ...row,
        created_at: toIsoTimestamp(row.created_at),
        updated_at: toIsoTimestamp(row.updated_at),
      }
    : null;
}

export async function updatePlaceMembersV1(
  placeId: string,
  input: UpdatePlaceMembersInput,
): Promise<{ place_id: string; members: PlaceMemberSummary[] } | null> {
  const exists = await pool.query<{ id: string }>(
    "SELECT id FROM places WHERE id = $1 LIMIT 1",
    [placeId],
  );
  if (exists.rows.length === 0) {
    return null;
  }

  await withTransaction(async (client) => {
    await client.query("DELETE FROM person_places WHERE place_id = $1", [placeId]);
    for (const member of input.members) {
      await client.query(
        `
        INSERT INTO person_places (person_id, place_id, role)
        VALUES ($1, $2, $3)
        `,
        [member.person_id, placeId, member.role],
      );
    }
  });

  const membersRes = await pool.query<PlaceMemberSummary>(
    `
    SELECT pp.person_id, p.name, p.nickname, pp.role
    FROM person_places pp
    JOIN people p ON p.id = pp.person_id
    WHERE pp.place_id = $1
    ORDER BY
      CASE pp.role WHEN 'owner' THEN 1 WHEN 'resident' THEN 2 WHEN 'member' THEN 3 ELSE 4 END,
      p.name ASC
    `,
    [placeId],
  );

  return {
    place_id: placeId,
    members: membersRes.rows,
  };
}

export async function deletePlaceV1(
  id: string,
  itemsMode: DeleteItemsMode = "keep",
): Promise<{
  deleted: true;
  id: string;
  deleted_places_count: number;
  deleted_items_count: number;
} | null> {
  const keysToDelete: Array<{ storage_key: string; thumb_key: string | null }> = [];

  const result = await withTransaction(async (client) => {
    const subtreeRes = await client.query<{ id: string }>(
      `
      WITH RECURSIVE subtree AS (
        SELECT id FROM places WHERE id = $1
        UNION ALL
        SELECT p.id FROM places p
        INNER JOIN subtree s ON p.parent_place_id = s.id
      )
      SELECT id FROM subtree
      `,
      [id],
    );
    if (subtreeRes.rows.length === 0) {
      return null;
    }

    const placeIds = subtreeRes.rows.map((r) => r.id);
    let deletedItemsCount = 0;

    // Collect place attachments that cascade on place deletion
    const placeAttRes = await client.query<{
      storage_key: string;
      thumb_key: string | null;
    }>(
      `SELECT storage_key, thumb_key FROM attachments WHERE place_id = ANY($1::uuid[])`,
      [placeIds],
    );
    keysToDelete.push(...placeAttRes.rows);

    if (itemsMode === "delete") {
      const itemsRes = await client.query<{ id: string }>(
        `SELECT id FROM items WHERE place_id = ANY($1::uuid[])`,
        [placeIds],
      );
      const itemIds = itemsRes.rows.map((r) => r.id);

      if (itemIds.length > 0) {
        const itemAttRes = await client.query<{
          storage_key: string;
          thumb_key: string | null;
        }>(
          `SELECT storage_key, thumb_key FROM attachments WHERE item_id = ANY($1::uuid[])`,
          [itemIds],
        );
        keysToDelete.push(...itemAttRes.rows);

        const delItemsRes = await client.query(
          `DELETE FROM items WHERE id = ANY($1::uuid[])`,
          [itemIds],
        );
        deletedItemsCount = delItemsRes.rowCount ?? itemIds.length;
      }
    }

    const delPlacesRes = await client.query(
      `DELETE FROM places WHERE id = ANY($1::uuid[])`,
      [placeIds],
    );

    return {
      deleted: true as const,
      id,
      deleted_places_count: delPlacesRes.rowCount ?? placeIds.length,
      deleted_items_count: deletedItemsCount,
    };
  });

  if (result) {
    await cleanupStorageKeys(keysToDelete);
  }

  return result;
}
