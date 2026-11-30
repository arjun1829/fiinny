/**
 * Online delivery read the way checkout reads it (app/lib/store-directory.ts
 * checkoutOnlineDelivery), used by fetchStores for the "Buy now" store pick.
 *
 *   npx tsx scripts/tests/store-online-flag.test.ts
 */
import assert from "node:assert/strict";
import { checkoutOnlineDelivery, type DirectorySnapshot } from "../../app/lib/store-directory";

const snap = (docs: Array<[string, Record<string, unknown>]>): DirectorySnapshot => ({
  docs: docs.map(([id, d]) => ({ id, data: () => d })),
});

// The 29 Nov 2026 case: profile + phone-keyed retailer say ON, an old
// UID-keyed retailer doc for the same phone has no flag at all.
const SELLER = "+919000000001";
const read = checkoutOnlineDelivery({
  profiles: snap([
    [SELLER, { onlineDelivery: true, role: "manufacturer" }],
    ["+919000000002", { onlineDelivery: false, role: "retailer" }],   // profile OFF wins over retailer ON
    ["+919000000003", { role: "retailer" }],                          // no boolean: fall through
  ]),
  retailers: snap([
    [SELLER, { phone: SELLER, onlineDelivery: true }],
    ["OldUidKeyedDoc0000000000001", { phone: SELLER }],               // the stale duplicate
    ["+919000000002", { phone: "+919000000002", onlineDelivery: true }],
    ["+919000000003", { phone: "+919000000003", onlineDelivery: true }],
    ["LegacyUid000000000000000004", { phone: "+919000000004", onlineDelivery: true }],
    ["LegacyUid000000000000000005", { phone: "9000000005", onlineDelivery: true }],
    ["LegacyUid000000000000000006", { phone: "+919000000006" }],
  ]),
  manufacturers: snap([
    ["+919000000007", { phone: "+919000000007", onlineDelivery: true }],
    ["+919000000008", { phone: "+919000000008" }],
  ]),
});

assert.equal(read(SELLER), true);                // stale duplicate no longer decides
assert.equal(read("+919000000002"), false);      // profile is checked first, like checkout
assert.equal(read("+919000000003"), true);       // no profile boolean → retailers/{phone}
assert.equal(read("+919000000004"), true);       // legacy UID doc found by its phone field
assert.equal(read("+919000000005"), true);       // ...also in 10-digit form
assert.equal(read("+919000000006"), false);      // legacy doc without the flag → off
assert.equal(read("+919000000007"), true);       // manufacturers/{phone}
assert.equal(read("+919000000008"), false);
assert.equal(read("+919999999999"), null);       // no record: caller keeps its own value
assert.equal(read(""), null);
assert.equal(read(undefined), null);

console.log("store-online-flag: all passed");
