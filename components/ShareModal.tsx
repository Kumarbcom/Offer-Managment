import React, { useRef, useState } from 'react';
import { Quotation, SalesPerson } from '../types';
import { generateFormattedQuotationNumber } from '../utils/quotationNumber';
import { calculateQuotationTotals } from '../utils/calc';
import { calculateQuotationDiff } from '../utils/quotationDiff';
import { buildSelectionQueryParam } from '../utils/alternateParts';
import { DEFAULT_LOGO_BASE64, getPublicAppBaseUrl } from '../constants';

export interface QuotationEmailDraftBoxProps {
  quotation: Quotation;
  salesPerson: SalesPerson | null;
  quotations: Quotation[];
  customerName: string;
  selectedFormat: 'standard' | 'discounted' | 'withAirFreight' | 'comparison';
  includeComparison?: boolean;
  compact?: boolean;
}

const formatInr = (val: number) =>
  '₹' + Math.abs(val).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

const resolveCreatorDetails = (quotation: Quotation, salesPerson: SalesPerson | null) => {
  const creator = quotation.preparedBy;
  let creatorName = creator || 'Sales Co-Ordinator';
  const creatorTitle = 'Sales Co-Ordinator';
  let creatorPhone = '9620000947 / 9886058511';
  let creatorEmail = 'sales@siddhikabel.com';

  if (creator === 'Kumar') {
    creatorName = 'Kumar N';
    creatorPhone = '9620000947 / 9886058511';
  } else if (creator === 'Vandita') {
    creatorName = 'Vandita';
    creatorPhone = '7829111594';
  } else if (creator === 'Ganavi N U') {
    creatorName = 'Ganavi N U';
    creatorEmail = 'ganavinu@siddhikabel.com';
  } else if (salesPerson) {
    creatorName = salesPerson.name;
    creatorEmail = salesPerson.email || creatorEmail;
    creatorPhone = salesPerson.mobile || creatorPhone;
  }

  return { creatorName, creatorTitle, creatorPhone, creatorEmail, spFirstName: creatorName.split(' ')[0] };
};

export const QuotationEmailDraftBox: React.FC<QuotationEmailDraftBoxProps> = ({
  quotation,
  salesPerson,
  quotations,
  customerName,
  selectedFormat,
  includeComparison,
  compact = false,
}) => {
  const standardContentRef = useRef<HTMLDivElement>(null);
  const comparisonContentRef = useRef<HTMLDivElement>(null);
  const [copiedMode, setCopiedMode] = useState<'standard' | 'comparison' | null>(null);
  const [showPreview, setShowPreview] = useState(false);

  const isRevision = Boolean(quotation?.revisionNumber && quotation.revisionNumber > 0) || Boolean(quotation?.initialSnapshot);
  const [previewMode, setPreviewMode] = useState<'standard' | 'comparison'>(
    includeComparison || selectedFormat === 'comparison' ? 'comparison' : 'standard'
  );

  const diff = calculateQuotationDiff(quotation);
  const qtnNoStr = generateFormattedQuotationNumber(quotation, quotations);
  const safeCustomerName = (customerName || 'Customer').replace(/\s+/g, '_');
  const safeQtnNo = qtnNoStr.replace(/\//g, '-');

  const offerFormat = selectedFormat === 'comparison' ? 'standard' : selectedFormat;
  let formatSuffix = '';
  if (offerFormat === 'discounted') formatSuffix = '_Discounted';
  if (offerFormat === 'withAirFreight') formatSuffix = '_AirFreight';
  const pdfFileName = `${safeCustomerName}_${safeQtnNo}${formatSuffix}.pdf`;

  const selCode = buildSelectionQueryParam(quotation.details || []);
  const selQuery = selCode ? `&sel=${encodeURIComponent(selCode)}` : '';
  const publicBaseUrl = getPublicAppBaseUrl();
  const offerUrl = `${publicBaseUrl}/?view_pdf=${quotation.id}&format=${offerFormat}${selQuery}`;
  const comparisonUrl = `${publicBaseUrl}/?view_pdf=${quotation.id}&format=comparison${selQuery}`;

  const { creatorName, creatorTitle, creatorPhone, creatorEmail, spFirstName } = resolveCreatorDetails(quotation, salesPerson);
  const totals = calculateQuotationTotals(quotation);
  const totalFormatted = formatInr(totals.grandTotal);

  let amountQualifier = '';
  if (totals.airFreightAmount > 0 && totals.gstAmount > 0) {
    amountQualifier = ' (Incl. Air Freight & GST)';
  } else if (totals.gstAmount > 0) {
    amountQualifier = ' (Incl. 18% GST)';
  } else if (totals.airFreightAmount > 0) {
    amountQualifier = ' (Incl. Air Freight)';
  }

  const getMailto = (subject: string, bodyText: string) =>
    `mailto:sales@siddhikabel.com?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(bodyText)}`;

  const linkAccepted = getMailto(
    `Offer Accepted - ${qtnNoStr}`,
    `Dear ${spFirstName},\n\nThank you for sending the offer.\n\nWe are pleased to inform you that we ACCEPT your offer.\n\nKindly proceed with the order confirmation and share the proforma invoice at your earliest.\n\nBest Regards`
  );
  const linkReview = getMailto(
    `Offer Under Review - ${qtnNoStr}`,
    `Dear ${spFirstName},\n\nThank you for the offer.\n\nWe are currently reviewing the quotation internally. We will get back to you within 24-48 hours with our decision.\n\nPlease feel free to follow up if you do not hear from us.\n\nBest Regards`
  );
  const linkAmend = getMailto(
    `Amendment Required - ${qtnNoStr}`,
    `Dear ${spFirstName},\n\nThank you for your offer. We have reviewed the quotation and require the following amendments before we can proceed:\n\n[ ] Price Reduction\n[ ] MOQ Reconsideration\n[ ] Delivery Improvement\n\nKindly send a revised offer at the earliest.\n\nBest Regards`
  );
  const linkRejected = getMailto(
    `Offer Rejected - ${qtnNoStr}`,
    `Dear ${spFirstName},\n\nThank you for sending the offer. After careful review, we regret to inform you that we are unable to accept the current quotation.\n\nBest Regards`
  );

  const buildPlainText = (withComparison: boolean) => {
    if (withComparison && isRevision) {
      return `Dear Sir/Madam,\n\nThank you for your enquiry.\n\nWe are pleased to submit our Amended Offer (Revision ${diff.revisionNumber}) as per our discussion.\n\n• Quotation Ref: ${qtnNoStr}\n• Date: ${quotation.quotationDate}\n• Initial Offer (Rev 0): ${formatInr(diff.initialGrandTotal)}\n• Amended Offer (Rev ${diff.revisionNumber}): ${formatInr(diff.finalGrandTotal)}\n• Net Price Variance: ${diff.grandTotalDelta < 0 ? '-' : '+'}${formatInr(diff.grandTotalDelta)} (${diff.percentageChange > 0 ? '+' : ''}${diff.percentageChange.toFixed(2)}%)\n\n👇 Please Click Below to View & Download Your Quotation:\n${offerUrl}\n\n📊 View Net Price Revision Comparison Sheet:\n${comparisonUrl}\n\nIn case you need any further assistance please feel free to contact us. We will be more than happy to assist you.\n\nThanking you,\nAssuring you of our best services. We look forward to receiving your valuable orders.\n\nThanks & Regards,\n${creatorName}\n${creatorTitle}\nSIDDHI KABEL CORPORATION PVT LTD\nEmail: ${creatorEmail} | Phone: ${creatorPhone}\nWebsite: www.siddhikabel.com`;
    }
    return `Dear Sir/Madam,\n\nThank you for your enquiry.\n\nWe are pleased to submit our offer as per your requirement:\n• Quotation Ref: ${qtnNoStr}\n• Date: ${quotation.quotationDate}\n• Quoted Amount${amountQualifier}: ${totalFormatted}\n\n👇 Please Click Below to View & Download Your Quotation:\n${offerUrl}\n\nIn case you need any further assistance please feel free to contact us. We will be more than happy to assist you.\n\nThanking you,\nAssuring you of our best services. We look forward to receiving your valuable orders.\n\nThanks & Regards,\n${creatorName}\n${creatorTitle}\nSIDDHI KABEL CORPORATION PVT LTD\nEmail: ${creatorEmail} | Phone: ${creatorPhone}\nWebsite: www.siddhikabel.com`;
  };

  const handleCopy = async (mode: 'standard' | 'comparison') => {
    const withComparison = mode === 'comparison' && isRevision;
    const refEl = withComparison ? comparisonContentRef.current : standardContentRef.current;
    if (!refEl) return;
    setPreviewMode(withComparison ? 'comparison' : 'standard');

    try {
      const html = refEl.innerHTML;
      const plainText = buildPlainText(withComparison);
      const clipboardItem = new ClipboardItem({
        'text/html': new Blob([html], { type: 'text/html' }),
        'text/plain': new Blob([plainText], { type: 'text/plain' }),
      });
      await navigator.clipboard.write([clipboardItem]);
      setCopiedMode(mode);
      setTimeout(() => setCopiedMode(null), 2500);
    } catch (err) {
      console.error('Failed to copy via ClipboardItem', err);
      const selection = window.getSelection();
      const range = document.createRange();
      range.selectNodeContents(refEl);
      selection?.removeAllRanges();
      selection?.addRange(range);
      document.execCommand('copy');
      selection?.removeAllRanges();
      setCopiedMode(mode);
      setTimeout(() => setCopiedMode(null), 2500);
    }
  };

  const renderEmailHtmlContainer = (withComparison: boolean, refObj: React.RefObject<HTMLDivElement | null>) => (
    <div
      ref={refObj}
      style={{
        position: 'absolute',
        left: '-9999px',
        top: 0,
        width: '650px',
        fontFamily: 'Arial, sans-serif',
        fontSize: '14px',
        lineHeight: '1.5',
        color: '#1f2937',
      }}
    >
      <p>Dear Sir/Madam,</p>
      <p>Thank you for your enquiry.</p>
      <p>
        {withComparison
          ? `We are pleased to submit our Amended Offer (Revision ${diff.revisionNumber}) as per our discussion:`
          : 'We are pleased to submit our official offer as per your requirement. Please find the quotation summary below:'}
      </p>

      {withComparison ? (
        <table cellPadding={6} cellSpacing={0} style={{ width: '100%', backgroundColor: '#f8fafc', border: '1px solid #cbd5e1', borderRadius: '6px', margin: '12px 0', fontSize: '13px', fontFamily: 'Arial, sans-serif' }}>
          <tbody>
            <tr><td style={{ color: '#64748b', width: '160px', fontWeight: 'bold' }}>Quotation Ref:</td><td style={{ color: '#0f172a', fontWeight: 'bold' }}>{qtnNoStr}</td></tr>
            <tr><td style={{ color: '#64748b', fontWeight: 'bold' }}>Quotation Date:</td><td style={{ color: '#0f172a' }}>{quotation.quotationDate}</td></tr>
            <tr><td style={{ color: '#64748b', fontWeight: 'bold' }}>Customer:</td><td style={{ color: '#0f172a', fontWeight: 'bold' }}>{customerName || 'Customer'}</td></tr>
            <tr><td style={{ color: '#64748b', fontWeight: 'bold' }}>Initial Offer (Rev 0):</td><td style={{ color: '#64748b', fontWeight: 'bold', textDecoration: 'line-through' }}>{formatInr(diff.initialGrandTotal)}</td></tr>
            <tr style={{ backgroundColor: '#eff6ff' }}><td style={{ color: '#1e40af', fontWeight: 'bold' }}>Amended Offer (Rev {diff.revisionNumber}):</td><td style={{ color: '#1e40af', fontWeight: 'bold', fontSize: '15px' }}>{formatInr(diff.finalGrandTotal)}</td></tr>
            <tr><td style={{ color: '#64748b', fontWeight: 'bold' }}>Net Price Variance:</td><td style={{ color: diff.grandTotalDelta <= 0 ? '#166534' : '#b45309', fontWeight: 'bold' }}>{diff.grandTotalDelta < 0 ? '-' : '+'}{formatInr(diff.grandTotalDelta)} ({diff.percentageChange > 0 ? '+' : ''}{diff.percentageChange.toFixed(2)}%)</td></tr>
          </tbody>
        </table>
      ) : (
        <table cellPadding={6} cellSpacing={0} style={{ width: '100%', backgroundColor: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: '6px', margin: '12px 0', fontSize: '13px', fontFamily: 'Arial, sans-serif' }}>
          <tbody>
            <tr><td style={{ color: '#64748b', width: '130px', fontWeight: 'bold' }}>Quotation Ref:</td><td style={{ color: '#0f172a', fontWeight: 'bold' }}>{qtnNoStr}</td></tr>
            <tr><td style={{ color: '#64748b', fontWeight: 'bold' }}>Quotation Date:</td><td style={{ color: '#0f172a' }}>{quotation.quotationDate}</td></tr>
            <tr><td style={{ color: '#64748b', fontWeight: 'bold' }}>Customer:</td><td style={{ color: '#0f172a', fontWeight: 'bold' }}>{customerName || 'Customer'}</td></tr>
            {totals.airFreightAmount > 0 && (<tr><td style={{ color: '#64748b', fontWeight: 'bold' }}>Air Freight:</td><td style={{ color: '#0f172a', fontWeight: 'bold' }}>{formatInr(totals.airFreightAmount)}</td></tr>)}
            {totals.gstAmount > 0 && (<tr><td style={{ color: '#64748b', fontWeight: 'bold' }}>GST (18%):</td><td style={{ color: '#0f172a', fontWeight: 'bold' }}>{formatInr(totals.gstAmount)}</td></tr>)}
            <tr style={{ backgroundColor: '#eff6ff' }}><td style={{ color: '#1e40af', fontWeight: 'bold' }}>Total Quoted Amount{amountQualifier}:</td><td style={{ color: '#1e40af', fontWeight: 'bold', fontSize: '15px' }}>{totalFormatted}</td></tr>
          </tbody>
        </table>
      )}

      <div style={{ margin: '22px 0 16px 0' }}>
        <p style={{ margin: '0 0 8px 0', fontSize: '14px', fontWeight: 'bold', color: '#0f172a' }}>👇 Please Click Below to View &amp; Download Your Quotation:</p>
        <p style={{ margin: '0 0 12px 0', fontSize: '15px', fontWeight: 'bold' }}>
          📄 <a href={offerUrl} target="_blank" rel="noopener noreferrer" style={{ color: '#0056b3', textDecoration: 'underline', fontWeight: 'bold', fontSize: '15px' }}>View Offer Document ({pdfFileName})</a>
        </p>
        {withComparison && (
          <p style={{ margin: '12px 0 8px 0', fontSize: '14px', fontWeight: 'bold' }}>
            📊 <a href={comparisonUrl} target="_blank" rel="noopener noreferrer" style={{ color: '#0284c7', textDecoration: 'underline', fontWeight: 'bold', fontSize: '14px' }}>Click Here to View Net Price Comparison Sheet (Rev {diff.revisionNumber} vs Rev 0)</a>
          </p>
        )}
      </div>

      <p>In case you need any further assistance please feel free to contact us. We will be more than happy to assist you.</p>
      <p>Thanking you,<br />Assuring you of our best services. We look forward to receiving your valuable orders.</p>
      <br />

      <table cellPadding={0} cellSpacing={0} border={0} style={{ width: '100%', marginBottom: '20px' }}>
        <tbody>
          <tr>
            <td width="90" style={{ verticalAlign: 'top', paddingRight: '15px' }}>
              <img src={DEFAULT_LOGO_BASE64} width="80" alt="Siddhi Kabel" style={{ display: 'block', maxWidth: '80px', height: 'auto' }} />
            </td>
            <td style={{ verticalAlign: 'top', fontFamily: 'Arial, sans-serif', fontSize: '13px', lineHeight: '1.4' }}>
              <strong style={{ fontSize: '16px', color: '#0f172a' }}>{creatorName}</strong><br />
              <span style={{ color: '#025aa5', fontWeight: 'bold', fontSize: '12px' }}>{creatorTitle}</span><br />
              <strong style={{ color: '#334155' }}>Siddhi Kabel Corporation Pvt Ltd</strong><br />
              <table cellPadding={0} cellSpacing={0} border={0} style={{ marginTop: '5px', fontSize: '12px', color: '#475569' }}>
                <tbody>
                  <tr><td width="20">📧</td><td><a href={`mailto:${creatorEmail}`} style={{ color: '#025aa5', textDecoration: 'none' }}>{creatorEmail}</a></td></tr>
                  <tr><td>📞</td><td>{creatorPhone}</td></tr>
                  <tr><td style={{ verticalAlign: 'top' }}>📍</td><td>#3, 1st Main, 1st Block, BSK 3rd Stage, Bangalore – 560 085</td></tr>
                  <tr><td>🌐</td><td><a href="http://www.siddhikabel.com" style={{ color: '#025aa5', textDecoration: 'none' }}>www.siddhikabel.com</a></td></tr>
                </tbody>
              </table>
            </td>
          </tr>
        </tbody>
      </table>

      <table cellPadding={0} cellSpacing={0} border={0} style={{ width: '100%', border: '1px solid #e2e8f0', borderRadius: '4px', overflow: 'hidden' }}>
        <tbody>
          <tr>
            <td style={{ padding: '15px', backgroundColor: '#ffffff' }}>
              <p style={{ fontWeight: 'bold', color: '#94a3b8', fontSize: '12px', marginTop: 0, marginBottom: '15px', textTransform: 'uppercase', letterSpacing: '1px' }}>PLEASE RESPOND TO THIS OFFER</p>
              <table cellPadding={0} cellSpacing={0} border={0} style={{ width: '100%', tableLayout: 'fixed' }}>
                <tbody>
                  <tr>
                    <td align="center" style={{ width: '25%', padding: '0 5px' }}><a href={linkAccepted} style={{ display: 'block', backgroundColor: '#1e7e34', color: '#ffffff', textDecoration: 'none', padding: '8px 4px', borderRadius: '4px', fontWeight: 'bold', fontSize: '13px', textAlign: 'center' }}>✓ Accepted</a><p style={{ margin: '4px 0 0 0', fontSize: '10px', color: '#94a3b8', textAlign: 'center' }}>Confirm &amp; proceed</p></td>
                    <td align="center" style={{ width: '25%', padding: '0 5px' }}><a href={linkReview} style={{ display: 'block', backgroundColor: '#0062cc', color: '#ffffff', textDecoration: 'none', padding: '8px 4px', borderRadius: '4px', fontWeight: 'bold', fontSize: '13px', textAlign: 'center' }}>🔍 Review</a><p style={{ margin: '4px 0 0 0', fontSize: '10px', color: '#94a3b8', textAlign: 'center' }}>Reply in 24–48h</p></td>
                    <td align="center" style={{ width: '25%', padding: '0 5px' }}><a href={linkAmend} style={{ display: 'block', backgroundColor: '#d39e00', color: '#ffffff', textDecoration: 'none', padding: '8px 4px', borderRadius: '4px', fontWeight: 'bold', fontSize: '13px', textAlign: 'center' }}>✎ Amend</a><p style={{ margin: '4px 0 0 0', fontSize: '10px', color: '#94a3b8', textAlign: 'center' }}>Price/MOQ/Delivery</p></td>
                    <td align="center" style={{ width: '25%', padding: '0 5px' }}><a href={linkRejected} style={{ display: 'block', backgroundColor: '#c82333', color: '#ffffff', textDecoration: 'none', padding: '8px 4px', borderRadius: '4px', fontWeight: 'bold', fontSize: '13px', textAlign: 'center' }}>✕ Rejected</a><p style={{ margin: '4px 0 0 0', fontSize: '10px', color: '#94a3b8', textAlign: 'center' }}>Decline with reason</p></td>
                  </tr>
                </tbody>
              </table>
            </td>
          </tr>
          <tr>
            <td style={{ backgroundColor: '#0056b3', padding: '8px 15px' }}>
              <table cellPadding={0} cellSpacing={0} border={0} style={{ width: '100%' }}>
                <tbody>
                  <tr>
                    <td align="left" style={{ color: '#ffffff', fontSize: '11px', fontFamily: 'Arial, sans-serif' }}>Siddhi Kabel Corporation Pvt Ltd · Bangalore</td>
                    <td align="right" style={{ fontSize: '11px', fontFamily: 'Arial, sans-serif' }}><a href="http://www.siddhikabel.com" style={{ color: '#93c5fd', textDecoration: 'none' }}>siddhikabel.com</a></td>
                  </tr>
                </tbody>
              </table>
            </td>
          </tr>
        </tbody>
      </table>
    </div>
  );

  const offerFormatLabel = offerFormat === 'discounted' ? 'Discounted' : offerFormat === 'withAirFreight' ? 'Air Freight' : 'Standard';

  return (
    <div className="space-y-2">
      <div className={compact ? 'space-y-1.5' : 'bg-gradient-to-br from-indigo-50 via-white to-indigo-50/40 p-4 rounded-xl border-2 border-indigo-200 shadow-xs space-y-2.5'}>
        {!compact && (
          <>
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <div className="w-2 h-2 rounded-full bg-indigo-600 animate-pulse" />
                <span className="text-xs font-black uppercase tracking-wider text-indigo-950">
                  2. Ready-to-Send Email Draft
                </span>
              </div>
              {isRevision && (
                <span className="text-[10px] font-black uppercase bg-amber-200 text-amber-950 px-2 py-0.5 rounded">
                  Rev {diff.revisionNumber} vs Rev 0
                </span>
              )}
            </div>
            <p className="text-[11px] text-slate-600 leading-relaxed">
              {isRevision
                ? 'Choose whether to copy a clean Standard/Offer Format email OR an Amended Email with Net Price Comparison Sheet, then paste into Gmail / Outlook.'
                : <>Click below to copy the formal email draft and paste into <strong>Gmail</strong> or <strong>Outlook</strong>.</>}
            </p>
          </>
        )}

        {isRevision ? (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => handleCopy('standard')}
              className={`w-full rounded-lg font-bold text-white transition-all flex items-center justify-center gap-1.5 ${
                compact ? 'py-2 px-2.5 text-[11px] shadow-xs' : 'py-2.5 px-3 text-xs shadow-sm'
              } ${
                copiedMode === 'standard'
                  ? 'bg-emerald-600 hover:bg-emerald-700'
                  : 'bg-indigo-600 hover:bg-indigo-700'
              }`}
              title={`Copy Email with ${offerFormatLabel} Format only (no comparison)`}
            >
              <svg className="w-3.5 h-3.5 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M3 8l7.89 5.26a2 2 0 002.22 0L21 8M5 19h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v10a2 2 0 002 2z" />
              </svg>
              <span>{copiedMode === 'standard' ? '✓ Standard Email Copied!' : `Email: ${offerFormatLabel} Format`}</span>
            </button>

            <button
              type="button"
              onClick={() => handleCopy('comparison')}
              className={`w-full rounded-lg font-bold transition-all flex items-center justify-center gap-1.5 ${
                compact ? 'py-2 px-2.5 text-[11px] shadow-xs' : 'py-2.5 px-3 text-xs shadow-sm'
              } ${
                copiedMode === 'comparison'
                  ? 'bg-emerald-600 hover:bg-emerald-700 text-white'
                  : 'bg-amber-500 hover:bg-amber-600 text-slate-950 font-black'
              }`}
              title="Copy Amended Email with Net Price Comparison Sheet link"
            >
              <svg className="w-3.5 h-3.5 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 17v-2m3 2v-4m3 4v-6m2 10H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" />
              </svg>
              <span>{copiedMode === 'comparison' ? '✓ Comparison Email Copied!' : 'Email: With Comparison'}</span>
            </button>
          </div>
        ) : (
          <button
            type="button"
            onClick={() => handleCopy('standard')}
            className={`w-full rounded-lg font-bold text-white transition-all transform active:scale-[0.99] flex items-center justify-center gap-2 ${
              compact ? 'py-2 px-4 text-xs shadow-sm' : 'py-3 px-4 font-black text-sm shadow-md'
            } ${
              copiedMode === 'standard'
                ? 'bg-emerald-600 hover:bg-emerald-700'
                : compact
                  ? 'bg-sky-600 hover:bg-sky-700'
                  : 'bg-indigo-600 hover:bg-indigo-700 hover:shadow-lg'
            }`}
          >
            {copiedMode === 'standard' ? (
              <>
                <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M5 13l4 4L19 7" />
                </svg>
                <span>{compact ? '✓ Email Draft Copied! Paste in Gmail / Outlook' : '✓ Email Copied! Paste into Gmail / Outlook (Ctrl+V)'}</span>
              </>
            ) : (
              <>
                <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M3 8l7.89 5.26a2 2 0 002.22 0L21 8M5 19h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v10a2 2 0 002 2z" />
                </svg>
                <span>Copy Rich-Text Email Draft</span>
              </>
            )}
          </button>
        )}
      </div>

      <div>
        <button
          type="button"
          onClick={() => setShowPreview(prev => !prev)}
          className="text-[11px] font-bold text-indigo-600 hover:text-indigo-800 flex items-center gap-1 transition-colors"
        >
          <span>{showPreview ? '▲ Hide Email Preview' : '▼ Preview Email Content'}</span>
        </button>
        {showPreview && (
          <div className="mt-2 p-2.5 bg-white border border-slate-200 rounded-lg text-xs text-slate-700 space-y-2 max-h-48 overflow-y-auto">
            {isRevision && (
              <div className="flex items-center gap-1.5 pb-1 border-b border-slate-100">
                <button
                  type="button"
                  onClick={() => setPreviewMode('standard')}
                  className={`px-2 py-0.5 rounded text-[10px] font-bold ${previewMode === 'standard' ? 'bg-indigo-600 text-white' : 'bg-slate-100 text-slate-600 hover:bg-slate-200'}`}
                >
                  {offerFormatLabel} Format
                </button>
                <button
                  type="button"
                  onClick={() => setPreviewMode('comparison')}
                  className={`px-2 py-0.5 rounded text-[10px] font-bold ${previewMode === 'comparison' ? 'bg-amber-500 text-slate-950' : 'bg-slate-100 text-slate-600 hover:bg-slate-200'}`}
                >
                  With Comparison
                </button>
              </div>
            )}
            <p className="text-[11px]"><strong>Subject:</strong> Quotation {qtnNoStr} - Siddhi Kabel Corporation Pvt Ltd</p>
            <div className="p-2 bg-slate-50 rounded border border-slate-100 text-[10px] font-mono whitespace-pre-line text-slate-600">
              {previewMode === 'comparison' && isRevision
                ? `Dear Sir/Madam,\n\nWe are pleased to submit our Amended Offer (Rev ${diff.revisionNumber}):\n• Quotation Ref: ${qtnNoStr}\n• Initial Offer (Rev 0): ${formatInr(diff.initialGrandTotal)}\n• Amended Offer (Rev ${diff.revisionNumber}): ${formatInr(diff.finalGrandTotal)}\n• Net Price Variance: ${diff.grandTotalDelta < 0 ? '-' : '+'}${formatInr(diff.grandTotalDelta)}\n\n👇 View Quotation: ${offerUrl}\n📊 Net Price Comparison: ${comparisonUrl}`
                : `Dear Sir/Madam,\n\nWe are pleased to submit our offer:\n• Quotation Ref: ${qtnNoStr}\n• Quoted Amount${amountQualifier}: ${totalFormatted}\n\n👇 View Quotation: ${offerUrl}`}
            </div>
          </div>
        )}
      </div>

      {renderEmailHtmlContainer(false, standardContentRef)}
      {isRevision && renderEmailHtmlContainer(true, comparisonContentRef)}
    </div>
  );
};

interface ShareModalProps {
  isOpen: boolean;
  onClose: () => void;
  quotation: Quotation | null;
  salesPerson: SalesPerson | null;
  quotations: Quotation[];
  customerName: string;
}

export const ShareModal: React.FC<ShareModalProps> = ({
  isOpen,
  onClose,
  quotation,
  salesPerson,
  quotations,
  customerName,
}) => {
  const [copiedLink, setCopiedLink] = useState(false);
  const [selectedFormat, setSelectedFormat] = useState<'standard' | 'discounted' | 'withAirFreight' | 'comparison'>('standard');

  if (!isOpen || !quotation) return null;

  const isRevision = Boolean(quotation?.revisionNumber && quotation.revisionNumber > 0) || Boolean(quotation?.initialSnapshot);
  const diff = calculateQuotationDiff(quotation);
  const qtnNoStr = generateFormattedQuotationNumber(quotation, quotations);

  const selCode = buildSelectionQueryParam(quotation.details || []);
  const selQuery = selCode ? `&sel=${encodeURIComponent(selCode)}` : '';
  const publicBaseUrl = getPublicAppBaseUrl();
  const appUrl = `${publicBaseUrl}/?view_pdf=${quotation.id}&format=${selectedFormat}${selQuery}`;
  const comparisonUrl = `${publicBaseUrl}/?view_pdf=${quotation.id}&format=comparison${selQuery}`;
  const offerUrl = `${publicBaseUrl}/?view_pdf=${quotation.id}&format=${selectedFormat === 'comparison' ? 'standard' : selectedFormat}${selQuery}`;

  const { creatorName, creatorTitle } = resolveCreatorDetails(quotation, salesPerson);
  const totals = calculateQuotationTotals(quotation);
  const totalFormatted = formatInr(totals.grandTotal);

  let amountQualifier = '';
  if (totals.airFreightAmount > 0 && totals.gstAmount > 0) {
    amountQualifier = ' (Incl. Air Freight & GST)';
  } else if (totals.gstAmount > 0) {
    amountQualifier = ' (Incl. 18% GST)';
  } else if (totals.airFreightAmount > 0) {
    amountQualifier = ' (Incl. Air Freight)';
  }

  const handleCopyDirectLink = async () => {
    try {
      await navigator.clipboard.writeText(appUrl);
      setCopiedLink(true);
      setTimeout(() => setCopiedLink(false), 2000);
    } catch (e) {
      console.error('Failed to copy direct link', e);
    }
  };

  const handleWhatsAppShare = () => {
    let message = '';
    if (isRevision && selectedFormat === 'comparison') {
      message = `Dear Sir/Madam,

Greeting of the day.

We are pleased to submit our Amended Offer (Revision ${diff.revisionNumber}):
• QTN Ref: ${qtnNoStr}
• Initial Total (Rev 0): ${formatInr(diff.initialGrandTotal)}
• Revised Total (Rev ${diff.revisionNumber}): ${formatInr(diff.finalGrandTotal)}
• Net Price Variance: ${diff.grandTotalDelta < 0 ? '-' : '+'}${formatInr(diff.grandTotalDelta)} (${diff.percentageChange > 0 ? '+' : ''}${diff.percentageChange.toFixed(2)}%)

👇 *Click to View Revised Quotation:*
${offerUrl}

📊 *Click to View Revision Comparison:*
${comparisonUrl}

Looking forward to your favorable response.

Thanks & Regards,
${creatorName}
${creatorTitle}
SIDDHI KABEL CORPORATION PVT LTD`;
    } else {
      message = `Dear Sir/Madam,

Greeting of the day.

We would like to thank you for your enquiry. Herewith we are submitting the offer for your requirement:
• Quotation Ref: ${qtnNoStr}
• Quoted Amount${amountQualifier}: ${totalFormatted}

👇 *Please Click to View Quotation:*
${appUrl}

Looking forward to your favorable response.

Thanks & Regards,
${creatorName}
${creatorTitle}
SIDDHI KABEL CORPORATION PVT LTD`;
    }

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
    <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center z-50 p-3 sm:p-4">
      <div className="bg-white rounded-xl shadow-2xl w-full max-w-xl overflow-hidden flex flex-col border border-slate-200">
        {/* Header */}
        <div className="p-4 border-b border-slate-100 flex justify-between items-center bg-gradient-to-r from-slate-900 via-indigo-950 to-slate-900 text-white">
          <div>
            <div className="flex items-center gap-2">
              <h3 className="font-black text-white text-base tracking-wide">Share Quotation</h3>
              <span className="bg-indigo-500/40 border border-indigo-400/40 text-indigo-200 text-[10px] font-bold px-2 py-0.5 rounded">
                #{quotation.id}
              </span>
              {isRevision && (
                <span className="bg-amber-400 text-slate-950 font-black text-[10px] px-2 py-0.5 rounded uppercase">
                  Rev {diff.revisionNumber}
                </span>
              )}
            </div>
            <p className="text-xs text-slate-300 mt-0.5">
              {qtnNoStr} • {customerName || 'Customer'}
            </p>
          </div>
          <button
            onClick={onClose}
            className="text-slate-300 hover:text-white p-1 rounded-lg hover:bg-white/10 transition-colors"
          >
            <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
            </svg>
          </button>
        </div>

        <div className="p-4 sm:p-5 space-y-4 bg-slate-50/60 overflow-y-auto max-h-[75vh]">
          {/* Format Selector */}
          <div>
            <label className="text-[11px] font-black text-slate-600 uppercase tracking-wider block mb-2">
              1. Select Quotation Document Format
            </label>
            <div className="grid grid-cols-3 sm:grid-cols-4 gap-2">
              <button
                type="button"
                onClick={() => setSelectedFormat('standard')}
                className={`py-2 px-2 text-xs font-bold rounded-lg border transition-all text-center ${
                  selectedFormat === 'standard'
                    ? 'bg-indigo-600 border-indigo-600 text-white shadow-sm'
                    : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-100'
                }`}
              >
                Standard
              </button>
              <button
                type="button"
                onClick={() => setSelectedFormat('discounted')}
                className={`py-2 px-2 text-xs font-bold rounded-lg border transition-all text-center ${
                  selectedFormat === 'discounted'
                    ? 'bg-indigo-600 border-indigo-600 text-white shadow-sm'
                    : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-100'
                }`}
              >
                With Discount
              </button>
              <button
                type="button"
                onClick={() => setSelectedFormat('withAirFreight')}
                className={`py-2 px-2 text-xs font-bold rounded-lg border transition-all text-center ${
                  selectedFormat === 'withAirFreight'
                    ? 'bg-indigo-600 border-indigo-600 text-white shadow-sm'
                    : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-100'
                }`}
              >
                With Air Freight
              </button>
              {isRevision && (
                <button
                  type="button"
                  onClick={() => setSelectedFormat('comparison')}
                  className={`py-2 px-2 text-xs font-bold rounded-lg border transition-all text-center ${
                    selectedFormat === 'comparison'
                      ? 'bg-amber-500 border-amber-500 text-slate-950 font-black shadow-sm'
                      : 'bg-white border-amber-300 text-amber-900 hover:bg-amber-50'
                  }`}
                >
                  Comparison
                </button>
              )}
            </div>
          </div>

          {/* Quotation Link Callout Box */}
          <div className="bg-white p-3 rounded-lg border border-slate-200 shadow-xs space-y-2">
            <div className="flex items-center justify-between text-xs">
              <span className="font-bold text-slate-700">Online Link:</span>
              <span className="text-[11px] font-semibold text-indigo-700 bg-indigo-50 px-2 py-0.5 rounded">
                Total: {totalFormatted}
              </span>
            </div>
            <div className="flex items-center gap-2">
              <div className="text-[11px] font-mono text-slate-600 bg-slate-50 border border-slate-200 rounded px-2.5 py-1.5 flex-1 truncate select-all">
                {appUrl}
              </div>
              <button
                type="button"
                onClick={handleCopyDirectLink}
                className="bg-slate-100 hover:bg-slate-200 text-slate-700 border border-slate-300 px-2.5 py-1.5 rounded text-xs font-bold shrink-0 transition-colors"
                title="Copy direct quotation link"
              >
                {copiedLink ? '✓ Copied' : 'Copy Link'}
              </button>
            </div>
          </div>

          {/* Separate Standard Format vs With Comparison Email Drafts */}
          <QuotationEmailDraftBox
            quotation={quotation}
            salesPerson={salesPerson}
            quotations={quotations}
            customerName={customerName}
            selectedFormat={selectedFormat}
          />

          {/* WhatsApp Share Alternative */}
          <div className="flex items-center justify-between bg-white p-3 rounded-lg border border-slate-200">
            <div className="flex items-center gap-2">
              <svg className="w-4 h-4 text-emerald-600" fill="currentColor" viewBox="0 0 16 16">
                <path d="M13.601 2.326A7.854 7.854 0 0 0 7.994 0C3.627 0 .068 3.558.064 7.926c0 1.399.366 2.76 1.057 3.965L0 16l4.204-1.102a7.933 7.933 0 0 0 3.79.965h.004c4.368 0 7.926-3.558 7.93-7.93A7.898 7.898 0 0 0 13.6 2.326zM7.994 14.521a6.573 6.573 0 0 1-3.356-.92l-.24-.144-2.494.654.666-2.433-.156-.251a6.56 6.56 0 0 1-1.007-3.505c0-3.626 2.957-6.584 6.591-6.584a6.56 6.56 0 0 1 4.66 1.931 6.557 6.557 0 0 1 1.928 4.66c-.004 3.639-2.961 6.592-6.592 6.592zm3.615-4.934c-.197-.099-1.17-.578-1.353-.646-.182-.065-.315-.099-.445.099-.133.197-.513.646-.627.775-.114.133-.232.148-.43.05-.197-.1-.836-.308-1.592-.985-.59-.525-.985-1.175-1.103-1.372-.114-.198-.011-.304.088-.403.087-.088.197-.232.296-.346.1-.114.133-.198.198-.33.065-.134.034-.248-.015-.347-.05-.099-.445-1.076-.612-1.47-.16-.389-.323-.335-.445-.34-.114-.007-.247-.007-.38-.007a.729.729 0 0 0-.529.247c-.182.198-.691.677-.691 1.654 0 .977.71 1.916.81 2.049.098.133 1.394 2.132 3.383 2.992.47.205.84.326 1.129.418.475.152.904.129 1.246.08.38-.058 1.171-.48 1.338-.943.164-.464.164-.86.114-.943-.049-.084-.182-.133-.38-.232z"/>
              </svg>
              <span className="text-xs font-bold text-slate-700">Share via WhatsApp</span>
            </div>
            <button
              type="button"
              onClick={handleWhatsAppShare}
              className="px-3 py-1.5 bg-emerald-500 hover:bg-emerald-600 text-white text-xs font-bold rounded-md shadow-xs transition-colors flex items-center gap-1.5"
            >
              <span>Open WhatsApp</span>
            </button>
          </div>
        </div>

        {/* Modal Footer */}
        <div className="p-3 border-t border-slate-200 bg-white flex justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 text-xs font-bold text-slate-600 hover:bg-slate-100 rounded-lg transition-colors border border-slate-200"
          >
            Close
          </button>
        </div>
      </div>
    </div>
  );
};
