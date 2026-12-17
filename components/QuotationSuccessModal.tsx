import React, { useState, useEffect } from 'react';
import type { Quotation, Customer, SalesPerson } from '../types';
import { getPublicAppBaseUrl } from '../constants';
import { QuotationEmailDraftBox } from './ShareModal';

interface QuotationSuccessModalProps {
  isOpen: boolean;
  onClose: () => void;
  quotation: Quotation | null;
  quotations?: Quotation[];
  customer: Customer | null;
  salesPerson: SalesPerson | null;
  onPrint: (type: 'standard' | 'discounted' | 'withAirFreight') => void;
  onExportExcel: (type: 'standard' | 'discounted' | 'withAirFreight') => void;
  onOpenComparison?: () => void;
}

export const QuotationSuccessModal: React.FC<QuotationSuccessModalProps> = ({
  isOpen,
  onClose,
  quotation,
  quotations = [],
  customer,
  salesPerson,
  onPrint,
  onExportExcel,
  onOpenComparison,
}) => {
  const [outputType, setOutputType] = useState<'standard' | 'discounted' | 'withAirFreight' | 'comparison'>('standard');
  const [copiedLink, setCopiedLink] = useState(false);
  const [includeComparison, setIncludeComparison] = useState(false);

  const isRevision = Boolean(quotation?.revisionNumber && quotation.revisionNumber > 0) || Boolean(quotation?.initialSnapshot);

  useEffect(() => {
    setIncludeComparison(isRevision);
  }, [isRevision, quotation?.id]);

  const appUrl = quotation ? `${getPublicAppBaseUrl()}/?view_pdf=${quotation.id}&format=${outputType}` : '';

  const handleCopyLink = async () => {
    if (!appUrl) return;
    try {
      await navigator.clipboard.writeText(appUrl);
      setCopiedLink(true);
      setTimeout(() => setCopiedLink(false), 2000);
    } catch (e) {
      console.error('Copy failed', e);
    }
  };

  if (!isOpen || !quotation) return null;

  const calculateTotal = (details: any[]) => {
    if (!details || !Array.isArray(details)) return 0;
    return details.reduce((sum, item) => {
      const unitPrice = item.price * (1 - (parseFloat(String(item.discount)) || 0) / 100);
      return sum + (unitPrice * item.moq);
    }, 0);
  };

  const totalValue = calculateTotal(quotation?.details || []);

  const displayDate = () => {
    try {
      const d = new Date(quotation.quotationDate);
      return isNaN(d.getTime()) ? new Date().toLocaleDateString() : d.toLocaleDateString();
    } catch (e) {
      return new Date().toLocaleDateString();
    }
  };

  const handleWhatsAppShare = () => {
    const waUrl = `${getPublicAppBaseUrl()}/?view_pdf=${quotation.id}&format=withAirFreight`;

    const creator = quotation.preparedBy;
    let creatorName = creator;
    const creatorTitle = 'Sales Co-Ordinator';

    if (creator === 'Kumar') {
      creatorName = 'Kumar N';
    } else if (creator === 'Vandita') {
      creatorName = 'Vandita';
    }

    const message = `Dear Sir/Madam,
            
Greeting of the day.

We would like to thank you for your query. Here with we are attaching the offer for your requirement.
Total Amount is ₹${totalValue.toLocaleString('en-IN', { maximumFractionDigits: 0 })}

📄 *View Offer Document:*
${waUrl}

Looking forward to your favorable response.

Thanks & Regards,
${creatorName}
${creatorTitle}
SIDDHI KABEL CORPORATION PVT LTD`;

    const phoneStr = quotation.contactNumber || '';
    let phone = phoneStr.replace(/\D/g, '');
    if (phone.length === 10) phone = '91' + phone;

    const isMobile = /iPhone|iPad|iPod|Android/i.test(navigator.userAgent);
    const url = isMobile
      ? (phone ? `https://wa.me/${phone}?text=${encodeURIComponent(message)}` : `https://wa.me/?text=${encodeURIComponent(message)}`)
      : (phone ? `https://web.whatsapp.com/send?phone=${phone}&text=${encodeURIComponent(message)}` : `https://web.whatsapp.com/send?text=${encodeURIComponent(message)}`);
    window.open(url, 'whatsapp_share_tab');
  };

  return (
    <div className="fixed inset-0 bg-black bg-opacity-60 z-50 flex items-center justify-center p-4 animate-in fade-in duration-200">
      <div className="bg-white rounded-xl shadow-2xl w-full max-w-sm overflow-hidden transform transition-all scale-100 max-h-[92vh] flex flex-col">
        <div className="bg-green-600 p-4 text-white text-center shrink-0">
          <div className="mx-auto bg-white/20 w-12 h-12 rounded-full flex items-center justify-center mb-2">
            <svg xmlns="http://www.w3.org/2000/svg" className="h-8 w-8" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 13l4 4L19 7" />
            </svg>
          </div>
          <h2 className="text-xl font-bold">Quotation Created!</h2>
          <p className="text-green-100 text-xs">Successfully saved to system</p>
        </div>

        <div className="p-5 space-y-3.5 overflow-y-auto">
          <div className="grid grid-cols-2 gap-4 text-sm">
            <div>
              <p className="text-gray-500 text-xs uppercase">Quotation No</p>
              <p className="font-bold text-gray-800">#{quotation.id}</p>
            </div>
            <div className="text-right">
              <p className="text-gray-500 text-xs uppercase">Date</p>
              <p className="font-bold text-gray-800">{displayDate()}</p>
            </div>
          </div>

          <div className="bg-gray-50 p-3 rounded-lg border border-gray-100">
            <p className="text-gray-500 text-xs uppercase mb-1">Customer</p>
            <p className="font-bold text-gray-800 text-sm">{customer?.name || 'Unknown Customer'}</p>
          </div>

          <div className="space-y-2">
            <p className="text-gray-500 text-xs uppercase font-bold">Select Output Type:</p>
            <div className={`grid gap-2 ${isRevision ? 'grid-cols-2 sm:grid-cols-4' : 'grid-cols-3'}`}>
              <button
                onClick={() => setOutputType('standard')}
                className={`py-1.5 px-1 text-[10px] font-bold rounded-md border transition-all ${outputType === 'standard' ? 'bg-indigo-600 border-indigo-600 text-white shadow-md' : 'bg-white border-gray-200 text-gray-600 hover:bg-gray-50'}`}
              >
                Standard
              </button>
              <button
                onClick={() => setOutputType('discounted')}
                className={`py-1.5 px-1 text-[10px] font-bold rounded-md border transition-all ${outputType === 'discounted' ? 'bg-indigo-600 border-indigo-600 text-white shadow-md' : 'bg-white border-gray-200 text-gray-600 hover:bg-gray-50'}`}
              >
                Discount
              </button>
              <button
                onClick={() => setOutputType('withAirFreight')}
                className={`py-1.5 px-1 text-[10px] font-bold rounded-md border transition-all ${outputType === 'withAirFreight' ? 'bg-indigo-600 border-indigo-600 text-white shadow-md' : 'bg-white border-gray-200 text-gray-600 hover:bg-gray-50'}`}
              >
                Air Freight
              </button>
              {isRevision && (
                <button
                  onClick={() => {
                    setOutputType('comparison');
                    setIncludeComparison(true);
                  }}
                  className={`py-1.5 px-1 text-[10px] font-bold rounded-md border transition-all ${outputType === 'comparison' ? 'bg-amber-500 border-amber-500 text-slate-950 font-black shadow-md' : 'bg-amber-50 border-amber-300 text-amber-900 hover:bg-amber-100'}`}
                >
                  Comparison
                </button>
              )}
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2 pt-1">
            <button
              onClick={() => {
                if (outputType === 'comparison') {
                  onOpenComparison?.();
                } else {
                  onPrint(outputType);
                }
              }}
              className="bg-gray-800 hover:bg-gray-900 text-white font-bold py-2 px-3 rounded-lg flex items-center justify-center gap-2 transition-colors text-xs"
            >
              <svg xmlns="http://www.w3.org/2000/svg" className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M17 17h2a2 2 0 002-2v-4a2 2 0 00-2-2H5a2 2 0 00-2 2v4a2 2 0 002 2h2m2 4h6a2 2 0 002-2v-4a2 2 0 00-2-2H9a2 2 0 00-2 2v4a2 2 0 002 2zm8-12V5a2 2 0 00-2-2H9a2 2 0 00-2 2v4h10z" />
              </svg>
              {outputType === 'comparison' ? 'View Diff Sheet' : 'Print Preview'}
            </button>

            <button
              onClick={() => onExportExcel(outputType === 'comparison' ? 'standard' : outputType)}
              className="bg-green-600 hover:bg-green-700 text-white font-bold py-2 px-3 rounded-lg flex items-center justify-center gap-2 transition-colors text-xs"
            >
              <svg xmlns="http://www.w3.org/2000/svg" className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 10v6m0 0l-3-3m3 3l3-3m2 8H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" />
              </svg>
              Export Excel
            </button>
          </div>

          {/* Copy Link, Ready-to-Send Email Draft, and WhatsApp Share */}
          <div className="space-y-2 pt-1">
            <button
              type="button"
              onClick={handleCopyLink}
              className="w-full bg-indigo-600 hover:bg-indigo-700 text-white font-bold py-2 px-4 rounded-lg flex items-center justify-center gap-2 transition-colors text-xs shadow-sm"
              title="Copy online PDF link to clipboard"
            >
              <svg xmlns="http://www.w3.org/2000/svg" className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M8 5H6a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2v-1M8 5a2 2 0 002 2h2a2 2 0 002-2M8 5a2 2 0 012-2h2a2 2 0 012 2m0 0h2a2 2 0 012 2v3m2 4H10m0 0l3-3m-3 3l3-3" />
              </svg>
              <span>{copiedLink ? '✓ PDF Link Copied!' : 'Copy PDF Link'}</span>
            </button>

            {isRevision && (
              <label className="flex items-center gap-2 bg-amber-50 border border-amber-200 px-2.5 py-1.5 rounded-lg text-[11px] font-bold text-amber-950 cursor-pointer">
                <input
                  type="checkbox"
                  checked={includeComparison}
                  onChange={e => setIncludeComparison(e.target.checked)}
                  className="rounded text-indigo-600"
                />
                <span>Include Revision Variance Comparison in Email Draft</span>
              </label>
            )}

            <QuotationEmailDraftBox
              quotation={quotation}
              salesPerson={salesPerson}
              quotations={quotations}
              customerName={customer?.name || 'Customer'}
              selectedFormat={outputType}
              includeComparison={includeComparison}
              compact
            />

            <button
              type="button"
              onClick={handleWhatsAppShare}
              className="w-full bg-emerald-600 hover:bg-emerald-700 text-white font-bold py-2 px-4 rounded-lg flex items-center justify-center gap-2 transition-colors text-xs shadow-sm"
            >
              <svg width="16" height="16" fill="currentColor" viewBox="0 0 16 16">
                <path d="M13.601 2.326A7.854 7.854 0 0 0 7.994 0C3.627 0 .068 3.558.064 7.926c0 1.399.366 2.76 1.057 3.965L0 16l4.204-1.102a7.933 7.933 0 0 0 3.79.965h.004c4.368 0 7.926-3.558 7.93-7.93A7.898 7.898 0 0 0 13.6 2.326zM7.994 14.521a6.573 6.573 0 0 1-3.356-.92l-.24-.144-2.494.654.666-2.433-.156-.251a6.56 6.56 0 0 1-1.007-3.505c0-3.626 2.957-6.584 6.591-6.584a6.56 6.56 0 0 1 4.66 1.931 6.557 6.557 0 0 1 1.928 4.66c-.004 3.639-2.961 6.592-6.592 6.592zm3.615-4.934c-.197-.099-1.17-.578-1.353-.646-.182-.065-.315-.099-.445.099-.133.197-.513.646-.627.775-.114.133-.232.148-.43.05-.197-.1-.836-.308-1.592-.985-.59-.525-.985-1.175-1.103-1.372-.114-.198-.011-.304.088-.403.087-.088.197-.232.296-.346.1-.114.133-.198.198-.33.065-.134.034-.248-.015-.347-.05-.099-.445-1.076-.612-1.47-.16-.389-.323-.335-.445-.34-.114-.007-.247-.007-.38-.007a.729.729 0 0 0-.529.247c-.182.198-.691.677-.691 1.654 0 .977.71 1.916.81 2.049.098.133 1.394 2.132 3.383 2.992.47.205.84.326 1.129.418.475.152.904.129 1.246.08.38-.058 1.171-.48 1.338-.943.164-.464.164-.86.114-.943-.049-.084-.182-.133-.38-.232z"/>
              </svg>
              <span>Share on WhatsApp</span>
            </button>
          </div>

          <button
            onClick={onClose}
            className="w-full py-1 px-4 text-gray-500 text-[11px] font-medium hover:text-gray-800 transition-colors"
          >
            Close
          </button>
        </div>
      </div>
    </div>
  );
};
