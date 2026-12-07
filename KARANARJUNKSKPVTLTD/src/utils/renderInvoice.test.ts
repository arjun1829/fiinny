import { describe, it, expect } from 'vitest';
import { renderInvoiceHtml, shouldUseClassicRenderer } from './renderInvoice';
import { buildB2BInvoiceHtml } from './b2bInvoiceHtml';
import { getDefaultInvoiceDesign } from '../config/invoiceFieldRegistry';
import type { InvoiceDesign } from '../types/invoiceDesign';

// A representative saved B2B salesOrders doc (shape per B2BInvoicePage.handleSave).
const sampleOrder = {
    orderNumber: 'INV-0001',
    invoiceType: 'B2B_GST',
    retailerName: 'Green Agro Traders',
    buyerAddress: 'Main Road, Pune',
    buyerGstin: '27AAAAA0000A1Z5',
    buyerContact: '9876543210',
    invoiceDate: '2026-11-30',
    termsOfDelivery: 'Ex-Works',
    modeOfPayment: '30 Days',
    salesmanName: 'Ravi',
    lineItems: [
        { productId: 'p1', itemDescription: 'Organic Fertilizer 50kg', sku: 'KA-001', hsnCode: '31010000', mfgCompany: 'AgroCo', batchNo: 'B-1', expDate: '12/27', gstPct: 5, per: 'Bag', quantity: 10, rate: 450, grossAmount: 4725 },
        // Second line intentionally has NO hsnCode — exercises graceful handling.
        { productId: 'p2', itemDescription: 'Pesticide 1L', sku: 'KA-002', mfgCompany: 'ChemCo', batchNo: 'B-2', expDate: '06/27', gstPct: 18, per: 'Nos', quantity: 4, rate: 300, grossAmount: 1416 },
    ],
    taxableValue: 5400,
    cgst: 165,
    sgst: 165,
    totalTax: 330,
    discountAmount: 0,
    roundOff: 0,
    netAmount: 5730,
    grandTotal: 5730,
    previousBalance: 1200,
    netBalance: 6930,
};

const sampleBranding = {
    businessName: 'KaranArjun Distributors',
    address: 'Market Yard, Pune 411037',
    gstin: '27BBBBB1111B1Z5',
    bankDetails: 'HDFC Bank\nA/C 123456789\nIFSC HDFC0000123',
    signatureName: 'Authorised Signatory',
};

describe('shouldUseClassicRenderer', () => {
    it('is true for no design and for the built-in default (version 0)', () => {
        expect(shouldUseClassicRenderer(undefined)).toBe(true);
        expect(shouldUseClassicRenderer(null)).toBe(true);
        expect(shouldUseClassicRenderer(getDefaultInvoiceDesign('b2b_a4'))).toBe(true);
        expect(shouldUseClassicRenderer(getDefaultInvoiceDesign('b2b_a5'))).toBe(true);
    });

    it('is false for a published custom design (version ≥ 1)', () => {
        const custom: InvoiceDesign = { ...getDefaultInvoiceDesign('b2b_a4'), version: 1 };
        expect(shouldUseClassicRenderer(custom)).toBe(false);
    });
});

describe('renderInvoiceHtml — Classic parity (existing invoices unchanged)', () => {
    const classic = buildB2BInvoiceHtml(sampleOrder, sampleBranding);

    it('matches buildB2BInvoiceHtml byte-for-byte when no design is given', () => {
        expect(renderInvoiceHtml(sampleOrder, sampleBranding)).toBe(classic);
    });

    it('matches buildB2BInvoiceHtml byte-for-byte for the built-in A4 default', () => {
        expect(renderInvoiceHtml(sampleOrder, sampleBranding, getDefaultInvoiceDesign('b2b_a4'))).toBe(classic);
    });

    it('matches buildB2BInvoiceHtml byte-for-byte for the built-in A5 default', () => {
        expect(renderInvoiceHtml(sampleOrder, sampleBranding, getDefaultInvoiceDesign('b2b_a5'))).toBe(classic);
    });

    it('is tolerant of null branding, exactly like Classic', () => {
        expect(renderInvoiceHtml(sampleOrder, null)).toBe(buildB2BInvoiceHtml(sampleOrder, null));
    });
});

describe('renderInvoiceHtml — design-driven path (custom designs)', () => {
    const custom = (patch: Partial<InvoiceDesign> = {}): InvoiceDesign => ({
        ...getDefaultInvoiceDesign('b2b_a4'),
        version: 1,
        ...patch,
    });

    it('produces a standalone HTML document with the invoice number', () => {
        const html = renderInvoiceHtml(sampleOrder, sampleBranding, custom());
        expect(html.startsWith('<!DOCTYPE html>')).toBe(true);
        expect(html).toContain('INV-0001');
        expect(html).toContain('KaranArjun Distributors');
    });

    it('emits the configured paper size and orientation in the @page rule', () => {
        const a4 = renderInvoiceHtml(sampleOrder, sampleBranding, custom({ paper: 'A4', orientation: 'portrait' }));
        expect(a4).toContain('size: A4 portrait');
        const a5 = renderInvoiceHtml(sampleOrder, sampleBranding, custom({ paper: 'A5', orientation: 'landscape' }));
        expect(a5).toContain('size: A5 landscape');
    });

    it('renders only visible columns, using configured labels and order', () => {
        const design = custom({
            columns: [
                { fieldKey: 'itemDescription', label: 'Product', show: true, order: 1, align: 'left' },
                { fieldKey: 'quantity', label: 'Qty', show: true, order: 2, align: 'center' },
                { fieldKey: 'grossAmount', label: 'Total', show: true, order: 3, align: 'right', format: 'currency' },
                { fieldKey: 'batchNo', label: 'Batch', show: false, order: 4, align: 'center' },
            ],
        });
        const html = renderInvoiceHtml(sampleOrder, sampleBranding, design);
        expect(html).toContain('>Product<');
        expect(html).toContain('>Total<');
        expect(html).not.toContain('>Batch<');          // show:false column omitted
        expect(html).toContain('Organic Fertilizer 50kg');
    });

    const hsnCols = (hsnShow: boolean) => [
        { fieldKey: 'itemDescription', label: 'Item', show: true, order: 1, align: 'left' as const },
        { fieldKey: 'hsnCode', label: 'HSN', show: hsnShow, order: 2, align: 'center' as const, widthPct: 12 },
        { fieldKey: 'sku', label: 'SKU', show: true, order: 3, align: 'center' as const },
    ];

    it('shows the HSN column (with values) when show:true, and hides it when show:false', () => {
        const on = renderInvoiceHtml(sampleOrder, sampleBranding, custom({ columns: hsnCols(true) }));
        expect(on).toContain('>HSN<');
        expect(on).toContain('31010000');            // HSN value from line 1

        const off = renderInvoiceHtml(sampleOrder, sampleBranding, custom({ columns: hsnCols(false) }));
        expect(off).not.toContain('>HSN<');
    });

    it('keeps HSN independent of SKU / Product No.', () => {
        const html = renderInvoiceHtml(sampleOrder, sampleBranding, custom({ columns: hsnCols(true) }));
        expect(html).toContain('>SKU<');
        expect(html).toContain('KA-001');            // SKU value, distinct from HSN
    });

    it('handles a line with no HSN gracefully (empty cell, no "undefined", both lines render)', () => {
        const html = renderInvoiceHtml(sampleOrder, sampleBranding, custom({ columns: hsnCols(true) }));
        expect(html).not.toContain('undefined');
        expect(html).toContain('31010000');                 // line 1 HSN present
        expect(html).toContain('Organic Fertilizer 50kg');  // line 1 renders
        expect(html).toContain('Pesticide 1L');             // line 2 (no HSN) still renders
    });

    it('applies configured column width and alignment to headers', () => {
        const html = renderInvoiceHtml(sampleOrder, sampleBranding, custom({
            columns: [
                { fieldKey: 'itemDescription', label: 'Item', show: true, order: 1, align: 'left' },
                { fieldKey: 'grossAmount', label: 'Amount', show: true, order: 2, align: 'right', widthPct: 25, format: 'currency' },
            ],
        }));
        expect(html).toContain('width:25%');
        expect(html).toContain('text-align:right');
    });

    it('renders the configurable financial summary lines and toggles discount', () => {
        // The discount line only renders when the invoice actually has a discount.
        const discounted = { ...sampleOrder, totalProductDiscount: 250 };

        const withDiscount = renderInvoiceHtml(discounted, sampleBranding, custom());
        expect(withDiscount).toContain('TOTAL DISC');
        expect(withDiscount).toContain('-250.00');
        expect(withDiscount).toContain('GST AMT');
        expect(withDiscount).toContain('TOT QTY');

        const noDiscount = renderInvoiceHtml(discounted, sampleBranding, custom({
            summary: { ...getDefaultInvoiceDesign('b2b_a4').summary!, showDiscount: false },
        }));
        expect(noDiscount).not.toContain('TOTAL DISC');
    });

    it('hides the discount line when the invoice has no discount', () => {
        // sampleOrder: discountAmount 0 and no totalProductDiscount.
        const html = renderInvoiceHtml(sampleOrder, sampleBranding, custom());
        expect(html).not.toContain('TOTAL DISC');
        expect(html).toContain('GST AMT');
    });

    it('falls back to the legacy discountAmount on invoices saved before per-row discounts', () => {
        const legacy = { ...sampleOrder, discountAmount: 120 };
        const html = renderInvoiceHtml(legacy, sampleBranding, custom());
        expect(html).toContain('TOTAL DISC');
        expect(html).toContain('-120.00');
    });

    it('derives total quantity from the real line items (never fabricated)', () => {
        // sampleOrder lines: qty 10 + 4 = 14.
        const html = renderInvoiceHtml(sampleOrder, sampleBranding, custom());
        expect(html).toContain('>14<');
    });

    it('renders the configurable invoice title and jurisdiction text', () => {
        const html = renderInvoiceHtml(sampleOrder, sampleBranding, custom({
            header: { ...getDefaultInvoiceDesign('b2b_a4').header!, title: 'TAX INVOICE', jurisdictionText: 'Subject to PUNE Jurisdiction' },
        }));
        expect(html).toContain('TAX INVOICE');
        expect(html).toContain('Subject to PUNE Jurisdiction');
    });

    it('controls the logo via the logo config (hidden when show:false)', () => {
        const branded = { ...sampleBranding, logoUrl: 'https://example.com/logo.png' };
        const withLogo = renderInvoiceHtml(sampleOrder, branded, custom());
        expect(withLogo).toContain('https://example.com/logo.png');

        const noLogo = renderInvoiceHtml(sampleOrder, branded, custom({
            logo: { ...getDefaultInvoiceDesign('b2b_a4').logo!, show: false },
        }));
        expect(noLogo).not.toContain('https://example.com/logo.png');
    });

    it('omits a section when it is hidden', () => {
        const noSignature = custom({
            sections: getDefaultInvoiceDesign('b2b_a4').sections.map(s =>
                s.key === 'signature' ? { ...s, show: false } : s),
        });
        const html = renderInvoiceHtml(sampleOrder, sampleBranding, noSignature);
        expect(html).not.toContain('Authority Signature for');
    });

    it('shows the GST breakup table only when taxSummary is enabled', () => {
        const base = getDefaultInvoiceDesign('b2b_a4');
        const on = custom({
            sections: base.sections.map(s => s.key === 'taxSummary' ? { ...s, show: true } : s),
            gst: { ...base.gst, showTaxSummaryTable: true },
        });
        expect(renderInvoiceHtml(sampleOrder, sampleBranding, on)).toContain('Taxable Value');
        // Default (taxSummary off) → no breakup table.
        expect(renderInvoiceHtml(sampleOrder, sampleBranding, custom())).not.toContain('Taxable Value');
    });

    it('shows IGST in the breakup table for an inter-state order (auto mode)', () => {
        const base = getDefaultInvoiceDesign('b2b_a4');
        const design = custom({
            sections: base.sections.map(s => s.key === 'taxSummary' ? { ...s, show: true } : s),
            gst: { ...base.gst, mode: 'auto', showTaxSummaryTable: true },
        });
        const interState = { ...sampleOrder, igst: 330, cgst: 0, sgst: 0 };
        const html = renderInvoiceHtml(interState, sampleBranding, design);
        expect(html).toContain('IGST Rate');
        expect(html).not.toContain('CGST Rate');
    });
});
