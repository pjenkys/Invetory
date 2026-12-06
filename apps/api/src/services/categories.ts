import type {
  Category,
  CategoryFieldTemplate,
  CategoryWithCount,
  CreateCategoryInput,
  UpdateCategoryInput,
} from "@inventar/shared";
import { pool } from "../db/pool.js";
import {
  buildAccessiblePlacesCte,
  buildItemVisibilityPredicate,
} from "../db/visibility.js";
import { type AuthContext, resolvePersonScope } from "../middleware/auth.js";
import { toIsoTimestamp } from "./mappers.js";

interface RawCategoryRow {
  id: string;
  slug: string;
  name: string;
  icon: string;
  default_warranty_months: number;
  field_templates: CategoryFieldTemplate[] | null;
  sort_order: number;
  created_at: Date | string;
  updated_at: Date | string;
  item_count?: string | number;
}

function mapCategoryRow(row: RawCategoryRow): Category {
  return {
    id: row.id,
    slug: row.slug,
    name: row.name,
    icon: row.icon,
    default_warranty_months: Number(row.default_warranty_months),
    field_templates: Array.isArray(row.field_templates) ? row.field_templates : [],
    sort_order: Number(row.sort_order),
    created_at: toIsoTimestamp(row.created_at),
    updated_at: toIsoTimestamp(row.updated_at),
  };
}

function normalizeTemplates(
  templates: CategoryFieldTemplate[],
): CategoryFieldTemplate[] {
  const seenKeys = new Set<string>();
  const normalized: CategoryFieldTemplate[] = [];
  for (const tpl of templates) {
    const key = tpl.key.trim();
    const label = tpl.label.trim();
    if (!key || !label || seenKeys.has(key)) continue;
    seenKeys.add(key);
    normalized.push({
      key,
      label,
      ...(tpl.placeholder?.trim() ? { placeholder: tpl.placeholder.trim() } : {}),
      ...(tpl.unit?.trim() ? { unit: tpl.unit.trim() } : {}),
    });
  }
  return normalized;
}

function slugifyCzechName(name: string): string {
  const base = name
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 56);
  return base || "kategorie";
}

async function generateUniqueCategorySlug(name: string): Promise<string> {
  const base = slugifyCzechName(name);
  const existing = await pool.query<{ slug: string }>(
    `SELECT slug FROM categories WHERE slug = $1 OR slug LIKE $2`,
    [base, `${base}_%`],
  );
  const used = new Set(existing.rows.map((r) => r.slug));
  if (!used.has(base)) {
    return base;
  }
  let counter = 2;
  while (used.has(`${base}_${counter}`)) {
    counter += 1;
  }
  return `${base}_${counter}`;
}

export async function listCategoriesV1(
  auth: AuthContext,
  requestedPersonId?: string,
): Promise<CategoryWithCount[]> {
  const scope = resolvePersonScope(auth, requestedPersonId);
  const visibilityScope = requestedPersonId ? "person" : auth.scope;
  const params: unknown[] = [scope.viewerPersonId];
  const cteParts: string[] = [buildAccessiblePlacesCte("$1", "accessible_places")];
  const predicates: string[] = [
    buildItemVisibilityPredicate("i", "$1", "accessible_places", visibilityScope),
  ];

  if (scope.filterPersonId) {
    params.push(scope.filterPersonId);
    const filterIdx = params.length;
    cteParts.push(buildAccessiblePlacesCte(`$${filterIdx}`, "filter_person_places"));
    predicates.push(
      buildItemVisibilityPredicate("i", `$${filterIdx}`, "filter_person_places"),
    );
  }

  cteParts.push(`
    visible_items AS (
      SELECT i.id, i.category_id
      FROM items i
      WHERE ${predicates.join(" AND ")}
    )
  `);

  const res = await pool.query<RawCategoryRow>(
    `
    WITH RECURSIVE ${cteParts.join(",\n")}
    SELECT
      c.id,
      c.slug,
      c.name,
      c.icon,
      c.default_warranty_months,
      c.field_templates,
      c.sort_order,
      c.created_at,
      c.updated_at,
      COUNT(vi.id)::int AS item_count
    FROM categories c
    LEFT JOIN visible_items vi ON vi.category_id = c.id
    GROUP BY c.id
    ORDER BY c.sort_order ASC, c.name ASC
    `,
    params,
  );

  return res.rows.map((row) => ({
    ...mapCategoryRow(row),
    item_count: Number(row.item_count ?? 0),
  }));
}

export async function createCategoryV1(
  input: CreateCategoryInput,
): Promise<Category> {
  const slug = input.slug?.trim() || (await generateUniqueCategorySlug(input.name));
  const templates = normalizeTemplates(input.field_templates ?? []);

  const res = await pool.query<RawCategoryRow>(
    `
    INSERT INTO categories (
      slug, name, icon, default_warranty_months, field_templates, sort_order
    )
    VALUES ($1, $2, $3, $4, $5::jsonb, $6)
    RETURNING
      id, slug, name, icon, default_warranty_months,
      field_templates, sort_order, created_at, updated_at
    `,
    [
      slug,
      input.name,
      input.icon,
      input.default_warranty_months,
      JSON.stringify(templates),
      input.sort_order,
    ],
  );

  return mapCategoryRow(res.rows[0]!);
}

export async function updateCategoryV1(
  id: string,
  input: UpdateCategoryInput,
): Promise<Category | null> {
  const sets: string[] = [];
  const params: unknown[] = [];

  const assign = (column: string, expression: string, value: unknown) => {
    params.push(value);
    sets.push(`${column} = ${expression.replace("$VAL", `$${params.length}`)}`);
  };

  if (input.slug !== undefined) assign("slug", "$VAL", input.slug.trim());
  if (input.name !== undefined) assign("name", "$VAL", input.name);
  if (input.icon !== undefined) assign("icon", "$VAL", input.icon);
  if (input.default_warranty_months !== undefined) {
    assign("default_warranty_months", "$VAL", input.default_warranty_months);
  }
  if (input.field_templates !== undefined) {
    assign(
      "field_templates",
      "$VAL::jsonb",
      JSON.stringify(normalizeTemplates(input.field_templates)),
    );
  }
  if (input.sort_order !== undefined) {
    assign("sort_order", "$VAL", input.sort_order);
  }

  if (sets.length === 0) {
    const existing = await pool.query<RawCategoryRow>(
      `
      SELECT id, slug, name, icon, default_warranty_months,
             field_templates, sort_order, created_at, updated_at
      FROM categories
      WHERE id = $1
      LIMIT 1
      `,
      [id],
    );
    return existing.rows[0] ? mapCategoryRow(existing.rows[0]) : null;
  }

  params.push(id);
  const res = await pool.query<RawCategoryRow>(
    `
    UPDATE categories
    SET ${sets.join(", ")}
    WHERE id = $${params.length}
    RETURNING
      id, slug, name, icon, default_warranty_months,
      field_templates, sort_order, created_at, updated_at
    `,
    params,
  );

  return res.rows[0] ? mapCategoryRow(res.rows[0]) : null;
}

export async function deleteCategoryV1(id: string): Promise<boolean> {
  const res = await pool.query<{ id: string }>(
    `DELETE FROM categories WHERE id = $1 RETURNING id`,
    [id],
  );
  return res.rows.length > 0;
}
