import React, { useState, useRef } from 'react';
import { extractRequirementsFromText, extractRequirementsFromImage } from '../utils/aiService';
import { matchProducts, searchLocalCatalogWithAI, type MatchResult, type CandidateMatch } from '../utils/productMatcher';
import { getPriceForDate } from '../utils/priceUtils';
import type { Product, QuotationItem } from '../types';

interface AIAssistantPanelProps {
  isOpen: boolean;
  onClose: () => void;
  onItemsExtracted: (items: Partial<QuotationItem>[], matchedProducts: Product[]) => void;
}

interface ReviewItemState {
  matchResult: MatchResult;
  selectedProduct: Product | null; // null if ambiguous/uncertain and not yet picked by user
  includeUnmatchedAsCustom: boolean;
  showAllAlternatives: boolean;
}

export const AIAssistantPanel: React.FC<AIAssistantPanelProps> = ({ isOpen, onClose, onItemsExtracted }) => {
  const [activeTab, setActiveTab] = useState<'finder' | 'extractor'>('finder');
  const [quickQuery, setQuickQuery] = useState('');
  const [quickQty, setQuickQty] = useState<number>(1);
  const [textInput, setTextInput] = useState('');
  const [isProcessing, setIsProcessing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [reviewItems, setReviewItems] = useState<ReviewItemState[] | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  if (!isOpen) return null;

  const getProductUnitPrice = (product: Product): { price: number; source: 'LP' | 'SP' } => {
    const todayStr = new Date().toISOString().split('T')[0];
    const activePrice = getPriceForDate(product, todayStr) || product.prices?.[product.prices.length - 1] || { lp: 0, sp: 0 };
    const price = activePrice.lp > 0 ? activePrice.lp : (activePrice.sp || 0);
    const source: 'LP' | 'SP' = activePrice.lp > 0 ? 'LP' : 'SP';
    return { price, source };
  };

  const buildReviewState = (matched: MatchResult[]) => {
    setReviewItems(
      matched.map(m => ({
        matchResult: m,
        // NEVER auto-assume uncertain Part Numbers: matchedProduct is null unless exact or >=90% unambiguous!
        selectedProduct: m.matchedProduct,
        includeUnmatchedAsCustom: false,
        showAllAlternatives: m.status === 'ambiguous' || m.status === 'uncertain'
      }))
    );
  };

  const handleQuickPartSearch = async () => {
    if (!quickQuery.trim()) return;
    setIsProcessing(true);
    setError(null);
    try {
      const res = await searchLocalCatalogWithAI(quickQuery.trim(), true);
      const top = res.candidates[0];
      const topPartUpper = (top?.product.partNo || '').trim().toUpperCase();
      const qCleanUpper = quickQuery.trim().replace(/\s+/g, '').toUpperCase();
      const isExactDirect = Boolean(top && topPartUpper === qCleanUpper);
      const isExact4546 = Boolean(top && /^(45|46)/.test(qCleanUpper) && !/U\d{3}$/.test(qCleanUpper) && topPartUpper === `${qCleanUpper}U100`);
      const isExact00 = Boolean(top && qCleanUpper.length > 0 && qCleanUpper.length < 5 && topPartUpper === `00${qCleanUpper}`);
      const second = res.candidates[1];
      const lead = top && second ? top.confidence - second.confidence : 100;
      const isConfidentSingle = Boolean(top && top.confidence >= 90 && lead >= 15 && !res.parsedSpecs.isShielded);

      const autoSelected = (isExactDirect || isExact4546 || isExact00 || isConfidentSingle) ? top.product : null;

      const syntheticMatch: MatchResult = {
        extractedPartNo: res.parsedSpecs.partNoTokens[0] || undefined,
        originalDescription: quickQuery.trim(),
        matchedProduct: autoSelected,
        requestedQuantity: quickQty || 1,
        status: res.status,
        confidence: top?.confidence || 0,
        matchReasons: top?.matchReasons || [],
        alternatives: res.candidates,
        appliedRules: res.appliedRules,
        shieldedFallbackNote: res.shieldedFallbackNote
      };
      buildReviewState([syntheticMatch]);
    } catch (err: any) {
      setError(err.message || 'Failed to search local catalog.');
    } finally {
      setIsProcessing(false);
    }
  };

  const handleProcessText = async () => {
    if (!textInput.trim()) return;
    setIsProcessing(true);
    setError(null);
    try {
      const results = await extractRequirementsFromText(textInput);
      const matched = await matchProducts(results);
      buildReviewState(matched);
    } catch (err: any) {
      setError(err.message || 'Failed to process text.');
    } finally {
      setIsProcessing(false);
    }
  };

  const handleImageUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setIsProcessing(true);
    setError(null);
    try {
      const results = await extractRequirementsFromImage(file);
      const matched = await matchProducts(results);
      buildReviewState(matched);
    } catch (err: any) {
      setError(err.message || 'Failed to process image.');
    } finally {
      setIsProcessing(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const handlePaste = (e: React.ClipboardEvent) => {
    const items = e.clipboardData?.items;
    if (!items) return;
    for (let i = 0; i < items.length; i++) {
      if (items[i].type.indexOf('image') !== -1) {
        const file = items[i].getAsFile();
        if (file) {
          setIsProcessing(true);
          setError(null);
          extractRequirementsFromImage(file)
            .then(res => matchProducts(res))
            .then(buildReviewState)
            .catch(err => setError(err.message || 'Failed to process pasted image.'))
            .finally(() => setIsProcessing(false));
          return;
        }
      }
    }
  };

  const handleSelectCandidate = (itemIdx: number, product: Product) => {
    setReviewItems(prev => {
      if (!prev) return prev;
      return prev.map((rv, idx) =>
        idx === itemIdx
          ? { ...rv, selectedProduct: product, includeUnmatchedAsCustom: false }
          : rv
      );
    });
  };

  const handleToggleCustomFallback = (itemIdx: number) => {
    setReviewItems(prev => {
      if (!prev) return prev;
      return prev.map((rv, idx) =>
        idx === itemIdx
          ? { ...rv, selectedProduct: null, includeUnmatchedAsCustom: !rv.includeUnmatchedAsCustom }
          : rv
      );
    });
  };

  const handleConfirmAddToQuote = () => {
    if (!reviewItems) return;
    const matchedProductsList: Product[] = [];
    const newItems: Partial<QuotationItem>[] = [];

    for (const rv of reviewItems) {
      if (rv.selectedProduct) {
        const product = rv.selectedProduct;
        matchedProductsList.push(product);
        const { price, source } = getProductUnitPrice(product);
        newItems.push({
          productId: product.id,
          partNo: product.partNo,
          description: product.description,
          uom: product.uom || 'M',
          moq: rv.matchResult.requestedQuantity || 1,
          req: rv.matchResult.requestedQuantity || 1,
          price,
          discount: 0,
          priceSource: source,
          stockStatus: 'Ex-Stock',
          imageUrl: product.imageUrl || ''
        });
      } else if (rv.includeUnmatchedAsCustom) {
        newItems.push({
          partNo: rv.matchResult.extractedPartNo || '',
          description: rv.matchResult.originalDescription,
          uom: 'M',
          moq: rv.matchResult.requestedQuantity || 1,
          req: rv.matchResult.requestedQuantity || 1,
          price: 0,
          discount: 0,
          priceSource: 'LP',
          stockStatus: 'Ex-Stock'
        });
      }
    }

    if (newItems.length === 0) {
      setError('Please select at least one matching product from the alternatives before adding.');
      return;
    }

    onItemsExtracted(newItems, matchedProductsList);
    setReviewItems(null);
    onClose();
  };

  const unresolvedCount = (reviewItems || []).filter(
    rv => !rv.selectedProduct && !rv.includeUnmatchedAsCustom && rv.matchResult.alternatives.length > 0
  ).length;

  const readyCount = (reviewItems || []).filter(
    rv => Boolean(rv.selectedProduct) || rv.includeUnmatchedAsCustom
  ).length;

  const getConfidenceBadgeStyle = (conf: number) => {
    if (conf >= 80) return 'bg-emerald-100 text-emerald-800 border-emerald-300';
    if (conf >= 50) return 'bg-amber-100 text-amber-800 border-amber-300';
    return 'bg-rose-100 text-rose-800 border-rose-300';
  };

  return (
    <div className={`fixed inset-y-0 right-0 ${reviewItems ? 'w-full sm:w-[540px]' : 'w-96'} bg-white shadow-2xl border-l border-indigo-100 z-50 flex flex-col font-sans transition-all`}>
      {/* Header */}
      <div className="bg-gradient-to-r from-violet-700 to-indigo-700 p-4 flex justify-between items-center shadow-md shrink-0">
        <div>
          <h2 className="text-white font-bold flex items-center gap-2 text-sm">
            <svg className="w-4 h-4 text-amber-300" fill="currentColor" viewBox="0 0 20 20">
              <path d="M11.3 1.046A1 1 0 0112 2v5h4a1 1 0 01.82 1.573l-7 10A1 1 0 018 18v-5H4a1 1 0 01-.82-1.573l7-10a1 1 0 011.12-.38z" />
            </svg>
            AI Part Number Search
          </h2>
          <span className="inline-block mt-0.5 text-[10px] font-semibold bg-emerald-500/20 text-emerald-100 border border-emerald-300/30 px-1.5 py-0.5 rounded">
            Local Database Only • No External Web Search
          </span>
        </div>
        <button onClick={() => { setReviewItems(null); onClose(); }} className="text-white hover:text-indigo-200">
          <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" /></svg>
        </button>
      </div>

      {/* Mode Switcher when not reviewing */}
      {!reviewItems && (
        <div className="flex border-b border-slate-200 bg-slate-50 px-3 pt-2 gap-1 shrink-0">
          <button
            type="button"
            onClick={() => { setActiveTab('finder'); setError(null); }}
            className={`px-3 py-1.5 text-xs font-bold rounded-t-md border-b-2 transition-colors ${activeTab === 'finder' ? 'border-indigo-600 text-indigo-700 bg-white' : 'border-transparent text-slate-500 hover:text-slate-800'}`}
          >
            Smart Part Finder
          </button>
          <button
            type="button"
            onClick={() => { setActiveTab('extractor'); setError(null); }}
            className={`px-3 py-1.5 text-xs font-bold rounded-t-md border-b-2 transition-colors ${activeTab === 'extractor' ? 'border-indigo-600 text-indigo-700 bg-white' : 'border-transparent text-slate-500 hover:text-slate-800'}`}
          >
            Extract Text / Image
          </button>
        </div>
      )}

      {/* Body */}
      <div className="flex-1 overflow-y-auto p-4 flex flex-col gap-4" onPaste={handlePaste}>
        {error && (
          <div className="text-xs text-rose-700 bg-rose-50 p-2.5 rounded-lg border border-rose-200 font-medium">
            {error}
          </div>
        )}

        {reviewItems ? (
          /* === MATCH DISAMBIGUATION & CONFIDENCE REVIEW VIEW === */
          <div className="flex flex-col gap-3">
            <div className="flex items-center justify-between bg-indigo-50/80 border border-indigo-200 px-3 py-2 rounded-lg">
              <div>
                <p className="text-xs font-bold text-indigo-950">
                  Review Local Catalog Matches ({reviewItems.length} item{reviewItems.length > 1 ? 's' : ''})
                </p>
                <p className="text-[11px] text-indigo-700">
                  {unresolvedCount > 0
                    ? `⚠️ ${unresolvedCount} item(s) have multiple or uncertain matches — please select explicitly below.`
                    : 'All matched items are verified from your local catalog.'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setReviewItems(null)}
                className="text-xs font-semibold text-indigo-700 hover:text-indigo-900 underline shrink-0 ml-2"
              >
                ← New Search
              </button>
            </div>

            {reviewItems.map((rv, itemIdx) => {
              const m = rv.matchResult;
              const isVerified = m.status === 'exact' || m.status === 'confident';
              const topAlt = m.alternatives[0];

              return (
                <div
                  key={itemIdx}
                  className={`border rounded-xl p-3 shadow-xs transition-all ${
                    rv.selectedProduct
                      ? 'border-emerald-300 bg-emerald-50/30'
                      : m.alternatives.length > 0
                      ? 'border-amber-300 bg-amber-50/30'
                      : 'border-rose-200 bg-rose-50/20'
                  }`}
                >
                  {/* Item Header */}
                  <div className="flex items-start justify-between gap-2 mb-2">
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-slate-800 text-white">
                          #{itemIdx + 1}
                        </span>
                        {m.extractedPartNo && (
                          <span className="text-[11px] font-mono font-bold text-indigo-900 bg-indigo-100 px-1.5 py-0.5 rounded">
                            Part: {m.extractedPartNo}
                          </span>
                        )}
                        <span className="text-[11px] font-semibold text-slate-600">
                          Qty: {m.requestedQuantity || 1}
                        </span>
                      </div>
                      <p className="text-xs font-semibold text-slate-900 mt-1 break-words">
                        {m.originalDescription}
                      </p>
                    </div>

                    {rv.selectedProduct ? (
                      <span className="shrink-0 text-[10px] font-bold px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 border border-emerald-300">
                        ✓ {isVerified ? `Verified (${m.confidence}%)` : 'Selected'}
                      </span>
                    ) : m.alternatives.length > 0 ? (
                      <span className="shrink-0 text-[10px] font-bold px-2 py-0.5 rounded-full bg-amber-100 text-amber-900 border border-amber-300">
                        ⚠️ Select Match
                      </span>
                    ) : (
                      <span className="shrink-0 text-[10px] font-bold px-2 py-0.5 rounded-full bg-rose-100 text-rose-800 border border-rose-300">
                        Not in DB
                      </span>
                    )}
                  </div>

                  {/* Applied Domain Rules & Shielded Fallback Info */}
                  {(m.appliedRules.length > 0 || m.shieldedFallbackNote) && (
                    <div className="mb-2 space-y-1">
                      {m.appliedRules.length > 0 && (
                        <div className="flex flex-wrap gap-1">
                          {m.appliedRules.map((rule, rIdx) => (
                            <span key={rIdx} className="text-[10px] bg-blue-50 text-blue-800 border border-blue-200 px-1.5 py-0.5 rounded">
                              {rule}
                            </span>
                          ))}
                        </div>
                      )}
                      {m.shieldedFallbackNote && (
                        <div className="text-[11px] bg-amber-100/80 text-amber-950 border border-amber-300 px-2 py-1 rounded font-medium">
                          ⚡ {m.shieldedFallbackNote}
                        </div>
                      )}
                    </div>
                  )}

                  {/* Selected Summary (if verified & alternatives collapsed) */}
                  {rv.selectedProduct && !rv.showAllAlternatives && (
                    <div className="bg-white border border-emerald-200 rounded-lg p-2 flex items-center justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span className="font-mono font-bold text-xs text-slate-900">{rv.selectedProduct.partNo}</span>
                          {topAlt && (
                            <span className={`text-[10px] font-bold px-1.5 py-0.2 rounded border ${getConfidenceBadgeStyle(topAlt.confidence)}`}>
                              {topAlt.confidence}% {topAlt.confidenceLevel}
                            </span>
                          )}
                        </div>
                        <p className="text-[11px] text-slate-700 truncate">{rv.selectedProduct.description}</p>
                        {m.matchReasons.length > 0 && (
                          <p className="text-[10px] text-emerald-700 mt-0.5">{m.matchReasons.join(' • ')}</p>
                        )}
                      </div>
                      {m.alternatives.length > 1 && (
                        <button
                          type="button"
                          onClick={() =>
                            setReviewItems(prev =>
                              prev ? prev.map((x, idx) => (idx === itemIdx ? { ...x, showAllAlternatives: true } : x)) : prev
                            )
                          }
                          className="text-[10px] font-bold text-indigo-700 hover:underline shrink-0"
                        >
                          See {m.alternatives.length} options
                        </button>
                      )}
                    </div>
                  )}

                  {/* Alternatives List (Required when ambiguous/uncertain or expanded) */}
                  {(rv.showAllAlternatives || (!rv.selectedProduct && m.alternatives.length > 0)) && (
                    <div className="space-y-1.5 mt-1">
                      <p className="text-[11px] font-bold text-slate-700">
                        {m.alternatives.length > 1
                          ? `Matching Local Products (${m.alternatives.length} alternatives — please select):`
                          : 'Uncertain Single Match — please confirm if this is the right Part No:'}
                      </p>
                      <div className="max-h-56 overflow-y-auto space-y-1.5 pr-1">
                        {m.alternatives.map((cand: CandidateMatch) => {
                          const isChosen = rv.selectedProduct?.id === cand.product.id && rv.selectedProduct?.partNo === cand.product.partNo;
                          const { price, source } = getProductUnitPrice(cand.product);
                          return (
                            <button
                              key={`${cand.product.id}_${cand.product.partNo}`}
                              type="button"
                              onClick={() => handleSelectCandidate(itemIdx, cand.product)}
                              className={`w-full text-left p-2 rounded-lg border transition-all flex items-start justify-between gap-2 ${
                                isChosen
                                  ? 'bg-indigo-50 border-indigo-500 ring-1 ring-indigo-500'
                                  : 'bg-white border-slate-200 hover:border-indigo-300 hover:bg-slate-50'
                              }`}
                            >
                              <div className="min-w-0 flex-1">
                                <div className="flex items-center gap-1.5 flex-wrap">
                                  <input
                                    type="radio"
                                    checked={isChosen}
                                    readOnly
                                    className="text-indigo-600 focus:ring-indigo-500"
                                  />
                                  <span className="font-mono font-bold text-xs text-slate-900">{cand.product.partNo}</span>
                                  <span className={`text-[10px] font-bold px-1.5 py-0.2 rounded border ${getConfidenceBadgeStyle(cand.confidence)}`}>
                                    {cand.confidence}% ({cand.confidenceLevel})
                                  </span>
                                </div>
                                <p className="text-[11px] text-slate-700 mt-0.5 break-words">{cand.product.description}</p>
                                <div className="flex flex-wrap gap-1 mt-1">
                                  {cand.matchReasons.map((reason, rIdx) => (
                                    <span key={rIdx} className="text-[9px] bg-slate-100 text-slate-700 px-1.5 py-0.5 rounded border border-slate-200">
                                      {reason}
                                    </span>
                                  ))}
                                </div>
                              </div>
                              <div className="text-right shrink-0">
                                <div className="text-xs font-bold text-slate-900 font-mono">
                                  {price > 0 ? `₹${price.toFixed(2)}` : 'No Price'}
                                </div>
                                <div className="text-[10px] text-slate-500">
                                  {source} / {cand.product.uom || 'M'}
                                </div>
                              </div>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  {/* Option to include unlinked custom text if needed */}
                  {!isVerified && (
                    <div className="mt-2 pt-1.5 border-t border-slate-200/70 flex items-center justify-between">
                      <label className="flex items-center gap-1.5 text-[11px] text-slate-600 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={rv.includeUnmatchedAsCustom}
                          onChange={() => handleToggleCustomFallback(itemIdx)}
                          className="rounded text-indigo-600"
                        />
                        <span>Add as unlinked description (no Part No assumed)</span>
                      </label>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        ) : activeTab === 'finder' ? (
          /* === TAB 1: SMART LOCAL AI PART NO FINDER === */
          <div className="flex flex-col gap-3">
            <div className="text-xs text-slate-600 bg-indigo-50/70 p-2.5 rounded-lg border border-indigo-100 space-y-1">
              <p className="font-bold text-indigo-950">Search your website's local product master using:</p>
              <ul className="list-disc pl-4 space-y-0.5 text-[11px]">
                <li>Incomplete Part No (e.g. <code>451004</code>, <code>8701</code> &rarr; <code>008701</code>, <code>45/46</code> &rarr; <code>U100</code>)</li>
                <li>Misspellings (e.g. <code>Olfex Clasic 4g 0.75</code>, <code>Uniplys 1x70</code>)</li>
                <li>Shielded specs (checks <code>LIYCY</code> first, suggests <code>110 CY</code> if size unavailable)</li>
                <li>Technical specs, series, or partial description</li>
              </ul>
            </div>

            <div className="flex flex-col gap-2">
              <label className="text-xs font-bold text-slate-700">Customer Requirement / Partial Part No:</label>
              <textarea
                className="w-full h-24 text-xs p-2.5 border border-slate-300 rounded-lg focus:border-indigo-500 focus:ring-1 focus:ring-indigo-500 outline-none"
                placeholder="e.g. Olfex shielded 4 core 2.5 sqmm&#10;or 4510043&#10;or 8701"
                value={quickQuery}
                onChange={e => setQuickQuery(e.target.value)}
                onKeyDown={e => {
                  if (e.key === 'Enter' && !e.shiftKey) {
                    e.preventDefault();
                    handleQuickPartSearch();
                  }
                }}
              />
              <div className="flex items-center gap-2">
                <label className="text-xs font-semibold text-slate-700">Qty:</label>
                <input
                  type="number"
                  min={1}
                  value={quickQty}
                  onChange={e => setQuickQty(Math.max(1, parseInt(e.target.value, 10) || 1))}
                  className="w-20 text-xs px-2 py-1.5 border border-slate-300 rounded-lg"
                />
                <button
                  type="button"
                  onClick={handleQuickPartSearch}
                  disabled={isProcessing || !quickQuery.trim()}
                  className="flex-1 bg-indigo-600 text-white text-xs font-bold py-2 px-3 rounded-lg hover:bg-indigo-700 disabled:opacity-50 transition-colors"
                >
                  {isProcessing ? 'Searching Local DB...' : 'Find Matching Part Numbers'}
                </button>
              </div>
            </div>
          </div>
        ) : (
          /* === TAB 2: TEXT / IMAGE EXTRACTOR === */
          <>
            <p className="text-xs text-slate-600 bg-indigo-50 p-2.5 rounded-lg border border-indigo-100">
              Paste customer email text or screenshot/image below. AI extracts items and matches them strictly against your local product database (showing confidence &amp; alternatives).
            </p>

            <div className="flex flex-col gap-2">
              <label className="text-xs font-bold text-slate-700">Paste Text / Email:</label>
              <textarea
                className="w-full h-32 text-xs p-2.5 border border-slate-300 rounded-lg focus:border-indigo-500 focus:ring-1 focus:ring-indigo-500 outline-none"
                placeholder="e.g. Please quote&#10;1. Olfex Classic 110 4G0.75 - 500 mtr&#10;2. Shielded cable 4x2.5 - 200 mtr&#10;3. 4510043 - 100 mtr"
                value={textInput}
                onChange={e => setTextInput(e.target.value)}
              />
              <button
                type="button"
                onClick={handleProcessText}
                disabled={isProcessing || !textInput.trim()}
                className="w-full bg-indigo-600 text-white text-xs font-bold py-2 rounded-lg hover:bg-indigo-700 disabled:opacity-50"
              >
                {isProcessing ? 'Matching Local Catalog...' : 'Extract & Match Local Catalog'}
              </button>
            </div>

            <div className="relative flex py-2 items-center">
              <div className="flex-grow border-t border-slate-200"></div>
              <span className="flex-shrink-0 mx-2 text-slate-400 text-xs font-medium">OR</span>
              <div className="flex-grow border-t border-slate-200"></div>
            </div>

            <div className="flex flex-col gap-2">
              <label className="text-xs font-bold text-slate-700">Upload Image / Screenshot (or Ctrl+V paste):</label>
              <input
                type="file"
                accept="image/*"
                ref={fileInputRef}
                onChange={handleImageUpload}
                className="text-xs text-slate-600 file:mr-2 file:py-1.5 file:px-3 file:rounded-lg file:border-0 file:text-xs file:font-bold file:bg-indigo-50 file:text-indigo-700 hover:file:bg-indigo-100 cursor-pointer"
                disabled={isProcessing}
              />
              {isProcessing && <p className="text-xs text-indigo-600 font-semibold animate-pulse text-center mt-2">Analyzing &amp; matching local database...</p>}
            </div>
          </>
        )}
      </div>

      {/* Review Footer */}
      {reviewItems && (
        <div className="p-3 border-t border-slate-200 bg-slate-50 flex items-center justify-between gap-2 shrink-0">
          <div className="text-[11px] text-slate-600">
            <span className="font-bold text-slate-900">{readyCount}</span> of {reviewItems.length} ready
            {unresolvedCount > 0 && <span className="text-amber-700 font-semibold"> • {unresolvedCount} need selection</span>}
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setReviewItems(null)}
              className="px-3 py-1.5 text-xs font-semibold text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-100"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={handleConfirmAddToQuote}
              disabled={readyCount === 0}
              className="px-4 py-1.5 text-xs font-bold text-white bg-indigo-600 hover:bg-indigo-700 rounded-lg disabled:opacity-50 shadow-xs"
            >
              Add {readyCount > 0 ? `(${readyCount}) ` : ''}to Quote
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
