// ─────────────────────────────────────────────────────────────────
//  Invoice Designer — configuration types (Phase 0: foundations only)
//
//  These types describe a business-specific, per-paper-size invoice
//  layout for the configurable Invoice Designer. They are intentionally
//  NOT wired into any rendering or billing path yet — Phase 0 ships the
//  data model, the controlled field registry and the storage service
//  without changing any existing behaviour.
//
//  Design principles (see the architecture audit):
//    • Controlled: a column may only reference a fieldKey that exists in
//      INVOICE_FIELD_REGISTRY (src/config/invoiceFieldRegistry.ts). Unlike
//      the legacy InvoiceField.sourceKey (free text), a typo cannot
//      silently blank a field.
//    • Separate configs per paper size: B2B A4 and B2B A5 are independent
//      documents ('b2b_a4', 'b2b_a5').
//    • Versioned: publishing snapshots the design into a /versions
//      subcollection so historical invoices can render immutably later
//      (the snapshot wiring itself lands in a later phase).
//    • Financial-calculation-free: a design only governs presentation.
//      GST/discount/round-off math stays in gstCalculator.ts and the saved
//      order totals; nothing here recomputes money.
// ─────────────────────────────────────────────────────────────────

/** V1 supports A4 and A5 only. */
export type PaperSize = 'A4' | 'A5';

/** V1 is B2B only; 'b2c' is reserved for a later phase. */
export type DocType = 'b2b';

export type PageOrientation = 'portrait' | 'landscape';

export type DesignStatus = 'draft' | 'published';

export type Align = 'left' | 'center' | 'right';

/** How a resolved value is formatted for display (never changes the value). */
export type FieldFormat = 'text' | 'currency' | 'number' | 'qty' | 'date' | 'percent';

/**
 * Canonical design document id. One per (docType, paper) pair, so each
 * supported paper size is configured independently.
 */
export type InvoiceDesignId = 'b2b_a4' | 'b2b_a5';

/**
 * A single column in the line-items table. `fieldKey` MUST exist in
 * INVOICE_FIELD_REGISTRY with scope 'column'.
 */
export interface InvoiceColumn {
    fieldKey: string;
    /** Header label; overrides the registry default when set. */
    label: string;
    show: boolean;
    order: number;
    align: Align;
    /** Column width as a percentage of the table (optional; renderer may auto-size). */
    widthPct?: number;
    /** Presentation only; defaults to the registry field's format when omitted. */
    format?: FieldFormat;
    bold?: boolean;
    /** Optional per-column font size in px (presentation only). */
    fontPx?: number;
}

/**
 * The fixed set of invoice regions. Ordering and visibility are
 * configurable; the specific content of each region is produced by the
 * rendering engine (Phase 1) from the order doc + branding.
 */
export type InvoiceSectionKey =
    | 'header'       // logo / business name / GSTIN / address / title / jurisdiction
    | 'party'        // customer details (billed & shipped to)
    | 'meta'         // invoice no / date / DC no / payment / terms / outstanding
    | 'items'        // the line-items table (columns above)
    | 'taxSummary'   // CGST/SGST/IGST breakup table
    | 'totals'       // financial summary (freight / qty / discount / GST / net)
    | 'terms'        // terms & conditions block
    | 'bank'         // bank details block
    | 'declaration'  // declaration text
    | 'signature';   // customer + authorised signatory + attribution

export interface InvoiceSection {
    key: InvoiceSectionKey;
    show: boolean;
    order: number;
    /** Optional per-section label overrides, keyed by registry fieldKey. */
    labelOverrides?: Record<string, string>;
}

/**
 * Configurable GST presentation. `mode: 'auto'` follows the saved order's
 * inter-state flag (as computed by gstCalculator) — it never overrides the
 * underlying tax math.
 */
export interface GstDisplayConfig {
    mode: 'auto' | 'cgst_sgst' | 'igst';
    showHsnColumn: boolean;
    showTaxSummaryTable: boolean;
    showPerRateBreakup: boolean;
    showAmountInWords: boolean;
}

export interface DiscountDisplayConfig {
    showDiscountLine: boolean;
    showRoundOff: boolean;
    /** Label for the discount line, e.g. "Discount (-)". */
    label: string;
}

/**
 * Logo display controls for the invoice header. The logo is sourced from the
 * Business Profile (branding.logoUrl) by default so the admin never re-uploads;
 * an optional per-invoice override URL is supported. Width/height are hints in
 * px — the renderer uses object-fit:contain so the original aspect ratio is
 * always preserved regardless of the box dimensions.
 */
export interface LogoDisplayConfig {
    show: boolean;
    /** 'business' = branding.logoUrl (Business Profile); 'custom' = customUrl. */
    source: 'business' | 'custom';
    customUrl?: string;
    position: Align;
    widthPx?: number;
    heightPx?: number;
}

/** Header text/visibility controls (business identity block). */
export interface HeaderDisplayConfig {
    showGstin: boolean;
    showAddress: boolean;
    showTitle: boolean;
    /** Invoice title, e.g. "TAX INVOICE". */
    title: string;
    showJurisdiction: boolean;
    /** e.g. "Subject to PUNE Jurisdiction". */
    jurisdictionText: string;
    showCustomerCare: boolean;
    /** Label shown before the customer-care number, e.g. "Customer Care". */
    customerCareLabel: string;
    showEmail: boolean;
}

/** Financial-summary (totals) line visibility + labels. Presentation only. */
export interface SummaryDisplayConfig {
    showFreight: boolean;
    freightLabel: string;
    showTotalQty: boolean;
    showTotalFreeQty: boolean;
    showDiscount: boolean;
    showGstAmount: boolean;
    showRoundOff: boolean;
    showNetAmount: boolean;
    netAmountLabel: string;
}

/** Terms & Conditions block. Terms text is sourced from branding.terms. */
export interface TermsDisplayConfig {
    show: boolean;
    heading: string;
}

/** Bank details block. Details are sourced from branding.bankDetails. */
export interface BankDisplayConfig {
    show: boolean;
    heading: string;
}

/** Footer signatures + software attribution. */
export interface FooterDisplayConfig {
    showCustomerSignature: boolean;
    customerSignatureLabel: string;
    showAuthorisedSignatory: boolean;
    /** Prefix before the business name, e.g. "Authority Signature for". */
    authorisedSignatoryLabel: string;
    showSoftwareAttribution: boolean;
    attributionText: string;
}

/** Document-level typography (presentation only). */
export interface TypographyConfig {
    /** Base body font size in px. */
    baseFontPx: number;
    /** Font family stack. */
    fontFamily: string;
}

export interface InvoiceDesign {
    /** `${docType}_${paper}` — e.g. 'b2b_a4' | 'b2b_a5'. */
    id: InvoiceDesignId;
    docType: DocType;
    paper: PaperSize;
    orientation: PageOrientation;
    status: DesignStatus;
    /**
     * Highest published version number. 0 means "never published" — i.e. the
     * built-in Classic default. Publishing writes /versions/{version} and
     * increments this.
     */
    version: number;
    sections: InvoiceSection[];
    columns: InvoiceColumn[];
    gst: GstDisplayConfig;
    discount: DiscountDisplayConfig;
    // ── New config groups (all optional for backward compatibility with
    //    designs saved under earlier phases; the renderer + editor fill
    //    defaults via withDesignDefaults). ──
    logo?: LogoDisplayConfig;
    header?: HeaderDisplayConfig;
    summary?: SummaryDisplayConfig;
    terms?: TermsDisplayConfig;
    bank?: BankDisplayConfig;
    footer?: FooterDisplayConfig;
    typography?: TypographyConfig;
    updatedAt?: unknown;  // Firestore Timestamp
    updatedBy?: string;   // User ID who last changed the design
}

/** An InvoiceDesign with all optional config groups guaranteed present. */
export type ResolvedInvoiceDesign = InvoiceDesign & Required<Pick<
    InvoiceDesign, 'logo' | 'header' | 'summary' | 'terms' | 'bank' | 'footer' | 'typography'
>>;

/**
 * Scope of a registry field — where on an invoice it can be placed. 'column'
 * fields are per-line-item (the items table); the rest are document-level.
 */
export type InvoiceFieldScope =
    | 'column'
    | 'header'
    | 'party'
    | 'meta'
    | 'totals';

/**
 * A controlled, selectable invoice field. The registry of these is the single
 * source of truth for what a design may reference.
 */
export interface InvoiceFieldDef {
    key: string;
    defaultLabel: string;
    scope: InvoiceFieldScope;
    /**
     * Where the value is read from, for documentation and the Phase 1 engine.
     * 'column' fields read lineItems[].<key>; others read the order doc or
     * branding. This is descriptive — the engine owns the actual resolution.
     */
    source: string;
    dataType: FieldFormat;
    defaultAlign: Align;
    /**
     * A field the designer cannot remove (e.g. item description, amount) —
     * mirrors InvoiceField.systemOnly / FieldSchema.systemOnly.
     */
    systemOnly?: boolean;
}
