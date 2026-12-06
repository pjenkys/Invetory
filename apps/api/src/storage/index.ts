import path from "node:path";
import { env, repoRootDir } from "../config.js";
import type { StorageDriver } from "./driver.js";
import { LocalStorageDriver } from "./local.js";
import { R2StorageDriver } from "./r2.js";

let cachedDriver: StorageDriver | null = null;

export function getStorageDriver(): StorageDriver {
  if (cachedDriver) {
    return cachedDriver;
  }

  if (env.STORAGE_DRIVER === "r2") {
    const endpoint =
      env.R2_ENDPOINT ||
      (env.R2_ACCOUNT_ID
        ? `https://${env.R2_ACCOUNT_ID}.r2.cloudflarestorage.com`
        : undefined);

    if (
      !endpoint ||
      !env.R2_BUCKET ||
      !env.R2_ACCESS_KEY_ID ||
      !env.R2_SECRET_ACCESS_KEY
    ) {
      throw new Error(
        "STORAGE_DRIVER=r2 vyžaduje proměnné R2_BUCKET, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY a R2_ENDPOINT (nebo R2_ACCOUNT_ID).",
      );
    }

    cachedDriver = new R2StorageDriver({
      endpoint,
      bucket: env.R2_BUCKET,
      accessKeyId: env.R2_ACCESS_KEY_ID,
      secretAccessKey: env.R2_SECRET_ACCESS_KEY,
    });
    return cachedDriver;
  }

  const localDir = path.isAbsolute(env.LOCAL_STORAGE_DIR)
    ? env.LOCAL_STORAGE_DIR
    : path.resolve(repoRootDir, env.LOCAL_STORAGE_DIR);

  cachedDriver = new LocalStorageDriver(localDir, env.STORAGE_SIGNING_SECRET);
  return cachedDriver;
}
