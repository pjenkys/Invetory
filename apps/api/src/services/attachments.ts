import crypto from "node:crypto";
import type {
  AiExtractionResult,
  ApplyExtractionRequest,
  ApplyExtractionResponse,
  Attachment,
  AttachmentUrlsResponse,
  ConfirmAttachmentResponse,
  ItemEvent,
  PresignAttachmentRequest,
  PresignAttachmentResponse,
} from "@inventar/shared";
import { AiExtractionResultSchema } from "@inventar/shared";
import { pool, withTransaction } from "../db/pool.js";
import {
  buildAccessiblePlacesCte,
  buildItemVisibilityPredicate,
} from "../db/visibility.js";
import type { AuthContext } from "../middleware/auth.js";
import { addMonthsToIsoDate } from "../extraction/warranty.js";
import { getStorageDriver } from "../storage/index.js";
import { ValidationError, canPersonViewItem, getItemDetailV1 } from "./items.js";
import {
  type RawAttachmentRow,
  type RawEventRow,
  mapAttachmentRow,
  mapEventRow,
} from "./mappers.js";
import { enqueueOcrJob } from "./ocr-queue.js";

function mimeToExt(mimeType: string): string {
  switch (mimeType) {
    case "image/webp":
      return "webp";
    case "image/jpeg":
      return "jpg";
    case "image/png":
      return "png";
    case "application/pdf":
      return "pdf";
    default:
      return "bin";
  }
}

async function signThumbUrlIfAvailable(
  thumbKey: string | null,
): Promise<string | null> {
  if (!thumbKey || thumbKey.startsWith("seed/")) {
    return null;
  }
  const storage = getStorageDriver();
  const signed = await storage.presignGet(thumbKey, {
    expiresInSeconds: 900,
    contentType: "image/webp",
  });
  return signed.url;
}

async function getAccessibleAttachmentRow(
  auth: AuthContext,
  id: string,
): Promise<RawAttachmentRow | null> {
  const res = await pool.query<RawAttachmentRow>(
    `
    WITH RECURSIVE ${buildAccessiblePlacesCte("$2", "accessible_places")}
    SELECT
      a.id, a.item_id, a.event_id, a.place_id, a.type, a.filename, a.mime_type,
      a.size_bytes, a.sha256, a.storage_key, a.thumb_key, a.extracted_text,
      a.ai_extraction, a.ocr_status, a.extraction_state, a.created_at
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
  return res.rows[0] ?? null;
}

export async function presignAttachmentV1(
  auth: AuthContext,
  input: PresignAttachmentRequest,
): Promise<PresignAttachmentResponse | null> {
  const canAccess = await canPersonViewItem(
    auth.personId,
    input.item_id,
    auth.scope,
  );
  if (!canAccess) {
    return null;
  }

  if (input.event_id) {
    const evCheck = await pool.query<{ id: string }>(
      "SELECT id FROM item_events WHERE id = $1 AND item_id = $2 LIMIT 1",
      [input.event_id, input.item_id],
    );
    if (evCheck.rows.length === 0) {
      throw new ValidationError("Zadaný termín nepatří k této položce.");
    }
  }

  const storage = getStorageDriver();

  // Duplicate check by (item_id, sha256)
  const existingRes = await pool.query<RawAttachmentRow>(
    `
    SELECT
      id, item_id, event_id, place_id, type, filename, mime_type,
      size_bytes, sha256, storage_key, thumb_key, extracted_text,
      ai_extraction, ocr_status, extraction_state, created_at
    FROM attachments
    WHERE item_id = $1 AND sha256 = $2
    ORDER BY created_at DESC
    LIMIT 1
    `,
    [input.item_id, input.sha256],
  );

  const existing = existingRes.rows[0];
  if (existing) {
    if (existing.ocr_status !== "uploading" && existing.ocr_status !== "failed") {
      const mapped: Attachment = {
        ...mapAttachmentRow(existing),
        thumb_url: await signThumbUrlIfAvailable(existing.thumb_key),
      };
      return {
        duplicate: true,
        attachmentId: existing.id,
        attachment: mapped,
      };
    }

    // Clean up stale incomplete upload if not present in storage; otherwise return duplicate.
    const head = await storage.headObject(existing.storage_key);
    if (head.exists && head.sizeBytes === Number(existing.size_bytes)) {
      const mapped: Attachment = {
        ...mapAttachmentRow(existing),
        thumb_url: await signThumbUrlIfAvailable(existing.thumb_key),
      };
      return {
        duplicate: true,
        attachmentId: existing.id,
        attachment: mapped,
      };
    }

    await pool.query("DELETE FROM attachments WHERE id = $1", [existing.id]);
  }

  const attachmentId = crypto.randomUUID();
  const ext = mimeToExt(input.mime_type);
  const storageKey = `items/${input.item_id}/${attachmentId}.${ext}`;
  const hasThumb =
    input.thumb_size_bytes !== undefined && input.thumb_sha256 !== undefined;
  const thumbKey = hasThumb
    ? `items/${input.item_id}/thumbs/${attachmentId}.webp`
    : null;

  await pool.query(
    `
    INSERT INTO attachments (
      id, item_id, event_id, place_id, type, filename, mime_type,
      size_bytes, sha256, storage_key, thumb_key, ocr_status
    )
    VALUES ($1, $2, $3, NULL, $4, $5, $6, $7, $8, $9, $10, 'uploading')
    `,
    [
      attachmentId,
      input.item_id,
      input.event_id ?? null,
      input.type,
      input.filename,
      input.mime_type,
      input.size_bytes,
      input.sha256,
      storageKey,
      thumbKey,
    ],
  );

  const [mainPresign, thumbPresign] = await Promise.all([
    storage.presignPut({
      key: storageKey,
      contentType: input.mime_type,
      contentLength: input.size_bytes,
      sha256Hex: input.sha256,
      expiresInSeconds: 300,
    }),
    thumbKey && input.thumb_size_bytes && input.thumb_sha256
      ? storage.presignPut({
          key: thumbKey,
          contentType: "image/webp",
          contentLength: input.thumb_size_bytes,
          sha256Hex: input.thumb_sha256,
          expiresInSeconds: 300,
        })
      : Promise.resolve(null),
  ]);

  return {
    duplicate: false,
    attachmentId,
    storageKey,
    thumbKey,
    uploadUrl: mainPresign.url,
    requiredHeaders: mainPresign.requiredHeaders,
    thumbUploadUrl: thumbPresign?.url ?? null,
    thumbRequiredHeaders: thumbPresign?.requiredHeaders ?? null,
    expiresAt: mainPresign.expiresAt,
  };
}

export async function confirmAttachmentV1(
  auth: AuthContext,
  id: string,
): Promise<ConfirmAttachmentResponse | null> {
  const row = await getAccessibleAttachmentRow(auth, id);
  if (!row) {
    return null;
  }

  if (
    row.ocr_status === "pending" ||
    row.ocr_status === "done" ||
    row.ocr_status === "skipped"
  ) {
    return {
      attachment: {
        ...mapAttachmentRow(row),
        thumb_url: await signThumbUrlIfAvailable(row.thumb_key),
      },
      queued: false,
    };
  }

  const storage = getStorageDriver();
  const mainHead = await storage.headObject(row.storage_key);
  if (!mainHead.exists) {
    throw new ValidationError(
      "Soubor nebyl v úložišti nalezen. Dokončete nejprve nahrání.",
    );
  }
  if (
    mainHead.sizeBytes !== undefined &&
    mainHead.sizeBytes !== Number(row.size_bytes)
  ) {
    throw new ValidationError(
      `Velikost nahraného souboru (${mainHead.sizeBytes} B) nesouhlasí s očekávanou velikostí (${row.size_bytes} B).`,
    );
  }

  if (row.thumb_key) {
    const thumbHead = await storage.headObject(row.thumb_key);
    if (!thumbHead.exists) {
      throw new ValidationError("Náhled souboru nebyl v úložišti nalezen.");
    }
  }

  const updatedRes = await pool.query<RawAttachmentRow>(
    `
    UPDATE attachments
    SET ocr_status = 'pending'
    WHERE id = $1
    RETURNING
      id, item_id, event_id, place_id, type, filename, mime_type,
      size_bytes, sha256, storage_key, thumb_key, extracted_text,
      ai_extraction, ocr_status, extraction_state, created_at
    `,
    [row.id],
  );

  const updated = updatedRes.rows[0]!;
  await enqueueOcrJob({
    attachmentId: updated.id,
    itemId: updated.item_id,
    mimeType: updated.mime_type,
    storageKey: updated.storage_key,
  });

  return {
    attachment: {
      ...mapAttachmentRow(updated),
      thumb_url: await signThumbUrlIfAvailable(updated.thumb_key),
    },
    queued: true,
  };
}

export async function getAttachmentUrlsV1(
  auth: AuthContext,
  id: string,
): Promise<AttachmentUrlsResponse | null> {
  const row = await getAccessibleAttachmentRow(auth, id);
  if (!row) {
    return null;
  }

  const storage = getStorageDriver();
  const [downloadSigned, thumbUrl] = await Promise.all([
    storage.presignGet(row.storage_key, {
      expiresInSeconds: 900,
      filename: row.filename,
      contentType: row.mime_type,
    }),
    signThumbUrlIfAvailable(row.thumb_key),
  ]);

  return {
    downloadUrl: downloadSigned.url,
    thumbUrl,
    expiresAt: downloadSigned.expiresAt,
  };
}

export async function deleteAttachmentV1(
  auth: AuthContext,
  id: string,
): Promise<boolean> {
  const row = await getAccessibleAttachmentRow(auth, id);
  if (!row) {
    return false;
  }

  const storage = getStorageDriver();
  await Promise.all([
    storage.deleteObject(row.storage_key),
    row.thumb_key ? storage.deleteObject(row.thumb_key) : Promise.resolve(),
  ]);

  const delRes = await pool.query<{ id: string }>(
    "DELETE FROM attachments WHERE id = $1 RETURNING id",
    [row.id],
  );
  return delRes.rows.length > 0;
}

export async function applyExtractionV1(
  auth: AuthContext,
  id: string,
  input: ApplyExtractionRequest,
): Promise<ApplyExtractionResponse | null> {
  const row = await getAccessibleAttachmentRow(auth, id);
  if (!row) {
    return null;
  }
  if (!row.item_id) {
    throw new ValidationError("Příloha není navázána na žádnou položku.");
  }

  const parsedExtraction = row.ai_extraction
    ? AiExtractionResultSchema.safeParse(row.ai_extraction)
    : null;
  const extraction: AiExtractionResult | null =
    parsedExtraction && parsedExtraction.success ? parsedExtraction.data : null;

  const { updatedAttachment, createdEvents } = await withTransaction(
    async (client) => {
      if (input.dismiss) {
        const attRes = await client.query<RawAttachmentRow>(
          `
          UPDATE attachments
          SET extraction_state = 'dismissed'
          WHERE id = $1
          RETURNING
            id, item_id, event_id, place_id, type, filename, mime_type,
            size_bytes, sha256, storage_key, thumb_key, extracted_text,
            ai_extraction, ocr_status, extraction_state, created_at
          `,
          [row.id],
        );
        return {
          updatedAttachment: attRes.rows[0]!,
          createdEvents: [] as ItemEvent[],
        };
      }

      const firstDetected = extraction?.detected_items[0];
      const sets: string[] = [];
      const params: unknown[] = [];

      const assignExplicit = (col: string, val: unknown) => {
        params.push(val);
        sets.push(`${col} = $${params.length}`);
      };

      const assignIfEmpty = (col: string, val: unknown) => {
        if (val === undefined || val === null || val === "") return;
        params.push(val);
        sets.push(`${col} = coalesce(${col}, $${params.length})`);
      };

      if (input.fields) {
        if (input.fields.name !== undefined) {
          assignExplicit("name", input.fields.name);
        }
        if (input.fields.category_id !== undefined) {
          assignExplicit("category_id", input.fields.category_id);
        }
        if (input.fields.purchased_at !== undefined) {
          assignExplicit("purchased_at", input.fields.purchased_at);
        }
        if (input.fields.purchase_price !== undefined) {
          assignExplicit("purchase_price", input.fields.purchase_price);
        }
        if (input.fields.currency !== undefined) {
          assignExplicit("currency", input.fields.currency);
        }
        if (input.fields.manufacturer !== undefined) {
          assignExplicit("manufacturer", input.fields.manufacturer);
        }
        if (input.fields.model !== undefined) {
          assignExplicit("model", input.fields.model);
        }
        if (input.fields.serial_number !== undefined) {
          assignExplicit("serial_number", input.fields.serial_number);
        }
      } else if (extraction) {
        assignIfEmpty("purchased_at", extraction.purchase_date);
        assignIfEmpty("purchase_price", extraction.total_price);
        if (extraction.currency) {
          assignExplicit("currency", extraction.currency.toUpperCase().slice(0, 3));
        }
        assignIfEmpty("manufacturer", firstDetected?.manufacturer ?? null);
        assignIfEmpty("model", firstDetected?.model ?? null);
        assignIfEmpty("serial_number", firstDetected?.serial_number ?? null);
      }

      if (
        input.fields?.category_id === undefined &&
        input.apply_suggested_category !== false &&
        extraction?.suggested_category_slug
      ) {
        const catRes = await client.query<{ id: string }>(
          `SELECT id FROM categories WHERE slug = $1 LIMIT 1`,
          [extraction.suggested_category_slug],
        );
        if (catRes.rows[0]?.id) {
          assignIfEmpty("category_id", catRes.rows[0].id);
        }
      }

      if (input.clear_needs_review) {
        assignExplicit("needs_review", false);
      }

      if (sets.length > 0) {
        params.push(row.item_id);
        await client.query(
          `UPDATE items SET ${sets.join(", ")} WHERE id = $${params.length}`,
          params,
        );
      }

      const eventsCreated: ItemEvent[] = [];
      const basePurchaseDate =
        input.warranty_starts_at ??
        input.fields?.purchased_at ??
        extraction?.purchase_date ??
        null;

      const resolvedWarrantyUntil =
        input.warranty_valid_until ?? extraction?.warranty_valid_until ?? null;

      if (input.create_warranty_event && resolvedWarrantyUntil) {
        const evRes = await client.query<RawEventRow>(
          `
          INSERT INTO item_events (
            item_id, type, title, starts_at, valid_until,
            notify_days_before, is_resolved, currency, note
          )
          VALUES ($1, 'warranty', $2, $3, $4, 30, FALSE, $5, $6)
          RETURNING id, item_id, type, title, starts_at, valid_until,
                    notify_days_before, is_resolved, cost, currency, note, created_at
          `,
          [
            row.item_id,
            input.warranty_title ??
              (extraction?.is_statutory_warranty_estimate
                ? "Zákonná záruka (2 roky)"
                : "Záruka dle dokladu"),
            basePurchaseDate,
            resolvedWarrantyUntil,
            input.fields?.currency ?? extraction?.currency ?? "CZK",
            extraction?.warranty_note ?? null,
          ],
        );
        eventsCreated.push(mapEventRow(evRes.rows[0]!));
      }

      const extMonths = extraction?.extended_warranty_months ?? null;
      const resolvedExtUntil =
        input.extended_warranty_valid_until ??
        (extMonths && basePurchaseDate
          ? addMonthsToIsoDate(
              resolvedWarrantyUntil ?? basePurchaseDate,
              extMonths,
            )
          : null);

      if (input.create_extended_warranty_event && resolvedExtUntil) {
        const extRes = await client.query<RawEventRow>(
          `
          INSERT INTO item_events (
            item_id, type, title, starts_at, valid_until,
            notify_days_before, is_resolved, currency, note
          )
          VALUES ($1, 'extended_warranty', $2, $3, $4, 30, FALSE, $5, NULL)
          RETURNING id, item_id, type, title, starts_at, valid_until,
                    notify_days_before, is_resolved, cost, currency, note, created_at
          `,
          [
            row.item_id,
            extMonths
              ? `Prodloužená záruka (+${extMonths} měs.)`
              : "Prodloužená záruka",
            resolvedWarrantyUntil ?? basePurchaseDate,
            resolvedExtUntil,
            input.fields?.currency ?? extraction?.currency ?? "CZK",
          ],
        );
        eventsCreated.push(mapEventRow(extRes.rows[0]!));
      }

      const attRes = await client.query<RawAttachmentRow>(
        `
        UPDATE attachments
        SET extraction_state = 'applied'
        WHERE id = $1
        RETURNING
          id, item_id, event_id, place_id, type, filename, mime_type,
          size_bytes, sha256, storage_key, thumb_key, extracted_text,
          ai_extraction, ocr_status, extraction_state, created_at
        `,
        [row.id],
      );

      return {
        updatedAttachment: attRes.rows[0]!,
        createdEvents: eventsCreated,
      };
    },
  );

  const itemDetail = await getItemDetailV1(auth, row.item_id);
  if (!itemDetail) {
    throw new Error("Položka po aplikaci extrakce nebyla nalezena.");
  }

  return {
    attachment: {
      ...mapAttachmentRow(updatedAttachment),
      thumb_url: await signThumbUrlIfAvailable(updatedAttachment.thumb_key),
    },
    item: itemDetail,
    created_events: createdEvents,
  };
}
