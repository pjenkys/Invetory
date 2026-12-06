import type { AiExtractionResult } from "@inventar/shared";

export function addMonthsToIsoDate(isoDate: string, months: number): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoDate);
  if (!match) {
    throw new Error(`Neplatné datum YYYY-MM-DD: ${isoDate}`);
  }
  const year = Number(match[1]);
  const monthIndex = Number(match[2]) - 1;
  const day = Number(match[3]);

  const targetMonthTotal = year * 12 + monthIndex + months;
  const targetYear = Math.floor(targetMonthTotal / 12);
  const targetMonthIndex = ((targetMonthTotal % 12) + 12) % 12;

  const daysInTargetMonth = new Date(
    Date.UTC(targetYear, targetMonthIndex + 1, 0),
  ).getUTCDate();
  const clampedDay = Math.min(day, daysInTargetMonth);

  return new Date(Date.UTC(targetYear, targetMonthIndex, clampedDay, 12, 0, 0))
    .toISOString()
    .slice(0, 10);
}

/**
 * Applies Czech statutory warranty heuristics to AI extraction output:
 * - Preserves explicit warranty_valid_until or explicit warranty_months from the document.
 * - For consumer purchases (is_b2b_ico_purchase === false) without explicit warranty,
 *   proposes statutory 24-month warranty from purchase_date.
 * - For B2B purchases with buyer IČO (is_b2b_ico_purchase === true), keeps warranty unset
 *   and attaches a warning note that corporate warranty duration must be verified.
 */
export function applyCzechWarrantyRules(
  extraction: AiExtractionResult,
): AiExtractionResult {
  if (extraction.warranty_valid_until !== null) {
    return {
      ...extraction,
      is_statutory_warranty_estimate: false,
      warranty_note:
        extraction.warranty_note ??
        (extraction.is_b2b_ico_purchase
          ? "Nákup na IČO – ověřte délku záruky dle dokladu."
          : null),
    };
  }

  if (extraction.warranty_months !== null && extraction.purchase_date !== null) {
    return {
      ...extraction,
      warranty_valid_until: addMonthsToIsoDate(
        extraction.purchase_date,
        extraction.warranty_months,
      ),
      is_statutory_warranty_estimate: false,
      warranty_note:
        extraction.warranty_note ??
        (extraction.is_b2b_ico_purchase
          ? "Nákup na IČO – záruka převzata z dokladu, ověřte podmínky."
          : null),
    };
  }

  if (extraction.purchase_date !== null) {
    if (extraction.is_b2b_ico_purchase) {
      return {
        ...extraction,
        warranty_months: null,
        warranty_valid_until: null,
        is_statutory_warranty_estimate: false,
        warranty_note:
          "Nákup na IČO (firmu) – zákonná 24měsíční záruka neplatí automaticky, délku záruky je potřeba ověřit.",
      };
    }

    return {
      ...extraction,
      warranty_months: 24,
      warranty_valid_until: addMonthsToIsoDate(extraction.purchase_date, 24),
      is_statutory_warranty_estimate: true,
      warranty_note:
        "Navržena zákonná spotřebitelská záruka 24 měsíců od data nákupu.",
    };
  }

  if (extraction.is_b2b_ico_purchase) {
    return {
      ...extraction,
      is_statutory_warranty_estimate: false,
      warranty_note:
        "Detekován nákup na IČO – délku záruky je potřeba ověřit.",
    };
  }

  return extraction;
}
