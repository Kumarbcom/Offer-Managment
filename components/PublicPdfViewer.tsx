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
import { resolveSignerDetails } from '../utils/signature';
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
    const [viewRevision, setViewRevision] = useState<'current' | 'initial'>('current');
    const [quotation, setQuotation] = useState<Quotation | null>(null);
    const [selParam, setSelParam] = useState<string>(() => new URLSearchParams(window.location.search).get('sel') || '');
    const [copiedSelectionLink, setCopiedSelectionLink] = useState(false);

    const hasRevisionSnapshot = Boolean(
        quotation &&
        quotation.initialSnapshot &&
        Array.isArray(quotation.initialSnapshot.details) &&
        quotation.initialSnapshot.details.length > 0 &&
        (quotation.revisionNumber || 0) > 0
    );

    const effectiveQuotation = useMemo(
        () => (quotation ? applySelectionCodesToQuotation(quotation, selParam) : null),
        [quotation, selParam]
    );
    const initialQuotation = useMemo(() => {
        if (!quotation || !hasRevisionSnapshot || !quotation.initialSnapshot) return null;
        return {
            ...quotation,
            quotationDate: quotation.initialSnapshot.quotationDate || quotation.quotationDate,
            details: quotation.initialSnapshot.details,
            otherTerms: quotation.initialSnapshot.otherTerms ?? quotation.otherTerms,
            paymentTerms: quotation.initialSnapshot.paymentTerms ?? quotation.paymentTerms,
            gstAdded: quotation.initialSnapshot.gstAdded ?? quotation.gstAdded,
            revisionNumber: 0,
        } as Quotation;
    }, [quotation, hasRevisionSnapshot]);
    const displayedQuotation = (viewRevision === 'initial' && initialQuotation) ? initialQuotation : effectiveQuotation;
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
    const [productImageMap, setProductImageMap] = useState<Map<string, string>>(new Map());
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
                const enrichImagesForQuotation = (targetQuotation: Quotation) => {
                    if (!targetQuotation.details || targetQuotation.details.length === 0) return;
                    const pIds = targetQuotation.details
                        .map(d => d.productId)
                        .filter((id): id is number => typeof id === 'number' && id > 0);
                    const pNoCandidates = new Set<string>();
                    for (const d of targetQuotation.details) {
                        const raw = (d.partNo || '').trim();
                        if (!raw) continue;
                        pNoCandidates.add(raw);
                        const unpadded = raw.replace(/^0+/, '');
                        if (unpadded && unpadded !== raw) pNoCandidates.add(unpadded);
                        if (raw.length > 0 && raw.length <= 5 && /^\d+$/.test(raw)) {
                            pNoCandidates.add(`00${raw}`);
                        }
                    }

                    const pNoArr = Array.from(pNoCandidates);
                    Promise.all([
                        pIds.length > 0 && supabase
                            ? supabase.from('products').select('id, partNo, prices').in('id', pIds).then(r => (r.data || []).map((row: any) => mapFromSupabase('products', row) as Product))
                            : Promise.resolve([]),
                        pNoArr.length > 0 && supabase
                            ? supabase.from('products').select('id, partNo, prices').in('partNo', pNoArr).then(r => (r.data || []).map((row: any) => mapFromSupabase('products', row) as Product))
                            : Promise.resolve([]),
                    ]).then(([byId, byPart]) => {
                        if (!isMounted) return;
                        const combined = [...byId, ...byPart];
                        const prodMap = new Map<number, Product>();
                        const partImgMap = new Map<string, string>();
                        const resolvedMapForView = new Map<string, string>();

                        for (const p of combined) {
                            const pImg = p.imageUrl || (p.prices && p.prices.find(pr => pr && (pr.imageUrl || pr.image_url))?.imageUrl) || '';
                            if (p.id) {
                                prodMap.set(p.id, pImg && !p.imageUrl ? { ...p, imageUrl: pImg } : p);
                                if (pImg) resolvedMapForView.set(String(p.id), pImg);
                            }
                            if (p.partNo && pImg) {
                                const clean = p.partNo.trim();
                                partImgMap.set(clean.toLowerCase(), pImg);
                                resolvedMapForView.set(clean, pImg);
                                resolvedMapForView.set(clean.toLowerCase(), pImg);
                                const unpadded = clean.replace(/^0+/, '');
                                if (unpadded) {
                                    partImgMap.set(unpadded.toLowerCase(), pImg);
                                    resolvedMapForView.set(unpadded, pImg);
                                    resolvedMapForView.set(unpadded.toLowerCase(), pImg);
                                }
                            }
                        }

                        // Only fall back to item.imageUrl if the live Product Master has no image for that item
                        for (const item of targetQuotation.details || []) {
                            if (item.imageUrl) {
                                if (item.productId && !resolvedMapForView.has(String(item.productId))) {
                                    resolvedMapForView.set(String(item.productId), item.imageUrl);
                                }
                                if (item.partNo) {
                                    const clean = item.partNo.trim();
                                    if (!resolvedMapForView.has(clean)) resolvedMapForView.set(clean, item.imageUrl);
                                    if (!resolvedMapForView.has(clean.toLowerCase())) resolvedMapForView.set(clean.toLowerCase(), item.imageUrl);
                                    const unpadded = clean.replace(/^0+/, '');
                                    if (unpadded && !resolvedMapForView.has(unpadded.toLowerCase())) {
                                        resolvedMapForView.set(unpadded.toLowerCase(), item.imageUrl);
                                    }
                                }
                            }
                        }

                        if (resolvedMapForView.size > 0) {
                            setProductImageMap(prev => {
                                const merged = new Map(prev);
                                resolvedMapForView.forEach((v, k) => merged.set(k, v));
                                return merged;
                            });
                        }

                        setQuotation(prev => {
                            if (!prev || !prev.details) return prev;
                            let changed = false;
                            const enrichedDetails = prev.details.map(item => {
                                const cleanPNo = (item.partNo || '').trim().toLowerCase();
                                const unpadded = cleanPNo.replace(/^0+/, '');
                                const matched =
                                    (item.productId && prodMap.get(item.productId)?.imageUrl) ||
                                    (cleanPNo && partImgMap.get(cleanPNo)) ||
                                    (unpadded && partImgMap.get(unpadded));
                                if (matched && matched !== item.imageUrl) {
                                    changed = true;
                                    return { ...item, imageUrl: matched };
                                }
                                return item;
                            });
                            return changed ? { ...prev, details: enrichedDetails } : prev;
                        });
                    }).catch(() => {});
                };

                if (initialQ) {
                    enrichImagesForQuotation(initialQ);
                }
                enrichImagesForQuotation(fetchedQuotation);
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

    const signerFallback = resolveSignerDetails(quotation.preparedBy);
    const effectiveSalesPerson = salesPerson || {
        id: quotation.salesPersonId || 0,
        name: signerFallback.name,
        email: signerFallback.email,
        mobile: signerFallback.phone
    };

    const handleSelectAlternateOption = (groupIndex: number, chosenCode: string) => {
        if (!effectiveQuotation) return;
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
        <div className="bg-white min-h-screen pb-10">
            {/* Top Toolbar */}
            <div className="bg-slate-900 text-white p-3 flex flex-wrap justify-between items-center gap-2 print:hidden mb-4 shadow-md sticky top-0 z-50">
                <div className="flex items-center gap-2">
                    <span className="font-bold text-sm tracking-wide">Siddhi Kabel Corporation</span>
                    {hasRevisionSnapshot && mode !== 'comparison' && (
                        <span className={`text-[10px] font-black px-2 py-0.5 rounded uppercase ${viewRevision === 'initial' ? 'bg-slate-600 text-slate-100' : 'bg-indigo-500 text-white'}`}>
                            {viewRevision === 'initial' ? 'Initial Offer (Rev 0)' : `Revised Offer (Rev ${quotation.revisionNumber || 1})`}
                        </span>
                    )}
                    {mode === 'comparison' && (
                        <span className="bg-amber-400 text-slate-950 text-[10px] font-black px-2 py-0.5 rounded uppercase">
                            Revision Analysis
                        </span>
                    )}
                </div>
                <div className="flex flex-wrap items-center gap-2">
                    {hasRevisionSnapshot && (
                        <div className="inline-flex rounded-md overflow-hidden border border-slate-700 bg-slate-800 text-xs font-bold">
                            <button
                                type="button"
                                onClick={() => {
                                    setViewRevision('initial');
                                    if (mode === 'comparison') {
                                        setMode('standard');
                                        const selQ = selParam ? `&sel=${encodeURIComponent(selParam)}` : '';
                                        window.history.replaceState({}, '', `?view_pdf=${quotation.id}&format=standard${selQ}`);
                                    }
                                }}
                                className={`px-3 py-1.5 transition-colors cursor-pointer ${
                                    mode !== 'comparison' && viewRevision === 'initial'
                                        ? 'bg-amber-400 text-slate-950'
                                        : 'text-slate-200 hover:bg-slate-700'
                                }`}
                            >
                                Initial Offer (Rev 0)
                            </button>
                            <button
                                type="button"
                                onClick={() => {
                                    setViewRevision('current');
                                    if (mode === 'comparison') {
                                        setMode('standard');
                                        const selQ = selParam ? `&sel=${encodeURIComponent(selParam)}` : '';
                                        window.history.replaceState({}, '', `?view_pdf=${quotation.id}&format=standard${selQ}`);
                                    }
                                }}
                                className={`px-3 py-1.5 transition-colors cursor-pointer border-l border-slate-700 ${
                                    mode !== 'comparison' && viewRevision === 'current'
                                        ? 'bg-indigo-600 text-white'
                                        : 'text-slate-200 hover:bg-slate-700'
                                }`}
                            >
                                Revised Offer (Rev {quotation.revisionNumber || 1})
                            </button>
                            <button
                                type="button"
                                onClick={() => {
                                    setMode('comparison');
                                    const selQ = selParam ? `&sel=${encodeURIComponent(selParam)}` : '';
                                    window.history.replaceState({}, '', `?view_pdf=${quotation.id}&format=comparison${selQ}`);
                                }}
                                className={`px-3 py-1.5 transition-colors cursor-pointer border-l border-slate-700 ${
                                    mode === 'comparison'
                                        ? 'bg-amber-500 text-slate-950'
                                        : 'text-amber-300 hover:bg-slate-700'
                                }`}
                            >
                                Comparison
                            </button>
                        </div>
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

            {/* Banner clarifying which revision is displayed */}
            {hasRevisionSnapshot && mode !== 'comparison' && viewRevision === 'initial' && (
                <div className="max-w-4xl mx-auto px-2 sm:px-0 mb-3 print:hidden">
                    <div className="bg-amber-50 border border-amber-300 rounded-lg px-4 py-2 flex flex-wrap items-center justify-between gap-2 text-xs text-amber-950 shadow-xs">
                        <span>
                            <strong>Viewing Initial Offer (Rev 0)</strong> — original quotation before revision.
                        </span>
                        <button
                            type="button"
                            onClick={() => setViewRevision('current')}
                            className="bg-indigo-600 hover:bg-indigo-700 text-white px-3 py-1 rounded text-xs font-bold cursor-pointer"
                        >
                            Switch to Revised Offer (Rev {quotation.revisionNumber || 1})
                        </button>
                    </div>
                </div>
            )}
            
            {/* Slim Inline Alternate Confirmation Bar */}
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

                return (
                    <div className="max-w-4xl mx-auto px-2 sm:px-0 mb-3 print:hidden">
                        <div className="bg-indigo-50/90 border border-indigo-200 rounded-lg px-4 py-2.5 flex flex-wrap items-center justify-between gap-3 shadow-xs">
                            <div className="flex flex-wrap items-center gap-2 text-xs">
                                <span className="inline-flex items-center px-2 py-0.5 rounded bg-amber-400 text-slate-950 font-extrabold uppercase text-[10px] tracking-wider">
                                    Alternate Options
                                </span>
                                <span className="text-slate-700 font-medium">
                                    Click <strong className="text-indigo-900">A / B</strong> inside the <strong className="text-indigo-900">Sl. No</strong> column below to switch options in-place.
                                </span>
                                <span className="inline-flex items-center px-2 py-0.5 rounded bg-emerald-100 text-emerald-900 border border-emerald-300 font-mono text-[11px] font-bold">
                                    Selected: {activeSel}
                                </span>
                            </div>
                            <div className="flex flex-wrap items-center gap-2">
                                <div className="text-xs font-extrabold text-indigo-950 mr-1">
                                    Offer Value: ₹{roundedGrandTotal.toLocaleString('en-IN')}
                                </div>
                                <a
                                    href={`https://wa.me/?text=${encodeURIComponent(confirmMessage)}`}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="bg-emerald-600 hover:bg-emerald-700 text-white px-3 py-1.5 rounded-md text-xs font-bold transition-colors shadow-xs"
                                >
                                    Confirm via WhatsApp
                                </a>
                                <a
                                    href={`mailto:${encodeURIComponent(effectiveSalesPerson.email || 'sales@siddhikabel.com')}?subject=${encodeURIComponent(`Option Selection for Quotation #${effectiveQuotation.quotationNo || effectiveQuotation.id} (${activeSel})`)}&body=${encodeURIComponent(confirmMessage)}`}
                                    className="bg-indigo-600 hover:bg-indigo-700 text-white px-3 py-1.5 rounded-md text-xs font-bold transition-colors shadow-xs"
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
                                    className="bg-white hover:bg-slate-100 text-slate-800 border border-slate-300 px-2.5 py-1.5 rounded-md text-xs font-bold transition-colors cursor-pointer"
                                >
                                    {copiedSelectionLink ? 'Copied!' : 'Copy Link'}
                                </button>
                            </div>
                        </div>
                    </div>
                );
            })()}

            <div id="print-area" className="flex justify-center">
                {(() => {
                    const activeDocQuotation = displayedQuotation || effectiveQuotation!;
                    const hasAnyImages = (activeDocQuotation.details || []).some(item => {
                        if (item.imageUrl) return true;
                        const cleanP = (item.partNo || '').trim();
                        const unpadded = cleanP.replace(/^0+/, '');
                        return Boolean(
                            (cleanP && productImageMap.get(cleanP)) ||
                            (cleanP && productImageMap.get(cleanP.toLowerCase())) ||
                            (unpadded && productImageMap.get(unpadded.toLowerCase())) ||
                            (item.productId && productImageMap.get(String(item.productId)))
                        );
                    });
                    const selectHandler = viewRevision === 'initial' ? undefined : handleSelectAlternateOption;
                    return (
                        <>
                {mode === 'standard' && (
                    <QuotationPrintView 
                        quotation={activeDocQuotation} 
                        allQuotations={allQuotations} 
                        customer={effectiveCustomer} 
                        salesPerson={effectiveSalesPerson} 
                        logoUrl={DEFAULT_LOGO_BASE64} 
                        showImages={hasAnyImages} 
                        productImageMap={productImageMap}
                        onSelectOption={selectHandler}
                    />
                )}
                {mode === 'discounted' && (
                    <QuotationPrintViewDiscounted 
                        quotation={activeDocQuotation} 
                        allQuotations={allQuotations} 
                        customer={effectiveCustomer} 
                        salesPerson={effectiveSalesPerson} 
                        logoUrl={DEFAULT_LOGO_BASE64} 
                        showImages={hasAnyImages} 
                        productImageMap={productImageMap}
                        onSelectOption={selectHandler}
                    />
                )}
                {mode === 'withAirFreight' && (
                    <QuotationPrintViewWithAirFreight 
                        quotation={activeDocQuotation} 
                        allQuotations={allQuotations} 
                        customer={effectiveCustomer} 
                        salesPerson={effectiveSalesPerson} 
                        logoUrl={DEFAULT_LOGO_BASE64} 
                        showImages={hasAnyImages} 
                        productImageMap={productImageMap}
                        onSelectOption={selectHandler}
                    />
                )}
                        </>
                    );
                })()}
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
