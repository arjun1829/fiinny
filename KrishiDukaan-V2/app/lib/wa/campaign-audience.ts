/**
 * Audience segmentation for the two WhatsApp campaigns.
 *
 *   existing      → retailers & manufacturers who have purchased seats before,
 *                   or have an active OR expired subscription.
 *   unsubscribed  → retailer & manufacturer accounts that have NEVER subscribed.
 *
 * The two segments are mutually exclusive: "unsubscribed" must exclude anyone
 * who has ever subscribed. The single authority for "ever subscribed" is the
 * `subscriptions` collection — every seat purchase writes a doc there, whatever
 * its current status. User-doc fields (isPaid / subscriptionStatus / seats) are
 * snapshots that lag, so they are only ever used as ADDITIONAL positive signals
 * for "existing", never to prove someone never subscribed.
 *
 * Pure (no Firebase imports) so the exclusion logic unit-tests in isolation.
 */

export type CampaignRole = "retailer" | "manufacturer";
export type AccountSegment = "existing" | "unsubscribed" | "ineligible";

/** Minimal shape of a user doc this module reasons about. */
export interface AudienceUser {
  id: string;
  role?: string;
  phone?: string;
  name?: string;
  ownerName?: string;
  businessName?: string;
  shopName?: string;
  state?: string;
  district?: string;
  isPaid?: boolean;
  subscriptionStatus?: string;
  seatsPurchased?: number | string;
  totalSeats?: number | string;
  createdAt?: unknown;
}

/** Minimal shape of a subscriptions doc. */
export interface AudienceSubscription {
  ownerPhone?: string;
  ownerId?: string;
}

/** Last 10 digits — matches "+91 98765 43210", "919876543210", "9876543210". */
export function phoneKey(v: unknown): string {
  const digits = String(v ?? "").replace(/\D/g, "");
  return digits.length >= 10 ? digits.slice(-10) : "";
}

export function isCampaignRole(role: unknown): role is CampaignRole {
  return role === "retailer" || role === "manufacturer";
}

/** Build the set of phone keys that have EVER had a subscription doc. */
export function buildEverSubscribedKeys(
  subscriptions: AudienceSubscription[],
): Set<string> {
  const keys = new Set<string>();
  for (const sub of subscriptions) {
    const k = phoneKey(sub.ownerPhone) || phoneKey(sub.ownerId);
    if (k) keys.add(k);
  }
  return keys;
}

function toNum(v: unknown): number {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
}

/**
 * Has this account ever subscribed? True when a subscription doc exists for its
 * phone, OR a user-doc snapshot still shows a paid/active/expired state or
 * purchased seats. Any one positive signal is enough.
 */
export function hasEverSubscribed(
  user: AudienceUser,
  everSubscribedKeys: Set<string>,
): boolean {
  const key = phoneKey(user.id) || phoneKey(user.phone);
  if (key && everSubscribedKeys.has(key)) return true;

  if (user.isPaid === true) return true;
  if (user.subscriptionStatus === "active" || user.subscriptionStatus === "expired") {
    return true;
  }
  if (toNum(user.seatsPurchased) > 0) return true;
  if (toNum(user.totalSeats) > 0) return true;
  return false;
}

/** Classify a single account into a campaign segment. */
export function classifyAccount(
  user: AudienceUser,
  everSubscribedKeys: Set<string>,
): AccountSegment {
  if (!isCampaignRole(user.role)) return "ineligible";
  return hasEverSubscribed(user, everSubscribedKeys) ? "existing" : "unsubscribed";
}

export interface AudienceFilters {
  role?: CampaignRole | "all";
  state?: string;
  district?: string;
  /** Registered on/after this epoch-ms, inclusive. */
  registeredFromMs?: number | null;
  /** Registered on/before this epoch-ms, inclusive. */
  registeredToMs?: number | null;
}

/** Firestore Timestamp | Date | string | number → epoch ms (0 when unknown). */
export function toMillis(v: unknown): number {
  if (!v) return 0;
  if (v instanceof Date) return v.getTime();
  if (typeof v === "number") return v;
  if (typeof v === "string") {
    const ms = Date.parse(v);
    return Number.isFinite(ms) ? ms : 0;
  }
  const o = v as { toMillis?: () => number; toDate?: () => Date; seconds?: number };
  if (typeof o.toMillis === "function") return o.toMillis();
  if (typeof o.toDate === "function") return o.toDate().getTime();
  if (typeof o.seconds === "number") return o.seconds * 1000;
  return 0;
}

function passesFilters(user: AudienceUser, f: AudienceFilters): boolean {
  if (f.role && f.role !== "all" && user.role !== f.role) return false;
  if (f.state && (user.state ?? "") !== f.state) return false;
  if (f.district && (user.district ?? "") !== f.district) return false;
  if (f.registeredFromMs != null || f.registeredToMs != null) {
    const ms = toMillis(user.createdAt);
    if (f.registeredFromMs != null && (ms === 0 || ms < f.registeredFromMs)) return false;
    if (f.registeredToMs != null && (ms === 0 || ms > f.registeredToMs)) return false;
  }
  return true;
}

export interface SegmentedUser extends AudienceUser {
  segment: AccountSegment;
  displayName: string;
}

function displayNameOf(u: AudienceUser): string {
  return (
    u.name ||
    u.ownerName ||
    u.businessName ||
    u.shopName ||
    ""
  );
}

/**
 * Select the never-subscribed accounts (retailers + manufacturers), applying
 * the optional role / state / district / registered-date filters. The exclusion
 * of anyone who ever subscribed happens in classifyAccount via everSubscribedKeys.
 */
export function selectUnsubscribed(
  users: AudienceUser[],
  everSubscribedKeys: Set<string>,
  filters: AudienceFilters = {},
): SegmentedUser[] {
  const out: SegmentedUser[] = [];
  for (const u of users) {
    if (classifyAccount(u, everSubscribedKeys) !== "unsubscribed") continue;
    if (!passesFilters(u, filters)) continue;
    out.push({ ...u, segment: "unsubscribed", displayName: displayNameOf(u) });
  }
  return out;
}

/** Select the ever-subscribed (existing) accounts. */
export function selectExisting(
  users: AudienceUser[],
  everSubscribedKeys: Set<string>,
  filters: AudienceFilters = {},
): SegmentedUser[] {
  const out: SegmentedUser[] = [];
  for (const u of users) {
    if (classifyAccount(u, everSubscribedKeys) !== "existing") continue;
    if (!passesFilters(u, filters)) continue;
    out.push({ ...u, segment: "existing", displayName: displayNameOf(u) });
  }
  return out;
}
