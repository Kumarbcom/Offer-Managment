import React, { useState, useEffect } from 'react';
import type { Product } from '../types';
import { useDebounce } from '../hooks/useDebounce';
import { searchProducts, productCacheByPartNo } from '../supabase';
import { searchLocalCatalogWithAI, type CandidateMatch, type SmartSearchResponse } from '../utils/productMatcher';
import { getPriceForDate } from '../utils/priceUtils';

interface ProductSearchModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSelect: (product: Product, discount: number) => void;
  quotationDate?: string;
}

export const ProductSearchModal: React.FC<ProductSearchModalProps> = ({ isOpen, onClose, onSelect, quotationDate }) => {
  const [searchTerm, setSearchTerm] = useState('');
  const [discount, setDiscount] = useState('0');
  const [useAISearch, setUseAISearch] = useState(true);
  const [candidateMatches, setCandidateMatches] = useState<CandidateMatch[]>([]);
  const [aiMeta, setAiMeta] = useState<Pick<SmartSearchResponse, 'appliedRules' | 'shieldedFallbackNote' | 'status'> | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const debouncedSearchTerm = useDebounce(searchTerm, 300);

  // Instant 0ms local cache preview on keystroke
  useEffect(() => {
    const clean = searchTerm.trim().toLowerCase();
    if (clean.length >= 2) {
      const padded = clean.length < 5 ? `00${clean}` : clean;
      const is4546 = /^(45|46)/.test(clean);
      const words = clean.split(/\s+/).filter(Boolean);
      const instant: CandidateMatch[] = [];
      for (const p of productCacheByPartNo.values()) {
        if ((p as any).isHydratedStub && (!p.prices || p.prices.length === 0)) continue;
        const pNo = (p.partNo || '').toLowerCase();
        const desc = (p.description || '').toLowerCase();
        const hit =
          pNo.includes(clean) ||
          (clean.length < 5 && pNo.startsWith(padded)) ||
          (is4546 && pNo.startsWith(clean) && pNo.endsWith('u100')) ||
          words.every(w => pNo.includes(w) || desc.includes(w));
        if (hit) {
          instant.push({
            product: p,
            confidence: pNo === clean || pNo === padded || pNo === `${clean}u100` ? 98 : 70,
            confidenceLevel: pNo === clean ? 'High' : 'Medium',
            matchReasons: ['Instant local catalog preview']
          });
          if (instant.length >= 30) break;
        }
      }
      if (instant.length > 0) {
        setCandidateMatches(instant);
      }
    } else if (clean.length === 0) {
      setCandidateMatches([]);
      setAiMeta(null);
    }
  }, [searchTerm]);

  useEffect(() => {
    const clean = debouncedSearchTerm.trim();
    if (clean.length < 2) {
      return;
    }

    let isCancelled = false;
    const performSearch = async () => {
      setIsLoading(true);
      try {
        if (useAISearch) {
          const res = await searchLocalCatalogWithAI(clean, true);
          if (!isCancelled) {
            setCandidateMatches(res.candidates);
            setAiMeta({
              appliedRules: res.appliedRules,
              shieldedFallbackNote: res.shieldedFallbackNote,
              status: res.status
            });
          }
        } else {
          const results = await searchProducts(clean);
          if (!isCancelled) {
            setCandidateMatches(
              results.map(p => ({
                product: p,
                confidence: p.partNo.toLowerCase() === clean.toLowerCase() ? 100 : 75,
                confidenceLevel: p.partNo.toLowerCase() === clean.toLowerCase() ? 'High' : 'Medium',
                matchReasons: ['Standard catalog search']
              }))
            );
            setAiMeta(null);
          }
        }
      } finally {
        if (!isCancelled) setIsLoading(false);
      }
    };
    performSearch();
    return () => { isCancelled = true; };
  }, [debouncedSearchTerm, useAISearch]);

  const handleClear = () => {
    setSearchTerm('');
    setDiscount('0');
    setCandidateMatches([]);
    setAiMeta(null);
  };

  const handleSelect = (product: Product) => {
    onSelect(product, parseFloat(discount) || 0);
  };

  const getConfidenceBadge = (conf: number, level: string) => {
    const cls = conf >= 80
      ? 'bg-emerald-100 text-emerald-800 border-emerald-300'
      : conf >= 50
      ? 'bg-amber-100 text-amber-800 border-amber-300'
      : 'bg-rose-100 text-rose-800 border-rose-300';
    return (
      <span className={`inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-bold border ${cls}`}>
        {conf}% {level}
      </span>
    );
  };

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 bg-black bg-opacity-50 z-50 flex justify-center items-start pt-10 p-4">
      <div className="bg-white p-6 rounded-xl shadow-2xl w-full max-w-6xl max-h-[88vh] flex flex-col">
        <div className="flex justify-between items-center mb-3">
          <div className="flex items-center gap-2.5 flex-wrap">
            <h2 className="text-xl font-bold text-gray-900">Search Part No</h2>
            <span className="text-[11px] font-bold px-2 py-0.5 rounded-full bg-indigo-50 text-indigo-700 border border-indigo-200">
              Local Database Only • No External Web Search
            </span>
          </div>
          <button onClick={onClose} className="text-gray-500 hover:text-gray-800 text-3xl font-bold leading-none">&times;</button>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-12 gap-3 mb-3 pb-3 border-b border-gray-200 items-end">
          <div className="md:col-span-6">
            <label htmlFor="searchModalTerm" className="block text-xs font-bold text-gray-700 uppercase tracking-wide">
              Part No, Partial Code, Misspelling, Specs, or Series
            </label>
            <input
              type="text"
              id="searchModalTerm"
              value={searchTerm}
              onChange={e => setSearchTerm(e.target.value)}
              className="mt-1 block w-full px-3 py-2 border border-gray-300 rounded-lg shadow-xs focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500 text-sm"
              placeholder="e.g. 4510043, 8701, Olfex shielded 4x2.5, Unitronic LiYCY..."
              autoFocus
            />
          </div>
          <div className="md:col-span-2">
            <label htmlFor="discount" className="block text-xs font-bold text-gray-700 uppercase tracking-wide">Discount</label>
            <div className="relative mt-1">
              <input
                type="text"
                id="discount"
                value={discount}
                onChange={e => setDiscount(e.target.value)}
                className="block w-full px-3 py-2 border border-gray-300 rounded-lg shadow-xs focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500 text-sm"
              />
              <span className="absolute inset-y-0 right-0 pr-3 flex items-center text-gray-500 text-sm">%</span>
            </div>
          </div>
          <div className="md:col-span-2 flex items-center h-9">
            <label className="flex items-center gap-2 cursor-pointer select-none bg-indigo-50 hover:bg-indigo-100 border border-indigo-200 px-3 py-2 rounded-lg w-full justify-center">
              <input
                type="checkbox"
                checked={useAISearch}
                onChange={e => setUseAISearch(e.target.checked)}
                className="rounded text-indigo-600 focus:ring-indigo-500"
              />
              <span className="text-xs font-bold text-indigo-800">AI Smart Search</span>
            </label>
          </div>
          <div className="md:col-span-2">
            <button
              type="button"
              onClick={handleClear}
              className="w-full bg-gray-100 hover:bg-gray-200 text-gray-800 font-semibold py-2 px-4 border border-gray-300 rounded-lg shadow-xs text-xs h-9"
            >
              Clear
            </button>
          </div>
        </div>

        {/* AI Rules / Disambiguation Notice */}
        {aiMeta && (aiMeta.appliedRules.length > 0 || aiMeta.shieldedFallbackNote || aiMeta.status === 'ambiguous' || aiMeta.status === 'uncertain') && (
          <div className="mb-3 space-y-1.5">
            {aiMeta.appliedRules.length > 0 && (
              <div className="flex flex-wrap gap-1.5 items-center">
                <span className="text-[11px] font-bold text-slate-600">Applied Rules:</span>
                {aiMeta.appliedRules.map((r, i) => (
                  <span key={i} className="text-[11px] bg-blue-50 text-blue-800 border border-blue-200 px-2 py-0.5 rounded-md font-medium">
                    {r}
                  </span>
                ))}
              </div>
            )}
            {aiMeta.shieldedFallbackNote && (
              <div className="text-xs bg-amber-50 border border-amber-300 text-amber-950 px-3 py-1.5 rounded-lg font-semibold">
                ⚡ {aiMeta.shieldedFallbackNote}
              </div>
            )}
            {(aiMeta.status === 'ambiguous' || aiMeta.status === 'uncertain') && candidateMatches.length > 1 && (
              <div className="text-xs bg-indigo-50 border border-indigo-200 text-indigo-900 px-3 py-1.5 rounded-lg font-medium">
                Multiple matching products found in your local database — please review confidence &amp; details and click <strong>Select</strong> on the exact Part No.
              </div>
            )}
          </div>
        )}

        <div className="flex-grow overflow-auto">
          {isLoading ? (
            <p className="text-indigo-600 font-medium text-center py-8 animate-pulse">Searching local product catalog...</p>
          ) : candidateMatches.length > 0 ? (
            <table className="min-w-full divide-y divide-gray-200">
              <thead className="bg-gray-50 sticky top-0 z-10">
                <tr>
                  <th scope="col" className="px-4 py-3 text-left text-xs font-bold text-gray-600 uppercase tracking-wider">Part No</th>
                  <th scope="col" className="px-4 py-3 text-left text-xs font-bold text-gray-600 uppercase tracking-wider">Description</th>
                  <th scope="col" className="px-4 py-3 text-left text-xs font-bold text-gray-600 uppercase tracking-wider">Confidence &amp; Match Details</th>
                  <th scope="col" className="px-4 py-3 text-right text-xs font-bold text-gray-600 uppercase tracking-wider">LP</th>
                  <th scope="col" className="px-4 py-3 text-right text-xs font-bold text-gray-600 uppercase tracking-wider">SP</th>
                  <th scope="col" className="px-4 py-3 text-right text-xs font-bold text-gray-600 uppercase tracking-wider">Net Price</th>
                  <th scope="col" className="px-4 py-3 text-center text-xs font-bold text-gray-600 uppercase tracking-wider">Actions</th>
                </tr>
              </thead>
              <tbody className="bg-white divide-y divide-gray-200">
                {candidateMatches.map(({ product, confidence, confidenceLevel, matchReasons }) => {
                  const targetDate = quotationDate || new Date().toISOString().split('T')[0];
                  const currentPrice = getPriceForDate(product, targetDate);
                  const discountValue = parseFloat(discount) || 0;
                  const priceToUse = currentPrice ? (currentPrice.lp > 0 ? currentPrice.lp : currentPrice.sp) : 0;
                  const discountPrice = priceToUse * (1 - discountValue / 100);

                  return (
                    <tr key={`${product.id}_${product.partNo}`} className="hover:bg-indigo-50/40 transition-colors">
                      <td className="px-4 py-3 whitespace-nowrap text-sm font-mono font-bold text-gray-900">
                        <div className="flex items-center gap-2">
                          {product.imageUrl ? (
                            <img src={product.imageUrl} alt={product.partNo} className="w-8 h-8 object-contain rounded bg-slate-50 border border-slate-100" onError={(e) => { (e.target as HTMLElement).style.display = 'none'; }} />
                          ) : null}
                          <span>{product.partNo}</span>
                        </div>
                      </td>
                      <td className="px-4 py-3 text-xs text-gray-700 max-w-xs">{product.description}</td>
                      <td className="px-4 py-3 text-xs">
                        <div className="flex flex-col gap-1 items-start">
                          {getConfidenceBadge(confidence, confidenceLevel)}
                          <div className="flex flex-wrap gap-1">
                            {matchReasons.map((reason, idx) => (
                              <span key={idx} className="text-[10px] bg-slate-100 text-slate-700 px-1.5 py-0.5 rounded border border-slate-200">
                                {reason}
                              </span>
                            ))}
                          </div>
                        </div>
                      </td>
                      <td className="px-4 py-3 whitespace-nowrap text-xs text-right font-mono text-gray-700">₹{currentPrice && currentPrice.lp > 0 ? currentPrice.lp.toFixed(2) : (currentPrice && currentPrice.sp > 0 ? '0.00' : 'N/A')}</td>
                      <td className="px-4 py-3 whitespace-nowrap text-xs text-right font-mono text-gray-700">{currentPrice && (currentPrice.sp > 0 || currentPrice.lp > 0) ? `₹${(Number(currentPrice.sp) || 0).toFixed(2)}` : '₹0.00'}</td>
                      <td className="px-4 py-3 whitespace-nowrap text-xs text-right font-mono text-gray-900 font-bold">₹{discountPrice.toFixed(2)}</td>
                      <td className="px-4 py-3 whitespace-nowrap text-center text-sm font-medium">
                        <button
                          type="button"
                          onClick={() => handleSelect(product)}
                          className="text-white bg-indigo-600 hover:bg-indigo-700 px-3 py-1.5 rounded-lg text-xs font-bold shadow-xs transition-colors"
                        >
                          Select
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          ) : (
            <p className="text-gray-500 text-center py-8 text-sm">
              {debouncedSearchTerm.trim().length >= 2
                ? 'No matching products found in your local product database.'
                : 'Type at least 2 characters (or a partial Part No / spec / misspelled series) to search.'}
            </p>
          )}
        </div>
      </div>
    </div>
  );
};
