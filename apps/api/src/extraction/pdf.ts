import { extractText } from "unpdf";

export const MAX_EXTRACTED_TEXT_BYTES = 500 * 1024;

export interface PdfExtractionResult {
  totalPages: number;
  rawText: string;
  cleanedText: string;
  avgCharsPerPage: number;
}

export function truncateUtf8Bytes(input: string, maxBytes: number): string {
  if (Buffer.byteLength(input, "utf8") <= maxBytes) {
    return input;
  }
  const buf = Buffer.from(input, "utf8").subarray(0, maxBytes);
  // Decode cleanly and drop any incomplete trailing UTF-8 replacement character.
  let decoded = buf.toString("utf8");
  while (decoded.endsWith("\uFFFD")) {
    decoded = decoded.slice(0, -1);
  }
  return decoded.trimEnd();
}

export function cleanExtractedText(
  raw: string,
  maxBytes = MAX_EXTRACTED_TEXT_BYTES,
): string {
  if (!raw) return "";

  let text = raw
    .replace(/\r\n?/g, "\n")
    .replace(/[\u00A0\u202F]/g, " ")
    // Rejoin hyphenated words split across PDF line breaks (e.g. "připo-\njení" -> "připojení")
    .replace(/(\p{L})-[ \t]*\n[ \t]*(\p{L})/gu, "$1$2")
    // Collapse horizontal whitespace runs
    .replace(/[ \t\f\v]+/g, " ")
    // Trim whitespace immediately adjacent to line breaks
    .replace(/[ \t]*\n[ \t]*/g, "\n")
    // Collapse 3+ blank lines to max 1 blank line
    .replace(/\n{3,}/g, "\n\n")
    .trim();

  return truncateUtf8Bytes(text, maxBytes);
}

export async function extractPdfText(
  bytes: Uint8Array,
): Promise<PdfExtractionResult> {
  const result = await extractText(new Uint8Array(bytes), {
    mergePages: true,
  });
  const totalPages = Math.max(1, Number(result.totalPages) || 1);
  const rawText = typeof result.text === "string" ? result.text : "";
  const cleanedText = cleanExtractedText(rawText);
  const avgCharsPerPage = cleanedText.length / totalPages;

  return {
    totalPages,
    rawText,
    cleanedText,
    avgCharsPerPage,
  };
}
