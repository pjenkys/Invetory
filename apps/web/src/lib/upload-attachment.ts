import type { Attachment, AttachmentType } from "@inventar/shared";
import type { ProcessedMediaResult } from "../workers/media-processor.worker.js";
import { api, type Perspective } from "./api.js";

export type UploadPhase = "processing" | "uploading" | "confirming";

export interface UploadProgress {
  phase: UploadPhase;
  percent: number;
  label: string;
}

export interface UploadAttachmentOptions {
  itemId: string;
  perspective: Perspective;
  file: File;
  type: AttachmentType;
  eventId?: string | null;
  onProgress?: (progress: UploadProgress) => void;
}

export interface UploadAttachmentResult {
  duplicate: boolean;
  attachment: Attachment;
  processed: ProcessedMediaResult;
}

type WorkerResponse =
  | { id: string; ok: true; result: ProcessedMediaResult }
  | { id: string; ok: false; error: string };

let sharedWorker: Worker | null = null;
let jobCounter = 0;

function getWorker(): Worker {
  if (!sharedWorker) {
    sharedWorker = new Worker(
      new URL("../workers/media-processor.worker.ts", import.meta.url),
      { type: "module" },
    );
  }
  return sharedWorker;
}

export function processFileInWorker(file: File): Promise<ProcessedMediaResult> {
  return new Promise((resolve, reject) => {
    const worker = getWorker();
    const id = `job-${++jobCounter}-${Date.now()}`;

    const handleMessage = (event: MessageEvent<WorkerResponse>) => {
      if (event.data.id !== id) return;
      cleanup();
      if (event.data.ok) {
        resolve(event.data.result);
      } else {
        reject(new Error(event.data.error));
      }
    };

    const handleError = (err: ErrorEvent) => {
      cleanup();
      reject(new Error(err.message || "Chyba ve Web Workeru při zpracování souboru."));
    };

    const cleanup = () => {
      worker.removeEventListener("message", handleMessage);
      worker.removeEventListener("error", handleError);
    };

    worker.addEventListener("message", handleMessage);
    worker.addEventListener("error", handleError);
    worker.postMessage({ id, file });
  });
}

function xhrPutBlob(
  url: string,
  blob: Blob,
  headers: Record<string, string>,
  onBytesProgress: (loaded: number, total: number) => void,
): Promise<void> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("PUT", url, true);

    for (const [key, value] of Object.entries(headers)) {
      if (key.toLowerCase() === "content-length") continue;
      xhr.setRequestHeader(key, value);
    }

    xhr.upload.onprogress = (ev) => {
      if (ev.lengthComputable) {
        onBytesProgress(ev.loaded, ev.total);
      }
    };

    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        onBytesProgress(blob.size, blob.size);
        resolve();
      } else {
        let message = `Nahrání souboru selhalo (HTTP ${xhr.status}).`;
        try {
          const parsed = JSON.parse(xhr.responseText) as { error?: string };
          if (parsed.error) message = parsed.error;
        } catch {
          // Ignore non-JSON error bodies from external S3/R2
        }
        reject(new Error(message));
      }
    };

    xhr.onerror = () => {
      reject(new Error("Síťová chyba při nahrávání přílohy do úložiště."));
    };

    xhr.onabort = () => {
      reject(new Error("Nahrávání přílohy bylo přerušeno."));
    };

    xhr.send(blob);
  });
}

export async function uploadAttachment(
  options: UploadAttachmentOptions,
): Promise<UploadAttachmentResult> {
  const { itemId, perspective, file, type, eventId, onProgress } = options;

  onProgress?.({
    phase: "processing",
    percent: 5,
    label:
      file.type === "application/pdf"
        ? "Ověřuji PDF a počítám kontrolní součet..."
        : "Převádím obrázek do WebP a vytvářím náhled...",
  });

  const processed = await processFileInWorker(file);

  onProgress?.({
    phase: "uploading",
    percent: 15,
    label: "Připravuji bezpečný přenos...",
  });

  const presign = await api.presignAttachment(perspective, {
    item_id: itemId,
    event_id: eventId ?? null,
    type,
    filename: processed.filename,
    mime_type: processed.mimeType,
    size_bytes: processed.sizeBytes,
    sha256: processed.sha256Hex,
    ...(processed.thumbSizeBytes && processed.thumbSha256Hex
      ? {
          thumb_size_bytes: processed.thumbSizeBytes,
          thumb_sha256: processed.thumbSha256Hex,
        }
      : {}),
  });

  if (presign.duplicate) {
    onProgress?.({
      phase: "confirming",
      percent: 100,
      label: "Soubor už u položky existuje (přeskočeno).",
    });
    return {
      duplicate: true,
      attachment: presign.attachment,
      processed,
    };
  }

  const totalBytes = processed.sizeBytes + (processed.thumbSizeBytes ?? 0);
  let mainLoaded = 0;
  let thumbLoaded = 0;

  const reportUploadProgress = () => {
    const ratio = totalBytes > 0 ? (mainLoaded + thumbLoaded) / totalBytes : 1;
    const pct = Math.min(95, Math.round(15 + ratio * 80));
    onProgress?.({
      phase: "uploading",
      percent: pct,
      label: `Nahrávám do úložiště (${Math.round(ratio * 100)} %)...`,
    });
  };

  const mainHeaders = {
    ...presign.requiredHeaders,
    "x-amz-checksum-sha256":
      presign.requiredHeaders["x-amz-checksum-sha256"] ?? processed.sha256Base64,
  };

  await xhrPutBlob(presign.uploadUrl, processed.blob, mainHeaders, (loaded) => {
    mainLoaded = loaded;
    reportUploadProgress();
  });

  if (presign.thumbUploadUrl && processed.thumbBlob && processed.thumbSha256Base64) {
    const thumbHeaders = {
      ...(presign.thumbRequiredHeaders ?? { "Content-Type": "image/webp" }),
      "x-amz-checksum-sha256":
        presign.thumbRequiredHeaders?.["x-amz-checksum-sha256"] ??
        processed.thumbSha256Base64,
    };
    await xhrPutBlob(
      presign.thumbUploadUrl,
      processed.thumbBlob,
      thumbHeaders,
      (loaded) => {
        thumbLoaded = loaded;
        reportUploadProgress();
      },
    );
  }

  onProgress?.({
    phase: "confirming",
    percent: 98,
    label: "Ověřuji a zařazuji ke zpracování...",
  });

  const confirmed = await api.confirmAttachment(presign.attachmentId, perspective);

  onProgress?.({
    phase: "confirming",
    percent: 100,
    label: "Hotovo",
  });

  return {
    duplicate: false,
    attachment: confirmed.attachment,
    processed,
  };
}
