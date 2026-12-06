export interface ProcessedMediaResult {
  kind: "image" | "pdf";
  filename: string;
  mimeType: "image/webp" | "application/pdf";
  blob: Blob;
  sizeBytes: number;
  sha256Hex: string;
  sha256Base64: string;
  thumbBlob: Blob | null;
  thumbSizeBytes: number | null;
  thumbSha256Hex: string | null;
  thumbSha256Base64: string | null;
  originalSizeBytes: number;
  width: number | null;
  height: number | null;
}

interface WorkerRequest {
  id: string;
  file: File;
}

type WorkerResponse =
  | { id: string; ok: true; result: ProcessedMediaResult }
  | { id: string; ok: false; error: string };

const MAX_IMAGE_DIM = 2000;
const THUMB_WIDTH = 320;
const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
const MAX_PDF_BYTES = 25 * 1024 * 1024;
const ALLOWED_INPUT_IMAGE_MIMES = new Set([
  "image/jpeg",
  "image/png",
  "image/webp",
]);

async function computeSha256(
  blob: Blob,
): Promise<{ sha256Hex: string; sha256Base64: string }> {
  const buffer = await blob.arrayBuffer();
  const digest = await crypto.subtle.digest("SHA-256", buffer);
  const bytes = new Uint8Array(digest);

  let hex = "";
  let binary = "";
  for (const byte of bytes) {
    hex += byte.toString(16).padStart(2, "0");
    binary += String.fromCharCode(byte);
  }

  return {
    sha256Hex: hex,
    sha256Base64: btoa(binary),
  };
}

function toWebpFilename(originalName: string): string {
  const stripped = originalName.replace(/\.[^.]+$/, "");
  return `${stripped || "obrazek"}.webp`;
}

async function renderToWebp(
  bitmap: ImageBitmap,
  width: number,
  height: number,
  quality: number,
): Promise<Blob> {
  const canvas = new OffscreenCanvas(width, height);
  const ctx = canvas.getContext("2d");
  if (!ctx) {
    throw new Error("Nepodařilo se inicializovat OffscreenCanvas 2D kontext.");
  }
  // White background flattens PNG transparency cleanly and strips EXIF/GPS metadata.
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, width, height);
  ctx.drawImage(bitmap, 0, 0, width, height);
  return canvas.convertToBlob({ type: "image/webp", quality });
}

async function processFile(file: File): Promise<ProcessedMediaResult> {
  const mime = file.type.toLowerCase();

  if (mime === "application/pdf") {
    if (file.size > MAX_PDF_BYTES) {
      throw new Error("PDF soubor přesahuje maximální limit 25 MB.");
    }
    const { sha256Hex, sha256Base64 } = await computeSha256(file);
    return {
      kind: "pdf",
      filename: file.name,
      mimeType: "application/pdf",
      blob: file,
      sizeBytes: file.size,
      sha256Hex,
      sha256Base64,
      thumbBlob: null,
      thumbSizeBytes: null,
      thumbSha256Hex: null,
      thumbSha256Base64: null,
      originalSizeBytes: file.size,
      width: null,
      height: null,
    };
  }

  if (!ALLOWED_INPUT_IMAGE_MIMES.has(mime)) {
    throw new Error(
      `Nepodporovaný formát souboru (${file.type || "neznámý"}). Podporovány jsou JPEG, PNG, WebP a PDF.`,
    );
  }

  const bitmap = await createImageBitmap(file, {
    imageOrientation: "from-image",
  });

  try {
    const longerSide = Math.max(bitmap.width, bitmap.height);
    const scale = longerSide > MAX_IMAGE_DIM ? MAX_IMAGE_DIM / longerSide : 1;
    const targetW = Math.max(1, Math.round(bitmap.width * scale));
    const targetH = Math.max(1, Math.round(bitmap.height * scale));

    const mainBlob = await renderToWebp(bitmap, targetW, targetH, 0.82);
    if (mainBlob.size > MAX_IMAGE_BYTES) {
      throw new Error("Výsledný WebP obrázek přesahuje limit 10 MB.");
    }

    const thumbW = Math.min(THUMB_WIDTH, bitmap.width);
    const thumbH = Math.max(1, Math.round((bitmap.height / bitmap.width) * thumbW));
    const thumbBlob = await renderToWebp(bitmap, thumbW, thumbH, 0.75);

    const [mainHashes, thumbHashes] = await Promise.all([
      computeSha256(mainBlob),
      computeSha256(thumbBlob),
    ]);

    return {
      kind: "image",
      filename: toWebpFilename(file.name),
      mimeType: "image/webp",
      blob: mainBlob,
      sizeBytes: mainBlob.size,
      sha256Hex: mainHashes.sha256Hex,
      sha256Base64: mainHashes.sha256Base64,
      thumbBlob,
      thumbSizeBytes: thumbBlob.size,
      thumbSha256Hex: thumbHashes.sha256Hex,
      thumbSha256Base64: thumbHashes.sha256Base64,
      originalSizeBytes: file.size,
      width: targetW,
      height: targetH,
    };
  } finally {
    bitmap.close();
  }
}

self.onmessage = async (event: MessageEvent<WorkerRequest>) => {
  const { id, file } = event.data;
  try {
    const result = await processFile(file);
    const payload: WorkerResponse = { id, ok: true, result };
    self.postMessage(payload);
  } catch (error) {
    const payload: WorkerResponse = {
      id,
      ok: false,
      error:
        error instanceof Error
          ? error.message
          : "Zpracování souboru v prohlížeči selhalo.",
    };
    self.postMessage(payload);
  }
};
