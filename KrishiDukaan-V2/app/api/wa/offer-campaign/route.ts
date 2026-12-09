import { NextRequest, NextResponse } from "next/server";
import { requireAdmin } from "../../../lib/admin-auth";
import { getAdminDb } from "../../../lib/firebase-admin";
import { FieldValue } from "firebase-admin/firestore";
import { getWaProvider } from "../../../lib/wa/provider";
import { cleanPhoneBatch } from "../../../lib/wa/phone-cleanup";
import {
  CAMPAIGN_CONFIG_DOC,
  DEFAULT_SEND_RATE_PER_SEC,
  NAME_FALLBACK,
  OFFER_CODE,
  isCampaignTemplate,
} from "../../../lib/wa/campaigns";
// REUSE the exact resolver + language map the Cloud Function uses, so the sent
// payload (video header + name body + copy_code button) can never drift.
import {
  resolveTemplateComponents,
  resolveTemplateLanguage,
} from "../../../../functions/src/wa/templateResolver";
import type { WaPayload, WaTemplate } from "../../../../functions/src/wa/types";

/**
 * POST /api/wa/offer-campaign — admin-only bulk send of the two approved offer
 * templates (yearly_offer_past_subscribers / first_offer_never_subscribed).
 *
 * Sends SYNCHRONOUSLY through the existing WhatsApp provider and logs each send
 * to the existing waNotifications collection — no new queue/campaign system.
 * Phone numbers are re-validated and de-duplicated here (client cleanup is never
 * trusted). Sends are throttled to ~10/s. Each send happens once; a failure is
 * recorded and never retried (permanent errors are simply skipped).
 *
 * The caller sends recipients in chunks and shows running progress; this route
 * returns a per-recipient result for the chunk it was given.
 */

const MAX_PER_REQUEST = 200;

async function resolveVideoLink(db: FirebaseFirestore.Firestore): Promise<string> {
  try {
    const snap = await db.collection(CAMPAIGN_CONFIG_DOC.collection).doc(CAMPAIGN_CONFIG_DOC.doc).get();
    const url = snap.exists ? String(snap.data()?.offerVideoUrl ?? "") : "";
    if (url) return url;
  } catch { /* fall through to env */ }
  return process.env.WA_CAMPAIGN_OFFER_VIDEO_URL ?? "";
}

export async function POST(req: NextRequest): Promise<NextResponse> {
  const caller = await requireAdmin(req);
  if (caller instanceof NextResponse) return caller;

  let body: { template?: string; recipients?: { phone?: string; name?: string }[] };
  try {
    body = (await req.json()) as typeof body;
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }

  const template = String(body.template ?? "").trim();
  if (!isCampaignTemplate(template)) {
    return NextResponse.json({ error: `Unknown offer template "${template}".` }, { status: 400 });
  }

  const raw = Array.isArray(body.recipients) ? body.recipients : [];
  if (raw.length === 0) return NextResponse.json({ error: "No recipients." }, { status: 400 });
  if (raw.length > MAX_PER_REQUEST) {
    return NextResponse.json({ error: `Too many recipients in one request (max ${MAX_PER_REQUEST}).` }, { status: 400 });
  }

  const db = getAdminDb();

  // Re-validate + de-duplicate server-side.
  const cleaned = cleanPhoneBatch(
    raw.map((r) => ({ raw: String(r.phone ?? ""), name: r.name })),
    NAME_FALLBACK,
  );

  const videoUrl = await resolveVideoLink(db);
  if (!videoUrl && !process.env.WA_FIRST90_HEADER_ID) {
    return NextResponse.json(
      { error: "Offer video header is not configured — set WA_FIRST90_HEADER_ID (media ID) or settings/waCampaigns.offerVideoUrl / WA_CAMPAIGN_OFFER_VIDEO_URL (link)." },
      { status: 400 },
    );
  }

  const provider = getWaProvider();
  const lang = resolveTemplateLanguage(template as WaTemplate);
  const gapMs = Math.max(0, Math.floor(1000 / DEFAULT_SEND_RATE_PER_SEC));
  const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

  const results: { phone: string; name: string; ok: boolean; metaMessageId?: string; error?: string }[] = [];

  for (let i = 0; i < cleaned.cleaned.length; i++) {
    const r = cleaned.cleaned[i];
    const payload: WaPayload = { name: r.name, videoUrl, couponCode: OFFER_CODE };
    const components = resolveTemplateComponents(template as WaTemplate, payload);
    const base = {
      phone: r.wa,
      message: "",
      template,
      payload,
      templateComponents: components,
      source: { event: "admin_offer_campaign", entityType: "marketing", entityId: caller.uid },
      type: "marketing",
      maxRetries: 1, // synchronous single attempt — no retry
    };
    try {
      const result = await provider.sendTemplateMessage(r.wa, template, lang, components as never);
      // Log to the existing notifications collection. status "sent" so the
      // onDocumentCreated trigger does NOT re-send (it only claims "pending");
      // the webhook can still advance it to delivered/read via metaMessageId.
      await db.collection("waNotifications").add({
        ...base,
        status: "sent",
        metaMessageId: result.metaMessageId,
        createdAt: FieldValue.serverTimestamp(),
        sentAt: FieldValue.serverTimestamp(),
        deliveredAt: null, readAt: null, failedAt: null,
        retryCount: 1, lastError: null,
      });
      results.push({ phone: r.wa, name: r.name, ok: true, metaMessageId: result.metaMessageId });
    } catch (err) {
      const error = err instanceof Error ? err.message : String(err);
      await db.collection("waNotifications").add({
        ...base,
        status: "failed",
        metaMessageId: null,
        createdAt: FieldValue.serverTimestamp(),
        sentAt: null, deliveredAt: null, readAt: null,
        failedAt: FieldValue.serverTimestamp(),
        retryCount: 1, lastError: error,
      });
      results.push({ phone: r.wa, name: r.name, ok: false, error });
    }
    if (gapMs > 0 && i < cleaned.cleaned.length - 1) await sleep(gapMs);
  }

  console.log(`[wa/offer-campaign] template=${template} sent=${results.filter((x) => x.ok).length}/${results.length} by=${caller.uid}`);

  return NextResponse.json({
    results,
    summary: {
      requested: raw.length,
      valid: cleaned.validCount,
      duplicates: cleaned.duplicatesRemoved,
      invalid: cleaned.invalidCount,
      sent: results.filter((r) => r.ok).length,
      failed: results.filter((r) => !r.ok).length,
    },
  });
}
