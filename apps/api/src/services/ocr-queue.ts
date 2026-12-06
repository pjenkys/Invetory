import {
  QUEUE_INGEST_ATTACHMENT,
  ensureBossStarted,
} from "../queue/boss.js";

export interface OcrJobPayload {
  attachmentId: string;
  itemId: string | null;
  mimeType: string;
  storageKey: string;
}

export type OcrQueueEnqueueHook = (job: OcrJobPayload) => Promise<void>;

const defaultPgBossHook: OcrQueueEnqueueHook = async (job) => {
  const boss = await ensureBossStarted({ supervise: false });
  await boss.send(
    QUEUE_INGEST_ATTACHMENT,
    { attachmentId: job.attachmentId },
    {
      retryLimit: 3,
      retryDelay: 5,
      retryBackoff: true,
      retryDelayMax: 120,
      singletonKey: job.attachmentId,
    },
  );
};

let activeHook: OcrQueueEnqueueHook = defaultPgBossHook;

export function setOcrQueueHook(hook: OcrQueueEnqueueHook | null): void {
  activeHook = hook ?? defaultPgBossHook;
}

export async function enqueueOcrJob(job: OcrJobPayload): Promise<void> {
  await activeHook(job);
}
