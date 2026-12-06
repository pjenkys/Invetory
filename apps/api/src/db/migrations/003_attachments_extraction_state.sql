-- 003_attachments_extraction_state.sql: Track user confirmation/dismissal of AI extractions

ALTER TABLE attachments
  ADD COLUMN IF NOT EXISTS extraction_state TEXT NOT NULL DEFAULT 'pending'
  CHECK (extraction_state IN ('pending', 'applied', 'dismissed'));
