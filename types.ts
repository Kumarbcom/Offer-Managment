
import type { UOMS, PLANTS, PAYMENT_TERMS, PREPARED_BY_LIST, PRODUCTS_BRANDS, MODES_OF_ENQUIRY, QUOTATION_STATUSES, SALES_PERSON_NAMES } from './constants';

export type UserRole = 'Admin' | 'Sales Person' | 'Management' | 'SCM' | 'Viewer' | 'Customer';

export interface User {
  name: string;
  password: string;
  role: UserRole;
  customerId?: number;
  email?: string;
}

export interface QuotationActivityLog {
  id: string;
  timestamp: string;
  userName: string;
  userRole: UserRole;
  action:
    | 'product_search'
    | 'attachment_upload'
    | 'ai_extract'
    | 'product_match'
    | 'prepare_quotation'
    | 'update_quotation';
  source: 'Siddhi Local Brain' | 'Ollama' | 'Local Parser' | 'PDF' | 'Excel' | 'Catalog' | 'Manual';
  quotationId?: number | null;
  summary: string;
  itemCount?: number;
}

export type View = 'dashboard' | 'customers' | 'products' | 'quotations' | 'quotation-form' | 'sales-persons' | 'users' | 'user-manual' | 'delivery-challans' | 'delivery-challan-form' | 'calendar' | 'customer-logins';

export interface SalesPerson {
  id: number;
  name: string;
  email: string;
  mobile: string;
}

export interface Customer {
  id: number;
  name: string;
  address: string;
  city: string;
  pincode: string;
  salesPersonId: number | null;
  discountStructure: {
    singleCore: number;
    multiCore: number;
    specialCable: number;
    accessories: number;
  };
}

export interface PriceEntry {
  lp: number;
  sp: number;
  validFrom: string; // YYYY-MM-DD
  validTo: string;   // YYYY-MM-DD
}

export type UOM = typeof UOMS[number];
export type Plant = typeof PLANTS[number];

export interface Product {
  id: number;
  partNo: string;
  description: string;
  hsnCode?: string;
  prices: PriceEntry[];
  uom: UOM | '';
  plant: Plant | '';
  weight: number; // kg/m
  imageUrl?: string;
  optionGroupId?: string;
  optionLabel?: string;
  isAlternate?: boolean;
  isSelectedOption?: boolean;
}

export interface QuotationItem {
  productId: number;
  partNo: string;
  description: string;
  moq: number;
  req: number;
  price: number;
  priceSource: 'LP' | 'SP';
  discount: number | string;
  stockStatus: string;
  uom: string;
  airFreight: boolean;
  airFreightDetails: {
    weightPerMtr: number;
    airFreightLeadTime: string;
  };
  imageUrl?: string;
  optionGroupId?: string;
  optionLabel?: string;
  isAlternate?: boolean;
  isSelectedOption?: boolean;
}

export type PaymentTerm = typeof PAYMENT_TERMS[number];
export type PreparedBy = typeof PREPARED_BY_LIST[number];
export type ProductBrand = typeof PRODUCTS_BRANDS[number];
export type ModeOfEnquiry = typeof MODES_OF_ENQUIRY[number];
export type QuotationStatus = typeof QUOTATION_STATUSES[number];

export interface QuotationRevisionEntry {
  rev: number;
  savedAt: string;
  savedBy: string;
  grandTotal: number;
  itemCount: number;
  summary: string;
}

export interface Quotation {
  id: number;
  quotationDate: string; // YYYY-MM-DD
  enquiryDate: string;   // YYYY-MM-DD
  customerId: number | null;
  contactPerson: string;
  contactNumber: string;
  otherTerms: string;
  paymentTerms: PaymentTerm;
  preparedBy: PreparedBy;
  productsBrand: ProductBrand;
  salesPersonId: number | null;
  modeOfEnquiry: ModeOfEnquiry;
  status: QuotationStatus;
  comments: string;
  commentsList?: { id: string, userName: string, text: string, timestamp: string }[];
  details: QuotationItem[];
  gstAdded: boolean;
  updatedAt?: string;
  revisionNumber?: number;
  initialSnapshot?: { quotationDate?: string; details: QuotationItem[]; otherTerms?: string; paymentTerms?: PaymentTerm; gstAdded?: boolean; };
  revisionHistory?: QuotationRevisionEntry[];
}

export interface DeliveryChallanItem {
  productId: number;
  partNo: string;
  description: string;
  hsnCode: string;
  dispatchedQty: number;
  uom: string;
  remarks: string;
}

export interface DeliveryChallan {
  id: number;
  challanDate: string; // YYYY-MM-DD
  customerId: number | null;
  quotationId: number | null;
  vehicleNo: string;
  poNo: string;
  poDate: string; // YYYY-MM-DD
  items: DeliveryChallanItem[];
}

export interface StockItem {
  id: number | string;
  description: string;
  quantity: number;
  rate: number;
  value: number;
}

export interface PendingSO {
  id: number | string;
  date: string;
  orderNo: string;
  partyName: string;
  itemName: string;
  materialCode: string;
  partNo: string;
  orderedQty: number;
  balanceQty: number;
  rate: number;
  discount: number;
  value: number;
  dueOn: string;
  // Overdue is derived: today > dueOn
}

export type PrintImageSize = 'sm' | 'md' | 'lg' | 'xl';