import { useState, useEffect, useRef, useCallback } from 'react';
import {
    Loader2, Save, UploadCloud, RotateCcw, GripVertical, Plus, Trash2,
    Eye, FileText, Columns3, Layers, Image, Type, Wallet, ScrollText, PenLine, Building2,
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { useToast } from '../contexts/ToastContext';
import type {
    InvoiceDesign, ResolvedInvoiceDesign, InvoiceDesignId, InvoiceColumn, PaperSize, Align,
} from '../types/invoiceDesign';
import type { InvoiceTemplateBranding } from '../types/invoiceTemplate';
import {
    fetchInvoiceDesign, saveInvoiceDesignDraft, publishInvoiceDesign, resetInvoiceDesign,
} from '../services/invoiceDesignService';
import { fetchInvoiceBranding } from '../services/invoiceTemplateService';
import { getDefaultInvoiceDesign, getFieldsByScope, getInvoiceField, withDesignDefaults } from '../config/invoiceFieldRegistry';
import { renderInvoiceHtml } from '../utils/renderInvoice';

// A representative saved B2B salesOrders doc for the live preview (shape per
// B2BInvoicePage.handleSave). Carries sku/hsnCode so the HSN/SKU columns show.
const PREVIEW_ORDER: Record<string, unknown> = {
    orderNumber: 'KA-0001',
    invoiceType: 'B2B_GST',
    retailerName: 'Ramesh Patil Krushi Kendra',
    buyerAddress: 'At Nandgaon, Tal. Karjat, Dist. Raigad',
    buyerGstin: '27AAAAA0000A1Z5',
    buyerContact: '9876543210',
    invoiceDate: new Date().toISOString().split('T')[0],
    termsOfDelivery: 'Ex-Works',
    modeOfPayment: '30 Days',
    salesmanName: 'Suresh',
    dcNumber: '510',
    paymentMode: 'CREDIT',
    lineItems: [
        { itemDescription: 'KaranArjun Power Plus 1L', sku: 'KA-001', hsnCode: '38089199', mfgCompany: 'UNIMAX', packing: '1 Ltr', batchNo: 'PP01/26', expDate: '01/28', gstPct: 18, per: 'Ltr', mrp: 1800, quantity: 2, rate: 1500, grossAmount: 3540 },
        { itemDescription: 'Urea 45kg', sku: 'KA-014', hsnCode: '31021000', mfgCompany: 'IFFCO', packing: '45 Kg', batchNo: 'URE24', expDate: '06/27', gstPct: 5, per: 'Bag', mrp: 700, quantity: 3, rate: 600, grossAmount: 1890 },
        { itemDescription: 'Bajra Seeds 5kg', sku: 'KA-021', hsnCode: '10082100', mfgCompany: 'MAHYCO', packing: '5 Kg', batchNo: 'BJ25A', expDate: '12/26', gstPct: 0, per: 'Kg', mrp: 300, quantity: 5, rate: 250, grossAmount: 1250 },
    ],
    taxableValue: 6093,
    cgst: 333.5,
    sgst: 333.5,
    totalTax: 667,
    discountAmount: 50,
    roundOff: 0,
    netAmount: 6710,
    grandTotal: 6710,
    previousBalance: 1200,
    netBalance: 7910,
};

const paperToId = (p: PaperSize): InvoiceDesignId => (p === 'A4' ? 'b2b_a4' : 'b2b_a5');

const ALIGNS: Align[] = ['left', 'center', 'right'];

const ctrl: React.CSSProperties = {
    padding: '0.35rem 0.5rem', borderRadius: '6px', border: '1px solid var(--surface-border)',
    background: 'var(--surface-raised)', color: 'var(--text-primary)', fontSize: '0.8rem', fontFamily: 'inherit',
};

function SectionCard({ title, icon, children, right }: { title: string; icon: React.ReactNode; children: React.ReactNode; right?: React.ReactNode }) {
    return (
        <div style={{ background: 'var(--surface-base)', border: '1px solid var(--surface-border)', borderRadius: '12px', overflow: 'hidden', marginBottom: '1rem' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', padding: '0.6rem 0.9rem', borderBottom: '1px solid var(--surface-border)', background: 'var(--surface-raised)' }}>
                <span style={{ color: 'var(--primary)' }}>{icon}</span>
                <span style={{ fontWeight: 700, fontSize: '0.82rem' }}>{title}</span>
                <div style={{ marginLeft: 'auto' }}>{right}</div>
            </div>
            <div style={{ padding: '0.8rem 0.9rem' }}>{children}</div>
        </div>
    );
}

function Toggle({ checked, onChange, label }: { checked: boolean; onChange: (v: boolean) => void; label: string }) {
    return (
        <label style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', fontSize: '0.82rem', color: 'var(--text-secondary)', cursor: 'pointer', padding: '0.2rem 0' }}>
            <input type="checkbox" checked={checked} onChange={e => onChange(e.target.checked)} style={{ width: '1rem', height: '1rem', accentColor: 'var(--primary)', cursor: 'pointer' }} />
            {label}
        </label>
    );
}

function Field({ label, value, onChange, type = 'text', width }: { label: string; value: string | number; onChange: (v: string) => void; type?: string; width?: string }) {
    return (
        <label style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', fontSize: '0.78rem', color: 'var(--text-secondary)', padding: '0.2rem 0' }}>
            <span style={{ minWidth: '110px' }}>{label}</span>
            <input type={type} value={value} onChange={e => onChange(e.target.value)} style={{ ...ctrl, flex: 1, minWidth: 0, width }} />
        </label>
    );
}

export default function InvoiceFieldEditor() {
    const { tenantId } = useAuth();
    const { showToast } = useToast();

    const [paper, setPaper] = useState<PaperSize>('A4');
    const [design, setDesign] = useState<ResolvedInvoiceDesign>(withDesignDefaults(getDefaultInvoiceDesign('b2b_a4')));
    const [branding, setBranding] = useState<Partial<InvoiceTemplateBranding>>({});
    const [loading, setLoading] = useState(true);
    const [busy, setBusy] = useState<null | 'draft' | 'publish' | 'reset'>(null);
    const [lockAspectRatio, setLockAspectRatio] = useState(false);

    const dragFrom = useRef<number | null>(null);

    useEffect(() => {
        if (!tenantId) return;
        setLoading(true);
        const id = paperToId(paper);
        Promise.all([fetchInvoiceDesign(tenantId, id), fetchInvoiceBranding(tenantId)])
            // Landscape is removed from this workflow for now — the invoice preview
            // is always portrait (A4 portrait for A4, A5 portrait for A5).
            .then(([d, b]) => { setDesign(withDesignDefaults({ ...JSON.parse(JSON.stringify(d)), orientation: 'portrait' })); setBranding(b); })
            .finally(() => setLoading(false));
    }, [tenantId, paper]);

    // ── Mutators ──
    const patchGst = (p: Partial<InvoiceDesign['gst']>) => setDesign(d => ({ ...d, gst: { ...d.gst, ...p } }));
    const patchLogo = (p: Partial<ResolvedInvoiceDesign['logo']>) => setDesign(d => ({ ...d, logo: { ...d.logo, ...p } }));
    const patchHeader = (p: Partial<ResolvedInvoiceDesign['header']>) => setDesign(d => ({ ...d, header: { ...d.header, ...p } }));
    const patchSummary = (p: Partial<ResolvedInvoiceDesign['summary']>) => setDesign(d => ({ ...d, summary: { ...d.summary, ...p } }));
    const patchTerms = (p: Partial<ResolvedInvoiceDesign['terms']>) => setDesign(d => ({ ...d, terms: { ...d.terms, ...p } }));
    const patchBank = (p: Partial<ResolvedInvoiceDesign['bank']>) => setDesign(d => ({ ...d, bank: { ...d.bank, ...p } }));
    const patchFooter = (p: Partial<ResolvedInvoiceDesign['footer']>) => setDesign(d => ({ ...d, footer: { ...d.footer, ...p } }));
    const patchTypography = (p: Partial<ResolvedInvoiceDesign['typography']>) => setDesign(d => ({ ...d, typography: { ...d.typography, ...p } }));

    const updateColumn = (idx: number, p: Partial<InvoiceColumn>) =>
        setDesign(d => ({ ...d, columns: d.columns.map((c, i) => (i === idx ? { ...c, ...p } : c)) }));

    const deleteColumn = (idx: number) => {
        const col = design.columns[idx];
        if (getInvoiceField(col.fieldKey)?.systemOnly) { showToast('System column cannot be removed.', 'warning'); return; }
        setDesign(d => ({ ...d, columns: d.columns.filter((_, i) => i !== idx).map((c, i) => ({ ...c, order: i + 1 })) }));
    };

    const addColumn = (fieldKey: string) => {
        const def = getInvoiceField(fieldKey);
        if (!def) return;
        setDesign(d => ({
            ...d,
            columns: [...d.columns, {
                fieldKey, label: def.defaultLabel, show: true, order: d.columns.length + 1,
                align: def.defaultAlign, format: def.dataType,
            }],
        }));
    };

    const onDrop = (dropIdx: number) => {
        const from = dragFrom.current;
        dragFrom.current = null;
        if (from === null || from === dropIdx) return;
        setDesign(d => {
            const cols = [...d.columns];
            const [moved] = cols.splice(from, 1);
            cols.splice(dropIdx, 0, moved);
            return { ...d, columns: cols.map((c, i) => ({ ...c, order: i + 1 })) };
        });
    };

    const toggleSection = (key: string, show: boolean) =>
        setDesign(d => ({ ...d, sections: d.sections.map(s => (s.key === key ? { ...s, show } : s)) }));

    // ── Persistence ──
    const normalized = useCallback((): ResolvedInvoiceDesign => ({
        ...design,
        columns: [...design.columns].sort((a, b) => a.order - b.order).map((c, i) => ({ ...c, order: i + 1 })),
    }), [design]);

    const doDraft = async () => {
        if (!tenantId) return;
        setBusy('draft');
        try { const n = normalized(); await saveInvoiceDesignDraft(tenantId, n); setDesign(n); showToast('Draft saved.', 'success'); }
        catch { showToast('Failed to save draft.', 'error'); } finally { setBusy(null); }
    };
    const doPublish = async () => {
        if (!tenantId) return;
        setBusy('publish');
        try { const v = await publishInvoiceDesign(tenantId, normalized()); setDesign(d => ({ ...d, status: 'published', version: v })); showToast(`Published v${v}.`, 'success'); }
        catch { showToast('Failed to publish.', 'error'); } finally { setBusy(null); }
    };
    const doReset = async () => {
        if (!tenantId) return;
        if (!window.confirm('Reset this paper size to the built-in Classic layout? Your draft will be discarded.')) return;
        setBusy('reset');
        try { await resetInvoiceDesign(tenantId, paperToId(paper)); setDesign(withDesignDefaults({ ...getDefaultInvoiceDesign(paperToId(paper)), orientation: 'portrait' })); showToast('Reset to default.', 'success'); }
        catch { showToast('Failed to reset.', 'error'); } finally { setBusy(null); }
    };

    // ── Live preview: force the design-driven path (version ≥ 1) so edits show. ──
    // This is the SAME engine that drives real printing, so the preview reflects
    // the layout that gets published (not a mock).
    const previewHtml = renderInvoiceHtml(PREVIEW_ORDER, branding, { ...normalized(), version: Math.max(1, design.version) });

    // True paper proportions. A4 = 210×297 mm, A5 = 148×210 mm; portrait uses the
    // short side as width. Rendered at 96 dpi print pixels, then the whole sheet is
    // scaled down to fit the workspace — keeping exact A4/A5 proportions.
    const DIMS_MM = paper === 'A4' ? { short: 210, long: 297 } : { short: 148, long: 210 };
    const wMm = design.orientation === 'portrait' ? DIMS_MM.short : DIMS_MM.long;
    const hMm = design.orientation === 'portrait' ? DIMS_MM.long : DIMS_MM.short;
    const PX_PER_MM = 3.7795;      // 96 dpi
    const SHEET_SCALE = 0.72;
    const sheetW = Math.round(wMm * PX_PER_MM);
    const sheetH = Math.round(hMm * PX_PER_MM);

    const availableColumns = getFieldsByScope('column').filter(f => !design.columns.some(c => c.fieldKey === f.key));

    if (loading) {
        return <div style={{ textAlign: 'center', padding: '4rem', color: 'var(--text-secondary)' }}><Loader2 className="animate-spin" style={{ margin: '0 auto' }} /> Loading design…</div>;
    }

    return (
        <div className="ife-grid" style={{ display: 'grid', gridTemplateColumns: '440px 1fr', alignItems: 'start', flex: 1, minHeight: 0 }}>
            {/* Responsive: stack on narrow screens, and drop the sticky preview so it
                flows below the controls instead of overlapping them. */}
            <style>{`@media (max-width: 900px){ .ife-grid{ grid-template-columns:1fr !important; } .ife-preview{ position:static !important; height:auto !important; } }`}</style>

            {/* ── LEFT: controls (scroll with the page) ──────────────── */}
            <div style={{ padding: '1.1rem', borderRight: '1px solid var(--surface-border)' }}>

                {/* Paper + status + actions */}
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.6rem', marginBottom: '1rem', flexWrap: 'wrap' }}>
                    <div style={{ display: 'flex', borderRadius: '8px', overflow: 'hidden', border: '1px solid var(--surface-border)' }}>
                        {(['A4', 'A5'] as PaperSize[]).map(p => (
                            <button key={p} onClick={() => setPaper(p)} style={{ padding: '0.4rem 0.9rem', border: 'none', fontWeight: 700, fontSize: '0.8rem', cursor: 'pointer', fontFamily: 'inherit', background: paper === p ? 'var(--primary)' : 'var(--surface-raised)', color: paper === p ? '#fff' : 'var(--text-secondary)' }}>
                                B2B {p}
                            </button>
                        ))}
                    </div>
                    <span style={{ fontSize: '0.72rem', padding: '0.2rem 0.55rem', borderRadius: '999px', fontWeight: 700, background: design.version > 0 ? 'hsla(152,60%,40%,0.15)' : 'var(--surface-border)', color: design.version > 0 ? 'var(--primary-light)' : 'var(--text-secondary)' }}>
                        {design.version > 0 ? `${design.status} · v${design.version}` : 'Classic (default)'}
                    </span>
                </div>

                <div style={{ display: 'flex', gap: '0.5rem', marginBottom: '1rem', flexWrap: 'wrap' }}>
                    <button onClick={doDraft} disabled={!!busy} style={{ display: 'flex', alignItems: 'center', gap: '0.4rem', padding: '0.5rem 0.85rem', borderRadius: '8px', border: '1px solid var(--surface-border)', background: 'var(--surface-raised)', color: 'var(--text-primary)', cursor: 'pointer', fontFamily: 'inherit', fontSize: '0.82rem', fontWeight: 600 }}>
                        {busy === 'draft' ? <Loader2 size={14} className="animate-spin" /> : <Save size={14} />} Save Draft
                    </button>
                    <button onClick={doPublish} disabled={!!busy} style={{ display: 'flex', alignItems: 'center', gap: '0.4rem', padding: '0.5rem 0.85rem', borderRadius: '8px', border: 'none', background: 'var(--primary)', color: '#fff', cursor: 'pointer', fontFamily: 'inherit', fontSize: '0.82rem', fontWeight: 700 }}>
                        {busy === 'publish' ? <Loader2 size={14} className="animate-spin" /> : <UploadCloud size={14} />} Publish
                    </button>
                    <button onClick={doReset} disabled={!!busy} style={{ display: 'flex', alignItems: 'center', gap: '0.4rem', padding: '0.5rem 0.85rem', borderRadius: '8px', border: 'none', background: 'transparent', color: '#ef4444', cursor: 'pointer', fontFamily: 'inherit', fontSize: '0.82rem', fontWeight: 600 }}>
                        {busy === 'reset' ? <Loader2 size={14} className="animate-spin" /> : <RotateCcw size={14} />} Reset
                    </button>
                </div>

                {/* Columns */}
                <SectionCard title="Line-item Columns" icon={<Columns3 size={15} />} right={<span style={{ fontSize: '0.7rem', color: 'var(--text-tertiary)' }}>drag to reorder</span>}>
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '0.3rem' }}>
                        {[...design.columns].sort((a, b) => a.order - b.order).map((c, idx) => {
                            const sys = getInvoiceField(c.fieldKey)?.systemOnly;
                            return (
                                <div key={c.fieldKey} draggable onDragStart={() => { dragFrom.current = idx; }} onDragOver={e => e.preventDefault()} onDrop={() => onDrop(idx)}
                                    style={{ display: 'grid', gridTemplateColumns: '16px 1fr 52px 42px 40px 20px', gap: '0.3rem', alignItems: 'center', padding: '0.3rem', borderRadius: '6px', background: 'var(--surface-raised)', cursor: 'grab' }}>
                                    <GripVertical size={14} style={{ color: 'var(--text-tertiary)' }} />
                                    <div style={{ display: 'flex', alignItems: 'center', gap: '0.35rem' }}>
                                        <input type="checkbox" checked={c.show} onChange={e => updateColumn(idx, { show: e.target.checked })} title="Show column" style={{ accentColor: 'var(--primary)' }} />
                                        <input value={c.label} onChange={e => updateColumn(idx, { label: e.target.value })} style={{ ...ctrl, flex: 1, minWidth: 0 }} />
                                    </div>
                                    <select value={c.align} onChange={e => updateColumn(idx, { align: e.target.value as Align })} style={ctrl} title="Alignment">
                                        {ALIGNS.map(a => <option key={a} value={a}>{a}</option>)}
                                    </select>
                                    {/* Column width as % of the table. Blank = auto (0). */}
                                    <input type="number" min={0} max={100} value={c.widthPct || ''} title="Width %"
                                        onChange={e => updateColumn(idx, { widthPct: Number(e.target.value) || 0 })}
                                        placeholder="w%" style={{ ...ctrl, textAlign: 'center' }} onClick={e => e.stopPropagation()} />
                                    {/* Per-column font size in px. Blank = inherit base. */}
                                    <input type="number" min={6} max={24} value={c.fontPx || ''} title="Font px"
                                        onChange={e => updateColumn(idx, { fontPx: Number(e.target.value) || undefined })}
                                        placeholder="px" style={{ ...ctrl, textAlign: 'center' }} onClick={e => e.stopPropagation()} />
                                    <button onClick={() => deleteColumn(idx)} disabled={sys} title={sys ? 'System column' : 'Remove'} style={{ background: 'none', border: 'none', cursor: sys ? 'not-allowed' : 'pointer', color: sys ? 'var(--text-tertiary)' : '#ef4444' }}>
                                        <Trash2 size={14} />
                                    </button>
                                </div>
                            );
                        })}
                    </div>
                    {availableColumns.length > 0 && (
                        <div style={{ marginTop: '0.6rem', display: 'flex', alignItems: 'center', gap: '0.4rem', flexWrap: 'wrap' }}>
                            <span style={{ fontSize: '0.72rem', color: 'var(--text-tertiary)' }}><Plus size={11} style={{ verticalAlign: 'middle' }} /> add:</span>
                            {availableColumns.map(f => (
                                <button key={f.key} onClick={() => addColumn(f.key)} style={{ padding: '0.2rem 0.5rem', borderRadius: '6px', border: '1px solid var(--surface-border)', background: 'var(--surface-base)', color: 'var(--text-secondary)', cursor: 'pointer', fontSize: '0.72rem', fontFamily: 'inherit' }}>
                                    {f.defaultLabel}
                                </button>
                            ))}
                        </div>
                    )}
                </SectionCard>

                {/* Sections */}
                <SectionCard title="Sections" icon={<Layers size={15} />}>
                    <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.1rem 1rem' }}>
                        {[...design.sections].sort((a, b) => a.order - b.order).map(s => (
                            <Toggle key={s.key} checked={s.show} onChange={v => toggleSection(s.key, v)} label={s.key} />
                        ))}
                    </div>
                </SectionCard>

                {/* GST display */}
                <SectionCard title="GST Display" icon={<FileText size={15} />}>
                    <div style={{ marginBottom: '0.5rem' }}>
                        <label style={{ fontSize: '0.78rem', color: 'var(--text-secondary)', marginRight: '0.5rem' }}>Tax split</label>
                        <select value={design.gst.mode} onChange={e => patchGst({ mode: e.target.value as InvoiceDesign['gst']['mode'] })} style={ctrl}>
                            <option value="auto">Auto (by buyer state)</option>
                            <option value="cgst_sgst">CGST + SGST</option>
                            <option value="igst">IGST</option>
                        </select>
                    </div>
                    <Toggle checked={design.gst.showTaxSummaryTable} onChange={v => patchGst({ showTaxSummaryTable: v })} label="Show CGST/SGST tax summary table" />
                    <Toggle checked={design.gst.showAmountInWords} onChange={v => patchGst({ showAmountInWords: v })} label="Show amount in words" />
                </SectionCard>

                {/* Logo */}
                <SectionCard title="Business Logo" icon={<Image size={15} />}>
                    {/* Show / hide */}
                    <Toggle checked={design.logo.show} onChange={v => patchLogo({ show: v })} label="Show logo on invoice" />

                    {/* Source */}
                    <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', marginTop: '0.5rem' }}>
                        <span style={{ fontSize: '0.78rem', color: 'var(--text-secondary)', minWidth: '62px' }}>Source</span>
                        <select value={design.logo.source} onChange={e => patchLogo({ source: e.target.value as 'business' | 'custom' })} style={{ ...ctrl, flex: 1 }}>
                            <option value="business">Business Profile Logo</option>
                            <option value="custom">Custom Invoice Logo</option>
                        </select>
                    </div>
                    {design.logo.source === 'custom' && (
                        <div style={{ marginTop: '0.3rem' }}>
                            <Field label="Custom URL" value={design.logo.customUrl || ''} onChange={v => patchLogo({ customUrl: v })} />
                        </div>
                    )}

                    {/* Position — segmented control */}
                    <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', marginTop: '0.4rem' }}>
                        <span style={{ fontSize: '0.78rem', color: 'var(--text-secondary)', minWidth: '62px' }}>Position</span>
                        <div style={{ display: 'flex', border: '1px solid var(--surface-border)', borderRadius: '6px', overflow: 'hidden' }}>
                            {(['left', 'center', 'right'] as Align[]).map(a => (
                                <button key={a} type="button" onClick={() => patchLogo({ position: a })}
                                    style={{ padding: '0.3rem 0.7rem', border: 'none', background: design.logo.position === a ? 'var(--primary)' : 'var(--surface-raised)', color: design.logo.position === a ? '#fff' : 'var(--text-secondary)', cursor: 'pointer', fontFamily: 'inherit', fontSize: '0.78rem', textTransform: 'capitalize' }}>
                                    {a === 'center' ? 'Centre' : a.charAt(0).toUpperCase() + a.slice(1)}
                                </button>
                            ))}
                        </div>
                    </div>

                    {/* Dimensions */}
                    <div style={{ marginTop: '0.4rem' }}>
                        <label style={{ display: 'flex', alignItems: 'center', gap: '0.4rem', fontSize: '0.78rem', color: 'var(--text-secondary)', padding: '0.15rem 0', marginBottom: '0.3rem', cursor: 'pointer' }}>
                            <input type="checkbox" checked={lockAspectRatio} onChange={e => setLockAspectRatio(e.target.checked)} style={{ accentColor: 'var(--primary)', cursor: 'pointer' }} />
                            Lock aspect ratio
                        </label>
                        <div style={{ display: 'flex', gap: '0.6rem' }}>
                            <label style={{ display: 'flex', alignItems: 'center', gap: '0.4rem', flex: 1, fontSize: '0.78rem', color: 'var(--text-secondary)' }}>
                                <span style={{ minWidth: '34px' }}>W (px)</span>
                                <input type="number" min={16} max={400} value={design.logo.widthPx || ''}
                                    onChange={e => {
                                        const w = Number(e.target.value) || undefined;
                                        if (lockAspectRatio && w && design.logo.widthPx && design.logo.heightPx) {
                                            const ratio = design.logo.heightPx / design.logo.widthPx;
                                            patchLogo({ widthPx: w, heightPx: Math.round(w * ratio) || undefined });
                                        } else {
                                            patchLogo({ widthPx: w });
                                        }
                                    }}
                                    style={{ ...ctrl, flex: 1, textAlign: 'center' as const }} />
                            </label>
                            <label style={{ display: 'flex', alignItems: 'center', gap: '0.4rem', flex: 1, fontSize: '0.78rem', color: 'var(--text-secondary)' }}>
                                <span style={{ minWidth: '34px' }}>H (px)</span>
                                <input type="number" min={16} max={400} value={design.logo.heightPx || ''}
                                    onChange={e => {
                                        const h = Number(e.target.value) || undefined;
                                        if (lockAspectRatio && h && design.logo.widthPx && design.logo.heightPx) {
                                            const ratio = design.logo.widthPx / design.logo.heightPx;
                                            patchLogo({ heightPx: h, widthPx: Math.round(h * ratio) || undefined });
                                        } else {
                                            patchLogo({ heightPx: h });
                                        }
                                    }}
                                    style={{ ...ctrl, flex: 1, textAlign: 'center' as const }} />
                            </label>
                        </div>
                    </div>
                    <div style={{ fontSize: '0.7rem', color: 'var(--text-tertiary)', marginTop: '0.4rem' }}>Business Profile logo is reused — no re-upload needed. The renderer always applies object-fit:contain, so the image is never stretched.</div>
                </SectionCard>

                {/* Header */}
                <SectionCard title="Header" icon={<Building2 size={15} />}>
                    <Toggle checked={design.header.showGstin} onChange={v => patchHeader({ showGstin: v })} label="Show GSTIN" />
                    <Toggle checked={design.header.showAddress} onChange={v => patchHeader({ showAddress: v })} label="Show business address" />
                    <Toggle checked={design.header.showTitle} onChange={v => patchHeader({ showTitle: v })} label="Show invoice title" />
                    <Field label="Invoice title" value={design.header.title} onChange={v => patchHeader({ title: v })} />
                    <Toggle checked={design.header.showJurisdiction} onChange={v => patchHeader({ showJurisdiction: v })} label="Show jurisdiction" />
                    <Field label="Jurisdiction text" value={design.header.jurisdictionText} onChange={v => patchHeader({ jurisdictionText: v })} />
                    <Toggle checked={design.header.showCustomerCare} onChange={v => patchHeader({ showCustomerCare: v })} label="Show customer-care number" />
                    <Field label="Customer-care label" value={design.header.customerCareLabel} onChange={v => patchHeader({ customerCareLabel: v })} />
                    <Toggle checked={design.header.showEmail} onChange={v => patchHeader({ showEmail: v })} label="Show business email" />
                </SectionCard>

                {/* Financial summary */}
                <SectionCard title="Financial Summary" icon={<FileText size={15} />}>
                    <Toggle checked={design.summary.showFreight} onChange={v => patchSummary({ showFreight: v })} label="Show freight & postage" />
                    <Field label="Freight label" value={design.summary.freightLabel} onChange={v => patchSummary({ freightLabel: v })} />
                    <Toggle checked={design.summary.showTotalQty} onChange={v => patchSummary({ showTotalQty: v })} label="Show total quantity" />
                    <Toggle checked={design.summary.showTotalFreeQty} onChange={v => patchSummary({ showTotalFreeQty: v })} label="Show total free quantity" />
                    <Toggle checked={design.summary.showDiscount} onChange={v => patchSummary({ showDiscount: v })} label="Show discount amount" />
                    <Toggle checked={design.summary.showGstAmount} onChange={v => patchSummary({ showGstAmount: v })} label="Show GST amount" />
                    <Toggle checked={design.summary.showRoundOff} onChange={v => patchSummary({ showRoundOff: v })} label="Show round off" />
                    <Toggle checked={design.summary.showNetAmount} onChange={v => patchSummary({ showNetAmount: v })} label="Show net amount & amount in words" />
                    <Field label="Net amount label" value={design.summary.netAmountLabel} onChange={v => patchSummary({ netAmountLabel: v })} />
                </SectionCard>

                {/* Terms & Conditions */}
                <SectionCard title="Terms & Conditions" icon={<ScrollText size={15} />}>
                    <Toggle checked={design.terms.show} onChange={v => patchTerms({ show: v })} label="Show terms & conditions" />
                    <Field label="Heading" value={design.terms.heading} onChange={v => patchTerms({ heading: v })} />
                    <div style={{ fontSize: '0.7rem', color: 'var(--text-tertiary)', marginTop: '0.3rem' }}>Terms text is edited under the Business Information tab (one per line).</div>
                </SectionCard>

                {/* Bank Details */}
                <SectionCard title="Bank Details" icon={<Wallet size={15} />}>
                    <Toggle checked={design.bank.show} onChange={v => patchBank({ show: v })} label="Show bank details" />
                    <Field label="Heading" value={design.bank.heading} onChange={v => patchBank({ heading: v })} />
                    <div style={{ fontSize: '0.7rem', color: 'var(--text-tertiary)', marginTop: '0.3rem' }}>Bank details are edited under the Business Information tab.</div>
                </SectionCard>

                {/* Signatures & Footer */}
                <SectionCard title="Signatures & Footer" icon={<PenLine size={15} />}>
                    <Toggle checked={design.footer.showCustomerSignature} onChange={v => patchFooter({ showCustomerSignature: v })} label="Show customer signature" />
                    <Field label="Customer label" value={design.footer.customerSignatureLabel} onChange={v => patchFooter({ customerSignatureLabel: v })} />
                    <Toggle checked={design.footer.showAuthorisedSignatory} onChange={v => patchFooter({ showAuthorisedSignatory: v })} label="Show authorised signatory" />
                    <Field label="Signatory prefix" value={design.footer.authorisedSignatoryLabel} onChange={v => patchFooter({ authorisedSignatoryLabel: v })} />
                    <Toggle checked={design.footer.showSoftwareAttribution} onChange={v => patchFooter({ showSoftwareAttribution: v })} label="Show software attribution" />
                    <Field label="Attribution text" value={design.footer.attributionText} onChange={v => patchFooter({ attributionText: v })} />
                </SectionCard>

                {/* Typography */}
                <SectionCard title="Typography" icon={<Type size={15} />}>
                    <Field label="Base font (px)" type="number" value={design.typography.baseFontPx} onChange={v => patchTypography({ baseFontPx: Number(v) || 12 })} />
                    <Field label="Font family" value={design.typography.fontFamily} onChange={v => patchTypography({ fontFamily: v })} />
                </SectionCard>

            </div>

            {/* ── RIGHT: live preview — sticky so it stays visible while the
                   controls on the left scroll. ── */}
            <div className="ife-preview" style={{ position: 'sticky', top: 0, alignSelf: 'start', height: '100vh', display: 'flex', flexDirection: 'column', background: '#e8e8e8', overflow: 'hidden', minWidth: 0 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', padding: '0.55rem 1rem', borderBottom: '1px solid var(--surface-border)', background: 'var(--surface-base)', flexShrink: 0 }}>
                    <Eye size={15} style={{ color: 'var(--text-secondary)' }} />
                    <span style={{ fontWeight: 700, fontSize: '0.8rem', color: 'var(--text-secondary)' }}>Live Preview</span>
                    <span style={{ marginLeft: 'auto', fontSize: '0.72rem', color: 'var(--text-tertiary)', fontWeight: 600 }}>
                        B2B {paper} · {design.orientation} · {wMm} × {hMm} mm
                    </span>
                </div>
                <div style={{ flex: 1, overflow: 'auto', padding: '1.75rem', display: 'flex', justifyContent: 'center', alignItems: 'flex-start' }}>
                    <div style={{ width: Math.round(sheetW * SHEET_SCALE), height: Math.round(sheetH * SHEET_SCALE), flexShrink: 0, background: '#fff', borderRadius: 2, boxShadow: '0 8px 30px rgba(0,0,0,0.28)' }}>
                        <iframe title="Invoice preview" srcDoc={previewHtml}
                            style={{ width: sheetW, height: sheetH, border: 'none', background: '#fff', display: 'block', transform: `scale(${SHEET_SCALE})`, transformOrigin: 'top left' }} />
                    </div>
                </div>
            </div>
        </div>
    );
}
