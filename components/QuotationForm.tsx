
import React, { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import type { Quotation, QuotationItem, Customer, SalesPerson, Product, View, UserRole, PriceEntry, PreparedBy, User, StockItem, PendingSO, PrintImageSize } from '../types';
import { PAYMENT_TERMS, PREPARED_BY_LIST, PRODUCTS_BRANDS, MODES_OF_ENQUIRY, QUOTATION_STATUSES, getPublicAppBaseUrl } from '../constants';
import { CustomerAddModal } from './CustomerAddModal';
import { CustomerSearchModal } from './CustomerSearchModal';
import { ProductAddModal } from './ProductAddModal';
import { ProductSearchModal } from './ProductSearchModal';
import { QuotationSuccessModal } from './QuotationSuccessModal';
import { SearchableSelect } from './common/SearchableSelect';
import { QuotationPrintView } from './QuotationPrintView';
import { QuotationPrintViewDiscounted } from './QuotationPrintViewDiscounted';
import { QuotationPrintViewWithAirFreight } from './QuotationPrintViewWithAirFreight';
import { calculateTotalAmount } from '../utils/calc';
import { computeQuotationDisplayGroups, isQuotationItemActive, applySelectionCodesToQuotation } from '../utils/alternateParts';
import { AIAssistantPanel, type PrepareQuotationPayload, type UpdateQuotationPayload } from './AIAssistantPanel';
import { QuotationDiffModal } from './QuotationDiffModal';
import { useDebounce } from '../hooks/useDebounce';
import { searchProducts, addProductsBatch, updateProduct, getProductsByIds, getProductsByPartNos, upsertCustomer, updateCustomerSalesPerson, searchCustomers, getCustomersByIds, fetchFreshCustomerById, upsertQuotation, cacheProductLocally, productCacheByPartNo, productCacheById, productSearchCache, customerCache, cacheCustomerLocally, hydrateProductsFromQuotations, fetchSingleQuotation } from '../supabase';
import { generateFormattedQuotationNumber } from '../utils/quotationNumber';
import { numberToWords } from '../utils/numberToWords';
import { getPriceForDate, isPriceOlderThanThreshold, isItemPriceOlderThanThreshold, isPriceEntryOlderThanThreshold, parseProductDate, THRESHOLD_DATE_DISPLAY } from '../utils/priceUtils';
import { resolveSignerDetails } from '../utils/signature';

declare var XLSX: any;

interface QuotationFormProps {
  salesPersons: SalesPerson[];
  quotations: Quotation[];
  customers?: Customer[];
  setQuotations: (value: React.SetStateAction<Quotation[]>) => Promise<void>;
  setView: (view: View) => void;
  editingQuotationId: number | null;
  setEditingQuotationId: (id: number | null) => void;
  currentUser: User;
  logoUrl?: string | null;
  pendingAIAction?: {
    nonce: number;
    type: 'prepare' | 'update';
    mode?: 'append' | 'replace';
    items: QuotationItem[];
    matchedProducts: Product[];
    customerId?: number | null;
    comments?: string;
    targetQuotationId?: number;
  } | null;
  onClearPendingAIAction?: () => void;
  onRequestAIPrepare?: (payload: PrepareQuotationPayload) => void;
  onRequestAIUpdate?: (payload: UpdateQuotationPayload) => void;
}

const createEmptyQuotationItem = (): QuotationItem => ({
  productId: 0,
  partNo: '',
  description: '',
  moq: 1,
  req: 1,
  price: 0,
  priceSource: 'LP',
  discount: 0,
  stockStatus: 'Ex-Stock',
  uom: '',
  airFreight: false,
  airFreightDetails: { weightPerMtr: 0, airFreightLeadTime: '' },
  imageUrl: '',
});

const getTodayDateString = () => {
    const now = new Date();
    const y = now.getFullYear();
    const m = (now.getMonth() + 1).toString().padStart(2, '0');
    const d = now.getDate().toString().padStart(2, '0');
    return `${y}-${m}-${d}`;
};

const NavButton: React.FC<{ onClick: () => void; disabled?: boolean; children: React.ReactNode }> = ({ onClick, disabled, children }) => (
    <button type="button" onClick={onClick} disabled={disabled} className="bg-slate-700 hover:bg-slate-600 text-white rounded-md h-6 w-8 flex items-center justify-center font-semibold text-xs transition-colors disabled:opacity-50 disabled:cursor-not-allowed">
        {children}
    </button>
);

const ActionButton: React.FC<{ onClick: () => void; disabled?: boolean; children: React.ReactNode, title: string, className?: string }> = ({ onClick, disabled, children, title, className }) => (
    <button
        type="button"
        onClick={onClick}
        disabled={disabled}
        title={title}
        className={`flex items-center gap-1.5 bg-white border border-indigo-100 shadow-sm rounded-md px-2.5 py-1.5 text-xs font-bold text-indigo-950 hover:bg-indigo-50/40 hover:shadow transition-all transform active:scale-95 disabled:opacity-50 disabled:cursor-not-allowed ${className || ''}`}
    >
        {children}
    </button>
);

// Enhanced Colorful Icons
const Icons = {
    New: () => (
        <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="currentColor" className="w-4 h-4 text-blue-500">
            <path fillRule="evenodd" d="M12 2.25c-5.385 0-9.75 4.365-9.75 9.75s4.365 9.75 9.75 9.75 9.75-4.365 9.75-9.75S17.385 2.25 12 2.25zM12.75 9a.75.75 0 00-1.5 0v2.25H9a.75.75 0 000 1.5h2.25V15a.75.75 0 001.5 0v-2.25H15a.75.75 0 000-1.5h-2.25V9z" clipRule="evenodd" />
        </svg>
    ),
    Sparkles: () => (
        <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="currentColor" className="w-4 h-4">
            <path fillRule="evenodd" d="M9 4.5a.75.75 0 01.75.75v1.5a.75.75 0 01-1.5 0v-1.5A.75.75 0 019 4.5zM4.5 9a.75.75 0 01.75-.75h1.5a.75.75 0 010 1.5h-1.5A.75.75 0 014.5 9zm13.5 0a.75.75 0 01.75-.75h1.5a.75.75 0 010 1.5h-1.5A.75.75 0 0118 9zm-9 9a.75.75 0 01.75.75v1.5a.75.75 0 01-1.5 0v-1.5A.75.75 0 019 18zM12.75 6.75a.75.75 0 01.75-.75h1.5a.75.75 0 010 1.5h-1.5a.75.75 0 01-.75-.75zM15.75 12a.75.75 0 01.75-.75h1.5a.75.75 0 010 1.5h-1.5a.75.75 0 01-.75-.75zm-6 0a.75.75 0 01.75-.75h1.5a.75.75 0 010 1.5h-1.5a.75.75 0 01-.75-.75zM8.25 12.75a.75.75 0 01.75-.75h1.5a.75.75 0 010 1.5h-1.5a.75.75 0 01-.75-.75zm-1.5-6a.75.75 0 01.75-.75h1.5a.75.75 0 010 1.5h-1.5a.75.75 0 01-.75-.75zm10.5 10.5a.75.75 0 01.75-.75h1.5a.75.75 0 010 1.5h-1.5a.75.75 0 01-.75-.75z" clipRule="evenodd" />
        </svg>
    ),
    Save: () => (
        <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="currentColor" className="w-4 h-4 text-indigo-600">
            <path fillRule="evenodd" d="M19.916 4.626a.75.75 0 01.208 1.04l-9 13.5a.75.75 0 01-1.154.114l-6-6a.75.75 0 011.06-1.06l5.353 5.353 8.493-12.739a.75.75 0 011.04-.208z" clipRule="evenodd" />
            <path d="M7.5 3.75A1.5 1.5 0 006 5.25v13.5a1.5 1.5 0 001.5 1.5h6a1.5 1.5 0 001.5-1.5V15a.75.75 0 011.5 0v3.75a3 3 0 01-3 3h-9a3 3 0 01-3-3V5.25a3 3 0 013-3h6a3 3 0 013 3V9A.75.75 0 0112 9V5.25a1.5 1.5 0 00-1.5-1.5h-3z" /> 
        </svg>
    ),
    Share: () => (
        <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="currentColor" className="w-4 h-4 text-emerald-600">
            <path fillRule="evenodd" d="M15.75 4.5a3 3 0 11.825 2.066l-8.421 4.679a3.002 3.002 0 010 1.51l8.421 4.679a3 3 0 11-.729 1.31l-8.421-4.678a3 3 0 110-4.132l8.421-4.679a3 3 0 01-.096-.755z" clipRule="evenodd" />
        </svg>
    ),
    PrintStandard: () => (
        <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="currentColor" className="w-4 h-4 text-slate-700">
            <path fillRule="evenodd" d="M5.625 1.5c-1.036 0-1.875.84-1.875 1.875v17.25c0 1.035.84 1.875 1.875 1.875h12.75c1.035 0 1.875-.84 1.875-1.875V12.75A3.75 3.75 0 0016.5 9h-1.875a1.875 1.875 0 01-1.875-1.875V5.25A3.75 3.75 0 009 1.5H5.625zM7.5 15a.75.75 0 01.75-.75h7.5a.75.75 0 010 1.5h-7.5A.75.75 0 017.5 15zm.75 2.25a.75.75 0 000 1.5H12a.75.75 0 000-1.5H8.25z" clipRule="evenodd" />
            <path d="M12.971 1.816A5.23 5.23 0 0114.25 5.25v1.875c0 .207.168.375.375.375H16.5a5.23 5.23 0 013.434 1.279 9.768 9.768 0 00-6.963-6.963z" />
        </svg>
    ),
    PrintDiscount: () => (
        <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="currentColor" className="w-4 h-4 text-rose-500">
            <path fillRule="evenodd" d="M5.25 2.25a3 3 0 00-3 3v4.318a3 3 0 00.879 2.121l9.58 9.581c.92.92 2.39 1.186 3.548.428a18.849 18.849 0 005.441-5.44c.766-1.16.346-2.632-.578-3.556l-9.58-9.58A3 3 0 009.318 2.25H5.25zM6 8.25a.75.75 0 100-1.5.75.75 0 000 1.5z" clipRule="evenodd" />
        </svg>
    ),
    PrintAirFreight: () => (
        <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="currentColor" className="w-4 h-4 text-sky-500">
            <path d="M1.5 16.875A2.625 2.625 0 014.125 14.25h15.75a2.625 2.625 0 012.625 2.625v2.25A2.625 2.625 0 0119.875 21.75H4.125A2.625 2.625 0 011.5 19.125v-2.25zM16.5 18a.75.75 0 000 1.5h1.5a.75.75 0 000-1.5h-1.5z" />
            <path d="M12.971 1.816A5.23 5.23 0 0114.25 5.25v5.625a.75.75 0 01-.75.75H1.5a.75.75 0 01-.75-.75V5.25a5.23 5.23 0 011.279-3.434 9.768 9.768 0 0110.942 0zm-3.721 4.684a.75.75 0 00-1.06 0l-2.25 2.25a.75.75 0 101.06 1.06l.97-.97v3.91a.75.75 0 001.5 0V8.81l.97.97a.75.75 0 101.06-1.06l-2.25-2.25z" />
        </svg>
    ),
    AddCustomer: () => (
        <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="currentColor" className="w-4 h-4 text-teal-600">
            <path d="M5.25 6.375a4.125 4.125 0 1 18.25 0 4.125 4.125 0 01-8.25 0zM2.25 19.125a7.125 7.125 0 0114.25 0v.003l-.001.119a.75.75 0 01-.363.63 13.067 13.067 0 0 1-6.761 1.873c-2.472 0-4.786-.684-6.76-1.873a.75.75 0 0 1-.364-.63l-.001-.122zM18.75 7.5a.75.75 0 00-1.5 0v2.25H15a.75.75 0 000 1.5h2.25v2.25a.75.75 0 001.5 0v-2.25H21a.75.75 0 000-1.5h-2.25V7.5z" />
        </svg>
    ),
    AddProduct: () => (
        <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="currentColor" className="w-4 h-4 text-amber-500">
            <path d="M12.378 1.602a.75.75 0 00-.756 0L3 6.632l9 5.25 9-5.25-8.622-5.03zM21.75 7.93l-9 5.25v9l8.628-5.032a.75.75 0 0 0.372-.648V7.93zM11.25 22.18v-9l-9-5.25v8.57a.75.75 0 00.372.648l8.628 5.033z" />
        </svg>
    ),
    SearchProduct: () => (
        <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="currentColor" className="w-4 h-4 text-purple-600">
            <path d="M8.25 10.875a2.625 2.625 0 115.25 0 2.625 2.625 0 01-5.25 0z" />
            <path fillRule="evenodd" d="M12 2.25c-5.385 0-9.75 4.365-9.75 9.75s4.365 9.75 9.75 9.75 9.75-4.365 9.75-9.75S17.385 2.25 12 2.25zm-1.125 4.5a4.125 4.125 0 102.338 7.524l2.007 2.006a.75.75 0 101.06-1.06l-2.006-2.007a4.125 4.125 0 00-3.399-6.463z" clipRule="evenodd" />
        </svg>
    ),
    Stock: () => (
        <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="currentColor" className="w-4 h-4 text-violet-600">
            <path fillRule="evenodd" d="M2.25 6a3 3 0 0 1 3-3h13.5a3 3 0 0 1 3 3v12a3 3 0 0 1-3 3H5.25a3 3 0 0 1-3-3V6Zm3.9 7.5a.75.75 0 0 0 .6.3h6.75a.75.75 0 0 0 .6-.3l2.25-3a.75.75 0 0 0 0-.9l-2.25-3a.75.75 0 0 0-.6-.3H6.75a.75.75 0 0 0-.6.3L3.9 9.6a.75.75 0 0 0 0 .9l2.25 3Z" clipRule="evenodd" />
        </svg>
    ),
    Trash: () => <svg xmlns="http://www.w3.org/2000/svg" className="h-3 w-3" viewBox="0 0 20 20" fill="currentColor"><path fillRule="evenodd" d="M9 2a1 1 0 00-.894.553L7.382 4H4a1 1 0 000 2v10a2 2 0 002 2h8a2 2 0 002-2V6a1 1 0 100-2h-3.382l-.724-1.447A1 1 0 0011 2H9zM7 8a1 1 0 012 0v6a1 1 0 11-2 0V8zm4 0a1 1 0 012 0v6a1 1 0 11-2 0V8z" clipRule="evenodd" /></svg>,
    Edit: () => <svg xmlns="http://www.w3.org/2000/svg" className="h-3 w-3" viewBox="0 0 20 20" fill="currentColor"><path d="M13.586 3.586a2 2 0 112.828 2.828l-.793.793-2.828-2.828.793-.793zM11.379 5.793L3 14.172V17h2.828l8.38-8.379-2.83-2.828z" /></svg>,
    Excel: () => (
        <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="currentColor" className="w-4 h-4 text-green-600">
            <path fillRule="evenodd" d="M12 2.25c-5.385 0-9.75 4.365-9.75 9.75s4.365 9.75 9.75 9.75 9.75-4.365 9.75-9.75S17.385 2.25 12 2.25zM9.763 9.51a2.25 2.25 0 013.828-1.351.75.75 0 011.06-1.06 3.75 3.75 0 00-6.38 2.252c-.033.307-.052.618-.057.933l-.024 1.399c-.003.158-.003.316.002.473l.024 1.4c.005.315.024.626.057.933a3.75 3.75 0 006.38 2.252.75.75 0 00-1.06-1.06 2.25 2.25 0 01-3.828-1.351l-.025-1.402a9.55 9.55 0 01-.001-.472l.025-1.402z" clipRule="evenodd" /> {/* Stylized generic sheet */}
            <path d="M11.5 9.5a.5.5 0 01.5.5v4a.5.5 0 01-.5.5H9.5a.5.5 0 01-.5-.5v-4a.5.5 0 01.5-.5h2z" />
        </svg>
    ),
    Insert: () => (
        <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 20 20" fill="currentColor" className="w-3.5 h-3.5 text-blue-600">
            <path fillRule="evenodd" d="M10 18a8 8 0 100-16 8 8 0 000 16zm.75-11.25a.75.75 0 00-1.5 0v2.5h-2.5a.75.75 0 000 1.5h2.5v2.5a.75.75 0 001.5 0v-2.5h2.5a.75.75 0 000-1.5h-2.5v-2.5z" clipRule="evenodd" />
        </svg>
    ),
    Refresh: () => (
        <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" className="w-4 h-4 text-sky-500">
            <path d="M21.5 2v6h-6M21.34 15.57a10 10 0 1 1-.57-8.38l5.67-5.67"/>
        </svg>
    ),
    Diff: () => (
        <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" className="w-3.5 h-3.5">
            <path d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" />
        </svg>
    )
};

const FormField: React.FC<{ label: string; children: React.ReactNode; className?: string }> = ({ label, children, className }) => (
    <div className={`flex items-stretch h-7 ${className}`}>
        <label className="w-1/3 bg-gradient-to-r from-indigo-100/90 to-indigo-50/90 text-indigo-950 font-bold text-[9px] uppercase tracking-wide flex items-center justify-center text-center px-1 rounded-l-md border border-r-0 border-indigo-200 leading-tight whitespace-normal">
            {label}
        </label>
        <div className="w-2/3 h-full relative group text-xs shadow-sm rounded-r-md text-black">{children}</div>
    </div>
);

const isDiscountExceeded = (item: QuotationItem): boolean => {
    const disc = parseFloat(String(item.discount)) || 0;
    const desc = item.description?.toLowerCase() || '';
    const partNo = item.partNo || '';

    if (desc.includes('cutting charge') || desc.includes('not in range')) return false;

    if (item.priceSource === 'SP' && disc >= 0) return true;
    
    if (desc.includes('classic 110') && disc > 50) return true;
    if (desc.includes('uniplus') && disc > 45) return true;
    if (desc.includes('100 i') && disc > 40) return true;
    if ((partNo.startsWith('5') || partNo.startsWith('6')) && disc > 40) return true;
    if (desc.includes('control 110') && disc > 40) return true;

    return false;
};

export const QuotationForm: React.FC<QuotationFormProps> = ({
  salesPersons, quotations, customers = [], setQuotations, setView, editingQuotationId, setEditingQuotationId, currentUser, logoUrl, pendingAIAction, onClearPendingAIAction, onRequestAIPrepare, onRequestAIUpdate,
}) => {
  const [formData, setFormData] = useState<Quotation | null>(null);
  const [isCustomerModalOpen, setIsCustomerModalOpen] = useState(false);
  const [isProductModalOpen, setIsProductModalOpen] = useState(false);
  const [productToEdit, setProductToEdit] = useState<Product | null>(null);
  const [isProductSearchModalOpen, setIsProductSearchModalOpen] = useState(false);
  const [previewMode, setPreviewMode] = useState<'none' | 'standard' | 'discounted' | 'withAirFreight'>(
    currentUser?.role === 'Customer' ? 'standard' : 'none'
  );
  const [successModalData, setSuccessModalData] = useState<Quotation | null>(null);
  const [printWithImages, setPrintWithImages] = useState(false);
  const [printImageSize, setPrintImageSize] = useState<PrintImageSize>('md');
  
  const [productSearchTerm, setProductSearchTerm] = useState('');
  const [searchedProducts, setSearchedProducts] = useState<Product[]>([]);
  const [isSearchingProducts, setIsSearchingProducts] = useState(false);
  const debouncedProductSearchTerm = useDebounce(productSearchTerm, 300);
  const [fetchedProducts, setFetchedProducts] = useState<Map<number, Product>>(new Map());
  const [isRefreshingImages, setIsRefreshingImages] = useState(false);
  const [isAIPanelOpen, setIsAIPanelOpen] = useState(false);
  const appliedAINonceRef = useRef<number>(0);

  const productImageMap = useMemo(() => {
    const map = new Map<string, string>();
    const addFromProduct = (p: Product) => {
      const img = p.imageUrl || (p.prices && p.prices.find(pr => pr && (pr.imageUrl || pr.image_url))?.imageUrl);
      if (img) {
        if (p.id) map.set(String(p.id), img);
        if (p.partNo) {
          const cleanP = p.partNo.trim();
          map.set(cleanP, img);
          map.set(cleanP.toLowerCase(), img);
          const unpadded = cleanP.replace(/^0+/, '');
          if (unpadded) {
            map.set(unpadded, img);
            map.set(unpadded.toLowerCase(), img);
          }
        }
      }
    };
    for (const p of productCacheByPartNo.values()) addFromProduct(p);
    for (const p of searchedProducts) addFromProduct(p);
    for (const p of fetchedProducts.values()) addFromProduct(p);
    return map;
  }, [fetchedProducts, searchedProducts]);

  // State for customer selection & search
  const [searchedCustomers, setSearchedCustomers] = useState<Customer[]>([]);
  const [isSearchingCustomers, setIsSearchingCustomers] = useState(false);
  const [customerSearchTerm, setCustomerSearchTerm] = useState('');
  const debouncedCustomerSearchTerm = useDebounce(customerSearchTerm, 300);
  const [selectedCustomerObj, setSelectedCustomerObj] = useState<Customer | null>(null);
  const [isCustomerSearchModalOpen, setIsCustomerSearchModalOpen] = useState(false);
  const [spModalState, setSpModalState] = useState<{
    isOpen: boolean;
    newSpId: number;
    customerId: number;
    customerName: string;
    currentSpName: string;
    newSpName: string;
  } | null>(null);
  const [isUpdatingMaster, setIsUpdatingMaster] = useState(false);

  // Synchronize customers prop into local customerCache for instant lookups
  useEffect(() => {
    if (customers && customers.length > 0) {
      customers.forEach(c => cacheCustomerLocally(c));
    }
  }, [customers]);

  // Fast in-memory customer filtering (0ms!)
  const loggedInSalesPersonId = useMemo(() => {
    if (currentUser?.role !== 'Sales Person' || !salesPersons) return undefined;
    const cleanName = (currentUser.name || '').trim().toLowerCase();
    return salesPersons.find(sp => sp.name.trim().toLowerCase() === cleanName)?.id;
  }, [currentUser?.role, currentUser?.name, salesPersons]);

  const customerList = useMemo(() => {
    const raw = (customers && customers.length > 0)
      ? customers
      : (searchedCustomers.length > 0 ? searchedCustomers : Array.from(customerCache.values()));
    if (currentUser?.role === 'Sales Person') {
      if (loggedInSalesPersonId === undefined) return [];
      return raw.filter(c => c.salesPersonId === loggedInSalesPersonId);
    }
    return raw;
  }, [customers, searchedCustomers, currentUser?.role, loggedInSalesPersonId]);

  const displayedCustomers = useMemo(() => {
    if (!customerSearchTerm || !customerSearchTerm.trim()) {
      if (selectedCustomerObj) {
        const others = customerList.filter(c => c.id !== selectedCustomerObj.id).slice(0, 50);
        return [selectedCustomerObj, ...others];
      }
      return customerList.slice(0, 50);
    }
    const cleanLower = customerSearchTerm.trim().toLowerCase();
    const words = cleanLower.split(/\s+/).filter(Boolean);
    const matches = customerList.filter(c => {
      const name = (c.name || '').toLowerCase();
      const city = (c.city || '').toLowerCase();
      const idStr = String(c.id || '');
      return words.every(w => name.includes(w) || city.includes(w) || idStr.includes(w));
    });

    matches.sort((a, b) => {
      const aName = (a.name || '').toLowerCase();
      const bName = (b.name || '').toLowerCase();
      const aExact = aName === cleanLower ? 1 : 0;
      const bExact = bName === cleanLower ? 1 : 0;
      if (aExact !== bExact) return bExact - aExact;
      const aStarts = aName.startsWith(cleanLower) ? 1 : 0;
      const bStarts = bName.startsWith(cleanLower) ? 1 : 0;
      if (aStarts !== bStarts) return bStarts - aStarts;
      return aName.localeCompare(bName);
    });

    return matches.slice(0, 50);
  }, [customerList, customerSearchTerm, selectedCustomerObj]);

  const handleConfirmUpdateMaster = async () => {
    if (!spModalState) return;
    try {
      setIsUpdatingMaster(true);
      await updateCustomerSalesPerson(spModalState.customerId, spModalState.newSpId, true);
      
      // Update local selectedCustomerObj
      setSelectedCustomerObj(prev => prev ? { ...prev, salesPersonId: spModalState.newSpId } : null);
      
      // Update quotations list in React state for this customer
      if (setQuotations) {
        await setQuotations(prev => {
          if (!prev) return prev;
          return prev.map(q => q.customerId === spModalState.customerId ? { ...q, salesPersonId: spModalState.newSpId } : q);
        });
      }
      
      setSpModalState(null);
    } catch (err) {
      console.error('Failed to update Customer Master:', err);
      alert(err instanceof Error ? err.message : 'Failed to update Customer Master');
    } finally {
      setIsUpdatingMaster(false);
    }
  };

  const [isMobile, setIsMobile] = useState(window.innerWidth < 768);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [viewingVersion, setViewingVersion] = useState<'current' | 'initial'>('current');
  const [isDiffModalOpen, setIsDiffModalOpen] = useState(false);
  const [showInlineDiff, setShowInlineDiff] = useState(true);

  // Map of initial snapshot items for in-line diff checks
  const initialDetailsLookup = useMemo(() => {
    const snap = formData?.initialSnapshot;
    if (!snap || !snap.details) return new Map<string, QuotationItem>();
    const map = new Map<string, QuotationItem>();
    snap.details.forEach((item, idx) => {
      if (item.productId && item.productId > 0) {
        map.set(`prod_${item.productId}`, item);
      }
      if (item.partNo && item.partNo.trim()) {
        map.set(`part_${item.partNo.trim().toLowerCase()}`, item);
      }
      map.set(`idx_${idx}`, item);
    });
    return map;
  }, [formData?.initialSnapshot]);

  // When viewing initial snapshot, display the original Rev 0 data
  const displayQuotation: Quotation | null = useMemo(() => {
    if (!formData) return null;
    if (viewingVersion === 'initial' && formData.initialSnapshot) {
      return {
        ...formData,
        quotationDate: formData.initialSnapshot.quotationDate || formData.quotationDate,
        details: formData.initialSnapshot.details || formData.details,
        otherTerms: formData.initialSnapshot.otherTerms !== undefined ? formData.initialSnapshot.otherTerms : formData.otherTerms,
        paymentTerms: formData.initialSnapshot.paymentTerms || formData.paymentTerms,
        gstAdded: formData.initialSnapshot.gstAdded !== undefined ? formData.initialSnapshot.gstAdded : formData.gstAdded,
        revisionNumber: 0
      };
    }
    return formData;
  }, [formData, viewingVersion]);
  const [rowsToAdd, setRowsToAdd] = useState(1);
  const airFreightRate = formData?.quotationDate && new Date(formData.quotationDate) >= new Date('2026-05-25') ? 180 : 150;

  // Refs for grid inputs
  const inputRefs = useRef<{ [key: string]: HTMLInputElement | null }>({});
  
  // Ref to track the editing session. 
  // This ensures that if we are drafting (editingQuotationId is null), we don't get reset by background updates.
  // Session ID will equal editingQuotationId (which can be null).
  const currentSessionIdRef = useRef<number | null | undefined>(undefined);
  const lastLoadedIdRef = useRef<number | null | undefined>(undefined);
  const originalQuotationOnLoadRef = useRef<Quotation | null>(null);
  const isDirtyRef = useRef<boolean>(false);
  const formDataRef = useRef<Quotation | null>(formData);
  formDataRef.current = formData;
  const lastEvaluatedDateKeyRef = useRef<string | null>(null);
  const userHasChangedQuotationDateRef = useRef<boolean>(false);
  const [recheckMessage, setRecheckMessage] = useState<string | null>(null);

  const userRole = currentUser.role;

  useEffect(() => {
    const handleResize = () => setIsMobile(window.innerWidth < 768);
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, []);

  // Track window/tab focus time to prevent auto-selecting text on tab/screen switch
  const lastWindowFocusRef = useRef<number>(0);
  useEffect(() => {
    const handleWinFocus = () => {
      lastWindowFocusRef.current = Date.now();
    };
    window.addEventListener('focus', handleWinFocus, true);
    const handleVisibility = () => {
      if (document.visibilityState === 'visible') {
        lastWindowFocusRef.current = Date.now();
      }
    };
    document.addEventListener('visibilitychange', handleVisibility, true);
    return () => {
      window.removeEventListener('focus', handleWinFocus, true);
      document.removeEventListener('visibilitychange', handleVisibility, true);
    };
  }, []);

  const handleInputFocus = (e: React.FocusEvent<HTMLInputElement>) => {
    // If the window/tab just gained focus within 600ms (tab/screen switch), do NOT select text
    if (Date.now() - lastWindowFocusRef.current < 600) {
      return;
    }
    e.target.select();
  };

  // Update document title for printing to set default PDF filename
  useEffect(() => {
    if (previewMode !== 'none' && formData && selectedCustomerObj) {
        try {
            // Format: Customer Name_SKC-QTN-XXXX-YYYY-YY DD.MM.YYYY
            const dateStr = formData.quotationDate || getTodayDateString();
            const dateParts = dateStr.split('-');
            const formattedDate = dateParts.length === 3 ? `${dateParts[2]}.${dateParts[1]}.${dateParts[0]}` : dateStr;
            
            const qtnNo = generateFormattedQuotationNumber(formData, quotations || []).replace(/\//g, '-');
            const customerName = (selectedCustomerObj.name || 'Customer').trim();
            
            const newTitle = `${customerName}_${qtnNo} ${formattedDate}`;
            document.title = newTitle;
        } catch (err) {
            console.error('Error setting print title:', err);
            document.title = "Quotation_" + (formData.id || 'Draft');
        }
    } else {
        document.title = "Siddhi Kabel Corporation Pvt Ltd";
    }
  }, [previewMode, formData, selectedCustomerObj, quotations]);
  
  // Logic to determine if the user can edit this quotation
  const isReadOnly = useMemo(() => {
      // Sales Persons can use mobile to create new quotes, but checking ownership for existing.
      // We removed the blanket isMobile restriction so they can use the AI tool on mobile.
      
      if (userRole === 'Admin' || userRole === 'Management') return false;
      if (userRole === 'Sales Person') {
          // If creating new, it's editable
          if (editingQuotationId === null) return false;
          // If editing, check ownership
          const currentSalesPersonId = salesPersons.find(sp => sp.name === currentUser.name)?.id;
          // If formData is not loaded yet, default to readonly until we check ownership
          if (!formData) return true;
          return formData.salesPersonId !== currentSalesPersonId;
      }
      return true; // Other roles are read-only
  }, [userRole, editingQuotationId, formData, salesPersons, currentUser, isMobile]);

  const createNewQuotation = useCallback((): Quotation => {
    // For NEW quotations, we set ID to 0 initially (Offline Mode).
    // Real ID is generated only on SAVE to prevent collisions and background reset issues.
    
    // Auto-assign Sales Person ID only if the current user is a Sales Person
    let defaultSalesPersonId: number | null = null;
    if (userRole === 'Sales Person') {
        const me = salesPersons.find(sp => sp.name === currentUser.name);
        if (me) defaultSalesPersonId = me.id;
    }

    const defaultPreparedBy: PreparedBy = (PREPARED_BY_LIST as readonly string[]).includes(currentUser.name)
      ? (currentUser.name as PreparedBy)
      : 'Kumar';

    return {
      id: 0, // 0 indicates "New/Pending"
      quotationDate: getTodayDateString(),
      enquiryDate: getTodayDateString(),
      customerId: null,
      contactPerson: '',
      contactNumber: '',
      otherTerms: '± 5% Length Variation',
      paymentTerms: '100% Against Proforma Invoice',
      preparedBy: defaultPreparedBy,
      productsBrand: 'Lapp',
      salesPersonId: defaultSalesPersonId,
      modeOfEnquiry: 'Customer Email',
      status: 'Open',
      comments: '',
      details: [createEmptyQuotationItem()],
      gstAdded: true,
    };
  }, [userRole, salesPersons, currentUser]); 
  
  const handleCustomerOpen = useCallback(() => {
    // If all customers are already available in memory, skip remote fetch
    if (customers && customers.length >= 2000) return;
    if (searchedCustomers.length === 0) {
        const cached = Array.from(customerCache.values()).slice(0, 50);
        if (cached.length > 0) {
            setSearchedCustomers(cached);
        } else if (!isSearchingCustomers) {
            setIsSearchingCustomers(true);
            searchCustomers('').then(results => {
                setSearchedCustomers(results);
                setIsSearchingCustomers(false);
            }).catch(err => {
                console.error("handleCustomerOpen search error:", err);
                setIsSearchingCustomers(false);
            });
        }
    }
  }, [customers, searchedCustomers.length, isSearchingCustomers]);

  const handleCustomerSearch = useCallback((term: string) => {
      setCustomerSearchTerm(term);
      const clean = (term || '').trim();
      if (!clean) {
          const topList = (customers && customers.length > 0) ? customers.slice(0, 50) : Array.from(customerCache.values()).slice(0, 50);
          setSearchedCustomers(topList);
          return;
      }
      const words = clean.toLowerCase().split(/\s+/).filter(Boolean);
      const instantMatches: Customer[] = [];
      const source = (customers && customers.length > 0) ? customers : Array.from(customerCache.values());
      for (const c of source) {
          const name = (c.name || '').toLowerCase();
          const city = (c.city || '').toLowerCase();
          const idStr = String(c.id || '');
          if (words.every(w => name.includes(w) || city.includes(w) || idStr.includes(w))) {
              instantMatches.push(c);
              if (instantMatches.length >= 50) break;
          }
      }
      setSearchedCustomers(instantMatches);
  }, [customers]);

  // Eagerly hydrate commonly quoted products from quotations for 0ms autocomplete
  useEffect(() => {
      if (quotations && quotations.length > 0) {
          hydrateProductsFromQuotations(quotations);
      }
  }, [quotations]);

  const handleProductOpen = useCallback(() => {
      // Re-populate searchedProducts to always include latest cached and newly added products
      const cached = Array.from(productCacheByPartNo.values()).slice(0, 100);
      if (cached.length > 0) {
          setSearchedProducts(prev => {
              const map = new Map<number | string, Product>();
              cached.forEach(p => map.set(p.id || p.partNo, p));
              prev.forEach(p => { if (!map.has(p.id || p.partNo)) map.set(p.id || p.partNo, p); });
              return Array.from(map.values());
          });
      } else if (!isSearchingProducts) {
          setIsSearchingProducts(true);
          searchProducts('').then(results => {
              setSearchedProducts(results);
              setIsSearchingProducts(false);
          }).catch(err => {
              console.error(err);
              setIsSearchingProducts(false);
          });
      }
  }, [isSearchingProducts]);

  const handleProductSearch = useCallback((term: string) => {
      setProductSearchTerm(term);
      const clean = (term || '').trim();
      if (!clean) {
          const topList = Array.from(productCacheByPartNo.values()).slice(0, 50);
          setSearchedProducts(topList);
          return;
      }
      const words = clean.toLowerCase().split(/\s+/).filter(Boolean);
      const instantMatches: Product[] = [];
      for (const p of productCacheByPartNo.values()) {
          const pNo = (p.partNo || '').toLowerCase();
          const desc = (p.description || '').toLowerCase();
          if (words.every(w => pNo.includes(w) || desc.includes(w))) {
              instantMatches.push(p);
              if (instantMatches.length >= 50) break;
          }
      }
      setSearchedProducts(instantMatches);

      // Trigger asynchronous remote search if query >= 2 chars to load full products with latest price tiers
      if (clean.length >= 2) {
          searchProducts(clean).then(results => {
              if (results && results.length > 0) {
                  setSearchedProducts(prev => {
                      const map = new Map<number | string, Product>();
                      results.forEach(p => map.set(p.id || p.partNo, p));
                      prev.forEach(p => { if (!map.has(p.id || p.partNo)) map.set(p.id || p.partNo, p); });
                      return Array.from(map.values());
                  });
              }
          }).catch(() => {});
      }
  }, []);

  // Reset customer object whenever the quotation being edited changes.
  // This ensures customer/salesPerson data is always re-fetched when opening a quotation.
  useEffect(() => {
    setSelectedCustomerObj(null);
    setCustomerSearchTerm('');
    // Only reset the session lock when switching to a different quotation ID
    if (lastLoadedIdRef.current !== editingQuotationId) {
        lastLoadedIdRef.current = undefined;
        currentSessionIdRef.current = undefined;
    }
  }, [editingQuotationId]);

  useEffect(() => {
    // STRICT SESSION LOCK:
    // If the quotation for this ID (whether null for new draft or number for existing)
    // has ALREADY been loaded into form state, DO NOT touch formData!
    // This completely prevents peer actions (Vandita or other users saving quotations)
    // from wiping out the user's entered draft.
    if (lastLoadedIdRef.current === editingQuotationId) {
        return;
    }

    const quotationToEdit = quotations.find(q => q.id === editingQuotationId);
    
    // CRITICAL FIX: If we are looking for a specific ID but it's not in the list yet, 
    // WAIT. Do not fall back to createNewQuotation() as that wipes out the form state.
    if (editingQuotationId !== null && !quotationToEdit) {
        // Fetch from Supabase directly if deep-linked or not in initial memory list
        fetchSingleQuotation(editingQuotationId).then(q => {
            if (q) {
                setQuotations(prev => [...(prev || []).filter(item => item.id !== q.id), q]);
            }
        });
        return;
    }

    // Start new session and mark as loaded
    lastLoadedIdRef.current = editingQuotationId;
    currentSessionIdRef.current = editingQuotationId;

    // Use structured clone or deep copy to avoid mutating state directly if objects are shared
    let initialQuotation = quotationToEdit ? JSON.parse(JSON.stringify(quotationToEdit)) : createNewQuotation();
    originalQuotationOnLoadRef.current = quotationToEdit ? JSON.parse(JSON.stringify(quotationToEdit)) : null;
    isDirtyRef.current = false;
    userHasChangedQuotationDateRef.current = false;

    // Background freshness check for existing quotations: if another device/user saved a newer revision,
    // update the form seamlessly (only if the user hasn't started editing yet).
    if (editingQuotationId !== null && editingQuotationId > 0) {
        const targetId = editingQuotationId;
        fetchSingleQuotation(targetId).then(fresh => {
            if (!fresh || currentSessionIdRef.current !== targetId || isDirtyRef.current) return;
            const localRev = Number(initialQuotation.revisionNumber || 0);
            const remoteRev = Number(fresh.revisionNumber || 0);
            const localTime = initialQuotation.updatedAt ? new Date(initialQuotation.updatedAt).getTime() : 0;
            const remoteTime = fresh.updatedAt ? new Date(fresh.updatedAt).getTime() : 0;
            const detailsChanged = JSON.stringify(initialQuotation.details || []) !== JSON.stringify(fresh.details || []);
            if (remoteRev > localRev || (remoteTime > 0 && remoteTime > localTime) || detailsChanged || fresh.status !== initialQuotation.status) {
                const cloned = JSON.parse(JSON.stringify(fresh));
                originalQuotationOnLoadRef.current = JSON.parse(JSON.stringify(fresh));
                setFormData(cloned);
                setQuotations(prev => (prev || []).map(q => q.id === fresh.id ? fresh : q));
            }
        }).catch(() => {});
    }
    
    // Sanitize and patch missing fields for legacy data
    if (initialQuotation.details) {
        initialQuotation.details = initialQuotation.details.map((item: QuotationItem) => ({
            ...item,
            airFreightDetails: item.airFreightDetails || { weightPerMtr: 0, airFreightLeadTime: '' }
        }));
    }

    // AUTO-REPAIR: If date is missing or invalid, set to today
    const checkDate = new Date(initialQuotation.quotationDate);
    if (!initialQuotation.quotationDate || isNaN(checkDate.getTime())) {
        initialQuotation.quotationDate = getTodayDateString();
    }
    const checkEnquiryDate = new Date(initialQuotation.enquiryDate);
    if (!initialQuotation.enquiryDate || isNaN(checkEnquiryDate.getTime())) {
        initialQuotation.enquiryDate = getTodayDateString();
    }

    // Automatically assign Sales Person if missing
    if ((initialQuotation.salesPersonId === null || initialQuotation.salesPersonId === 0) && userRole === 'Sales Person') {
        const currentSp = salesPersons.find(sp => sp.name === currentUser.name);
        if (currentSp) {
            initialQuotation.salesPersonId = currentSp.id;
        }
    }

    setFormData(initialQuotation);

    if (initialQuotation.details) {
        const productIds = initialQuotation.details.map((d: QuotationItem) => d.productId).filter((id: number) => id > 0);
        const partNos = initialQuotation.details.map((d: QuotationItem) => d.partNo).filter((p: string) => Boolean(p && p.trim()));
        if (productIds.length > 0 || partNos.length > 0) {
            Promise.all([
                productIds.length > 0 ? getProductsByIds(productIds) : Promise.resolve([]),
                partNos.length > 0 ? getProductsByPartNos(partNos) : Promise.resolve([])
            ]).then(([byId, byPart]) => {
                const combined = [...byId, ...byPart];
                const prodMap = new Map<number, Product>();
                const partImgMap = new Map<string, string>();
                const partProdMap = new Map<string, Product>();
                for (const p of combined) {
                    if (p.id) prodMap.set(p.id, p);
                    if (p.partNo) {
                        const cleanP = p.partNo.trim().toLowerCase();
                        partProdMap.set(cleanP, p);
                        const unpadded = cleanP.replace(/^0+/, '');
                        if (unpadded) partProdMap.set(unpadded, p);
                        if (p.imageUrl) {
                            partImgMap.set(cleanP, p.imageUrl);
                            if (unpadded) partImgMap.set(unpadded, p.imageUrl);
                        }
                    }
                }
                setFetchedProducts(prodMap);

                // Auto-enrich details with image and productId if missing
                setFormData(prev => {
                    if (!prev || !prev.details) return prev;
                    let hasChanges = false;
                    const updatedDetails = prev.details.map(item => {
                        let updated = item;
                        const cleanPNo = (item.partNo || '').trim().toLowerCase();
                        const unpadded = cleanPNo.replace(/^0+/, '');
                        const matchedProd = (item.productId && prodMap.get(item.productId)) ||
                                            (cleanPNo && partProdMap.get(cleanPNo)) ||
                                            (unpadded && partProdMap.get(unpadded));

                        if (matchedProd && (!item.productId || item.productId <= 0)) {
                            updated = { ...updated, productId: matchedProd.id };
                            hasChanges = true;
                        }
                        if (!updated.imageUrl) {
                            const matchedImg = (matchedProd && matchedProd.imageUrl) ||
                                               (cleanPNo && partImgMap.get(cleanPNo)) ||
                                               (unpadded && partImgMap.get(unpadded));
                            if (matchedImg) {
                                updated = { ...updated, imageUrl: matchedImg };
                                hasChanges = true;
                            }
                        }
                        return updated;
                    });
                    return hasChanges ? { ...prev, details: updatedDetails } : prev;
                });
            }).catch(error => console.error("QuotationForm: Failed to fetch product details:", error));
        } else {
            setFetchedProducts(new Map());
        }
    }
  }, [editingQuotationId, quotations, createNewQuotation, salesPersons, userRole, currentUser]);

  // Apply staged AI Prepare / Update actions (from global AI panel or when switching quotes)
  useEffect(() => {
    if (!pendingAIAction || !formData) return;
    if (appliedAINonceRef.current === pendingAIAction.nonce) return;

    const isTargetNew = pendingAIAction.type === 'prepare' && (editingQuotationId === null || formData.id === 0);
    const isTargetExisting = pendingAIAction.type === 'update' && pendingAIAction.targetQuotationId === formData.id;
    if (!isTargetNew && !isTargetExisting) return;

    appliedAINonceRef.current = pendingAIAction.nonce;

    if (pendingAIAction.matchedProducts && pendingAIAction.matchedProducts.length > 0) {
      setFetchedProducts(prev => {
        const next = new Map(prev);
        pendingAIAction.matchedProducts.forEach(p => {
          if (p.id) next.set(p.id, p);
          cacheProductLocally(p);
        });
        return next;
      });
    }

    isDirtyRef.current = true;
    setFormData(prev => {
      if (!prev) return prev;
      const existingNonBlank = (prev.details || []).filter(d => (d.partNo && d.partNo.trim()) || (d.description && d.description.trim()));
      const nextDetails = pendingAIAction.type === 'update'
        ? (pendingAIAction.mode === 'replace' ? pendingAIAction.items : [...existingNonBlank, ...pendingAIAction.items])
        : pendingAIAction.items;

      let nextCustomerId = prev.customerId;
      let nextSalesPersonId = prev.salesPersonId;
      if (pendingAIAction.type === 'prepare' && pendingAIAction.customerId) {
        nextCustomerId = pendingAIAction.customerId;
        const matchedCust = (customers || []).find(c => c.id === pendingAIAction.customerId) || customerCache.get(Number(pendingAIAction.customerId));
        if (matchedCust?.salesPersonId) {
          nextSalesPersonId = matchedCust.salesPersonId;
        }
      }

      return {
        ...prev,
        customerId: nextCustomerId,
        salesPersonId: nextSalesPersonId,
        comments: pendingAIAction.comments ? (prev.comments ? `${prev.comments}\n${pendingAIAction.comments}` : pendingAIAction.comments) : prev.comments,
        details: nextDetails.length > 0 ? (nextDetails as any) : prev.details
      };
    });

    onClearPendingAIAction?.();
  }, [pendingAIAction, formData?.id, editingQuotationId, customers, onClearPendingAIAction]);

  useEffect(() => {
    const customerId = formData?.customerId;
    if (customerId && (!selectedCustomerObj || selectedCustomerObj.id !== customerId)) {
      // 1. Instant check in local customers prop (0ms!)
      const localCustomer = (customers || []).find(c => c.id === customerId);
      if (localCustomer) {
        setSelectedCustomerObj(localCustomer);
        return;
      }
      getCustomersByIds([customerId]).then(res => {
        try {
          if (res && res.length > 0) {
            setSelectedCustomerObj(res[0]);
            setSearchedCustomers(prev => {
              if (prev.some(c => c.id === res[0].id)) return prev;
              return [res[0], ...prev];
            });
          }
        } catch (err) {
          console.error("QuotationForm: Error processing fetched customer:", err);
        }
      }).catch(error => console.error("QuotationForm: Failed to fetch selected customer:", error));
    } else if (!customerId) {
      setSelectedCustomerObj(null);
    }
  }, [formData?.customerId, selectedCustomerObj, customers]);

  useEffect(() => {
    if (selectedCustomerObj && editingQuotationId === null) {
        if (userRole !== 'Sales Person') {
            const targetSpId = selectedCustomerObj.salesPersonId ?? null;
            if (targetSpId !== null) {
                setFormData(prev => (prev && (!prev.salesPersonId || prev.salesPersonId === 0)) ? {...prev, salesPersonId: targetSpId} : prev);
            }
        }
    }
  }, [selectedCustomerObj, editingQuotationId, userRole]);

  const handleRecheckPrices = useCallback(async () => {
    if (!formData || !formData.details || formData.details.length === 0) return;
    isDirtyRef.current = true;
    const targetDate = formData.quotationDate || getTodayDateString();
    let updatedCount = 0;

    // Ensure all products in quote details have genuine prices fetched from catalog
    const missingProdIds = formData.details
        .map(d => d.productId)
        .filter(id => id > 0 && (!fetchedProducts.has(id) || !fetchedProducts.get(id)?.prices?.length));
    const missingPartNos = formData.details
        .map(d => d.partNo)
        .filter(p => Boolean(p && p.trim()) && !Array.from(fetchedProducts.values()).some(fp => fp.partNo?.trim().toLowerCase() === p.trim().toLowerCase() && fp.prices?.length));

    let currentProdMap = new Map(fetchedProducts);
    if (missingProdIds.length > 0 || missingPartNos.length > 0) {
        try {
            const [byId, byPart] = await Promise.all([
                missingProdIds.length > 0 ? getProductsByIds(missingProdIds) : Promise.resolve([]),
                missingPartNos.length > 0 ? getProductsByPartNos(missingPartNos) : Promise.resolve([])
            ]);
            [...byId, ...byPart].forEach(p => {
                if (p.id) currentProdMap.set(p.id, p);
            });
            setFetchedProducts(currentProdMap);
        } catch (e) {
            console.warn("Could not fetch missing products for recheck:", e);
        }
    }

    const newDetails = formData.details.map(item => {
        const product = (item.productId && currentProdMap.get(item.productId)) ||
                        (item.partNo && Array.from(currentProdMap.values()).find(p => p.partNo?.trim().toLowerCase() === item.partNo?.trim().toLowerCase())) ||
                        (item.partNo && productCacheByPartNo.get(item.partNo.trim().toLowerCase()));

        if (product && product.prices && product.prices.length > 0) {
            const priceEntry = getPriceForDate(product, targetDate);
            if (priceEntry) {
                const newPrice = priceEntry.lp > 0 ? priceEntry.lp : priceEntry.sp;
                const roundedNew = Math.round(newPrice * 100) / 100;
                const roundedOld = Math.round((item.price || 0) * 100) / 100;
                if (Math.abs(roundedNew - roundedOld) > 0.01) {
                    updatedCount++;
                    const priceSource: 'LP' | 'SP' = priceEntry.lp > 0 ? 'LP' : 'SP';
                    return { ...item, price: newPrice, priceSource };
                }
            }
        }
        return item;
    });

    if (updatedCount > 0) {
        setFormData(prev => {
            if (!prev) return null;
            if (prev.id > 0) {
                const orig = originalQuotationOnLoadRef.current;
                const snap = prev.initialSnapshot || (orig && orig.details && orig.details.length > 0 ? {
                    quotationDate: orig.quotationDate,
                    details: JSON.parse(JSON.stringify(orig.details)),
                    otherTerms: orig.otherTerms,
                    paymentTerms: orig.paymentTerms,
                    gstAdded: orig.gstAdded
                } : {
                    quotationDate: prev.quotationDate,
                    details: JSON.parse(JSON.stringify(prev.details)),
                    otherTerms: prev.otherTerms,
                    paymentTerms: prev.paymentTerms,
                    gstAdded: prev.gstAdded
                });
                const newRev = Math.max(1, (prev.revisionNumber || 0) + 1);
                return {
                    ...prev,
                    details: newDetails,
                    revisionNumber: newRev,
                    initialSnapshot: snap,
                    status: 'Need Amendment'
                };
            }
            return { ...prev, details: newDetails };
        });
        setRecheckMessage(`Updated ${updatedCount} item(s) to match ${targetDate} & captured as Amendment`);
    } else {
        setRecheckMessage(`All items already match ${targetDate}`);
    }
    setTimeout(() => setRecheckMessage(null), 4000);
  }, [formData, fetchedProducts, getPriceForDate]);

  useEffect(() => {
    if (!formData || !formData.details?.length || fetchedProducts.size === 0) return;

    // SAFETY: If editing an existing quotation, DO NOT auto-overwrite saved historical prices on load!
    // Auto-eval on mount should only run for NEW quotations (id === 0).
    // For existing quotes, price recheck happens via handleRecheckPrices or when quotationDate is explicitly changed.
    const isExistingQuote = formData.id > 0;
    if (isExistingQuote && !userHasChangedQuotationDateRef.current) return;

    const targetDate = formData.quotationDate || getTodayDateString();

    const evaluationKey = `${targetDate}_${fetchedProducts.size}`;
    if (lastEvaluatedDateKeyRef.current === evaluationKey) return;
    lastEvaluatedDateKeyRef.current = evaluationKey;

    let wasUpdated = false;
    const newDetails = formData.details.map(item => {
        const product = (item.productId && fetchedProducts.get(item.productId)) ||
                        (item.partNo && Array.from(fetchedProducts.values()).find(p => p.partNo?.trim().toLowerCase() === item.partNo?.trim().toLowerCase())) ||
                        (item.partNo && productCacheByPartNo.get(item.partNo.trim().toLowerCase()));
        if (product && product.prices && product.prices.length > 0) {
            const priceEntry = getPriceForDate(product, targetDate);
            if (priceEntry) {
                const newPrice = priceEntry.lp > 0 ? priceEntry.lp : priceEntry.sp;
                const roundedNew = Math.round(newPrice * 100) / 100;
                const roundedOld = Math.round((item.price || 0) * 100) / 100;
                if (Math.abs(roundedNew - roundedOld) > 0.01) {
                    wasUpdated = true;
                    const priceSource: 'LP' | 'SP' = priceEntry.lp > 0 ? 'LP' : 'SP';
                    return { ...item, price: newPrice, priceSource };
                }
            }
        }
        return item;
    });
    if (wasUpdated) {
        setFormData(prev => {
            if (!prev) return null;
            if (prev.id > 0) {
                const orig = originalQuotationOnLoadRef.current;
                const snap = prev.initialSnapshot || (orig && orig.details && orig.details.length > 0 ? {
                    quotationDate: orig.quotationDate,
                    details: JSON.parse(JSON.stringify(orig.details)),
                    otherTerms: orig.otherTerms,
                    paymentTerms: orig.paymentTerms,
                    gstAdded: orig.gstAdded
                } : {
                    quotationDate: prev.quotationDate,
                    details: JSON.parse(JSON.stringify(prev.details)),
                    otherTerms: prev.otherTerms,
                    paymentTerms: prev.paymentTerms,
                    gstAdded: prev.gstAdded
                });
                const newRev = Math.max(1, (prev.revisionNumber || 0) + 1);
                return {
                    ...prev,
                    details: newDetails,
                    revisionNumber: newRev,
                    initialSnapshot: snap,
                    status: 'Need Amendment'
                };
            }
            return { ...prev, details: newDetails };
        });
    }
  }, [formData?.quotationDate, fetchedProducts, getPriceForDate]);

  useEffect(() => {
    const performSearch = async () => {
      // If search term is empty and we already have cached products, avoid redundant network calls
      if (!debouncedProductSearchTerm && searchedProducts.length > 0) return;
      setIsSearchingProducts(true);
      try {
          const results = await searchProducts(debouncedProductSearchTerm);
          setSearchedProducts(results);
      } catch (err) {
          console.error("Product search failed:", err);
      } finally {
          setIsSearchingProducts(false);
      }
    };
    performSearch();
  }, [debouncedProductSearchTerm]);
  
  useEffect(() => {
    // If all customers are already available in memory (>= 2000), skip remote search
    if (customers && customers.length >= 2000) return;
    let isCancelled = false;
    const performSearch = async () => {
      setIsSearchingCustomers(true);
      try {
        const results = await searchCustomers(debouncedCustomerSearchTerm);
        if (!isCancelled) {
          if (!debouncedCustomerSearchTerm && selectedCustomerObj && !results.some(c => c.id === selectedCustomerObj.id)) {
            setSearchedCustomers([selectedCustomerObj, ...results]);
          } else {
            setSearchedCustomers(results);
          }
        }
      } catch (err) {
        console.error("performCustomerSearch error:", err);
      } finally {
        if (!isCancelled) setIsSearchingCustomers(false);
      }
    };
    performSearch();
    return () => { isCancelled = true; };
  }, [debouncedCustomerSearchTerm, selectedCustomerObj, customers]);

  // Auto-enable printWithImages if any quotation item has an imageUrl or resolves from catalog map
  useEffect(() => {
    if (!formData?.details) return;
    const hasImg = formData.details.some(item => {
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
    if (hasImg) {
      setPrintWithImages(true);
    }
  }, [formData?.id, formData?.details, productImageMap]);

  const handleRefreshImages = useCallback(async () => {
    if (!formData || !formData.details || formData.details.length === 0) return;
    setIsRefreshingImages(true);
    try {
      const pIds = formData.details.map(d => d.productId).filter((id): id is number => typeof id === 'number' && id > 0);
      const pNos = formData.details.map(d => d.partNo).filter((p): p is string => Boolean(p && p.trim()));

      const [byId, byPart] = await Promise.all([
        pIds.length > 0 ? getProductsByIds(pIds) : Promise.resolve([]),
        pNos.length > 0 ? getProductsByPartNos(pNos) : Promise.resolve([])
      ]);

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

      setFetchedProducts(prev => {
        const next = new Map(prev);
        for (const [k, v] of prodMap.entries()) next.set(k, v);
        return next;
      });

      let updatedCount = 0;
      const updatedDetails = formData.details.map(item => {
        const cleanPNo = (item.partNo || '').trim().toLowerCase();
        const unpadded = cleanPNo.replace(/^0+/, '');
        const matchedImg = (item.productId && prodMap.get(item.productId)?.imageUrl) ||
                           (cleanPNo && partImgMap.get(cleanPNo)) ||
                           (unpadded && partImgMap.get(unpadded));

        if (matchedImg && item.imageUrl !== matchedImg) {
          updatedCount++;
          return { ...item, imageUrl: matchedImg };
        }
        return item;
      });

      const updatedFormData = { ...formData, details: updatedDetails };
      setFormData(updatedFormData);
      setPrintWithImages(true);

      // If existing quotation in database, persist the image backfill
      if (formData.id && formData.id > 0) {
        try {
          await upsertQuotation(updatedFormData);
          setQuotations(prev => prev.map(q => q.id === formData.id ? updatedFormData : q));
        } catch (saveErr) {
          console.warn("Could not auto-save refreshed quotation images to database:", saveErr);
        }
      }

      alert(`Offer images refreshed! ${updatedCount > 0 ? `Updated images for ${updatedCount} item(s).` : 'All items are already up to date.'}`);
    } catch (err: any) {
      console.error("Failed to refresh offer images:", err);
      alert(`Failed to refresh images: ${err?.message || 'Unknown error'}`);
    } finally {
      setIsRefreshingImages(false);
    }
  }, [formData, setQuotations]);

  const handleChange = (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => {
    isDirtyRef.current = true;
    const { name, value } = e.target;
    const isNumericId = name === 'salesPersonId';
    if (name === 'quotationDate') {
        userHasChangedQuotationDateRef.current = true;
        setFormData(prev => {
            if (!prev) return null;
            let priceChanged = false;
            const updatedDetails = prev.details.map(item => {
                const product = (item.productId && fetchedProducts.get(item.productId)) ||
                                (item.partNo && Array.from(fetchedProducts.values()).find(p => p.partNo?.trim().toLowerCase() === item.partNo?.trim().toLowerCase())) ||
                                (item.partNo && productCacheByPartNo.get(item.partNo.trim().toLowerCase()));
                if (product && product.prices && product.prices.length > 0) {
                    const priceEntry = getPriceForDate(product, value);
                    if (priceEntry) {
                        const newPrice = priceEntry.lp > 0 ? priceEntry.lp : priceEntry.sp;
                        const priceSource: 'LP' | 'SP' = priceEntry.lp > 0 ? 'LP' : 'SP';
                        if (Math.abs(newPrice - (item.price || 0)) > 0.01) {
                            priceChanged = true;
                        }
                        return { ...item, price: newPrice, priceSource };
                    }
                }
                return item;
            });

            if (priceChanged && prev.id > 0) {
                const orig = originalQuotationOnLoadRef.current;
                const snap = prev.initialSnapshot || (orig && orig.details && orig.details.length > 0 ? {
                    quotationDate: orig.quotationDate,
                    details: JSON.parse(JSON.stringify(orig.details)),
                    otherTerms: orig.otherTerms,
                    paymentTerms: orig.paymentTerms,
                    gstAdded: orig.gstAdded
                } : {
                    quotationDate: prev.quotationDate,
                    details: JSON.parse(JSON.stringify(prev.details)),
                    otherTerms: prev.otherTerms,
                    paymentTerms: prev.paymentTerms,
                    gstAdded: prev.gstAdded
                });
                return {
                    ...prev,
                    quotationDate: value,
                    details: updatedDetails,
                    revisionNumber: Math.max(1, (prev.revisionNumber || 0) + 1),
                    initialSnapshot: snap,
                    status: 'Need Amendment'
                };
            }
            return { ...prev, quotationDate: value, details: updatedDetails };
        });
        return;
    }
    if (name === 'salesPersonId') {
        const newId = value ? parseInt(value) : null;
        if (selectedCustomerObj && newId !== null && selectedCustomerObj.salesPersonId !== newId) {
            setSpModalState({
                isOpen: true,
                newSpId: newId,
                customerId: selectedCustomerObj.id,
                customerName: selectedCustomerObj.name,
                currentSpName: salesPersons.find(sp => sp.id === selectedCustomerObj.salesPersonId)?.name || 'None (Blank)',
                newSpName: salesPersons.find(sp => sp.id === newId)?.name || 'Unknown'
            });
        }
        setFormData(prev => prev ? { ...prev, salesPersonId: newId } : null);
        return;
    }
    setFormData(prev => prev ? { ...prev, [name]: isNumericId ? (value ? parseInt(value) : null) : value } : null);
  };
  
  const handleItemChange = async (index: number, field: keyof QuotationItem | `airFreightDetails.${keyof QuotationItem['airFreightDetails']}`, value: any) => {
    isDirtyRef.current = true;
    setFormData(prev => {
        if (!prev) return null;
        const newDetails = prev.details.map((item, i) => {
            if (i === index) {
                const updatedItem = { ...item };
                if (!updatedItem.airFreightDetails) updatedItem.airFreightDetails = { weightPerMtr: 0, airFreightLeadTime: '' }; // Safety init
                
                if (field.startsWith('airFreightDetails.')) {
                    const subField = field.split('.')[1] as keyof QuotationItem['airFreightDetails'];
                    updatedItem.airFreightDetails = { ...updatedItem.airFreightDetails, [subField]: value };
                } else { (updatedItem as any)[field] = value; }
                
                if (field === 'airFreightDetails.weightPerMtr') {
                    const product = fetchedProducts.get(updatedItem.productId);
                    if (product && product.weight !== value) {
                        updateProduct({ ...product, weight: value });
                    }
                }
                if (field === 'airFreight' && value === false) updatedItem.airFreightDetails.airFreightLeadTime = '';
                return updatedItem;
            }
            return item;
        });
        const isPriceOrDiscount = field === 'price' || field === 'discount';
        const nextStatus = (isPriceOrDiscount && prev.id > 0 && (prev.status === 'Open' || prev.status === 'Under Review'))
            ? 'Need Amendment'
            : prev.status;
        return { ...prev, details: newDetails, status: nextStatus };
    });
  };
  
  const handleProductSelect = (index: number, productId: number | string | null) => {
    isDirtyRef.current = true;
    if (!productId) {
        // Handle clear
        setFormData(prevFormData => {
            if (!prevFormData) return null;
            const newDetails = [...prevFormData.details];
            newDetails[index] = createEmptyQuotationItem();
            return { ...prevFormData, details: newDetails };
        });
        return;
    }

    const numericProductId = Number(productId);
    let product = searchedProducts.find(p => p.id === numericProductId) || 
                  fetchedProducts.get(numericProductId) || 
                  productCacheById.get(numericProductId) ||
                  (numericProductId ? Array.from(productCacheByPartNo.values()).find(p => p.id === numericProductId) : undefined);

    if (!product && typeof productId === 'string') {
        const clean = productId.trim().toLowerCase();
        product = productCacheByPartNo.get(clean) || searchedProducts.find(p => p.partNo?.trim().toLowerCase() === clean);
    }

    // Set immediate row details into state
    setFormData(prevFormData => {
        if (!prevFormData) return null;
        const targetDate = prevFormData.quotationDate || getTodayDateString();
        const priceEntry = product ? (getPriceForDate(product, targetDate) || (product.prices && product.prices.length > 0 ? product.prices[product.prices.length - 1] : null)) : null;
        const priceVal = priceEntry ? (priceEntry.lp > 0 ? priceEntry.lp : priceEntry.sp) : 0;
        const priceSource: 'LP' | 'SP' = priceEntry ? (priceEntry.lp > 0 ? 'LP' : 'SP') : 'LP';
        const resolvedImg = product ? (product.imageUrl || (product.prices && product.prices.find(pr => pr && (pr.imageUrl || pr.image_url))?.imageUrl) || '') : '';

        const newDetails = [...prevFormData.details];
        newDetails[index] = {
            ...newDetails[index],
            productId: product?.id || (numericProductId > 0 ? numericProductId : 0),
            partNo: product?.partNo || (typeof productId === 'string' ? productId : newDetails[index]?.partNo || ''),
            description: product?.description || newDetails[index]?.description || '',
            price: priceVal > 0 ? priceVal : newDetails[index]?.price || 0,
            priceSource: priceVal > 0 ? priceSource : (newDetails[index]?.priceSource || 'LP'),
            uom: product?.uom || newDetails[index]?.uom || 'M',
            imageUrl: resolvedImg || newDetails[index]?.imageUrl || '',
            airFreightDetails: {
                ...newDetails[index]?.airFreightDetails,
                weightPerMtr: product?.weight || newDetails[index]?.airFreightDetails?.weightPerMtr || 0
            }
        };
        return { ...prevFormData, details: newDetails };
    });

    if (product && product.id) {
        setFetchedProducts(prev => new Map(prev).set(product!.id, product!));
    }

    // If product has missing or empty prices (e.g. from hydration stub or cache), auto-fetch full product asynchronously
    const needsFetch = !product || !product.prices || product.prices.length === 0;
    if (needsFetch) {
        const fetchP = (product && product.id > 0)
            ? getProductsByIds([product.id])
            : (product?.partNo
                ? getProductsByPartNos([product.partNo])
                : (numericProductId > 0 ? getProductsByIds([numericProductId]) : (typeof productId === 'string' ? getProductsByPartNos([productId]) : Promise.resolve([]))));

        fetchP.then(prods => {
            if (prods && prods.length > 0) {
                const fullProd = prods[0];
                if (fullProd) {
                    if (fullProd.id) {
                        setFetchedProducts(prev => new Map(prev).set(fullProd.id, fullProd));
                        productCacheById.set(fullProd.id, fullProd);
                    }
                    if (fullProd.partNo) {
                        productCacheByPartNo.set(fullProd.partNo.trim().toLowerCase(), fullProd);
                    }
                    cacheProductLocally(fullProd, true);

                    setFormData(latestForm => {
                        if (!latestForm || !latestForm.details || !latestForm.details[index]) return latestForm;
                        const tDate = latestForm.quotationDate || getTodayDateString();
                        const pe = getPriceForDate(fullProd, tDate) || (fullProd.prices && fullProd.prices.length > 0 ? fullProd.prices[fullProd.prices.length - 1] : null);
                        const pVal = pe ? (pe.lp > 0 ? pe.lp : pe.sp) : 0;
                        const pSource: 'LP' | 'SP' = pe ? (pe.lp > 0 ? 'LP' : 'SP') : 'LP';
                        const fullImg = fullProd.imageUrl || (fullProd.prices && fullProd.prices.find(pr => pr && (pr.imageUrl || pr.image_url))?.imageUrl) || '';

                        const updatedDetails = [...latestForm.details];
                        updatedDetails[index] = {
                            ...updatedDetails[index],
                            productId: fullProd.id || updatedDetails[index].productId,
                            partNo: fullProd.partNo || updatedDetails[index].partNo,
                            description: fullProd.description || updatedDetails[index].description,
                            price: pVal > 0 ? pVal : updatedDetails[index].price,
                            priceSource: pVal > 0 ? pSource : updatedDetails[index].priceSource,
                            uom: fullProd.uom || updatedDetails[index].uom,
                            imageUrl: fullImg || updatedDetails[index].imageUrl,
                            airFreightDetails: {
                                ...updatedDetails[index].airFreightDetails,
                                weightPerMtr: fullProd.weight || updatedDetails[index].airFreightDetails?.weightPerMtr || 0
                            }
                        };
                        return { ...latestForm, details: updatedDetails };
                    });
                }
            }
        }).catch(err => {
            console.warn("Could not background-fetch full product info:", err);
        });
    }
  };

  const handleAddItem = (count: number = 1) => { 
    isDirtyRef.current = true;
    setFormData(prev => {
        if (!prev) return null;
        const newRows = Array.from({ length: count }, () => createEmptyQuotationItem());
        return { ...prev, details: [...prev.details, ...newRows] };
    });
  };
  const handleRemoveItem = (index: number) => {
    isDirtyRef.current = true;
    setFormData(prev => prev && prev.details.length > 1 ? { ...prev, details: prev.details.filter((_, i) => i !== index) } : prev);
  };
  const handleInsertItem = (index: number) => {
    isDirtyRef.current = true;
    setFormData(prev => {
        if (!prev) return null;
        const newDetails = [...prev.details];
        newDetails.splice(index + 1, 0, createEmptyQuotationItem());
        return { ...prev, details: newDetails };
    });
  };
  const handleAddAlternateItem = (index: number) => {
    isDirtyRef.current = true;
    setFormData(prev => {
        if (!prev || !prev.details[index]) return prev;
        const newDetails = [...prev.details];
        const target = newDetails[index];
        const groupId = target.optionGroupId && target.optionGroupId.trim()
            ? target.optionGroupId.trim()
            : `grp_${Date.now()}_${index}`;
        newDetails[index] = {
            ...target,
            optionGroupId: groupId,
            isAlternate: target.isAlternate ?? false,
            isSelectedOption: target.isSelectedOption ?? !target.isAlternate,
        };
        let insertAfterIdx = index;
        for (let i = index + 1; i < newDetails.length; i++) {
            if (newDetails[i].optionGroupId === groupId) {
                insertAfterIdx = i;
            } else {
                break;
            }
        }
        const altItem: QuotationItem = {
            ...createEmptyQuotationItem(),
            req: target.req,
            moq: target.moq,
            uom: target.uom,
            gst: target.gst,
            optionGroupId: groupId,
            isAlternate: true,
            isSelectedOption: false,
        };
        newDetails.splice(insertAfterIdx + 1, 0, altItem);
        return { ...prev, details: newDetails };
    });
  };
  const handleSelectAlternateOption = (index: number) => {
    isDirtyRef.current = true;
    setFormData(prev => {
        if (!prev || !prev.details[index]) return prev;
        const groupId = prev.details[index].optionGroupId;
        if (!groupId) return prev;
        const nextDetails = prev.details.map((it, idx) =>
            it.optionGroupId === groupId
                ? { ...it, isSelectedOption: idx === index }
                : it
        );
        return { ...prev, details: nextDetails };
    });
  };
  const handleSaveCustomer = async (newCustomer: Customer) => { 
    try {
        await upsertCustomer(newCustomer);
        setFormData(prev => prev ? { ...prev, customerId: newCustomer.id } : null); 
        setSelectedCustomerObj(newCustomer);
        setIsCustomerModalOpen(false); 
    } catch (error) {
        alert(error instanceof Error ? error.message : 'Failed to save customer');
    }
  };
  const handleSaveProduct = async (newProduct: Product) => { 
      const resolvedImg = newProduct.imageUrl || (newProduct.prices && newProduct.prices.find(pr => pr && (pr.imageUrl || pr.image_url))?.imageUrl) || '';
      const fullProduct = { ...newProduct, imageUrl: resolvedImg };

      // Ensure local caches are immediately populated
      cacheProductLocally(fullProduct, true);
      if (fullProduct.id) productCacheById.set(Number(fullProduct.id), fullProduct);
      if (fullProduct.partNo) productCacheByPartNo.set(fullProduct.partNo.trim().toLowerCase(), fullProduct);
      productSearchCache.clear();

      if (productToEdit) {
          await updateProduct(fullProduct);
          setFetchedProducts(prev => new Map(prev).set(fullProduct.id, fullProduct));
          setSearchedProducts(prev => [fullProduct, ...prev.filter(p => p.id !== fullProduct.id)]);
          
          setFormData(prev => {
              if (!prev || !prev.details) return prev;
              const targetDate = prev.quotationDate || getTodayDateString();
              let priceEntry = getPriceForDate(fullProduct, targetDate);
              if (!priceEntry && fullProduct.prices && fullProduct.prices.length > 0) {
                  priceEntry = fullProduct.prices[0];
              }
              const newPrice = priceEntry ? (priceEntry.lp > 0 ? priceEntry.lp : priceEntry.sp) : 0;
              const priceSource = priceEntry ? (priceEntry.lp > 0 ? 'LP' : 'SP') : 'LP';
              
              const newDetails = prev.details.map(item => {
                  if (item.productId === fullProduct.id) {
                      return { ...item, price: newPrice, priceSource, uom: fullProduct.uom, description: fullProduct.description, partNo: fullProduct.partNo, imageUrl: resolvedImg };
                  }
                  return item;
              });
              return { ...prev, details: newDetails };
          });
      } else {
          await addProductsBatch([fullProduct]); 
          setFetchedProducts(prev => new Map(prev).set(fullProduct.id, fullProduct));
          setSearchedProducts(prev => [fullProduct, ...prev.filter(p => p.id !== fullProduct.id)]);
          
          // Automatically add or fill this new product into the quotation details
          setFormData(prev => {
              if (!prev) return null;
              const targetDate = prev.quotationDate || getTodayDateString();
              let priceEntry = getPriceForDate(fullProduct, targetDate);
              if (!priceEntry && fullProduct.prices && fullProduct.prices.length > 0) {
                  priceEntry = fullProduct.prices[0];
              }
              const newPrice = priceEntry ? (priceEntry.lp > 0 ? priceEntry.lp : priceEntry.sp) : 0;
              const priceSource = priceEntry ? (priceEntry.lp > 0 ? 'LP' : 'SP') : 'LP';
              
              const currentDetails = prev.details || [];
              const lastIdx = currentDetails.length - 1;
              const lastIsEmpty = lastIdx >= 0 && !currentDetails[lastIdx].productId && !currentDetails[lastIdx].partNo;
              
              const itemToInsert: QuotationItem = {
                  ...(lastIsEmpty ? currentDetails[lastIdx] : createEmptyQuotationItem()),
                  productId: fullProduct.id,
                  partNo: fullProduct.partNo,
                  description: fullProduct.description,
                  price: newPrice,
                  priceSource,
                  uom: fullProduct.uom,
                  imageUrl: resolvedImg,
                  airFreightDetails: { ...((lastIsEmpty ? currentDetails[lastIdx].airFreightDetails : {}) || {}), weightPerMtr: fullProduct.weight }
              };
              
              const newDetails = [...currentDetails];
              if (lastIsEmpty) {
                  newDetails[lastIdx] = itemToInsert;
              } else {
                  newDetails.push(itemToInsert);
              }
              return { ...prev, details: newDetails };
          });
      }
      setIsProductModalOpen(false); 
      setProductToEdit(null);
  };

  const saveQuotation = async (quiet: boolean = false): Promise<Quotation | null> => {
    // LOGGING FOR DEBUGGING VANDITA ISSUE
    console.log("Saving Quotation:", {
        id: formData?.id,
        customerId: formData?.customerId,
        quotationDate: formData?.quotationDate,
        salesPersonId: formData?.salesPersonId
    });

    if (!formData || !formData.customerId || formData.customerId === 0) {
        alert("Please select a valid customer from the dropdown list before saving."); return null;
    }
    
    // Sales Person validation
    if (!formData.salesPersonId) {
        alert("Please select a Sales Person before saving."); return null;
    }

    const validatedDate = new Date(formData.quotationDate);
    if (!formData.quotationDate || isNaN(validatedDate.getTime()) || formData.quotationDate === '') {
        alert(`The Quotation Date is invalid. Please select a valid date.`); 
        return null;
    }
    
    // Enquiry Date validation
    const validatedEnquiryDate = new Date(formData.enquiryDate);
    if (!formData.enquiryDate || isNaN(validatedEnquiryDate.getTime()) || formData.enquiryDate === '') {
        alert(`The Enquiry Date is invalid. Please select a valid date.`); 
        return null;
    }

    // Final check for empty details
    if (!formData.details || formData.details.length === 0 || (formData.details.length === 1 && !formData.details[0].productId && !formData.details[0].partNo?.trim())) {
        alert("Please add at least one product with a valid Part Number.");
        return null;
    }

    // EXTRA SECURITY: Ensure no numeric 0 IDs reach Supabase for Customer/SalesPerson
    if (formData.customerId === 0 || formData.salesPersonId === 0) {
        alert("Invalid Customer or Sales Person selection. Please select again from the list.");
        return null;
    }

    try {
      setIsSubmitting(true);
      const isNew = editingQuotationId === null || formData.id === 0;
      const safeQuotations = quotations || [];
      
      let quotationToSave = { ...formData };

      // Automatic Amendment Detection & Revision Recording on Save:
      // When saving an existing quotation (id > 0), detect any content/pricing/terms/alternate change,
      // preserve Rev 0 snapshot, always increment revisionNumber, and append a Revision History entry.
      const stripMetaFromDetails = (dets: QuotationItem[]) =>
          (dets || []).map((d: any) => {
              const { _rev, _initialSnapshot, _revisionHistory, ...clean } = d || {};
              return clean;
          });

      const orig = originalQuotationOnLoadRef.current;
      if (!isNew && orig && orig.details && orig.details.length > 0) {
          const changedReasons: string[] = [];
          if (orig.details.length !== quotationToSave.details.length) changedReasons.push('Item count changed');
          if (orig.quotationDate !== quotationToSave.quotationDate) changedReasons.push('Quotation date changed');
          if ((orig.otherTerms || '') !== (quotationToSave.otherTerms || '')) changedReasons.push('Other terms changed');
          if ((orig.paymentTerms || '') !== (quotationToSave.paymentTerms || '')) changedReasons.push('Payment terms changed');
          if (Boolean(orig.gstAdded) !== Boolean(quotationToSave.gstAdded)) changedReasons.push('GST setting changed');
          if ((orig.customerId || null) !== (quotationToSave.customerId || null)) changedReasons.push('Customer changed');
          if ((orig.salesPersonId || null) !== (quotationToSave.salesPersonId || null)) changedReasons.push('Sales person changed');
          if ((orig.contactPerson || '') !== (quotationToSave.contactPerson || '')) changedReasons.push('Contact person changed');
          if ((orig.contactNumber || '') !== (quotationToSave.contactNumber || '')) changedReasons.push('Contact number changed');
          if ((orig.productsBrand || '') !== (quotationToSave.productsBrand || '')) changedReasons.push('Brand changed');

          let linePriceChanged = false;
          let lineDiscChanged = false;
          let lineQtyChanged = false;
          let lineItemChanged = false;
          let lineAltChanged = false;
          let lineStockChanged = false;
          let lineFreightChanged = false;

          for (let i = 0; i < Math.max(quotationToSave.details.length, orig.details.length); i++) {
              const curr = quotationToSave.details[i];
              const old = orig.details[i];
              if (!curr || !old) {
                  lineItemChanged = true;
                  continue;
              }
              if ((curr.partNo || '') !== (old.partNo || '') || (curr.description || '') !== (old.description || '')) {
                  lineItemChanged = true;
              }
              if ((Number(curr.moq) || 0) !== (Number(old.moq) || 0) || (Number(curr.req) || 0) !== (Number(old.req) || 0)) {
                  lineQtyChanged = true;
              }
              if (Math.abs((Number(curr.price) || 0) - (Number(old.price) || 0)) > 0.01) {
                  linePriceChanged = true;
              }
              if (Math.abs((Number(curr.discount) || 0) - (Number(old.discount) || 0)) > 0.01) {
                  lineDiscChanged = true;
              }
              if ((curr.stockStatus || '') !== (old.stockStatus || '')) {
                  lineStockChanged = true;
              }
              if (
                  Boolean(curr.airFreight) !== Boolean(old.airFreight) ||
                  (Number(curr.airFreightDetails?.weightPerMtr) || 0) !== (Number(old.airFreightDetails?.weightPerMtr) || 0) ||
                  (curr.airFreightDetails?.airFreightLeadTime || '') !== (old.airFreightDetails?.airFreightLeadTime || '')
              ) {
                  lineFreightChanged = true;
              }
              if (
                  (curr.optionGroupId || '') !== (old.optionGroupId || '') ||
                  Boolean(curr.isAlternate) !== Boolean(old.isAlternate) ||
                  Boolean(curr.isSelectedOption) !== Boolean(old.isSelectedOption)
              ) {
                  lineAltChanged = true;
              }
          }

          if (lineItemChanged) changedReasons.push('Items updated');
          if (lineQtyChanged) changedReasons.push('Qty/MOQ updated');
          if (linePriceChanged) changedReasons.push('Price updated');
          if (lineDiscChanged) changedReasons.push('Discount updated');
          if (lineStockChanged) changedReasons.push('Stock status updated');
          if (lineFreightChanged) changedReasons.push('Air freight updated');
          if (lineAltChanged) changedReasons.push('Alternate selection updated');

          const hasAnyRevisionChange = changedReasons.length > 0;
          const prevRev = Number(orig.revisionNumber || 0);
          const alreadyBumpedManually = Number(quotationToSave.revisionNumber || 0) > prevRev;

          if (hasAnyRevisionChange || alreadyBumpedManually) {
              if (!quotationToSave.initialSnapshot) {
                  quotationToSave.initialSnapshot = orig.initialSnapshot || {
                      quotationDate: orig.quotationDate,
                      details: stripMetaFromDetails(JSON.parse(JSON.stringify(orig.details))),
                      otherTerms: orig.otherTerms,
                      paymentTerms: orig.paymentTerms,
                      gstAdded: orig.gstAdded
                  };
              }
              const nextRev = alreadyBumpedManually
                  ? Number(quotationToSave.revisionNumber)
                  : prevRev + 1;
              quotationToSave.revisionNumber = nextRev;

              if (quotationToSave.status === 'Open' || quotationToSave.status === 'Under Review') {
                  quotationToSave.status = 'Need Amendment';
              }

              // Record compact Revision History (keeps Rev 0 baseline entry + every subsequent saved revision)
              const existingHistory = Array.isArray(orig.revisionHistory)
                  ? [...orig.revisionHistory]
                  : [];
              if (existingHistory.length === 0) {
                  const initSnapDetails = quotationToSave.initialSnapshot?.details || orig.details;
                  const initBase = (initSnapDetails || []).reduce((acc, it) => {
                      if (!isQuotationItemActive(it)) return acc;
                      const net = (Number(it.price) || 0) * (1 - (parseFloat(String(it.discount)) || 0) / 100);
                      return acc + net * (Number(it.moq) || Number(it.req) || 0);
                  }, 0);
                  const initTotal = Math.round(initBase * ((quotationToSave.initialSnapshot?.gstAdded ?? orig.gstAdded) ? 1.18 : 1));
                  existingHistory.push({
                      rev: 0,
                      savedAt: orig.updatedAt || orig.quotationDate || new Date().toISOString(),
                      savedBy: orig.preparedBy || 'System',
                      grandTotal: initTotal,
                      itemCount: (initSnapDetails || []).length,
                      summary: 'Original Offer (Rev 0)',
                  });
              }

              const newBase = (quotationToSave.details || []).reduce((acc, it) => {
                  if (!isQuotationItemActive(it)) return acc;
                  const net = (Number(it.price) || 0) * (1 - (parseFloat(String(it.discount)) || 0) / 100);
                  return acc + net * (Number(it.moq) || Number(it.req) || 0);
              }, 0);
              const newTotal = Math.round(newBase * (quotationToSave.gstAdded ? 1.18 : 1));

              existingHistory.push({
                  rev: nextRev,
                  savedAt: new Date().toISOString(),
                  savedBy: currentUser?.name || quotationToSave.preparedBy || 'User',
                  grandTotal: newTotal,
                  itemCount: (quotationToSave.details || []).length,
                  summary: changedReasons.length > 0 ? changedReasons.join(', ') : `Revision ${nextRev} saved`,
              });
              quotationToSave.revisionHistory = existingHistory;
          }
      }

      // Ensure initialSnapshot is preserved or derived from pristine loaded state if revision > 0
      if ((quotationToSave.revisionNumber || 0) > 0 && !quotationToSave.initialSnapshot) {
          if (orig && orig.details && orig.details.length > 0) {
              quotationToSave.initialSnapshot = orig.initialSnapshot || {
                  quotationDate: orig.quotationDate,
                  details: stripMetaFromDetails(JSON.parse(JSON.stringify(orig.details))),
                  otherTerms: orig.otherTerms,
                  paymentTerms: orig.paymentTerms,
                  gstAdded: orig.gstAdded
              };
          }
      }
      
      // DATABASE DISK & EGRESS OPTIMIZATION:
      // Strip heavy base64 strings from quotation items before saving to database.
      // Images are dynamically enriched on-the-fly from the product catalog in memory,
      // so storing redundant 50KB-100KB base64 strings inside 4,200 quotation JSONs was bloating DB to 500MB!
      if (quotationToSave.details && quotationToSave.details.length > 0) {
          quotationToSave.details = quotationToSave.details.map(d => {
              if (d.imageUrl && d.imageUrl.startsWith('data:image')) {
                  const { imageUrl, ...rest } = d;
                  return rest;
              }
              return d;
          });
      }

      if (isNew) {
          quotationToSave.id = 0; // DB will auto-generate it
      }
      
      const savedQuotation = await upsertQuotation(quotationToSave);
      
      await setQuotations(prev => {
          const currentQuotations = prev || [];
          if (isNew || !currentQuotations.some(q => q.id === savedQuotation.id)) {
              return [savedQuotation, ...currentQuotations];
          }
          return currentQuotations.map(q => q.id === savedQuotation.id ? savedQuotation : q);
      });

      setFormData(savedQuotation);
      originalQuotationOnLoadRef.current = JSON.parse(JSON.stringify(savedQuotation));
      isDirtyRef.current = false;
      currentSessionIdRef.current = savedQuotation.id; 
      lastLoadedIdRef.current = savedQuotation.id; 
      
      if (isNew) {
          setEditingQuotationId(savedQuotation.id);
          const url = new URL(window.location.href);
          url.searchParams.set('id', String(savedQuotation.id));
          window.history.pushState({}, '', url);
      }
      
      if (!quiet) {
          setSuccessModalData(savedQuotation);
      }
      return savedQuotation;
    } catch (error) {
      console.error("Submit Error:", error);
      alert(error instanceof Error ? error.message : "Failed to save quotation");
      return null;
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleSubmit = async (e?: React.FormEvent) => {
    e?.preventDefault();
    
    // Check if it's a newly created quotation
    const isNew = editingQuotationId === null || formData?.id === 0;
    
    // Open a blank tab synchronously during the click event to avoid popup blockers
    let newTab: Window | null = null;
    if (isNew && formData?.salesPersonId) {
        newTab = window.open('about:blank', 'whatsapp_share_tab');
    }

    const saved = await saveQuotation(false);
    
    if (saved && isNew && newTab) {
       const sp = salesPersons?.find(s => s.id === saved.salesPersonId);
       if (sp && sp.mobile) {
           const totalValue = calculateTotalAmount(saved);
           const appUrl = `${getPublicAppBaseUrl()}/?view_pdf=${saved.id}&format=standard`;
           
           const qtnNoStr = generateFormattedQuotationNumber(saved, quotations || []);
           const customerName = selectedCustomerObj?.name || 'Customer';
           const safeCustomerName = customerName.replace(/\s+/g, '_');
           const safeQtnNo = qtnNoStr.replace(/\//g, '-');
           const pdfFileName = `${safeCustomerName}_${safeQtnNo}`;

           const contactInfo = saved.contactPerson ? `\nContact: ${saved.contactPerson} ${saved.contactNumber ? `(${saved.contactNumber})` : ''}` : '';
           const message = `*New Quotation Assigned*\nQTN No: ${qtnNoStr}\nDate: ${saved.quotationDate}\nCustomer: ${customerName}${contactInfo}\nValue: ₹${totalValue.toLocaleString('en-IN')}\n\n📄 *View Offer (${pdfFileName}):*\n${appUrl}`;
           
           let phone = sp.mobile.replace(/\D/g, '');
           if (phone.length === 10) phone = '91' + phone;

           const isMobile = /iPhone|iPad|iPod|Android/i.test(navigator.userAgent);
           let url = '';
           if (isMobile) {
             url = `https://wa.me/${phone}?text=${encodeURIComponent(message)}`;
           } else {
             url = `https://web.whatsapp.com/send?phone=${phone}&text=${encodeURIComponent(message)}`;
           }
           
           newTab.location.href = url;
       } else {
           // No valid phone number, close the preemptive tab
           newTab.close();
       }
    } else if (newTab) {
       // Save failed or wasn't new, close the preemptive tab
       newTab.close();
    }
  };
  
  const handleSelectCustomer = useCallback((customer: Customer | null) => {
    if (isReadOnly) return;
    if (!customer) {
      setFormData(prev => prev ? { ...prev, customerId: null } : null);
      setSelectedCustomerObj(null);
      setCustomerSearchTerm('');
    } else {
      cacheCustomerLocally(customer);
      setFormData(prev => {
        if (!prev) return null;
        let newSpId = prev.salesPersonId;
        if (editingQuotationId === null) {
          if (userRole === 'Sales Person') {
            const me = salesPersons.find(sp => sp.name === currentUser.name);
            newSpId = me ? me.id : (customer.salesPersonId ?? null);
          } else {
            // Take sales person from customer master (leave null/blank if not assigned in master)
            newSpId = customer.salesPersonId ?? null;
          }
        }
        return {
          ...prev,
          customerId: customer.id,
          salesPersonId: newSpId
        };
      });
      setSelectedCustomerObj(customer);
      setCustomerSearchTerm('');

      // Always verify latest Customer Master salesPersonId from Supabase so stale cache never assigns old rep
      if (editingQuotationId === null && userRole !== 'Sales Person' && customer.id > 0) {
        fetchFreshCustomerById(customer.id).then(freshCust => {
          if (!freshCust) return;
          setSelectedCustomerObj(prev => (prev && prev.id === freshCust.id ? freshCust : prev));
          setFormData(prev => {
            if (!prev || prev.customerId !== freshCust.id) return prev;
            const freshSpId = freshCust.salesPersonId ?? null;
            if (prev.salesPersonId === freshSpId) return prev;
            return { ...prev, salesPersonId: freshSpId };
          });
        }).catch(() => {});
      }
    }
  }, [isReadOnly, editingQuotationId, userRole, currentUser, salesPersons, quotations]);

  const handleNewButtonClick = () => { 
      if (isReadOnly && userRole !== 'Sales Person') return;
      setEditingQuotationId(null); 
      currentSessionIdRef.current = null;
      lastLoadedIdRef.current = null;
      originalQuotationOnLoadRef.current = null;
      setSelectedCustomerObj(null);
      setCustomerSearchTerm('');
      setSearchedCustomers([]);
      setFetchedProducts(new Map());
      setFormData(createNewQuotation());
      const url = new URL(window.location.href); 
      if (!url.protocol.startsWith('blob')) { 
          url.searchParams.delete('id'); 
          window.history.pushState({}, '', url); 
      } 
  }
  
  const handleAddProductFromSearch = (product: Product, discount: number) => {
    setFormData(prev => {
        if (!prev) return null;
        const targetDate = prev.quotationDate || getTodayDateString();
        const priceEntry = getPriceForDate(product, targetDate) || (product.prices && product.prices.length > 0 ? product.prices[product.prices.length - 1] : null);
        const priceVal = priceEntry ? (priceEntry.lp > 0 ? priceEntry.lp : priceEntry.sp) : 0;
        const priceSource: 'LP' | 'SP' = priceEntry ? (priceEntry.lp > 0 ? 'LP' : 'SP') : 'LP';
        const newQuotationItem: QuotationItem = {
            productId: product.id,
            partNo: product.partNo,
            description: product.description,
            moq: 1,
            req: 1,
            price: priceVal,
            priceSource: priceSource,
            discount: discount,
            stockStatus: 'Ex-Stock',
            uom: product.uom,
            imageUrl: product.imageUrl || '',
            airFreight: false,
            airFreightDetails: { weightPerMtr: product.weight, airFreightLeadTime: '' }
        };
        const emptyItemIndex = prev.details.findIndex(item => !item.productId);
        const newDetails = [...prev.details];
        let targetIndex = emptyItemIndex;
        if (emptyItemIndex !== -1) {
            newDetails[emptyItemIndex] = newQuotationItem;
        } else {
            targetIndex = newDetails.length;
            newDetails.push(newQuotationItem);
        }
        setFetchedProducts(new Map(fetchedProducts).set(product.id, product));
        setIsProductSearchModalOpen(false);

        if (!product.prices || product.prices.length === 0) {
            const fetchPromise = product.id > 0 ? getProductsByIds([product.id]) : (product.partNo ? getProductsByPartNos([product.partNo]) : Promise.resolve([]));
            fetchPromise.then(prods => {
                if (prods && prods.length > 0) {
                    const fullProd = prods[0];
                    if (fullProd && fullProd.prices && fullProd.prices.length > 0) {
                        setFetchedProducts(prevFp => new Map(prevFp).set(fullProd.id, fullProd));
                        cacheProductLocally(fullProd, true);
                        setFormData(latest => {
                            if (!latest || !latest.details || !latest.details[targetIndex]) return latest;
                            const pe = getPriceForDate(fullProd, latest.quotationDate || getTodayDateString()) || fullProd.prices[fullProd.prices.length - 1];
                            const pv = pe ? (pe.lp > 0 ? pe.lp : pe.sp) : 0;
                            const ps: 'LP' | 'SP' = pe ? (pe.lp > 0 ? 'LP' : 'SP') : 'LP';
                            const updated = [...latest.details];
                            updated[targetIndex] = {
                                ...updated[targetIndex],
                                price: pv > 0 ? pv : updated[targetIndex].price,
                                priceSource: pv > 0 ? ps : updated[targetIndex].priceSource,
                                imageUrl: fullProd.imageUrl || updated[targetIndex].imageUrl
                            };
                            return { ...latest, details: updated };
                        });
                    }
                }
            }).catch(() => {});
        }

        return { ...prev, details: newDetails };
    });
  };
  
  const handlePreview = async (type: 'standard' | 'discounted' | 'withAirFreight') => { 
    if (!formData || !formData.customerId) { 
        alert("Please select a customer before previewing."); 
        return; 
    } 
    const saved = await saveQuotation(true); 
    if (saved) {
        setPreviewMode(type); 
    }
  };
  
  const handleExportExcel = async (exportType: 'standard' | 'discounted' | 'withAirFreight' = 'standard') => {
      if (!formData || !formData.details.length || !selectedCustomerObj) {
          alert("No data to export. Please select a customer and add items.");
          return;
      }

      try {
          const [{ default: ExcelJS }, { saveAs }] = await Promise.all([
              import('exceljs'),
              import('file-saver'),
          ]);
          const workbook = new ExcelJS.Workbook();
          const worksheet = workbook.addWorksheet('Quotation');

          const qtnNo = generateFormattedQuotationNumber(formData, quotations || []);
          const dateStr = new Date(formData.quotationDate).toLocaleDateString('en-GB');

          const totalCols = exportType === 'withAirFreight' ? 13 : (exportType === 'discounted' ? 11 : 9);
          const valueColChar = String.fromCharCode(64 + totalCols);

          // 1. FONT & BASE STYLING
          const baseColWidths = [6, 20, 36, 8, 8, 7]; // Sl, Part, Desc, MOQ, REQ, UOM
          let dynamicWidths: number[] = [];
          if (exportType === 'withAirFreight') {
              dynamicWidths = [12, 12, 12, 12, 12, 12, 12]; // Unit Price, Amount, Stock Status, Air Freight/Unit, Air Freight Amt, Air Lead Time, Total Amount
          } else if (exportType === 'discounted') {
              dynamicWidths = [12, 12, 12, 12, 14];
          } else {
              dynamicWidths = [12, 12, 14];
          }

          const widths = [...baseColWidths, ...dynamicWidths];
          worksheet.columns = widths.map((w, i) => ({ key: `col${i}`, width: w }));

          const baseFont = { name: 'Cambria', size: 10 };
          const titleFont = { name: 'Cambria', size: 14, bold: true, color: { argb: 'FF1E3A8A' } };
          const headerFont = { name: 'Cambria', size: 10, bold: true };
          const quotationTitleFont = { name: 'Cambria', size: 12, bold: true, underline: true };

          // 2. LOGO
          if (logoUrl) {
              try {
                  let buffer;
                  let extension: 'png' | 'jpeg' = 'png';
                  
                  if (logoUrl.startsWith('data:')) {
                      const base64Data = logoUrl.split(',')[1];
                      const binaryString = window.atob(base64Data);
                      const bytes = new Uint8Array(binaryString.length);
                      for (let i = 0; i < binaryString.length; i++) {
                          bytes[i] = binaryString.charCodeAt(i);
                      }
                      buffer = bytes.buffer;
                      extension = logoUrl.includes('image/jpeg') || logoUrl.includes('image/jpg') ? 'jpeg' : 'png';
                  } else {
                      const response = await fetch(logoUrl);
                      if (!response.ok) throw new Error(`HTTP ${response.status}`);
                      buffer = await response.arrayBuffer();
                  }

                  if (buffer) {
                      const imageId = workbook.addImage({
                          buffer: buffer,
                          extension: extension,
                      });
                      worksheet.addImage(imageId, {
                          tl: { col: 0, row: 0 },
                          ext: { width: 70, height: 70 }
                      });
                      // Logo is placed at A1 floating above the centered company name.
                  }
              } catch (e) {
                  console.error("Logo export error:", e);
              }
          }

          // 3. COMPANY HEADER
          const headerRowsArr = [
              ["SIDDHI KABEL CORPORATION PVT LTD"],
              ["# 3, 1st Main, 1st Block, B S K 3rd Stage, BENGALURU-560085."],
              ["Tel: 080-26720440 / Mob: 9620000947 | E-Mail: info@siddhikabel.com"],
              ["GSTIN/UIN: 29AAMCS4385H1ZQ | State Name : Karnataka, Code: 29"],
              [],
              ["QUOTATION"],
              []
          ];

          headerRowsArr.forEach((r, idx) => {
              const row = worksheet.addRow(r);
              row.eachCell(cell => {
                  if (idx === 0) cell.font = titleFont;
                  else if (idx === 5) cell.font = quotationTitleFont;
                  else cell.font = baseFont;
                  cell.alignment = { horizontal: 'center' };
              });
              if (idx <= 5) worksheet.mergeCells(row.number, 1, row.number, totalCols);
          });

          // 4. CUSTOMER & QUOTATION DETAILS
          const detailRowsArr = [
              ["BILLED TO:", "Quotation No:", qtnNo],
              [selectedCustomerObj.name, "Date:", dateStr],
              [selectedCustomerObj.address, "Enquiry Date:", new Date(formData.enquiryDate).toLocaleDateString('en-GB')],
              [`${selectedCustomerObj.city} - ${selectedCustomerObj.pincode}`, "Sales Person:", salesPersons.find(sp => sp.id === formData.salesPersonId)?.name || 'N/A'],
              [`Attn: ${formData.contactPerson} (${formData.contactNumber})`, "", ""]
          ];

          detailRowsArr.forEach((r, idx) => {
              const rowData = new Array(totalCols).fill("");
              rowData[0] = r[0]; // Billed To side
              rowData[totalCols - 3] = r[1]; // Quotation labels in column totalCols - 2
              rowData[totalCols - 2] = r[2]; // Quotation values in column totalCols - 1
              
              const row = worksheet.addRow(rowData);
              
              worksheet.mergeCells(row.number, 1, row.number, totalCols - 4); // A to F
              worksheet.mergeCells(row.number, totalCols - 1, row.number, totalCols); // Merge value cells

              row.getCell(1).font = (idx === 0) ? headerFont : baseFont;
              row.getCell(totalCols - 2).font = headerFont; // Label
              row.getCell(totalCols - 1).font = baseFont; // Value
              
              row.getCell(totalCols - 2).alignment = { horizontal: 'right' };
              row.getCell(totalCols - 1).alignment = { horizontal: 'right' };
          });
          worksheet.addRow([]); // Gap

          // 5. TABLE HEADERS
          let tableHeadersArr: string[] = [];
          if (exportType === 'withAirFreight') {
              tableHeadersArr = ["Sl. No", "Part No", "Description", "MOQ", "REQ", "UOM", "Unit Price", "Amount", "Stock Status", "Air Freight/Unit", "Air Freight Amt", "Air Lead Time", "Total Amount"];
          } else if (exportType === 'discounted') {
              tableHeadersArr = ["Sl. No", "Part No", "Description", "MOQ", "REQ", "UOM", "LP", "Disc %", "Net Price", "Total Amount", "Stock Status"];
          } else {
              tableHeadersArr = ["Sl. No", "Part No", "Description", "MOQ", "REQ", "UOM", "Unit Price", "Total Amount", "Stock Status"];
          }

          const tableHeaderRow = worksheet.addRow(tableHeadersArr);
          tableHeaderRow.eachCell(cell => {
              cell.font = headerFont;
              cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFEFEFEF' } };
              cell.border = { bottom: { style: 'thin' }, top: { style: 'thin' }, left: { style: 'thin' }, right: { style: 'thin' } };
              cell.alignment = { horizontal: 'center' };
          });

          // 6. DATA ROWS
          const startDataRow = tableHeaderRow.number + 1;
          formData.details.forEach((item, index) => {
              const rowNum = startDataRow + index;
              let rowData: any[] = [];
              
              if (exportType === 'withAirFreight') {
                  const weight = item.airFreightDetails?.weightPerMtr || 0;
                  const freightPerMtr = weight ? (weight / 1000 * airFreightRate) : 0;
                  const up = item.price * (1 - (parseFloat(String(item.discount)) || 0) / 100);
                  rowData = [
                      index + 1, item.partNo, item.description, item.moq, item.req, item.uom,
                      up,
                      { formula: `ROUND(G${rowNum}*D${rowNum}, 2)` }, // Amount
                      item.stockStatus,
                      (item.airFreight ? freightPerMtr : 0),
                      { formula: `ROUND(J${rowNum}*D${rowNum}, 2)` }, // Air Freight Amt
                      (item.airFreight && item.airFreightDetails) ? item.airFreightDetails.airFreightLeadTime : '-',
                      { formula: `ROUND(H${rowNum}+K${rowNum}, 2)` } // Total Amount (Amount + Air Freight Amt)
                  ];
              } else if (exportType === 'discounted') {
                  const lp = item.price;
                  const d = (parseFloat(String(item.discount)) || 0) / 100;
                  rowData = [
                      index + 1, item.partNo, item.description, item.moq, item.req, item.uom,
                      lp, d,
                      { formula: `ROUND(G${rowNum}*(1-H${rowNum}), 2)` },
                      { formula: `ROUND(D${rowNum}*I${rowNum}, 2)` },
                      item.stockStatus
                  ];
              } else {
                  const up = item.price * (1 - (parseFloat(String(item.discount)) || 0) / 100);
                  rowData = [
                      index + 1, item.partNo, item.description, item.moq, item.req, item.uom,
                      up,
                      { formula: `ROUND(D${rowNum}*G${rowNum}, 2)` },
                      item.stockStatus
                  ];
              }

              const row = worksheet.addRow(rowData);
              row.eachCell((cell, colNumber) => {
                  cell.font = baseFont;
                  cell.border = { bottom: { style: 'thin' }, top: { style: 'thin' }, left: { style: 'thin' }, right: { style: 'thin' } };
                  
                  // Alignment & Wrapping
                  const colHeader = tableHeadersArr[colNumber - 1];
                  if (colHeader === "Description" || colHeader === "Stock Status" || colHeader === "Air Lead Time") {
                      cell.alignment = { wrapText: true, vertical: 'middle' };
                  } else if (["Sl. No", "MOQ", "REQ", "UOM"].includes(colHeader)) {
                      cell.alignment = { horizontal: 'center', vertical: 'middle' };
                  } else if (colNumber >= 7) {
                      cell.alignment = { horizontal: 'right', vertical: 'middle' };
                      if (colHeader === "Disc %") {
                          cell.numFmt = '0.00%';
                      } else {
                          cell.numFmt = '#,##0.00';
                      }
                  } else {
                      cell.alignment = { vertical: 'middle' };
                  }
              });
          });

          // 7. SUMMARY
          const lastDataRow = worksheet.lastRow ? worksheet.lastRow.number : startDataRow;
          
          worksheet.addRow([]);
          
          const totalAmountColIdx = exportType === 'withAirFreight' ? totalCols : (totalCols - 1); // 1-indexed: H (8), J (10), M (13)
          const totalColCharForSum = String.fromCharCode(64 + totalAmountColIdx); // Total Amount column letter
          const labelStartCol = totalAmountColIdx - 3; // 1-indexed start col for merged label
          const labelEndCol = totalAmountColIdx - 1;   // 1-indexed end col for merged label

          const createSummaryRow = (label: string, formula: string) => {
              const rowData = new Array(totalCols).fill("");
              rowData[labelStartCol - 1] = label;
              rowData[totalAmountColIdx - 1] = { formula };
              const row = worksheet.addRow(rowData);

              worksheet.mergeCells(row.number, labelStartCol, row.number, labelEndCol);

              row.getCell(labelStartCol).alignment = { horizontal: 'right' };
              row.getCell(totalAmountColIdx).alignment = { horizontal: 'right' };
              return row;
          };

          const subtotalRow = createSummaryRow("SUBTOTAL:", `ROUND(SUM(${totalColCharForSum}${startDataRow}:${totalColCharForSum}${lastDataRow}), 2)`);
          subtotalRow.getCell(labelStartCol).font = headerFont;
          subtotalRow.getCell(totalAmountColIdx).numFmt = '#,##0.00';
          subtotalRow.getCell(totalAmountColIdx).font = headerFont;

          if (formData.gstAdded) {
              const gstRow = createSummaryRow("GST 18%:", `ROUND(${totalColCharForSum}${subtotalRow.number}*0.18, 2)`);
              gstRow.getCell(labelStartCol).font = headerFont;
              gstRow.getCell(totalAmountColIdx).numFmt = '#,##0.00';

              const roundOffRow = createSummaryRow("Round Off:", `ROUND(${totalColCharForSum}${subtotalRow.number}+${totalColCharForSum}${gstRow.number}, 0) - (${totalColCharForSum}${subtotalRow.number}+${totalColCharForSum}${gstRow.number})`);
              roundOffRow.getCell(labelStartCol).font = headerFont;
              roundOffRow.getCell(totalAmountColIdx).numFmt = '#,##0.00';

              const grandTotalRow = createSummaryRow("GRAND TOTAL:", `ROUND(${totalColCharForSum}${subtotalRow.number}+${totalColCharForSum}${gstRow.number}, 0)`);
              grandTotalRow.getCell(labelStartCol).font = titleFont;
              grandTotalRow.getCell(totalAmountColIdx).numFmt = '#,##0.00';
              grandTotalRow.getCell(totalAmountColIdx).font = titleFont;
          } else {
              const roundOffRow = createSummaryRow("Round Off:", `ROUND(${totalColCharForSum}${subtotalRow.number}, 0) - ${totalColCharForSum}${subtotalRow.number}`);
              roundOffRow.getCell(labelStartCol).font = headerFont;
              roundOffRow.getCell(totalAmountColIdx).numFmt = '#,##0.00';

              const grandTotalRow = createSummaryRow("TOTAL AMOUNT:", `ROUND(${totalColCharForSum}${subtotalRow.number}, 0)`);
              grandTotalRow.getCell(labelStartCol).font = titleFont;
              grandTotalRow.getCell(totalAmountColIdx).numFmt = '#,##0.00';
              grandTotalRow.getCell(totalAmountColIdx).font = titleFont;
          }

          // 8. FOOTER (Words & Terms)
          worksheet.addRow([]);
          const wordsRow = worksheet.addRow(["Amount in Words:", ""]);
          wordsRow.getCell(1).font = headerFont;
          
          const fSub = formData.details.reduce((s, i) => {
              const up = i.price * (1 - (parseFloat(String(i.discount)) || 0) / 100);
              const af = i.airFreight ? ((i.airFreightDetails?.weightPerMtr || 0) / 1000 * airFreightRate) : 0;
              return s + (up + af) * i.moq;
          }, 0);
          const fGrand = formData.gstAdded ? Math.round(fSub * 1.18) : Math.round(fSub);
          wordsRow.getCell(2).value = numberToWords(fGrand);
          wordsRow.getCell(2).font = baseFont;
          worksheet.mergeCells(wordsRow.number, 2, wordsRow.number, totalCols);

          worksheet.addRow([]);
          worksheet.addRow(["Terms & Conditions:"]).getCell(1).font = headerFont;
          const termsArr = [
            `1. Prices: Ex Godown, Bangalore. (The Above Mentioned Price Is Net Disounted)`,
            `2. Goods Service Tax: ${formData.gstAdded ? 'GST 18% or As applicable' : 'GST Extra 18% or As applicable'}`,
            `3. Delivery: Subject to Prior Sales.`,
            `4. Payment terms: ${formData.paymentTerms || 'As mentioned'}`,
            `5. Validity: Valid for One Week.`,
            `6. Other terms: ${formData.otherTerms || 'None'}`,
            `7. Please click the Part No for material Spec and datasheet.`
          ];
          
          termsArr.forEach(t => {
              const row = worksheet.addRow([t]);
              row.getCell(1).font = baseFont;
              worksheet.mergeCells(row.number, 1, row.number, totalCols); // Span across all columns
          });

          for (let i = 0; i < 4; i++) {
              worksheet.addRow([]);
          }
          const signTitleArr = new Array(totalCols).fill("");
          signTitleArr[totalCols - 4] = "For SIDDHI KABEL CORPORATION PVT LTD,";
          const signTitle = worksheet.addRow(signTitleArr);
          signTitle.getCell(totalCols - 3).font = headerFont;
          worksheet.mergeCells(signTitle.number, totalCols - 3, signTitle.number, totalCols);
          
          worksheet.addRow([]);
          worksheet.addRow([]);
          const signBottomArr = new Array(totalCols).fill("");
          signBottomArr[totalCols - 4] = formData.preparedBy
            ? `${formData.preparedBy} (${resolveSignerDetails(formData.preparedBy).title})`
            : "Authorised Signatory";
          const signBottom = worksheet.addRow(signBottomArr);
          signBottom.getCell(totalCols - 3).font = headerFont;
          worksheet.mergeCells(signBottom.number, totalCols - 3, signBottom.number, totalCols);

          // Page Setup to Fit to Page
          worksheet.pageSetup = {
              paperSize: 9, // A4
              orientation: 'portrait',
              fitToPage: true,
              fitToWidth: 1,
              fitToHeight: 0,
              margins: { left: 0.25, right: 0.25, top: 0.75, bottom: 0.75, header: 0.3, footer: 0.3 }
          };

          // Export
          const buffer = await workbook.xlsx.writeBuffer();
          saveAs(new Blob([buffer]), `Quotation_${qtnNo.replace(/\//g, '-')}.xlsx`);

      } catch (error) {
          console.error("Excel Export Error:", error);
          alert("Failed to export Excel. Error: " + (error instanceof Error ? error.message : String(error)));
      }
  };

  const currentQuotationIndex = useMemo(() => editingQuotationId === null ? -1 : quotations.findIndex(q => q.id === editingQuotationId), [editingQuotationId, quotations]);

  const handleNavigation = (direction: 'first' | 'prev' | 'next' | 'last') => {
      if (quotations.length === 0) return;
      let newIndex = 0;
      if (direction === 'first') newIndex = 0;
      else if (direction === 'last') newIndex = quotations.length - 1;
      else if (direction === 'prev') {
          if (currentQuotationIndex <= 0) return;
          newIndex = currentQuotationIndex - 1;
      }
      else if (direction === 'next') {
          if (currentQuotationIndex < 0) newIndex = 0;
          else newIndex = Math.min(quotations.length - 1, currentQuotationIndex + 1);
      }
      
      const newId = quotations[newIndex].id;
      setEditingQuotationId(newId);
      const url = new URL(window.location.href);
      if (!url.protocol.startsWith('blob')) {
        url.searchParams.set('id', String(newId));
        window.history.pushState({}, '', url);
      }
  };
  
  const totals = useMemo(() => {
      const activeQuotation = displayQuotation || formData;
      if (!activeQuotation || !activeQuotation.details) return { moq: 0, req: 0, amount: 0, airFreightAmount: 0, gstAmount: 0, grandTotal: 0 };
      
      // Automatically assign Sales Person if missing for new quotations
      if (editingQuotationId === null && formData.salesPersonId === null && userRole === 'Sales Person') {
          const currentSp = salesPersons.find(sp => sp.name === currentUser.name);
          if (currentSp) {
              setFormData(prev => prev ? { ...prev, salesPersonId: currentSp.id } : null);
          }
      }

      const baseTotals = activeQuotation.details.reduce((acc, item) => {
          if (!isQuotationItemActive(item)) return acc;
          const unitPrice = item.price * (1 - (parseFloat(String(item.discount)) || 0) / 100);
          acc.moq += item.moq || 0;
          acc.req += item.req || 0;
          acc.amount += unitPrice * item.moq || 0;
          const weight = item.airFreightDetails?.weightPerMtr || 0;
          acc.airFreightAmount += item.airFreight ? (weight / 1000 * airFreightRate) * item.moq : 0;
          return acc;
      }, { moq: 0, req: 0, amount: 0, airFreightAmount: 0 });

      const gstAmount = formData.gstAdded ? (baseTotals.amount + baseTotals.airFreightAmount) * 0.18 : 0;
      const exactTotal = baseTotals.amount + baseTotals.airFreightAmount + gstAmount;
      const grandTotal = Math.round(exactTotal);
      const roundOff = grandTotal - exactTotal;

      return { ...baseTotals, gstAmount, grandTotal, roundOff };
  }, [formData]);

  const selectedSalesPerson = useMemo(() => salesPersons.find(sp => sp.id === formData?.salesPersonId), [salesPersons, formData?.salesPersonId]);
  const { slLabels: alternateSlLabels, multiOptionGroups: alternateMultiOptionGroups } = useMemo(
      () => computeQuotationDisplayGroups((displayQuotation || formData)?.details || []),
      [displayQuotation, formData?.details]
  );
  const urlSelParam = useMemo(() => new URLSearchParams(window.location.search).get('sel') || '', []);
  const [appliedSelParam, setAppliedSelParam] = useState(false);

  const handleGridKeyDown = (e: React.KeyboardEvent, index: number, field: string) => {
    if (e.key === 'ArrowDown' || e.key === 'Enter') {
        e.preventDefault();
        const nextEl = inputRefs.current[`${index + 1}-${field}`];
        if (nextEl) {
            nextEl.focus();
            nextEl.select();
        }
    } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        const prevEl = inputRefs.current[`${index - 1}-${field}`];
        if (prevEl) {
             prevEl.focus();
             prevEl.select();
        }
    }
  };

  const handlePreviewSelectOption = (groupIndex: number, chosenCode: string) => {
    const grp = alternateMultiOptionGroups[groupIndex];
    if (!grp) return;
    const matched = grp.options.find(o => o.code === chosenCode);
    if (matched) handleSelectAlternateOption(matched.index);
  };

  if (previewMode !== 'none') {
    if (!formData || !selectedCustomerObj) return null;
    return (
        <div className="bg-slate-100 min-h-screen">
          <div className="bg-white shadow-md p-2 mb-4 flex justify-between items-center no-print sticky top-0 z-30">
            <h2 className="text-lg font-bold text-black">Preview</h2>
            <div className="flex items-center space-x-2">
              <button 
                onClick={() => {
                  const dateStr = formData.quotationDate || getTodayDateString();
                  const dateParts = dateStr.split('-');
                  const formattedDate = dateParts.length === 3 ? `${dateParts[2]}.${dateParts[1]}.${dateParts[0]}` : dateStr;
                  const qtnNo = generateFormattedQuotationNumber(formData, quotations || []).replace(/\//g, '-');
                  const customerName = (selectedCustomerObj?.name || 'Customer').trim();
                  document.title = `${customerName}_${qtnNo} ${formattedDate}`;
                  window.print();
                }} 
                className="bg-blue-600 hover:bg-blue-700 text-white font-bold py-1 px-3 rounded-md text-xs transition duration-300"
              >
                Print
              </button>
              <button 
                onClick={() => handleExportExcel(previewMode as any)}
                className="bg-green-600 hover:bg-green-700 text-white font-bold py-1 px-3 rounded-md text-xs transition duration-300"
              >
                Export to Excel
              </button>
              <label className="flex items-center gap-1.5 text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 px-2.5 py-1 rounded-md cursor-pointer border border-slate-300 select-none">
                <input 
                  type="checkbox" 
                  checked={printWithImages} 
                  onChange={e => setPrintWithImages(e.target.checked)} 
                  className="rounded text-indigo-600 focus:ring-indigo-500 h-3.5 w-3.5"
                />
                <span>Print with Images</span>
              </label>
              <button
                type="button"
                onClick={handleRefreshImages}
                disabled={isRefreshingImages}
                className="flex items-center gap-1 text-xs font-semibold text-sky-700 hover:text-sky-900 bg-sky-50 hover:bg-sky-100 px-2.5 py-1 rounded-md border border-sky-300 transition-colors disabled:opacity-50"
                title="Refresh product images from catalogue database"
              >
                <Icons.Refresh />
                <span>{isRefreshingImages ? 'Refreshing...' : 'Refresh Images'}</span>
              </button>
              {printWithImages && (
                <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-700 bg-slate-100 px-2 py-1 rounded-md border border-slate-300">
                  <span className="text-slate-600 text-[11px]">Size:</span>
                  <select
                    value={printImageSize}
                    onChange={e => setPrintImageSize(e.target.value as PrintImageSize)}
                    className="bg-white border border-slate-300 rounded text-xs py-0.5 px-1.5 font-medium text-slate-800 focus:outline-none focus:ring-1 focus:ring-indigo-500 cursor-pointer"
                    title="Select image size for preview and print"
                  >
                    <option value="sm">Small (40px)</option>
                    <option value="md">Normal (56px)</option>
                    <option value="lg">Large (80px)</option>
                    <option value="xl">Extra Large (110px)</option>
                  </select>
                </div>
              )}
              {userRole === 'Customer' ? (
                <>
                  <button 
                    type="button"
                    onClick={() => setIsShareModalOpen(true)} 
                    className="bg-emerald-600 hover:bg-emerald-700 text-white font-bold py-1 px-3 rounded-md text-xs transition duration-300 flex items-center gap-1 shadow-sm"
                    title="Share or Copy PDF Link"
                  >
                    <Icons.Share />
                    <span>Share PDF Link</span>
                  </button>
                  <button onClick={() => setPreviewMode('standard')} className={`py-1 px-3 rounded-md text-xs font-bold transition duration-300 ${previewMode === 'standard' ? 'bg-indigo-600 text-white' : 'bg-slate-200 text-slate-700 hover:bg-slate-300'}`}>Standard</button>
                  <button onClick={() => setPreviewMode('withAirFreight')} className={`py-1 px-3 rounded-md text-xs font-bold transition duration-300 ${previewMode === 'withAirFreight' ? 'bg-indigo-600 text-white' : 'bg-slate-200 text-slate-700 hover:bg-slate-300'}`}>Air Freight</button>
                  <button onClick={() => setView('quotations')} className="bg-slate-500 hover:bg-slate-600 text-white font-bold py-1 px-3 rounded-md text-xs transition duration-300">Back</button>
                </>
              ) : (
                <button onClick={() => setPreviewMode('none')} className="bg-slate-500 hover:bg-slate-600 text-white font-bold py-1 px-3 rounded-md text-xs transition duration-300">Close</button>
              )}
            </div>
          </div>
          <div id="print-area">
             {previewMode === 'standard' && <QuotationPrintView quotation={displayQuotation} allQuotations={quotations || []} customer={selectedCustomerObj} salesPerson={selectedSalesPerson} logoUrl={logoUrl ?? null} showImages={printWithImages} imageSize={printImageSize} productImageMap={productImageMap} onSelectOption={!isReadOnly ? handlePreviewSelectOption : undefined}/>}
             {previewMode === 'discounted' && <QuotationPrintViewDiscounted quotation={displayQuotation} allQuotations={quotations || []} customer={selectedCustomerObj} salesPerson={selectedSalesPerson} logoUrl={logoUrl ?? null} showImages={printWithImages} imageSize={printImageSize} productImageMap={productImageMap} onSelectOption={!isReadOnly ? handlePreviewSelectOption : undefined}/>}
             {previewMode === 'withAirFreight' && <QuotationPrintViewWithAirFreight quotation={displayQuotation} allQuotations={quotations || []} customer={selectedCustomerObj} salesPerson={selectedSalesPerson} logoUrl={logoUrl ?? null} showImages={printWithImages} imageSize={printImageSize} productImageMap={productImageMap} onSelectOption={!isReadOnly ? handlePreviewSelectOption : undefined}/>}
          </div>
        </div>
    );
  }



  if (!formData || !displayQuotation) return <div className="p-8 text-center text-xs text-black">Loading form...</div>;

  // Define Grid Columns based on user request
  const gridColumns = ['SL No', 'Part No', 'Description', 'MOQ', 'REQ', 'Price', 'Discount%', 'Unit Price', 'Amount', 'Stock Status', 'Air per Unit', 'Air Freight Amt', 'Air Lead Time'];
  if (!isReadOnly) gridColumns.push('');

  if (!formData) {
    return (
      <div className="flex items-center justify-center min-h-[400px]">
        <div className="flex flex-col items-center gap-2">
          <div className="animate-spin h-8 w-8 border-4 border-indigo-600 border-t-transparent rounded-full" />
          <span className="text-xs text-slate-500 font-medium">Loading Quotation...</span>
        </div>
      </div>
    );
  }

  return (
    <div className="p-2 bg-slate-50 min-h-screen font-sans pb-14">
      <div className="bg-white rounded-lg shadow-lg">
        <header className="bg-gradient-to-r from-slate-900 via-indigo-950 to-slate-900 text-white px-4 py-2.5 rounded-t-lg shadow-md border-b border-indigo-900/40">
           {/* Row 1: Primary Controls (Title, Nav, Key Actions, GST, Close) */}
           <div className="flex items-center justify-between gap-2.5 flex-wrap">
               {/* Left: Title & Navigation */}
               <div className="flex items-center gap-2 shrink-0">
                   <span className="text-xs font-black uppercase tracking-wider text-white bg-indigo-600/50 border border-indigo-400/30 px-2.5 py-1 rounded-md shadow-xs">
                       Quotation
                   </span>
                   {formData && formData.id > 0 && (
                       <span className="text-xs font-bold text-indigo-200 bg-white/10 px-2 py-1 rounded-md border border-white/10">
                           #{formData.id}
                       </span>
                   )}
                   <div className="flex items-center space-x-1 bg-white/10 p-0.5 rounded-md border border-white/10 ml-1">
                       <NavButton onClick={() => handleNavigation('first')} disabled={quotations.length === 0 || currentQuotationIndex <= 0}>|◀</NavButton>
                       <NavButton onClick={() => handleNavigation('prev')} disabled={quotations.length === 0 || currentQuotationIndex <= 0}>◀</NavButton>
                       <NavButton onClick={() => handleNavigation('next')} disabled={quotations.length === 0 || currentQuotationIndex >= quotations.length - 1}>▶</NavButton>
                       <NavButton onClick={() => handleNavigation('last')} disabled={quotations.length === 0 || currentQuotationIndex >= quotations.length - 1}>▶|</NavButton>
                   </div>

                   {/* Initial vs Amended Version Switcher */}
                    {formData && formData.id > 0 && (formData.revisionNumber > 0 || formData.initialSnapshot) && (
                        <div className="flex items-center gap-1.5 ml-1">
                            <div className="flex items-center bg-black/40 p-0.5 rounded-lg border border-white/15 text-[11px] font-bold shadow-inner">
                                <button
                                    type="button"
                                    onClick={() => setViewingVersion('initial')}
                                    className={`px-2.5 py-0.5 rounded-md transition-all ${viewingVersion === 'initial' ? 'bg-amber-400 text-slate-950 font-black shadow-xs' : 'text-slate-300 hover:text-white'}`}
                                    title="Click to view the original Initial Quotation (Rev 0)"
                                >
                                    Initial (Rev 0)
                                </button>
                                <button
                                    type="button"
                                    onClick={() => setViewingVersion('current')}
                                    className={`px-2.5 py-0.5 rounded-md transition-all ${viewingVersion === 'current' ? 'bg-indigo-600 text-white font-black shadow-xs' : 'text-slate-300 hover:text-white'}`}
                                    title="Click to view the active Amended Quotation"
                                >
                                    Amended (Rev {formData.revisionNumber || 1})
                                </button>
                            </div>
                            <button
                                type="button"
                                onClick={() => setIsDiffModalOpen(true)}
                                className="flex items-center gap-1.5 bg-gradient-to-r from-amber-400 to-amber-500 hover:from-amber-300 hover:to-amber-400 text-slate-950 font-black px-2.5 py-1 rounded-md text-xs shadow-xs transition-all transform active:scale-95 border border-amber-300/60"
                                title="Compare Initial Offer vs Final Amended Offer (Side-by-Side Analysis)"
                            >
                                <Icons.Diff />
                                <span>Compare Diff</span>
                            </button>
                        </div>
                    )}
               </div>

               {/* Right: Primary Lifecycle Actions + GST + Close in ONE continuous clean group */}
               <div className="flex items-center gap-1.5 shrink-0 ml-auto flex-wrap justify-end">
                   {(!isReadOnly || userRole === 'Sales Person') && (
                       <ActionButton onClick={handleNewButtonClick} title="New Quotation">
                           <Icons.New /><span>New</span>
                       </ActionButton>
                   )}
                   {(!isReadOnly || userRole === 'Sales Person') && (
                       <ActionButton onClick={() => setIsAIPanelOpen(true)} title="Siddhi Local AI Assistant (Part Search / PDF / Excel / Quotation)" className="bg-purple-100 text-purple-700 hover:bg-purple-200 border-purple-200">
                           <Icons.Sparkles /><span>AI Assist</span>
                       </ActionButton>
                   )}
                   {!isReadOnly && (
                       <ActionButton 
                           onClick={handleSubmit} 
                           title={isSubmitting ? "Saving..." : "Save & Share Quotation"} 
                           disabled={isSubmitting}
                           
                       >
                           {isSubmitting ? (
                               <div className="animate-spin h-3 w-3 border-2 border-white/30 border-t-white rounded-full" />
                           ) : (
                               <Icons.Save />
                           )}
                           <span className="text-indigo-950 font-bold">{isSubmitting ? "Saving..." : "Save & Share"}</span>
                       </ActionButton>
                   )}

                   {/* GST Added Toggle */}
                   <button
                       type="button"
                       onClick={() => {
                           isDirtyRef.current = true;
                           setFormData(prev => prev ? { ...prev, gstAdded: !prev.gstAdded } : null);
                       }}
                       className={`flex items-center gap-1.5 border shadow-xs rounded-md px-2.5 py-1 text-xs font-bold transition-all transform active:scale-95 ${
                           formData?.gstAdded 
                           ? 'bg-emerald-600 text-white border-emerald-500 shadow-emerald-950/20' 
                           : 'bg-white/10 text-slate-300 border-white/20 hover:bg-white/20'
                       }`}
                       title="Toggle GST Added Option"
                   >
                       {formData?.gstAdded ? (
                           <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                               <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M5 13l4 4L19 7" />
                           </svg>
                       ) : (
                           <span className="w-1.5 h-1.5 rounded-full bg-slate-400" />
                       )}
                       <span>GST Added</span>
                   </button>

                   {/* Close Button */}
                   <button 
                       type="button"
                       onClick={() => {
                           if (isDirtyRef.current && !isReadOnly) {
                               if (!window.confirm("You have unsaved changes. Close without saving?")) return;
                           }
                           setView('quotations');
                       }} 
                       className="bg-rose-600 hover:bg-rose-700 text-white border border-rose-500 rounded-md h-7 px-3 flex items-center justify-center font-bold text-xs shadow-sm transition-colors" 
                       title="Close and return to Quotations"
                   >
                       Close
                   </button>
               </div>
           </div>

           {/* Row 2: Secondary Toolstrip (Print views on left, Data/Utilities on right) */}
           <div className="mt-2 pt-2 border-t border-white/10 flex items-center justify-between gap-2 flex-wrap text-xs">
               {/* Left: Print Options Group */}
               <div className="flex items-center gap-1 bg-white/10 rounded-lg p-0.5 border border-white/10 shadow-xs">
                   <span className="text-[10px] font-bold uppercase tracking-wider text-indigo-200 px-1.5">Print:</span>
                   <ActionButton onClick={() => handlePreview('standard')} title="Print Standard View" className="px-2 py-1 text-[11px] h-6">
                       <Icons.PrintStandard /><span>Standard</span>
                   </ActionButton>
                   <ActionButton onClick={() => handlePreview('discounted')} title="Print Discounted View" className="px-2 py-1 text-[11px] h-6">
                       <Icons.PrintDiscount /><span>Discounted</span>
                   </ActionButton>
                   <ActionButton onClick={() => handlePreview('withAirFreight')} title="Print Air Freight View" className="px-2 py-1 text-[11px] h-6">
                       <Icons.PrintAirFreight /><span>Air Freight</span>
                   </ActionButton>
                   {/* In-Line Diff Toggle */}
                {formData && formData.id > 0 && (formData.revisionNumber > 0 || formData.initialSnapshot) && (
                    <button
                        type="button"
                        onClick={() => setShowInlineDiff(prev => !prev)}
                        className={`px-2.5 py-1 text-[11px] h-6 rounded-md font-bold border transition-all flex items-center gap-1 ${
                            showInlineDiff
                                ? 'bg-amber-400 text-slate-950 border-amber-300 shadow-xs'
                                : 'bg-white/10 text-slate-300 border-white/15 hover:text-white'
                        }`}
                        title="Toggle in-line difference highlights on quotation grid"
                    >
                        <span>In-Line Diff: {showInlineDiff ? 'ON' : 'OFF'}</span>
                    </button>
                )}
            </div>

            {/* Right: Quick Tools & Data Links */}
               <div className="flex items-center gap-1 bg-white/5 rounded-lg p-0.5 border border-white/10 ml-auto flex-wrap">
                   <ActionButton onClick={handleExportExcel} title="Export to Excel" className="px-2 py-1 text-[11px] h-6">
                       <Icons.Excel /><span>Excel</span>
                   </ActionButton>
                   
                   <ActionButton onClick={handleRefreshImages} disabled={isRefreshingImages} title="Refresh Product Images for this Offer" className="px-2 py-1 text-[11px] h-6">
                       <Icons.Refresh /><span>{isRefreshingImages ? 'Refreshing...' : 'Images'}</span>
                   </ActionButton>
                   {!isReadOnly && (
                       <>
                           <ActionButton onClick={() => setIsCustomerModalOpen(true)} title="Add New Customer" className="px-2 py-1 text-[11px] h-6">
                               <Icons.AddCustomer /><span>+ Customer</span>
                           </ActionButton>
                           <ActionButton onClick={() => setIsCustomerSearchModalOpen(true)} title="Search Customer Directory" className="px-2 py-1 text-[11px] h-6">
                               <Icons.SearchProduct /><span>Search Customer</span>
                           </ActionButton>
                           <ActionButton onClick={() => { setProductToEdit(null); setIsProductModalOpen(true); }} title="Add New Product" className="px-2 py-1 text-[11px] h-6">
                               <Icons.AddProduct /><span>+ Product</span>
                           </ActionButton>
                           <ActionButton onClick={() => setIsProductSearchModalOpen(true)} title="Search Product Catalogue" className="px-2 py-1 text-[11px] h-6">
                               <Icons.SearchProduct /><span>Search Product</span>
                           </ActionButton>
                       </>
                   )}
               </div>
           </div>
        </header>

        <form onSubmit={handleSubmit} className="p-2">
            {viewingVersion === 'initial' && (
                <div className="bg-amber-50 border-l-4 border-amber-500 p-2.5 mb-2 rounded-r-md text-xs flex items-center justify-between text-amber-900 shadow-xs">
                    <div className="flex items-center gap-2">
                        <span className="font-black bg-amber-200 text-amber-950 px-2 py-0.5 rounded text-[10px] uppercase tracking-wider">Initial Snapshot</span>
                        <span className="font-semibold">Viewing Original Quotation (Rev 0). This is read-only.</span>
                    </div>
                    <button
                        type="button"
                        onClick={() => setViewingVersion('current')}
                        className="bg-amber-500 hover:bg-amber-600 text-white px-2.5 py-1 rounded text-xs font-bold transition-colors shadow-2xs"
                    >
                        Return to Amended (Rev {formData.revisionNumber || 1})
                    </button>
                </div>
            )}
            
            {(formData?.details || []).some(isDiscountExceeded) && (
                <div className="bg-red-100 border-l-4 border-red-500 p-2 mb-2 text-xs text-red-700">
                    <p className="font-bold">Discount more than approved limit Pls cross check before sending</p>
                </div>
            )}

            {(() => {
                const targetDate = formData?.quotationDate || getTodayDateString();
                const olderItems = (formData?.details || []).filter(item => {
                    if (!item || !item.partNo) return false;
                    const p = (item.productId && fetchedProducts.get(item.productId)) ||
                              (item.partNo && Array.from(fetchedProducts.values()).find(fp => fp.partNo?.trim().toLowerCase() === item.partNo?.trim().toLowerCase())) ||
                              (item.partNo && productCacheByPartNo.get(item.partNo.trim().toLowerCase()));
                    return p && p.prices && p.prices.length > 0 && isItemPriceOlderThanThreshold(item, p, targetDate);
                });

                if (olderItems.length === 0) return null;

                const partNos = olderItems.map(it => it.partNo).filter(Boolean).slice(0, 4).join(', ');

                return (
                    <div className="bg-amber-50 border-l-4 border-amber-500 p-2.5 mb-2 rounded-r-md text-xs text-amber-900 flex items-center justify-between shadow-xs">
                        <div className="flex items-center gap-2">
                            <span className="font-bold text-amber-950 flex items-center gap-1">
                                <span>⚠️</span> Older price Need to check:
                            </span>
                            <span className="text-amber-900">
                                {partNos ? `Part ${partNos}${olderItems.length > 4 ? '...' : ''} has price older than ${THRESHOLD_DATE_DISPLAY}.` : `Some items have prices older than ${THRESHOLD_DATE_DISPLAY}.`} <span className="text-amber-700 italic">(Notification only)</span>
                            </span>
                        </div>
                        <button
                            type="button"
                            onClick={handleRecheckPrices}
                            className="bg-amber-600 hover:bg-amber-700 text-white font-bold px-2.5 py-1 rounded text-xs transition-colors shadow-2xs"
                        >
                            Re-check Prices
                        </button>
                    </div>
                );
            })()}
            
            {(isReadOnly && (userRole === 'Sales Person' && !isMobile)) && formData.id !== 0 && (
                <div className="bg-yellow-50 border-l-4 border-yellow-400 p-2 mb-2 text-xs text-yellow-700">
                    <p className="font-bold">View Only Mode</p>
                    <p>You are viewing a quotation created by another Sales Person. You cannot edit this.</p>
                </div>
            )}

            <div className="grid grid-cols-1 lg:grid-cols-3 gap-x-2 gap-y-1 text-xs">
                <div className="space-y-1">
                    <FormField label="Quotation No">
                        <div className="px-2 py-1 bg-slate-50 font-bold text-black rounded-r-md border border-slate-300 h-full flex items-center justify-between text-xs shadow-sm text-[11px]">
                            <span className="truncate" title={(formData?.id && formData.id > 0) ? generateFormattedQuotationNumber(formData, quotations || []) : 'New offer (Latest offer number will be allocated on save)'}>
                                {(formData?.id && formData.id > 0) 
                                    ? generateFormattedQuotationNumber(formData, quotations || []) 
                                    : `New (Next: #${Math.max(((quotations || []).reduce((max, q) => Math.max(max, q.id || 0), 0) + 1), 6563)})`}
                            </span>
                            {formData?.id && formData.id > 0 && !isReadOnly && (
                                <button
                                    type="button"
                                    onClick={() => {
                                        isDirtyRef.current = true;
                                        setFormData(prev => {
                                            if (!prev) return null;
                                            const newRev = (prev.revisionNumber || 0) + 1;
                                            // Snapshot the pristine state as Initial Rev 0 if not already snapshotted
                                            const orig = originalQuotationOnLoadRef.current;
                                            const snap = prev.initialSnapshot || (orig && orig.details && orig.details.length > 0 ? {
                                                quotationDate: orig.quotationDate,
                                                details: JSON.parse(JSON.stringify(orig.details)),
                                                otherTerms: orig.otherTerms,
                                                paymentTerms: orig.paymentTerms,
                                                gstAdded: orig.gstAdded
                                            } : {
                                                quotationDate: prev.quotationDate,
                                                details: JSON.parse(JSON.stringify(prev.details)),
                                                otherTerms: prev.otherTerms,
                                                paymentTerms: prev.paymentTerms,
                                                gstAdded: prev.gstAdded
                                            });
                                            return { ...prev, revisionNumber: newRev, initialSnapshot: snap };
                                        });
                                    }}
                                    className="ml-1 bg-indigo-50 hover:bg-indigo-100 text-indigo-700 border border-indigo-200 px-1.5 py-0.5 rounded text-[10px] font-bold shrink-0 transition-colors"
                                    title="Click to increment Revision number when modifying this quotation"
                                >
                                    + Rev {formData.revisionNumber ? formData.revisionNumber + 1 : 1}
                                </button>
                            )}
                        </div>
                    </FormField>
                    <FormField label="Quotation Date">
                        <div className="flex items-center w-full gap-1">
                            <input 
                                type="date" 
                                name="quotationDate" 
                                value={formData.quotationDate} 
                                onChange={handleChange} 
                                className="w-full px-2 py-1 h-full text-xs border border-slate-300 rounded-r-md focus:ring-1 focus:ring-blue-500 focus:border-blue-500 shadow-sm text-black" 
                                disabled={isReadOnly}
                            />
                            {!isReadOnly && (
                                <button
                                    type="button"
                                    onClick={handleRecheckPrices}
                                    className="bg-blue-50 hover:bg-blue-100 text-blue-700 border border-blue-200 px-2 py-1 rounded text-[11px] font-bold shrink-0 transition-all flex items-center gap-1 shadow-sm"
                                    title="Recheck and update all item prices to match this Quotation Date"
                                >
                                    <span>🔄 Recheck Prices</span>
                                </button>
                            )}
                        </div>
                    </FormField>
                    {recheckMessage && (
                        <div className="ml-[33.33%] pl-1 text-[11px] font-semibold text-emerald-600 transition-all">
                            ✓ {recheckMessage}
                        </div>
                    )}
                    <FormField label="Enquiry Date"><input type="date" name="enquiryDate" value={formData.enquiryDate} onChange={handleChange} className="w-full px-2 py-1 h-full text-xs border border-slate-300 rounded-r-md focus:ring-1 focus:ring-blue-500 focus:border-blue-500 shadow-sm text-black" disabled={isReadOnly}/></FormField>
                    <FormField label="Customer" className='items-start'>
                        <div className="flex items-center w-full h-full gap-1">
                            <div className={`h-full flex-1 border border-slate-300 rounded-md shadow-sm text-black ${isReadOnly ? 'bg-slate-100' : ''}`}>
                                <SearchableSelect<Customer> 
                                    options={displayedCustomers} 
                                    value={formData.customerId} 
                                    onChange={val => {
                                        if (!val) {
                                            handleSelectCustomer(null);
                                        } else {
                                            const customer = (customers || []).find(c => c.id === val) || 
                                                             searchedCustomers.find(c => c.id === val) || 
                                                             customerCache.get(Number(val));
                                            handleSelectCustomer(customer || null);
                                        }
                                    }} 
                                    idKey="id" 
                                    displayKey="name" 
                                    placeholder="Search customer by name, city, or ID..." 
                                    onSearch={handleCustomerSearch} 
                                    isLoading={isSearchingCustomers} 
                                    onOpen={handleCustomerOpen}
                                    disabled={isReadOnly}
                                />
                            </div>
                            {!isReadOnly && (
                                <button
                                    type="button"
                                    onClick={() => setIsCustomerSearchModalOpen(true)}
                                    className="h-full px-2 bg-indigo-50 hover:bg-indigo-100 text-indigo-700 border border-indigo-200 rounded-md text-[11px] font-bold shrink-0 transition-colors flex items-center gap-1 shadow-xs"
                                    title="Search customer directory modal"
                                >
                                    <span>🔍 Search</span>
                                </button>
                            )}
                        </div>
                    </FormField>
                     {selectedCustomerObj && (
                        <div className="ml-[33.33%] pl-1 text-[10px] text-black whitespace-normal break-words leading-tight" title={`${selectedCustomerObj.address || ''}, ${selectedCustomerObj.city || ''} - ${selectedCustomerObj.pincode || ''}`}>
                            {selectedCustomerObj.address || ''}, {selectedCustomerObj.city || ''} - {selectedCustomerObj.pincode || ''}
                            {!selectedCustomerObj.salesPersonId && (
                                <div className="text-amber-700 bg-amber-50 border border-amber-200 px-1 py-0.5 rounded font-semibold mt-0.5 inline-block">
                                    ⚠️ No Sales Person in Master. Please select one.
                                </div>
                            )}
                        </div>
                     )}
                </div>
                <div className="space-y-1">
                    <FormField label="Contact Name"><input type="text" name="contactPerson" value={formData.contactPerson} onChange={handleChange} className="w-full px-2 py-1 h-full text-xs border border-slate-300 rounded-r-md focus:ring-1 focus:ring-blue-500 focus:border-blue-500 shadow-sm text-black" disabled={isReadOnly}/></FormField>
                    <FormField label="Contact No"><input type="text" name="contactNumber" value={formData.contactNumber} onChange={handleChange} className="w-full px-2 py-1 h-full text-xs border border-slate-300 rounded-r-md focus:ring-1 focus:ring-blue-500 focus:border-blue-500 shadow-sm text-black" disabled={isReadOnly}/></FormField>
                    <FormField label="Other Terms"><input type="text" name="otherTerms" value={formData.otherTerms} onChange={handleChange} className="w-full px-2 py-1 h-full text-xs border border-slate-300 rounded-r-md focus:ring-1 focus:ring-blue-500 focus:border-blue-500 shadow-sm text-black" disabled={isReadOnly}/></FormField>
                    <FormField label="Payment"><select name="paymentTerms" value={formData.paymentTerms} onChange={handleChange} className="w-full px-2 py-1 h-full text-xs border border-slate-300 bg-white rounded-r-md focus:ring-1 focus:ring-blue-500 focus:border-blue-500 shadow-sm disabled:bg-slate-100 text-black" disabled={isReadOnly}>{PAYMENT_TERMS.map(t => <option key={t} value={t}>{t}</option>)}</select></FormField>
                    <FormField label="Prepared By"><select name="preparedBy" value={formData.preparedBy} onChange={handleChange} className="w-full px-2 py-1 h-full text-xs border border-slate-300 bg-white rounded-r-md focus:ring-1 focus:ring-blue-500 focus:border-blue-500 shadow-sm disabled:bg-slate-100 text-black" disabled={isReadOnly}>{PREPARED_BY_LIST.map(p => <option key={p} value={p}>{p}</option>)}</select></FormField>
                </div>
                <div className="space-y-1">
                    <FormField label="Products Brand"><select name="productsBrand" value={formData.productsBrand} onChange={handleChange} className="w-full px-2 py-1 h-full text-xs border border-slate-300 bg-white rounded-r-md focus:ring-1 focus:ring-blue-500 focus:border-blue-500 shadow-sm disabled:bg-slate-100 text-black" disabled={isReadOnly}>{PRODUCTS_BRANDS.map(b => <option key={b} value={b}>{b}</option>)}</select></FormField>
                    <FormField label="Sales Person"><select name="salesPersonId" value={formData.salesPersonId || ''} onChange={handleChange} className="w-full px-2 py-1 h-full text-xs border border-slate-300 bg-white rounded-r-md focus:ring-1 focus:ring-blue-500 focus:border-blue-500 shadow-sm disabled:bg-slate-100 text-black" disabled={isReadOnly}><option value="">Select...</option>{salesPersons.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}</select></FormField>
                    <FormField label="Enquiry Mode"><select name="modeOfEnquiry" value={formData.modeOfEnquiry} onChange={handleChange} className="w-full px-2 py-1 h-full text-xs border border-slate-300 bg-white rounded-r-md focus:ring-1 focus:ring-blue-500 focus:border-blue-500 shadow-sm disabled:bg-slate-100 text-black" disabled={isReadOnly}>{MODES_OF_ENQUIRY.map(m => <option key={m} value={m}>{m}</option>)}</select></FormField>
                    <FormField label="Status"><select name="status" value={formData.status} onChange={handleChange} className="w-full px-2 py-1 h-full text-xs border border-slate-300 bg-white rounded-r-md focus:ring-1 focus:ring-blue-500 focus:border-blue-500 shadow-sm disabled:bg-slate-100 text-black">{QUOTATION_STATUSES.map(s => <option key={s} value={s}>{s}</option>)}</select></FormField>
                    {selectedCustomerObj && selectedCustomerObj.discountStructure && typeof selectedCustomerObj.discountStructure === 'object' && !Array.isArray(selectedCustomerObj.discountStructure) && (
                        <div className="flex flex-wrap gap-1 mt-1 text-[10px] border border-slate-200 p-1 rounded bg-slate-50 text-black">
                            {(() => {
                                try {
                                    const entries = Object.entries(selectedCustomerObj.discountStructure);
                                    if (entries.length === 0) return <span className="text-slate-400">No special discounts</span>;
                                    return entries.map(([key, value]) => {
                                        const val = Number(value);
                                        if (!isNaN(val) && val > 0) {
                                            return (
                                                <div key={key} className="px-1 bg-slate-200 rounded">
                                                    <span className="font-semibold capitalize">{key.replace(/([A-Z])/g, ' $1')}</span>: {val}%
                                                </div>
                                            );
                                        }
                                        return null;
                                    });
                                } catch (e) {
                                    return <span className="text-rose-500">Error loading discounts</span>;
                                }
                            })()}
                        </div>
                    )}
                </div>
            </div>

            {urlSelParam && alternateMultiOptionGroups.length > 0 && !appliedSelParam && !isReadOnly && (
                <div className="mt-3 bg-emerald-50 border border-emerald-300 rounded-lg p-3 flex flex-wrap items-center justify-between gap-3 shadow-xs">
                    <div className="flex items-center gap-2.5 text-xs text-emerald-950">
                        <span className="px-2 py-0.5 rounded bg-emerald-600 text-white font-bold uppercase text-[10px]">
                            Customer Selection Received
                        </span>
                        <span>
                            Link includes selected alternate options: <strong className="font-mono">{urlSelParam}</strong>. Apply to update this quotation before saving.
                        </span>
                    </div>
                    <button
                        type="button"
                        onClick={() => {
                            isDirtyRef.current = true;
                            setFormData(prev => (prev ? applySelectionCodesToQuotation(prev, urlSelParam) : prev));
                            setAppliedSelParam(true);
                        }}
                        className="bg-emerald-600 hover:bg-emerald-700 text-white px-3 py-1.5 rounded-md text-xs font-bold transition-colors cursor-pointer"
                    >
                        Apply Customer Selection
                    </button>
                </div>
            )}

            <div className="mt-3 overflow-x-auto">
                <table className="min-w-full border-collapse border border-slate-300 text-[11px]">
                    <thead className="bg-gradient-to-r from-indigo-600 to-indigo-700 text-white font-bold shadow-sm">
                        <tr className="divide-x divide-slate-300">
                            {gridColumns.map(h => <th key={h} className="p-1 text-center whitespace-nowrap">{h}</th>)}
                        </tr>
                    </thead>
                    <tbody className="bg-white text-xs text-black">{((displayQuotation || formData).details || []).map((item, index) => {
                        const unitPrice = item.price * (1 - (parseFloat(String(item.discount)) || 0) / 100); 
                        const amount = unitPrice * (item.moq || 0); 
                        const freightPerMtr = item.airFreightDetails?.weightPerMtr ? (item.airFreightDetails.weightPerMtr / 1000 * airFreightRate) : 0; 
                        const freightTotal = item.airFreight ? freightPerMtr * (item.moq || 0) : 0; 
                        const limitExceeded = isDiscountExceeded(item);
                        const currentProduct = (item.productId && fetchedProducts.get(item.productId)) ||
                            (item.partNo && Array.from(fetchedProducts.values()).find(fp => fp.partNo?.trim().toLowerCase() === item.partNo?.trim().toLowerCase())) ||
                            (item.partNo && productCacheByPartNo.get(item.partNo.trim().toLowerCase())) ||
                            (item.partNo ? {
                                id: item.productId || item.partNo,
                                partNo: item.partNo,
                                description: item.description || '',
                                prices: [],
                                imageUrl: item.imageUrl,
                                uom: item.uom || 'M',
                                brand: (item as any).brand || 'Lapp'
                            } as any as Product : undefined);
                        const cleanProductTerm = (productSearchTerm || '').trim().toLowerCase();
                        const candidateMap = new Map<number | string, Product>();
                        searchedProducts.forEach(p => candidateMap.set(p.id || p.partNo, p));
                        Array.from(productCacheByPartNo.values()).slice(0, 100).forEach(p => {
                            if (!candidateMap.has(p.id || p.partNo)) candidateMap.set(p.id || p.partNo, p);
                        });
                        let optionsForSelect = Array.from(candidateMap.values());
                        if (!cleanProductTerm) {
                            if (currentProduct && !optionsForSelect.some(p => p.id === currentProduct.id || (p.partNo && p.partNo === currentProduct.partNo))) {
                                optionsForSelect.unshift(currentProduct);
                            }
                        } else {
                            if (currentProduct && !optionsForSelect.some(p => p.id === currentProduct.id || (p.partNo && p.partNo === currentProduct.partNo))) {
                                const cNo = (currentProduct.partNo || '').toLowerCase();
                                const cDesc = (currentProduct.description || '').toLowerCase();
                                if (cNo.includes(cleanProductTerm) || cDesc.includes(cleanProductTerm)) {
                                    optionsForSelect.unshift(currentProduct);
                                }
                            }
                        }

                        // In-Line Diff Calculation
                        const isRev = Boolean(formData && formData.id > 0 && (formData.revisionNumber > 0 || formData.initialSnapshot));
                        const initialItem = isRev ? (
                            initialDetailsLookup.get(`idx_${index}`) ||
                            (item.productId > 0 ? initialDetailsLookup.get(`prod_${item.productId}`) : undefined) ||
                            (item.partNo ? initialDetailsLookup.get(`part_${item.partNo.trim().toLowerCase()}`) : undefined)
                        ) : undefined;
                        const canDiff = isRev && viewingVersion === 'current' && showInlineDiff && Boolean(initialItem);

                        const cleanInitialPartNo = (initialItem?.partNo || '').trim().toLowerCase();
                        const cleanCurrentPartNo = (item.partNo || '').trim().toLowerCase();
                        const hasPartNoDiff = Boolean(canDiff && initialItem && cleanInitialPartNo && cleanCurrentPartNo && cleanInitialPartNo !== cleanCurrentPartNo);

                        const cleanInitialDesc = (initialItem?.description || '').trim().toLowerCase();
                        const cleanCurrentDesc = (item.description || '').trim().toLowerCase();
                        const hasDescDiff = Boolean(canDiff && initialItem && cleanInitialDesc && cleanCurrentDesc && cleanInitialDesc !== cleanCurrentDesc);

                        const hasMoqDiff = Boolean(canDiff && initialItem && (initialItem.moq || 0) !== (item.moq || 0));
                        const hasReqDiff = Boolean(canDiff && initialItem && (initialItem.req || 0) !== (item.req || 0));
                        const hasPriceDiff = Boolean(canDiff && initialItem && Math.abs((initialItem.price || 0) - (item.price || 0)) > 0.01);
                        const initialDiscNum = initialItem ? (parseFloat(String(initialItem.discount)) || 0) : 0;
                        const currDiscNum = parseFloat(String(item.discount)) || 0;
                        const hasDiscountDiff = Boolean(canDiff && initialItem && Math.abs(initialDiscNum - currDiscNum) > 0.01);
                        const initialUnitPrice = initialItem ? (initialItem.price || 0) * (1 - initialDiscNum / 100) : 0;
                        const hasUnitPriceDiff = Boolean(canDiff && initialItem && Math.abs(initialUnitPrice - unitPrice) > 0.01);
                        const initialAmount = initialItem ? initialUnitPrice * (initialItem.moq || 0) : 0;
                        const hasAmountDiff = Boolean(canDiff && initialItem && Math.abs(initialAmount - amount) > 0.01);
                        const isNewlyAdded = Boolean(isRev && viewingVersion === 'current' && showInlineDiff && !initialItem);
                        const isOlderPrice = Boolean(currentProduct && currentProduct.prices && currentProduct.prices.length > 0 && isItemPriceOlderThanThreshold(item, currentProduct, formData?.quotationDate || getTodayDateString()));
                        const hasAnyChange = hasPartNoDiff || hasDescDiff || hasMoqDiff || hasReqDiff || hasPriceDiff || hasDiscountDiff;
                        return (
                        <tr key={index} className={`divide-x divide-slate-200 transition-colors ${isNewlyAdded ? 'bg-emerald-50/40 hover:bg-emerald-50/70' : hasAnyChange ? 'bg-amber-50/30 hover:bg-amber-50/60' : 'hover:bg-slate-50'}`}>
                            {/* SL No */}
                            <td className={`border-t border-slate-300 p-1 text-center align-top ${isNewlyAdded ? 'bg-emerald-100 text-emerald-950 font-black' : hasAnyChange ? 'bg-amber-100 text-amber-950 font-black' : 'bg-slate-50 text-black'}`}>
                                <div className="flex flex-col items-center justify-center">
                                    <span>{alternateSlLabels[index] || index + 1}</span>
                                    {item.optionGroupId && alternateMultiOptionGroups.some(g => g.groupId === item.optionGroupId) && (
                                        <button
                                            type="button"
                                            disabled={isReadOnly}
                                            onClick={() => handleSelectAlternateOption(index)}
                                            title={isQuotationItemActive(item) ? 'Active option included in Offer Total' : 'Click to make this the active selected option'}
                                            className={`mt-1 px-1.5 py-0.5 rounded text-[9px] font-bold uppercase tracking-tight transition-colors ${
                                                isQuotationItemActive(item)
                                                    ? 'bg-emerald-600 text-white'
                                                    : 'bg-amber-100 text-amber-800 border border-amber-300 hover:bg-amber-200'
                                            } ${isReadOnly ? 'cursor-default' : 'cursor-pointer'}`}
                                        >
                                            {isQuotationItemActive(item) ? 'Selected' : 'Alternate'}
                                        </button>
                                    )}
                                    {isNewlyAdded && (
                                        <span className="text-[8px] bg-emerald-600 text-white font-black px-1 rounded-xs uppercase leading-tight mt-0.5 shadow-2xs">NEW</span>
                                    )}
                                    {hasAnyChange && !isNewlyAdded && (
                                        <span className="text-[8px] bg-amber-600 text-white font-black px-1 rounded-xs uppercase leading-tight mt-0.5 shadow-2xs" title="Amended in Revision">REV</span>
                                    )}
                                </div>
                            </td>
                            
                            {/* Part No */}
                            <td className={`border-t border-slate-300 w-44 align-top p-1 ${hasPartNoDiff ? 'bg-amber-50/70' : ''}`}>
                                {hasPartNoDiff && initialItem && initialItem.partNo && (
                                    <div className="text-[9px] text-red-600 font-bold line-through px-1 leading-none pb-0.5 truncate" title={`Initial Part No: ${initialItem.partNo}`}>
                                        {initialItem.partNo}
                                    </div>
                                )}
                                <div className="flex items-center gap-1">
                                    {item.imageUrl && (
                                        <img src={item.imageUrl} alt="" className="w-5 h-5 object-contain rounded shrink-0 border border-slate-200 bg-white" onError={(e) => { (e.target as HTMLElement).style.display = 'none'; }} />
                                    )}
                                    <div className={`h-6 flex-1 ${isReadOnly ? 'bg-slate-100' : ''} ${hasPartNoDiff ? 'ring-1 ring-amber-400 bg-amber-50 rounded' : ''} text-black`}>
                                        <SearchableSelect<Product> options={optionsForSelect} value={item.productId || (currentProduct ? currentProduct.id : null)} fallbackDisplayValue={item.partNo} onChange={val => { if(!isReadOnly) handleProductSelect(index, val); }} idKey="id" displayKey="partNo" placeholder="Search..." onSearch={handleProductSearch} isLoading={isSearchingProducts && optionsForSelect.length === 0} onOpen={handleProductOpen} />
                                    </div>
                                </div>
                            </td>
                            
                            {/* Description */}
                            <td className={`border-t border-slate-300 p-1 min-w-[160px] max-w-[250px] align-top text-black ${hasDescDiff ? 'bg-amber-50/70' : ''}`} title={item.description}>
                                {hasDescDiff && initialItem && initialItem.description && (
                                    <div className="text-[9px] text-red-600 font-bold line-through leading-none pb-0.5 truncate" title={`Initial Description: ${initialItem.description}`}>
                                        {initialItem.description}
                                    </div>
                                )}
                                <div className={`truncate ${hasDescDiff ? 'font-bold text-indigo-950' : ''}`}>
                                    {item.description}
                                </div>
                            </td>
                            
                            {/* MOQ */}
                            <td className="border-t border-slate-300 align-top">
                                {hasMoqDiff && initialItem && (
                                    <div className="text-[9px] text-red-600 font-bold line-through text-center leading-none pt-0.5" title="Initial MOQ">
                                        {initialItem.moq}
                                    </div>
                                )}
                                <input 
                                    type="number" 
                                    ref={(el) => { inputRefs.current[`${index}-moq`] = el; }}
                                    value={item.moq} 
                                    onChange={e => handleItemChange(index, 'moq', parseInt(e.target.value) || 0)} 
                                    onKeyDown={(e) => handleGridKeyDown(e, index, 'moq')}
                                    onFocus={handleInputFocus}
                                    className={`w-12 p-0.5 text-center h-6 border-transparent hover:border-slate-300 focus:border-blue-500 rounded disabled:bg-slate-100 text-xs text-black ${hasMoqDiff ? 'bg-amber-50 font-bold border-amber-300' : ''}`} 
                                    disabled={isReadOnly}
                                />
                            </td>

                            {/* REQ */}
                            <td className="border-t border-slate-300 align-top">
                                {hasReqDiff && initialItem && (
                                    <div className="text-[9px] text-red-600 font-bold line-through text-center leading-none pt-0.5" title="Initial REQ">
                                        {initialItem.req}
                                    </div>
                                )}
                                <input 
                                    type="number" 
                                    ref={(el) => { inputRefs.current[`${index}-req`] = el; }}
                                    value={item.req} 
                                    onChange={e => handleItemChange(index, 'req', parseInt(e.target.value) || 0)} 
                                    onKeyDown={(e) => handleGridKeyDown(e, index, 'req')}
                                    onFocus={handleInputFocus}
                                    className={`w-12 p-0.5 text-center h-6 border-transparent hover:border-slate-300 focus:border-blue-500 rounded disabled:bg-slate-100 text-xs text-black ${hasReqDiff ? 'bg-amber-50 font-bold border-amber-300' : ''}`} 
                                    disabled={isReadOnly}
                                />
                            </td>
                            
                            {/* Price (LP/SP) */}
                            <td className="border-t border-slate-300 align-top">
                                {hasPriceDiff && initialItem && (
                                    <div className="text-[9px] text-red-600 font-bold line-through text-right pr-1 leading-none pt-0.5" title="Initial Price">
                                        ₹{initialItem.price.toFixed(2)}
                                    </div>
                                )}
                                <div className={`flex items-center ${isOlderPrice ? 'bg-amber-100 border border-amber-300' : hasPriceDiff ? 'bg-amber-50' : 'bg-slate-100'} h-6`} title={isOlderPrice ? `Price is from an older tier (prior to ${THRESHOLD_DATE_DISPLAY})` : undefined}>
                                    {isOlderPrice && <span className="text-[10px] pl-0.5 select-none" title={`Older price (prior to ${THRESHOLD_DATE_DISPLAY})`}>⚠️</span>}
                                    <input type="number" step="0.01" value={item.price.toFixed(2)} className={`w-20 min-w-[70px] p-0.5 text-right h-full bg-transparent text-xs whitespace-nowrap text-black ${isOlderPrice ? 'font-bold text-amber-950' : hasPriceDiff ? 'font-bold text-indigo-950' : ''}`} disabled/>
                                    <select 
                                        value={item.priceSource} 
                                        className="bg-transparent border-l border-slate-200 p-0 text-[9px] text-black h-full appearance-none text-center w-6 focus:outline-none" 
                                        disabled
                                    >
                                        <option value="LP">LP</option><option value="SP">SP</option>
                                    </select>
                                </div>
                            </td>
                            
                            {/* Discount % */}
                            <td className="border-t border-slate-300 align-top">
                                {hasDiscountDiff && initialItem && (
                                    <div className="text-[9px] text-red-600 font-bold line-through text-center leading-none pt-0.5" title="Initial Discount">
                                        {initialItem.discount}%
                                    </div>
                                )}
                                <input 
                                    type="text" 
                                    ref={(el) => { inputRefs.current[`${index}-discount`] = el; }}
                                    value={item.discount} 
                                    onChange={e => handleItemChange(index, 'discount', e.target.value)} 
                                    onKeyDown={(e) => handleGridKeyDown(e, index, 'discount')}
                                    onFocus={handleInputFocus}
                                    className={`w-10 p-0.5 text-center h-6 border-transparent hover:border-slate-300 focus:border-blue-500 rounded disabled:bg-slate-100 text-xs ${limitExceeded ? 'bg-red-500 text-white print:bg-transparent print:text-black font-bold' : hasDiscountDiff ? 'bg-amber-50 font-bold border-amber-300 text-black' : 'text-black'}`}
                                    disabled={isReadOnly}
                                />
                            </td>
                            
                            {/* Unit Price */}
                            <td className="border-t border-slate-300 p-1 text-right bg-slate-100 align-top font-medium h-6 whitespace-nowrap text-black">
                                {hasUnitPriceDiff && (
                                    <div className="text-[9px] text-red-600 font-bold line-through leading-none mb-0.5" title="Initial Unit Price">
                                        ₹{initialUnitPrice.toFixed(2)}
                                    </div>
                                )}
                                <span className={hasUnitPriceDiff ? 'font-black text-indigo-950' : ''}>
                                    {unitPrice.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                                </span>
                            </td>

                            {/* Amount */}
                            <td className="border-t border-slate-300 p-1 text-right bg-slate-100 align-top font-medium h-6 whitespace-nowrap text-black">
                                {hasAmountDiff && (
                                    <div className="text-[9px] text-red-600 font-bold line-through leading-none mb-0.5" title="Initial Amount">
                                        ₹{initialAmount.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                                    </div>
                                )}
                                <span className={hasAmountDiff ? 'font-black text-indigo-950' : ''}>
                                    {amount.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                                </span>
                            </td>
                            
                            {/* Stock Status */}
                            <td className="border-t border-slate-300 align-top">
                                <input 
                                    type="text" 
                                    ref={(el) => { inputRefs.current[`${index}-stockStatus`] = el; }}
                                    value={item.stockStatus} 
                                    onChange={e => handleItemChange(index, 'stockStatus', e.target.value)} 
                                    onKeyDown={(e) => handleGridKeyDown(e, index, 'stockStatus')}
                                    onFocus={handleInputFocus}
                                    className="w-16 p-0.5 h-6 border-transparent hover:border-slate-300 focus:border-blue-500 rounded disabled:bg-slate-100 text-xs text-black" 
                                    disabled={isReadOnly}
                                />
                            </td>
                            
                            {/* Air per Unit (with Checkbox for toggle if editable) */}
                            <td className="border-t border-slate-300 align-top min-w-[100px]">
                                <div className="flex items-center gap-1 h-6 px-1">
                                    <input 
                                        type="checkbox" 
                                        checked={item.airFreight} 
                                        onChange={e => handleItemChange(index, 'airFreight', e.target.checked)} 
                                        className="h-3 w-3 disabled:bg-slate-100" 
                                        disabled={isReadOnly}
                                        title="Toggle Air Freight"
                                    />
                                    {!isReadOnly && item.airFreight ? (
                                         <input 
                                            type="number" 
                                            step="0.001" 
                                            ref={(el) => { inputRefs.current[`${index}-airWeight`] = el; }}
                                            value={item.airFreightDetails?.weightPerMtr || 0} 
                                            onChange={e => handleItemChange(index, 'airFreightDetails.weightPerMtr', parseFloat(e.target.value) || 0)} 
                                            onKeyDown={(e) => handleGridKeyDown(e, index, 'airWeight')}
                                            onFocus={handleInputFocus}
                                            className="w-full p-0.5 text-right border-transparent hover:border-slate-300 focus:border-blue-500 rounded text-xs text-black" 
                                            title="Weight (kg/m) for calculation"
                                        />
                                    ) : (
                                        <span className="text-right flex-grow text-[10px] text-black">{freightPerMtr.toFixed(2)}</span>
                                    )}
                                </div>
                            </td>

                            {/* Air Freight Amt */}
                            <td className="border-t border-slate-300 p-1 text-right bg-slate-100 align-top font-medium h-6 whitespace-nowrap text-black">
                                {freightTotal.toLocaleString('en-IN', {minimumFractionDigits: 2, maximumFractionDigits: 2})}
                            </td>

                            {/* Air Lead Time */}
                            <td className="border-t border-slate-300 align-top">
                                <input 
                                    type="text" 
                                    ref={(el) => { inputRefs.current[`${index}-airLeadTime`] = el; }}
                                    value={item.airFreightDetails?.airFreightLeadTime || ''} 
                                    onChange={e => handleItemChange(index, 'airFreightDetails.airFreightLeadTime', e.target.value)} 
                                    onKeyDown={(e) => handleGridKeyDown(e, index, 'airLeadTime')}
                                    onFocus={handleInputFocus}
                                    className="w-20 p-0.5 h-6 border-transparent hover:border-slate-300 focus:border-blue-500 rounded disabled:bg-slate-100 text-xs text-black" 
                                    disabled={!item.airFreight || isReadOnly}
                                />
                            </td>

                            {/* Actions */}
                            {!isReadOnly && (
                                <td className="border-t border-slate-300 text-center align-middle">
                                    <div className="flex items-center justify-center">
                                        <button type="button" onClick={() => handleInsertItem(index)} className="text-blue-500 hover:text-blue-700 hover:scale-110 transition-all p-0.5" title="Insert Below">
                                            <Icons.Insert />
                                        </button>
                                        <button
                                            type="button"
                                            onClick={() => handleAddAlternateItem(index)}
                                            className="ml-1 px-1 py-0.5 rounded bg-amber-100 hover:bg-amber-200 text-amber-900 border border-amber-300 text-[9px] font-bold transition-all"
                                            title="Add Alternate Option for this item"
                                        >
                                            +Alt
                                        </button>
                                        {(item.productId > 0 || Boolean(item.partNo && item.partNo.trim())) && (
                                            <button type="button" onClick={async () => {
                                                let p = (item.productId && fetchedProducts.get(item.productId)) ||
                                                        (item.partNo && productCacheByPartNo.get(item.partNo.trim().toLowerCase()));
                                                if (!p || !p.prices || !Array.isArray(p.prices) || p.prices.length === 0) {
                                                    const fresh = item.productId > 0
                                                        ? await getProductsByIds([item.productId])
                                                        : (item.partNo ? await getProductsByPartNos([item.partNo.trim()]) : []);
                                                    if (fresh && fresh.length > 0) {
                                                        p = fresh[0];
                                                        if (p && p.id) setFetchedProducts(prev => new Map(prev).set(p.id, p));
                                                    }
                                                }
                                                if (p) {
                                                    setProductToEdit(p);
                                                    setIsProductModalOpen(true);
                                                }
                                            }} className="text-emerald-500 hover:text-emerald-700 hover:scale-110 transition-all p-0.5" title="Edit Product">
                                                <Icons.Edit />
                                            </button>
                                        )}
                                        <button type="button" onClick={() => handleRemoveItem(index)} className="text-rose-500 hover:text-rose-700 hover:scale-110 transition-all p-0.5" title="Remove Item">
                                            <Icons.Trash />
                                        </button>
                                    </div>
                                </td>
                            )}
                        </tr>
                    );})}</tbody>
                </table>
            </div>
             <div className="flex justify-end mt-2 mb-4 items-center gap-2">
                {!isReadOnly && (
                    <>
                        <span className="text-[10px] font-bold text-slate-500 uppercase">Rows:</span>
                        <input 
                            type="number" 
                            min="1" 
                            max="50"
                            value={rowsToAdd}
                            onChange={(e) => setRowsToAdd(Math.max(1, parseInt(e.target.value) || 1))}
                            className="w-12 h-7 p-1 text-center border border-slate-300 rounded text-xs text-black"
                        />
                        <button type="button" onClick={() => handleAddItem(rowsToAdd)} className="bg-blue-600 hover:bg-blue-700 text-white font-bold h-7 px-3 text-xs rounded shadow-sm flex items-center gap-1 transition-all">
                            <Icons.New />
                            <span>Add Items</span>
                        </button>
                    </>
                )}
             </div>
        </form>
      </div>
      
      <AIAssistantPanel 
        isOpen={isAIPanelOpen} 
        onClose={() => setIsAIPanelOpen(false)}
        currentUser={currentUser}
        quotations={quotations}
        customers={customers}
        activeQuotationId={formData?.id || editingQuotationId || null}
        onPrepareQuotation={(payload) => {
          if (editingQuotationId === null || formData?.id === 0) {
            if (payload.matchedProducts?.length) {
              setFetchedProducts(prev => {
                const next = new Map(prev);
                payload.matchedProducts.forEach(p => { if (p.id) next.set(p.id, p); cacheProductLocally(p); });
                return next;
              });
            }
            isDirtyRef.current = true;
            setFormData(prev => {
              if (!prev) return prev;
              const matchedCust = payload.customerId ? ((customers || []).find(c => c.id === payload.customerId) || customerCache.get(Number(payload.customerId))) : undefined;
              return {
                ...prev,
                customerId: payload.customerId || prev.customerId,
                salesPersonId: matchedCust?.salesPersonId || prev.salesPersonId,
                comments: payload.comments ? (prev.comments ? `${prev.comments}\n${payload.comments}` : payload.comments) : prev.comments,
                details: payload.items as any
              };
            });
          } else if (onRequestAIPrepare) {
            onRequestAIPrepare(payload);
          }
        }}
        onUpdateExistingQuotation={(payload) => {
          if (formData && formData.id === payload.quotationId) {
            if (payload.matchedProducts?.length) {
              setFetchedProducts(prev => {
                const next = new Map(prev);
                payload.matchedProducts.forEach(p => { if (p.id) next.set(p.id, p); cacheProductLocally(p); });
                return next;
              });
            }
            isDirtyRef.current = true;
            setFormData(prev => {
              if (!prev) return prev;
              const existingNonBlank = (prev.details || []).filter(d => (d.partNo && d.partNo.trim()) || (d.description && d.description.trim()));
              return {
                ...prev,
                details: (payload.mode === 'replace' ? payload.items : [...existingNonBlank, ...payload.items]) as any
              };
            });
          } else if (onRequestAIUpdate) {
            onRequestAIUpdate(payload);
          }
        }}
        onItemsExtracted={(items, matchedProducts) => {
          if (matchedProducts && matchedProducts.length > 0) {
            setFetchedProducts(prev => {
              const next = new Map(prev);
              matchedProducts.forEach(p => next.set(p.id, p));
              return next;
            });
          }
          isDirtyRef.current = true;
          setFormData(prev => {
            if (!prev) return prev;
            const currentDetails = [...prev.details];
            // If the only row is a completely blank default row, replace it
            if (currentDetails.length === 1 && !currentDetails[0].partNo && !currentDetails[0].description) {
              return {
                ...prev,
                details: items as any
              };
            }
            return {
              ...prev,
              details: [...currentDetails, ...items as any]
            };
          });
        }}
      />

      {spModalState && spModalState.isOpen && (
        <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4">
          <div className="bg-white rounded-lg shadow-xl max-w-md w-full p-6 space-y-4 animate-in fade-in">
            <div className="flex items-center space-x-3 text-blue-600">
              <svg className="w-6 h-6 shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13 16h-1v-4h-1m1-4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
              </svg>
              <h3 className="text-base font-bold text-slate-800">Update Customer Master?</h3>
            </div>
            <p className="text-xs text-slate-600 leading-relaxed">
              Customer <strong className="text-slate-800">{spModalState.customerName}</strong> currently has{' '}
              <span className="font-semibold text-slate-800">{spModalState.currentSpName}</span> in Customer Master.
            </p>
            <p className="text-xs text-slate-600 leading-relaxed">
              Would you like to update the Customer Master to{' '}
              <span className="font-semibold text-blue-600">{spModalState.newSpName}</span> so that all past/older offers and new future offers automatically use this Sales Person?
            </p>
            <div className="flex flex-col sm:flex-row gap-2 pt-2 justify-end">
              <button
                type="button"
                disabled={isUpdatingMaster}
                onClick={() => setSpModalState(null)}
                className="px-3 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-md transition"
              >
                Only for this Quotation
              </button>
              <button
                type="button"
                disabled={isUpdatingMaster}
                onClick={handleConfirmUpdateMaster}
                className="px-4 py-1.5 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 rounded-md shadow transition flex items-center justify-center space-x-1"
              >
                {isUpdatingMaster ? 'Updating Master...' : 'Update Master (All Offers)'}
              </button>
            </div>
          </div>
        </div>
      )}

      <CustomerAddModal isOpen={isCustomerModalOpen} onClose={() => setIsCustomerModalOpen(false)} onSave={handleSaveCustomer} salesPersons={salesPersons} currentUser={currentUser} />
      <CustomerSearchModal 
        isOpen={isCustomerSearchModalOpen} 
        onClose={() => setIsCustomerSearchModalOpen(false)} 
        onSelect={(customer) => handleSelectCustomer(customer)} 
        customers={customers} 
        salesPersons={salesPersons} 
        currentUser={currentUser}
      />
      <ProductAddModal isOpen={isProductModalOpen} onClose={() => { setIsProductModalOpen(false); setProductToEdit(null); }} onSave={handleSaveProduct} productToEdit={productToEdit} />
      <ProductSearchModal isOpen={isProductSearchModalOpen} onClose={() => setIsProductSearchModalOpen(false)} onSelect={handleAddProductFromSearch} quotationDate={formData?.quotationDate}/>

      <QuotationSuccessModal 
         isOpen={!!successModalData} 
         onClose={() => setSuccessModalData(null)} 
         quotation={successModalData} 
         quotations={quotations || []}
         customer={selectedCustomerObj}
         salesPerson={salesPersons.find(sp => sp.id === successModalData?.salesPersonId) || null}
         onPrint={(type) => { setSuccessModalData(null); handlePreview(type); }}
         onExportExcel={(type) => { handleExportExcel(type); }}
         onOpenComparison={() => { setSuccessModalData(null); setIsDiffModalOpen(true); }}
      />
      {formData && formData.id > 0 && (
          <QuotationDiffModal 
            isOpen={isDiffModalOpen}
            onClose={() => setIsDiffModalOpen(false)}
            quotation={formData}
            customer={selectedCustomerObj}
            salesPerson={salesPersons?.find(sp => sp.id === formData.salesPersonId) || null}
            allQuotations={quotations || []}
            logoUrl={logoUrl}
          />
      )}
      
      <div className="fixed bottom-0 left-0 w-full bg-slate-800 text-white p-2 shadow-inner z-40 flex items-center justify-between px-6 text-xs font-medium">
          <div className="flex gap-6">
              <div>Total MOQ: <span className="font-bold text-yellow-400 ml-1">{totals.moq}</span></div>
              <div>Total REQ: <span className="font-bold text-yellow-400 ml-1">{totals.req}</span></div>
          </div>
          <div className="flex gap-6">
              <div>Amount: <span className="font-bold text-green-400 ml-1">{totals.amount.toLocaleString('en-IN', {minimumFractionDigits: 2, maximumFractionDigits: 2})}</span></div>
              <div>Air Freight: <span className="font-bold text-blue-400 ml-1">{totals.airFreightAmount.toLocaleString('en-IN', {minimumFractionDigits: 2, maximumFractionDigits: 2})}</span></div>
              {formData.gstAdded && <div>GST (18%): <span className="font-bold text-teal-400 ml-1">{totals.gstAmount.toLocaleString('en-IN', {minimumFractionDigits: 2, maximumFractionDigits: 2})}</span></div>}
              {totals.roundOff !== 0 && <div>Round Off: <span className="font-bold text-orange-400 ml-1">{totals.roundOff > 0 ? '+' : ''}{totals.roundOff.toLocaleString('en-IN', {minimumFractionDigits: 2, maximumFractionDigits: 2})}</span></div>}
              <div className="border-l border-slate-600 pl-4">Grand Total: <span className="font-bold text-white text-sm ml-1">{totals.grandTotal.toLocaleString('en-IN', {minimumFractionDigits: 2, maximumFractionDigits: 2})}</span></div>
          </div>
      </div>
    </div>
  );
};
