/**
 * Reading storeDirectory/*: a compact copy of the retailers, manufacturers,
 * profiles and stores records plus per-phone review totals, kept current by
 * Cloud Functions (functions/src/stores/directory.ts). Pure, so the browser
 * (fetchStores) and the server (SEO store pages) can both use it.
 *
 * The records come back shaped like query snapshots ({ docs: [{ id, data() }] })
 * so each reader keeps running its own merge exactly as it did over the
 * collections themselves.
 */

export const STORE_DIRECTORY = "storeDirectory";

export type DirectoryDoc = { id: string; data: () => Record<string, any> };
export type DirectorySnapshot = { docs: DirectoryDoc[] };

export type StoreSources = {
  stores: DirectorySnapshot;
  retailers: DirectorySnapshot;
  manufacturers: DirectorySnapshot;
  profiles: DirectorySnapshot;
  /** storePhone → summed ratings from storeReviews. */
  ratings: Map<string, { sum: number; count: number }>;
};

type Chunk = {
  buildId?: string;
  chunkIndex?: number;
  chunkCount?: number;
  entries?: { c: string; id: string; d: Record<string, any> }[];
  ratings?: Record<string, { sum: number; count: number }>;
};

/** Turns the directory's chunk docs into per-collection snapshots. */
export function sourcesFromDirectory(chunkDocs: Chunk[]): StoreSources {
  const chunks = [...chunkDocs].sort((a, b) => (a.chunkIndex ?? 0) - (b.chunkIndex ?? 0));
  const buildIds = new Set(chunks.map((c) => c.buildId));
  if (chunks.length === 0 || buildIds.size !== 1 || chunks.length !== chunks[0].chunkCount) {
    throw new Error(`store directory unavailable or incomplete (${chunks.length} chunks)`);
  }

  const docs: Record<string, DirectoryDoc[]> = { stores: [], retailers: [], manufacturers: [], profiles: [] };
  const ratings = new Map<string, { sum: number; count: number }>();
  for (const chunk of chunks) {
    for (const e of chunk.entries ?? []) docs[e.c]?.push({ id: e.id, data: () => e.d });
    for (const [phone, agg] of Object.entries(chunk.ratings ?? {})) ratings.set(phone, agg);
  }
  return {
    stores: { docs: docs.stores },
    retailers: { docs: docs.retailers },
    manufacturers: { docs: docs.manufacturers },
    profiles: { docs: docs.profiles },
    ratings,
  };
}

/**
 * A store's online-delivery switch, read the way checkout reads it
 * (fetchStoreOnlineDeliveryAdmin in app/api/payment/create-cart-order):
 * profiles/{phone} when it holds a boolean, else retailers/{phone}, else
 * manufacturers/{phone}, else the first legacy retailer whose `phone` field is
 * the number (+91 form first, then 10 digits). Returns null when none of those
 * records exists, so the caller keeps its own value. (Checkout also reads
 * users/{phone} after profiles; that collection isn't in the directory.)
 *
 * Why: a seller can have several records for one phone, e.g. an old
 * UID-keyed retailers doc with no onlineDelivery field next to the
 * phone-keyed one that has it on. fetchStores keeps ONE record per phone,
 * and on a score tie it kept the old one, so the site showed the seller as
 * not delivering ("No store currently offers online ordering") while
 * checkout would have accepted the order. Taking the flag from the same
 * records checkout uses keeps the two in agreement.
 */
export function checkoutOnlineDelivery(
  sources: Pick<StoreSources, "profiles" | "retailers" | "manufacturers">,
): (phone: string | undefined | null) => boolean | null {
  const byId = (snap: DirectorySnapshot) => new Map(snap.docs.map((d) => [d.id, d.data()]));
  const profiles = byId(sources.profiles);
  const retailers = byId(sources.retailers);
  const manufacturers = byId(sources.manufacturers);
  const legacyByPhone = new Map<string, Record<string, any>>();
  for (const d of sources.retailers.docs) {
    const phone = String(d.data().phone ?? "").trim();
    if (phone && !legacyByPhone.has(phone)) legacyByPhone.set(phone, d.data());
  }
  return (raw) => {
    const phone = String(raw ?? "").trim();
    if (!phone) return null;
    const profile = profiles.get(phone);
    if (profile && typeof profile.onlineDelivery === "boolean") return profile.onlineDelivery;
    const retailer = retailers.get(phone);
    if (retailer) return !!retailer.onlineDelivery;
    const manufacturer = manufacturers.get(phone);
    if (manufacturer) return !!manufacturer.onlineDelivery;
    const legacy = legacyByPhone.get(phone) ?? legacyByPhone.get(phone.replace(/^\+91/, ""));
    if (legacy) return !!legacy.onlineDelivery;
    return null;
  };
}
