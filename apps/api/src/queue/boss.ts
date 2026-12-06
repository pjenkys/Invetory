import { PgBoss } from "pg-boss";
import { env } from "../config.js";

export const QUEUE_INGEST_ATTACHMENT = "ingest-attachment";
export const QUEUE_CLEANUP_STALE_UPLOADS = "cleanup-stale-uploads";

let bossInstance: PgBoss | null = null;
let startPromise: Promise<PgBoss> | null = null;

export async function ensureBossStarted(
  options: { supervise?: boolean } = {},
): Promise<PgBoss> {
  if (bossInstance) {
    return bossInstance;
  }
  if (startPromise) {
    return startPromise;
  }

  startPromise = (async () => {
    const boss = new PgBoss({
      connectionString: env.DATABASE_URL,
      supervise: options.supervise ?? false,
      schedule: options.supervise ?? false,
    });

    boss.on("error", (err) => {
      console.error("[pg-boss] Chyba fronty:", err);
    });

    await boss.start();

    await boss.createQueue(QUEUE_INGEST_ATTACHMENT, {
      retryLimit: 3,
      retryDelay: 5,
      retryBackoff: true,
      retryDelayMax: 120,
      expireInSeconds: 300,
    });

    await boss.createQueue(QUEUE_CLEANUP_STALE_UPLOADS, {
      retryLimit: 1,
      expireInSeconds: 300,
    });

    bossInstance = boss;
    return boss;
  })();

  try {
    return await startPromise;
  } catch (err) {
    startPromise = null;
    throw err;
  }
}

export async function stopBoss(): Promise<void> {
  const current = bossInstance;
  bossInstance = null;
  startPromise = null;
  if (current) {
    await current.stop({ graceful: true, timeout: 5000 });
  }
}
