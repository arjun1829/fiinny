/**
 * Single source of truth for the two WhatsApp marketing-offer templates
 * driven from the Marketing Offer flow on /admin/whatsapp/templates.
 *
 * Everything the UI, the create-campaign API route and the Cloud Function need
 * to agree on lives here — template names, the audience segment each one is
 * meant for, the coupon code and the button layout. Nothing in this file is a
 * secret (no tokens / media IDs), so it is safe to import from client code.
 *
 * The campaign VIDEO is an HTTPS link, never a media ID (media IDs expire). The
 * link is stored in one config value: Firestore settings/waCampaigns.offerVideoUrl,
 * falling back to the WA_CAMPAIGN_OFFER_VIDEO_URL env var on the server. Admins
 * edit it from the template-picker step.
 */

export type CampaignTemplateId =
  | "yearly_offer_past_subscribers"
  | "first_offer_never_subscribed";

/** Which audience each template is written for. */
export type CampaignSegment = "existing" | "unsubscribed";

/** The audience source the admin chose on the page. */
export type AudienceSource = "existing" | "unsubscribed" | "upload";

/** The coupon code offered by both templates' "Copy offer code" button. */
export const OFFER_CODE = "FIRST90";

/** Static URL the second (URL) button points at — no URL variable is sent. */
export const OFFER_URL = "https://krishidukan.com/subscription";

/** Meta language code — must match the approved templates EXACTLY (both "en"). */
export const CAMPAIGN_LANGUAGE = "en";

/**
 * Firestore config doc holding the editable video link (public-read settings/,
 * written only by the admin API route via the Admin SDK).
 */
export const CAMPAIGN_CONFIG_DOC = { collection: "settings", doc: "waCampaigns" } as const;

/** Default send rate (messages/sec) the server throttles sends to. */
export const DEFAULT_SEND_RATE_PER_SEC = 10;

/** Fallback recipient name when a phone-only upload row has no name. */
export const NAME_FALLBACK = "दुकानदार";

export interface CampaignTemplateDef {
  id: CampaignTemplateId;
  /** The segment this template is written for (drives the recommendation). */
  segment: CampaignSegment;
  /** Short human label for the card. */
  label: string;
  /** Who it should go to, in plain words. */
  audienceDescription: string;
  /**
   * The message body, in the approved copy, with {{1}} shown as the recipient
   * name placeholder. Used only for the on-page text preview — the actual copy
   * lives in Meta. Keep it close to the approved template so the preview is
   * honest, but this string is never sent.
   */
  bodyPreview: string;
  /**
   * Button layout, in the exact order approved in Meta. `index` is the 0-based
   * position the Cloud API expects. Only the copy_code button gets a component;
   * the static URL button is sent with NO parameter.
   */
  buttons: ReadonlyArray<
    | { index: number; kind: "copy_code"; label: string }
    | { index: number; kind: "url"; label: string; url: string }
  >;
}

export const CAMPAIGN_TEMPLATES: Record<CampaignTemplateId, CampaignTemplateDef> = {
  yearly_offer_past_subscribers: {
    id: "yearly_offer_past_subscribers",
    segment: "existing",
    label: "Yearly Offer — Past Subscribers",
    audienceDescription:
      "Retailers & manufacturers who have bought seats before, or whose subscription is active or expired.",
    bodyPreview:
      "नमस्ते {{1}}, Krishi Dukan की ओर से आपके लिए सालाना सब्सक्रिप्शन पर खास ऑफर! " +
      "नीचे दिया कोड इस्तेमाल करें और अपनी दुकान को फिर से ऑनलाइन लाएँ.",
    buttons: [
      { index: 0, kind: "copy_code", label: "Copy offer code" },
      { index: 1, kind: "url", label: "View offer", url: OFFER_URL },
    ],
  },
  first_offer_never_subscribed: {
    id: "first_offer_never_subscribed",
    segment: "unsubscribed",
    label: "First Offer — Never Subscribed",
    audienceDescription:
      "Retailer & manufacturer accounts that have never subscribed.",
    bodyPreview:
      "नमस्ते {{1}}, Krishi Dukan पर अपनी पहली सब्सक्रिप्शन पर खास छूट पाएँ! " +
      "नीचे दिया कोड इस्तेमाल करें और अपनी दुकान ऑनलाइन शुरू करें.",
    buttons: [
      { index: 0, kind: "copy_code", label: "Copy offer code" },
      { index: 1, kind: "url", label: "View offer", url: OFFER_URL },
    ],
  },
};

export const CAMPAIGN_TEMPLATE_IDS = Object.keys(
  CAMPAIGN_TEMPLATES,
) as CampaignTemplateId[];

export function isCampaignTemplate(v: string): v is CampaignTemplateId {
  return Object.prototype.hasOwnProperty.call(CAMPAIGN_TEMPLATES, v);
}

/** Template recommended for a given audience tab. */
export function recommendedTemplateFor(
  source: AudienceSource,
): CampaignTemplateId {
  return source === "unsubscribed"
    ? "first_offer_never_subscribed"
    : "yearly_offer_past_subscribers";
}

/**
 * True when the chosen template doesn't match the audience tab's segment — the
 * UI warns but still allows the send (uploads are freeform, so never mismatch).
 */
export function isTemplateAudienceMismatch(
  template: CampaignTemplateId,
  source: AudienceSource,
): boolean {
  if (source === "upload") return false;
  return CAMPAIGN_TEMPLATES[template].segment !== source;
}

/** Fill {{1}} in the body preview with a sample / real name. */
export function renderBodyPreview(
  template: CampaignTemplateId,
  name: string,
): string {
  return CAMPAIGN_TEMPLATES[template].bodyPreview.replace(
    /\{\{1\}\}/g,
    name || NAME_FALLBACK,
  );
}
