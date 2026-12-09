import { Printer, FileText, Mail, Loader2, AlertTriangle } from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { useToast } from '../contexts/ToastContext';
import { fetchInvoiceBranding } from '../services/invoiceTemplateService';
import { printThermalInvoice, downloadInvoicePDF, emailInvoice } from '../utils/invoiceEngine';
import { buildOutstandingStatement, formatOrderDate, type RetailerSalesOrder } from '../utils/retailerFinancials';
import type { InvoiceTemplate, InvoiceField } from '../types/invoiceTemplate';

export type LoadState = 'loading' | 'ready' | 'error';

interface Props {
    retailer: any;
    /** The page's live (real-time) salesOrders and payments for this retailer. */
    salesOrders: RetailerSalesOrder[];
    payments: { amount?: number | string }[];
    ordersState: LoadState;
    paymentsState: LoadState;
    /** Old single-item orders still marked Unpaid. Listed separately; not in the B2B totals. */
    legacyUnpaid: { count: number; amount: number };
    onClose?: () => void;
}

const money = (n: number) => `₹${n.toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;

const field = (order: number, id: string, label: string, isCurrency = false): InvoiceField =>
    ({ id, label, sourceKey: id, show: true, bold: false, order, isCurrency });

// Order-wise columns. The shared invoice engine totals the `amount` column, so
// that column carries each order's outstanding.
const STATEMENT_FIELDS: InvoiceField[] = [
    field(1, 'productName', 'Order No'),
    field(2, 'orderDate', 'Date'),
    field(3, 'orderAmount', 'Order Amt', true),
    field(4, 'paidAmount', 'Paid', true),
    field(5, 'amount', 'Outstanding', true),
    field(6, 'paymentStatus', 'Status'),
];

const statementTemplate = (compact: boolean): InvoiceTemplate => ({
    templateId: 'distributor_retailer',
    name: 'Outstanding Statement',
    description: 'Order-wise outstanding dues',
    // The 80mm thermal roll has no room for the date and status columns.
    fields: compact ? STATEMENT_FIELDS.filter(f => f.id !== 'orderDate' && f.id !== 'paymentStatus') : STATEMENT_FIELDS,
});

export default function OutstandingInvoice({ retailer, salesOrders, payments, ordersState, paymentsState, legacyUnpaid, onClose }: Props) {
    const { tenantId } = useAuth();
    const { showToast } = useToast();

    const statement = buildOutstandingStatement(salesOrders, payments);
    const { rows, orderOutstanding, accountOutstanding } = statement;
    // Without the payment history the account balance is unknown, so don't reconcile against it.
    const paymentsKnown = paymentsState === 'ready';
    const difference = paymentsKnown ? statement.difference : 0;
    const netOutstanding = paymentsKnown ? accountOutstanding : orderOutstanding;
    const differenceLabel = difference > 0
        ? 'Less: payments received but not applied to these orders'
        : 'Add: amount shown as paid on orders with no payment entry';

    const getEngineData = () => {
        const orders: any[] = rows.map(r => ({
            productName: r.orderNumber,
            orderDate: formatOrderDate(r.date),
            orderAmount: r.total,
            paidAmount: r.paid,
            amount: r.outstanding,
            paymentStatus: r.status,
            // Used by the email body, which lists "name — quantity unit — amount".
            quantity: `${formatOrderDate(r.date)}, billed ${money(r.total)}, paid ${money(r.paid)}`,
            unit: '',
        }));
        // Keeps the printed total equal to the account balance on screen.
        if (difference !== 0) {
            orders.push({ productName: differenceLabel, amount: -difference, quantity: '', unit: '' });
        }
        const today = new Date().toISOString().slice(0, 10).replace(/-/g, '');
        return { orders, retailer, isOutstanding: true, invoiceNumber: `STMT-${today}` };
    };

    const handleThermal = async () => {
        if (!tenantId) return;
        try {
            const brd = await fetchInvoiceBranding(tenantId);
            printThermalInvoice(statementTemplate(true), brd, getEngineData());
        } catch { showToast('Print failed.', 'error'); }
    };

    const handlePDF = async () => {
        if (!tenantId) return;
        try {
            const brd = await fetchInvoiceBranding(tenantId);
            downloadInvoicePDF(statementTemplate(false), brd, getEngineData(), `Outstanding_${String(retailer?.name || 'retailer').replace(/\s+/g, '_')}.pdf`);
            showToast('Outstanding statement PDF downloaded.', 'success');
        } catch { showToast('PDF generation failed.', 'error'); }
    };

    const handleEmail = async () => {
        if (!tenantId) return;
        try {
            const brd = await fetchInvoiceBranding(tenantId);
            const email = emailInvoice(statementTemplate(false), brd, getEngineData());
            showToast(email ? `Email opened for ${email}` : 'PDF downloaded. Please attach and send manually.', 'info');
        } catch { showToast('Email failed.', 'error'); }
    };

    const header = (
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: '1.5rem' }}>
            <div>
                <h2 style={{ fontSize: '1.25rem', display: 'flex', alignItems: 'center', gap: '0.5rem', marginBottom: '0.25rem' }}>
                    <AlertTriangle size={22} color="var(--secondary)" /> Outstanding Statement
                </h2>
                <p style={{ color: 'var(--text-secondary)', fontSize: '0.875rem' }}>
                    All unpaid orders for <strong>{retailer?.name}</strong>
                </p>
            </div>
            {onClose && <button onClick={onClose} aria-label="Close" style={{ background: 'none', border: 'none', cursor: 'pointer', color: 'var(--text-tertiary)', fontSize: '1.5rem' }}>×</button>}
        </div>
    );

    if (ordersState === 'loading' || paymentsState === 'loading') {
        return (
            <div style={{ padding: '1.5rem' }}>
                {header}
                <div style={{ padding: '2rem', textAlign: 'center' }}>
                    <Loader2 className="animate-spin" style={{ margin: '0 auto 0.5rem' }} />
                    Loading unpaid orders...
                </div>
            </div>
        );
    }

    if (ordersState === 'error') {
        return (
            <div style={{ padding: '1.5rem' }}>
                {header}
                <div role="alert" style={{ textAlign: 'center', padding: '2rem', color: 'var(--danger)' }}>
                    Couldn't load this partner's sales orders, so dues can't be shown. Check your connection and access, then reload the page.
                </div>
            </div>
        );
    }

    const notice = { padding: '0.75rem 1rem', borderRadius: '10px', fontSize: '0.82rem', marginBottom: '1rem', background: 'hsla(45,93%,47%,0.1)', border: '1px solid hsla(45,93%,47%,0.35)', color: 'var(--text-primary)' };
    const notices = (
        <>
            {!paymentsKnown && (
                <div role="alert" style={notice}>
                    Payment history couldn't be loaded. Amounts below come from each order only; the account balance can't be confirmed.
                </div>
            )}
            {legacyUnpaid.count > 0 && (
                <div style={notice}>
                    {legacyUnpaid.count} legacy single-item order{legacyUnpaid.count !== 1 ? 's' : ''} worth {money(legacyUnpaid.amount)} {legacyUnpaid.count !== 1 ? 'are' : 'is'} marked Unpaid and not included in this statement.
                </div>
            )}
        </>
    );

    if (rows.length === 0) {
        const cleared = paymentsKnown && accountOutstanding === 0 && legacyUnpaid.count === 0;
        return (
            <div style={{ padding: '1.5rem' }}>
                {header}
                {notices}
                <div style={{ textAlign: 'center', padding: '2rem', color: 'var(--text-tertiary)' }}>
                    {cleared ? (
                        <p>🎉 No unpaid orders! All dues are cleared.</p>
                    ) : paymentsKnown && accountOutstanding > 0 ? (
                        <p>No sales order is marked unpaid, but the account balance shows <strong style={{ color: 'var(--danger)' }}>{money(accountOutstanding)}</strong> outstanding. Check this partner's payment entries.</p>
                    ) : (
                        <p>No unpaid sales orders found.</p>
                    )}
                </div>
            </div>
        );
    }

    const cell = { padding: '0.65rem 0.5rem', verticalAlign: 'top' as const };
    const numCell = { ...cell, textAlign: 'right' as const, whiteSpace: 'nowrap' as const };
    const sub = { fontSize: '0.72rem', marginTop: '0.15rem' };
    const summaryLine = { display: 'flex', justifyContent: 'space-between', gap: '1rem', fontSize: '0.85rem', color: 'var(--text-secondary)', marginBottom: '0.4rem' };

    return (
        <div style={{ padding: '1.5rem' }}>
            {header}
            {notices}
            {/* Date sits under the order number and status under the due amount, so the dues stay visible on a phone. */}
            <div style={{ overflowX: 'auto', marginBottom: '1.5rem' }}>
                <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.82rem' }}>
                    <thead style={{ background: 'var(--surface-raised)' }}>
                        <tr>
                            {['Order / Date', 'Order Amount', 'Paid', 'Outstanding'].map((h, i) => (
                                <th key={h} style={{ ...(i === 0 ? { ...cell, textAlign: 'left' } : { ...cell, textAlign: 'right' }), borderBottom: '1px solid var(--surface-border)' }}>{h}</th>
                            ))}
                        </tr>
                    </thead>
                    <tbody>
                        {rows.map(r => (
                            <tr key={r.id} style={{ borderBottom: '1px solid var(--surface-border)' }}>
                                <td style={cell}>
                                    <div style={{ fontWeight: 600 }}>{r.orderNumber}</div>
                                    <div style={{ ...sub, color: 'var(--text-tertiary)' }}>{formatOrderDate(r.date)}</div>
                                </td>
                                <td style={numCell}>{money(r.total)}</td>
                                <td style={numCell}>{money(r.paid)}</td>
                                <td style={numCell}>
                                    <div style={{ color: 'var(--danger)', fontWeight: 700 }}>{money(r.outstanding)}</div>
                                    <div style={{ ...sub, color: r.status === 'Partial' ? '#f59e0b' : 'var(--danger)', fontWeight: 600 }}>{r.status}</div>
                                </td>
                            </tr>
                        ))}
                    </tbody>
                </table>
            </div>

            {/* Total */}
            <div style={{ padding: '1.25rem 1.5rem', background: 'hsla(0, 84%, 60%, 0.08)', border: '1px solid hsla(0,84%,60%,0.3)', borderRadius: '12px', marginBottom: '1.5rem' }}>
                {difference !== 0 && (
                    <>
                        <div style={summaryLine}><span>Due on {rows.length} order{rows.length !== 1 ? 's' : ''}</span><span>{money(orderOutstanding)}</span></div>
                        <div style={summaryLine}><span>{differenceLabel}</span><span>{difference > 0 ? '−' : '+'}{money(Math.abs(difference))}</span></div>
                    </>
                )}
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '1rem', flexWrap: 'wrap' }}>
                    <span style={{ fontSize: '1rem', color: 'var(--text-secondary)' }}>TOTAL OUTSTANDING</span>
                    <span style={{ fontSize: '1.75rem', fontWeight: 800, color: 'var(--danger)' }}>{money(netOutstanding)}</span>
                </div>
            </div>

            {/* Action Buttons */}
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: '0.75rem' }}>
                <button className="btn btn-secondary" onClick={handleThermal} style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '0.5rem' }}>
                    <Printer size={18} /> Print Receipt
                </button>
                <button className="btn btn-secondary" onClick={handlePDF} style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '0.5rem' }}>
                    <FileText size={18} /> Download PDF
                </button>
                <button className="btn btn-secondary" onClick={handleEmail} style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '0.5rem' }}>
                    <Mail size={18} /> Send Email
                </button>
            </div>
        </div>
    );
}
