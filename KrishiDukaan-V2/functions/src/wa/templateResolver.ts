import type { WaTemplate, WaPayload, WaTemplateComponent, WaTextParam } from "./types";

/**
 * Returns the BCP-47 language code for a given template as registered in Meta
 * Business Manager. Must match exactly — mismatches produce error 132001.
 * Defaults to "mr" (Marathi) for all existing templates; override per-template
 * only when a template is approved under a different language.
 */
export function resolveTemplateLanguage(template: WaTemplate): string {
  switch (template) {
    case "reel_promo_hindi":
    case "free_seats_assigned":
    case "navratri_offer_free":
    case "navratri_offer_paid":
    case "order_tracking_link":
    case "enquiry_hindi":
      return "hi";
    case "yearly_offer_past_subscribers":
    case "first_offer_never_subscribed":
      // Marketing campaign templates — approved in Meta under English.
      return "en";
    default:
      return "mr";
  }
}

function t(text: string): WaTextParam {
  return { type: "text", text };
}

function body(...texts: string[]): WaTemplateComponent {
  return { type: "body", parameters: texts.map(t) };
}

/**
 * Builds the WhatsApp Cloud API template component array for a given template
 * and its payload. The parameter order MUST match the {{1}}, {{2}}… variable
 * order in the approved Meta template exactly.
 *
 * If the template has no variable placeholders (e.g. a fully static template),
 * return an empty array — the Cloud API accepts that fine.
 *
 * Update this function whenever a template's variable list changes in Meta.
 */
export function resolveTemplateComponents(
  template: WaTemplate,
  payload: WaPayload
): WaTemplateComponent[] {
  const p = (key: string): string => String(payload[key] ?? "");
  // Fallback chain applied to every template that uses an owner/business name.
  const name = (): string =>
    p("ownerName") || p("businessName") || p("shopName") || "User";

  switch (template) {
    case "subscription_welcome":
      // {{1}} = ownerName → businessName → shopName → "User"
      // Static URL button (https://krishidukan.com/dashboard) — no button component needed
      return [body(name())];

    case "subscription_expiry":
      // {{1}} = ownerName → businessName → shopName → "User"
      // {{2}} = formattedExpiryDate (human-readable, e.g. "15 July 2026")
      // Static URL button (https://krishidukan.com/dashboard/settings) — no button component needed
      return [body(name(), p("formattedExpiryDate"))];

    case "manufacturer_network_summary":
      // {{1}} = ownerName → businessName → shopName → "User"
      // {{2}} = retailerCount
      // Static URL button (https://krishidukan.com/dashboard/manufacturer/retailers) — no button component needed
      return [body(name(), p("retailerCount"))];

    case "order_notification":
      // Sent to the SELLER when a new order arrives.
      // {{1}} = shopName → businessName → "Retailer"
      // Static Orders Dashboard URL button in the template — no button component needed.
      return [body(p("shopName") || p("businessName") || "Retailer")];

    case "enquiry_hindi":
      // Hindi (hi) Utility template. Sent to the ONE retailer the customer
      // selected for a line whose payment failed / checkout was abandoned.
      // Body (no header, no footer):
      //   {{1}} = shopName → businessName → "Retailer"  (retailer / store name)
      //   {{2}} = customerName
      //   {{3}} = product (first item, "+N more" when the basket had several)
      // CTA is a static "Visit website" URL button in the approved template
      // (https://krishidukan.com/dashboard/enquiry) — static, so no button
      // component is sent from here.
      return [
        body(
          p("shopName") || p("businessName") || "Retailer",
          p("customerName"),
          p("product"),
        ),
      ];

    case "order_reassign_offer":
      // Sent to every seller offered an order another seller rejected.
      // {{1}} = product ("X +N more"), {{2}} = delivery area (city pincode)
      // Static URL button: https://krishidukan.com/dashboard/orders?tab=requests
      return [body(p("product"), p("area") || "your area")];

    case "order_confirmation_customer":
      // Sent to the CUSTOMER immediately after order placement.
      // Body:   {{1}} = customerName
      // Button 0 (Dynamic URL): {{1}} = orderId
      //   Meta template base URL: https://krishidukan.com/invoice/
      //   Full resolved URL: https://krishidukan.com/invoice/{orderId}
      return [
        body(p("customerName")),
        { type: "button", sub_type: "url", index: 0, parameters: [t(p("orderId"))] },
      ];

    case "order_tracking_link":
      // Sent to the CUSTOMER when their shipment is dispatched. Hindi (hi).
      // Matches the approved Meta template — BODY has FOUR variables, no header,
      // no buttons:
      //   {{1}} = customerName
      //   {{2}} = trackingUrl          (the FULL tracking link, inline in the body
      //           text — NOT a dynamic URL button, so no button component is sent)
      //   {{3}} = trackingIdTypeLabel  (e.g. "AWB Number"; a custom label for "Other")
      //   {{4}} = trackingId           (the identifier itself)
      return [body(p("customerName"), p("trackingUrl"), p("trackingIdTypeLabel"), p("trackingId"))];

    case "order_accept_pending":
      // Sent to the SELLER (retailer) when an online delivery order has been
      // waiting for accept/reject for ≥24h. Marathi (mr — the resolver default).
      // Body:
      //   {{1}} = retailerName — retailer's business name, falling back to their
      //           real (owner) name; never the customer's name.
      //   {{2}} = productName   (first ordered item, "+N more" when several)
      //   {{3}} = pendingDays   (whole days the order has been pending)
      // CTA is a static URL button (https://krishidukan.com/dashboard/orders) —
      // static, so no button component is sent from here.
      return [
        body(
          p("retailerName") || "व्यापारी",
          p("productName"),
          p("pendingDays"),
        ),
      ];

    case "product_assignment_onboarded":
      // Body: {{1}} = retailerName  {{2}} = manufacturerName  {{3}} = productName
      // Button 0 (Dynamic URL): {{1}} = productId
      return [
        body(p("retailerName"), p("manufacturerName"), p("productName")),
        { type: "button", sub_type: "url", index: 0, parameters: [t(p("productId"))] },
      ];

    case "product_assignment_pending_signup":
      // Body: {{1}} = retailerName  {{2}} = manufacturerName  {{3}} = productName
      // Button 0 (Dynamic URL): {{1}} = inviteCode (signup URL)
      // Button 1 (Dynamic URL): {{1}} = productId (product URL)
      return [
        body(p("retailerName"), p("manufacturerName"), p("productName")),
        { type: "button", sub_type: "url", index: 0, parameters: [t(p("inviteCode"))] },
        { type: "button", sub_type: "url", index: 1, parameters: [t(p("productId"))] },
      ];

    case "retailer_onboarding":
      // Body: {{1}} = retailerName  {{2}} = manufacturerName
      // Button 0 (Dynamic URL): {{1}} = inviteCode
      return [
        body(p("retailerName"), p("manufacturerName")),
        { type: "button", sub_type: "url", index: 0, parameters: [t(p("inviteCode"))] },
      ];

    case "payment_failed_app_update":
      // Marathi Utility template (Meta ID 2083284825612732).
      // Body {{1}} = ownerName → businessName → shopName → "User"
      // Buttons are static CTAs: "ॲप अपडेट करा" and "पुन्हा पेमेंट करा".
      return [body(name())];

    case "retailer_seat_promotion": {
      // Manual admin campaign — never triggered automatically.
      // Header: static IMAGE (must be passed explicitly — Meta requires it even for static headers).
      // Body {{1}} = businessName → shopName → name → "Business"
      // Button: static URL — no component needed.
      // Image media ID: upload once via WhatsApp Media API; refresh if it expires (~30d unused).
      // Stored in WA_SEAT_PROMO_HEADER_ID env var; falls back to the upload from 2026-09-02.
      const headerImageId =
        process.env.WA_SEAT_PROMO_HEADER_ID || "2252388985496002";
      return [
        { type: "header", parameters: [{ type: "image", image: { id: headerImageId } }] },
        body(p("businessName") || p("shopName") || p("name") || "Business"),
      ];
    }

    case "new_product_reminder":
      // Manual admin Marketing campaign (Marathi) — never triggered automatically.
      // Sent to active-subscribed retailers who still have vacant/unused product seats.
      // {{1}} = ownerName → businessName → shopName → "User" (retailer/owner name)
      // {{2}} = vacantSeats (number of unused product seats)
      // Both CTAs are static URL buttons (video + inventory) — no button components sent.
      return [body(name(), p("vacantSeats"))];

    case "kyc_pending": {
      // Manual admin campaign — never triggered automatically.
      // Sent to subscribed retailers/manufacturers whose payout KYC is not yet
      // verified (payoutAccounts.status !== "verified", or no account at all).
      // Body has exactly ONE variable: {{1}} = businessName → shopName → ownerName → "User".
      // Only this single body parameter is sent — no header or button components.
      const displayName = p("businessName") || p("shopName") || p("ownerName") || "User";
      return [body(displayName)];
    }

    case "kyc_success": {
      // Manual admin campaign — never triggered automatically.
      // Sent to direct retailers whose payout KYC is verified
      // (payoutAccounts.status === "verified").
      // Body has exactly ONE variable: {{1}} = businessName → shopName → ownerName → "User".
      // CTA is a static URL button (https://krishidukan.com/dashboard/payouts) —
      // no button component is sent.
      const displayName = p("businessName") || p("shopName") || p("ownerName") || "User";
      return [body(displayName)];
    }

    case "app_update": {
      // Manual admin Marketing campaign — never triggered automatically.
      // Sent to retailers / manufacturers / customers to prompt an app update.
      // Body has exactly ONE variable: {{1}} = businessName → shopName → ownerName → "User".
      // CTA is a static URL button (Play Store listing) — no button component is sent.
      const displayName = p("businessName") || p("shopName") || p("ownerName") || "User";
      return [body(displayName)];
    }

    case "reel_promo_hindi": {
      // Manual admin Marketing campaign (Hindi) — never triggered automatically.
      // Header: static IMAGE — Meta requires the header component even for static images.
      // Body: ZERO variables — do NOT send a body component or Meta returns error 132000.
      // Button: static URL (https://krishidukan.com/reels/karan-veer-power-plus-xObUVDXHFtyluo3xCqQt)
      //   — static, so no button component is sent.
      // Image media ID injected via WA_REEL_PROMO_HEADER_ID secret (Secret Manager).
      // Must be declared in wa-dispatch.ts secrets[] — if undefined here the function
      // was not deployed with the secret, not a resolver bug.
      const headerImageId = process.env.WA_REEL_PROMO_HEADER_ID;
      if (!headerImageId) {
        throw new Error(
          "WA_REEL_PROMO_HEADER_ID is not set — add it to the function secrets[] in wa-dispatch.ts and redeploy"
        );
      }
      return [
        { type: "header", parameters: [{ type: "image", image: { id: headerImageId } }] },
      ];
    }

    case "navratri_offer_free":
    case "navratri_offer_paid": {
      // Manual admin Navratri Marketing campaign (Hindi) — never triggered automatically.
      //   navratri_offer_free → retailers WITHOUT an active paid subscription
      //   navratri_offer_paid → retailers WITH an active paid subscription
      //
      // VERIFIED against the live Meta template definitions (GET
      // /{WABA_ID}/message_templates?name=…) on 2026-10-10:
      //   HEADER  : IMAGE  — requires an image component with a media ID.
      //   BODY    : exactly ONE variable {{1}} = business name. The offer quantity
      //             (10 for free, 40 for paid) is HARD-CODED in the approved copy,
      //             NOT a parameter. Sending a second body param → error 132000.
      //   FOOTER  : static (no parameter).
      //   BUTTONS : static URL (no parameter → no button component).
      // So the payload is: image header + a single-parameter body. Any `seats`
      // value in the payload is intentionally ignored here (it is only a real
      // variable on free_seats_assigned, which is a separate template).
      const envVar =
        template === "navratri_offer_free"
          ? "WA_NAVRATRI_FREE_HEADER_ID"
          : "WA_NAVRATRI_PAID_HEADER_ID";
      const headerImageId = process.env[envVar];
      if (!headerImageId) {
        throw new Error(
          `${envVar} is not set — upload the Navratri header image to the WhatsApp Media API, ` +
            `store the returned media ID in Secret Manager, add it to the wa-dispatch.ts secrets[] arrays and redeploy`
        );
      }
      return [
        { type: "header", parameters: [{ type: "image", image: { id: headerImageId } }] },
        body(p("businessName") || p("shopName") || p("name") || "व्यापारी"),
      ];
    }

    case "free_seats_assigned":
      // Automatic — sent to a retailer/manufacturer when an admin promotion
      // grants them free promotional seats. Hindi (hi).
      // Body:
      //   {{1}} = businessName → shopName → name → "व्यापारी" (recipient business)
      //   {{2}} = seats (number of seats granted to THIS recipient)
      // CTA (if any) is a static URL button — no button component sent from here.
      return [
        body(
          p("businessName") || p("shopName") || p("name") || "व्यापारी",
          p("seats"),
        ),
      ];

    case "yearly_offer_past_subscribers":
    case "first_offer_never_subscribed": {
      // Admin Marketing campaign (English) — sent in bulk from
      // /admin/whatsapp/templates. Verified button layout from the approved
      // Meta templates:
      //   HEADER  : VIDEO. Preferred source is the uploaded media ID in the
      //             WA_FIRST90_HEADER_ID secret (same pattern as the navratri /
      //             reel image headers — declared in wa-dispatch.ts secrets[]).
      //             Media IDs expire after ~30d unused, so re-upload and reset
      //             the secret when that happens; an HTTPS link
      //             (payload.videoUrl → WA_CAMPAIGN_OFFER_VIDEO_URL) is kept as
      //             a fallback for when the secret is not configured.
      //   BODY    : exactly ONE variable {{1}} = recipient name.
      //   BUTTON 0: copy_code — copies the coupon (FIRST90). Needs a component
      //             with a coupon_code parameter.
      //   BUTTON 1: static URL (https://krishidukan.com/subscription) — NO URL
      //             variable, so NO button component is sent for it.
      // Button index 0 must match the copy-code button's position in Meta; if
      // Meta returns 132012 the index/layout here is wrong — fix it to match.
      const headerMediaId = process.env.WA_FIRST90_HEADER_ID;
      const videoLink = p("videoUrl") || process.env.WA_CAMPAIGN_OFFER_VIDEO_URL || "";
      const videoParam = headerMediaId
        ? { type: "video" as const, video: { id: headerMediaId } }
        : videoLink
        ? { type: "video" as const, video: { link: videoLink } }
        : null;
      if (!videoParam) {
        throw new Error(
          "Campaign video header missing — set the WA_FIRST90_HEADER_ID secret " +
            "(uploaded media ID), or an HTTPS link via settings/waCampaigns.offerVideoUrl " +
            "(payload.videoUrl) / WA_CAMPAIGN_OFFER_VIDEO_URL.",
        );
      }
      const couponCode = p("couponCode") || "FIRST90";
      const name = p("name") || p("businessName") || p("shopName") || "दुकानदार";
      return [
        { type: "header", parameters: [videoParam] },
        body(name),
        { type: "button", sub_type: "copy_code", index: 0, parameters: [{ type: "coupon_code", coupon_code: couponCode }] },
      ];
    }

    case "generic":
    default:
      // No template — caller must provide a plain-text message instead
      return [];
  }
}
