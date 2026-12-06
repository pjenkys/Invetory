import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import {
  type HeadObjectResult,
  type PresignGetOptions,
  type PresignPutParams,
  type PresignedGetResult,
  type PresignedPutResult,
  type StorageDriver,
  hexToBase64,
} from "./driver.js";

interface SignedPutPayload {
  op: "put";
  key: string;
  contentType: string;
  contentLength: number;
  sha256Hex: string;
  exp: number;
}

interface SignedGetPayload {
  op: "get";
  key: string;
  contentType?: string;
  filename?: string;
  exp: number;
}

type SignedPayload = SignedPutPayload | SignedGetPayload;

export class LocalStorageError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
    this.name = "LocalStorageError";
  }
}

export class LocalStorageDriver implements StorageDriver {
  readonly kind = "local" as const;
  private readonly baseDir: string;
  private readonly secret: string;

  constructor(baseDir: string, secret: string) {
    this.baseDir = path.resolve(baseDir);
    this.secret = secret;
  }

  private resolveSafePath(key: string): string {
    const cleanKey = key.replace(/\\/g, "/").replace(/^\/+/, "");
    if (!cleanKey || cleanKey.includes("..")) {
      throw new LocalStorageError(400, "Neplatný klíč souboru.");
    }
    const target = path.resolve(this.baseDir, cleanKey);
    const relative = path.relative(this.baseDir, target);
    if (relative.startsWith("..") || path.isAbsolute(relative)) {
      throw new LocalStorageError(400, "Neplatná cesta souboru.");
    }
    return target;
  }

  private signToken(payload: SignedPayload): string {
    const encoded = Buffer.from(JSON.stringify(payload), "utf8").toString(
      "base64url",
    );
    const mac = crypto
      .createHmac("sha256", this.secret)
      .update(encoded)
      .digest("base64url");
    return `${encoded}.${mac}`;
  }

  private verifyToken<T extends SignedPayload>(
    token: string,
    expectedOp: T["op"],
  ): T {
    const parts = token.split(".");
    if (parts.length !== 2) {
      throw new LocalStorageError(403, "Neplatný podpisový token.");
    }
    const [encoded, providedMac] = parts;
    if (!encoded || !providedMac) {
      throw new LocalStorageError(403, "Neplatný podpisový token.");
    }

    const expectedMac = crypto
      .createHmac("sha256", this.secret)
      .update(encoded)
      .digest("base64url");

    const providedBuf = Buffer.from(providedMac, "utf8");
    const expectedBuf = Buffer.from(expectedMac, "utf8");
    if (
      providedBuf.length !== expectedBuf.length ||
      !crypto.timingSafeEqual(providedBuf, expectedBuf)
    ) {
      throw new LocalStorageError(403, "Neplatný HMAC podpis úložiště.");
    }

    const payload = JSON.parse(
      Buffer.from(encoded, "base64url").toString("utf8"),
    ) as SignedPayload;

    if (payload.op !== expectedOp) {
      throw new LocalStorageError(403, "Neplatná operace podpisového tokenu.");
    }
    if (Date.now() > payload.exp) {
      throw new LocalStorageError(403, "Platnost podepsaného odkazu vypršela.");
    }
    return payload as T;
  }

  async presignPut(params: PresignPutParams): Promise<PresignedPutResult> {
    const expiresIn = params.expiresInSeconds ?? 300;
    const exp = Date.now() + expiresIn * 1000;
    const checksumBase64 = hexToBase64(params.sha256Hex);

    const token = this.signToken({
      op: "put",
      key: params.key,
      contentType: params.contentType,
      contentLength: params.contentLength,
      sha256Hex: params.sha256Hex.toLowerCase(),
      exp,
    });

    return {
      url: `/api/v1/storage/put/${token}`,
      requiredHeaders: {
        "Content-Type": params.contentType,
        "x-amz-checksum-sha256": checksumBase64,
      },
      expiresAt: new Date(exp).toISOString(),
    };
  }

  async presignGet(
    key: string,
    options: PresignGetOptions = {},
  ): Promise<PresignedGetResult> {
    const expiresIn = options.expiresInSeconds ?? 900;
    const exp = Date.now() + expiresIn * 1000;

    const token = this.signToken({
      op: "get",
      key,
      contentType: options.contentType,
      filename: options.filename,
      exp,
    });

    return {
      url: `/api/v1/storage/get/${token}`,
      expiresAt: new Date(exp).toISOString(),
    };
  }

  async getObjectBytes(key: string): Promise<Uint8Array> {
    const target = this.resolveSafePath(key);
    try {
      const data = await fs.readFile(target);
      return new Uint8Array(data);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") {
        throw new LocalStorageError(404, "Soubor v lokálním úložišti neexistuje.");
      }
      throw error;
    }
  }

  async headObject(key: string): Promise<HeadObjectResult> {
    const target = this.resolveSafePath(key);
    try {
      const stat = await fs.stat(target);
      if (!stat.isFile()) {
        return { exists: false };
      }
      return {
        exists: true,
        sizeBytes: stat.size,
      };
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") {
        return { exists: false };
      }
      throw error;
    }
  }

  async deleteObject(key: string): Promise<void> {
    const target = this.resolveSafePath(key);
    await fs.rm(target, { force: true });
  }

  async handleSignedPut(
    token: string,
    contentTypeHeader: string | undefined,
    checksumHeader: string | undefined,
    body: Uint8Array,
  ): Promise<{ key: string; sizeBytes: number; sha256Hex: string }> {
    const payload = this.verifyToken<SignedPutPayload>(token, "put");

    if (
      contentTypeHeader &&
      contentTypeHeader.split(";")[0]?.trim().toLowerCase() !==
        payload.contentType.toLowerCase()
    ) {
      throw new LocalStorageError(
        400,
        `Content-Type nesouhlasí s podepsaným požadavkem (${payload.contentType}).`,
      );
    }

    const expectedChecksumBase64 = hexToBase64(payload.sha256Hex);
    if (checksumHeader && checksumHeader.trim() !== expectedChecksumBase64) {
      throw new LocalStorageError(
        400,
        "Hlavička x-amz-checksum-sha256 nesouhlasí s očekávaným otiskem.",
      );
    }

    if (body.byteLength !== payload.contentLength) {
      throw new LocalStorageError(
        400,
        `Velikost nahraných dat (${body.byteLength}) neodpovídá deklarované velikosti (${payload.contentLength}).`,
      );
    }

    const actualSha256 = crypto
      .createHash("sha256")
      .update(body)
      .digest("hex")
      .toLowerCase();

    if (actualSha256 !== payload.sha256Hex) {
      throw new LocalStorageError(
        400,
        "SHA-256 nahraného souboru nesouhlasí s deklarovaným otiskem.",
      );
    }

    const target = this.resolveSafePath(payload.key);
    await fs.mkdir(path.dirname(target), { recursive: true });
    const tempPath = `${target}.tmp-${crypto.randomUUID()}`;
    await fs.writeFile(tempPath, body);
    await fs.rename(tempPath, target);

    return {
      key: payload.key,
      sizeBytes: body.byteLength,
      sha256Hex: actualSha256,
    };
  }

  async handleSignedGet(token: string): Promise<{
    data: Buffer;
    contentType: string;
    filename?: string;
  }> {
    const payload = this.verifyToken<SignedGetPayload>(token, "get");
    const target = this.resolveSafePath(payload.key);

    try {
      const data = await fs.readFile(target);
      return {
        data,
        contentType: payload.contentType ?? "application/octet-stream",
        filename: payload.filename,
      };
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") {
        throw new LocalStorageError(404, "Soubor v lokálním úložišti neexistuje.");
      }
      throw error;
    }
  }
}
