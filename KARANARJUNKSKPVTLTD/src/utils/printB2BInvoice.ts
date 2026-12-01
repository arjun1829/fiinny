import { getDoc } from 'firebase/firestore';
import { db } from '../firebase';
import { getTenantDoc } from './tenantPath';
import { fetchInvoiceBranding } from '../services/invoiceTemplateService';
import { renderInvoiceHtml } from './renderInvoice';
import { resolveInvoiceDesign } from './resolveInvoiceDesign';

/**
 * Opens a standalone print window for a pre-rendered invoice HTML document.
 * Shared by the reprint path and B2BInvoicePage's Save & Print so both launch
 * printing identically (and so the iOS Safari blank-print race is handled once).
 */
export function openInvoicePrintWindow(html: string): void {
    const win = window.open('', '_blank');
    if (!win) {
        alert('Please allow popups to print the invoice.');
        return;
    }
    win.document.write(html);
    win.document.close();
    win.focus();
    setTimeout(() => { win.print(); }, 700);
}

/**
 * Fetches a saved B2B invoice, renders it through the single invoice engine,
 * and opens the print dialog. The engine uses the order's frozen design
 * snapshot when present (historical immutability) and falls back to the
 * built-in Classic layout otherwise — so this is byte-identical to the old
 * hardcoded output for any invoice without a custom design.
 */
export async function printB2BInvoice(orderId: string, tenantId: string): Promise<void> {
    const [orderSnap, branding] = await Promise.all([
        getDoc(getTenantDoc(db, tenantId, 'salesOrders', orderId)),
        fetchInvoiceBranding(tenantId),
    ]);

    if (!orderSnap.exists()) {
        alert('Invoice not found.');
        return;
    }

    const order = orderSnap.data();
    const design = await resolveInvoiceDesign(tenantId, order);
    openInvoicePrintWindow(renderInvoiceHtml(order, branding, design));
}
