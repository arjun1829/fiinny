import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { InvoiceDesign } from '../types/invoiceDesign';

vi.mock('../services/invoiceDesignService', () => ({
    fetchPublishedVersion: vi.fn(),
}));

import { fetchPublishedVersion } from '../services/invoiceDesignService';
import { resolveInvoiceDesign } from './resolveInvoiceDesign';

const mockFPV = fetchPublishedVersion as unknown as ReturnType<typeof vi.fn>;

describe('resolveInvoiceDesign', () => {
    beforeEach(() => mockFPV.mockReset());

    it('returns null for legacy orders with no snapshot (→ Classic fallback)', async () => {
        expect(await resolveInvoiceDesign('t', {})).toBeNull();
        expect(await resolveInvoiceDesign('t', { invoiceDesign: null })).toBeNull();
        expect(mockFPV).not.toHaveBeenCalled();
    });

    it('returns null when the snapshot version < 1 (saved under Classic)', async () => {
        expect(await resolveInvoiceDesign('t', { invoiceDesign: { id: 'b2b_a4', version: 0 } })).toBeNull();
        expect(mockFPV).not.toHaveBeenCalled();
    });

    it('fetches the exact frozen version for an immutable reprint', async () => {
        const frozen = { id: 'b2b_a5', version: 3 } as unknown as InvoiceDesign;
        mockFPV.mockResolvedValue(frozen);
        const out = await resolveInvoiceDesign('tenant-x', { invoiceDesign: { id: 'b2b_a5', version: 3 } });
        expect(mockFPV).toHaveBeenCalledWith('tenant-x', 'b2b_a5', 3);
        expect(out).toBe(frozen);
    });

    it('falls back to null (Classic) when the frozen version is missing', async () => {
        mockFPV.mockResolvedValue(null);
        expect(await resolveInvoiceDesign('t', { invoiceDesign: { id: 'b2b_a4', version: 9 } })).toBeNull();
    });
});
