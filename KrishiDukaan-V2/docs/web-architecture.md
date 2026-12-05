# KrishiDukaan Web — Architecture

## Overview

KrishiDukaan is a Next.js 14 (App Router) web platform for agri-retail: a B2C marketplace connecting farmers to local retailers and manufacturers. It runs as a **Server-Side Rendered (SSR)** Cloud Run service, backed by Firebase (Firestore + Auth + Storage) and Razorpay for payments.

---

## Tech Stack

| Layer | Technology |
|---|---|
| Framework | Next.js 14 (App Router, SSR) |
| Language | TypeScript |
| Auth | Firebase Auth (phone OTP) |
| Database | Cloud Firestore |
| Storage | Firebase Storage |
| Payments | Razorpay |
| Notifications | WhatsApp Business API (Meta) |
| Search | Firestore queries + rank scoring |
| Invoices | Headless Chromium + Noto fonts |
| Hosting | Cloud Run (SSR) |
| Mobile | Flutter (separate `mobile/` and `sales_app/` dirs) |

---

## Application Layers

### 1. Public Storefront (`/shop`, `/catalog`, `/brand`, `/stores`)
- Product catalog browsing with hub/geo filtering
- Brand pages with manufacturer details and videos
- Store directory with Leaflet map
- Reels feed for product videos

### 2. Buyer Flow (`/`, cart, `/success`)
- Home feed with personalised hub hubs
- Cart managed via `cartService.ts` (Firestore-backed)
- Order placement: `POST /api/orders/create-cart-order`
- Payment via Razorpay: `POST /api/payment/create-order` → webhook

### 3. Seller Dashboard (`/dashboard`)
- **Orders** — accept, reject, ship, track, invoice
- **Inventory** — product listing, variants, pricing
- **Analytics** — revenue, calls, directions tiles + GA4 windowed charts
- **Subscription** — plan status, upgrade CTA
- **Reels** — post product videos
- **Team** — RBAC with salesTeam role
- **Payouts** — payout timeline, route-split transfers
- **Manual Orders** — create offline orders with payment link

### 4. Super Admin (`/admin`)
- **Products** — moderate, merge (canonicalId linking), identity audit
- **Orders** — reassign, refund, recover
- **Users** — view, impersonate (tenant view)
- **Subscriptions** — grant promo seats, pricing config
- **Finance** — payments ledger (Razorpay mirror), route payouts
- **WhatsApp** — templates, offer campaigns, inbox
- **Analytics** — platform DAU/MAU/retention (GA4 + Firestore rollups)
- **Audit Logs** — append-only platform action trail

### 5. Manufacturer / Brand (`/dashboard/manufacturer`)
- Brand page management
- Retailer network overview
- Direct product listing (no retailer copy)

### 6. Influencer (`/influencer`)
- Registration with phone OTP
- Paid plan (separate pricing doc)
- Collaboration discovery with sellers

---

## API Routes (`/app/api`)

```
/api
├── account/          — profile, KYC
├── admin/            — privileged ops (product merge, user admin, audit)
├── analytics/        — GA4 + Firestore event ingestion
├── brand/            — brand page data
├── cart/             — pricing validation
├── cron/             — scheduled rollups (subscription expiry, analytics)
├── delivery/         — delivery slab resolution (in-state/out-state)
├── directions/       — Google Maps directions proxy
├── email/            — transactional email dispatch
├── geocode/          — address → lat/lng
├── home/             — personalised feed
├── ifsc/             — bank IFSC lookup
├── img/              — image transform/proxy
├── manufacturer/     — manufacturer network summary
├── marketplace/      — product rank + product list
├── orders/           — create, cancel, invoice, reassign, refund, tracking
├── payment/          — Razorpay create-order, verify, webhooks
├── pincode/          — pincode → district/state
├── reels/            — reel CRUD + rank
├── referral/         — referral code handling
├── route/            — payout routing (split transfers)
├── seller/           — access gate, eligibility
├── store/            — store data, media
├── team/             — team RBAC
├── version/          — build ID
├── wa/               — WhatsApp send, webhook, offer-campaign
└── webhooks/         — Razorpay payment webhooks
```

---

## Firestore Collections (Key)

```
users/                    — retailer, manufacturer, influencer profiles
  └── team/               — salesTeam subcollection
marketplaceCards/         — de-duped product cards (groupKey = canonicalId ?? nameKey)
  └── sellers/            — per-seller pricing/stock copies
orders/                   — buyer orders
  └── statusHistory/      — immutable status trail
subscriptions/            — active plans per business
planPromotions/           — time-boxed plan discounts
razorpayPayments/         — Razorpay payment mirror
payments/                 — ledger entries (revenue source)
platformAuditLogs/        — super admin action trail
influencerProfiles/       — influencer-role docs
conversations/            — MFR↔Retailer promo chat
  └── messages/
waNotifications/          — sent WA notification history
activeUsers/              — DAU rollup
mau/                      — MAU rollup
reels/                    — product video reels
```

---

## Data Flow: Order Lifecycle

```
Buyer adds to cart
  → cartService.ts (Firestore cart doc)
  → POST /api/payment/create-order  (Razorpay order created)
  → Razorpay checkout
  → POST /api/webhooks/razorpay  (payment.captured event)
  → POST /api/orders/create-cart-order  (order doc written)
  → WA notification to seller + buyer
  → Seller accepts → ships → delivered
  → POST /api/route/  (payout split transfer triggered)
  → Invoice PDF generated on demand via /api/orders/invoice
```

---

## Auth & Role Model

| Role | Entry | Access |
|---|---|---|
| Buyer | Phone OTP | Public + cart + orders |
| Retailer (Seller) | Phone OTP + subscription | `/dashboard` |
| Manufacturer | Phone OTP | `/dashboard/manufacturer` |
| Influencer | Phone OTP + paid plan | `/influencer` |
| Super Admin | Email/Password (`/admin-login`) | `/admin` |

Seller access is enforced server-side at `GET /api/seller/access` — expired subscriptions are blocked even if the client route is known.

---

## Infrastructure

```
Cloud Run (SSR)
  ├── Next.js server (Node 20)
  ├── Headless Chromium (invoice PDF)
  └── Bundled Noto fonts (Marathi/Hindi/Gujarati + ₹)

Firebase Project
  ├── Firestore (primary DB)
  ├── Auth (phone OTP)
  ├── Storage (product images, invoices)
  └── Cloud Functions (triggers, cron rollups)

External Services
  ├── Razorpay (payments + route payouts)
  ├── WhatsApp Business API (notifications + campaigns)
  └── Google Maps / Places API (geocoding, store maps)
```

---

## Key Architectural Decisions

- **SSR on Cloud Run** (not App Hosting): server env vars from `.env`, not `apphosting.yaml`
- **Firestore as source of truth**: no separate SQL DB; denormalised copies for read performance
- **canonicalId grouping**: marketplace cards grouped by `canonicalId` (admin-linked) or `nameKey` for de-duplication across retailers
- **Razorpay mirror collection**: `razorpayPayments` synced from webhook for audit accuracy (original `paymentAttempts` was unreliable)
- **Headless Chromium invoices**: PDF rendered by Chromium to support Unicode scripts; `jsPDF` was insufficient
- **Pan-India delivery**: single `utils/delivery.ts` resolver handles in-state vs out-of-state delivery slabs, consumed by both server and mobile
