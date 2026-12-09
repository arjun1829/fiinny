import { useState, useEffect, useMemo } from 'react';
import { Users, Building2, ShoppingBag, Edit2, Trash2, Search, MapPin, Phone, Mail, X, Save, Loader2, KeyRound, AlertCircle, Eye, EyeOff } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { collection, query, where, onSnapshot, updateDoc, getDocs } from 'firebase/firestore';
import { softDelete } from '../utils/softDelete';
import { db } from '../firebase';
import { useAuth } from '../contexts/AuthContext';
import { getTenantCollection, getTenantDoc } from '../utils/tenantPath';
import { logAudit } from '../utils/auditLog';
import { LOCATION_DATA, STATES } from '../utils/locationData';
import { checkContactNumber } from '../utils/phoneValidator';
import { functionUrl } from '../utils/functionsUrl';

interface Retailer {
    id: string;
    name: string;
    number: string;
    email?: string;
    atPost?: string;
    taluka?: string;
    district?: string;
    state?: string;
    country?: string;
    fullAddress?: string;
    gstin?: string;
    licenseNumber?: string;
    portfolioSize?: string;
    outstandingAmount?: number;
    channel?: string;
}

const phoneKey = (v: unknown): string => String(v ?? '').replace(/\D/g, '');

export default function ManageRetailersPage() {
    const { userRole, tenantId, currentUser, userName } = useAuth();
    const { t } = useTranslation();

    const [retailers, setRetailers] = useState<Retailer[]>([]);
    const [salesOrders, setSalesOrders] = useState<any[]>([]);
    const [loading, setLoading] = useState(true);
    const [salesOrdersLoaded, setSalesOrdersLoaded] = useState(false);

    const [activeTab, setActiveTab] = useState<'b2b' | 'pos'>('b2b');
    const [searchTerm, setSearchTerm] = useState('');

    const [editingRetailer, setEditingRetailer] = useState<Retailer | null>(null);
    const [isModalOpen, setIsModalOpen] = useState(false);
    const [isSaving, setIsSaving] = useState(false);
    const [numberError, setNumberError] = useState<string | null>(null);

    // Invited portal users — keyed by linkedId (= retailer doc id)
    const [invitedUsersMap, setInvitedUsersMap] = useState<Map<string, { uid: string; name: string; email: string }>>(new Map());

    // Reset-password modal state
    const [resetPwdFor, setResetPwdFor] = useState<{ uid: string; name: string; email: string } | null>(null);
    const [resetPwd, setResetPwd] = useState('');
    const [resetPwdConfirm, setResetPwdConfirm] = useState('');
    const [resetPwdVisible, setResetPwdVisible] = useState(false);
    const [resetPwdLoading, setResetPwdLoading] = useState(false);
    const [resetPwdError, setResetPwdError] = useState('');

    const [formData, setFormData] = useState({
        name: '',
        number: '',
        email: '',
        country: 'India',
        state: 'Maharashtra',
        district: '',
        taluka: '',
        atPost: '',
        fullAddress: '',
        gstin: '',
        licenseNumber: '',
        portfolioSize: ''
    });

    useEffect(() => {
        if (!tenantId) return;
        const q = query(getTenantCollection(db, tenantId, 'retailers'));
        const unsubscribe = onSnapshot(q, (snapshot) => {
            const data = snapshot.docs
                .map(doc => ({ id: doc.id, ...doc.data() }))
                .filter((r: any) => !r.deleted) as Retailer[];
            setRetailers(data);
            setLoading(false);
        });
        return () => unsubscribe();
    }, [tenantId]);

    // Load sales orders once — used only for POS outstanding calculation.
    // `returnTotal` on each order accumulates completed return amounts, so
    // subtracting it from (total − paid) gives the correct net outstanding.
    useEffect(() => {
        if (!tenantId) return;
        getDocs(getTenantCollection(db, tenantId, 'salesOrders'))
            .then(snap => {
                setSalesOrders(snap.docs.map(d => d.data()));
                setSalesOrdersLoaded(true);
            })
            .catch(err => { console.error('ManageRetailersPage: salesOrders fetch error', err); setSalesOrdersLoaded(true); });
    }, [tenantId]);

    // Keep invited retailer portal accounts in sync so the Password button
    // always reflects current access state without a full page reload.
    useEffect(() => {
        if (!tenantId) return;
        const q = query(
            collection(db, 'users'),
            where('tenantId', '==', tenantId),
            where('role', '==', 'retailer'),
        );
        const unsub = onSnapshot(q, snap => {
            const m = new Map<string, { uid: string; name: string; email: string }>();
            snap.docs.forEach(d => {
                const data = d.data();
                if (data.linkedId) m.set(data.linkedId, { uid: d.id, name: data.name || '', email: data.email || '' });
            });
            setInvitedUsersMap(m);
        });
        return () => unsub();
    }, [tenantId]);

    const b2bRetailers = useMemo(() => retailers.filter(r => r.channel !== 'pos'), [retailers]);
    const posCustomers = useMemo(() => retailers.filter(r => r.channel === 'pos'), [retailers]);

    // Per-POS-customer outstanding: sum of (bill total − paid − completed returns).
    // Returns are stored as returnTotal on the original salesOrder (additive sum
    // of all completed returns for that bill) — no separate collection query needed.
    const posOutstandingMap = useMemo(() => {
        const map = new Map<string, number>();
        for (const c of posCustomers) {
            const nk = (c.name || '').trim().toLowerCase();
            const pd = phoneKey(c.number);
            const bills = salesOrders.filter(o => {
                if (o.invoiceType === 'B2B_GST' || o.deleted) return false;
                if (String(o.status ?? '').toLowerCase() === 'cancelled') return false;
                const oName = String(o.customerName ?? o.retailerName ?? '').trim().toLowerCase();
                const oPhone = phoneKey(o.customerPhone ?? o.phoneNumber);
                return nk ? oName === nk : (pd ? oPhone.slice(-10) === pd.slice(-10) : false);
            });
            let outstanding = 0;
            for (const o of bills) {
                const total = Number(o.grandTotal ?? o.netAmount ?? o.totalAmount ?? o.amount ?? 0);
                const rawPaid = o.amountPaid ?? o.paidAmount;
                const paid = rawPaid != null
                    ? Number(rawPaid) || 0
                    : (String(o.paymentStatus ?? '').toLowerCase() === 'paid' ? total : 0);
                const returned = Number(o.returnTotal) || 0;
                outstanding += Math.max(0, total - paid - returned);
            }
            map.set(c.id, outstanding);
        }
        return map;
    }, [posCustomers, salesOrders]);

    const openResetPwd = (retailer: Retailer) => {
        const invited = invitedUsersMap.get(retailer.id);
        if (!invited) return;
        setResetPwdFor(invited);
        setResetPwd('');
        setResetPwdConfirm('');
        setResetPwdVisible(false);
        setResetPwdError('');
    };

    const closeResetPwd = () => {
        setResetPwdFor(null);
        setResetPwd('');
        setResetPwdConfirm('');
        setResetPwdError('');
    };

    const handleResetPassword = async (e: React.FormEvent) => {
        e.preventDefault();
        if (!resetPwdFor || !currentUser) return;
        setResetPwdError('');
        if (resetPwd.length < 6) { setResetPwdError(t('admin.password_min_length')); return; }
        if (resetPwd !== resetPwdConfirm) { setResetPwdError(t('admin.password_mismatch')); return; }
        setResetPwdLoading(true);
        try {
            const idToken = await currentUser.getIdToken();
            const endpoint = import.meta.env.VITE_USE_EMULATOR === 'true'
                ? functionUrl('resetTenantUserPassword')
                : '/api/users/reset-password';
            const res = await fetch(endpoint, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${idToken}` },
                body: JSON.stringify({ targetUid: resetPwdFor.uid, newPassword: resetPwd }),
            });
            const json = await res.json().catch(() => ({}));
            if (!res.ok) throw new Error(json.error ?? `Request failed (${res.status})`);
            if (tenantId && currentUser) {
                logAudit({ db, tenantId, userId: currentUser.uid, userName: userName || currentUser.email || 'Admin', userRole: userRole || 'admin', module: 'Manage Retailers (B2B)', action: 'Update', entityName: resetPwdFor.name || resetPwdFor.email, entityId: resetPwdFor.uid, remarks: 'Retailer portal password reset' });
            }
            alert(t('admin.reset_password_success'));
            closeResetPwd();
        } catch (err: any) {
            setResetPwdError(err?.message || t('admin.reset_password_error'));
        } finally {
            setResetPwdLoading(false);
        }
    };

    const handleEditClick = (retailer: Retailer) => {
        setEditingRetailer(retailer);
        setFormData({
            name: retailer.name || '',
            number: retailer.number || '',
            email: retailer.email || '',
            country: retailer.country || 'India',
            state: retailer.state || 'Maharashtra',
            district: retailer.district || '',
            taluka: retailer.taluka || '',
            atPost: retailer.atPost || '',
            fullAddress: retailer.fullAddress || '',
            gstin: retailer.gstin || '',
            licenseNumber: retailer.licenseNumber || '',
            portfolioSize: retailer.portfolioSize || 'Small'
        });
        setNumberError(null);
        setIsModalOpen(true);
    };

    const handleSave = async (e: React.FormEvent) => {
        e.preventDefault();
        if (!editingRetailer) return;
        const numberCheck = checkContactNumber(formData.number);
        if (!numberCheck.valid) {
            setNumberError(numberCheck.error || 'Enter a valid contact number');
            return;
        }
        setNumberError(null);
        setIsSaving(true);
        try {
            const docRef = getTenantDoc(db, tenantId!, 'retailers', editingRetailer.id);
            const before = { name: editingRetailer.name, number: editingRetailer.number, district: editingRetailer.district };
            const after  = { name: formData.name, number: formData.number, district: formData.district };

            const updatePayload: Record<string, any> = {
                name: formData.name,
                number: formData.number,
                email: formData.email,
                country: formData.country,
                state: formData.state,
                district: formData.district,
                taluka: formData.taluka,
                atPost: formData.atPost,
                fullAddress: formData.fullAddress,
                location: `${formData.atPost}, ${formData.taluka}, ${formData.district}`,
            };
            if (editingRetailer.channel !== 'pos') {
                updatePayload.gstin = formData.gstin;
                updatePayload.licenseNumber = formData.licenseNumber;
                updatePayload.portfolioSize = formData.portfolioSize;
            }

            await updateDoc(docRef, updatePayload);
            const module = editingRetailer.channel === 'pos' ? 'Manage Customers (POS)' : 'Manage Retailers (B2B)';
            logAudit({ db, tenantId: tenantId!, userId: currentUser?.uid || '', userName: userName || currentUser?.email || 'Unknown', userRole: userRole || 'unknown', module, action: 'Update', entityName: formData.name, entityId: editingRetailer.id, description: 'Profile updated', before, after });
            setIsModalOpen(false);
            setEditingRetailer(null);
            alert(t('manage_retailers.update_success'));
        } catch (error) {
            console.error('Error updating:', error);
            alert(t('manage_retailers.update_error'));
        } finally {
            setIsSaving(false);
        }
    };

    const handleDelete = async (id: string, channel?: string) => {
        if (!tenantId || !window.confirm(t('manage_retailers.delete_confirm'))) return;
        const record = retailers.find(r => r.id === id);
        try {
            await softDelete({
                db, tenantId,
                collectionName: 'retailers',
                docId: id,
                userId: currentUser?.uid || '',
                userName: userName || currentUser?.email || 'Unknown',
                userRole: userRole || 'unknown',
                module: channel === 'pos' ? 'Manage Customers (POS)' : 'Manage Retailers (B2B)',
                entityName: record?.name || id,
            });
        } catch (error) {
            console.error('Error deleting:', error);
            alert(t('manage_retailers.delete_error'));
        }
    };

    const q = searchTerm.toLowerCase();
    const filteredB2B = b2bRetailers.filter(r =>
        (r.name ?? '').toLowerCase().includes(q) ||
        (r.district ?? '').toLowerCase().includes(q) ||
        (r.number ?? '').toLowerCase().includes(q) ||
        (r.email ?? '').toLowerCase().includes(q)
    );
    const filteredPOS = posCustomers.filter(r =>
        (r.name ?? '').toLowerCase().includes(q) ||
        (r.district ?? '').toLowerCase().includes(q) ||
        (r.number ?? '').toLowerCase().includes(q) ||
        (r.email ?? '').toLowerCase().includes(q)
    );

    if (userRole !== 'admin') {
        return <div style={{ textAlign: 'center', padding: '4rem', color: 'var(--text-secondary)' }}>{t('manage_retailers.unauthorized')}</div>;
    }

    if (loading) {
        return (
            <div style={{ textAlign: 'center', padding: '4rem', color: 'var(--text-secondary)' }}>
                <Loader2 className="animate-spin" style={{ margin: '0 auto', marginBottom: '1rem' }} />
                {t('manage_retailers.loading_retailers')}
            </div>
        );
    }

    const isEditingPOS = editingRetailer?.channel === 'pos';

    const tabBtn = (tab: 'b2b' | 'pos', Icon: React.ElementType, label: string, count: number) => (
        <button
            onClick={() => { setActiveTab(tab); setSearchTerm(''); }}
            style={{
                display: 'flex', alignItems: 'center', gap: '0.4rem',
                padding: '0.65rem 1.1rem', background: 'transparent', border: 'none',
                borderBottom: activeTab === tab ? '2px solid var(--primary-light)' : '2px solid transparent',
                marginBottom: '-2px',
                color: activeTab === tab ? 'var(--primary-light)' : 'var(--text-tertiary)',
                fontWeight: activeTab === tab ? 700 : 400,
                fontSize: '0.875rem', cursor: 'pointer', fontFamily: 'inherit', whiteSpace: 'nowrap',
                transition: 'color 0.15s ease, border-color 0.15s ease',
            }}
        >
            <Icon size={15} style={{ opacity: activeTab === tab ? 1 : 0.6 }} />
            {label}
            <span style={{ padding: '1px 7px', borderRadius: '20px', background: 'var(--surface-raised)', fontSize: '0.72rem', fontWeight: 700, color: 'var(--text-secondary)', marginLeft: '0.2rem' }}>
                {count}
            </span>
        </button>
    );

    return (
        <div className="animate-fade-in" style={{ maxWidth: '1200px', margin: '0 auto' }}>

            {/* Header */}
            <div style={{ marginBottom: '1.5rem', display: 'flex', justifyContent: 'space-between', alignItems: 'flex-end', flexWrap: 'wrap', gap: '1rem' }}>
                <div>
                    <h1 className="primary-gradient-text" style={{ fontSize: '2rem', display: 'flex', alignItems: 'center', gap: '0.75rem' }}>
                        <Users size={32} /> Manage Retailers & Customers
                    </h1>
                    <p style={{ color: 'var(--text-secondary)' }}>View and manage your B2B Worklist retailers and B2C POS customers in one place.</p>
                </div>
                <div style={{ position: 'relative', minWidth: '340px' }}>
                    <Search size={18} style={{ position: 'absolute', left: '1rem', top: '50%', transform: 'translateY(-50%)', color: 'var(--text-tertiary)' }} />
                    <input
                        type="text"
                        placeholder="Search by name, district or number..."
                        className="input-field"
                        style={{ paddingLeft: '3rem' }}
                        value={searchTerm}
                        onChange={e => setSearchTerm(e.target.value)}
                    />
                </div>
            </div>

            {/* Tabs */}
            <div style={{ display: 'flex', gap: '0.25rem', borderBottom: '2px solid var(--surface-border)', marginBottom: '1.5rem' }}>
                {tabBtn('b2b', Building2, 'Retailers (B2B)', b2bRetailers.length)}
                {tabBtn('pos', ShoppingBag, 'Customers (POS)', posCustomers.length)}
            </div>

            {/* ── B2B Tab ── */}
            {activeTab === 'b2b' && (
                filteredB2B.length === 0 ? (
                    <div className="glass-panel" style={{ textAlign: 'center', padding: '3rem 2rem' }}>
                        <Building2 size={48} color="var(--surface-border)" style={{ margin: '0 auto 1rem', display: 'block' }} />
                        <h3 style={{ color: 'var(--text-secondary)' }}>{b2bRetailers.length === 0 ? 'No B2B retailers yet' : 'No results'}</h3>
                        <p style={{ color: 'var(--text-tertiary)', margin: 0 }}>
                            {b2bRetailers.length === 0
                                ? 'B2B retailers are added through the Worklist when creating Sales Orders.'
                                : 'No retailers match the current search.'}
                        </p>
                    </div>
                ) : (
                    <div className="glass-panel" style={{ overflowX: 'auto' }}>
                        <table style={{ width: '100%', borderCollapse: 'collapse', textAlign: 'left' }}>
                            <thead>
                                <tr style={{ borderBottom: '1px solid var(--surface-border)', color: 'var(--text-secondary)' }}>
                                    <th style={{ padding: '1rem', fontWeight: 600 }}>{t('manage_retailers.table_retailer_name')}</th>
                                    <th style={{ padding: '1rem', fontWeight: 600 }}>{t('manage_retailers.table_contact_info')}</th>
                                    <th style={{ padding: '1rem', fontWeight: 600 }}>{t('manage_retailers.table_location')}</th>
                                    <th style={{ padding: '1rem', fontWeight: 600, textAlign: 'right' }}>{t('dashboard.outstanding')}</th>
                                    <th style={{ padding: '1rem', fontWeight: 600, textAlign: 'center' }}>{t('common.actions')}</th>
                                </tr>
                            </thead>
                            <tbody>
                                {filteredB2B.map((retailer, i) => (
                                    <tr
                                        key={retailer.id}
                                        className={`animate-fade-in delay-${(i % 5)}00`}
                                        style={{ borderBottom: '1px solid var(--surface-border)', transition: 'background-color 0.2s', animationFillMode: 'forwards' }}
                                        onMouseOver={e => e.currentTarget.style.backgroundColor = 'var(--surface-raised)'}
                                        onMouseOut={e => e.currentTarget.style.backgroundColor = 'transparent'}
                                    >
                                        <td style={{ padding: '1rem', fontWeight: 600, color: 'var(--text-primary)' }}>
                                            {retailer.name}
                                            {retailer.portfolioSize && (
                                                <div style={{ fontSize: '0.75rem', color: 'var(--text-tertiary)', fontWeight: 400 }}>
                                                    {t('manage_retailers.retailer_type', { type: retailer.portfolioSize === 'Big' ? t('dashboard.portfolio_big') : retailer.portfolioSize === 'Medium' ? t('dashboard.portfolio_medium') : t('dashboard.portfolio_small') })}
                                                </div>
                                            )}
                                        </td>
                                        <td style={{ padding: '1rem' }}>
                                            <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', color: 'var(--text-secondary)', fontSize: '0.875rem' }}><Phone size={14} /> {retailer.number}</div>
                                            {retailer.email && (
                                                <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', color: 'var(--text-tertiary)', fontSize: '0.75rem' }}><Mail size={12} /> {retailer.email}</div>
                                            )}
                                        </td>
                                        <td style={{ padding: '1rem' }}>
                                            <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', color: 'var(--text-secondary)', fontSize: '0.875rem' }}><MapPin size={14} /> {retailer.taluka}, {retailer.district}</div>
                                            <div style={{ fontSize: '0.75rem', color: 'var(--text-tertiary)', marginLeft: '1.4rem' }}>{retailer.atPost}</div>
                                        </td>
                                        <td style={{ padding: '1rem', textAlign: 'right', fontWeight: 700, color: (retailer.outstandingAmount || 0) > 0 ? 'var(--danger)' : 'var(--primary-light)' }}>
                                            ₹{(retailer.outstandingAmount || 0).toLocaleString()}
                                        </td>
                                        <td style={{ padding: '1rem', textAlign: 'center' }}>
                                            <div style={{ display: 'flex', gap: '0.5rem', justifyContent: 'center' }}>
                                                <button onClick={() => handleEditClick(retailer)} className="btn btn-secondary" style={{ padding: '0.4rem' }} title={t('manage_retailers.edit_details')}><Edit2 size={14} /></button>
                                                {invitedUsersMap.has(retailer.id) && (
                                                    <button onClick={() => openResetPwd(retailer)} className="btn btn-secondary" style={{ padding: '0.4rem 0.6rem', fontSize: '0.78rem', display: 'flex', alignItems: 'center', gap: '0.3rem' }} title="Reset portal password">
                                                        <KeyRound size={13} />
                                                    </button>
                                                )}
                                                <button onClick={() => handleDelete(retailer.id, retailer.channel)} className="btn" style={{ padding: '0.4rem', background: 'hsla(0, 84%, 60%, 0.1)', color: 'var(--danger)', border: '1px solid hsla(0, 84%, 60%, 0.2)' }} title={t('manage_retailers.delete_retailer')}><Trash2 size={14} /></button>
                                            </div>
                                        </td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </div>
                )
            )}

            {/* ── POS Tab ── */}
            {activeTab === 'pos' && (
                filteredPOS.length === 0 ? (
                    <div className="glass-panel" style={{ textAlign: 'center', padding: '3rem 2rem' }}>
                        <ShoppingBag size={48} color="var(--surface-border)" style={{ margin: '0 auto 1rem', display: 'block' }} />
                        <h3 style={{ color: 'var(--text-secondary)' }}>{posCustomers.length === 0 ? 'No POS customers yet' : 'No results'}</h3>
                        <p style={{ color: 'var(--text-tertiary)', margin: 0 }}>
                            {posCustomers.length === 0
                                ? 'Customer records are created automatically when a POS bill is saved with a phone number.'
                                : 'No customers match the current search.'}
                        </p>
                    </div>
                ) : (
                    <div className="glass-panel" style={{ overflowX: 'auto' }}>
                        <table style={{ width: '100%', borderCollapse: 'collapse', textAlign: 'left' }}>
                            <thead>
                                <tr style={{ borderBottom: '1px solid var(--surface-border)', color: 'var(--text-secondary)' }}>
                                    <th style={{ padding: '1rem', fontWeight: 600 }}>Customer Name</th>
                                    <th style={{ padding: '1rem', fontWeight: 600 }}>{t('manage_retailers.table_contact_info')}</th>
                                    <th style={{ padding: '1rem', fontWeight: 600 }}>{t('manage_retailers.table_location')}</th>
                                    <th style={{ padding: '1rem', fontWeight: 600, textAlign: 'right' }}>{t('dashboard.outstanding')}</th>
                                    <th style={{ padding: '1rem', fontWeight: 600, textAlign: 'center' }}>{t('common.actions')}</th>
                                </tr>
                            </thead>
                            <tbody>
                                {filteredPOS.map((customer, i) => {
                                    const outstanding = salesOrdersLoaded ? (posOutstandingMap.get(customer.id) ?? 0) : null;
                                    return (
                                        <tr
                                            key={customer.id}
                                            className={`animate-fade-in delay-${(i % 5)}00`}
                                            style={{ borderBottom: '1px solid var(--surface-border)', transition: 'background-color 0.2s', animationFillMode: 'forwards' }}
                                            onMouseOver={e => e.currentTarget.style.backgroundColor = 'var(--surface-raised)'}
                                            onMouseOut={e => e.currentTarget.style.backgroundColor = 'transparent'}
                                        >
                                            <td style={{ padding: '1rem', fontWeight: 600, color: 'var(--text-primary)' }}>
                                                {customer.name || '—'}
                                                <div style={{ fontSize: '0.75rem', color: 'var(--text-tertiary)', fontWeight: 400 }}>POS Customer</div>
                                            </td>
                                            <td style={{ padding: '1rem' }}>
                                                <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', color: 'var(--text-secondary)', fontSize: '0.875rem' }}><Phone size={14} /> {customer.number || '—'}</div>
                                                {customer.email && (
                                                    <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', color: 'var(--text-tertiary)', fontSize: '0.75rem' }}><Mail size={12} /> {customer.email}</div>
                                                )}
                                            </td>
                                            <td style={{ padding: '1rem' }}>
                                                <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', color: 'var(--text-secondary)', fontSize: '0.875rem' }}>
                                                    <MapPin size={14} />
                                                    {[customer.taluka, customer.district].filter(Boolean).join(', ') || '—'}
                                                </div>
                                                {customer.atPost && <div style={{ fontSize: '0.75rem', color: 'var(--text-tertiary)', marginLeft: '1.4rem' }}>{customer.atPost}</div>}
                                            </td>
                                            <td style={{ padding: '1rem', textAlign: 'right', fontWeight: 700, color: (outstanding ?? 0) > 0 ? 'var(--danger)' : 'var(--primary-light)' }}>
                                                {outstanding === null
                                                    ? <span style={{ color: 'var(--text-tertiary)', fontWeight: 400, fontSize: '0.8rem' }}>Loading…</span>
                                                    : `₹${outstanding.toLocaleString()}`
                                                }
                                            </td>
                                            <td style={{ padding: '1rem', textAlign: 'center' }}>
                                                <div style={{ display: 'flex', gap: '0.5rem', justifyContent: 'center' }}>
                                                    <button onClick={() => handleEditClick(customer)} className="btn btn-secondary" style={{ padding: '0.4rem' }} title="Edit Details"><Edit2 size={14} /></button>
                                                    <button onClick={() => handleDelete(customer.id, customer.channel)} className="btn" style={{ padding: '0.4rem', background: 'hsla(0, 84%, 60%, 0.1)', color: 'var(--danger)', border: '1px solid hsla(0, 84%, 60%, 0.2)' }} title="Delete Customer"><Trash2 size={14} /></button>
                                                </div>
                                            </td>
                                        </tr>
                                    );
                                })}
                            </tbody>
                        </table>
                    </div>
                )
            )}

            {/* ── Reset Password Modal ── */}
            {resetPwdFor && (
                <div style={{ position: 'fixed', top: 0, left: 0, right: 0, bottom: 0, background: 'rgba(0,0,0,0.7)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 1001, backdropFilter: 'blur(4px)' }}>
                    <div className="glass-panel" style={{ width: '100%', maxWidth: '440px', padding: '2rem', position: 'relative' }}>
                        <button onClick={closeResetPwd} style={{ position: 'absolute', top: '1rem', right: '1rem', background: 'transparent', border: 'none', color: 'var(--text-tertiary)', cursor: 'pointer' }}><X size={24} /></button>
                        <h2 style={{ marginBottom: '0.25rem', display: 'flex', alignItems: 'center', gap: '0.5rem', fontSize: '1.2rem' }}>
                            <KeyRound size={22} color="var(--primary-light)" /> {t('admin.reset_password')}
                        </h2>
                        <p style={{ color: 'var(--text-secondary)', fontSize: '0.85rem', marginBottom: '1.5rem' }}>
                            Retailer portal account: <strong>{resetPwdFor.email}</strong>
                        </p>

                        {resetPwdError && (
                            <div style={{ display: 'flex', gap: '0.5rem', padding: '0.65rem 0.9rem', background: 'hsla(0, 84%, 60%, 0.08)', color: 'var(--danger)', borderRadius: '8px', marginBottom: '1.25rem', fontSize: '0.85rem', border: '1px solid hsla(0, 84%, 60%, 0.2)', alignItems: 'flex-start' }}>
                                <AlertCircle size={15} style={{ flexShrink: 0, marginTop: '1px' }} /><span>{resetPwdError}</span>
                            </div>
                        )}

                        <form onSubmit={handleResetPassword} style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
                            <div className="input-group" style={{ marginBottom: 0 }}>
                                <label>{t('admin.new_password')}</label>
                                <div style={{ position: 'relative' }}>
                                    <input
                                        required type={resetPwdVisible ? 'text' : 'password'} minLength={6}
                                        autoComplete="new-password" className="input-field"
                                        style={{ paddingRight: '2.75rem' }}
                                        placeholder="••••••••" value={resetPwd}
                                        onChange={e => setResetPwd(e.target.value)}
                                    />
                                    <button type="button" onClick={() => setResetPwdVisible(p => !p)} style={{ position: 'absolute', right: '0.75rem', top: '50%', transform: 'translateY(-50%)', background: 'none', border: 'none', cursor: 'pointer', color: 'var(--text-tertiary)', padding: 0, display: 'flex', alignItems: 'center' }}>
                                        {resetPwdVisible ? <EyeOff size={17} /> : <Eye size={17} />}
                                    </button>
                                </div>
                            </div>
                            <div className="input-group" style={{ marginBottom: 0 }}>
                                <label>{t('admin.confirm_password')}</label>
                                <input
                                    required type="password" minLength={6}
                                    autoComplete="new-password" className="input-field"
                                    placeholder="••••••••" value={resetPwdConfirm}
                                    onChange={e => setResetPwdConfirm(e.target.value)}
                                />
                            </div>
                            <div style={{ display: 'flex', gap: '0.75rem', marginTop: '0.5rem' }}>
                                <button type="button" onClick={closeResetPwd} className="btn btn-secondary" style={{ flex: 1 }}>{t('admin.cancel')}</button>
                                <button type="submit" className="btn btn-primary" disabled={resetPwdLoading} style={{ flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '0.5rem' }}>
                                    {resetPwdLoading ? <Loader2 size={16} className="animate-spin" /> : <><KeyRound size={15} /> {t('admin.reset_password_button')}</>}
                                </button>
                            </div>
                        </form>
                    </div>
                </div>
            )}

            {/* ── Edit Modal ── */}
            {isModalOpen && (
                <div style={{ position: 'fixed', top: 0, left: 0, right: 0, bottom: 0, background: 'rgba(0,0,0,0.7)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 1000, backdropFilter: 'blur(4px)' }}>
                    <div className="glass-panel" style={{ width: '100%', maxWidth: '600px', padding: '2rem', position: 'relative', maxHeight: '90vh', overflowY: 'auto' }}>
                        <button onClick={() => setIsModalOpen(false)} style={{ position: 'absolute', top: '1rem', right: '1rem', background: 'transparent', border: 'none', color: 'var(--text-tertiary)', cursor: 'pointer' }}><X size={24} /></button>
                        <h2 style={{ marginBottom: '1.5rem', display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                            <Edit2 size={24} color="var(--primary-light)" />
                            {isEditingPOS ? 'Edit Customer Details' : t('manage_retailers.edit_details_title')}
                        </h2>

                        <form onSubmit={handleSave} style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '1.25rem' }}>
                            <div style={{ gridColumn: 'span 2' }}>
                                <label className="input-label">{t('onboarding.business_name')}</label>
                                <input required className="input-field" value={formData.name} onChange={e => setFormData({ ...formData, name: e.target.value })} />
                            </div>

                            <div>
                                <label className="input-label">{t('onboarding.contact_number')}</label>
                                <input
                                    required
                                    className="input-field"
                                    value={formData.number}
                                    onChange={e => { setFormData({ ...formData, number: e.target.value }); if (numberError) setNumberError(null); }}
                                    aria-invalid={!!numberError}
                                />
                                {numberError && (
                                    <span style={{ color: 'var(--danger)', fontSize: '0.8rem', marginTop: '0.25rem', display: 'block' }}>{numberError}</span>
                                )}
                            </div>
                            <div>
                                <label className="input-label">{t('auth.email')}</label>
                                <input className="input-field" value={formData.email} onChange={e => setFormData({ ...formData, email: e.target.value })} />
                            </div>

                            <div>
                                <label className="input-label">{t('onboarding.country')}</label>
                                <input readOnly className="input-field" value={formData.country} style={{ opacity: 0.6, cursor: 'not-allowed' }} />
                            </div>
                            <div>
                                <label className="input-label">{t('onboarding.state')}</label>
                                <select
                                    className="input-field"
                                    value={formData.state}
                                    onChange={e => setFormData({ ...formData, state: e.target.value, district: '' })}
                                    style={{ cursor: 'pointer', appearance: 'auto' }}
                                >
                                    <option value="">{t('onboarding.select_state')}</option>
                                    {STATES.map(s => <option key={s} value={s}>{s}</option>)}
                                </select>
                            </div>

                            <div>
                                <label className="input-label">{t('onboarding.district')}</label>
                                <select
                                    className="input-field"
                                    value={formData.district}
                                    onChange={e => setFormData({ ...formData, district: e.target.value })}
                                    style={{ cursor: 'pointer', appearance: 'auto' }}
                                >
                                    <option value="">{t('onboarding.select_district')}</option>
                                    {(LOCATION_DATA[formData.state] ?? []).map(d => <option key={d} value={d}>{d}</option>)}
                                </select>
                            </div>
                            <div>
                                <label className="input-label">{t('onboarding.taluka')}</label>
                                <input className="input-field" value={formData.taluka} onChange={e => setFormData({ ...formData, taluka: e.target.value })} />
                            </div>

                            <div>
                                <label className="input-label">{t('onboarding.village')}</label>
                                <input className="input-field" value={formData.atPost} onChange={e => setFormData({ ...formData, atPost: e.target.value })} />
                            </div>

                            <div style={{ gridColumn: 'span 2' }}>
                                <label className="input-label">{t('onboarding.full_address')}</label>
                                <textarea
                                    className="input-field"
                                    placeholder={t('onboarding.placeholder_full_address')}
                                    value={formData.fullAddress}
                                    onChange={e => setFormData({ ...formData, fullAddress: e.target.value })}
                                    rows={2}
                                    style={{ resize: 'vertical' }}
                                />
                            </div>

                            {/* B2B-only fields */}
                            {!isEditingPOS && (
                                <>
                                    <div>
                                        <label className="input-label">{t('onboarding.gstin_optional')}</label>
                                        <input className="input-field" value={formData.gstin} onChange={e => setFormData({ ...formData, gstin: e.target.value })} />
                                    </div>
                                    <div>
                                        <label className="input-label">{t('onboarding.license_number_optional')}</label>
                                        <input className="input-field" value={formData.licenseNumber} onChange={e => setFormData({ ...formData, licenseNumber: e.target.value })} />
                                    </div>
                                    <div style={{ gridColumn: 'span 2' }}>
                                        <label className="input-label">{t('onboarding.portfolio_size')}</label>
                                        <select className="input-field" value={formData.portfolioSize} onChange={e => setFormData({ ...formData, portfolioSize: e.target.value })}>
                                            <option value="Small">{t('manage_retailers.retailer_type_small')}</option>
                                            <option value="Medium">{t('manage_retailers.retailer_type_medium')}</option>
                                            <option value="Big">{t('manage_retailers.retailer_type_big')}</option>
                                        </select>
                                    </div>
                                </>
                            )}

                            <div style={{ gridColumn: 'span 2', marginTop: '1rem' }}>
                                <button type="submit" className="btn btn-primary" disabled={isSaving} style={{ width: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '0.5rem' }}>
                                    {isSaving ? <Loader2 className="animate-spin" size={18} /> : <Save size={18} />}
                                    {isEditingPOS ? 'Update Customer' : t('manage_retailers.update_retailer')}
                                </button>
                            </div>
                        </form>
                    </div>
                </div>
            )}
        </div>
    );
}
