
import React, { useState } from 'react';
import type { Quotation, Customer, SalesPerson, PreparedBy, PrintImageSize } from '../types';
import { PREPARED_BY_LIST } from '../constants';
import { generateFormattedQuotationNumber } from '../utils/quotationNumber';
import { buildDisplayRowsForPrint, isQuotationItemActive } from '../utils/alternateParts';
import {
    AlternateSlNoCell,
    AlternateDescriptionStrip,
    AlternateInlineCompareRow,
    AlternateFinalSummaryNote,
} from './AlternateOptionInline';
import { ImageZoomModal } from './ImageZoomModal';

interface QuotationPrintViewProps {
    quotation: Quotation;
    customer: Customer;
    salesPerson?: SalesPerson;
    logoUrl: string | null;
    allQuotations: Quotation[];
    showImages?: boolean;
    imageSize?: PrintImageSize;
    productImageMap?: Map<string, string>;
    onSelectOption?: (groupIndex: number, chosenCode: string) => void;
}

const numberToWords = (num: number): string => {
    if (num === 0) return 'Zero';
    const a = ['', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Eleven', 'Twelve', 'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen', 'Seventeen', 'Eighteen', 'Nineteen'];
    const b = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];
    const number = parseFloat(num.toFixed(2));
    const integerPart = Math.floor(number);
    if (integerPart > 999999999) return "Number too large";
    
    const toWords = (n: number): string => {
        let str = '';
        if (n >= 10000000) { str += toWords(Math.floor(n / 10000000)) + ' Crore '; n %= 10000000; }
        if (n >= 100000) { str += toWords(Math.floor(n / 100000)) + ' Lakh '; n %= 100000; }
        if (n >= 1000) { str += toWords(Math.floor(n / 1000)) + ' Thousand '; n %= 1000; }
        if (n >= 100) { str += toWords(Math.floor(n / 100)) + ' Hundred '; n %= 100; }
        if (n > 0) {
            if (str !== '') str += 'and ';
            if (n < 20) str += a[n];
            else { str += b[Math.floor(n / 10)] + (n % 10 !== 0 ? ' ' : '') + a[n % 10]; }
        }
        return str.trim();
    };

    const words = toWords(integerPart);
    return `Rupees ${words.charAt(0).toUpperCase() + words.slice(1)} Only`;
}

const PREPARER_DESIGNATIONS: Record<PreparedBy, string> = {
    'Kumar': 'Sales Coordinator',
    'Vandita': 'Sales Coordinator',
    'Ranjan': 'Sales Coordinator',
};

export const QuotationPrintViewWithAirFreight: React.FC<QuotationPrintViewProps> = ({ quotation, allQuotations, customer, salesPerson, logoUrl, showImages, imageSize = 'md', productImageMap, onSelectOption }) => {
    const [zoomedImage, setZoomedImage] = useState<{ url: string; partNo?: string; description?: string } | null>(null);
    const [expandedCompareGroups, setExpandedCompareGroups] = useState<Record<number, boolean>>({});

    const imageSizeConfig: Record<PrintImageSize, { img: string; th: string }> = {
        sm: { img: 'w-10 h-10', th: 'w-14' },
        md: { img: 'w-14 h-14', th: 'w-18' },
        lg: { img: 'w-20 h-20', th: 'w-24' },
        xl: { img: 'w-28 h-28', th: 'w-32' },
    };
    const currentSize = imageSizeConfig[imageSize];
    const displayRows = buildDisplayRowsForPrint(quotation.details || []);
    const hasAlternateGroups = displayRows.some(r => r.isMultiOption);

    const airFreightRate = quotation.quotationDate && new Date(quotation.quotationDate) >= new Date('2026-05-25') ? 180 : 150;

    const totals = (quotation.details || []).reduce((acc, item) => {
        if (!isQuotationItemActive(item)) return acc;
        const unitPrice = item.price * (1 - (parseFloat(String(item.discount)) || 0) / 100);
        const amount = unitPrice * item.moq;
        // Safety Check: Ensure airFreightDetails exists before accessing
        const freightAmount = (item.airFreight && item.airFreightDetails) ? (item.airFreightDetails.weightPerMtr / 1000 * airFreightRate) * item.moq : 0;
        
        acc.totalAmount += amount;
        acc.totalFreight += freightAmount;
        return acc;
    }, { totalAmount: 0, totalFreight: 0 });

    const gstAmount = quotation.gstAdded ? (totals.totalAmount + totals.totalFreight) * 0.18 : 0;
    const exactTotal = totals.totalAmount + totals.totalFreight + gstAmount;
    const grandTotal = Math.round(exactTotal);
    const roundOff = grandTotal - exactTotal;
    const preparerDesignation = PREPARER_DESIGNATIONS[quotation.preparedBy] || 'Authorised Signatory';

    const getPartNoLink = (partNo: string) => {
        if (quotation.productsBrand === 'Lapp' && partNo) {
            return `https://products.lappgroup.com/online-catalogue.html?q=${encodeURIComponent(partNo)}`;
        }
        return null;
    };

    return (
        <div className="bg-white p-6 md:p-8 text-[11px] text-slate-700 print-wrapper shadow-lg border border-slate-200 rounded-lg max-w-4xl mx-auto my-4">
            <div className="print-main-content">
                <header className="flex items-center justify-between pb-3 border-b-[3px] border-slate-900 relative">
                    <div className="w-24 h-14 flex items-center justify-center shrink-0">
                         {logoUrl ? <img src={logoUrl} alt="Logo" className="max-w-full max-h-full object-contain" /> : <div className="text-[9px] text-slate-400 border border-dashed border-slate-300 p-1 text-center rounded bg-slate-50">Logo</div>}
                    </div>
                    <div className="flex-1 text-center px-4">
                        <h1 className="text-xl font-bold text-[#1e3a8a] uppercase tracking-tight leading-none mb-1">SIDDHI KABEL CORPORATION PVT LTD</h1>
                        <p className="text-slate-600 text-[10px]"># 3, 1st Main, 1st Block, B S K 3rd Stage, BENGALURU-560085.</p>
                        <p className="text-slate-600 text-[10px]">Tel: 080-26720440 / Mob: 9620000947 | E-Mail: info@siddhikabel.com</p>
                        <p className="text-slate-600 text-[10px]">CIN: U52100KA2008PTC047982 | GSTIN/UIN: 29AAMCS4385H1ZQ | State Name : Karnataka, Code: 29</p>
                    </div>
                    <div className="w-24 shrink-0"></div>
                </header>

                <div className="text-center my-3">
                    <h2 className="text-base font-extrabold text-slate-900 uppercase tracking-widest inline-block underline underline-offset-4">QUOTATION</h2>
                </div>

                <section className="grid grid-cols-2 gap-6 my-4">
                    <div className="space-y-1 border border-slate-300 rounded-md p-3 bg-white">
                        <p className="font-bold text-slate-700 text-[9px] uppercase tracking-wider">BILLED TO:</p>
                        <p className="font-extrabold text-xs text-slate-900 leading-tight">{customer.name}</p>
                        <p className="text-slate-600 leading-normal">{customer.address}</p>
                        <p className="text-slate-600 font-semibold">{customer.city} - {customer.pincode}</p>
                        <p className="text-slate-700 text-[10px] mt-1 pt-1 border-t border-slate-200/50">
                            <span className="font-semibold text-slate-500">Attn:</span> <span className="font-bold text-slate-800">{quotation.contactPerson}</span> ({quotation.contactNumber})
                        </p>
                    </div>
                    <div className="space-y-1 border border-slate-300 rounded-md p-3 bg-white text-right flex flex-col justify-between">
                        <div>
                            
                            <div className="flex justify-end gap-2 text-[10px]"><span className="font-semibold text-slate-600">Quotation No:</span> <span className="font-bold text-slate-900">{quotation.id > 0 ? generateFormattedQuotationNumber(quotation, allQuotations) : 'DRAFT'}</span></div>
                        </div>
                        <div className="text-[10px] text-slate-600 space-y-0.5 mt-2 pt-2 border-t border-slate-200/50">
                            <p><span className="font-semibold text-slate-500">Date:</span> <span className="font-bold text-slate-800">{new Date(quotation.quotationDate).toLocaleDateString('en-GB')}</span></p>
                            <p><span className="font-semibold text-slate-500">Enquiry Date:</span> {new Date(quotation.enquiryDate).toLocaleDateString('en-GB')}</p>
                        </div>
                    </div>
                </section>
                
                <div className="my-3 text-slate-700 text-[11px]">
                    <p className="font-semibold">Dear Sir / Madam,</p>
                    <p className="mt-0.5">Please find below our favourable offer for your requirement for <span className="font-bold text-slate-700">{quotation.productsBrand}</span> Products.</p>
                </div>

                <div className="border border-slate-200 rounded-lg overflow-hidden shadow-sm mt-3 mb-1">
                    <table className="w-full text-left text-[10px] border-collapse">
                        <thead className="bg-slate-100 text-slate-900 font-extrabold border-b border-slate-400 uppercase tracking-wider text-[9px]">
                            <tr className="divide-x divide-slate-850">
                                <th className={`p-2 font-bold text-center ${hasAlternateGroups ? 'w-16' : 'w-8'} align-middle`} rowSpan={2}>Sl. No</th>
                                {showImages && <th className={`p-2 font-bold text-center ${currentSize.th} align-middle`} rowSpan={2}>Image</th>}
                                <th className="p-2 font-bold align-middle" rowSpan={2}>Part No</th>
                                <th className="p-2 font-bold align-middle w-1/4" rowSpan={2}>Description</th>
                                <th className="p-2 font-bold text-center w-8 align-middle" rowSpan={2}>MOQ</th>
                                <th className="p-2 font-bold text-center w-8 align-middle" rowSpan={2}>REQ</th>
                                <th className="p-2 font-bold text-center w-8 align-middle" rowSpan={2}>UOM</th>
                                <th className="p-2 font-bold text-right w-14 align-middle" rowSpan={2}>Unit Price (₹)</th>
                                <th className="p-2 font-bold text-right w-16 align-middle" rowSpan={2}>Amount (₹)</th>
                                <th className="p-2 font-bold text-center w-14 align-middle" rowSpan={2}>Stock Status</th>
                                <th className="p-2 font-bold text-center" colSpan={3}>Air Freight Details</th>
                                <th className="p-2 font-bold text-right w-18 align-middle" rowSpan={2}>Total (₹)</th>
                            </tr>
                            <tr className="divide-x divide-slate-850 border-t border-slate-800">
                                <th className="p-1.5 font-bold text-right w-12">Per Unit (₹)</th>
                                <th className="p-1.5 font-bold text-right w-14">Amount (₹)</th>
                                <th className="p-1.5 font-bold text-center w-14">Lead Time</th>
                            </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-200 bg-white">
                            {displayRows.map((row) => {
                                const { item } = row;
                                const unitPrice = item.price * (1 - (parseFloat(String(item.discount)) || 0) / 100);
                                const amount = unitPrice * item.moq;
                                const freightPerUnit = (item.airFreight && item.airFreightDetails) ? (item.airFreightDetails.weightPerMtr / 1000 * airFreightRate) : 0;
                                const freightAmount = freightPerUnit * item.moq;
                                const totalWithFreight = amount + freightAmount;
                                const partNoUrl = getPartNoLink(item.partNo);
                                const cleanP = (item.partNo || '').trim();
                                const unpadded = cleanP.replace(/^0+/, '');
                                const effectiveImageUrl = item.imageUrl || (productImageMap ? (
                                    (cleanP ? productImageMap.get(cleanP) : undefined) ||
                                    (cleanP ? productImageMap.get(cleanP.toLowerCase()) : undefined) ||
                                    (unpadded ? productImageMap.get(unpadded) : undefined) ||
                                    (unpadded ? productImageMap.get(unpadded.toLowerCase()) : undefined) ||
                                    (item.productId ? productImageMap.get(String(item.productId)) : undefined)
                                ) : undefined);
                                const isExpanded = Boolean(expandedCompareGroups[row.slNumber]);

                                return (
                                    <React.Fragment key={`${row.group.groupId}-${row.slNumber}`}>
                                    <tr className="divide-x divide-slate-200 hover:bg-slate-50 transition-colors">
                                        <td className="p-2 text-center font-medium align-top">
                                            <AlternateSlNoCell row={row} onSelectOption={onSelectOption} />
                                        </td>
                                        {showImages && (
                                            <td className="p-2 text-center align-middle">
                                                {effectiveImageUrl ? (
                                                    <div 
                                                        className="relative group inline-block cursor-zoom-in"
                                                        onClick={() => setZoomedImage({ url: effectiveImageUrl, partNo: item.partNo, description: item.description })}
                                                        title="Click to zoom image"
                                                    >
                                                        <img 
                                                            src={effectiveImageUrl} 
                                                            alt={item.partNo} 
                                                            className={`${currentSize.img} object-contain mx-auto mix-blend-multiply rounded hover:opacity-90 transition-transform group-hover:scale-105`} 
                                                            onError={(e) => { (e.target as HTMLElement).style.display = 'none'; }}
                                                        />
                                                        <span className="no-print absolute -bottom-1 -right-1 bg-slate-800/80 text-white rounded-full p-0.5 opacity-0 group-hover:opacity-100 transition-opacity shadow-xs pointer-events-none">
                                                            <svg xmlns="http://www.w3.org/2000/svg" width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/><line x1="11" y1="8" x2="11" y2="14"/><line x1="8" y1="11" x2="14" y2="11"/></svg>
                                                        </span>
                                                    </div>
                                                ) : (
                                                    <span className="text-[9px] text-slate-300">—</span>
                                                )}
                                            </td>
                                        )}
                                        <td className="p-2 text-slate-700 align-top">
                                             {partNoUrl ? (
                                                <a href={partNoUrl} target="_blank" rel="noopener noreferrer" className="text-slate-700 hover:underline">
                                                    {item.partNo}
                                                </a>
                                            ) : (
                                                item.partNo
                                            )}
                                        </td>
                                        <td className="p-2 text-slate-700 align-top">
                                            <div>{item.description}</div>
                                            <AlternateDescriptionStrip
                                                row={row}
                                                isExpanded={isExpanded}
                                                onToggleExpand={() => setExpandedCompareGroups(prev => ({ ...prev, [row.slNumber]: !prev[row.slNumber] }))}
                                                onSelectOption={onSelectOption}
                                            />
                                        </td>
                                        <td className="p-2 text-center text-slate-700">{item.moq}</td>
                                        <td className="p-2 text-center text-slate-700">{item.req}</td>
                                        <td className="p-2 text-center text-slate-700">{item.uom}</td>
                                        <td className="p-2 text-right text-slate-700">{unitPrice.toFixed(2)}</td>
                                        <td className="p-2 text-right text-slate-800">{amount.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
                                        <td className="p-2 text-center">
                                            <span className="text-[9px] text-slate-700">
                                                {item.stockStatus}
                                            </span>
                                        </td>
                                        <td className="p-2 text-right text-slate-600 font-semibold">{freightPerUnit > 0 ? freightPerUnit.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : '-'}</td>
                                        <td className="p-2 text-right text-slate-700 font-semibold bg-slate-50">{freightAmount > 0 ? freightAmount.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : '-'}</td>
                                        <td className="p-2 text-center text-slate-500">{(item.airFreight && item.airFreightDetails) ? item.airFreightDetails.airFreightLeadTime : '-'}</td>
                                        <td className="p-2 text-right text-slate-700">{totalWithFreight.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
                                    </tr>
                                    {row.isMultiOption && isExpanded && (
                                        <AlternateInlineCompareRow
                                            row={row}
                                            colSpan={showImages ? 14 : 13}
                                            productImageMap={productImageMap}
                                            onSelectOption={onSelectOption}
                                        />
                                    )}
                                    </React.Fragment>
                                );
                            })}
                        </tbody>
                    </table>
                </div>

                <section className="flex justify-end mt-1 mb-2">
                    <div className="w-96 space-y-1.5 border border-slate-200/80 p-3 rounded-lg bg-slate-50/40 shadow-sm">
                        <div className="flex justify-between text-[10px] text-slate-600">
                            <span className="font-semibold">{quotation.gstAdded ? 'Subtotal' : 'Subtotal Amount'}</span>
                            <span className="font-bold">₹{totals.totalAmount.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span>
                        </div>
                        <div className="flex justify-between text-[10px] text-slate-600">
                            <span className="font-semibold">Total Air Freight</span>
                            <span className="font-bold">₹{totals.totalFreight.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span>
                        </div>
                        {quotation.gstAdded && (
                            <div className="flex justify-between text-[10px] text-slate-600">
                                <span className="font-semibold">GST 18%</span>
                                <span className="font-bold">₹{gstAmount.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span>
                            </div>
                        )}
                        {roundOff !== 0 && (
                            <div className="flex justify-between text-[10px] text-slate-600">
                                <span className="font-semibold">Round Off</span>
                                <span className="font-bold">{roundOff > 0 ? '+' : ''}{roundOff.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span>
                            </div>
                        )}
                        <div className="h-px bg-slate-200 my-1"></div>
                        <div className="flex justify-between text-slate-900">
                            <span className="font-bold text-xs">Grand Total</span>
                            <span className="font-black text-sm text-slate-700">₹{grandTotal.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span>
                        </div>
                    </div>
                </section>

                <div className="my-2 text-slate-800 text-[11px] font-bold">
                    Amount in Words: {numberToWords(grandTotal)}
                </div>

                <AlternateFinalSummaryNote displayRows={displayRows} />

                <section className="border border-slate-300 rounded-md p-3 mb-3 print-no-break bg-white">
                    <h3 className="font-extrabold text-slate-800 mb-1.5 text-xs tracking-wider uppercase">Terms & Conditions:</h3>
                    <ol className="list-decimal list-inside space-y-1 text-slate-700 leading-relaxed text-[10px]">
                        <li><span className="font-semibold text-slate-900">Prices:</span> Ex Godown, Bangalore. (The Above Mentioned Price Is Net Disounted)</li>
                        <li><span className="font-semibold text-slate-900">Goods Service Tax:</span> {quotation.gstAdded ? 'GST 18% or As applicable at the time of Delivery' : 'GST Extra 18% or As GST % applicable at the time of Delivery.'}</li>
                        <li><span className="font-semibold text-slate-900">Delivery:</span> As Mentioned Above, Subject to Prior Sales.</li>
                        <li><span className="font-semibold text-slate-900">Freight:</span> Freight Extra Applicable.</li>
                        <li><span className="font-semibold text-slate-900">Payment terms:</span> {quotation.paymentTerms}</li>
                        <li><span className="font-semibold text-slate-900">Validity:</span> This Offer is Valid for One Week From the Date of Offer.</li>
                        <li><span className="font-semibold text-slate-900">Other terms:</span> {quotation.otherTerms}</li>
                        <li className="text-slate-700 font-bold">Please click the Part No for material Spec and datasheet.</li>
                    </ol>
                </section>
                
                <div className="my-3 text-slate-600 leading-relaxed text-[11px]">
                    <p>Hope the above mentioned details are in line with your requirement, for any further clarification please feel free and contact us.</p>
                    <p className="mt-1 font-semibold text-slate-800">Thanking you,</p>
                </div>
            </div>

            {/* Signature Area (Prints at the end of content) */}
            <div className="mt-4 pt-3 flex justify-between items-end border-t border-slate-200 print-no-break">
                <p className="text-slate-400 text-[9px] italic">This is a computer-generated document.</p>
                <div className="text-center w-64">
                    <p className="font-bold text-slate-900">For Siddhi Kable Corporation Pvt Ltd,</p>
                    <div className="h-12 signature-space"></div>
                    <div className="border-t border-slate-300 pt-1.5">
                        <p className="font-bold text-slate-800">{quotation.preparedBy}</p>
                        <p className="text-slate-500 text-[10px]">({preparerDesignation})</p>
                    </div>
                </div>
            </div>

            {zoomedImage && (
                <ImageZoomModal 
                    imageUrl={zoomedImage.url} 
                    partNo={zoomedImage.partNo} 
                    description={zoomedImage.description} 
                    onClose={() => setZoomedImage(null)} 
                />
            )}
        </div>
    );
};
