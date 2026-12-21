






import React, { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import type { Product, PriceEntry, User } from '../types';
import { UOMS, PLANTS } from '../constants';
import { ProductAddModal } from './ProductAddModal';
import { ImageZoomModal } from './ImageZoomModal';
import { getProductsPaginated, addProductsBatch, deleteProductsBatch, updateProduct, getProductsByPartNos, getProductsByIds, fetchAllProductsForExport, getNextProductId } from '../supabase';
import { parseProductDate, getPriceForDate } from '../utils/priceUtils';
import { searchLocalCatalogWithAI, type SmartSearchResponse } from '../utils/productMatcher';

declare var XLSX: any;

interface ProductManagerProps {
    currentUser: User;
}

type SortByType = 'id' | 'partNo' | 'description' | 'hsnCode' | 'price';
type SortOrderType = 'asc' | 'desc';

const PAGE_LIMIT = 50;

const getCurrentPrice = (product: Product): PriceEntry | null => {
    return getPriceForDate(product, new Date());
};

const getEffectivePriceValue = (product: Product): number => {
    const price = getCurrentPrice(product);
    if (!price) return 0;
    return price.lp > 0 ? price.lp : price.sp;
};

// Memoized ModernProductRow component matching user mockup design
const ModernProductRow = React.memo(({ 
    product, 
    isSelected, 
    onSelect, 
    onEdit, 
    onDelete, 
    onZoomImage 
}: { 
    product: Product; 
    isSelected: boolean; 
    onSelect: (id: number) => void; 
    onEdit: (product: Product) => void; 
    onDelete: (id: number) => void; 
    onZoomImage?: (p: Product) => void; 
}) => {
    const currentPrice = getCurrentPrice(product);
    const lp = currentPrice?.lp || 0;
    const sp = currentPrice?.sp || 0;
    
    return (
        <tr className={`border-b border-slate-100 hover:bg-blue-50/20 transition-colors group ${
            isSelected ? 'bg-blue-50/60' : 'bg-white'
        }`}>
            {/* Checkbox */}
            <td className="px-3 py-2.5 text-center w-12">
                <input 
                    type="checkbox" 
                    className="h-4 w-4 rounded border-slate-300 text-blue-600 focus:ring-blue-500 cursor-pointer" 
                    checked={isSelected} 
                    onChange={() => onSelect(product.id)} 
                    aria-label={`Select product ${product.partNo}`}
                />
            </td>

            {/* Product: Image on Left + Part No & Description */}
            <td className="px-4 py-2.5 w-[38%] min-w-[340px]">
                <div className="flex items-center gap-3">
                    {/* Modern Image Container */}
                    <div className="relative shrink-0 w-12 h-9 rounded-lg bg-white border border-slate-200/80 shadow-2xs flex items-center justify-center overflow-hidden group/img p-0.5">
                        {product.imageUrl ? (
                            <img 
                                src={product.imageUrl} 
                                alt={product.partNo} 
                                onClick={() => onZoomImage?.(product)}
                                className="w-full h-full object-contain cursor-zoom-in group-hover/img:scale-105 transition-transform duration-200" 
                                onError={(e) => { (e.target as HTMLElement).style.display = 'none'; }}
                                title="Click to zoom image"
                            />
                        ) : (
                            <div className="w-full h-full flex flex-col items-center justify-center bg-slate-50 text-slate-300">
                                <svg className="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                                    <rect width="18" height="18" x="3" y="3" rx="2" ry="2"/>
                                    <circle cx="9" cy="9" r="2"/>
                                    <path d="m21 15-3.086-3.086a2 2 0 0 0-2.828 0L6 21"/>
                                </svg>
                            </div>
                        )}
                    </div>

                    {/* Part No & Description */}
                    <div className="min-w-0 flex-1">
                        <span 
                            className="font-mono font-bold text-slate-900 text-xs hover:text-blue-600 cursor-pointer transition-colors block" 
                            onClick={() => onEdit(product)}
                            title="Click to edit product"
                        >
                            {product.partNo}
                        </span>
                        <div className="text-[11px] text-slate-500 font-medium truncate max-w-sm sm:max-w-md" title={product.description}>
                            {product.description}
                        </div>
                    </div>
                </div>
            </td>

            {/* HSN Code */}
            <td className="px-3 py-2.5 text-center w-[10%]">
                {product.hsnCode ? (
                    <span className="font-mono text-xs text-slate-700 font-medium">
                        {product.hsnCode}
                    </span>
                ) : (
                    <span className="text-slate-300 text-xs">—</span>
                )}
            </td>

            {/* List Price */}
            <td className="px-4 py-2.5 text-right w-[13%] whitespace-nowrap">
                {Number(lp) > 0 ? (
                    <span className="font-mono font-bold text-slate-900 text-xs">
                        ₹{Number(lp).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                    </span>
                ) : (
                    <span className="text-slate-300 text-xs font-mono">—</span>
                )}
            </td>

            {/* Selling Price */}
            <td className="px-4 py-2.5 text-right w-[11%] whitespace-nowrap">
                {Number(sp) > 0 ? (
                    <span className="font-mono text-slate-600 text-xs">
                        ₹{Number(sp).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                    </span>
                ) : Number(lp) > 0 ? (
                    <span className="font-mono text-slate-400 text-xs">
                        ₹0.00
                    </span>
                ) : (
                    <span className="text-slate-300 text-xs font-mono">—</span>
                )}
            </td>

            {/* UOM - Soft blue circle/pill */}
            <td className="px-2 py-2.5 text-center w-[7%]">
                {product.uom ? (
                    <span className="inline-flex items-center justify-center min-w-[24px] px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-blue-50 text-blue-600 font-mono">
                        {product.uom}
                    </span>
                ) : (
                    <span className="text-slate-300 text-xs font-mono">—</span>
                )}
            </td>

            {/* Plant - Soft green circle/pill */}
            <td className="px-2 py-2.5 text-center w-[9%]">
                {product.plant ? (
                    <span className="inline-flex items-center justify-center px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-emerald-50 text-emerald-600 font-mono">
                        {product.plant}
                    </span>
                ) : (
                    <span className="text-slate-300 text-xs font-mono">—</span>
                )}
            </td>

            {/* Weight */}
            <td className="px-3 py-2.5 text-right w-[8%] whitespace-nowrap">
                {product.weight > 0 ? (
                    <span className="text-slate-600 font-mono text-xs font-medium">
                        {product.weight} Kg/KM
                    </span>
                ) : (
                    <span className="text-slate-300 font-mono text-xs">—</span>
                )}
            </td>

            {/* Actions - Soft circular buttons */}
            <td className="px-3 py-2.5 text-center w-[8%] min-w-[85px] whitespace-nowrap">
                <div className="flex items-center justify-center gap-1.5">
                    {/* Edit Button: Soft Blue Circle */}
                    <button 
                        onClick={() => onEdit(product)} 
                        className="w-7 h-7 rounded-full text-blue-600 hover:text-blue-700 bg-blue-50 hover:bg-blue-100 flex items-center justify-center transition-all shadow-2xs hover:scale-105 cursor-pointer" 
                        title="Edit Product"
                    >
                        <svg className="w-3.5 h-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                            <path d="M12 20h9"/>
                            <path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z"/>
                        </svg>
                    </button>
                    
                    {/* Delete Button: Soft Pink/Red Circle */}
                    <button 
                        onClick={() => onDelete(product.id)} 
                        className="w-7 h-7 rounded-full text-rose-500 hover:text-rose-600 bg-rose-50 hover:bg-rose-100 flex items-center justify-center transition-all shadow-2xs hover:scale-105 cursor-pointer" 
                        title="Delete Product"
                    >
                        <svg className="w-3.5 h-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                            <path d="M3 6h18"/>
                            <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6"/>
                            <path d="M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/>
                            <line x1="10" y1="11" x2="10" y2="17"/>
                            <line x1="14" y1="11" x2="14" y2="17"/>
                        </svg>
                    </button>
                </div>
            </td>
        </tr>
    );
});

// Memoized ExcelProductRow component matching User Screenshot:
// Part No, Description, HSN Code, UOM, MFG, Weight, then Date-wise LP & SP
const ExcelProductRow = React.memo(({ 
    product, 
    index, 
    isSelected, 
    dateKeys,
    onSelect, 
    onEdit, 
    onDelete, 
    onZoomImage 
}: { 
    product: Product; 
    index: number; 
    isSelected: boolean; 
    dateKeys: { key: string; label: string }[];
    onSelect: (id: number) => void; 
    onEdit: (product: Product) => void; 
    onDelete: (id: number) => void; 
    onZoomImage?: (p: Product) => void; 
}) => {
    const priceMap = useMemo(() => {
        const map = new Map<string, PriceEntry>();
        (product.prices || []).forEach(pr => {
            if (pr.validFrom) {
                const k = parseToYYYYMMDD(pr.validFrom);
                if (k) map.set(k, pr);
            }
        });
        return map;
    }, [product.prices]);
    
    return (
        <tr className={`border-b border-slate-300 transition-colors h-7.5 text-xs ${
            isSelected ? 'bg-emerald-100/70 font-semibold' : 'hover:bg-emerald-50/40 bg-white'
        }`}>
            {/* Excel Row Header # */}
            <td className="px-1 text-center bg-[#f8f9fa] border-r border-slate-300 text-slate-600 font-mono text-[11px] font-bold select-none w-10">
                {index + 1}
            </td>
            {/* Checkbox */}
            <td className="px-2 text-center border-r border-slate-300 w-8">
                <input 
                    type="checkbox" 
                    className="h-3.5 w-3.5 rounded border-slate-300 text-[#107c41] focus:ring-[#107c41] cursor-pointer" 
                    checked={isSelected} 
                    onChange={() => onSelect(product.id)} 
                    aria-label={`Select product ${product.partNo}`}
                />
            </td>
            {/* ID */}
            <td className="px-2 border-r border-slate-300 text-slate-500 font-mono text-center w-14">
                #{product.id}
            </td>
            {/* Image (Compact Thumbnail if exists, or dash) */}
            <td className="px-1 border-r border-slate-300 text-center w-12">
                {product.imageUrl ? (
                    <img 
                        src={product.imageUrl} 
                        alt={product.partNo} 
                        onClick={() => onZoomImage?.(product)}
                        className="w-6 h-6 object-contain rounded bg-white border border-slate-300 cursor-zoom-in hover:scale-125 transition-transform shadow-2xs mx-auto" 
                        onError={(e) => { (e.target as HTMLElement).style.display = 'none'; }}
                        title="Click to zoom image"
                    />
                ) : (
                    <span className="text-slate-300 text-xs">—</span>
                )}
            </td>
            {/* Part No - Prominent, Bold, and Never Truncated */}
            <td className="px-2 border-r border-slate-300 font-mono font-bold text-slate-900 text-xs sm:text-sm min-w-[130px] whitespace-nowrap">
                <span 
                    className="hover:text-[#107c41] cursor-pointer" 
                    onClick={() => onEdit(product)}
                    title="Click to edit product"
                >
                    {product.partNo}
                </span>
            </td>
            {/* Description */}
            <td className="px-2 border-r border-slate-300 text-slate-800 min-w-[220px] max-w-sm truncate" title={product.description}>
                {product.description}
            </td>
            {/* HSN Code */}
            <td className="px-2 border-r border-slate-300 text-slate-600 font-mono text-center w-24">
                {product.hsnCode || ''}
            </td>
            {/* UOM */}
            <td className="px-1 border-r border-slate-300 text-center font-mono text-slate-700 w-14">
                {product.uom || ''}
            </td>
            {/* MFG */}
            <td className="px-1 border-r border-slate-300 text-center font-mono text-slate-700 w-16">
                {product.plant || ''}
            </td>
            {/* Weight */}
            <td className="px-2 border-r border-slate-300 text-right font-mono text-slate-600 w-20 whitespace-nowrap">
                {product.weight > 0 ? product.weight : ''}
            </td>
            {/* Date-wise LP & SP columns matching Image 2 */}
            {dateKeys.map(date => {
                const pr = priceMap.get(date.key);
                return (
                    <React.Fragment key={date.key}>
                        <td className="px-2 border-r border-slate-300 text-right font-mono font-bold text-slate-900 min-w-[85px] whitespace-nowrap">
                            {pr && pr.lp > 0 ? Number(pr.lp).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : '-'}
                        </td>
                        <td className="px-2 border-r border-slate-300 text-right font-mono text-slate-600 min-w-[85px] whitespace-nowrap">
                            {pr && pr.sp > 0 ? Number(pr.sp).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : pr && pr.lp > 0 ? '0.00' : '-'}
                        </td>
                    </React.Fragment>
                );
            })}
            {/* Actions */}
            <td className="px-2 text-center w-20 whitespace-nowrap sticky right-0 bg-white/95 border-l border-slate-200">
                <div className="flex items-center justify-center gap-1.5">
                    <button 
                        onClick={() => onEdit(product)} 
                        className="p-1.5 rounded-lg text-slate-500 hover:text-indigo-600 hover:bg-indigo-50 border border-transparent hover:border-indigo-200 transition-all shadow-2xs group/btn" 
                        title="Edit Product"
                    >
                        <svg className="w-3.5 h-3.5 transition-transform group-hover/btn:scale-110" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="M12 20h9"/><path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z"/></svg>
                    </button>
                    <button 
                        onClick={() => onDelete(product.id)} 
                        className="p-1.5 rounded-lg text-slate-500 hover:text-rose-600 hover:bg-rose-50 border border-transparent hover:border-rose-200 transition-all shadow-2xs group/btn" 
                        title="Delete Product"
                    >
                        <svg className="w-3.5 h-3.5 transition-transform group-hover/btn:scale-110" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="M3 6h18"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6"/><path d="M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/><line x1="10" y1="11" x2="10" y2="17"/><line x1="14" y1="11" x2="14" y2="17"/></svg>
                    </button>
                </div>
            </td>
        </tr>
    );
});


const formatToDDMMYYYY = (val: any): string => {
  if (!val) return '';
  const s = String(val).trim();
  if (/^\d{2}\.\d{2}\.\d{4}$/.test(s)) return s;
  if (/^\d{2}-\d{2}-\d{4}$/.test(s)) return s.replace(/-/g, '.');
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) {
    const [y, m, d] = s.split('T')[0].split('-');
    return `${d.padStart(2, '0')}.${m.padStart(2, '0')}.${y}`;
  }
  const d = new Date(val);
  if (isNaN(d.getTime())) return s;
  const day = String(d.getDate()).padStart(2, '0');
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const year = d.getFullYear();
  return `${day}.${month}.${year}`;
};

const parseToYYYYMMDD = (val: any): string => {
  if (!val) return '';
  if (typeof val === 'number' && val > 1) {
    const d = new Date(Math.round((val - 25569) * 86400 * 1000));
    return isNaN(d.getTime()) ? '' : d.toISOString().split('T')[0];
  }
  const s = String(val).trim();
  if (!s || s === '-' || s === '—') return '';
  const ddmmyyyyMatch = s.match(/^(\d{1,2})[-\/\.](\d{1,2})[-\/\.](\d{4})$/);
  if (ddmmyyyyMatch) {
    const day = ddmmyyyyMatch[1].padStart(2, '0');
    const month = ddmmyyyyMatch[2].padStart(2, '0');
    const year = ddmmyyyyMatch[3];
    return `${year}-${month}-${day}`;
  }
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  const d = new Date(s);
  if (!isNaN(d.getTime())) return d.toISOString().split('T')[0];
  return '';
};

// Module-level cache for instantaneous (0ms) product table loading
let cachedProductsList: Product[] = [];
let cachedProductsHasMore = true;

export const ProductManager: React.FC<ProductManagerProps> = ({ currentUser }) => {
  const [displayedProducts, setDisplayedProducts] = useState<Product[]>(cachedProductsList);
  const [isLoading, setIsLoading] = useState(cachedProductsList.length === 0);
  const [isLoadingMore, setIsLoadingMore] = useState(false);
  const [hasMore, setHasMore] = useState(cachedProductsHasMore);
  const [currentPage, setCurrentPage] = useState(1);

  const [searchTerm, setSearchTerm] = useState('');
  const [searchDescription, setSearchDescription] = useState('');
  // Default sort to 'price' as requested for searches, though we default the UI to 'lp' behavior manually
  const [sortBy, setSortBy] = useState<SortByType>('price'); 
  const [sortOrder, setSortOrder] = useState<SortOrderType>('asc');
  const [discount, setDiscount] = useState<string>('0'); // Mobile discount state
  
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [productToEdit, setProductToEdit] = useState<Product | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const priceUpdateInputRef = useRef<HTMLInputElement>(null);
  const imageUpdateInputRef = useRef<HTMLInputElement>(null);
  const bulkImageFilesInputRef = useRef<HTMLInputElement>(null);
  const [isUploading, setIsUploading] = useState(false);
  const [uploadProgress, setUploadProgress] = useState<string>('');
  const [selectedProductIds, setSelectedProductIds] = useState<Set<number>>(new Set());
  const [zoomedProduct, setZoomedProduct] = useState<Product | null>(null);
  const debounceTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const isInitialMount = useRef(true);
  
  const [isMobile, setIsMobile] = useState(window.innerWidth < 768);
  const [viewMode, setViewMode] = useState<'excel' | 'modern'>(() => {
    return (localStorage.getItem('products_view_mode') as 'excel' | 'modern') || 'excel';
  });
  const [activeDropdown, setActiveDropdown] = useState<'export' | 'update' | 'template' | null>(null);
  const [isAISearchOpen, setIsAISearchOpen] = useState(false);
  const [aiQuery, setAiQuery] = useState('');
  const [isAISearching, setIsAISearching] = useState(false);
  const [aiResponse, setAiResponse] = useState<SmartSearchResponse | null>(null);
  const canManageProducts = currentUser.role !== 'Sales Person';

  const handleRunAIMasterSearch = async () => {
    if (!aiQuery.trim()) return;
    setIsAISearching(true);
    try {
      const res = await searchLocalCatalogWithAI(aiQuery.trim(), true);
      setAiResponse(res);
      if (res.candidates.length > 0) {
        setDisplayedProducts(res.candidates.map(c => c.product));
        setHasMore(false);
      }
    } catch (e) {
      console.error('AI master search error:', e);
    } finally {
      setIsAISearching(false);
    }
  };

  useEffect(() => {
    const handleResize = () => setIsMobile(window.innerWidth < 768);
    const handleClickOutside = (e: MouseEvent) => {
      if (!(e.target as HTMLElement).closest('.toolbar-dropdown')) {
        setActiveDropdown(null);
      }
    };
    window.addEventListener('resize', handleResize);
    document.addEventListener('mousedown', handleClickOutside);
    return () => {
      window.removeEventListener('resize', handleResize);
      document.removeEventListener('mousedown', handleClickOutside);
    };
  }, []);

  const fetchProducts = useCallback(async (isLoadMore = false, showLoading = true) => {
    if (isLoadMore) {
        if (!hasMore || isLoadingMore) return;
        setIsLoadingMore(true);
    } else {
        if (showLoading) setIsLoading(true);
        setCurrentPage(1);
    }

    try {
        const pageToFetch = isLoadMore ? currentPage + 1 : 1;
        const offset = (pageToFetch - 1) * PAGE_LIMIT;

        // If sorting by price, we fall back to ID sorting on backend and sort client-side 
        // because price is nested in a JSON array.
        const backendSortBy = sortBy === 'price' ? 'id' : sortBy;
        
        const filters: any = {};
        if (isMobile) {
            // In mobile, the single 'searchTerm' input acts as a universal fuzzy search
            if (searchTerm) filters.universal = searchTerm;
        } else {
            if (searchTerm) filters.partNo = searchTerm;
            if (searchDescription) filters.description = searchDescription;
        }

        const result = await getProductsPaginated({
            pageLimit: PAGE_LIMIT,
            startAfterDoc: offset,
            sortBy: backendSortBy,
            sortOrder,
            filters: filters
        });
        
        setDisplayedProducts(prev => {
            const combined = isLoadMore ? [...prev, ...result.products] : result.products;
            // Client-side sort for price if selected
            if (sortBy === 'price') {
                return combined.sort((a, b) => {
                    const priceA = getEffectivePriceValue(a);
                    const priceB = getEffectivePriceValue(b);
                    return sortOrder === 'asc' ? priceA - priceB : priceB - priceA;
                });
            }
            return combined;
        });

        if (!isLoadMore && !searchTerm && !searchDescription) {
            cachedProductsList = result.products;
            cachedProductsHasMore = result.products.length === PAGE_LIMIT;
        }

        setCurrentPage(pageToFetch);
        setHasMore(result.products.length === PAGE_LIMIT);

    } catch (error) {
        console.error("Failed to fetch products:", error);
        alert(error instanceof Error ? error.message : "Error fetching products. See console for details.");
    } finally {
        setIsLoading(false);
        setIsLoadingMore(false);
    }
  }, [sortBy, sortOrder, searchTerm, searchDescription, hasMore, isLoadingMore, currentPage, isMobile]);


  useEffect(() => {
    if (isInitialMount.current) {
      isInitialMount.current = false;
      // If we have cached products and no search filters, revalidate quietly in background (0ms UI, no loading spinner)
      const hasInitialCache = cachedProductsList.length > 0 && !searchTerm && !searchDescription;
      fetchProducts(false, !hasInitialCache);
      return;
    }

    if (debounceTimeoutRef.current) clearTimeout(debounceTimeoutRef.current);
    debounceTimeoutRef.current = setTimeout(() => {
      fetchProducts(false, true);
    }, 300); 

    return () => { if (debounceTimeoutRef.current) clearTimeout(debounceTimeoutRef.current) };
  }, [searchTerm, searchDescription, sortBy, sortOrder, isMobile]);


  const handleAddNew = useCallback(() => { setProductToEdit(null); setIsModalOpen(true); }, []);
  const handleEdit = useCallback(async (product: Product) => {
    let p = product;
    if (!p.prices || !Array.isArray(p.prices) || p.prices.length === 0) {
      if (p.id) {
        const fresh = await getProductsByIds([p.id]);
        if (fresh && fresh.length > 0) p = fresh[0];
      }
    }
    setProductToEdit(p);
    setIsModalOpen(true);
  }, []);

  const handleDelete = useCallback(async (id: number) => {
    if (window.confirm('Are you sure you want to delete this product? This action cannot be undone.')) {
        await deleteProductsBatch([id]);
        setDisplayedProducts(prev => prev.filter(p => p.id !== id));
        cachedProductsList = cachedProductsList.filter(p => p.id !== id);
    }
  }, []);

  const handleCloseModal = useCallback(() => { setIsModalOpen(false); setProductToEdit(null); }, []);

  const handleSaveProduct = useCallback(async (product: Product) => {
    if (productToEdit) {
      await updateProduct(product);
      setDisplayedProducts(prev => prev.map(p => p.id === product.id ? product : p));
      cachedProductsList = cachedProductsList.map(p => p.id === product.id ? product : p);
    } else {
      await addProductsBatch([product]);
      setSearchTerm(product.partNo);
      setDisplayedProducts(prev => [product, ...prev.filter(p => p.id !== product.id)]);
      cachedProductsList = [product, ...cachedProductsList.filter(p => p.id !== product.id)];
    }
    handleCloseModal();
  }, [productToEdit, handleCloseModal]);
  
  // Download Template for adding new products to catalog
  const handleDownloadTemplate = () => {
    const templateData = [
      {
        "ID": "",
        "Image": "",
        "Part No": "1119004",
        "Description": "ÖLFLEX® CLASSIC 110 4G0,5",
        "HSN Code": "85444990",
        "UOM": "M",
        "Plant": "TRDN",
        "Weight": 0.054,
        "LP": 106.18,
        "SP": 0,
        "Valid From": formatToDDMMYYYY(new Date().toISOString().split('T')[0]),
        "Valid To": "31.12.9999"
      },
      {
        "ID": "",
        "Image": "",
        "Part No": "4520012U100",
        "Description": "ÖLFLEX® UNIPLUS 1X2.5 BK",
        "HSN Code": "85444990",
        "UOM": "M",
        "Plant": "TRDN",
        "Weight": 0.045,
        "LP": 77.47,
        "SP": 0,
        "Valid From": formatToDDMMYYYY(new Date().toISOString().split('T')[0]),
        "Valid To": "31.12.9999"
      }
    ];
    const ws = XLSX.utils.json_to_sheet(templateData);
    const range = ws['!ref'] ? XLSX.utils.decode_range(ws['!ref']) : null;
    if (range) {
      for (let r = range.s.r; r <= range.e.r; r++) {
        for (let c = 1; c <= range.e.c; c++) {
          const cell = ws[XLSX.utils.encode_cell({ r, c })];
          if (cell && typeof cell.v === 'number') {
            cell.z = '#,##0.00';
          }
        }
      }
    }
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, "New_Products_Template");
    XLSX.writeFile(wb, "New_Products_Template.xlsx");
  };
  
  // Format products for export matching User Request:
  // Row 1: base cols (ID, Image, Part No, Description, HSN Code, UOM, MFG, Weight) empty, then Valid From dates merged over LP & SP
  // Row 2: ID, Image, Part No, Description, HSN Code, UOM, MFG, Weight, LP, SP, LP, SP...
  // Row 3+: Product rows with date-wise prices formatted with thousand separator & 2 decimals
  // Uses ExcelJS with sparse cells so large catalogs never hit V8's flat-object property limit.
  const exportProductsToExcel = async (productsToExport: Product[], filename: string) => {
    const [{ default: ExcelJS }, { saveAs }] = await Promise.all([
      import('exceljs'),
      import('file-saver'),
    ]);

    // Collect and sort all unique validFrom dates descending (newest on left)
    const dateMap = new Map<string, string>(); // YYYY-MM-DD -> DD.MM.YYYY
    productsToExport.forEach(p => {
      (p.prices || []).forEach(price => {
        if (price.validFrom) {
          const key = parseToYYYYMMDD(price.validFrom);
          if (key && !dateMap.has(key)) {
            dateMap.set(key, formatToDDMMYYYY(key));
          }
        }
      });
    });

    const sortedDateKeys = Array.from(dateMap.keys()).sort((a, b) => b.localeCompare(a));
    if (sortedDateKeys.length === 0) {
      const todayKey = new Date().toISOString().split('T')[0];
      sortedDateKeys.push(todayKey);
      dateMap.set(todayKey, formatToDDMMYYYY(todayKey));
    }

    const headerRow1: any[] = ['', '', '', '', '', '', '', ''];
    const headerRow2: any[] = ['ID', 'Image', 'Part No', 'Description', 'HSN Code', 'UOM', 'Plant', 'Weight'];

    sortedDateKeys.forEach((key) => {
      const displayDate = dateMap.get(key) || key;
      headerRow1.push(displayDate, '');
      headerRow2.push('LP', 'SP');
    });

    const workbook = new ExcelJS.Workbook();
    const worksheet = workbook.addWorksheet('Products');

    const r1 = worksheet.addRow(headerRow1);
    const r2 = worksheet.addRow(headerRow2);
    r1.font = { bold: true };
    r2.font = { bold: true };

    sortedDateKeys.forEach((_, idx) => {
      const startCol1Based = 9 + idx * 2;
      worksheet.mergeCells(1, startCol1Based, 1, startCol1Based + 1);
    });

    const totalCols = 8 + sortedDateKeys.length * 2;
    const dateIndexByKey = new Map<string, number>();
    sortedDateKeys.forEach((k, idx) => dateIndexByKey.set(k, idx));

    productsToExport.forEach(p => {
      const rowValues: any[] = new Array(totalCols);
      rowValues[0] = p.id;
      rowValues[1] = p.imageUrl || '';
      rowValues[2] = p.partNo;
      rowValues[3] = p.description;
      rowValues[4] = p.hsnCode || '';
      rowValues[5] = p.uom || '';
      rowValues[6] = p.plant || '';
      if (p.weight > 0) rowValues[7] = Number(p.weight);

      (p.prices || []).forEach(pr => {
        if (!pr.validFrom) return;
        const k = parseToYYYYMMDD(pr.validFrom);
        const dateIdx = k ? dateIndexByKey.get(k) : undefined;
        if (dateIdx === undefined) return;
        const lpColIdx = 8 + dateIdx * 2;
        if (pr.lp > 0) {
          rowValues[lpColIdx] = Number(pr.lp);
          rowValues[lpColIdx + 1] = pr.sp > 0 ? Number(pr.sp) : 0;
        } else if (pr.sp > 0) {
          rowValues[lpColIdx + 1] = Number(pr.sp);
        }
      });

      const excelRow = worksheet.addRow(rowValues);
      if (p.weight > 0) {
        excelRow.getCell(8).numFmt = '#,##0.00';
      }
      (p.prices || []).forEach(pr => {
        if (!pr.validFrom) return;
        const k = parseToYYYYMMDD(pr.validFrom);
        const dateIdx = k ? dateIndexByKey.get(k) : undefined;
        if (dateIdx === undefined) return;
        const lpColNum = 9 + dateIdx * 2;
        if (pr.lp > 0) {
          excelRow.getCell(lpColNum).numFmt = '#,##0.00';
          excelRow.getCell(lpColNum + 1).numFmt = '#,##0.00';
        } else if (pr.sp > 0) {
          excelRow.getCell(lpColNum + 1).numFmt = '#,##0.00';
        }
      });
    });

    const colWidths = [8, 26, 16, 38, 12, 8, 8, 10];
    sortedDateKeys.forEach(() => {
      colWidths.push(13, 13);
    });
    colWidths.forEach((w, idx) => {
      worksheet.getColumn(idx + 1).width = w;
    });

    const buffer = await workbook.xlsx.writeBuffer();
    saveAs(new Blob([buffer], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }), filename);
  };

  const handleExportVisible = async () => {
    try {
      await exportProductsToExcel(displayedProducts, "Products_Visible_Export.xlsx");
    } catch (error) {
      alert(error instanceof Error ? error.message : "Failed to export visible products");
    }
  };

  const handleExportAll = async () => {
    setIsUploading(true);
    setUploadProgress('Fetching all products for export...');
    try {
      const allProducts = await fetchAllProductsForExport();
      setUploadProgress(`Generating Excel for ${allProducts.length} products...`);
      await exportProductsToExcel(allProducts, "Products_All_Catalog_Export.xlsx");
    } catch (error) {
      alert(error instanceof Error ? error.message : "Failed to export all products");
    } finally {
      setIsUploading(false);
      setUploadProgress('');
    }
  };

  // Generate Price Update Template with ID, Image, existing price, and thousand separator formatting
  const handleExportPriceList = async () => {
      setIsUploading(true);
      setUploadProgress('Generating update template with existing products...');
      try {
          const [allProducts, { default: ExcelJS }, { saveAs }] = await Promise.all([
            fetchAllProductsForExport(),
            import('exceljs'),
            import('file-saver'),
          ]);
          const todayDateStr = formatToDDMMYYYY(new Date().toISOString().split('T')[0]);
          const workbook = new ExcelJS.Workbook();
          const worksheet = workbook.addWorksheet('Price_Update_Template');
          const headers = ['ID', 'Image', 'Part No', 'Description', 'HSN Code', 'UOM', 'Plant', 'Weight', 'LP', 'SP', 'Valid From', 'Valid To'];
          const headerRow = worksheet.addRow(headers);
          headerRow.font = { bold: true };

          allProducts.forEach(product => {
              const currentPrice = getCurrentPrice(product);
              const row = worksheet.addRow([
                  product.id,
                  product.imageUrl || '',
                  product.partNo,
                  product.description,
                  product.hsnCode || '',
                  product.uom || '',
                  product.plant || '',
                  product.weight > 0 ? product.weight : '',
                  currentPrice && currentPrice.lp > 0 ? currentPrice.lp : 0,
                  currentPrice && currentPrice.sp > 0 ? currentPrice.sp : 0,
                  currentPrice && currentPrice.validFrom ? formatToDDMMYYYY(currentPrice.validFrom) : todayDateStr,
                  currentPrice && currentPrice.validTo ? formatToDDMMYYYY(currentPrice.validTo) : '31.12.9999'
              ]);
              if (product.weight > 0) row.getCell(8).numFmt = '#,##0.00';
              row.getCell(9).numFmt = '#,##0.00';
              row.getCell(10).numFmt = '#,##0.00';
          });

          const dateTag = new Date().toISOString().split('T')[0];
          const buffer = await workbook.xlsx.writeBuffer();
          saveAs(new Blob([buffer], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }), `Price_Update_Template_${dateTag}.xlsx`);
      } catch (error) {
          alert(error instanceof Error ? error.message : "Failed to export price list");
      } finally {
          setIsUploading(false);
          setUploadProgress('');
      }
  };

  const handleDownloadImageTemplate = async (mode: 'all' | 'visible' = 'all') => {
    setIsUploading(true);
    setUploadProgress('Fetching products for image template...');
    try {
      let productsList: Product[] = [];
      if (mode === 'all') {
        productsList = await fetchAllProductsForExport();
      } else {
        productsList = displayedProducts;
      }

      const dataToExport = productsList.map(p => ({
        'Part No': p.partNo,
        'Description': p.description,
        'ImageURL': p.imageUrl || ''
      }));
      const defaultData = dataToExport.length > 0 ? dataToExport : [
        { 'Part No': '', 'Description': '', 'ImageURL': '' }
      ];
      const ws = XLSX.utils.json_to_sheet(defaultData);
      const wb = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(wb, ws, "Product_Images");
      XLSX.writeFile(wb, mode === 'all' ? "All_Products_Image_Template.xlsx" : "Visible_Products_Image_Template.xlsx");
    } catch (error) {
      console.error("Failed to generate image template:", error);
      alert(error instanceof Error ? error.message : "Failed to generate image template.");
    } finally {
      setIsUploading(false);
      setUploadProgress('');
    }
  };

  const handleImageUpdateUpload = (file: File) => {
    const reader = new FileReader();
    reader.onload = async (e) => {
      const data = e.target?.result;
      if (!data) return;
      setIsUploading(true);
      setUploadProgress('Reading image upload file...');
      try {
        const workbook = XLSX.read(data, { type: 'array' });
        const sheetName = workbook.SheetNames[0];
        const worksheet = workbook.Sheets[sheetName];
        const json: any[] = XLSX.utils.sheet_to_json(worksheet);

        const rowsWithImages = json.filter(row => {
          const partNo = String(row['Part No'] || row['PartNo'] || row['partNo'] || '').trim();
          const imgUrl = String(row['ImageURL'] || row['ImageUrl'] || row['image_url'] || row['Image URL'] || '').trim();
          return partNo && imgUrl;
        });

        if (rowsWithImages.length === 0) {
          alert("No valid rows with 'Part No' and 'ImageURL' found in the file.");
          setIsUploading(false);
          setUploadProgress('');
          return;
        }

        const localPathRows = rowsWithImages.filter(row => {
          const imgUrl = String(row['ImageURL'] || row['ImageUrl'] || row['image_url'] || row['Image URL'] || '').trim();
          return /^(?:[a-zA-Z]:[\\/]|file:\/\/|\\\\)/i.test(imgUrl);
        });

        if (localPathRows.length > 0 && localPathRows.length === rowsWithImages.length) {
          alert(`Warning: The ImageURL column in your file contains local computer paths (like "C:\\Users\\...").\n\nWeb browsers cannot load files directly from local computer paths for security reasons.\n\nTo upload photos from your computer, please click the "Upload Image Files" button to select the image files directly!`);
          setIsUploading(false);
          setUploadProgress('');
          return;
        }

        const partNos = rowsWithImages.map(row => String(row['Part No'] || row['PartNo'] || row['partNo'] || '').trim());
        const CHUNK_SIZE = 100;
        let updatedCount = 0;

        for (let i = 0; i < partNos.length; i += CHUNK_SIZE) {
          const chunkPartNos = partNos.slice(i, i + CHUNK_SIZE);
          setUploadProgress(`Updating images for products ${i + 1} to ${Math.min(i + CHUNK_SIZE, partNos.length)} of ${partNos.length}...`);
          const products = await getProductsByPartNos(chunkPartNos);
          const productsToUpdate: Product[] = [];

          for (const product of products) {
            const row = rowsWithImages.find(r => String(r['Part No'] || r['PartNo'] || r['partNo'] || '').trim() === product.partNo);
            if (!row) continue;
            const newImgUrl = String(row['ImageURL'] || row['ImageUrl'] || row['image_url'] || row['Image URL'] || '').trim();
            productsToUpdate.push({ ...product, imageUrl: newImgUrl });
          }

          if (productsToUpdate.length > 0) {
            await addProductsBatch(productsToUpdate);
            updatedCount += productsToUpdate.length;
          }
        }

        alert(`Successfully updated images for ${updatedCount} products.`);
        fetchProducts(false);
      } catch (error) {
        console.error("Image upload error:", error);
        alert(error instanceof Error ? error.message : "Failed to process image updates.");
      } finally {
        setIsUploading(false);
        setUploadProgress('');
      }
    };
    reader.readAsArrayBuffer(file);
  };

  const handleBulkImageFilesUpload = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const files = event.target.files;
    if (!files || files.length === 0) return;
    
    const fileList = Array.from(files);
    setIsUploading(true);
    setUploadProgress(`Processing ${fileList.length} image files...`);

    try {
      // Fetch all products so we can match filenames to part numbers
      const allProducts = await fetchAllProductsForExport();
      const productMapByPartNo = new Map<string, Product>();
      allProducts.forEach(p => {
        if (p.partNo) {
          productMapByPartNo.set(p.partNo.trim().toLowerCase(), p);
        }
      });

      const matchedUpdates: Product[] = [];
      let skippedCount = 0;

      const compressImageFile = (file: File): Promise<string> => {
        return new Promise((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = (e) => {
            const img = new Image();
            img.onload = () => {
              const maxDim = 250;
              let width = img.width;
              let height = img.height;
              if (width > maxDim || height > maxDim) {
                if (width > height) {
                  height = Math.round((height * maxDim) / width);
                  width = maxDim;
                } else {
                  width = Math.round((width * maxDim) / height);
                  height = maxDim;
                }
              }
              const canvas = document.createElement('canvas');
              canvas.width = width;
              canvas.height = height;
              const ctx = canvas.getContext('2d');
              if (ctx) {
                ctx.drawImage(img, 0, 0, width, height);
                resolve(canvas.toDataURL('image/jpeg', 0.85));
              } else {
                resolve(e.target?.result as string);
              }
            };
            img.onerror = () => reject(new Error('Failed to load image'));
            img.src = e.target?.result as string;
          };
          reader.onerror = reject;
          reader.readAsDataURL(file);
        });
      };

      for (let i = 0; i < fileList.length; i++) {
        const file = fileList[i];
        setUploadProgress(`Matching and optimizing image ${i + 1} of ${fileList.length} (${file.name})...`);
        
        const baseName = file.name.substring(0, file.name.lastIndexOf('.')) || file.name;
        
        // Exact match by partNo
        let matchedProduct = productMapByPartNo.get(baseName.trim().toLowerCase());
        
        // Substring match (e.g. "OELFLEX_221803_Product_1" contains "221803")
        if (!matchedProduct) {
          for (const [partNoKey, prod] of productMapByPartNo.entries()) {
            if (partNoKey.length >= 4 && baseName.toLowerCase().includes(partNoKey)) {
              matchedProduct = prod;
              break;
            }
          }
        }

        if (matchedProduct) {
          const compressedDataUrl = await compressImageFile(file);
          matchedUpdates.push({ ...matchedProduct, imageUrl: compressedDataUrl });
        } else {
          skippedCount++;
        }
      }

      if (matchedUpdates.length === 0) {
        alert(`None of the ${fileList.length} image files matched any product Part Numbers. Please ensure file names match or include the Part No (e.g. "221803.jpg").`);
        return;
      }

      const CHUNK_SIZE = 50;
      for (let i = 0; i < matchedUpdates.length; i += CHUNK_SIZE) {
        const chunk = matchedUpdates.slice(i, i + CHUNK_SIZE);
        setUploadProgress(`Saving images ${i + 1} to ${Math.min(i + CHUNK_SIZE, matchedUpdates.length)} of ${matchedUpdates.length}...`);
        await addProductsBatch(chunk);
      }

      alert(`Successfully uploaded images for ${matchedUpdates.length} products!${skippedCount > 0 ? ` (${skippedCount} files did not match any Part No)` : ''}`);
      fetchProducts(false);

    } catch (err) {
      console.error("Bulk image upload error:", err);
      alert(err instanceof Error ? err.message : "Bulk image upload failed.");
    } finally {
      setIsUploading(false);
      setUploadProgress('');
      event.target.value = '';
    }
  };

  const handlePriceUpdateUpload = (file: File) => {
      const reader = new FileReader();
      reader.onload = async (e) => {
          const data = e.target?.result;
          if (!data) return;
          setIsUploading(true);
          setUploadProgress('Analyzing price update file...');
          
          try {
              const workbook = XLSX.read(data, { type: 'array' });
              const sheetName = workbook.SheetNames[0];
              const worksheet = workbook.Sheets[sheetName];
              const rawAOA: any[][] = XLSX.utils.sheet_to_json(worksheet, { header: 1, defval: '' });
              
              if (!rawAOA || rawAOA.length < 2) {
                  alert("File appears to be empty or does not have enough rows.");
                  setIsUploading(false);
                  setUploadProgress('');
                  return;
              }

              interface ParsedItem {
                  partNo: string;
                  description?: string;
                  hsnCode?: string;
                  uom?: string;
                  plant?: string;
                  weight?: number;
                  imageUrl?: string;
                  prices: { lp: number; sp: number; validFrom: string; validTo?: string }[];
              }

              const itemsMap = new Map<string, ParsedItem>();

              // Check if Format 1: Multi-date Pivoted Export (Row 0 has dates like 11.09.2026, Row 1 has LP, SP headers)
              const row0 = rawAOA[0] || [];
              const row1 = rawAOA[1] || [];
              
              const isPivoted = row0.some((cell, colIdx) => {
                  const s = parseToYYYYMMDD(cell);
                  return Boolean(s && /^\d{4}-\d{2}-\d{2}$/.test(s) && colIdx >= 5);
              });

              if (isPivoted) {
                  // Find column indexes in Row 1
                  let partNoCol = 2;
                  let descCol = 3;
                  let hsnCol = 4;
                  let uomCol = 5;
                  let plantCol = 6;
                  let weightCol = 7;
                  let imageCol = -1;

                  row1.forEach((cell, idx) => {
                      const h = String(cell || '').toLowerCase().replace(/[\s_\-]/g, '');
                      if (h === 'partno' || h === 'partnumber') partNoCol = idx;
                      else if (h === 'description' || h === 'desc') descCol = idx;
                      else if (h.includes('hsn')) hsnCol = idx;
                      else if (h === 'uom') uomCol = idx;
                      else if (h === 'mfg' || h === 'plant') plantCol = idx;
                      else if (h === 'weight') weightCol = idx;
                      else if (h.includes('image')) imageCol = idx;
                  });

                  // Detect date pairs from row 0 & row 1
                  interface DatePair {
                      dateStr: string;
                      lpCol: number;
                      spCol: number;
                  }
                  const datePairs: DatePair[] = [];
                  for (let c = 0; c < row0.length; c++) {
                      const parsed = parseToYYYYMMDD(row0[c]);
                      if (parsed && /^\d{4}-\d{2}-\d{2}$/.test(parsed)) {
                          let lpCol = -1;
                          let spCol = -1;
                          const hCurr = String(row1[c] || '').trim().toUpperCase();
                          const hNext = String(row1[c + 1] || '').trim().toUpperCase();
                          if (hCurr === 'LP' || hCurr === 'ALP') {
                              lpCol = c;
                              if (hNext === 'SP' || hNext === 'SPQ') {
                                  spCol = c + 1;
                              }
                          } else if (hCurr === 'SP' || hCurr === 'SPQ') {
                              spCol = c;
                          } else {
                              lpCol = c;
                          }
                          datePairs.push({ dateStr: parsed, lpCol, spCol });
                      }
                  }

                  // Parse data rows starting from row index 2
                  for (let r = 2; r < rawAOA.length; r++) {
                      const row = rawAOA[r];
                      const partNo = String(row[partNoCol] || '').trim();
                      if (!partNo) continue;
                      const desc = String(row[descCol] || '').trim();
                      if (desc.toLowerCase().includes('cutting charge') || desc.toLowerCase().includes('not in range')) continue;

                      const hsn = String(row[hsnCol] || '').trim();
                      const uom = String(row[uomCol] || '').trim();
                      const plant = String(row[plantCol] || '').trim();
                      const weightNum = parseFloat(String(row[weightCol] || '').replace(/,/g, ''));

                      const itemPrices: { lp: number; sp: number; validFrom: string }[] = [];
                      for (const pair of datePairs) {
                          const rawLP = pair.lpCol >= 0 ? row[pair.lpCol] : undefined;
                          const rawSP = pair.spCol >= 0 ? row[pair.spCol] : undefined;
                          const lpVal = rawLP !== undefined && rawLP !== '' && rawLP !== '-' ? parseFloat(String(rawLP).replace(/,/g, '')) : NaN;
                          const spVal = rawSP !== undefined && rawSP !== '' && rawSP !== '-' ? parseFloat(String(rawSP).replace(/,/g, '')) : NaN;
                          
                          if ((!isNaN(lpVal) && lpVal > 0) || (!isNaN(spVal) && spVal > 0)) {
                              itemPrices.push({
                                  lp: !isNaN(lpVal) ? lpVal : 0,
                                  sp: !isNaN(spVal) ? spVal : 0,
                                  validFrom: pair.dateStr
                              });
                          }
                      }

                      itemsMap.set(partNo.toLowerCase(), {
                          partNo,
                          description: desc,
                          hsnCode: hsn,
                          uom,
                          plant,
                          weight: !isNaN(weightNum) ? weightNum : undefined,
                          imageUrl: imageCol >= 0 && row[imageCol] ? String(row[imageCol]).trim() : undefined,
                          prices: itemPrices
                      });
                  }
              } else {
                  // Format 2: Tabular template (Row 0 has headers: Part No, Description, HSN Code, UOM, MFG, Weight, LP, SP, Valid From, Valid To)
                  const jsonRows: any[] = XLSX.utils.sheet_to_json(worksheet);
                  const todayStr = new Date().toISOString().split('T')[0];

                  for (const row of jsonRows) {
                      const partNo = String(row['Part No'] ?? row['PartNo'] ?? row['partNo'] ?? row['Article Number'] ?? row['ArticleNumber'] ?? '').trim();
                      if (!partNo) continue;
                      const desc = String(row['Description'] ?? row['description'] ?? row['Article Description'] ?? row['ArticleDescription'] ?? '').trim();
                      if (desc.toLowerCase().includes('cutting charge') || desc.toLowerCase().includes('not in range')) continue;

                      const rawLP = row['LP'] ?? row['LP (List Price)'] ?? row['List Price'] ?? row['New LP'] ?? row['ALP in Rs/Unit'] ?? row['ALP in Rs/Unit\n'] ?? row['ALP'];
                      const rawSP = row['SP'] ?? row['SPQ'] ?? row['SP (Special Price)'] ?? row['Special Price'] ?? row['New SP'];
                      const rawFrom = row['Valid From'] ?? row['ValidFrom'] ?? row['New Valid From'];
                      const rawTo = row['Valid To'] ?? row['ValidTo'] ?? row['Valid Upto'] ?? row['ValidUpto'] ?? row['New Valid To'] ?? row['New Valid Upto'];
                      const rawImg = row['Image'] ?? row['ImageURL'] ?? row['imageUrl'] ?? row['Image URL'];
                      const rawHSN = row['HSN Code'] ?? row['HSNCode'] ?? row['HSN'];
                      const rawUOM = row['UOM'] ?? row['uom'];
                      const rawPlant = row['MFG'] ?? row['Plant'] ?? row['plant'];
                      const rawWeight = row['Weight'] ?? row['weight'];

                      const lpVal = rawLP !== undefined && rawLP !== '' && rawLP !== '-' ? parseFloat(String(rawLP).replace(/,/g, '')) : NaN;
                      const spVal = rawSP !== undefined && rawSP !== '' && rawSP !== '-' ? parseFloat(String(rawSP).replace(/,/g, '')) : NaN;
                      const parsedFrom = parseToYYYYMMDD(rawFrom);
                      const parsedTo = parseToYYYYMMDD(rawTo);
                      const weightNum = rawWeight !== undefined && rawWeight !== '' ? parseFloat(String(rawWeight).replace(/,/g, '')) : NaN;

                      const key = partNo.toLowerCase();
                      let existingItem = itemsMap.get(key);
                      if (!existingItem) {
                          existingItem = {
                              partNo,
                              description: desc,
                              hsnCode: rawHSN ? String(rawHSN).trim() : undefined,
                              uom: rawUOM ? String(rawUOM).trim() : undefined,
                              plant: rawPlant ? String(rawPlant).trim() : undefined,
                              weight: !isNaN(weightNum) ? weightNum : undefined,
                              imageUrl: rawImg ? String(rawImg).trim() : undefined,
                              prices: []
                          };
                          itemsMap.set(key, existingItem);
                      }

                      if ((!isNaN(lpVal) && lpVal > 0) || (!isNaN(spVal) && spVal > 0) || parsedFrom) {
                          existingItem.prices.push({
                              lp: !isNaN(lpVal) ? lpVal : 0,
                              sp: !isNaN(spVal) ? spVal : 0,
                              validFrom: parsedFrom || todayStr,
                              validTo: parsedTo || '9999-12-31'
                          });
                      }
                  }
              }

              const allParsedItems = Array.from(itemsMap.values());
              if (allParsedItems.length === 0) {
                  alert("No valid product rows found in the file. Please check column headers (e.g. 'Part No', 'LP', 'SP', 'Valid From').");
                  setIsUploading(false);
                  setUploadProgress('');
                  return;
              }

              // Get next product ID in case there are new products to insert
              let nextId = await getNextProductId();
              const partNos = allParsedItems.map(item => item.partNo);
              const CHUNK_SIZE = 100;
              let updatedCount = 0;
              let createdCount = 0;

              for (let i = 0; i < partNos.length; i += CHUNK_SIZE) {
                  const chunkPartNos = partNos.slice(i, i + CHUNK_SIZE);
                  setUploadProgress(`Processing & updating products ${i + 1} to ${Math.min(i + CHUNK_SIZE, partNos.length)} of ${partNos.length}...`);

                  const existingProducts = await getProductsByPartNos(chunkPartNos);
                  const existingMap = new Map<string, Product>();
                  existingProducts.forEach(p => existingMap.set(p.partNo.trim().toLowerCase(), p));

                  const productsToSave: Product[] = [];

                  for (const pNo of chunkPartNos) {
                      const item = itemsMap.get(pNo.toLowerCase());
                      if (!item) continue;

                      const existing = existingMap.get(pNo.toLowerCase());
                      if (existing) {
                          // Update existing product and REPLACE existing price if validFrom matches!
                          let newPrices = [...(existing.prices || [])];

                          for (const upPrice of item.prices) {
                              const targetFrom = upPrice.validFrom;
                              const existingIdx = newPrices.findIndex(p => parseToYYYYMMDD(p.validFrom) === targetFrom);

                              if (existingIdx >= 0) {
                                  // REPLACE EXISTING PRICE
                                  newPrices[existingIdx] = {
                                      ...newPrices[existingIdx],
                                      lp: upPrice.lp,
                                      sp: upPrice.sp,
                                      validFrom: targetFrom,
                                      validTo: upPrice.validTo || newPrices[existingIdx].validTo || '9999-12-31'
                                  };
                              } else {
                                  // Add new date entry
                                  newPrices.push({
                                      lp: upPrice.lp,
                                      sp: upPrice.sp,
                                      validFrom: targetFrom,
                                      validTo: upPrice.validTo || '9999-12-31'
                                  });
                              }
                          }

                          // Filter out any price entries with missing or invalid validFrom
                          newPrices = newPrices.filter(pr => {
                              const k = parseToYYYYMMDD(pr.validFrom);
                              return Boolean(k && /^\d{4}-\d{2}-\d{2}$/.test(k));
                          });

                          // Sort chronologically and chain validTo safely
                          if (newPrices.length > 0) {
                              newPrices.sort((a, b) => new Date(a.validFrom).getTime() - new Date(b.validFrom).getTime());
                              for (let j = 0; j < newPrices.length - 1; j++) {
                                  const nextDate = new Date(newPrices[j + 1].validFrom);
                                  if (!isNaN(nextDate.getTime())) {
                                      nextDate.setDate(nextDate.getDate() - 1);
                                      if (!isNaN(nextDate.getTime())) {
                                          newPrices[j].validTo = nextDate.toISOString().split('T')[0];
                                      }
                                  }
                              }
                              newPrices[newPrices.length - 1].validTo = '9999-12-31';
                          }

                          const updatedProduct: Product = {
                              ...existing,
                              prices: newPrices,
                              description: item.description?.trim() || existing.description,
                              hsnCode: item.hsnCode !== undefined && item.hsnCode !== '' ? item.hsnCode.trim() : existing.hsnCode,
                              uom: (item.uom && UOMS.includes(item.uom.trim() as any) ? item.uom.trim() : existing.uom) as Product['uom'],
                              plant: (item.plant && PLANTS.includes(item.plant.trim() as any) ? item.plant.trim() : existing.plant) as Product['plant'],
                              weight: item.weight !== undefined && !isNaN(item.weight) && item.weight > 0 ? item.weight : existing.weight,
                              imageUrl: item.imageUrl?.trim() || existing.imageUrl
                          };
                          productsToSave.push(updatedProduct);
                          updatedCount++;
                      } else {
                          // Insert new product into database
                          const newProduct: Product = {
                              id: nextId++,
                              partNo: item.partNo.trim(),
                              description: item.description?.trim() || item.partNo.trim(),
                              hsnCode: item.hsnCode?.trim() || '',
                              uom: (item.uom && UOMS.includes(item.uom.trim() as any) ? item.uom.trim() : '') as Product['uom'],
                              plant: (item.plant && PLANTS.includes(item.plant.trim() as any) ? item.plant.trim() : '') as Product['plant'],
                              weight: item.weight && !isNaN(item.weight) ? item.weight : 0,
                              imageUrl: item.imageUrl?.trim() || '',
                              prices: item.prices.length > 0 ? item.prices : [{
                                  lp: 0,
                                  sp: 0,
                                  validFrom: new Date().toISOString().split('T')[0],
                                  validTo: '9999-12-31'
                              }]
                          };
                          productsToSave.push(newProduct);
                          createdCount++;
                      }
                  }

                  if (productsToSave.length > 0) {
                      await addProductsBatch(productsToSave);
                  }
              }

              alert(`Successfully saved to database:\n• ${updatedCount} existing products updated (prices replaced where valid from matched)\n• ${createdCount} new products created.`);
              cachedProductsList = [];
              fetchProducts(false); // Refresh grid
              
          } catch(error) {
              console.error("Price update error:", error);
              alert(error instanceof Error ? error.message : "Failed to process price updates.");
          } finally {
              setIsUploading(false);
              setUploadProgress('');
          }
      };
      reader.readAsArrayBuffer(file);
  };

  const handleFileUpload = (file: File) => {
    const reader = new FileReader();
    reader.onload = async (e) => {
      const data = e.target?.result;
      if (!data) return;

      setIsUploading(true);
      setUploadProgress('Reading and parsing file...');

      try {
        const workbook = XLSX.read(data, { type: 'array' });
        const sheetName = workbook.SheetNames[0];
        const worksheet = workbook.Sheets[sheetName];
        const json: any[] = XLSX.utils.sheet_to_json(worksheet);

        const productsByPartNo: Record<string, any[]> = {};
        json.forEach(row => {
          const partNo = String(row['Part No'] ?? row['PartNo'] ?? row['partNo'] ?? '').trim();
          const desc = String(row['Description'] ?? row['description'] ?? '').toLowerCase();
          
          if (desc.includes('cutting charge') || desc.includes('not in range')) {
            return; // Skip this product
          }

          if (partNo) {
            if (!productsByPartNo[partNo]) productsByPartNo[partNo] = [];
            productsByPartNo[partNo].push(row);
          }
        });

        const nextId = await getNextProductId();
        let newId = nextId - 1;

        const newProducts: Product[] = Object.values(productsByPartNo).map((rows): Product | null => {
          const firstRow = rows[0];
          const partNo = String(firstRow['Part No'] ?? firstRow['PartNo'] ?? firstRow['partNo'] ?? '').trim();
          const desc = String(firstRow['Description'] ?? firstRow['description'] ?? '').trim();
          if (!partNo || !desc) {
            console.warn(`Skipping product due to missing PartNo or Description.`);
            return null;
          }
          newId++;

          const prices: PriceEntry[] = rows.map(row => {
            const rawFrom = row['Valid From'] ?? row['ValidFrom'] ?? row['New Valid From'];
            const rawTo = row['Valid To'] ?? row['ValidTo'] ?? row['Valid Upto'] ?? row['ValidUpto'];
            const validFrom = parseToYYYYMMDD(rawFrom);
            if (!validFrom) return null;
            
            const rawLP = row['LP'] ?? row['LP (List Price)'] ?? row['List Price'] ?? 0;
            const rawSP = row['SP'] ?? row['SP (Special Price)'] ?? row['Special Price'] ?? 0;
            const lpNum = parseFloat(String(rawLP).replace(/,/g, '')) || 0;
            const spNum = parseFloat(String(rawSP).replace(/,/g, '')) || 0;

            return { 
              lp: lpNum, 
              sp: spNum, 
              validFrom: validFrom, 
              validTo: parseToYYYYMMDD(rawTo) || '9999-12-31' 
            };
          }).filter((p): p is PriceEntry => p !== null);

          if (prices.length === 0) return null;
          prices.sort((a, b) => new Date(a.validFrom).getTime() - new Date(b.validFrom).getTime());

          const rawPlant = firstRow['MFG'] ?? firstRow['Plant'] ?? firstRow['plant'];
          const rawHSN = firstRow['HSN Code'] ?? firstRow['HSNCode'] ?? firstRow['HSN'] ?? '';
          const rawWeight = parseFloat(String(firstRow['Weight'] ?? firstRow['weight'] ?? 0).replace(/,/g, '')) || 0;

          return {
            id: newId,
            partNo: partNo,
            description: desc,
            hsnCode: String(rawHSN),
            prices: prices,
            uom: (UOMS.find(u => u === firstRow['UOM']) || '') as Product['uom'],
            plant: (PLANTS.find(p => p === rawPlant) || '') as Product['plant'],
            weight: rawWeight,
            imageUrl: String(firstRow['ImageURL'] ?? firstRow['Image'] ?? firstRow['imageUrl'] ?? '').trim(),
          };
        }).filter((p): p is Product => p !== null);

        if (newProducts.length > 0) {
          const CHUNK_SIZE = 400;
          for (let i = 0; i < newProducts.length; i += CHUNK_SIZE) {
            const chunk = newProducts.slice(i, i + CHUNK_SIZE);
            setUploadProgress(`Uploading products ${i + 1} to ${Math.min(i + CHUNK_SIZE, newProducts.length)} of ${newProducts.length}...`);
            await addProductsBatch(chunk);
          }
          alert(`${newProducts.length} products imported successfully!`);
          fetchProducts(false);
        } else {
          alert('No valid products found in the file. Check column names (e.g., "Part No", "Description", "Valid From").');
        }
      } catch (error) {
        const errorMessage = error instanceof Error ? error.message : `An issue occurred during file processing. Please check the console for details.`;
        console.error("Error importing products:", error);
        alert(`Failed to import products.\n\nError: ${errorMessage}`);
      } finally {
        setIsUploading(false);
        setUploadProgress('');
      }
    };
    reader.onerror = (error) => {
      console.error("File reading error:", error);
      alert("Failed to read the file.");
      setIsUploading(false);
      setUploadProgress('');
    };
    reader.readAsArrayBuffer(file);
  };
  
  const handleUploadClick = () => { fileInputRef.current?.click(); };
  const handleFileChange = (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (file) {
      handleFileUpload(file);
      event.target.value = '';
    }
  };
  
  const handlePriceUpdateUploadClick = () => { priceUpdateInputRef.current?.click(); };
  const handlePriceUpdateFileChange = (event: React.ChangeEvent<HTMLInputElement>) => {
      const file = event.target.files?.[0];
      if (file) {
          handlePriceUpdateUpload(file);
          event.target.value = '';
      }
  };

  const handleImageUpdateUploadClick = () => { imageUpdateInputRef.current?.click(); };
  const handleImageUpdateFileChange = (event: React.ChangeEvent<HTMLInputElement>) => {
      const file = event.target.files?.[0];
      if (file) {
          handleImageUpdateUpload(file);
          event.target.value = '';
      }
  };

  const handleSelectOne = useCallback((id: number) => {
    setSelectedProductIds(prev => {
      const newSet = new Set(prev);
      if (newSet.has(id)) newSet.delete(id); else newSet.add(id);
      return newSet;
    });
  }, []);

  const handleSelectAll = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.checked) {
      setSelectedProductIds(new Set(displayedProducts.map(p => p.id)));
    } else {
      setSelectedProductIds(new Set());
    }
  };

  const handleDeleteSelected = async () => {
    if (selectedProductIds.size === 0) return;
    if (window.confirm(`Are you sure you want to delete ${selectedProductIds.size} selected product(s)?`)) {
      await deleteProductsBatch(Array.from(selectedProductIds));
      setDisplayedProducts(prev => prev.filter(p => !selectedProductIds.has(p.id)));
      setSelectedProductIds(new Set());
    }
  };

  const displayDateKeys = useMemo(() => {
    const dateMap = new Map<string, string>(); // YYYY-MM-DD -> DD.MM.YYYY
    displayedProducts.forEach(p => {
      (p.prices || []).forEach(price => {
        if (price.validFrom) {
          const key = parseToYYYYMMDD(price.validFrom);
          if (key && !dateMap.has(key)) {
            dateMap.set(key, formatToDDMMYYYY(key));
          }
        }
      });
    });
    const sorted = Array.from(dateMap.keys()).sort((a, b) => b.localeCompare(a));
    if (sorted.length === 0) {
      const todayKey = new Date().toISOString().split('T')[0];
      return [{ key: todayKey, label: formatToDDMMYYYY(todayKey) }];
    }
    return sorted.map(k => ({ key: k, label: dateMap.get(k) || k }));
  }, [displayedProducts]);

  const isAllSelected = selectedProductIds.size > 0 && selectedProductIds.size === displayedProducts.length;

  return (
    <div className="space-y-6">
      <div className="bg-white p-5 sm:p-6 rounded-3xl shadow-sm border border-slate-200/80">
         {/* Top Header with 3D Cube Icon, Title, Subtitle, and Action Buttons */}
         <div className="flex flex-wrap gap-4 justify-between items-center mb-6 pb-4 border-b border-slate-100">
            <div className="flex items-center gap-3.5 flex-wrap">
               {/* 3D Isometric Blue Cube Icon */}
               <div className="w-12 h-12 rounded-2xl bg-gradient-to-br from-blue-500 to-indigo-600 text-white flex items-center justify-center shadow-md shadow-blue-500/25 shrink-0">
                  <svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                     <path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16Z"/>
                     <polyline points="3.27 6.96 12 12.01 20.73 6.96"/>
                     <line x1="12" y1="22.08" x2="12" y2="12"/>
                  </svg>
               </div>
               <div>
                  <div className="flex items-center gap-2">
                     <h2 className="text-xl sm:text-2xl font-black text-slate-900 tracking-tight">Products</h2>
                     <span className="text-xs font-mono font-bold bg-blue-50 text-blue-600 px-2.5 py-0.5 rounded-full border border-blue-100">
                        {displayedProducts.length}
                     </span>
                  </div>
                  <p className="text-xs text-slate-400 font-medium">Manage your product catalogue</p>
               </div>

               {/* View Mode Toggle Pill (Modern View vs Excel Grid View) */}
               <div className="hidden sm:inline-flex items-center bg-slate-100/80 p-0.5 rounded-xl border border-slate-200/80 text-xs font-semibold shadow-2xs ml-2">
                  <button
                     type="button"
                     onClick={() => { setViewMode('modern'); localStorage.setItem('products_view_mode', 'modern'); }}
                     className={`flex items-center gap-1.5 px-3 py-1 rounded-lg transition-all ${
                        viewMode === 'modern' 
                          ? 'bg-white text-blue-700 shadow-xs font-bold' 
                          : 'text-slate-600 hover:text-slate-900'
                     }`}
                  >
                     <svg className="w-3.5 h-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><rect width="18" height="18" x="3" y="3" rx="2" ry="2"/><line x1="3" y1="9" x2="21" y2="9"/><line x1="9" y1="21" x2="9" y2="9"/></svg>
                     <span>Modern View</span>
                  </button>
                  <button
                     type="button"
                     onClick={() => { setViewMode('excel'); localStorage.setItem('products_view_mode', 'excel'); }}
                     className={`flex items-center gap-1.5 px-3 py-1 rounded-lg transition-all ${
                        viewMode === 'excel' 
                          ? 'bg-[#107c41] text-white shadow-xs font-bold' 
                          : 'text-slate-600 hover:text-slate-900'
                     }`}
                  >
                     <span className="font-sans font-black bg-white text-[#107c41] px-1 rounded text-[10px] leading-tight">X</span>
                     <span>Excel Grid View</span>
                  </button>
               </div>
            </div>

            {/* Mobile Actions: strictly ordered sequence */}
            {canManageProducts && (
            <div className="flex md:hidden gap-1.5 flex-wrap">
                <button onClick={handleAddNew} className="bg-blue-600 text-white px-2.5 py-1 rounded-lg text-xs font-bold shadow-xs">
                    + Add New
                </button>
                <button onClick={handleExportVisible} className="bg-teal-600 text-white px-2 py-1 rounded-lg text-xs font-semibold">
                    Export
                </button>
                <button onClick={handleExportPriceList} className="bg-amber-600 text-white px-2 py-1 rounded-lg text-xs font-semibold">
                    Update
                </button>
                <button onClick={handleDownloadTemplate} className="bg-sky-600 text-white px-2 py-1 rounded-lg text-xs font-semibold">
                    Template
                </button>
            </div>
            )}
            
            {/* Desktop Actions matching User Mockup: 1. Add items (New) -> 2. Export -> 3. Update -> 4. Template */}
            <div className="hidden md:flex flex-wrap gap-2 text-xs items-center">
                {/* 1. Add items (New) */}
                {canManageProducts && (
                    <button 
                        onClick={handleAddNew} 
                        disabled={isUploading} 
                        className="inline-flex items-center gap-2 bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-700 hover:to-indigo-700 text-white font-bold py-2 px-4 rounded-xl shadow-md shadow-blue-500/25 hover:shadow-lg transition-all active:scale-[0.98] disabled:opacity-50 text-xs cursor-pointer"
                    >
                        <span className="w-4 h-4 rounded-full bg-white/25 flex items-center justify-center shrink-0">
                            <svg xmlns="http://www.w3.org/2000/svg" width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round">
                                <line x1="12" y1="5" x2="12" y2="19"/>
                                <line x1="5" y1="12" x2="19" y2="12"/>
                            </svg>
                        </span>
                        <span className="tracking-wide">Add items (New)</span>
                    </button>
                )}

                {/* 2. Export (Dropdown with Date-Wise Options) */}
                <div className="relative toolbar-dropdown">
                    <button 
                        type="button"
                        onClick={() => setActiveDropdown(prev => prev === 'export' ? null : 'export')}
                        disabled={isUploading} 
                        className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-200/90 rounded-xl hover:bg-slate-50 transition-colors shadow-2xs disabled:opacity-50 cursor-pointer"
                    >
                        <svg className="w-3.5 h-3.5 text-slate-500" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg>
                        <span>Export</span>
                        <svg className="w-3 h-3 text-slate-400" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><polyline points="6 9 12 15 18 9"/></svg>
                    </button>
                    {activeDropdown === 'export' && (
                        <div className="absolute right-0 mt-1.5 w-64 bg-white border border-slate-200 rounded-xl shadow-xl z-30 py-1.5 text-xs animate-in fade-in zoom-in-95 duration-100">
                            <div className="px-3 py-1 text-[10px] font-bold text-slate-400 uppercase tracking-wider border-b border-slate-100 mb-1">
                                Export Options (Date-Wise Prices)
                            </div>
                            <button 
                                onClick={() => { setActiveDropdown(null); handleExportAll(); }} 
                                className="w-full text-left px-3 py-2 hover:bg-slate-50 text-slate-800 transition-colors flex flex-col"
                            >
                                <span className="font-semibold text-slate-900">📥 Export All Products (Date-wise)</span>
                                <span className="text-[10px] text-slate-500">ID, Image, Specs, and full price history by date</span>
                            </button>
                            <button 
                                onClick={() => { setActiveDropdown(null); handleExportVisible(); }} 
                                className="w-full text-left px-3 py-2 hover:bg-slate-50 text-slate-800 transition-colors flex flex-col border-t border-slate-50"
                            >
                                <span className="font-semibold text-slate-900">📄 Export Visible Products</span>
                                <span className="text-[10px] text-slate-500">Only the currently filtered/searched products</span>
                            </button>
                        </div>
                    )}
                </div>

                {/* 3. Update (Dropdown: Download Current Price Sheet & Upload Latest Prices) */}
                {canManageProducts && (
                    <div className="relative toolbar-dropdown">
                        <button 
                            type="button"
                            onClick={() => setActiveDropdown(prev => prev === 'update' ? null : 'update')}
                            disabled={isUploading} 
                            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-200/90 rounded-xl hover:bg-slate-50 transition-colors shadow-2xs disabled:opacity-50 cursor-pointer"
                        >
                            <svg className="w-3.5 h-3.5 text-amber-500" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M21 12a9 9 0 0 0-9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/><path d="M3 12a9 9 0 0 0 9 9 9.75 9.75 0 0 0 6.74-2.74L21 16"/><path d="M16 16h5v5"/></svg>
                            <span>Update</span>
                            <svg className="w-3 h-3 text-slate-400" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><polyline points="6 9 12 15 18 9"/></svg>
                        </button>
                        {activeDropdown === 'update' && (
                            <div className="absolute right-0 mt-1.5 w-72 bg-white border border-slate-200 rounded-xl shadow-xl z-30 py-1.5 text-xs animate-in fade-in zoom-in-95 duration-100">
                                <div className="px-3 py-1 text-[10px] font-bold text-slate-400 uppercase tracking-wider border-b border-slate-100 mb-1">
                                    Price & Spec Updates
                                </div>
                                <button 
                                    onClick={() => { setActiveDropdown(null); handleExportPriceList(); }} 
                                    className="w-full text-left px-3 py-2 hover:bg-amber-50 text-slate-800 transition-colors flex flex-col"
                                >
                                    <span className="font-semibold text-slate-900">📥 1. Download Price Update Sheet</span>
                                    <span className="text-[10px] text-slate-500">Outputs existing prices with today's effective date column</span>
                                </button>
                                <button 
                                    onClick={() => { setActiveDropdown(null); handlePriceUpdateUploadClick(); }} 
                                    className="w-full text-left px-3 py-2 hover:bg-amber-50 text-slate-800 transition-colors flex flex-col border-t border-slate-50"
                                >
                                    <span className="font-semibold text-slate-900">📤 2. Upload Price Updates</span>
                                    <span className="text-[10px] text-slate-500">Applies latest prices starting from the updated date</span>
                                </button>
                                
                                <div className="border-t border-slate-100 my-1 pt-1 px-3 text-[10px] font-bold text-slate-400 uppercase tracking-wider">
                                    Bulk Image Tools
                                </div>
                                <button 
                                    onClick={() => { setActiveDropdown(null); handleDownloadImageTemplate('all'); }} 
                                    className="w-full text-left px-3 py-1.5 hover:bg-purple-50 text-slate-700 transition-colors flex items-center gap-1.5"
                                >
                                    <span>🖼️</span>
                                    <span>Download Image URL Template</span>
                                </button>
                                <button 
                                    onClick={() => { setActiveDropdown(null); handleImageUpdateUploadClick(); }} 
                                    className="w-full text-left px-3 py-1.5 hover:bg-purple-50 text-slate-700 transition-colors flex items-center gap-1.5"
                                >
                                    <span>📤</span>
                                    <span>Upload Image URLs Excel</span>
                                </button>
                                <button 
                                    onClick={() => { setActiveDropdown(null); bulkImageFilesInputRef.current?.click(); }} 
                                    className="w-full text-left px-3 py-1.5 hover:bg-purple-50 text-slate-700 transition-colors flex items-center gap-1.5"
                                >
                                    <span>📁</span>
                                    <span>Upload Image Files (Auto-match)</span>
                                </button>
                            </div>
                        )}
                        <input type="file" ref={priceUpdateInputRef} onChange={handlePriceUpdateFileChange} className="hidden" accept=".xlsx, .xls"/>
                        <input type="file" ref={imageUpdateInputRef} onChange={handleImageUpdateFileChange} className="hidden" accept=".xlsx, .xls"/>
                        <input type="file" ref={bulkImageFilesInputRef} onChange={handleBulkImageFilesUpload} className="hidden" accept="image/*" multiple />
                    </div>
                )}

                {/* 4. Template (Dropdown: Download New Items Template & Upload New Items) */}
                <div className="relative toolbar-dropdown">
                    <button 
                        type="button"
                        onClick={() => setActiveDropdown(prev => prev === 'template' ? null : 'template')}
                        disabled={isUploading} 
                        className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-200/90 rounded-xl hover:bg-slate-50 transition-colors shadow-2xs disabled:opacity-50 cursor-pointer"
                    >
                        <svg className="w-3.5 h-3.5 text-slate-500" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="16" y1="13" x2="8" y2="13"/><line x1="16" y1="17" x2="8" y2="17"/><polyline points="10 9 9 9 8 9"/></svg>
                        <span>Template</span>
                        <svg className="w-3 h-3 text-slate-400" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><polyline points="6 9 12 15 18 9"/></svg>
                    </button>
                    {activeDropdown === 'template' && (
                        <div className="absolute right-0 mt-1.5 w-64 bg-white border border-slate-200 rounded-xl shadow-xl z-30 py-1.5 text-xs animate-in fade-in zoom-in-95 duration-100">
                            <div className="px-3 py-1 text-[10px] font-bold text-slate-400 uppercase tracking-wider border-b border-slate-100 mb-1">
                                Add New Items to Catalog
                            </div>
                            <button 
                                onClick={() => { setActiveDropdown(null); handleDownloadTemplate(); }} 
                                className="w-full text-left px-3 py-2 hover:bg-sky-50 text-slate-800 transition-colors flex flex-col"
                            >
                                <span className="font-semibold text-slate-900">📥 Download New Items Template</span>
                                <span className="text-[10px] text-slate-500">Includes all required fields and sample items</span>
                            </button>
                            <button 
                                onClick={() => { setActiveDropdown(null); handleUploadClick(); }} 
                                className="w-full text-left px-3 py-2 hover:bg-sky-50 text-slate-800 transition-colors flex flex-col border-t border-slate-50"
                            >
                                <span className="font-semibold text-slate-900">📤 Upload New Items Excel</span>
                                <span className="text-[10px] text-slate-500">Imports filled template to add items to catalog</span>
                            </button>
                        </div>
                    )}
                    <input type="file" ref={fileInputRef} onChange={handleFileChange} className="hidden" accept=".xlsx, .xls"/>
                </div>
            </div>
         </div>

         {isUploading && ( <div className="my-2 p-2 text-center text-sm font-semibold text-indigo-700 bg-indigo-100 rounded-md" role="status">{uploadProgress}</div> )}
         
         {selectedProductIds.size > 0 && (
            <div className="my-3 p-3 bg-rose-50 border border-rose-200 rounded-lg flex flex-wrap items-center gap-4">
              <div className="font-semibold text-rose-800">{selectedProductIds.size} product{selectedProductIds.size > 1 ? 's' : ''} selected.</div>
              <button onClick={handleDeleteSelected} className="bg-rose-600 hover:bg-rose-700 text-white font-semibold py-1.5 px-3 rounded-md transition duration-300 text-sm">Delete Selected</button>
            </div>
         )}
         
         {/* Mobile Search and Discount */}
         <div className="block md:hidden space-y-3 mb-4 border-b pb-4 border-slate-100">
             <div>
                <label className="text-xs font-bold text-black uppercase">Universal Search</label>
                <input 
                    type="text" 
                    value={searchTerm} 
                    onChange={e => setSearchTerm(e.target.value)} 
                    className="w-full mt-1 p-2 border border-slate-300 rounded text-sm focus:ring-2 focus:ring-blue-500 focus:outline-none text-black"
                    placeholder="Search Part No or Description..."
                />
             </div>
             <div>
                <label className="text-xs font-bold text-black uppercase">Discount %</label>
                <div className="relative">
                    <input 
                        type="number" 
                        value={discount} 
                        onChange={e => setDiscount(e.target.value)} 
                        className="w-full mt-1 p-2 border border-slate-300 rounded text-sm focus:ring-2 focus:ring-blue-500 focus:outline-none text-black"
                        placeholder="0"
                    />
                    <span className="absolute right-3 top-3 text-black text-sm">%</span>
                </div>
             </div>
         </div>

         {/* Header & Primary Action Buttons */}
         <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <button
              type="button"
              onClick={() => setIsAISearchOpen(prev => !prev)}
              className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-bold rounded-xl border transition-all shadow-2xs cursor-pointer ${
                isAISearchOpen
                  ? 'bg-indigo-600 text-white border-indigo-600'
                  : 'bg-indigo-50 text-indigo-800 border-indigo-200 hover:bg-indigo-100'
              }`}
            >
              <span>⚡ AI Part Number Search (Local DB Only)</span>
            </button>
            {aiResponse && (
              <button
                type="button"
                onClick={() => {
                  setAiResponse(null);
                  setAiQuery('');
                  fetchProducts(false, true);
                }}
                className="text-xs font-semibold text-slate-600 hover:text-slate-900 underline"
              >
                Reset to Normal Catalog View
              </button>
            )}
         </div>

         {isAISearchOpen && (
           <div className="mb-4 p-4 rounded-2xl bg-gradient-to-br from-indigo-50/90 to-slate-50 border border-indigo-200 shadow-xs space-y-3">
             <div className="flex flex-wrap items-center justify-between gap-2">
               <div>
                 <h3 className="text-xs font-extrabold text-indigo-950 uppercase tracking-wide">
                   Local-Only AI Part Number Search
                 </h3>
                 <p className="text-[11px] text-slate-600">
                   Searches strictly your website's product database (supports incomplete Part No, typos, specs, <code>45/46 → U100</code>, <code>&lt;5 chars → 00</code>, <code>Shielded → LIYCY / 110 CY</code>).
                 </p>
               </div>
               <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 border border-emerald-300">
                 Local Catalog Only • No External Web
               </span>
             </div>
             <div className="flex gap-2">
               <input
                 type="text"
                 value={aiQuery}
                 onChange={e => setAiQuery(e.target.value)}
                 onKeyDown={e => { if (e.key === 'Enter') handleRunAIMasterSearch(); }}
                 placeholder="e.g. 4510043, 8701, Olfex shielded 4x2.5, Unitronic LiYCY..."
                 className="flex-1 px-3 py-2 bg-white border border-indigo-200 rounded-xl text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-indigo-500/30"
               />
               <button
                 type="button"
                 onClick={handleRunAIMasterSearch}
                 disabled={isAISearching || !aiQuery.trim()}
                 className="px-4 py-2 bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold rounded-xl disabled:opacity-50 shadow-xs"
               >
                 {isAISearching ? 'Searching...' : 'AI Find'}
               </button>
             </div>

             {aiResponse && (
               <div className="space-y-2 pt-1">
                 {aiResponse.appliedRules.length > 0 && (
                   <div className="flex flex-wrap gap-1.5 items-center">
                     <span className="text-[10px] font-bold text-slate-600">Rules Applied:</span>
                     {aiResponse.appliedRules.map((r, i) => (
                       <span key={i} className="text-[10px] bg-white text-blue-800 border border-blue-200 px-2 py-0.5 rounded font-medium">{r}</span>
                     ))}
                   </div>
                 )}
                 {aiResponse.shieldedFallbackNote && (
                   <div className="text-xs bg-amber-100/80 border border-amber-300 text-amber-950 px-3 py-1.5 rounded-lg font-semibold">
                     ⚡ {aiResponse.shieldedFallbackNote}
                   </div>
                 )}
                 {aiResponse.candidates.length === 0 ? (
                   <p className="text-xs text-rose-700 font-semibold">No matching product found in local database for "{aiResponse.query}".</p>
                 ) : (
                   <div className="grid grid-cols-1 md:grid-cols-2 gap-2 max-h-64 overflow-y-auto pr-1">
                     {aiResponse.candidates.map(c => (
                       <div key={`${c.product.id}_${c.product.partNo}`} className="bg-white border border-slate-200 rounded-xl p-2.5 flex items-start justify-between gap-2 shadow-2xs">
                         <div className="min-w-0">
                           <div className="flex items-center gap-1.5 flex-wrap">
                             <span className="font-mono font-bold text-xs text-slate-900">{c.product.partNo}</span>
                             <span className={`text-[10px] font-bold px-1.5 py-0.2 rounded border ${
                               c.confidence >= 80 ? 'bg-emerald-100 text-emerald-800 border-emerald-300' :
                               c.confidence >= 50 ? 'bg-amber-100 text-amber-800 border-amber-300' :
                               'bg-rose-100 text-rose-800 border-rose-300'
                             }`}>
                               {c.confidence}% {c.confidenceLevel}
                             </span>
                           </div>
                           <p className="text-[11px] text-slate-700 truncate mt-0.5">{c.product.description}</p>
                           <div className="flex flex-wrap gap-1 mt-1">
                             {c.matchReasons.map((reason, idx) => (
                               <span key={idx} className="text-[9px] bg-slate-100 text-slate-700 px-1.5 py-0.5 rounded">{reason}</span>
                             ))}
                           </div>
                         </div>
                         <button
                           type="button"
                           onClick={() => handleEdit(c.product)}
                           className="text-[11px] font-bold text-indigo-700 hover:underline shrink-0"
                         >
                           Inspect
                         </button>
                       </div>
                     ))}
                   </div>
                 )}
               </div>
             )}
           </div>
         )}

         {/* Desktop Filters matching User Mockup with 4 Clean Input Pods */}
         <div className="hidden md:grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-3.5 mb-5">
            <div>
                <label htmlFor="searchTerm" className="block text-[11px] font-bold text-slate-700 uppercase tracking-wider mb-1.5">
                    Search Part No (use * for OR)
                </label>
                <div className="relative">
                    <input 
                        type="text" 
                        id="searchTerm" 
                        value={searchTerm} 
                        onChange={e => setSearchTerm(e.target.value)} 
                        className="block w-full pl-9 pr-3 py-2 bg-slate-50/70 border border-slate-200 rounded-2xl text-xs text-slate-900 shadow-2xs focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 font-mono transition-all" 
                        placeholder="e.g. OLFLEX*UNITRONIC" 
                    />
                    <svg className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-3 pointer-events-none" xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" stroke="currentColor"><circle cx="11" cy="11" r="8"/><path d="m21 21-4.35-4.35"/></svg>
                </div>
            </div>
            <div>
                <label htmlFor="searchDescription" className="block text-[11px] font-bold text-slate-700 uppercase tracking-wider mb-1.5">
                    Search Description (use * for OR)
                </label>
                <div className="relative">
                    <input 
                        type="text" 
                        id="searchDescription" 
                        value={searchDescription} 
                        onChange={e => setSearchDescription(e.target.value)} 
                        className="block w-full pl-9 pr-3 py-2 bg-slate-50/70 border border-slate-200 rounded-2xl text-xs text-slate-900 shadow-2xs focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 transition-all" 
                        placeholder="e.g. CABLE*POWER" 
                    />
                    <svg className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-3 pointer-events-none" xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" stroke="currentColor"><circle cx="11" cy="11" r="8"/><path d="m21 21-4.35-4.35"/></svg>
                </div>
            </div>
            <div>
                <label htmlFor="sortBy" className="block text-[11px] font-bold text-slate-700 uppercase tracking-wider mb-1.5">
                    Sort By
                </label>
                <div className="relative">
                    <select 
                        id="sortBy" 
                        value={sortBy} 
                        onChange={e => setSortBy(e.target.value as SortByType)} 
                        className="block w-full pl-9 pr-3 py-2 bg-slate-50/70 border border-slate-200 rounded-2xl text-xs font-semibold text-slate-800 shadow-2xs focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 transition-all cursor-pointer"
                    >
                        <option value="price">Price (LP)</option>
                        <option value="id">ID</option>
                        <option value="partNo">Part No</option>
                        <option value="description">Description</option>
                        <option value="hsnCode">HSN Code</option>
                    </select>
                    <span className="absolute left-3 top-2.5 text-xs pointer-events-none">🏷️</span>
                </div>
            </div>
            <div>
                <label className="block text-[11px] font-bold text-slate-700 uppercase tracking-wider mb-1.5">
                    Order
                </label>
                <button 
                    type="button" 
                    onClick={() => setSortOrder(prev => prev === 'asc' ? 'desc' : 'asc')} 
                    className="w-full bg-slate-50/70 hover:bg-white text-slate-800 font-semibold py-2 px-3.5 border border-slate-200 rounded-2xl shadow-2xs flex items-center justify-between text-xs transition-all cursor-pointer"
                >
                    <span className="flex items-center gap-1.5">
                        <span className="text-slate-500 font-bold">⇅</span>
                        <span>{sortOrder === 'asc' ? 'Ascending' : 'Descending'}</span>
                    </span>
                    <span className="font-bold text-blue-600">{sortOrder === 'asc' ? '▲' : '▼'}</span>
                </button>
            </div>
         </div>

        {/* Mobile Card View */}
        <div className="block md:hidden space-y-3">
            {displayedProducts.map(product => {
                const currentPrice = getCurrentPrice(product);
                const lp = currentPrice?.lp || 0;
                const sp = currentPrice?.sp || 0;
                const basePrice = lp > 0 ? lp : sp;
                const discountVal = parseFloat(discount) || 0;
                const discountedPrice = basePrice * (1 - discountVal / 100);
                
                return (
                    <div key={product.id} className="bg-white border border-slate-200 rounded-lg p-3 shadow-sm">
                        <div className="flex justify-between items-start">
                            <div className="flex items-center gap-2">
                                {product.imageUrl ? (
                                    <img 
                                        src={product.imageUrl} 
                                        alt={product.partNo} 
                                        onClick={() => setZoomedProduct(product)}
                                        className="w-8 h-8 object-contain rounded bg-slate-50 border border-slate-200 shrink-0 cursor-zoom-in hover:scale-105 transition-transform" 
                                        onError={(e) => { (e.target as HTMLElement).style.display = 'none'; }}
                                        title="Click to zoom image"
                                    />
                                ) : null}
                                <h3 className="text-sm font-bold text-indigo-700">{product.partNo}</h3>
                            </div>
                            <div className="text-xs text-black">#{product.id}</div>
                        </div>
                        <p className="text-xs text-black mt-1 line-clamp-2">{product.description}</p>
                        
                        <div className="mt-3 grid grid-cols-2 gap-2 border-t border-slate-100 pt-2">
                            <div>
                                <p className="text-[10px] text-black uppercase">Standard Price</p>
                                <div className="flex gap-2 text-xs font-medium items-center flex-wrap">
                                    <span className={lp > 0 ? "text-black" : "text-slate-400"}>LP: {lp > 0 ? lp.toFixed(2) : '-'}</span>
                                    <span className={sp > 0 ? "text-black" : "text-slate-400"}>SP: {sp > 0 ? sp.toFixed(2) : '-'}</span>
                                </div>
                            </div>
                            <div className="text-right">
                                <p className="text-[10px] text-black uppercase">Discounted Price</p>
                                <p className="text-sm font-bold text-green-600">
                                    {discountedPrice.toLocaleString('en-IN', {style: 'currency', currency: 'INR'})}
                                </p>
                            </div>
                        </div>
                        {canManageProducts && (
                        <div className="flex justify-end gap-3 mt-2 pt-2 border-t border-slate-50">
                            <button onClick={() => handleEdit(product)} className="text-indigo-600 text-xs font-semibold">Edit</button>
                            <button onClick={() => handleDelete(product.id)} className="text-rose-600 text-xs font-semibold">Delete</button>
                        </div>
                        )}
                    </div>
                );
            })}
        </div>

        {/* Desktop Table View (Supports Excel Grid View & Modern View) */}
        {viewMode === 'excel' ? (
            <div className="hidden md:block border border-slate-300 rounded shadow-xs bg-white overflow-hidden mt-3">
                {/* Excel Formula & Status Bar */}
                <div className="bg-[#f3f2f1] px-3 py-1.5 border-b border-slate-300 flex items-center justify-between text-xs text-slate-700 select-none font-mono">
                    <div className="flex items-center gap-2">
                        <span className="font-black text-[#107c41] text-sm">fx</span>
                        <span className="text-slate-300">|</span>
                        <span className="text-slate-700 font-sans text-xs">
                            <strong>{displayedProducts.length}</strong> products displayed • Sorted by {sortBy} ({sortOrder})
                            {selectedProductIds.size > 0 && <span className="ml-2 text-emerald-800 font-bold bg-emerald-100 px-1.5 py-0.5 rounded">[{selectedProductIds.size} Selected]</span>}
                        </span>
                    </div>
                    <span className="text-[10px] font-bold text-slate-500 uppercase tracking-widest bg-slate-200/70 px-2 py-0.5 rounded">
                        Microsoft Excel Grid
                    </span>
                </div>

                <div className="overflow-x-auto max-h-[72vh] relative">
                    <table className="min-w-full border-collapse text-xs">
                        <thead className="bg-[#f3f2f1] text-slate-700 font-bold uppercase text-[10px] sticky top-0 z-20 select-none border-b border-slate-300 shadow-xs">
                            <tr className="border-b border-slate-300">
                                <th rowSpan={2} className="py-2 px-1 text-center w-10 border-r border-slate-300 bg-[#e1dfdd] text-slate-700">#</th>
                                <th rowSpan={2} className="py-2 px-2 text-center w-8 border-r border-slate-300 bg-[#f3f2f1]">
                                    <input type="checkbox" className="h-3.5 w-3.5 rounded border-slate-300 text-[#107c41] focus:ring-[#107c41] cursor-pointer" checked={isAllSelected} onChange={handleSelectAll} aria-label="Select all products"/>
                                </th>
                                <th rowSpan={2} className="py-2 px-2 text-center border-r border-slate-300 w-14 bg-[#f3f2f1]">ID</th>
                                <th rowSpan={2} className="py-2 px-1 text-center border-r border-slate-300 w-12 bg-[#f3f2f1]">Image</th>
                                <th rowSpan={2} className="py-2 px-2 text-left border-r border-slate-300 min-w-[130px] bg-[#f3f2f1]">Part No</th>
                                <th rowSpan={2} className="py-2 px-2 text-left border-r border-slate-300 min-w-[220px] bg-[#f3f2f1]">Description</th>
                                <th rowSpan={2} className="py-2 px-2 text-center border-r border-slate-300 w-24 bg-[#f3f2f1]">HSN Code</th>
                                <th rowSpan={2} className="py-2 px-1 text-center border-r border-slate-300 w-14 bg-[#f3f2f1]">UOM</th>
                                <th rowSpan={2} className="py-2 px-1 text-center border-r border-slate-300 w-16 bg-[#f3f2f1]">Plant</th>
                                <th rowSpan={2} className="py-2 px-2 text-right border-r border-slate-300 w-20 bg-[#f3f2f1]">Weight</th>
                                {displayDateKeys.map(date => (
                                    <th key={date.key} colSpan={2} className="py-1 px-2 text-center border-r border-slate-300 bg-[#d9d9d9] text-slate-900 font-bold text-xs tracking-wider">
                                        {date.label}
                                    </th>
                                ))}
                                <th rowSpan={2} className="py-2 px-1 text-center w-20 bg-[#f3f2f1] sticky right-0 border-l border-slate-300">Actions</th>
                            </tr>
                            <tr className="border-b border-slate-300 bg-[#eaeaea]">
                                {displayDateKeys.map(date => (
                                    <React.Fragment key={date.key}>
                                        <th className="py-1 px-2 text-right border-r border-slate-300 text-slate-700 font-bold w-[85px]">LP</th>
                                        <th className="py-1 px-2 text-right border-r border-slate-300 text-slate-700 font-bold w-[85px]">SP</th>
                                    </React.Fragment>
                                ))}
                            </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-200 bg-white">
                            {displayedProducts.map((product, index) => (
                                <ExcelProductRow
                                    key={product.id}
                                    index={index}
                                    product={product}
                                    dateKeys={displayDateKeys}
                                    isSelected={selectedProductIds.has(product.id)}
                                    onSelect={handleSelectOne}
                                    onEdit={handleEdit}
                                    onDelete={handleDelete}
                                    onZoomImage={setZoomedProduct}
                                />
                            ))}
                        </tbody>
                    </table>
                </div>
            </div>
        ) : (
            <div className="hidden md:block border border-slate-200/80 rounded-2xl shadow-sm bg-white overflow-hidden mt-3">
                <div className="overflow-x-auto max-h-[72vh] relative">
                    <table className="min-w-full text-xs text-left border-collapse table-fixed">
                        <thead className="sticky top-0 z-20 shadow-md select-none bg-[#0866dc]">
                            <tr className="bg-gradient-to-r from-[#0356c9] via-[#0866dc] to-[#044db9] text-white font-bold uppercase text-[10px] tracking-wider">
                                <th className="px-3 py-3 text-center w-12 bg-transparent text-white">
                                    <input type="checkbox" className="h-4 w-4 rounded border-white/60 text-blue-600 focus:ring-0 focus:ring-offset-0 cursor-pointer accent-blue-600" checked={isAllSelected} onChange={handleSelectAll} aria-label="Select all products"/>
                                </th>
                                <th className="px-4 py-3 w-[38%] min-w-[340px] bg-transparent text-white">PRODUCT DETAILS (PART NO & DESCRIPTION)</th>
                                <th className="px-3 py-3 w-[10%] text-center bg-transparent text-white">HSN CODE</th>
                                <th className="px-4 py-3 w-[13%] text-right bg-transparent text-white">LIST PRICE</th>
                                <th className="px-4 py-3 w-[11%] text-right bg-transparent text-white">SELLING PRICE</th>
                                <th className="px-2 py-3 w-[7%] text-center bg-transparent text-white">UOM</th>
                                <th className="px-2 py-3 w-[9%] text-center bg-transparent text-white">PLANT</th>
                                <th className="px-3 py-3 w-[8%] text-right bg-transparent text-white">WEIGHT (Kg/KM)</th>
                                <th className="px-3 py-3 w-[8%] text-center min-w-[85px] bg-transparent text-white">ACTIONS</th>
                            </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100 bg-white">
                            {displayedProducts.map(product => (
                                <ModernProductRow
                                    key={product.id}
                                    product={product}
                                    isSelected={selectedProductIds.has(product.id)}
                                    onSelect={handleSelectOne}
                                    onEdit={handleEdit}
                                    onDelete={handleDelete}
                                    onZoomImage={setZoomedProduct}
                                />
                            ))}
                        </tbody>
                    </table>
                </div>
            </div>
        )}
        {isLoading && <p className="text-black text-center py-8">Loading products...</p>}
        {!isLoading && displayedProducts.length === 0 && (
          <p className="text-black text-center py-8">
            No products match your search criteria.
        </p>
        )}

        {/* Footer with Pill Stats & Circular Pagination matching Mockup */}
        <div className="flex flex-wrap items-center justify-between gap-3 pt-4 border-t border-slate-100 mt-3">
            <div className="flex items-center gap-2.5 flex-wrap">
                <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-semibold bg-blue-50 text-blue-700 border border-blue-100 shadow-2xs">
                    <span className="w-4 h-4 rounded-full bg-blue-600 text-white flex items-center justify-center text-[10px] font-bold">i</span>
                    <span>Total Products : <strong className="font-mono">{displayedProducts.length}</strong></span>
                </span>
                <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-semibold bg-emerald-50 text-emerald-700 border border-emerald-100 shadow-2xs">
                    <span className="w-4 h-4 rounded-full bg-emerald-600 text-white flex items-center justify-center text-[10px] font-bold">✓</span>
                    <span>Showing 1-{displayedProducts.length} of {displayedProducts.length}</span>
                </span>
            </div>

            {/* Pagination Controls */}
            <div className="flex items-center gap-1.5 text-xs">
                <button 
                    disabled 
                    className="w-7 h-7 rounded-full border border-slate-200 text-slate-400 flex items-center justify-center font-bold disabled:opacity-40"
                    title="First Page"
                >
                    «
                </button>
                <button 
                    disabled 
                    className="w-7 h-7 rounded-full border border-slate-200 text-slate-400 flex items-center justify-center font-bold disabled:opacity-40"
                    title="Previous Page"
                >
                    ‹
                </button>
                <span className="w-7 h-7 rounded-full bg-blue-600 text-white font-bold flex items-center justify-center shadow-xs">
                    1
                </span>
                {hasMore && (
                    <button 
                        onClick={() => fetchProducts(true)} 
                        disabled={isLoadingMore}
                        className="w-7 h-7 rounded-full text-slate-700 hover:bg-slate-100 font-bold flex items-center justify-center transition-colors"
                    >
                        2
                    </button>
                )}
                <button 
                    onClick={() => hasMore && fetchProducts(true)} 
                    disabled={!hasMore || isLoadingMore}
                    className="w-7 h-7 rounded-full border border-slate-200 text-slate-700 hover:bg-slate-100 flex items-center justify-center font-bold disabled:opacity-40 transition-colors"
                    title="Next Page"
                >
                    ›
                </button>
                <button 
                    onClick={() => hasMore && fetchProducts(true)} 
                    disabled={!hasMore || isLoadingMore}
                    className="w-7 h-7 rounded-full border border-slate-200 text-slate-700 hover:bg-slate-100 flex items-center justify-center font-bold disabled:opacity-40 transition-colors"
                    title="Last Page"
                >
                    »
                </button>
            </div>
        </div>
      </div>

      <ProductAddModal
        isOpen={isModalOpen}
        onClose={handleCloseModal}
        onSave={handleSaveProduct}
        productToEdit={productToEdit}
      />

      {zoomedProduct && (
        <ImageZoomModal
          imageUrl={zoomedProduct.imageUrl || ''}
          partNo={zoomedProduct.partNo}
          description={zoomedProduct.description}
          onClose={() => setZoomedProduct(null)}
        />
      )}
    </div>
  );
};