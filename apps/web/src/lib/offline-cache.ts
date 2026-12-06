import type { Attachment } from "@inventar/shared";

const CACHE_NAME = "inventar-attachments-v1";

function blobCacheKey(id: string): string {
  return `/__offline_attachments/blob/${encodeURIComponent(id)}`;
}

function metaCacheKey(id: string): string {
  return `/__offline_attachments/meta/${encodeURIComponent(id)}`;
}

export function isCacheApiSupported(): boolean {
  return typeof window !== "undefined" && "caches" in window;
}

export async function isAttachmentCachedOffline(id: string): Promise<boolean> {
  if (!isCacheApiSupported()) return false;
  try {
    const cache = await caches.open(CACHE_NAME);
    const match = await cache.match(blobCacheKey(id));
    return Boolean(match);
  } catch {
    return false;
  }
}

export async function saveAttachmentOffline(
  attachment: Attachment,
  blob: Blob,
): Promise<void> {
  if (!isCacheApiSupported()) return;
  const cache = await caches.open(CACHE_NAME);
  await Promise.all([
    cache.put(
      blobCacheKey(attachment.id),
      new Response(blob, {
        headers: {
          "Content-Type": attachment.mime_type,
          "X-Attachment-Filename": encodeURIComponent(attachment.filename),
        },
      }),
    ),
    cache.put(
      metaCacheKey(attachment.id),
      new Response(JSON.stringify(attachment), {
        headers: { "Content-Type": "application/json" },
      }),
    ),
  ]);
}

export async function getOfflineAttachment(
  id: string,
): Promise<{ blob: Blob; meta: Attachment | null } | null> {
  if (!isCacheApiSupported()) return null;
  try {
    const cache = await caches.open(CACHE_NAME);
    const [blobRes, metaRes] = await Promise.all([
      cache.match(blobCacheKey(id)),
      cache.match(metaCacheKey(id)),
    ]);
    if (!blobRes) return null;
    const blob = await blobRes.blob();
    const meta = metaRes ? ((await metaRes.json()) as Attachment) : null;
    return { blob, meta };
  } catch {
    return null;
  }
}

export async function removeOfflineAttachment(id: string): Promise<void> {
  if (!isCacheApiSupported()) return;
  const cache = await caches.open(CACHE_NAME);
  await Promise.all([
    cache.delete(blobCacheKey(id)),
    cache.delete(metaCacheKey(id)),
  ]);
}
