/**
 * Shared SQL CTE and predicate builders for hierarchical place paths
 * and per-person item visibility using PostgreSQL WITH RECURSIVE.
 */

export function buildAccessiblePlacesCte(
  personIdParam: string,
  cteName = "accessible_places",
): string {
  return `
    ${cteName} AS (
      SELECT pp.place_id AS id
      FROM person_places pp
      WHERE pp.person_id = ${personIdParam}
      UNION
      SELECT p.id
      FROM places p
      INNER JOIN ${cteName} ap ON p.parent_place_id = ap.id
    )
  `;
}

export function buildPlaceSubtreeCte(
  placeIdParam: string,
  includeSubplaces: boolean,
  cteName = "filter_places",
): string {
  if (!includeSubplaces) {
    return `
      ${cteName} AS (
        SELECT id
        FROM places
        WHERE id = ${placeIdParam}
      )
    `;
  }
  return `
    ${cteName} AS (
      SELECT id
      FROM places
      WHERE id = ${placeIdParam}
      UNION
      SELECT p.id
      FROM places p
      INNER JOIN ${cteName} fp ON p.parent_place_id = fp.id
    )
  `;
}

export function buildPlacePathsCte(cteName = "place_paths"): string {
  return `
    ${cteName} AS (
      SELECT
        p.id,
        p.parent_place_id,
        p.name,
        p.name AS place_path,
        0 AS depth
      FROM places p
      WHERE p.parent_place_id IS NULL
      UNION ALL
      SELECT
        c.id,
        c.parent_place_id,
        c.name,
        pp.place_path || ' -> ' || c.name AS place_path,
        pp.depth + 1 AS depth
      FROM places c
      INNER JOIN ${cteName} pp ON c.parent_place_id = pp.id
    )
  `;
}

/**
 * Item visibility rule for a given person:
 * 1. Person is directly linked in person_items (applies even when is_private = TRUE).
 * 2. Item is not private (is_private = FALSE) AND its place_id is assigned to the person
 *    directly or via any ancestor place in person_places (recursively).
 */
export function buildItemVisibilityPredicate(
  itemAlias: string,
  personIdParam: string,
  accessiblePlacesCte = "accessible_places",
  scope: "person" | "family" = "person",
): string {
  if (scope === "family") {
    return `
      (
        ${itemAlias}.is_private = FALSE
        OR EXISTS (
          SELECT 1
          FROM person_items pi_vis
          WHERE pi_vis.item_id = ${itemAlias}.id
            AND pi_vis.person_id = ${personIdParam}
        )
      )
    `;
  }
  return `
    (
      EXISTS (
        SELECT 1
        FROM person_items pi_vis
        WHERE pi_vis.item_id = ${itemAlias}.id
          AND pi_vis.person_id = ${personIdParam}
      )
      OR (
        ${itemAlias}.is_private = FALSE
        AND ${itemAlias}.place_id IN (SELECT id FROM ${accessiblePlacesCte})
      )
    )
  `;
}
