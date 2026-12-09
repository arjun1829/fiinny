// ─────────────────────────────────────────────────────────────────
//  Invoice Designer — storage service (Phase 0: foundations only)
//
//  Reads/writes business-specific invoice designs under
//    /tenants/{tid}/invoiceDesigns/{id}                 (working doc)
//    /tenants/{tid}/invoiceDesigns/{id}/versions/{n}    (published snapshots)
//
//  Mirrors the schemaService contract: a saved doc wins, otherwise the built-in
//  registry default is returned, and nothing is written on read. No existing
//  render/billing path consumes this yet — it is wired in later phases.
//
//  This module performs NO financial calculation. A design is presentation
//  configuration only.
// ─────────────────────────────────────────────────────────────────

import {
    getDoc,
    setDoc,
    deleteDoc,
    serverTimestamp,
    writeBatch,
} from 'firebase/firestore';
import { db } from '../firebase';
import type { InvoiceDesign, InvoiceDesignId } from '../types/invoiceDesign';
import { getTenantDoc } from '../utils/tenantPath';
import { getDefaultInvoiceDesign, INVOICE_DESIGN_IDS } from '../config/invoiceFieldRegistry';

export const INVOICE_DESIGNS_COLLECTION = 'invoiceDesigns';
const VERSIONS_SUBCOLLECTION = 'versions';

/**
 * The working design for an id: the tenant's saved doc where one exists, the
 * built-in Classic default otherwise. The default's `version: 0` is what the
 * renderer treats as "no custom design — use Classic".
 */
export const fetchInvoiceDesign = async (
    tenantId: string,
    id: InvoiceDesignId,
): Promise<InvoiceDesign> => {
    try {
        const ref = getTenantDoc(db, tenantId, INVOICE_DESIGNS_COLLECTION, id);
        const snap = await getDoc(ref);
        if (snap.exists()) return snap.data() as InvoiceDesign;
        return getDefaultInvoiceDesign(id);
    } catch (error) {
        console.error(`Error fetching invoice design "${id}":`, error);
        // Never block a caller on a read failure — fall back to Classic.
        return getDefaultInvoiceDesign(id);
    }
};

/** Every supported design, saved where one exists and the default elsewhere. */
export const fetchAllInvoiceDesigns = async (
    tenantId: string,
): Promise<InvoiceDesign[]> =>
    Promise.all(INVOICE_DESIGN_IDS.map((id) => fetchInvoiceDesign(tenantId, id)));

/**
 * Persist the working design as a draft. Does not touch published versions, so
 * editing never affects what historical or live invoices render.
 */
export const saveInvoiceDesignDraft = async (
    tenantId: string,
    design: InvoiceDesign,
    userId?: string,
): Promise<void> => {
    const ref = getTenantDoc(db, tenantId, INVOICE_DESIGNS_COLLECTION, design.id);
    await setDoc(ref, {
        ...design,
        status: 'draft',
        updatedAt: serverTimestamp(),
        ...(userId ? { updatedBy: userId } : {}),
    });
};

/**
 * Publish the working design: bump the version, write an immutable snapshot to
 * /versions/{version}, and mark the working doc published — atomically, so a
 * published version always has a matching snapshot. Returns the new version.
 *
 * The version snapshot is append-only (see firestore.rules), which is what
 * lets a later phase stamp an order with {id, version} and re-render it
 * faithfully even after the design changes again.
 */
export const publishInvoiceDesign = async (
    tenantId: string,
    design: InvoiceDesign,
    userId?: string,
): Promise<number> => {
    const nextVersion = (design.version || 0) + 1;
    const published: InvoiceDesign = { ...design, status: 'published', version: nextVersion };

    const batch = writeBatch(db);
    const workingRef = getTenantDoc(db, tenantId, INVOICE_DESIGNS_COLLECTION, design.id);
    const versionRef = getTenantDoc(
        db, tenantId, INVOICE_DESIGNS_COLLECTION, design.id, VERSIONS_SUBCOLLECTION, String(nextVersion),
    );
    const stamp = { updatedAt: serverTimestamp(), ...(userId ? { updatedBy: userId } : {}) };
    batch.set(workingRef, { ...published, ...stamp });
    batch.set(versionRef, { ...published, ...stamp });
    await batch.commit();

    return nextVersion;
};

/**
 * Fetch a specific published snapshot. Used by the historical-render path
 * (later phase) to reproduce the exact design an invoice was issued under.
 * Returns null when the snapshot is absent so the caller can fall back to
 * Classic rather than throwing on legacy orders.
 */
export const fetchPublishedVersion = async (
    tenantId: string,
    id: InvoiceDesignId,
    version: number,
): Promise<InvoiceDesign | null> => {
    try {
        const ref = getTenantDoc(
            db, tenantId, INVOICE_DESIGNS_COLLECTION, id, VERSIONS_SUBCOLLECTION, String(version),
        );
        const snap = await getDoc(ref);
        return snap.exists() ? (snap.data() as InvoiceDesign) : null;
    } catch (error) {
        console.error(`Error fetching invoice design "${id}" v${version}:`, error);
        return null;
    }
};

/**
 * Drop the tenant's working design so the id falls back to the built-in Classic
 * default. Deletes rather than overwriting with a copy, so the id keeps
 * tracking future default changes (mirrors resetModuleSchema). Published
 * version snapshots are intentionally left untouched — history is immutable.
 */
export const resetInvoiceDesign = async (
    tenantId: string,
    id: InvoiceDesignId,
): Promise<void> => {
    const ref = getTenantDoc(db, tenantId, INVOICE_DESIGNS_COLLECTION, id);
    await deleteDoc(ref);
};
