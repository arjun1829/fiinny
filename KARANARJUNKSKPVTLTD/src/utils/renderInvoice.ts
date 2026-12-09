/* eslint-disable @typescript-eslint/no-explicit-any -- reads loosely-typed Firestore salesOrders docs, mirroring b2bInvoiceHtml.ts */
// ─────────────────────────────────────────────────────────────────
//  Invoice Designer — rendering engine (Phase 1)
//
//  renderInvoiceHtml(order, branding, design?) is the single, pure entry point
//  for turning a saved B2B invoice into a standalone HTML document. It is NOT
//  yet wired into any print/reprint path — Phase 1 ships the engine and its
//  parity tests only; the gated cutover is a later phase.
//
//  GUARANTEE: for the built-in Classic design (version 0) or no design at all,
//  this delegates to the existing hardcoded renderer (buildB2BInvoiceHtml), so
//  the output is byte-for-byte identical to today's invoice. Existing invoices
//  keep printing unchanged with zero configuration. See renderInvoice.test.ts.
//
//  A custom (published, version ≥ 1) design is rendered by the design-driven
//  path below, which honours section order/visibility, column order/labels/
//  alignment/width/format, GST display and discount display — reading ONLY the
//  precomputed totals already on the order document. It performs NO financial
//  calculation; GST/discount/round-off math stays in gstCalculator.ts and the
//  saved order fields.
// ─────────────────────────────────────────────────────────────────

import type { InvoiceTemplateBranding } from '../types/invoiceTemplate';
import type { InvoiceDesign, InvoiceColumn } from '../types/invoiceDesign';
import { numberToWords } from './numberToWords';
import { getInvoiceField, withDesignDefaults } from '../config/invoiceFieldRegistry';
import { buildB2BInvoiceHtml } from './b2bInvoiceHtml';

type Order = Record<string, any>;
type Branding = Partial<InvoiceTemplateBranding> | null | undefined;

/**
 * True when the Classic hardcoded renderer should be used: no design, or the
 * built-in default (version 0). A published custom design has version ≥ 1.
 */
export function shouldUseClassicRenderer(design?: InvoiceDesign | null): boolean {
    return !design || design.version === 0;
}

/**
 * Single entry point. Delegates to the Classic renderer for the default/no-config
 * case (guaranteed parity) and to the design-driven renderer for custom designs.
 */
export function renderInvoiceHtml(
    order: Order,
    branding: Branding,
    design?: InvoiceDesign | null,
): string {
    if (shouldUseClassicRenderer(design)) {
        return buildB2BInvoiceHtml(order, branding);
    }
    return renderDesignedInvoiceHtml(order, branding, design as InvoiceDesign);
}

// ── Shared formatting helpers ────────────────────────────────────────────────
/** Two-decimal amount for table cells / summary (no ₹ symbol, matches reference). */
function money(n: number): string {
    return (Number(n) || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function esc(s: string | undefined | null): string {
    return String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

// ── Design-driven renderer ───────────────────────────────────────────────────
// Produces the configurable tax-invoice layout (reference: the Agrimass A4 bill):
// a bordered sheet with a logo/identity header, a two-up Customer / Invoice
// details block, the configurable line-items table, amount-in-words, a three-up
// Terms / Bank / Financial-summary footer, signatures and an optional software
// attribution. THIS is the single shared renderer: the Designer live preview,
// the printed invoice, the per-invoice PDF and historical reprints all go
// through it, so what the admin configures is exactly what prints.
//
// Everything visible is driven by the design config (columns, section show/hide,
// logo controls, header/summary/terms/bank/footer toggles + labels, typography).
// It NEVER recomputes money — all totals (GST, discount, round-off, net) are read
// straight off the saved order; quantities shown are summed from real line items.
function renderDesignedInvoiceHtml(
    order: Order,
    branding: Branding,
    rawDesign: InvoiceDesign,
): string {
    const design = withDesignDefaults(rawDesign);
    const { logo, header, summary, terms, bank, footer, typography } = design;

    const sellerName = branding?.businessName || 'Your Business Name';
    const lineItems: any[] = Array.isArray(order.lineItems) ? order.lineItems : [];

    // Precomputed totals — read only, never recomputed.
    // For new invoices totalProductDiscount is the per-row sum; fall back to
    // legacy discountAmount for historical invoices saved before this change.
    const discountAmount = Number(order.totalProductDiscount ?? order.discountAmount ?? 0);
    const roundOff = Number(order.roundOff ?? 0);
    const totalTax = Number(order.totalTax ?? (Number(order.cgst ?? 0) + Number(order.sgst ?? 0) + Number(order.igst ?? 0)));
    const netAmount = Number(order.netAmount ?? order.grandTotal ?? 0);
    const netBalance = Number(order.netBalance ?? order.previousBalance ?? 0);
    // Freight & free-qty are optional on the order; absent → 0 (never fabricated
    // beyond a zero default). Total qty is DERIVED by summing real line quantities.
    const freight = Number(order.freightCharges ?? order.freight ?? 0);
    const totalQty = lineItems.reduce((s, r) => s + (Number(r.quantity) || 0), 0);
    const totalFreeQty = Number(order.totalFreeQty ?? lineItems.reduce((s, r) => s + (Number(r.freeQty) || 0), 0));

    const shown = (key: string): boolean => design.sections.find(s => s.key === key)?.show ?? true;
    const fs = typography.baseFontPx;   // base font px

    // ── Logo ──
    const logoUrl = logo.source === 'custom' ? (logo.customUrl || '') : (branding?.logoUrl || '');
    const logoImg = (logo.show && logoUrl)
        ? `<img src="${esc(logoUrl)}" alt="Logo" style="max-width:${logo.widthPx || 64}px;max-height:${logo.heightPx || 64}px;object-fit:contain;display:block">`
        : '';
    const logoInCol = (pos: 'left' | 'center' | 'right') => (logo.show && logoUrl && logo.position === pos) ? logoImg : '';

    // ── Header: logo | identity (centre) | contact (right) ──
    const headerSection = !shown('header') ? '' : `
  <div style="display:grid;grid-template-columns:120px 1fr 190px;align-items:start;border-bottom:1.5px solid #111;padding:8px 10px;gap:8px">
    <div style="display:flex;align-items:flex-start">${logoInCol('left')}</div>
    <div style="text-align:center">
      ${logoInCol('center') ? `<div style="display:flex;justify-content:center;margin-bottom:4px">${logoImg}</div>` : ''}
      <div style="font-weight:900;font-size:${fs + 8}px;letter-spacing:0.02em">${esc(sellerName)}</div>
      ${header.showGstin && branding?.gstin ? `<div style="font-weight:700;font-size:${fs}px;margin-top:2px">GSTIN - ${esc(branding.gstin)}</div>` : ''}
      ${header.showAddress && branding?.address ? `<div style="font-size:${fs - 1}px;color:#333;margin-top:2px">${esc(branding.address)}</div>` : ''}
      ${header.showTitle ? `<div style="display:inline-block;margin-top:6px;padding:2px 18px;border:1.2px solid #111;border-radius:4px;font-weight:800;font-size:${fs + 1}px;letter-spacing:0.08em">${esc(header.title)}</div>` : ''}
    </div>
    <div style="text-align:right;font-size:${fs - 1}px">
      ${logoInCol('right') ? `<div style="display:flex;justify-content:flex-end;margin-bottom:4px">${logoImg}</div>` : ''}
      ${header.showJurisdiction ? `<div style="color:#333;margin-bottom:4px">${esc(header.jurisdictionText)}</div>` : ''}
      ${header.showCustomerCare && branding?.contact ? `<div style="font-weight:800;color:#c0392b;font-size:${fs}px">${esc(header.customerCareLabel)} - ${esc(branding.contact)}</div>` : ''}
      ${header.showEmail && branding?.email ? `<div style="color:#c0392b;margin-top:3px;word-break:break-all">${esc(branding.email)}</div>` : ''}
    </div>
  </div>`;

    // ── Customer details (left) + Invoice details (right) ──
    const showParty = shown('party'), showMeta = shown('meta');
    const row = (label: string, value: unknown, always = false): string => {
        const v = value == null ? '' : String(value);
        if (!always && !v) return '';
        return `<div style="display:grid;grid-template-columns:92px 1fr;gap:4px;align-items:baseline;font-size:${fs - 1}px;padding:1px 0">
      <span style="font-weight:700">${esc(label)}</span><span>: ${esc(v)}</span></div>`;
    };
    const partyBlock = `<div style="padding:6px 10px">
      <div style="font-weight:800;font-size:${fs}px;margin-bottom:3px;text-decoration:underline">Customer Details :</div>
      ${row('Name', order.retailerName, true)}
      ${row('Address', order.buyerAddress, true)}
      ${row('Mobile', order.buyerContact, true)}
      ${row('GSTIN', order.buyerGstin, true)}
    </div>`;
    const metaBlock = `<div style="padding:6px 10px">
      ${row('Invoice No', order.orderNumber, true)}
      ${row('Date', order.invoiceDate, true)}
      ${row('DC No', order.dcNumber ?? order.deliveryChallanNo)}
      ${row('Payment', order.paymentMode ?? order.modeOfPayment)}
      ${row('Terms', order.termsOfDelivery ?? order.paymentTerms)}
      ${row('Salesman', order.salesmanName)}
      ${row('Transporter', order.transporterName)}
      ${row('Outstanding', netBalance ? `${netBalance.toLocaleString('en-IN')} DR` : '')}
    </div>`;
    const partyMetaSection = (!showParty && !showMeta) ? '' : `
  <div style="display:grid;grid-template-columns:${showParty && showMeta ? '1fr 1fr' : '1fr'};border-bottom:1.5px solid #111">
    ${showParty ? `<div style="${showMeta ? 'border-right:1.5px solid #111;' : ''}">${partyBlock}</div>` : ''}
    ${showMeta ? metaBlock : ''}
  </div>`;

    // ── Items table (fully configurable columns) ──
    const columns = [...design.columns].filter(c => c.show).sort((a, b) => a.order - b.order);
    const colLabel = (c: InvoiceColumn): string =>
        esc(c.label || getInvoiceField(c.fieldKey)?.defaultLabel || c.fieldKey);
    const cellValue = (c: InvoiceColumn, r: any, idx: number): string => {
        if (c.fieldKey === 'serialNo') return String(idx + 1);
        const raw = r[c.fieldKey];
        if (c.format === 'currency') return raw ? money(Number(raw)) : '';
        return esc(raw == null ? '' : String(raw));
    };
    const itemsThead = columns.map(c =>
        `<th style="${c.widthPct ? `width:${c.widthPct}%;` : ''}text-align:${c.align};font-size:${fs - 1}px">${colLabel(c)}</th>`).join('');
    const itemsBody = lineItems.map((r, idx) =>
        `<tr>${columns.map(c =>
            `<td style="text-align:${c.align};${c.bold ? 'font-weight:700;' : ''}font-size:${(c.fontPx ?? fs) - 1}px">${cellValue(c, r, idx)}</td>`).join('')}</tr>`).join('');
    // Adaptive filler so short invoices look like a full page (vertical column
    // rules continue to the footer) without creating a huge gap on long ones.
    const fillerBase = design.paper === 'A4'
        ? (design.orientation === 'portrait' ? 300 : 150)
        : (design.orientation === 'portrait' ? 220 : 90);
    const fillerH = Math.max(0, fillerBase - lineItems.length * 22);
    const fillerRow = fillerH > 0
        ? `<tr>${columns.map(c => `<td style="height:${fillerH}px;text-align:${c.align}"></td>`).join('')}</tr>`
        : '';
    const itemsSection = `
  <div>
    <table class="items">
      <thead><tr>${itemsThead}</tr></thead>
      <tbody>
        ${itemsBody}
        ${fillerRow}
      </tbody>
    </table>
  </div>`;

    // ── Amount in words ──
    const wordsSection = !summary.showNetAmount ? '' : `
  <div style="border-bottom:1.5px solid #111;padding:4px 10px;font-weight:700;font-size:${fs - 1}px">
    RS. ${esc(numberToWords(netAmount)).toUpperCase()}
  </div>`;

    // ── Optional GST breakup table (off by default; the reference shows GST only
    //    as a summary line). Honours gst.mode: 'auto' follows the saved IGST flag. ──
    const taxableValue = Number(order.taxableValue ?? 0);
    const cgst = Number(order.cgst ?? 0);
    const sgst = Number(order.sgst ?? 0);
    const igst = Number(order.igst ?? 0);
    const firstGstPct = Number(lineItems.find((r: any) => Number(r.gstPct) > 0)?.gstPct ?? 0);
    const halfPct = firstGstPct / 2;
    const isInterState = design.gst.mode === 'igst' || (design.gst.mode === 'auto' && igst > 0);
    const th = 'border:1px solid #111;padding:3px 5px;background:#f2f2f2';
    const td = 'border:1px solid #111;padding:3px 5px;text-align:center';
    const taxSummarySection = (!shown('taxSummary') || !design.gst.showTaxSummaryTable) ? '' : `
  <div style="border-bottom:1.5px solid #111;padding:6px 10px">
    <table style="width:100%;border-collapse:collapse;font-size:${fs - 2}px">
      ${isInterState ? `
      <thead><tr><th style="${th}">Taxable Value</th><th style="${th}">IGST Rate</th><th style="${th}">IGST Amount</th><th style="${th}">Total Tax</th></tr></thead>
      <tbody><tr><td style="${td}">${money(taxableValue)}</td><td style="${td}">${firstGstPct}%</td><td style="${td}">${money(igst || totalTax)}</td><td style="${td}">${money(totalTax)}</td></tr></tbody>`
      : `
      <thead><tr><th style="${th}">Taxable Value</th><th style="${th}">CGST Rate</th><th style="${th}">CGST Amt</th><th style="${th}">SGST Rate</th><th style="${th}">SGST Amt</th><th style="${th}">Total Tax</th></tr></thead>
      <tbody><tr><td style="${td}">${money(taxableValue)}</td><td style="${td}">${halfPct}%</td><td style="${td}">${money(cgst)}</td><td style="${td}">${halfPct}%</td><td style="${td}">${money(sgst)}</td><td style="${td}">${money(totalTax)}</td></tr></tbody>`}
    </table>
  </div>`;

    // ── Footer: Terms (left) | Bank (centre) | Summary (right) ──
    const showTerms = shown('terms') && terms.show;
    const showBank = shown('bank') && bank.show;
    const showTotals = shown('totals');

    const termLines = String(branding?.terms ?? '').split(/\r?\n/).map(s => s.trim()).filter(Boolean);
    const termsBlock = `<div style="padding:6px 8px;font-size:${fs - 3}px;line-height:1.35">
      <div style="font-weight:800;font-size:${fs - 1}px;margin-bottom:3px;text-decoration:underline">${esc(terms.heading)}</div>
      ${termLines.length
        ? termLines.map((t, i) => `<div>${/^\d/.test(t) ? '' : `${i + 1}) `}${esc(t)}</div>`).join('')
        : '<div style="color:#777">&nbsp;</div>'}
    </div>`;

    const bankLines = String(branding?.bankDetails ?? '').split(/\r?\n/).map(s => s.trim()).filter(Boolean);
    const bankBlock = `<div style="padding:6px 8px;font-size:${fs - 2}px;line-height:1.5">
      <div style="font-weight:800;font-size:${fs - 1}px;margin-bottom:3px;text-align:center">${esc(bank.heading)}</div>
      ${bankLines.length ? bankLines.map(l => `<div>${esc(l)}</div>`).join('') : '<div style="color:#777">&nbsp;</div>'}
    </div>`;

    const sline = (label: string, value: string, strong = false): string =>
        `<div style="display:flex;justify-content:space-between;gap:8px;padding:1px 0;${strong ? 'font-weight:800;' : ''}">
      <span>${esc(label)}</span><span>${esc(value)}</span></div>`;
    const summaryBlock = `<div style="padding:6px 8px;font-size:${fs - 1}px">
      ${summary.showFreight ? sline(summary.freightLabel, money(freight)) : ''}
      ${summary.showTotalQty ? sline('TOT QTY', String(totalQty)) : ''}
      ${summary.showTotalFreeQty ? sline('TOT FREE QTY', String(totalFreeQty)) : ''}
      ${summary.showDiscount && discountAmount > 0 ? sline('TOTAL DISC', `-${money(discountAmount)}`) : ''}
      ${summary.showGstAmount ? sline('GST AMT', money(totalTax)) : ''}
      ${summary.showRoundOff ? sline('ROUND OFF', money(roundOff)) : ''}
      ${summary.showNetAmount ? `<div style="margin-top:4px;border-top:1.5px solid #111;padding-top:4px">${sline(summary.netAmountLabel, netAmount.toLocaleString('en-IN'), true)}</div>` : ''}
    </div>`;

    const footerCols = [showTerms, showBank, showTotals];
    const footerColCount = footerCols.filter(Boolean).length;
    const footerSection = footerColCount === 0 ? '' : `
  <div style="display:grid;grid-template-columns:${footerCols.map(c => c ? '1fr' : '').filter(Boolean).join(' ')};border-bottom:1.5px solid #111">
    ${showTerms ? `<div style="border-right:1.5px solid #111">${termsBlock}</div>` : ''}
    ${showBank ? `<div style="${showTotals ? 'border-right:1.5px solid #111;' : ''}">${bankBlock}</div>` : ''}
    ${showTotals ? summaryBlock : ''}
  </div>`;

    // ── Signatures + attribution ──
    const showSig = shown('signature');
    const sigSection = !showSig ? '' : `
  <div style="display:grid;grid-template-columns:1fr 1fr;${footer.showSoftwareAttribution ? 'border-bottom:1.5px solid #111;' : ''}min-height:48px">
    <div style="padding:8px 10px;display:flex;align-items:flex-end;font-size:${fs - 1}px">
      ${footer.showCustomerSignature ? esc(footer.customerSignatureLabel) : ''}
    </div>
    <div style="padding:8px 10px;display:flex;flex-direction:column;align-items:flex-end;justify-content:space-between;font-size:${fs - 1}px">
      ${branding?.signatureUrl ? `<img src="${esc(branding.signatureUrl)}" alt="" style="height:40px;max-width:150px;object-fit:contain">` : '<span></span>'}
      ${footer.showAuthorisedSignatory ? `<div style="font-weight:700">${esc(footer.authorisedSignatoryLabel)} ${esc(sellerName)}</div>` : ''}
    </div>
  </div>`;
    const attributionSection = !footer.showSoftwareAttribution ? '' : `
  <div style="text-align:center;padding:5px 8px;font-size:${fs - 3}px;color:#555">${esc(footer.attributionText)}</div>`;

    // Push the footer toward the bottom of the page like the reference bill.
    const printableMm = design.orientation === 'portrait'
        ? (design.paper === 'A4' ? 277 : 194)
        : (design.paper === 'A4' ? 190 : 138);
    const pageRule = `size: ${design.paper} ${design.orientation}; margin: ${design.paper === 'A4' ? '8mm' : '5mm'};`;

    return `<!DOCTYPE html>
<html>
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>B2B Invoice ${esc(order.orderNumber)}</title>
<style>
  @page { ${pageRule} }
  * { -webkit-print-color-adjust: exact !important; print-color-adjust: exact !important; color-scheme: light !important; box-sizing: border-box; }
  html, body { background: #fff; color: #000; margin: 0; padding: 0; font-family: ${typography.fontFamily}; font-size: ${fs}px; }
  .card { border: 1.5px solid #111; min-height: ${printableMm}mm; display: flex; flex-direction: column; }
  .card > .grow { flex: 1 0 auto; }
  table.items { border-collapse: collapse; width: 100%; }
  table.items th { background: #f2f2f2; font-weight: 700; text-align: center; border: 1px solid #111; padding: 3px 4px; }
  table.items td { border: 1px solid #111; padding: 2px 4px; vertical-align: top; }
  table.items thead { display: table-header-group; }
  @media print { body { margin: 0; } .card { min-height: ${printableMm}mm; } }
</style>
</head>
<body>
<div class="card">
${headerSection}
${partyMetaSection}
<div class="grow">${itemsSection}</div>
${wordsSection}
${taxSummarySection}
${footerSection}
${sigSection}
${attributionSection}
</div>
</body>
</html>`;
}
