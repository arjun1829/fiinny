/**
 * Unit tests for campaign audience segmentation / exclusion.
 * Run: npx tsx --test app/lib/wa/__tests__/campaign-audience.test.ts
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  buildEverSubscribedKeys,
  classifyAccount,
  hasEverSubscribed,
  selectUnsubscribed,
  selectExisting,
  type AudienceUser,
} from "../campaign-audience";

const subs = [
  { ownerPhone: "+91 90000 00001" },
  { ownerId: "9000000002" },
];
const everKeys = buildEverSubscribedKeys(subs);

test("buildEverSubscribedKeys normalises to last-10-digit keys", () => {
  assert.ok(everKeys.has("9000000001"));
  assert.ok(everKeys.has("9000000002"));
  assert.equal(everKeys.size, 2);
});

test("a subscription doc marks the account as ever-subscribed", () => {
  const u: AudienceUser = { id: "9000000001", role: "retailer" };
  assert.equal(hasEverSubscribed(u, everKeys), true);
  assert.equal(classifyAccount(u, everKeys), "existing");
});

test("user-doc snapshot signals also count as ever-subscribed", () => {
  assert.equal(classifyAccount({ id: "7000000001", role: "retailer", isPaid: true }, everKeys), "existing");
  assert.equal(classifyAccount({ id: "7000000002", role: "manufacturer", subscriptionStatus: "expired" }, everKeys), "existing");
  assert.equal(classifyAccount({ id: "7000000003", role: "retailer", subscriptionStatus: "active" }, everKeys), "existing");
  assert.equal(classifyAccount({ id: "7000000004", role: "retailer", seatsPurchased: 3 }, everKeys), "existing");
  assert.equal(classifyAccount({ id: "7000000005", role: "retailer", totalSeats: 1 }, everKeys), "existing");
});

test("never-subscribed retailers/manufacturers are 'unsubscribed'", () => {
  assert.equal(classifyAccount({ id: "8000000001", role: "retailer" }, everKeys), "unsubscribed");
  assert.equal(classifyAccount({ id: "8000000002", role: "manufacturer", subscriptionStatus: "none" }, everKeys), "unsubscribed");
});

test("non-seller roles are ineligible for either segment", () => {
  assert.equal(classifyAccount({ id: "1", role: "customer" }, everKeys), "ineligible");
  assert.equal(classifyAccount({ id: "2", role: "admin" }, everKeys), "ineligible");
  assert.equal(classifyAccount({ id: "3" }, everKeys), "ineligible");
});

test("unsubscribed segment EXCLUDES anyone who ever subscribed", () => {
  const users: AudienceUser[] = [
    { id: "9000000001", role: "retailer" }, // has subscription doc → excluded
    { id: "7000000001", role: "retailer", isPaid: true }, // snapshot paid → excluded
    { id: "8000000001", role: "retailer" }, // never → included
    { id: "8000000002", role: "manufacturer" }, // never → included
    { id: "5", role: "customer" }, // wrong role → excluded
  ];
  const unsub = selectUnsubscribed(users, everKeys);
  assert.deepEqual(unsub.map((u) => u.id).sort(), ["8000000001", "8000000002"]);

  const existing = selectExisting(users, everKeys);
  assert.deepEqual(existing.map((u) => u.id).sort(), ["7000000001", "9000000001"]);

  // The two segments never overlap.
  const unsubIds = new Set(unsub.map((u) => u.id));
  assert.ok(existing.every((u) => !unsubIds.has(u.id)));
});

test("filters: role, state, district, registered-date window", () => {
  const base = { role: "retailer" as const };
  const users: AudienceUser[] = [
    { id: "8000000001", ...base, state: "MH", district: "Pune", createdAt: Date.parse("2026-01-10") },
    { id: "8000000002", ...base, state: "GJ", district: "Surat", createdAt: Date.parse("2026-06-10") },
    { id: "8000000003", role: "manufacturer", state: "MH", district: "Nashik", createdAt: Date.parse("2026-03-10") },
  ];

  assert.deepEqual(
    selectUnsubscribed(users, everKeys, { role: "retailer" }).map((u) => u.id).sort(),
    ["8000000001", "8000000002"],
  );
  assert.deepEqual(
    selectUnsubscribed(users, everKeys, { state: "MH" }).map((u) => u.id).sort(),
    ["8000000001", "8000000003"],
  );
  assert.deepEqual(
    selectUnsubscribed(users, everKeys, { district: "Surat" }).map((u) => u.id),
    ["8000000002"],
  );
  assert.deepEqual(
    selectUnsubscribed(users, everKeys, {
      registeredFromMs: Date.parse("2026-02-01"),
      registeredToMs: Date.parse("2026-05-01"),
    }).map((u) => u.id),
    ["8000000003"],
  );
});
