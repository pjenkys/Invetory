export interface PresignPutParams {
  key: string;
  contentType: string;
  contentLength: number;
  sha256Hex: string;
  expiresInSeconds?: number;
}

export interface PresignedPutResult {
  url: string;
  requiredHeaders: Record<string, string>;
  expiresAt: string;
}

export interface PresignGetOptions {
  expiresInSeconds?: number;
  filename?: string;
  contentType?: string;
}

export interface PresignedGetResult {
  url: string;
  expiresAt: string;
}

export interface HeadObjectResult {
  exists: boolean;
  sizeBytes?: number;
  contentType?: string;
}

export interface StorageDriver {
  readonly kind: "local" | "r2";
  presignPut(params: PresignPutParams): Promise<PresignedPutResult>;
  presignGet(key: string, options?: PresignGetOptions): Promise<PresignedGetResult>;
  getObjectBytes(key: string): Promise<Uint8Array>;
  headObject(key: string): Promise<HeadObjectResult>;
  deleteObject(key: string): Promise<void>;
}

/**
 * Pure Web/standard JS hex-to-Base64 conversion without Node Buffer dependency.
 */
export function hexToBase64(hex: string): string {
  const normalized = hex.trim().toLowerCase();
  if (normalized.length % 2 !== 0) {
    throw new Error("Neplatný hex řetězec pro převod na Base64.");
  }
  const bytes = new Uint8Array(normalized.length / 2);
  for (let i = 0; i < bytes.length; i++) {
    bytes[i] = Number.parseInt(normalized.slice(i * 2, i * 2 + 2), 16);
  }
  let binary = "";
  for (const byte of bytes) {
    binary += String.fromCharCode(byte);
  }
  return btoa(binary);
}
