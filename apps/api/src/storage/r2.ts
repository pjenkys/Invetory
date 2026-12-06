import {
  DeleteObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  PutObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import {
  type HeadObjectResult,
  type PresignGetOptions,
  type PresignPutParams,
  type PresignedGetResult,
  type PresignedPutResult,
  type StorageDriver,
  hexToBase64,
} from "./driver.js";

export interface R2StorageConfig {
  endpoint: string;
  bucket: string;
  accessKeyId: string;
  secretAccessKey: string;
}

export class R2StorageDriver implements StorageDriver {
  readonly kind = "r2" as const;
  private readonly client: S3Client;
  private readonly bucket: string;

  constructor(config: R2StorageConfig) {
    this.bucket = config.bucket;
    this.client = new S3Client({
      region: "auto",
      endpoint: config.endpoint,
      credentials: {
        accessKeyId: config.accessKeyId,
        secretAccessKey: config.secretAccessKey,
      },
      requestChecksumCalculation: "WHEN_REQUIRED",
      responseChecksumValidation: "WHEN_REQUIRED",
    });
  }

  async presignPut(params: PresignPutParams): Promise<PresignedPutResult> {
    const expiresIn = params.expiresInSeconds ?? 300;
    const checksumBase64 = hexToBase64(params.sha256Hex);

    const command = new PutObjectCommand({
      Bucket: this.bucket,
      Key: params.key,
      ContentType: params.contentType,
      ContentLength: params.contentLength,
      ChecksumAlgorithm: "SHA256",
      ChecksumSHA256: checksumBase64,
    });

    const url = await getSignedUrl(this.client, command, {
      expiresIn,
      unhoistableHeaders: new Set(["x-amz-checksum-sha256"]),
    });

    return {
      url,
      requiredHeaders: {
        "Content-Type": params.contentType,
        "x-amz-checksum-sha256": checksumBase64,
      },
      expiresAt: new Date(Date.now() + expiresIn * 1000).toISOString(),
    };
  }

  async presignGet(
    key: string,
    options: PresignGetOptions = {},
  ): Promise<PresignedGetResult> {
    const expiresIn = options.expiresInSeconds ?? 900;
    const safeFilename = options.filename?.replace(/["\\/\r\n]/g, "_");

    const command = new GetObjectCommand({
      Bucket: this.bucket,
      Key: key,
      ResponseContentType: options.contentType,
      ResponseContentDisposition: safeFilename
        ? `inline; filename="${safeFilename}"`
        : undefined,
    });

    const url = await getSignedUrl(this.client, command, { expiresIn });
    return {
      url,
      expiresAt: new Date(Date.now() + expiresIn * 1000).toISOString(),
    };
  }

  async getObjectBytes(key: string): Promise<Uint8Array> {
    const res = await this.client.send(
      new GetObjectCommand({
        Bucket: this.bucket,
        Key: key,
      }),
    );
    if (!res.Body) {
      throw new Error(`Objekt "${key}" nevrátil žádná data.`);
    }
    return res.Body.transformToByteArray();
  }

  async headObject(key: string): Promise<HeadObjectResult> {
    try {
      const res = await this.client.send(
        new HeadObjectCommand({
          Bucket: this.bucket,
          Key: key,
        }),
      );
      return {
        exists: true,
        sizeBytes:
          res.ContentLength !== undefined ? Number(res.ContentLength) : undefined,
        contentType: res.ContentType,
      };
    } catch (error) {
      const status =
        typeof error === "object" &&
        error !== null &&
        "$metadata" in error &&
        typeof (error as { $metadata?: { httpStatusCode?: number } }).$metadata
          ?.httpStatusCode === "number"
          ? (error as { $metadata: { httpStatusCode: number } }).$metadata
              .httpStatusCode
          : undefined;
      const name =
        error instanceof Error ? error.name : undefined;

      if (status === 404 || name === "NotFound" || name === "NoSuchKey") {
        return { exists: false };
      }
      throw error;
    }
  }

  async deleteObject(key: string): Promise<void> {
    try {
      await this.client.send(
        new DeleteObjectCommand({
          Bucket: this.bucket,
          Key: key,
        }),
      );
    } catch (error) {
      const name = error instanceof Error ? error.name : undefined;
      if (name === "NoSuchKey" || name === "NotFound") {
        return;
      }
      throw error;
    }
  }
}
