// ─────────────────────────────────────────────────────────────────
//  Resolve which invoice design a saved order should render with.
//
//  Historical immutability: an invoice is stamped at save time with the
//  published design it used — `order.invoiceDesign = { id, version }` (see
//  B2BInvoicePage.handleSave). Reprinting resolves THAT frozen version, so
//  re-publishing a design never alters past invoices.
//
//  Returns null when the order has no snapshot (legacy orders, or saved while
//  no custom design was published). The caller (renderInvoiceHtml) then falls
//  back to the built-in Classic layout — existing invoices keep printing
//  unchanged with zero configuration.
// ─────────────────────────────────────────────────────────────────

import type { InvoiceDesign, InvoiceDesignId } from '../types/invoiceDesign';
import { fetchPublishedVersion } from '../services/invoiceDesignService';

interface OrderWithDesign {
    invoiceDesign?: { id?: string; version?: number } | null;
}

export async function resolveInvoiceDesign(
    tenantId: string,
    order: OrderWithDesign,
): Promise<InvoiceDesign | null> {
    const ref = order?.invoiceDesign;
    if (ref?.id && typeof ref.version === 'number' && ref.version >= 1) {
        const snap = await fetchPublishedVersion(tenantId, ref.id as InvoiceDesignId, ref.version);
        if (snap) return snap;
    }
    return null;
}
