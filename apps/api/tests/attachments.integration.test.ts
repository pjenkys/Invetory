import crypto from "node:crypto";
import type {
  AttachmentUrlsResponse,
  ConfirmAttachmentResponse,
  PresignAttachmentResponse,
} from "@inventar/shared";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import { runMigrations } from "../src/db/migrate.js";
import { pool } from "../src/db/pool.js";
import { runSeed } from "../src/db/seed.js";
import { stopBoss } from "../src/queue/boss.js";
import { hexToBase64 } from "../src/storage/driver.js";
import { getStorageDriver } from "../src/storage/index.js";
import { R2StorageDriver } from "../src/storage/r2.js";

const IDS = {
  people: {
    ja: "10000000-0000-4000-8000-000000000001",
    tata: "10000000-0000-4000-8000-000000000003",
  },
  items: {
    tvTclP610: "30000000-0000-4000-8000-000000000002",
  },
} as const;

const app = createApp();

function sha256Hex(bytes: Uint8Array): string {
  return crypto.createHash("sha256").update(bytes).digest("hex");
}

beforeAll(async () => {
  await runMigrations();
  await runSeed();
});

afterAll(async () => {
  await stopBoss();
  await pool.end();
});

describe("Storage drivers & /api/v1/attachments pipeline", () => {
  it("R2StorageDriver generuje Presigned PUT s ChecksumSHA256 a unhoistable x-amz-checksum-sha256", async () => {
    const r2 = new R2StorageDriver({
      endpoint: "https://example-account.r2.cloudflarestorage.com",
      bucket: "inventar-test",
      accessKeyId: "test-access-key",
      secretAccessKey: "test-secret-key",
    });

    const sample = new TextEncoder().encode("webp-test-payload");
    const hex = sha256Hex(sample);
    const expectedB64 = hexToBase64(hex);

    const put = await r2.presignPut({
      key: "items/test/sample.webp",
      contentType: "image/webp",
      contentLength: sample.byteLength,
      sha256Hex: hex,
    });

    expect(put.url).toContain(
      "https://inventar-test.example-account.r2.cloudflarestorage.com/items/test/sample.webp",
    );
    expect(put.url).toContain("X-Amz-Expires=300");
    expect(put.url).toContain(
      "X-Amz-SignedHeaders=content-length%3Bhost%3Bx-amz-checksum-sha256",
    );
    expect(put.requiredHeaders["Content-Type"]).toBe("image/webp");
    expect(put.requiredHeaders["x-amz-checksum-sha256"]).toBe(expectedB64);

    const get = await r2.presignGet("items/test/sample.webp", {
      filename: "sample.webp",
      contentType: "image/webp",
    });
    expect(get.url).toContain("X-Amz-Expires=900");
  });

  it("odmítá nepovolené MIME typy a nadlimitní velikosti při presign", async () => {
    const resMime = await app.request("/api/v1/attachments/presign", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Dev-Person-Id": IDS.people.ja,
      },
      body: JSON.stringify({
        item_id: IDS.items.tvTclP610,
        type: "other",
        filename: "note.txt",
        mime_type: "text/plain",
        size_bytes: 100,
        sha256: "a".repeat(64),
      }),
    });
    expect(resMime.status).toBe(400);

    const resLargeImg = await app.request("/api/v1/attachments/presign", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Dev-Person-Id": IDS.people.ja,
      },
      body: JSON.stringify({
        item_id: IDS.items.tvTclP610,
        type: "photo",
        filename: "big.webp",
        mime_type: "image/webp",
        size_bytes: 11 * 1024 * 1024,
        sha256: "b".repeat(64),
      }),
    });
    expect(resLargeImg.status).toBe(400);
  });

  it("kompletní upload WebP + thumbnail, idempotentní confirm, detekce duplicity, signed GET URL i smazání", async () => {
    const mainBytes = new TextEncoder().encode("RIFF....WEBP_MAIN_PAYLOAD_12345");
    const thumbBytes = new TextEncoder().encode("RIFF....WEBP_THUMB_123");
    const mainHex = sha256Hex(mainBytes);
    const thumbHex = sha256Hex(thumbBytes);

    // 1. Presign
    const presignRes = await app.request("/api/v1/attachments/presign", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Dev-Person-Id": IDS.people.ja,
      },
      body: JSON.stringify({
        item_id: IDS.items.tvTclP610,
        type: "photo",
        filename: "stitok-tv.webp",
        mime_type: "image/webp",
        size_bytes: mainBytes.byteLength,
        sha256: mainHex,
        thumb_size_bytes: thumbBytes.byteLength,
        thumb_sha256: thumbHex,
      }),
    });
    expect(presignRes.status).toBe(201);
    const presign = (await presignRes.json()) as PresignAttachmentResponse;
    expect(presign.duplicate).toBe(false);
    if (presign.duplicate) throw new Error("Expected non-duplicate");

    const attachmentId = presign.attachmentId;

    try {
      // 2. Reject wrong checksum on PUT
      const badPut = await app.request(presign.uploadUrl, {
        method: "PUT",
        headers: {
          "Content-Type": "image/webp",
          "x-amz-checksum-sha256": "invalid-base64",
        },
        body: mainBytes,
      });
      expect(badPut.status).toBe(400);

      // 3. Valid PUT for main & thumbnail
      const putMain = await app.request(presign.uploadUrl, {
        method: "PUT",
        headers: presign.requiredHeaders,
        body: mainBytes,
      });
      expect(putMain.status).toBe(200);

      expect(presign.thumbUploadUrl).toBeTruthy();
      const putThumb = await app.request(presign.thumbUploadUrl!, {
        method: "PUT",
        headers: presign.thumbRequiredHeaders!,
        body: thumbBytes,
      });
      expect(putThumb.status).toBe(200);

      // 4. Confirm (first time -> queued: true, ocr_status: 'pending')
      const confirm1Res = await app.request(
        `/api/v1/attachments/${attachmentId}/confirm`,
        {
          method: "POST",
          headers: { "X-Dev-Person-Id": IDS.people.ja },
        },
      );
      expect(confirm1Res.status).toBe(200);
      const confirm1 = (await confirm1Res.json()) as ConfirmAttachmentResponse;
      expect(confirm1.queued).toBe(true);
      expect(confirm1.attachment.ocr_status).toBe("pending");

      // Idempotent second confirm -> queued: false
      const confirm2Res = await app.request(
        `/api/v1/attachments/${attachmentId}/confirm`,
        {
          method: "POST",
          headers: { "X-Dev-Person-Id": IDS.people.ja },
        },
      );
      expect(confirm2Res.status).toBe(200);
      const confirm2 = (await confirm2Res.json()) as ConfirmAttachmentResponse;
      expect(confirm2.queued).toBe(false);
      expect(confirm2.attachment.ocr_status).toBe("pending");

      // 5. Duplicate detection on second presign of identical SHA-256
      const dupRes = await app.request("/api/v1/attachments/presign", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Dev-Person-Id": IDS.people.ja,
        },
        body: JSON.stringify({
          item_id: IDS.items.tvTclP610,
          type: "photo",
          filename: "stitok-tv-kopie.webp",
          mime_type: "image/webp",
          size_bytes: mainBytes.byteLength,
          sha256: mainHex,
        }),
      });
      expect(dupRes.status).toBe(200);
      const dupData = (await dupRes.json()) as PresignAttachmentResponse;
      expect(dupData.duplicate).toBe(true);
      expect(dupData.attachmentId).toBe(attachmentId);

      // 6. Unauthorized person cannot request download URL
      const forbiddenUrl = await app.request(
        `/api/v1/attachments/${attachmentId}/url`,
        { headers: { "X-Dev-Person-Id": IDS.people.tata } },
      );
      expect(forbiddenUrl.status).toBe(404);

      // 7. Owner gets signed download URL & reads exact bytes back
      const urlsRes = await app.request(`/api/v1/attachments/${attachmentId}/url`, {
        headers: { "X-Dev-Person-Id": IDS.people.ja },
      });
      expect(urlsRes.status).toBe(200);
      const urls = (await urlsRes.json()) as AttachmentUrlsResponse;
      expect(urls.thumbUrl).toBeTruthy();

      const downloaded = await app.request(urls.downloadUrl);
      expect(downloaded.status).toBe(200);
      const downloadedBytes = new Uint8Array(await downloaded.arrayBuffer());
      expect(Buffer.from(downloadedBytes).equals(Buffer.from(mainBytes))).toBe(true);

      // 8. Delete removes both DB row and files from storage
      const delRes = await app.request(`/api/v1/attachments/${attachmentId}`, {
        method: "DELETE",
        headers: { "X-Dev-Person-Id": IDS.people.ja },
      });
      expect(delRes.status).toBe(200);

      const storage = getStorageDriver();
      expect((await storage.headObject(presign.storageKey)).exists).toBe(false);
      expect((await storage.headObject(presign.thumbKey!)).exists).toBe(false);
    } finally {
      await pool.query("DELETE FROM attachments WHERE id = $1", [attachmentId]);
    }
  });
});
