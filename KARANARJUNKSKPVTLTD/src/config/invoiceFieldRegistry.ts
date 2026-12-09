// ─────────────────────────────────────────────────────────────────
//  Invoice Designer — controlled field registry + built-in defaults
//  (Phase 0: foundations only — not wired into any renderer yet.)
//
//  WHY A REGISTRY
//  --------------
//  The legacy InvoiceField (src/types/invoiceTemplate.ts) carries a free-text
//  `sourceKey`, so an admin can bind a column to a key that does not exist on
//  the order document, which renders an empty column silently. This registry is
//  the whitelist of fields a design may reference: a design column's `fieldKey`
//  must appear here. A typo cannot escape review.
//
//  FIELD KEYS MUST MATCH THE REAL DOCUMENTS. 'column' fields read
//  lineItems[].<key> on a saved salesOrders doc; document-level fields read the
//  order doc or the invoice branding. The shapes are:
//    • salesOrders doc  — see B2BInvoicePage.handleSave (orderPayload)
//    • lineItems[]      — see B2BInvoicePage B2BRow / saved lineItems
//    • branding         — InvoiceTemplateBranding (settings/invoice)
//
//  THE CLASSIC DEFAULTS BELOW reproduce the column set and sections of the
//  current hardcoded renderer (src/utils/b2bInvoiceHtml.ts) so that "no custom
//  design" and "Classic design" are the same invoice. The Phase 1 engine will
//  rely on this equivalence for its parity tests.
// ─────────────────────────────────────────────────────────────────

import type {
    InvoiceDesign,
    InvoiceDesignId,
    InvoiceFieldDef,
    InvoiceColumn,
    InvoiceSection,
    ResolvedInvoiceDesign,
    LogoDisplayConfig,
    HeaderDisplayConfig,
    SummaryDisplayConfig,
    TermsDisplayConfig,
    BankDisplayConfig,
    FooterDisplayConfig,
    TypographyConfig,
} from '../types/invoiceDesign';

// ── Controlled field registry ───────────────────────────────────────────────
// Line-item (column) fields. `midOff`, `boxes` and `boxQty` exist in the Classic
// renderer's header row but are not always populated on saved line items; they
// remain selectable for parity and for tenants who capture them.
export const INVOICE_FIELD_REGISTRY: InvoiceFieldDef[] = [
    // ── Items table (scope: 'column') ──
    { key: 'serialNo',        defaultLabel: 'S.No',             scope: 'column', source: 'computed:index',          dataType: 'number',   defaultAlign: 'center', systemOnly: true },
    { key: 'itemDescription', defaultLabel: 'Item Descriptions', scope: 'column', source: 'lineItems[].itemDescription', dataType: 'text',     defaultAlign: 'left',   systemOnly: true },
    { key: 'hsnCode',         defaultLabel: 'HSN Code',         scope: 'column', source: 'lineItems[].hsnCode',     dataType: 'text',     defaultAlign: 'center' },
    { key: 'sku',             defaultLabel: 'SKU',              scope: 'column', source: 'lineItems[].sku',         dataType: 'text',     defaultAlign: 'center' },
    { key: 'mfgCompany',      defaultLabel: 'Company',          scope: 'column', source: 'lineItems[].mfgCompany',  dataType: 'text',     defaultAlign: 'left'   },
    { key: 'packing',         defaultLabel: 'Packing',          scope: 'column', source: 'lineItems[].packing',     dataType: 'text',     defaultAlign: 'center' },
    { key: 'mrp',             defaultLabel: 'MRP',              scope: 'column', source: 'lineItems[].mrp',         dataType: 'currency', defaultAlign: 'right'  },
    { key: 'batchNo',         defaultLabel: 'Batch No.',        scope: 'column', source: 'lineItems[].batchNo',     dataType: 'text',     defaultAlign: 'center' },
    { key: 'expDate',         defaultLabel: 'Exp. Date',        scope: 'column', source: 'lineItems[].expDate',     dataType: 'text',     defaultAlign: 'center' },
    { key: 'gstPct',          defaultLabel: 'GST %',            scope: 'column', source: 'lineItems[].gstPct',      dataType: 'percent',  defaultAlign: 'center' },
    { key: 'midOff',          defaultLabel: 'Mid Off',          scope: 'column', source: 'lineItems[].midOff',      dataType: 'text',     defaultAlign: 'center' },
    { key: 'per',             defaultLabel: 'Per',              scope: 'column', source: 'lineItems[].per',         dataType: 'text',     defaultAlign: 'center' },
    { key: 'boxes',           defaultLabel: 'Boxes',            scope: 'column', source: 'lineItems[].boxes',       dataType: 'number',   defaultAlign: 'center' },
    { key: 'boxQty',          defaultLabel: 'Box Qty',          scope: 'column', source: 'lineItems[].boxQty',      dataType: 'number',   defaultAlign: 'center' },
    { key: 'quantity',        defaultLabel: 'Qty',              scope: 'column', source: 'lineItems[].quantity',    dataType: 'qty',      defaultAlign: 'center' },
    { key: 'rate',            defaultLabel: 'Rate',             scope: 'column', source: 'lineItems[].rate',        dataType: 'currency', defaultAlign: 'center' },
    { key: 'discountPct',     defaultLabel: 'Disc %',           scope: 'column', source: 'lineItems[].discountPct', dataType: 'percent',  defaultAlign: 'center' },
    { key: 'grossAmount',     defaultLabel: 'Gross Amount',     scope: 'column', source: 'lineItems[].grossAmount', dataType: 'currency', defaultAlign: 'center', systemOnly: true },

    // ── Party (scope: 'party') ──
    { key: 'retailerName',    defaultLabel: 'Buyer Name',       scope: 'party',  source: 'order.retailerName',      dataType: 'text',     defaultAlign: 'left', systemOnly: true },
    { key: 'buyerAddress',    defaultLabel: 'Address',          scope: 'party',  source: 'order.buyerAddress',      dataType: 'text',     defaultAlign: 'left'  },
    { key: 'buyerGstin',      defaultLabel: 'GSTIN',            scope: 'party',  source: 'order.buyerGstin',        dataType: 'text',     defaultAlign: 'left'  },
    { key: 'buyerContact',    defaultLabel: 'Contact No.',      scope: 'party',  source: 'order.buyerContact',      dataType: 'text',     defaultAlign: 'left'  },

    // ── Meta (scope: 'meta') ──
    { key: 'orderNumber',     defaultLabel: 'Invoice No',       scope: 'meta',   source: 'order.orderNumber',       dataType: 'text',     defaultAlign: 'left', systemOnly: true },
    { key: 'invoiceDate',     defaultLabel: 'Invoice Date',     scope: 'meta',   source: 'order.invoiceDate',       dataType: 'date',     defaultAlign: 'left'  },
    { key: 'termsOfDelivery', defaultLabel: 'Terms of Delivery', scope: 'meta',  source: 'order.termsOfDelivery',   dataType: 'text',     defaultAlign: 'left'  },
    { key: 'modeOfPayment',   defaultLabel: 'Mode of Payment',  scope: 'meta',   source: 'order.modeOfPayment',     dataType: 'text',     defaultAlign: 'left'  },
    { key: 'salesmanName',    defaultLabel: 'Salesman Name',    scope: 'meta',   source: 'order.salesmanName',      dataType: 'text',     defaultAlign: 'left'  },

    // ── Totals (scope: 'totals') ──
    { key: 'taxableValue',    defaultLabel: 'Taxable Value',    scope: 'totals', source: 'order.taxableValue',      dataType: 'currency', defaultAlign: 'right', systemOnly: true },
    { key: 'cgst',            defaultLabel: 'CGST',             scope: 'totals', source: 'order.cgst',              dataType: 'currency', defaultAlign: 'right' },
    { key: 'sgst',            defaultLabel: 'SGST',             scope: 'totals', source: 'order.sgst',              dataType: 'currency', defaultAlign: 'right' },
    { key: 'totalTax',        defaultLabel: 'Total Tax',        scope: 'totals', source: 'order.totalTax',          dataType: 'currency', defaultAlign: 'right' },
    { key: 'discountAmount',  defaultLabel: 'Discount',         scope: 'totals', source: 'order.discountAmount',    dataType: 'currency', defaultAlign: 'right' },
    { key: 'roundOff',        defaultLabel: 'Round Off',        scope: 'totals', source: 'order.roundOff',          dataType: 'currency', defaultAlign: 'right' },
    { key: 'netAmount',       defaultLabel: 'Net Amount',       scope: 'totals', source: 'order.netAmount',         dataType: 'currency', defaultAlign: 'right', systemOnly: true },
    { key: 'previousBalance', defaultLabel: 'Previous Balance', scope: 'totals', source: 'order.previousBalance',   dataType: 'currency', defaultAlign: 'right' },
    { key: 'netBalance',      defaultLabel: 'Net Balance',      scope: 'totals', source: 'order.netBalance',        dataType: 'currency', defaultAlign: 'right' },
];

const REGISTRY_BY_KEY: Record<string, InvoiceFieldDef> = Object.fromEntries(
    INVOICE_FIELD_REGISTRY.map((f) => [f.key, f]),
);

export const getInvoiceField = (key: string): InvoiceFieldDef | undefined =>
    REGISTRY_BY_KEY[key];

export const isRegistryField = (key: string): boolean => key in REGISTRY_BY_KEY;

/** Registry fields for a given scope, used by the Designer UI's field picker. */
export const getFieldsByScope = (scope: InvoiceFieldDef['scope']): InvoiceFieldDef[] =>
    INVOICE_FIELD_REGISTRY.filter((f) => f.scope === scope);

// ── Built-in default column set ──────────────────────────────────────────────
// Column order + widths follow the reference tax-invoice layout
// (S.No · Description · Company · Packing · HSN · Batch · Exp · MRP · Rate · Qty
// · Amount). HSN is a first-class column here. This is the starting point in the
// Designer and what a published design renders; it does NOT affect the version-0
// Classic fallback (which always renders buildB2BInvoiceHtml byte-for-byte).
const DEFAULT_COLUMNS: InvoiceColumn[] = [
    { fieldKey: 'serialNo',        label: 'S.No',                show: true, order: 1,  align: 'center', widthPct: 4 },
    { fieldKey: 'itemDescription', label: 'Description of Goods', show: true, order: 2,  align: 'left',   widthPct: 21 },
    { fieldKey: 'mfgCompany',      label: 'Company',             show: true, order: 3,  align: 'left',   widthPct: 11 },
    { fieldKey: 'packing',         label: 'Packing',             show: true, order: 4,  align: 'center', widthPct: 7 },
    { fieldKey: 'hsnCode',         label: 'HSN',                 show: true, order: 5,  align: 'center', widthPct: 9 },
    { fieldKey: 'batchNo',         label: 'Batch',               show: true, order: 6,  align: 'center', widthPct: 8 },
    { fieldKey: 'expDate',         label: 'Exp Date',            show: true, order: 7,  align: 'center', widthPct: 7 },
    { fieldKey: 'mrp',             label: 'MRP',                 show: true, order: 8,  align: 'right',  widthPct: 7, format: 'currency' },
    { fieldKey: 'rate',            label: 'Rate',                show: true, order: 9,  align: 'right',  widthPct: 7 },
    { fieldKey: 'quantity',        label: 'Qty',                 show: true, order: 10, align: 'center', widthPct: 5, bold: true },
    { fieldKey: 'discountPct',     label: 'Disc %',              show: true, order: 11, align: 'center', widthPct: 5 },
    { fieldKey: 'grossAmount',     label: 'Amount',              show: true, order: 12, align: 'right',  widthPct: 9, bold: true, format: 'currency' },
];

const DEFAULT_SECTIONS: InvoiceSection[] = [
    { key: 'header',      show: true,  order: 1 },
    { key: 'party',       show: true,  order: 2 },
    { key: 'meta',        show: true,  order: 3 },
    { key: 'items',       show: true,  order: 4 },
    { key: 'taxSummary',  show: false, order: 5 },  // reference shows GST only as a summary line
    { key: 'terms',       show: true,  order: 6 },
    { key: 'bank',        show: true,  order: 7 },
    { key: 'totals',      show: true,  order: 8 },
    { key: 'declaration', show: false, order: 9 },
    { key: 'signature',   show: true,  order: 10 },
];

// Deep clone so callers can mutate the returned default without poisoning the
// shared module-level constants (mirrors InvoiceTemplateBuilderPage's JSON clone).
const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v));

// ── Default values for the configurable groups (presentation only) ───────────
const DEFAULT_LOGO: LogoDisplayConfig = {
    show: true, source: 'business', position: 'left', widthPx: 64, heightPx: 64,
};
const DEFAULT_HEADER: HeaderDisplayConfig = {
    showGstin: true, showAddress: true, showTitle: true, title: 'TAX INVOICE',
    showJurisdiction: true, jurisdictionText: 'Subject to Jurisdiction',
    showCustomerCare: true, customerCareLabel: 'Customer Care', showEmail: true,
};
const DEFAULT_SUMMARY: SummaryDisplayConfig = {
    showFreight: true, freightLabel: 'Freight & Postage',
    showTotalQty: true, showTotalFreeQty: true, showDiscount: true,
    showGstAmount: true, showRoundOff: false, showNetAmount: true, netAmountLabel: 'NET AMT',
};
const DEFAULT_TERMS: TermsDisplayConfig = { show: true, heading: 'Terms & Conditions' };
const DEFAULT_BANK: BankDisplayConfig = { show: true, heading: 'BANK DETAILS' };
const DEFAULT_FOOTER: FooterDisplayConfig = {
    showCustomerSignature: true, customerSignatureLabel: 'Customer Signature',
    showAuthorisedSignatory: true, authorisedSignatoryLabel: 'Authority Signature for',
    showSoftwareAttribution: true, attributionText: 'Powered by Fiinny ERP',
};
const DEFAULT_TYPOGRAPHY: TypographyConfig = {
    baseFontPx: 12, fontFamily: `'Times New Roman', serif`,
};

/**
 * The built-in default design for a given id. `version: 0` marks it as the
 * un-published layout — the guaranteed Classic fallback when a tenant has saved
 * nothing, so existing invoices keep printing with no configuration.
 */
export const getDefaultInvoiceDesign = (id: InvoiceDesignId): InvoiceDesign => ({
    id,
    docType: 'b2b',
    paper: id === 'b2b_a4' ? 'A4' : 'A5',
    // Matches the current B2BInvoicePage billFormat defaults: A4 portrait, A5 landscape.
    orientation: id === 'b2b_a4' ? 'portrait' : 'landscape',
    status: 'published',
    version: 0,
    sections: clone(DEFAULT_SECTIONS),
    columns: clone(DEFAULT_COLUMNS),
    gst: {
        mode: 'auto',
        showHsnColumn: false,
        showTaxSummaryTable: false,
        showPerRateBreakup: false,
        showAmountInWords: true,
    },
    discount: {
        showDiscountLine: true,
        showRoundOff: false,
        label: 'Discount (-)',
    },
    logo: clone(DEFAULT_LOGO),
    header: clone(DEFAULT_HEADER),
    summary: clone(DEFAULT_SUMMARY),
    terms: clone(DEFAULT_TERMS),
    bank: clone(DEFAULT_BANK),
    footer: clone(DEFAULT_FOOTER),
    typography: clone(DEFAULT_TYPOGRAPHY),
});

/**
 * Fill in any optional config group a design may be missing (e.g. a design saved
 * under an earlier phase, or a partial object). Presentation-only defaults; never
 * touches columns/sections/gst/discount values that already exist. The single
 * source of truth both the renderer and the editor use to guarantee a complete
 * design object.
 */
export const withDesignDefaults = (design: InvoiceDesign): ResolvedInvoiceDesign => ({
    ...design,
    logo: { ...DEFAULT_LOGO, ...(design.logo ?? {}) },
    header: { ...DEFAULT_HEADER, ...(design.header ?? {}) },
    summary: { ...DEFAULT_SUMMARY, ...(design.summary ?? {}) },
    terms: { ...DEFAULT_TERMS, ...(design.terms ?? {}) },
    bank: { ...DEFAULT_BANK, ...(design.bank ?? {}) },
    footer: { ...DEFAULT_FOOTER, ...(design.footer ?? {}) },
    typography: { ...DEFAULT_TYPOGRAPHY, ...(design.typography ?? {}) },
});

/** All design ids the Designer supports in V1. */
export const INVOICE_DESIGN_IDS: InvoiceDesignId[] = ['b2b_a4', 'b2b_a5'];
