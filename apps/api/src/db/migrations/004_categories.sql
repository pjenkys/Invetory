-- 004_categories.sql: Categories with field_templates, default warranties, and migration from items.category

CREATE TABLE IF NOT EXISTS categories (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  slug TEXT UNIQUE NOT NULL,
  name TEXT NOT NULL,
  icon TEXT NOT NULL DEFAULT 'package',
  default_warranty_months INTEGER NOT NULL DEFAULT 24 CHECK (default_warranty_months >= 0),
  field_templates JSONB NOT NULL DEFAULT '[]'::jsonb,
  sort_order INTEGER NOT NULL DEFAULT 100,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

DROP TRIGGER IF EXISTS trg_categories_updated_at ON categories;
CREATE TRIGGER trg_categories_updated_at
  BEFORE UPDATE ON categories
  FOR EACH ROW
  EXECUTE FUNCTION set_updated_at();

INSERT INTO categories (id, slug, name, icon, default_warranty_months, field_templates, sort_order)
VALUES
  (
    '60000000-0000-4000-8000-000000000001',
    'electronics',
    'Elektronika',
    'tv',
    24,
    '[
      {"key":"diagonal_inch","label":"Úhlopříčka","placeholder":"55","unit":"\""},
      {"key":"power_w","label":"Příkon","placeholder":"120","unit":"W"},
      {"key":"resolution","label":"Rozlišení","placeholder":"4K UHD"}
    ]'::jsonb,
    10
  ),
  (
    '60000000-0000-4000-8000-000000000002',
    'vehicle',
    'Auto a moto',
    'car',
    24,
    '[
      {"key":"spz","label":"SPZ","placeholder":"4A2 8910"},
      {"key":"vin","label":"VIN","placeholder":"TMBJJ7NE5K0123456"},
      {"key":"tyre_size","label":"Rozměr pneu","placeholder":"205/55 R16"},
      {"key":"mileage","label":"Nájezd","placeholder":"85000","unit":"km"}
    ]'::jsonb,
    20
  ),
  (
    '60000000-0000-4000-8000-000000000003',
    'sports',
    'Sportovní vybavení',
    'bike',
    24,
    '[
      {"key":"size","label":"Velikost","placeholder":"L / 56 cm"},
      {"key":"weight","label":"Hmotnost","placeholder":"11.5","unit":"kg"},
      {"key":"last_service","label":"Poslední servis","placeholder":"2026-04-01"}
    ]'::jsonb,
    30
  ),
  (
    '60000000-0000-4000-8000-000000000004',
    'appliances',
    'Spotřebiče a kuchyně',
    'refrigerator',
    24,
    '[
      {"key":"energy_class","label":"Energetická třída","placeholder":"A+"},
      {"key":"capacity","label":"Objem / kapacita","placeholder":"8 kg"},
      {"key":"power_w","label":"Příkon","placeholder":"1800","unit":"W"}
    ]'::jsonb,
    40
  ),
  (
    '60000000-0000-4000-8000-000000000005',
    'tools',
    'Nářadí a dílna',
    'wrench',
    24,
    '[
      {"key":"battery_platform","label":"Aku systém","placeholder":"Makita LXT 18V"},
      {"key":"voltage","label":"Napětí","placeholder":"18","unit":"V"},
      {"key":"power_w","label":"Výkon","placeholder":"750","unit":"W"}
    ]'::jsonb,
    50
  ),
  (
    '60000000-0000-4000-8000-000000000006',
    'photo_audio',
    'Foto a audio',
    'camera',
    24,
    '[
      {"key":"mount_type","label":"Bajonet / konektor","placeholder":"Sony E / HDMI ARC"},
      {"key":"sensor_mp","label":"Rozlišení / výkon","placeholder":"24 Mpx"},
      {"key":"impedance_ohm","label":"Impedance","placeholder":"32","unit":"Ω"}
    ]'::jsonb,
    60
  ),
  (
    '60000000-0000-4000-8000-000000000007',
    'furniture',
    'Nábytek a domov',
    'armchair',
    24,
    '[
      {"key":"dimensions","label":"Rozměry","placeholder":"200 x 90 x 75 cm"},
      {"key":"material","label":"Materiál","placeholder":"Masiv dub"},
      {"key":"color","label":"Barva / dekor","placeholder":"Přírodní"}
    ]'::jsonb,
    70
  ),
  (
    '60000000-0000-4000-8000-000000000008',
    'other',
    'Ostatní',
    'package',
    24,
    '[]'::jsonb,
    80
  )
ON CONFLICT (slug) DO NOTHING;

ALTER TABLE items
  ADD COLUMN IF NOT EXISTS category_id UUID REFERENCES categories(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_items_category
  ON items (category_id);

-- Safely map existing text values from items.category (if column still exists) before dropping it.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'items' AND column_name = 'category'
  ) THEN
    UPDATE items i
    SET category_id = c.id
    FROM categories c
    WHERE i.category_id IS NULL
      AND i.category IS NOT NULL
      AND c.slug = CASE lower(immutable_unaccent(trim(i.category)))
        WHEN 'electronics' THEN 'electronics'
        WHEN 'elektronika' THEN 'electronics'
        WHEN 'vehicle' THEN 'vehicle'
        WHEN 'vehicle_part' THEN 'vehicle'
        WHEN 'auto-moto' THEN 'vehicle'
        WHEN 'auto a moto' THEN 'vehicle'
        WHEN 'sports' THEN 'sports'
        WHEN 'sport' THEN 'sports'
        WHEN 'sportovni vybaveni' THEN 'sports'
        WHEN 'appliances' THEN 'appliances'
        WHEN 'spotrebice' THEN 'appliances'
        WHEN 'kuchyne' THEN 'appliances'
        WHEN 'spotrebice a kuchyne' THEN 'appliances'
        WHEN 'tools' THEN 'tools'
        WHEN 'naradi' THEN 'tools'
        WHEN 'naradi a dilna' THEN 'tools'
        WHEN 'photo_audio' THEN 'photo_audio'
        WHEN 'foto' THEN 'photo_audio'
        WHEN 'audio' THEN 'photo_audio'
        WHEN 'foto a audio' THEN 'photo_audio'
        WHEN 'furniture' THEN 'furniture'
        WHEN 'nabytek' THEN 'furniture'
        WHEN 'nabytek a domov' THEN 'furniture'
        ELSE 'other'
      END;

    DROP INDEX IF EXISTS idx_items_search_text_trgm;
    ALTER TABLE items DROP COLUMN category;
  END IF;
END
$$;

CREATE INDEX IF NOT EXISTS idx_items_search_text_trgm
  ON items USING GIN (
    immutable_unaccent(
      coalesce(name, '') || ' ' ||
      coalesce(manufacturer, '') || ' ' ||
      coalesce(model, '') || ' ' ||
      coalesce(serial_number, '') || ' ' ||
      coalesce(note, '')
    ) gin_trgm_ops
  );
