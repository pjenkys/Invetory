import type { AttachmentType } from "@inventar/shared";
import { pool } from "../db/pool.js";
import { getStorageDriver } from "../storage/index.js";
import { extractWithAiVision, isAiVisionAvailable } from "./gemini.js";
import { cleanExtractedText, extractPdfText } from "./pdf.js";

interface AttachmentIngestRow {
  id: string;
  item_id: string | null;
  type: AttachmentType;
  filename: string;
  mime_type: string;
  storage_key: string;
  ocr_status: string;
}

export interface IngestOutcome {
  attachmentId: string;
  status: "done" | "skipped" | "noop";
  branch: "pdf_text" | "pdf_ai" | "image_ai" | "noop";
}

async function loadAvailableCategories(): Promise<Array<{ slug: string; name: string }>> {
  const res = await pool.query<{ slug: string; name: string }>(
    `SELECT slug, name FROM categories ORDER BY sort_order ASC, name ASC`,
  );
  return res.rows;
}

function normalizeSuggestedCategorySlug<
  T extends { suggested_category_slug?: string | null },
>(result: T, availableCategories: Array<{ slug: string; name: string }>): T {
  const validSlugs = new Set(availableCategories.map((c) => c.slug));
  const rawSlug = result.suggested_category_slug ?? null;
  return {
    ...result,
    suggested_category_slug: rawSlug && validSlugs.has(rawSlug) ? rawSlug : null,
  };
}

export async function processIngestAttachment(
  attachmentId: string,
): Promise<IngestOutcome> {
  const res = await pool.query<AttachmentIngestRow>(
    `
    SELECT id, item_id, type, filename, mime_type, storage_key, ocr_status
    FROM attachments
    WHERE id = $1
    LIMIT 1
    `,
    [attachmentId],
  );

  const att = res.rows[0];
  if (!att) {
    return { attachmentId, status: "noop", branch: "noop" };
  }
  if (att.ocr_status === "done") {
    return { attachmentId, status: "noop", branch: "noop" };
  }

  const storage = getStorageDriver();
  const bytes = await storage.getObjectBytes(att.storage_key);

  // Branch A: PDF manuals & documents
  if (att.mime_type === "application/pdf") {
    const pdf = await extractPdfText(bytes);
    const isScannedPdf = pdf.avgCharsPerPage < 80 && pdf.totalPages <= 10;
    const isReceiptOrWarranty =
      (att.type === "receipt" || att.type === "warranty") && pdf.totalPages <= 3;

    if (!isScannedPdf && !isReceiptOrWarranty) {
      await pool.query(
        `
        UPDATE attachments
        SET extracted_text = $1,
            ocr_status = 'done'
        WHERE id = $2
        `,
        [pdf.cleanedText, att.id],
      );
      return { attachmentId: att.id, status: "done", branch: "pdf_text" };
    }

    if (!isAiVisionAvailable()) {
      console.warn(
        `[worker] GEMINI_API_KEY chybí: pro PDF "${att.filename}" (${att.id}) použita pouze nativní extrakce unpdf.`,
      );
      if (isScannedPdf) {
        await pool.query(
          `
          UPDATE attachments
          SET extracted_text = $1,
              ocr_status = 'skipped'
          WHERE id = $2
          `,
          [pdf.cleanedText || null, att.id],
        );
        return { attachmentId: att.id, status: "skipped", branch: "pdf_ai" };
      }

      await pool.query(
        `
        UPDATE attachments
        SET extracted_text = $1,
            ocr_status = 'done'
        WHERE id = $2
        `,
        [pdf.cleanedText, att.id],
      );
      return { attachmentId: att.id, status: "done", branch: "pdf_text" };
    }

    const availableCategories = await loadAvailableCategories();
    const rawAiResult = await extractWithAiVision({
      bytes,
      mimeType: att.mime_type,
      filename: att.filename,
      attachmentType: att.type,
      supplementaryText: pdf.cleanedText || undefined,
      availableCategories,
    });
    const aiResult = normalizeSuggestedCategorySlug(rawAiResult, availableCategories);

    const combinedText = cleanExtractedText(
      pdf.cleanedText || aiResult.raw_ocr_text,
    );

    await pool.query(
      `
      UPDATE attachments
      SET extracted_text = $1,
          ai_extraction = $2::jsonb,
          ocr_status = 'done',
          extraction_state = 'pending'
      WHERE id = $3
      `,
      [combinedText, JSON.stringify(aiResult), att.id],
    );
    return { attachmentId: att.id, status: "done", branch: "pdf_ai" };
  }

  // Branch B: Images (receipts, warranties, screenshots, photos)
  if (!isAiVisionAvailable()) {
    console.warn(
      `[worker] GEMINI_API_KEY chybí: AI Vision extrakce pro obrázek "${att.filename}" (${att.id}) byla přeskočena.`,
    );
    await pool.query(
      `
      UPDATE attachments
      SET ocr_status = 'skipped'
      WHERE id = $1
      `,
      [att.id],
    );
    return { attachmentId: att.id, status: "skipped", branch: "image_ai" };
  }

  const availableCategories = await loadAvailableCategories();
  const rawAiResult = await extractWithAiVision({
    bytes,
    mimeType: att.mime_type,
    filename: att.filename,
    attachmentType: att.type,
    availableCategories,
  });
  const aiResult = normalizeSuggestedCategorySlug(rawAiResult, availableCategories);

  const cleanedOcr = cleanExtractedText(aiResult.raw_ocr_text);
  await pool.query(
    `
    UPDATE attachments
    SET extracted_text = $1,
        ai_extraction = $2::jsonb,
        ocr_status = 'done',
        extraction_state = 'pending'
    WHERE id = $3
    `,
    [cleanedOcr, JSON.stringify(aiResult), att.id],
  );

  return { attachmentId: att.id, status: "done", branch: "image_ai" };
}

export async function cleanupStaleUploadingAttachments(): Promise<number> {
  const staleRes = await pool.query<{
    id: string;
    storage_key: string;
    thumb_key: string | null;
  }>(
    `
    SELECT id, storage_key, thumb_key
    FROM attachments
    WHERE ocr_status = 'uploading'
      AND created_at < now() - INTERVAL '24 hours'
    `,
  );

  if (staleRes.rows.length === 0) {
    return 0;
  }

  const storage = getStorageDriver();
  for (const row of staleRes.rows) {
    await Promise.all([
      storage.deleteObject(row.storage_key),
      row.thumb_key ? storage.deleteObject(row.thumb_key) : Promise.resolve(),
    ]);
    await pool.query("DELETE FROM attachments WHERE id = $1", [row.id]);
  }

  return staleRes.rows.length;
}
