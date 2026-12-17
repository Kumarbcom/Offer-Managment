import React, { useEffect, useMemo, useState } from 'react';
import { supabase } from '../supabaseClient';
import { mapFromSupabase, getProductsByIds, getProductsByPartNos } from '../supabase';
import type { Quotation, Customer, SalesPerson, Product } from '../types';
import { QuotationPrintView } from './QuotationPrintView';
import { QuotationPrintViewDiscounted } from './QuotationPrintViewDiscounted';
import { QuotationPrintViewWithAirFreight } from './QuotationPrintViewWithAirFreight';
import { QuotationDiffModal } from './QuotationDiffModal';
import { DEFAULT_LOGO_BASE64, getPublicAppBaseUrl } from '../constants';
import { idbGet } from '../utils/idbStorage';
import { calculateQuotationTotals } from '../utils/calc';
import {
    computeQuotationDisplayGroups,
    applySelectionCodesToQuotation,
    buildSelectionQueryParam,
} from '../utils/alternateParts';

interface PublicPdfViewerProps {
    quotationId: number;
    format: string | null;
    cachedQuotations?: Quotation[] | null;
    cachedCustomers?: Customer[] | null;
    cachedSalesPersons?: SalesPerson[] | null;
}

export const PublicPdfViewer: React.FC<PublicPdfViewerProps> = ({
    quotationId,
    format,
    cachedQuotations,
    cachedCustomers,
    cachedSalesPersons,
}) => {
    const [mode, setMode] = useState<string>(format || 'standard');
    const [quotation, setQuotation] = useState<Quotation | null>(null);
    const [selParam, setSelParam] = useState<string>(() => new URLSearchParams(window.location.search).get('sel') || '');
    const [copiedSelectionLink, setCopiedSelectionLink] = useState(false);

    const effectiveQuotation = useMemo(
        () => (quotation ? applySelectionCodesToQuotation(quotation, selParam) : null),
        [quotation, selParam]
    );
    const displayGroups = useMemo(
        () => computeQuotationDisplayGroups(effectiveQuotation?.details || []),
        [effectiveQuotation]
    );
    const liveTotals = useMemo(
        () => (effectiveQuotation ? calculateQuotationTotals(effectiveQuotation) : { baseAmount: 0, airFreightAmount: 0, subtotal: 0, gstAmount: 0, grandTotal: 0 }),
        [effectiveQuotation]
    );
    const [customer, setCustomer] = useState<Customer | null>(null);
    const [salesPerson, setSalesPerson] = useState<SalesPerson | null>(null);
    const [allQuotations, setAllQuotations] = useState<Quotation[]>([]);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState<string | null>(null);

    // Keep mode in sync if format prop changes
    useEffect(() => {
        if (format) setMode(format);
    }, [format]);

    useEffect(() => {
        let isMounted = true;

        const hydrateAndFetch = async () => {
            // STEP 1: FAST HYDRATION (Instant 0ms from Props or <20ms from IndexedDB)
            let initialQ: Quotation | null = null;
            let initialCust: Customer | null = null;
            let initialSp: SalesPerson | null = null;
            let initialAllQ: Quotation[] = [];

            // A) Check props passed from App
            if (cachedQuotations && cachedQuotations.length > 0) {
                const found = cachedQuotations.find(q => q.id === quotationId);
                if (found) {
                    initialQ = found;
                    initialAllQ = cachedQuotations;
                    if (cachedCustomers && found.customerId) {
                        initialCust = cachedCustomers.find(c => c.id === found.customerId) || null;
                    }
                    if (cachedSalesPersons && found.salesPersonId) {
                        initialSp = cachedSalesPersons.find(sp => sp.id === found.salesPersonId) || null;
                    }
                }
            }

            // B) If not found in props, check browser IndexedDB cache
            if (!initialQ) {
                try {
                    const idbQ = await idbGet<Quotation[]>('cache_quotations');
                    if (idbQ && idbQ.length > 0) {
                        const found = idbQ.find(q => q.id === quotationId);
                        if (found) {
                            initialQ = found;
                            initialAllQ = idbQ;
                            const idbCust = await idbGet<Customer[]>('cache_customers');
                            if (idbCust && found.customerId) {
                                initialCust = idbCust.find(c => c.id === found.customerId) || null;
                            }
                            const idbSp = await idbGet<SalesPerson[]>('cache_salesPersons');
                            if (idbSp && found.salesPersonId) {
                                initialSp = idbSp.find(sp => sp.id === found.salesPersonId) || null;
                            }
                        }
                    }
                } catch (_) {}
            }

            // If found in local cache, render immediately (<20ms)!
            if (initialQ && isMounted) {
                setQuotation(initialQ);
                setAllQuotations(initialAllQ.length > 0 ? initialAllQ : [initialQ]);
                if (initialCust) setCustomer(initialCust);
                if (initialSp) setSalesPerson(initialSp);
                setLoading(false);
            }

            // STEP 2: Background or First-Time Cloud Fetch from Supabase
            try {
                if (!supabase) throw new Error("Supabase client not initialized");

                // Fetch requested Quotation using maybeSingle to prevent PGRST116 crash
                const { data: qData, error: qError } = await supabase
                    .from('quotations')
                    .select('*')
                    .eq('id', quotationId)
                    .maybeSingle();

                if (qError) throw qError;
                if (!qData) {
                    if (initialQ) {
                        return; // Keep showing the locally hydrated quotation
                    }
                    throw new Error(`Quotation #${quotationId} could not be found. Please check the quotation link.`);
                }

                const fetchedQuotation = mapFromSupabase('quotations', qData) as Quotation;

                if (isMounted) {
                    setQuotation(fetchedQuotation);
                    setAllQuotations(prev => (prev.length > 1 ? prev : [fetchedQuotation]));
                    setLoading(false); // Instantly show document to user!
                }

                // In parallel, fetch Customer & SalesPerson
                const fetchCustPromise = fetchedQuotation.customerId
                    ? supabase.from('customers').select('*').eq('id', fetchedQuotation.customerId).maybeSingle()
                    : Promise.resolve({ data: null });

                const fetchSpPromise = fetchedQuotation.salesPersonId
                    ? supabase.from('sales_persons').select('*').eq('id', fetchedQuotation.salesPersonId).maybeSingle()
                    : Promise.resolve({ data: null });

                const [custRes, spRes] = await Promise.all([fetchCustPromise, fetchSpPromise]);

                if (isMounted) {
                    if (custRes.data) {
                        setCustomer(mapFromSupabase('customers', custRes.data) as Customer);
                    }
                    if (spRes.data) {
                        setSalesPerson(mapFromSupabase('salesPersons', spRes.data) as SalesPerson);
                    }
                }

                // Non-blocking product image enrichment in background
                if (fetchedQuotation.details && fetchedQuotation.details.length > 0) {
                    const missingImages = fetchedQuotation.details.some(d => !d.imageUrl);
                    if (missingImages) {
                        const pIds = fetchedQuotation.details.map(d => d.productId).filter((id): id is number => typeof id === 'number' && id > 0);
                        const pNos = fetchedQuotation.details.map(d => d.partNo).filter((p): p is string => Boolean(p && p.trim()));
                        
                        Promise.all([
                            pIds.length > 0 ? getProductsByIds(pIds) : Promise.resolve([]),
                            pNos.length > 0 ? getProductsByPartNos(pNos) : Promise.resolve([])
                        ]).then(([byId, byPart]) => {
                            if (!isMounted) return;
                            const combined = [...byId, ...byPart];
                            const prodMap = new Map<number, Product>();
                            const partImgMap = new Map<string, string>();
                            for (const p of combined) {
                                if (p.id) prodMap.set(p.id, p);
                                if (p.partNo && p.imageUrl) {
                                    partImgMap.set(p.partNo.trim().toLowerCase(), p.imageUrl);
                                    const unpadded = p.partNo.trim().replace(/^0+/, '');
                                    if (unpadded) partImgMap.set(unpadded.toLowerCase(), p.imageUrl);
                                }
                            }
                            setQuotation(prev => {
                                if (!prev || !prev.details) return prev;
                                const enrichedDetails = prev.details.map(item => {
                                    if (!item.imageUrl) {
                                        const cleanPNo = (item.partNo || '').trim().toLowerCase();
                                        const unpadded = cleanPNo.replace(/^0+/, '');
                                        const matched = (item.productId && prodMap.get(item.productId)?.imageUrl) ||
                                                        (cleanPNo && partImgMap.get(cleanPNo)) ||
                                                        (unpadded && partImgMap.get(unpadded));
                                        if (matched) return { ...item, imageUrl: matched };
                                    }
                                    return item;
                                });
                                return { ...prev, details: enrichedDetails };
                            });
                        }).catch(() => {});
                    }
                }
            } catch (err: any) {
                if (isMounted && !initialQ) {
                    console.error("Error loading quotation document:", err);
                    setError(err.message || "Failed to load quotation.");
                    setLoading(false);
                }
            }
        };

        hydrateAndFetch();

        return () => { isMounted = false; };
    }, [quotationId, cachedQuotations, cachedCustomers, cachedSalesPersons]);

    if (loading) {
        return (
            <div className="min-h-screen flex items-center justify-center bg-gray-100">
                <div className="p-8 bg-white rounded-lg shadow-md text-center space-y-3">
                    <div className="animate-spin w-8 h-8 border-4 border-indigo-600 border-t-transparent rounded-full mx-auto" />
                    <p className="text-sm text-gray-700 font-bold">Loading Quotation Document...</p>
                </div>
            </div>
        );
    }

    if (error || !quotation) {
        return (
            <div className="min-h-screen flex items-center justify-center bg-gray-100 p-4">
                <div className="p-8 bg-white rounded-lg shadow-md border-l-4 border-red-500 max-w-md w-full">
                    <h3 className="text-lg text-red-700 font-bold mb-1">Quotation Not Available</h3>
                    <p className="text-sm text-gray-600 mb-4">{error || "The requested quotation could not be found or has expired."}</p>
                    <a href="/" className="inline-block bg-indigo-600 text-white text-xs font-bold px-4 py-2 rounded shadow hover:bg-indigo-700">
                        Return to Home
                    </a>
                </div>
            </div>
        );
    }

    const effectiveCustomer = customer || {
        id: quotation.customerId || 0,
        name: quotation.contactPerson || 'Customer',
        address: '',
        city: '',
        pincode: '',
        salesPersonId: quotation.salesPersonId,
        discountStructure: { singleCore: 0, multiCore: 0, specialCable: 0, accessories: 0 }
    };

    const effectiveSalesPerson = salesPerson || {
        id: quotation.salesPersonId || 0,
        name: quotation.preparedBy || 'Sales Coordinator',
        email: 'sales@siddhikabel.com',
        mobile: '9620000947'
    };

    return (
        <div className="bg-white min-h-screen pb-10">
            {/* Top Toolbar */}
            <div className="bg-slate-900 text-white p-3 flex justify-between items-center print:hidden mb-4 shadow-md sticky top-0 z-50">
                <div className="flex items-center gap-2">
                    <span className="font-bold text-sm tracking-wide">Siddhi Kabel Corporation</span>
                    {mode === 'comparison' && (
                        <span className="bg-amber-400 text-slate-950 text-[10px] font-black px-2 py-0.5 rounded uppercase">
                            Revision Analysis
                        </span>
                    )}
                </div>
                <div className="flex items-center gap-2">
                    {mode === 'comparison' ? (
                        <button 
                            type="button"
                            onClick={() => {
                                setMode('standard');
                                const selQ = selParam ? `&sel=${encodeURIComponent(selParam)}` : '';
                                window.history.replaceState({}, '', `?view_pdf=${quotation.id}&format=standard${selQ}`);
                            }}
                            className="bg-indigo-600 hover:bg-indigo-500 text-white px-3 py-1.5 rounded text-xs font-bold transition-colors cursor-pointer"
                        >
                            View Standard Offer
                        </button>
                    ) : (
                        (quotation.revisionNumber && quotation.revisionNumber > 0) && (
                            <button 
                                type="button"
                                onClick={() => {
                                    setMode('comparison');
                                    const selQ = selParam ? `&sel=${encodeURIComponent(selParam)}` : '';
                                    window.history.replaceState({}, '', `?view_pdf=${quotation.id}&format=comparison${selQ}`);
                                }}
                                className="bg-amber-500 hover:bg-amber-400 text-slate-950 px-3 py-1.5 rounded text-xs font-bold transition-colors cursor-pointer"
                            >
                                View Revision Variance
                            </button>
                        )
                    )}
                    <button 
                        onClick={() => window.print()}
                        className="bg-emerald-600 hover:bg-emerald-500 text-white px-4 py-1.5 rounded text-xs font-bold transition-colors flex items-center gap-1.5 shadow-sm"
                    >
                        <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M17 17h2a2 2 0 002-2v-4a2 2 0 00-2-2H5a2 2 0 00-2 2v4a2 2 0 002 2h2m2 4h6a2 2 0 002-2v-4a2 2 0 00-2-2H9a2 2 0 00-2 2v4h10z" />
                        </svg>
                        <span>Print / Save PDF</span>
                    </button>
                </div>
            </div>
            
            {/* Interactive Alternate Option Comparison & Customer Selection */}
            {effectiveQuotation && displayGroups.multiOptionGroups.length > 0 && (() => {
                const activeSel = buildSelectionQueryParam(effectiveQuotation.details || []);
                const selQuery = activeSel ? `&sel=${encodeURIComponent(activeSel)}` : '';
                const baseUrl = getPublicAppBaseUrl();
                const customerViewUrl = `${baseUrl}/?view_pdf=${effectiveQuotation.id}&format=${mode}${selQuery}`;
                const salesApplyUrl = `${baseUrl}/?id=${effectiveQuotation.id}${selQuery}`;
                const roundedGrandTotal = Math.round(liveTotals.grandTotal);
                const selectedLinesSummary = displayGroups.multiOptionGroups
                    .map(grp => {
                        const chosen = grp.options.find(o => o.isSelected) || grp.options[0];
                        return `• Option ${chosen.code}: ${chosen.item.partNo || 'N/A'} - ${chosen.item.description}`;
                    })
                    .join('\n');
                const confirmMessage = `Hello ${effectiveSalesPerson.name},\n\nWe have reviewed Quotation #${effectiveQuotation.quotationNo || effectiveQuotation.id} for ${effectiveCustomer.name} and selected the following alternate options:\n\n${selectedLinesSummary}\n\nFinal Selected Offer Value (incl. GST): ₹${roundedGrandTotal.toLocaleString('en-IN')}\n\nCustomer Selection Link: ${customerViewUrl}\nSales Team Apply Link: ${salesApplyUrl}`;

                const handleSelectOption = (groupIndex: number, chosenCode: string) => {
                    const nextCodes = displayGroups.multiOptionGroups
                        .map((grp, idx) => {
                            if (idx === groupIndex) return chosenCode;
                            const activeOpt = grp.options.find(o => o.isSelected) || grp.options[0];
                            return activeOpt.code;
                        })
                        .filter(Boolean)
                        .join(',');
                    setSelParam(nextCodes);
                    const nextSelQ = nextCodes ? `&sel=${encodeURIComponent(nextCodes)}` : '';
                    window.history.replaceState({}, '', `?view_pdf=${effectiveQuotation.id}&format=${mode}${nextSelQ}`);
                };

                return (
                    <div className="max-w-5xl mx-auto px-4 mb-6 print:hidden">
                        <div className="bg-slate-50 border border-indigo-200 rounded-xl shadow-sm overflow-hidden">
                            <div className="bg-gradient-to-r from-indigo-900 via-indigo-800 to-slate-900 text-white px-5 py-3.5 flex flex-wrap items-center justify-between gap-3">
                                <div>
                                    <div className="flex items-center gap-2">
                                        <span className="inline-flex items-center px-2 py-0.5 rounded text-[10px] font-bold uppercase tracking-wider bg-amber-400 text-slate-950">
                                            Alternate Options Available
                                        </span>
                                        <h2 className="text-sm sm:text-base font-bold">Compare Options & Select Alternate Parts</h2>
                                    </div>
                                    <p className="text-xs text-indigo-100 mt-0.5">
                                        Choose your preferred option per line item to update the formal quotation below, then confirm via WhatsApp or Email.
                                    </p>
                                </div>
                                <div className="bg-white/10 border border-white/20 rounded-lg px-3.5 py-2 text-right">
                                    <div className="text-[10px] uppercase tracking-wider text-indigo-200 font-semibold">Selected Offer Value (incl. GST)</div>
                                    <div className="text-lg font-extrabold text-white">₹{roundedGrandTotal.toLocaleString('en-IN')}</div>
                                </div>
                            </div>

                            <div className="p-4 space-y-4">
                                {displayGroups.multiOptionGroups.map((grp, gIdx) => {
                                    const primaryOpt = grp.options[0];
                                    const primaryQty = primaryOpt.item.moq || primaryOpt.item.req || 0;
                                    const primaryUnit = primaryOpt.item.price * (1 - (parseFloat(String(primaryOpt.item.discount)) || 0) / 100);
                                    const primaryTotal = primaryUnit * primaryQty;

                                    return (
                                        <div key={grp.groupId} className="bg-white border border-slate-200 rounded-lg p-3.5 shadow-xs">
                                            <div className="flex flex-wrap items-center justify-between gap-2 mb-3 pb-2 border-b border-slate-100">
                                                <div className="text-xs font-bold text-slate-800 uppercase tracking-wide">
                                                    Line #{grp.slNumber} — Choose 1 Option ({grp.options.length} Options)
                                                </div>
                                                <div className="text-[11px] text-slate-500">
                                                    Only the selected option is included in the Quotation Grand Total
                                                </div>
                                            </div>
                                            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                                                {grp.options.map(opt => {
                                                    const qty = opt.item.moq || opt.item.req || 0;
                                                    const unitPrice = opt.item.price * (1 - (parseFloat(String(opt.item.discount)) || 0) / 100);
                                                    const lineTotal = unitPrice * qty;
                                                    const diffFromPrimary = lineTotal - primaryTotal;
                                                    const isPrimary = opt.index === primaryOpt.index;

                                                    return (
                                                        <button
                                                            key={opt.code}
                                                            type="button"
                                                            onClick={() => handleSelectOption(gIdx, opt.code)}
                                                            className={`text-left rounded-lg border p-3 transition-all cursor-pointer flex gap-3 items-start ${
                                                                opt.isSelected
                                                                    ? 'border-emerald-500 bg-emerald-50/60 ring-2 ring-emerald-500/20 shadow-xs'
                                                                    : 'border-slate-200 bg-white hover:border-indigo-300 hover:bg-slate-50/70'
                                                            }`}
                                                        >
                                                            {opt.item.imageUrl ? (
                                                                <img
                                                                    src={opt.item.imageUrl}
                                                                    alt={opt.item.partNo || opt.item.description}
                                                                    className="w-16 h-16 object-contain rounded border border-slate-200 bg-white p-1 shrink-0"
                                                                />
                                                            ) : (
                                                                <div className="w-16 h-16 rounded border border-slate-200 bg-slate-100 flex items-center justify-center text-[10px] font-semibold text-slate-400 text-center px-1 shrink-0">
                                                                    No Image
                                                                </div>
                                                            )}
                                                            <div className="min-w-0 flex-1">
                                                                <div className="flex flex-wrap items-center justify-between gap-1.5 mb-1">
                                                                    <div className="flex items-center gap-1.5">
                                                                        <span className={`inline-flex items-center justify-center w-4 h-4 rounded-full border text-[10px] font-bold ${
                                                                            opt.isSelected
                                                                                ? 'border-emerald-600 bg-emerald-600 text-white'
                                                                                : 'border-slate-300 bg-white text-transparent'
                                                                        }`}>
                                                                            ✓
                                                                        </span>
                                                                        <span className={`text-[11px] font-bold px-2 py-0.5 rounded ${
                                                                            isPrimary
                                                                                ? 'bg-indigo-100 text-indigo-800'
                                                                                : 'bg-amber-100 text-amber-800'
                                                                        }`}>
                                                                            {opt.label}
                                                                        </span>
                                                                        {opt.isSelected && (
                                                                            <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-emerald-600 text-white uppercase">
                                                                                Selected
                                                                            </span>
                                                                        )}
                                                                    </div>
                                                                    {!isPrimary && (
                                                                        <span className={`text-[11px] font-bold px-1.5 py-0.5 rounded ${
                                                                            diffFromPrimary < 0
                                                                                ? 'bg-emerald-100 text-emerald-800'
                                                                                : diffFromPrimary > 0
                                                                                ? 'bg-rose-50 text-rose-700'
                                                                                : 'bg-slate-100 text-slate-600'
                                                                        }`}>
                                                                            {diffFromPrimary < 0
                                                                                ? `Saves ₹${Math.abs(Math.round(diffFromPrimary)).toLocaleString('en-IN')}`
                                                                                : diffFromPrimary > 0
                                                                                ? `+₹${Math.round(diffFromPrimary).toLocaleString('en-IN')}`
                                                                                : 'Same Price'}
                                                                        </span>
                                                                    )}
                                                                </div>
                                                                <div className="font-mono text-xs font-bold text-indigo-700 truncate">
                                                                    Part No: {opt.item.partNo || 'N/A'}
                                                                </div>
                                                                <div className="text-xs text-slate-700 font-medium line-clamp-2 mt-0.5">
                                                                    {opt.item.description}
                                                                </div>
                                                                <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-600 border-t border-slate-100 pt-1.5">
                                                                    <span>
                                                                        Qty: <strong>{qty} {opt.item.uom || 'Mtrs'}</strong> × ₹{unitPrice.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                                                                    </span>
                                                                    <span className="font-bold text-slate-900 text-xs">
                                                                        ₹{lineTotal.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                                                                    </span>
                                                                </div>
                                                                {opt.item.stockStatus && (
                                                                    <div className="mt-1 text-[10px] font-semibold text-slate-500">
                                                                        Stock: {opt.item.stockStatus}
                                                                    </div>
                                                                )}
                                                            </div>
                                                        </button>
                                                    );
                                                })}
                                            </div>
                                        </div>
                                    );
                                })}

                                {/* Totals & Action Bar */}
                                <div className="bg-white border border-slate-200 rounded-lg p-3.5 flex flex-wrap items-center justify-between gap-4">
                                    <div className="flex flex-wrap items-center gap-4 text-xs text-slate-700">
                                        <div>
                                            <span className="text-slate-500">Base Subtotal:</span>{' '}
                                            <strong>₹{liveTotals.baseAmount.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</strong>
                                        </div>
                                        {liveTotals.airFreightAmount > 0 && (
                                            <div>
                                                <span className="text-slate-500">Air Freight:</span>{' '}
                                                <strong>₹{liveTotals.airFreightAmount.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</strong>
                                            </div>
                                        )}
                                        <div>
                                            <span className="text-slate-500">GST (18%):</span>{' '}
                                            <strong>₹{liveTotals.gstAmount.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</strong>
                                        </div>
                                        <div className="text-sm font-extrabold text-indigo-900">
                                            Final Offer Value: ₹{roundedGrandTotal.toLocaleString('en-IN')}
                                        </div>
                                    </div>
                                    <div className="flex flex-wrap items-center gap-2">
                                        <a
                                            href={`https://wa.me/?text=${encodeURIComponent(confirmMessage)}`}
                                            target="_blank"
                                            rel="noopener noreferrer"
                                            className="bg-emerald-600 hover:bg-emerald-700 text-white px-3.5 py-2 rounded-lg text-xs font-bold transition-colors shadow-xs"
                                        >
                                            Confirm via WhatsApp
                                        </a>
                                        <a
                                            href={`mailto:${encodeURIComponent(effectiveSalesPerson.email || 'sales@siddhikabel.com')}?subject=${encodeURIComponent(`Option Selection for Quotation #${effectiveQuotation.quotationNo || effectiveQuotation.id} (${activeSel})`)}&body=${encodeURIComponent(confirmMessage)}`}
                                            className="bg-indigo-600 hover:bg-indigo-700 text-white px-3.5 py-2 rounded-lg text-xs font-bold transition-colors shadow-xs"
                                        >
                                            Confirm via Email
                                        </a>
                                        <button
                                            type="button"
                                            onClick={() => {
                                                navigator.clipboard.writeText(customerViewUrl);
                                                setCopiedSelectionLink(true);
                                                setTimeout(() => setCopiedSelectionLink(false), 2000);
                                            }}
                                            className="bg-slate-100 hover:bg-slate-200 text-slate-800 border border-slate-300 px-3 py-2 rounded-lg text-xs font-bold transition-colors cursor-pointer"
                                        >
                                            {copiedSelectionLink ? 'Link Copied!' : 'Copy Selection Link'}
                                        </button>
                                    </div>
                                </div>
                            </div>
                        </div>
                    </div>
                );
            })()}

            <div id="print-area" className="flex justify-center">
                {mode === 'standard' && (
                    <QuotationPrintView 
                        quotation={effectiveQuotation!} 
                        allQuotations={allQuotations} 
                        customer={effectiveCustomer} 
                        salesPerson={effectiveSalesPerson} 
                        logoUrl={DEFAULT_LOGO_BASE64} 
                        showImages={(effectiveQuotation!.details || []).some(item => !!item.imageUrl)} 
                    />
                )}
                {mode === 'discounted' && (
                    <QuotationPrintViewDiscounted 
                        quotation={effectiveQuotation!} 
                        allQuotations={allQuotations} 
                        customer={effectiveCustomer} 
                        salesPerson={effectiveSalesPerson} 
                        logoUrl={DEFAULT_LOGO_BASE64} 
                        showImages={(effectiveQuotation!.details || []).some(item => !!item.imageUrl)} 
                    />
                )}
                {mode === 'withAirFreight' && (
                    <QuotationPrintViewWithAirFreight 
                        quotation={effectiveQuotation!} 
                        allQuotations={allQuotations} 
                        customer={effectiveCustomer} 
                        salesPerson={effectiveSalesPerson} 
                        logoUrl={DEFAULT_LOGO_BASE64} 
                        showImages={(effectiveQuotation!.details || []).some(item => !!item.imageUrl)} 
                    />
                )}
                {mode === 'comparison' && (
                    <div className="w-full max-w-6xl mx-auto px-2">
                        <QuotationDiffModal
                            isOpen={true}
                            onClose={() => { 
                                setMode('standard'); 
                                const selQ = selParam ? `&sel=${encodeURIComponent(selParam)}` : '';
                                window.history.replaceState({}, '', `?view_pdf=${quotation.id}&format=standard${selQ}`); 
                            }}
                            quotation={effectiveQuotation!}
                            customer={effectiveCustomer}
                            salesPerson={effectiveSalesPerson}
                            allQuotations={allQuotations}
                            logoUrl={DEFAULT_LOGO_BASE64}
                        />
                    </div>
                )}
            </div>
        </div>
    );
};
