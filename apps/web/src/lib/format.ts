import type {
  AttachmentType,
  ItemEventType,
  ItemStatus,
  PersonItemRole,
  PersonPlaceRole,
} from "@inventar/shared";

export const ITEM_STATUS_LABELS: Record<ItemStatus, string> = {
  active: "Aktivní",
  lent: "Půjčeno",
  sold: "Prodáno",
  disposed: "Vyřazeno",
  in_service: "V servisu",
};

export const EVENT_TYPE_LABELS: Record<ItemEventType, string> = {
  warranty: "Záruka",
  extended_warranty: "Prodloužená záruka",
  service: "Servis",
  inspection: "Kontrola / STK",
  insurance: "Pojištění",
  claim: "Reklamace",
  other: "Jiné",
};

export const ATTACHMENT_TYPE_LABELS: Record<AttachmentType, string> = {
  receipt: "Účtenka",
  warranty: "Záruka",
  manual: "Návod PDF",
  screenshot: "Screenshot",
  photo: "Fotka",
  contract: "Smlouva",
  other: "Doklad",
};

export const PLACE_ROLE_LABELS: Record<PersonPlaceRole, string> = {
  owner: "Vlastník",
  resident: "Obyvatel",
  member: "Člen",
  viewer: "Náhled",
};

export const ITEM_ROLE_LABELS: Record<PersonItemRole, string> = {
  owner: "Vlastník",
  primary_user: "Hlavní uživatel",
  borrower: "Vypůjčitel",
};

export function formatDateCz(dateStr: string | null): string {
  if (!dateStr) return "—";
  const [y, m, d] = dateStr.split("-");
  if (!y || !m || !d) return dateStr;
  return `${Number(d)}. ${Number(m)}. ${y}`;
}

export function formatCountdownCz(daysRemaining: number | null): string {
  if (daysRemaining === null) return "Bez data";
  if (daysRemaining === 0) return "Dnes";
  if (daysRemaining === 1) return "Zítra";
  if (daysRemaining === -1) return "Včera (prošlé)";
  if (daysRemaining < -1) {
    const abs = Math.abs(daysRemaining);
    if (abs <= 4) return `Prošlé o ${abs} dny`;
    return `Prošlé o ${abs} dnů`;
  }
  if (daysRemaining <= 4) return `Za ${daysRemaining} dny`;
  if (daysRemaining < 60) return `Za ${daysRemaining} dnů`;
  const months = Math.round(daysRemaining / 30);
  if (months < 12) return `Za ${months} měs.`;
  const years = Math.floor(daysRemaining / 365);
  return years === 1 ? "Za ~1 rok" : `Za ~${years} roky`;
}

export function formatPriceCz(amount: number | null, currency: string | null): string {
  if (amount === null) return "—";
  return `${amount.toLocaleString("cs-CZ")} ${currency ?? "CZK"}`;
}

export function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function getTodayIso(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const d = String(now.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

export function addMonthsToIsoDate(baseDateIso: string, months: number): string {
  const [yStr, mStr, dStr] = baseDateIso.split("-");
  const y = Number(yStr);
  const m = Number(mStr);
  const d = Number(dStr);
  if (!y || !m || !d) return baseDateIso;
  const targetMonthIndex = m - 1 + months;
  const targetYear = y + Math.floor(targetMonthIndex / 12);
  const targetMonth = ((targetMonthIndex % 12) + 12) % 12;
  const lastDayOfTargetMonth = new Date(
    Date.UTC(targetYear, targetMonth + 1, 0, 12, 0, 0),
  ).getUTCDate();
  const dt = new Date(
    Date.UTC(targetYear, targetMonth, Math.min(d, lastDayOfTargetMonth), 12, 0, 0),
  );
  return dt.toISOString().slice(0, 10);
}

export function formatWarrantyDurationCz(months: number): string {
  if (months <= 0) return "Bez záruky";
  if (months % 12 === 0) {
    const years = months / 12;
    if (years === 1) return "1 rok";
    if (years >= 2 && years <= 4) return `${years} roky`;
    return `${years} let`;
  }
  return `${months} měs.`;
}

export function addYearsToIsoDate(baseDateIso: string, years: number): string {
  return addMonthsToIsoDate(baseDateIso, years * 12);
}

export function getInitials(name: string): string {
  return name
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() ?? "")
    .join("");
}

export function pluralizeCz(
  count: number,
  one: string,
  few: string,
  many: string,
): string {
  if (count === 1) return `${count} ${one}`;
  if (count >= 2 && count <= 4) return `${count} ${few}`;
  return `${count} ${many}`;
}
