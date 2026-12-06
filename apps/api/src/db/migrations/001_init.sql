-- 001_init.sql: Initial schema for Inventar (PostgreSQL 16)

CREATE EXTENSION IF NOT EXISTS pgcrypto SCHEMA public;
CREATE EXTENSION IF NOT EXISTS pg_trgm SCHEMA public;
CREATE EXTENSION IF NOT EXISTS unaccent SCHEMA public;

-- Immutable wrapper around unaccent() required for generated columns and functional indexes.
CREATE OR REPLACE FUNCTION immutable_unaccent(input text)
RETURNS text
LANGUAGE sql
IMMUTABLE
PARALLEL SAFE
STRICT
AS $$
  SELECT public.unaccent('public.unaccent'::regdictionary, input);
$$;

-- Shared trigger helper to keep updated_at fresh on row updates.
CREATE OR REPLACE FUNCTION set_updated_at()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$;

-- 1. People
CREATE TABLE IF NOT EXISTS people (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL,
  nickname TEXT,
  email TEXT UNIQUE,
  auth_user_id UUID UNIQUE,
  note TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

DROP TRIGGER IF EXISTS trg_people_updated_at ON people;
CREATE TRIGGER trg_people_updated_at
  BEFORE UPDATE ON people
  FOR EACH ROW
  EXECUTE FUNCTION set_updated_at();

-- 2. Places
CREATE TABLE IF NOT EXISTS places (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  parent_place_id UUID REFERENCES places(id) ON DELETE SET NULL,
  name TEXT NOT NULL,
  address TEXT,
  note TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT chk_places_not_self_parent CHECK (parent_place_id IS DISTINCT FROM id)
);

CREATE INDEX IF NOT EXISTS idx_places_parent_place_id
  ON places (parent_place_id);

DROP TRIGGER IF EXISTS trg_places_updated_at ON places;
CREATE TRIGGER trg_places_updated_at
  BEFORE UPDATE ON places
  FOR EACH ROW
  EXECUTE FUNCTION set_updated_at();

-- 3. Items
CREATE TABLE IF NOT EXISTS items (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  place_id UUID REFERENCES places(id) ON DELETE SET NULL,
  parent_item_id UUID REFERENCES items(id) ON DELETE SET NULL,
  name TEXT NOT NULL,
  category TEXT,
  manufacturer TEXT,
  model TEXT,
  serial_number TEXT,
  purchased_at DATE,
  purchase_price NUMERIC(12, 2),
  currency CHAR(3) NOT NULL DEFAULT 'CZK',
  status TEXT NOT NULL DEFAULT 'active'
    CHECK (status IN ('active', 'lent', 'sold', 'disposed', 'in_service')),
  is_private BOOLEAN NOT NULL DEFAULT FALSE,
  needs_review BOOLEAN NOT NULL DEFAULT FALSE,
  custom_fields JSONB NOT NULL DEFAULT '{}'::jsonb,
  note TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT chk_items_not_self_parent CHECK (parent_item_id IS DISTINCT FROM id)
);

CREATE INDEX IF NOT EXISTS idx_items_place_id
  ON items (place_id);

CREATE INDEX IF NOT EXISTS idx_items_parent_item_id
  ON items (parent_item_id);

CREATE INDEX IF NOT EXISTS idx_items_custom_fields_gin
  ON items USING GIN (custom_fields jsonb_path_ops);

CREATE INDEX IF NOT EXISTS idx_items_name_trgm
  ON items USING GIN (immutable_unaccent(name) gin_trgm_ops);

CREATE INDEX IF NOT EXISTS idx_items_search_text_trgm
  ON items USING GIN (
    immutable_unaccent(
      coalesce(name, '') || ' ' ||
      coalesce(category, '') || ' ' ||
      coalesce(manufacturer, '') || ' ' ||
      coalesce(model, '') || ' ' ||
      coalesce(serial_number, '') || ' ' ||
      coalesce(note, '')
    ) gin_trgm_ops
  );

DROP TRIGGER IF EXISTS trg_items_updated_at ON items;
CREATE TRIGGER trg_items_updated_at
  BEFORE UPDATE ON items
  FOR EACH ROW
  EXECUTE FUNCTION set_updated_at();

-- 4. Item events (warranties, inspections, services, etc.)
CREATE TABLE IF NOT EXISTS item_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  item_id UUID NOT NULL REFERENCES items(id) ON DELETE CASCADE,
  type TEXT NOT NULL
    CHECK (type IN ('warranty', 'extended_warranty', 'service', 'inspection', 'insurance', 'claim', 'other')),
  title TEXT NOT NULL,
  starts_at DATE,
  valid_until DATE,
  notify_days_before INTEGER NOT NULL DEFAULT 30,
  is_resolved BOOLEAN NOT NULL DEFAULT FALSE,
  cost NUMERIC(12, 2),
  currency CHAR(3) DEFAULT 'CZK',
  note TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_item_events_item_id
  ON item_events (item_id);

CREATE INDEX IF NOT EXISTS idx_item_events_active_deadlines
  ON item_events (valid_until ASC)
  WHERE is_resolved = FALSE AND valid_until IS NOT NULL;

-- 5. Attachments
CREATE TABLE IF NOT EXISTS attachments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  item_id UUID REFERENCES items(id) ON DELETE CASCADE,
  event_id UUID REFERENCES item_events(id) ON DELETE SET NULL,
  place_id UUID REFERENCES places(id) ON DELETE CASCADE,
  type TEXT NOT NULL
    CHECK (type IN ('receipt', 'warranty', 'manual', 'screenshot', 'photo', 'contract', 'other')),
  filename TEXT NOT NULL,
  mime_type TEXT NOT NULL,
  size_bytes BIGINT NOT NULL CHECK (size_bytes >= 0),
  sha256 CHAR(64),
  storage_key TEXT NOT NULL UNIQUE,
  thumb_key TEXT,
  extracted_text TEXT,
  ai_extraction JSONB,
  ocr_status TEXT NOT NULL DEFAULT 'uploading'
    CHECK (ocr_status IN ('uploading', 'pending', 'done', 'failed', 'skipped')),
  search_vector tsvector GENERATED ALWAYS AS (
    setweight(to_tsvector('simple', immutable_unaccent(coalesce(filename, ''))), 'A') ||
    setweight(to_tsvector('simple', immutable_unaccent(coalesce(extracted_text, ''))), 'B')
  ) STORED,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT chk_attachments_target CHECK (item_id IS NOT NULL OR place_id IS NOT NULL)
);

CREATE INDEX IF NOT EXISTS idx_attachments_item_id
  ON attachments (item_id);

CREATE INDEX IF NOT EXISTS idx_attachments_event_id
  ON attachments (event_id);

CREATE INDEX IF NOT EXISTS idx_attachments_place_id
  ON attachments (place_id);

CREATE INDEX IF NOT EXISTS idx_attachments_sha256
  ON attachments (sha256);

CREATE INDEX IF NOT EXISTS idx_attachments_search_vector_gin
  ON attachments USING GIN (search_vector);

-- 6. M:N association tables
CREATE TABLE IF NOT EXISTS person_places (
  person_id UUID NOT NULL REFERENCES people(id) ON DELETE CASCADE,
  place_id UUID NOT NULL REFERENCES places(id) ON DELETE CASCADE,
  role TEXT NOT NULL CHECK (role IN ('owner', 'resident', 'member', 'viewer')),
  PRIMARY KEY (person_id, place_id)
);

CREATE INDEX IF NOT EXISTS idx_person_places_place_id
  ON person_places (place_id);

CREATE TABLE IF NOT EXISTS person_items (
  person_id UUID NOT NULL REFERENCES people(id) ON DELETE CASCADE,
  item_id UUID NOT NULL REFERENCES items(id) ON DELETE CASCADE,
  role TEXT NOT NULL CHECK (role IN ('owner', 'primary_user', 'borrower')),
  PRIMARY KEY (person_id, item_id)
);

CREATE INDEX IF NOT EXISTS idx_person_items_item_id
  ON person_items (item_id);
