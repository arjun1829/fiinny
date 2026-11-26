/**
 * Unit tests for WhatsApp phone normalisation.
 * Run: npx tsx --test app/lib/wa/__tests__/phone-cleanup.test.ts
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  normalizePhone,
  cleanPhoneBatch,
} from "../phone-cleanup";

test("normalizes the four accepted string forms to 91XXXXXXXXXX", () => {
  for (const raw of ["+919876543210", "919876543210", "09876543210", "9876543210"]) {
    const n = normalizePhone(raw);
    assert.equal(n.valid, true, `${raw} should be valid`);
    assert.equal(n.wa, "919876543210");
    assert.equal(n.ten, "9876543210");
  }
});

test("strips spaces, dashes, dots, brackets and other junk", () => {
  assert.equal(normalizePhone("+91 (98765) 43-210").wa, "919876543210");
  assert.equal(normalizePhone("98765.43210").wa, "919876543210");
  assert.equal(normalizePhone("  91-98765-43210  ").wa, "919876543210");
});

test("expands Excel scientific notation", () => {
  assert.equal(normalizePhone("9.8765432109e9").wa, "919876543210");
  assert.equal(normalizePhone("9.876543210E+9").wa, "919876543210"); // 10 digits exactly
  assert.equal(normalizePhone("9.8765e8").reason, "too_short"); // 9.8765e8 = 987650000 (9 digits)
  assert.equal(normalizePhone(9876543210).wa, "919876543210"); // numeric cell
});

test("rejects numbers not starting with 6-9", () => {
  assert.equal(normalizePhone("1234567890").valid, false);
  assert.equal(normalizePhone("5876543210").reason, "bad_leading_digit");
  assert.equal(normalizePhone("0000000000").valid, false);
});

test("rejects wrong-length numbers", () => {
  assert.equal(normalizePhone("98765").reason, "too_short");
  assert.equal(normalizePhone("98765432101234").reason, "too_long");
  assert.equal(normalizePhone("").reason, "empty");
});

test("accepts every valid leading digit 6/7/8/9", () => {
  for (const d of ["6", "7", "8", "9"]) {
    assert.equal(normalizePhone(`${d}123456789`).valid, true);
  }
});

test("cleanPhoneBatch dedupes keeping first occurrence and counts", () => {
  const res = cleanPhoneBatch(
    [
      { raw: "9876543210", name: "Asha" },
      { raw: "+91 98765 43210" }, // duplicate of row 1 (different format)
      { raw: "8000000000", name: "Ravi" },
      { raw: "12345" }, // invalid
      { raw: "" }, // invalid (empty)
    ],
    "दुकानदार",
  );

  assert.equal(res.totalRows, 5);
  assert.equal(res.validCount, 2);
  assert.equal(res.duplicatesRemoved, 1);
  assert.equal(res.invalidCount, 2);

  // first-seen order preserved, first name wins
  assert.deepEqual(res.cleaned.map((c) => c.wa), ["919876543210", "918000000000"]);
  assert.equal(res.cleaned[0].name, "Asha");
});

test("cleanPhoneBatch applies the name fallback", () => {
  const res = cleanPhoneBatch([{ raw: "9876543210" }], "दुकानदार");
  assert.equal(res.cleaned[0].name, "दुकानदार");
});
