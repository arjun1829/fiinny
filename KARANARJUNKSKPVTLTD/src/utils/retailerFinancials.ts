/**
 * Retailer-level B2B financials — pure helpers shared by the Partner Worklist and
 * the retailer detail page (summary cards, Partner Analytics, Overview and the
 * Outstanding Statement). No Firestore, no React here.
 *
 *   Total Sales  = sum of live salesOrders (not deleted, not cancelled)
 *   Total Paid   = sum of every entry in retailers/{id}/payments
 *   Outstanding  = max(0, Total Sales − Total Paid)
 *
 * Order-wise dues come from each order's own amountPaid, which the payment and
 * allocation flows already keep up to date. Retailer payments are never
 * subtracted from an individual order a second time.
 */
import { resolveAmountPaid, resolveBillAmount, type RawSalesOrder } from './salesReport';

export type RetailerSalesOrder = RawSalesOrder & {
    id: string;
    invoiceNumber?: string;
    deleted?: boolean;
    createdAt?: { toDate?: () => Date; seconds?: number };
};

/** Amounts below half a paisa are floating-point noise, not a due. */
const EPSILON = 0.005;
const round2 = (n: number) => Math.round(n * 100) / 100;

/**
 * A salesOrder that should still count toward a retailer's figures.
 *
 * Bills can be soft-deleted (`deleted: true`) or cancelled (`status:
 * 'cancelled'`). Digital Khata and POS exclude both, and every retailer figure
 * must do the same or the screens disagree with each other.
 */
export const isLiveSalesOrder = (so: { status?: string; deleted?: boolean }): boolean =>
    !so.deleted && String(so.status ?? '').toLowerCase() !== 'cancelled';

/** The order total net of any completed returns (returnTotal is set by the return flow). */
export const salesOrderTotal = (so: RawSalesOrder): number => {
    const gross = resolveBillAmount({ ...so, amount: 0 }) || 0;
    return Math.max(0, gross - (Number(so.returnTotal) || 0));
};

export function computeRetailerFinancials<T extends RetailerSalesOrder>(
    salesOrders: T[],
    payments: { amount?: number | string }[],
) {
    const liveOrders = salesOrders.filter(isLiveSalesOrder);
    const totalSales = round2(liveOrders.reduce((s, so) => s + salesOrderTotal(so), 0));
    const totalPaid = round2(payments.reduce((s, p) => s + (Number(p.amount) || 0), 0));
    return {
        liveOrders,
        totalSales,
        totalPaid,
        outstanding: Math.max(0, round2(totalSales - totalPaid)),
        averageOrderValue: liveOrders.length > 0 ? Math.round(totalSales / liveOrders.length) : 0,
    };
}

/** The business date of an order: invoiceDate, falling back to createdAt. */
export function salesOrderDate(so: RetailerSalesOrder): Date | null {
    if (so.invoiceDate) {
        const d = new Date(so.invoiceDate);
        if (!Number.isNaN(d.getTime())) return d;
    }
    if (so.createdAt?.toDate) return so.createdAt.toDate();
    if (so.createdAt?.seconds) return new Date(so.createdAt.seconds * 1000);
    return null;
}

export const formatOrderDate = (d: Date | null): string =>
    d ? d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }) : '—';

export function latestOrderDate(orders: RetailerSalesOrder[]): Date | null {
    return orders.reduce<Date | null>((latest, so) => {
        const d = salesOrderDate(so);
        return d && (!latest || d > latest) ? d : latest;
    }, null);
}

export interface UnpaidOrderRow {
    id: string;
    orderNumber: string;
    date: Date | null;
    total: number;
    paid: number;
    outstanding: number;
    status: 'Pending' | 'Partial';
}

export interface OutstandingStatement {
    /** Live orders with money still due, oldest first. */
    rows: UnpaidOrderRow[];
    /** Sum of the rows' outstanding amounts. */
    orderOutstanding: number;
    /** Total Sales − Total Paid, the figure shown on the summary cards. */
    accountOutstanding: number;
    /**
     * orderOutstanding − accountOutstanding.
     * > 0: payments received that no order's amountPaid reflects (e.g. unallocated).
     * < 0: orders show more paid than the payment entries add up to.
     */
    difference: number;
}

export function buildOutstandingStatement(
    salesOrders: RetailerSalesOrder[],
    payments: { amount?: number | string }[],
): OutstandingStatement {
    const { liveOrders, outstanding: accountOutstanding } = computeRetailerFinancials(salesOrders, payments);

    const rows = liveOrders
        .map((so): UnpaidOrderRow => {
            const total = salesOrderTotal(so);
            const paid = resolveAmountPaid(so, total);
            return {
                id: so.id,
                orderNumber: so.orderNumber || so.invoiceNumber || so.id.slice(-8).toUpperCase(),
                date: salesOrderDate(so),
                total,
                paid,
                outstanding: Math.max(0, round2(total - paid)),
                status: paid > EPSILON ? 'Partial' : 'Pending',
            };
        })
        .filter(r => r.outstanding > EPSILON)
        .sort((a, b) => (a.date?.getTime() ?? 0) - (b.date?.getTime() ?? 0) || a.orderNumber.localeCompare(b.orderNumber));

    const orderOutstanding = round2(rows.reduce((s, r) => s + r.outstanding, 0));
    const difference = round2(orderOutstanding - accountOutstanding);

    return { rows, orderOutstanding, accountOutstanding, difference: Math.abs(difference) > EPSILON ? difference : 0 };
}
