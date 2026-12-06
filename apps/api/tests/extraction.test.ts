import crypto from "node:crypto";
import type {
  AiExtractionResult,
  ApplyExtractionResponse,
  ItemDetail,
  ItemListEntry,
  PresignAttachmentResponse,
} from "@inventar/shared";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import { env } from "../src/config.js";
import { runMigrations } from "../src/db/migrate.js";
import { pool } from "../src/db/pool.js";
import { runSeed } from "../src/db/seed.js";
import { setAiVisionExtractor } from "../src/extraction/gemini.js";
import {
  cleanupStaleUploadingAttachments,
  processIngestAttachment,
} from "../src/extraction/ingest.js";
import { cleanExtractedText } from "../src/extraction/pdf.js";
import { applyCzechWarrantyRules } from "../src/extraction/warranty.js";
import { stopBoss } from "../src/queue/boss.js";
import { getStorageDriver } from "../src/storage/index.js";

const IDS = {
  people: {
    ja: "10000000-0000-4000-8000-000000000001",
  },
  places: {
    oldricha39: "20000000-0000-4000-8000-000000000003",
  },
  items: {
    tvTclP610: "30000000-0000-4000-8000-000000000002",
  },
} as const;

const app = createApp();

function createTestPdfBytes(lines: string[]): Uint8Array {
  const escaped = lines.map((line) =>
    line
      .replace(/\\/g, "\\\\")
      .replace(/\(/g, "\\(")
      .replace(/\)/g, "\\)"),
  );
  const textOps = escaped
    .map((l, idx) => `${idx === 0 ? "" : "0 -22 Td\n"}(${l}) Tj`)
    .join("\n");
  const streamContent = `BT\n/F1 14 Tf\n72 720 Td\n${textOps}\nET`;
  const objects = [
    "1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n",
    "2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n",
    "3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>\nendobj\n",
    `4 0 obj\n<< /Length ${Buffer.byteLength(streamContent, "latin1")} >>\nstream\n${streamContent}\nendstream\nendobj\n`,
    "5 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n",
  ];
  let pdf = "%PDF-1.4\n";
  const offsets = [0];
  for (const obj of objects) {
    offsets.push(Buffer.byteLength(pdf, "latin1"));
    pdf += obj;
  }
  const xrefStart = Buffer.byteLength(pdf, "latin1");
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (let i = 1; i <= objects.length; i++) {
    pdf += `${String(offsets[i]).padStart(10, "0")} 00000 n \n`;
  }
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefStart}\n%%EOF\n`;
  return new Uint8Array(Buffer.from(pdf, "latin1"));
}

beforeAll(async () => {
  await runMigrations();
  await runSeed();
});

afterAll(async () => {
  setAiVisionExtractor(null);
  await stopBoss();
  await pool.end();
});

describe("Unit testy: čištění PDF textu a česká logika záruk", () => {
  it("spojí zalomená slova s pomlčkou, odstraní nadbytečné mezery a zastropuje délku na 500 KB", () => {
    const dirty =
      "Uživatelský   manuál\r\n\r\n\r\nSprávné připo-\njení soundbaru přes\u00A0HDMI   ARC.\nDalší řádek s rozdě-\nleným slovem.";
    const cleaned = cleanExtractedText(dirty);
    expect(cleaned).toBe(
      "Uživatelský manuál\n\nSprávné připojení soundbaru přes HDMI ARC.\nDalší řádek s rozděleným slovem.",
    );

    const huge = "Příliš žluťoučký kůň ".repeat(35_000);
    const capped = cleanExtractedText(huge);
    expect(Buffer.byteLength(capped, "utf8")).toBeLessThanOrEqual(500 * 1024);
    expect(capped.endsWith("\uFFFD")).toBe(false);
  });

  it("česká kalkulace záruk: spotřebitelský nákup navrhne +24 měsíců, nákup na IČO záruku nenavrhuje a varuje", () => {
    const base: AiExtractionResult = {
      vendor: "Alza.cz",
      purchase_date: "2025-05-12",
      total_price: 14990,
      currency: "CZK",
      is_b2b_ico_purchase: false,
      detected_items: [],
      warranty_months: null,
      extended_warranty_months: null,
      warranty_valid_until: null,
      confidence: 0.94,
      raw_ocr_text: "Faktura",
    };

    const consumer = applyCzechWarrantyRules(base);
    expect(consumer.warranty_months).toBe(24);
    expect(consumer.warranty_valid_until).toBe("2027-05-12");
    expect(consumer.is_statutory_warranty_estimate).toBe(true);

    const b2b = applyCzechWarrantyRules({
      ...base,
      is_b2b_ico_purchase: true,
    });
    expect(b2b.warranty_months).toBeNull();
    expect(b2b.warranty_valid_until).toBeNull();
    expect(b2b.is_statutory_warranty_estimate).toBe(false);
    expect(b2b.warranty_note).toContain("IČO");

    const explicit = applyCzechWarrantyRules({
      ...base,
      warranty_months: 36,
    });
    expect(explicit.warranty_valid_until).toBe("2028-05-12");
    expect(explicit.is_statutory_warranty_estimate).toBe(false);
  });
});

describe("Integrační testy: PDF worker extrakce, fulltext, chybějící Gemini klíč, cron úklid a apply-extraction", () => {
  it("po nahrání PDF manuálu a zpracování workerem lze obsah okamžitě vyhledat v Inventáři bez diakritiky", async () => {
    const createItemRes = await app.request("/api/v1/items", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Dev-Person-Id": IDS.people.ja,
      },
      body: JSON.stringify({
        place_id: IDS.places.oldricha39,
        name: "Indukční deska Bosch",
        needs_review: true,
      }),
    });
    expect(createItemRes.status).toBe(201);
    const { item } = (await createItemRes.json()) as { item: ItemDetail };

    const pdfBytes = createTestPdfBytes([
      "Uzivatelsky manual indukce Bosch PXY675",
      "Pripojeni k siti: pouzijte trifazovy jistic 3x16A a me-denou",
      "svorkovnici podle kapitoly Zapojeni v ceskem navodu.",
      "Minimalni vzdalenost od horni desky je 50 mm a funkce PowerBoost",
      "umoznuje rychle vareni vody do 90 sekund na vsech zonach.",
    ]);
    const pdfHex = crypto.createHash("sha256").update(pdfBytes).digest("hex");

    try {
      const presignRes = await app.request("/api/v1/attachments/presign", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Dev-Person-Id": IDS.people.ja,
        },
        body: JSON.stringify({
          item_id: item.id,
          type: "manual",
          filename: "bosch-navod.pdf",
          mime_type: "application/pdf",
          size_bytes: pdfBytes.byteLength,
          sha256: pdfHex,
        }),
      });
      expect(presignRes.status).toBe(201);
      const presign = (await presignRes.json()) as PresignAttachmentResponse;
      if (presign.duplicate) throw new Error("Expected non-duplicate");

      const putRes = await app.request(presign.uploadUrl, {
        method: "PUT",
        headers: presign.requiredHeaders,
        body: Buffer.from(pdfBytes),
      });
      expect(putRes.status).toBe(200);

      const confirmRes = await app.request(
        `/api/v1/attachments/${presign.attachmentId}/confirm`,
        {
          method: "POST",
          headers: { "X-Dev-Person-Id": IDS.people.ja },
        },
      );
      expect(confirmRes.status).toBe(200);

      const outcome = await processIngestAttachment(presign.attachmentId);
      expect(outcome.status).toBe("done");
      expect(outcome.branch).toBe("pdf_text");

      // Search without diacritics for text present only in PDF manual
      const searchRes = await app.request(
        `/api/v1/items?q=${encodeURIComponent("trifazovy jistic")}`,
        { headers: { "X-Dev-Person-Id": IDS.people.ja } },
      );
      expect(searchRes.status).toBe(200);
      const searchJson = (await searchRes.json()) as { items: ItemListEntry[] };
      expect(searchJson.items.map((i) => i.id)).toContain(item.id);
      const matched = searchJson.items.find((i) => i.id === item.id)!;
      expect(matched.match_snippet).toContain("<mark>trifazovy</mark>");
      expect(matched.match_snippet).toContain("<mark>jistic</mark>");
    } finally {
      await app.request(`/api/v1/items/${item.id}`, {
        method: "DELETE",
        headers: { "X-Dev-Person-Id": IDS.people.ja },
      });
    }
  });

  it("při chybějícím GEMINI_API_KEY označí obrázek jako skipped bez pádu aplikace", async () => {
    const prevKey = env.GEMINI_API_KEY;
    env.GEMINI_API_KEY = undefined;
    setAiVisionExtractor(null);

    const imgBytes = new TextEncoder().encode("RIFF....FAKE_WEBP");
    const imgHex = crypto.createHash("sha256").update(imgBytes).digest("hex");

    const presignRes = await app.request("/api/v1/attachments/presign", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Dev-Person-Id": IDS.people.ja,
      },
      body: JSON.stringify({
        item_id: IDS.items.tvTclP610,
        type: "receipt",
        filename: "uctenka-bez-klice.webp",
        mime_type: "image/webp",
        size_bytes: imgBytes.byteLength,
        sha256: imgHex,
      }),
    });
    const presign = (await presignRes.json()) as PresignAttachmentResponse;
    if (presign.duplicate) throw new Error("Expected non-duplicate");

    try {
      await app.request(presign.uploadUrl, {
        method: "PUT",
        headers: presign.requiredHeaders,
        body: imgBytes,
      });

      const outcome = await processIngestAttachment(presign.attachmentId);
      expect(outcome.status).toBe("skipped");

      const attRes = await app.request(
        `/api/v1/attachments/${presign.attachmentId}`,
        { headers: { "X-Dev-Person-Id": IDS.people.ja } },
      );
      const attData = (await attRes.json()) as {
        attachment: { ocr_status: string };
      };
      expect(attData.attachment.ocr_status).toBe("skipped");
    } finally {
      env.GEMINI_API_KEY = prevKey;
      await app.request(`/api/v1/attachments/${presign.attachmentId}`, {
        method: "DELETE",
        headers: { "X-Dev-Person-Id": IDS.people.ja },
      });
    }
  });

  it("POST /api/v1/attachments/:id/apply-extraction doplní pole položky, vytvoří záruku a odznačí needs_review", async () => {
    const createItemRes = await app.request("/api/v1/items", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Dev-Person-Id": IDS.people.ja,
      },
      body: JSON.stringify({
        place_id: IDS.places.oldricha39,
        name: "Kávovar z účtenky",
        manufacturer: "Původní značka",
        needs_review: true,
      }),
    });
    const { item } = (await createItemRes.json()) as { item: ItemDetail };

    setAiVisionExtractor(async (params) => {
      expect(
        params.availableCategories?.some((c) => c.slug === "appliances"),
      ).toBe(true);
      return {
        vendor: "Alza.cz",
        purchase_date: "2025-05-12",
        total_price: 14990,
        currency: "CZK",
        is_b2b_ico_purchase: false,
        detected_items: [
          {
            name: "Espresso Sage BES875",
            manufacturer: "Sage",
            model: "BES875BSS",
            serial_number: "SG-2025-9988",
            price: 14990,
          },
        ],
        warranty_months: null,
        extended_warranty_months: null,
        warranty_valid_until: null,
        suggested_category_slug: "appliances",
        confidence: 0.96,
        raw_ocr_text: "Alza.cz Faktura 12. 5. 2025 Sage BES875BSS 14 990 Kč",
      };
    });

    const imgBytes = new TextEncoder().encode("RIFF....RECEIPT_WEBP");
    const imgHex = crypto.createHash("sha256").update(imgBytes).digest("hex");

    try {
      const presignRes = await app.request("/api/v1/attachments/presign", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Dev-Person-Id": IDS.people.ja,
        },
        body: JSON.stringify({
          item_id: item.id,
          type: "receipt",
          filename: "alza-uctenka.webp",
          mime_type: "image/webp",
          size_bytes: imgBytes.byteLength,
          sha256: imgHex,
        }),
      });
      const presign = (await presignRes.json()) as PresignAttachmentResponse;
      if (presign.duplicate) throw new Error("Expected non-duplicate");

      await app.request(presign.uploadUrl, {
        method: "PUT",
        headers: presign.requiredHeaders,
        body: imgBytes,
      });

      const ingest = await processIngestAttachment(presign.attachmentId);
      expect(ingest.status).toBe("done");
      expect(ingest.branch).toBe("image_ai");

      // Worker must NOT overwrite items silently before user confirms
      const beforeApplyRes = await app.request(`/api/v1/items/${item.id}`, {
        headers: { "X-Dev-Person-Id": IDS.people.ja },
      });
      const beforeApply = (await beforeApplyRes.json()) as { item: ItemDetail };
      expect(beforeApply.item.purchased_at).toBeNull();
      expect(beforeApply.item.needs_review).toBe(true);

      // Apply without overwriting existing manufacturer ("Původní značka")
      const applyRes = await app.request(
        `/api/v1/attachments/${presign.attachmentId}/apply-extraction`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "X-Dev-Person-Id": IDS.people.ja,
          },
          body: JSON.stringify({
            create_warranty_event: true,
            clear_needs_review: true,
          }),
        },
      );
      expect(applyRes.status).toBe(200);
      const applied = (await applyRes.json()) as ApplyExtractionResponse;
      expect(applied.item.manufacturer).toBe("Původní značka");
      expect(applied.item.category?.slug).toBe("appliances");
      expect(applied.item.model).toBe("BES875BSS");
      expect(applied.item.serial_number).toBe("SG-2025-9988");
      expect(applied.item.purchased_at).toBe("2025-05-12");
      expect(applied.item.purchase_price).toBe(14990);
      expect(applied.item.needs_review).toBe(false);
      expect(applied.attachment.extraction_state).toBe("applied");
      expect(applied.created_events).toHaveLength(1);
      expect(applied.created_events[0]?.valid_until).toBe("2027-05-12");
    } finally {
      setAiVisionExtractor(null);
      await app.request(`/api/v1/items/${item.id}`, {
        method: "DELETE",
        headers: { "X-Dev-Person-Id": IDS.people.ja },
      });
    }
  });

  it("cron úklid smaže nepotvrzené 'uploading' přílohy starší než 24 hodin z DB i storage", async () => {
    const staleId = crypto.randomUUID();
    const staleBytes = new TextEncoder().encode("stale-upload-bytes");
    const staleHex = crypto.createHash("sha256").update(staleBytes).digest("hex");
    const storageKey = `items/${IDS.items.tvTclP610}/${staleId}.webp`;

    const storage = getStorageDriver();
    const put = await storage.presignPut({
      key: storageKey,
      contentType: "image/webp",
      contentLength: staleBytes.byteLength,
      sha256Hex: staleHex,
    });
    await app.request(put.url, {
      method: "PUT",
      headers: put.requiredHeaders,
      body: staleBytes,
    });
    expect((await storage.headObject(storageKey)).exists).toBe(true);

    await pool.query(
      `
      INSERT INTO attachments (
        id, item_id, type, filename, mime_type, size_bytes, sha256,
        storage_key, ocr_status, created_at
      )
      VALUES ($1, $2, 'photo', 'stale.webp', 'image/webp', $3, $4, $5, 'uploading', now() - INTERVAL '25 hours')
      `,
      [staleId, IDS.items.tvTclP610, staleBytes.byteLength, staleHex, storageKey],
    );

    const removedCount = await cleanupStaleUploadingAttachments();
    expect(removedCount).toBeGreaterThanOrEqual(1);
    expect((await storage.headObject(storageKey)).exists).toBe(false);

    const dbCheck = await pool.query("SELECT id FROM attachments WHERE id = $1", [
      staleId,
    ]);
    expect(dbCheck.rows).toHaveLength(0);
  });
});
