/**
 * Phone normalisation for WhatsApp campaign uploads and audiences.
 *
 * One rule, used everywhere a phone comes from the outside world (CSV/XLSX
 * uploads, Firestore user docs). The SERVER re-runs this on every recipient —
 * client-side cleanup is a courtesy, never trusted.
 *
 * Accepted input forms, all normalised to a 10-digit subscriber number:
 *   +91XXXXXXXXXX · 91XXXXXXXXXX · 0XXXXXXXXXX · XXXXXXXXXX
 *   Excel scientific notation (e.g. "9.8765e9") and numeric cells.
 *
 * Valid = 10 digits starting with 6/7/8/9. Valid numbers are returned in the
 * WhatsApp Cloud API wire form: 91XXXXXXXXXX (no leading '+').
 *
 * Pure — no imports — so it unit-tests without any Firebase / DOM setup.
 */

export type PhoneRejectReason =
  | "empty"
  | "scientific_unparseable"
  | "too_short"
  | "too_long"
  | "bad_leading_digit"
  | "invalid";

export interface NormalizedPhone {
  /** The raw cell value as received. */
  raw: string;
  /** 91XXXXXXXXXX when valid, else null. */
  wa: string | null;
  /** Bare 10-digit subscriber number when valid, else null. */
  ten: string | null;
  valid: boolean;
  reason?: PhoneRejectReason;
}

/**
 * Expands Excel scientific notation like "9.8765432109e9" or "9.88E+9" to a
 * plain digit string. Returns null when it isn't scientific notation so callers
 * fall through to normal digit extraction.
 */
function expandScientific(value: string): string | null {
  const m = value.trim().match(/^(\d+(?:\.\d+)?)[eE]\+?(\d+)$/);
  if (!m) return null;
  const mantissa = m[1];
  const exp = parseInt(m[2], 10);
  const [intPart, fracPart = ""] = mantissa.split(".");
  // Shift the decimal point right by `exp` places, padding with zeros.
  const digits = intPart + fracPart;
  const pointPos = intPart.length + exp;
  if (pointPos >= digits.length) {
    return digits + "0".repeat(pointPos - digits.length);
  }
  return digits.slice(0, pointPos);
}

/** Normalise a single raw cell value. Accepts strings and numbers. */
export function normalizePhone(input: unknown): NormalizedPhone {
  const raw = input == null ? "" : String(input);
  const trimmed = raw.trim();
  if (!trimmed) return { raw, wa: null, ten: null, valid: false, reason: "empty" };

  // Excel often hands numeric phone cells back as scientific notation or as a
  // float. Expand that first; otherwise strip every non-digit character.
  let digits: string;
  const sci = expandScientific(trimmed);
  if (sci !== null) {
    digits = sci;
    if (!/^\d+$/.test(digits)) {
      return { raw, wa: null, ten: null, valid: false, reason: "scientific_unparseable" };
    }
  } else {
    digits = trimmed.replace(/\D/g, "");
  }

  // Peel country / trunk prefixes down to the 10-digit subscriber number.
  if (digits.length === 12 && digits.startsWith("91")) digits = digits.slice(2);
  else if (digits.length === 11 && digits.startsWith("0")) digits = digits.slice(1);

  if (digits.length < 10) return { raw, wa: null, ten: null, valid: false, reason: "too_short" };
  if (digits.length > 10) return { raw, wa: null, ten: null, valid: false, reason: "too_long" };

  if (!/^[6-9]/.test(digits)) {
    return { raw, wa: null, ten: null, valid: false, reason: "bad_leading_digit" };
  }
  if (!/^[6-9]\d{9}$/.test(digits)) {
    return { raw, wa: null, ten: null, valid: false, reason: "invalid" };
  }

  return { raw, wa: `91${digits}`, ten: digits, valid: true };
}

export interface PhoneCleanupRow {
  raw: string;
  name?: string;
}

export interface CleanedPhone {
  raw: string;
  wa: string;
  name: string;
}

export interface RejectedPhone {
  raw: string;
  reason: PhoneRejectReason | "duplicate";
}

export interface PhoneCleanupResult {
  /** Unique, valid recipients in first-seen order. */
  cleaned: CleanedPhone[];
  /** Rows that normalised but repeat an earlier valid number. */
  rejected: RejectedPhone[];
  totalRows: number;
  validCount: number;
  duplicatesRemoved: number;
  invalidCount: number;
}

const REJECT_LABELS: Record<PhoneRejectReason | "duplicate", string> = {
  empty: "Empty value",
  scientific_unparseable: "Unreadable scientific-notation cell",
  too_short: "Fewer than 10 digits",
  too_long: "More than 10 digits (after removing 91/0)",
  bad_leading_digit: "Does not start with 6, 7, 8 or 9",
  invalid: "Not a valid Indian mobile number",
  duplicate: "Duplicate of an earlier row",
};

export function rejectReasonLabel(reason: PhoneRejectReason | "duplicate"): string {
  return REJECT_LABELS[reason] ?? "Invalid";
}

/**
 * Clean a batch of upload rows: normalise, drop invalids, de-duplicate keeping
 * the first occurrence, and fall back to the given default name when missing.
 *
 * `fallbackName` defaults to the campaign fallback; callers pass it explicitly
 * so this stays free of any other module import (keeps the unit test hermetic).
 */
export function cleanPhoneBatch(
  rows: PhoneCleanupRow[],
  fallbackName: string,
): PhoneCleanupResult {
  const cleaned: CleanedPhone[] = [];
  const rejected: RejectedPhone[] = [];
  const seen = new Set<string>();
  let duplicatesRemoved = 0;
  let invalidCount = 0;

  for (const row of rows) {
    const norm = normalizePhone(row.raw);
    if (!norm.valid || !norm.wa) {
      invalidCount++;
      rejected.push({ raw: row.raw, reason: norm.reason ?? "invalid" });
      continue;
    }
    if (seen.has(norm.wa)) {
      duplicatesRemoved++;
      rejected.push({ raw: row.raw, reason: "duplicate" });
      continue;
    }
    seen.add(norm.wa);
    cleaned.push({
      raw: row.raw,
      wa: norm.wa,
      name: (row.name ?? "").trim() || fallbackName,
    });
  }

  return {
    cleaned,
    rejected,
    totalRows: rows.length,
    validCount: cleaned.length,
    duplicatesRemoved,
    invalidCount,
  };
}
