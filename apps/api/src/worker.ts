import path from "node:path";
import { fileURLToPath } from "node:url";
import type { JobWithMetadata } from "pg-boss";
import { pool } from "./db/pool.js";
import {
  cleanupStaleUploadingAttachments,
  processIngestAttachment,
} from "./extraction/ingest.js";
import {
  QUEUE_CLEANUP_STALE_UPLOADS,
  QUEUE_INGEST_ATTACHMENT,
  ensureBossStarted,
  stopBoss,
} from "./queue/boss.js";

export interface IngestJobData {
  attachmentId: string;
}

export async function startWorker(): Promise<void> {
  const boss = await ensureBossStarted({ supervise: true });

  await boss.work(
    QUEUE_INGEST_ATTACHMENT,
    { batchSize: 1, includeMetadata: true },
    async (jobs) => {
      for (const rawJob of jobs) {
        const job = rawJob as JobWithMetadata<IngestJobData>;
        const attachmentId = job.data?.attachmentId;
        if (!attachmentId) continue;

        try {
          const outcome = await processIngestAttachment(attachmentId);
          console.log(
            `[worker] Zpracována příloha ${attachmentId}: ${outcome.branch} -> ${outcome.status}`,
          );
        } catch (err) {
          console.error(
            `[worker] Chyba při zpracování přílohy ${attachmentId} (pokus ${job.retryCount + 1}/${job.retryLimit + 1}):`,
            err,
          );
          if (job.retryCount >= job.retryLimit) {
            await pool.query(
              "UPDATE attachments SET ocr_status = 'failed' WHERE id = $1",
              [attachmentId],
            );
          }
          throw err;
        }
      }
    },
  );

  await boss.work(QUEUE_CLEANUP_STALE_UPLOADS, async () => {
    const deleted = await cleanupStaleUploadingAttachments();
    if (deleted > 0) {
      console.log(
        `[worker] Úklid nepotvrzených příloh: smazáno ${deleted} záznamů starších 24 hodin.`,
      );
    }
  });

  await boss.schedule(
    QUEUE_CLEANUP_STALE_UPLOADS,
    "0 3 * * *",
    {},
    { tz: "Europe/Prague" },
  );

  console.log(
    `[worker] pg-boss worker spuštěn (fronty: ${QUEUE_INGEST_ATTACHMENT}, cron: ${QUEUE_CLEANUP_STALE_UPLOADS}).`,
  );
}

const isEntrypoint =
  process.argv[1] !== undefined &&
  path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isEntrypoint) {
  await startWorker();

  const shutdown = async (signal: string) => {
    console.log(`[worker] Ukončuji (${signal})...`);
    await stopBoss();
    await pool.end();
    process.exit(0);
  };

  process.on("SIGINT", () => void shutdown("SIGINT"));
  process.on("SIGTERM", () => void shutdown("SIGTERM"));
}
