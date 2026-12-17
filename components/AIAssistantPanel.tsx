import React, { useState, useRef, useEffect, useMemo } from 'react';
import {
  checkOllamaStatus,
  extractRequirementsWithDetails,
  extractRequirementsFromImage,
  getOllamaConfig,
  saveOllamaConfig,
  type ExtractedRequirement,
  type OllamaStatus
} from '../utils/aiService';
import {
  matchProducts,
  searchLocalCatalogWithAI,
  type MatchResult,
  type CandidateMatch
} from '../utils/productMatcher';
import { parseEnquiryAttachmentFile, parseEnquiryBufferByName } from '../utils/attachmentParser';
import {
  connectGmailOAuth,
  connectOutlookOAuth,
  searchGmailEnquiries,
  searchOutlookEnquiries,
  downloadGmailAttachment,
  downloadOutlookAttachment,
  getActiveEmailSessionStatus,
  disconnectEmailSession,
  checkAccountEmailPermission,
  getOAuthClientConfig,
  saveOAuthClientConfig,
  type EmailEnquiryMessage,
  type EmailAttachmentMeta
} from '../utils/emailEnquiryService';
import { logQuotationActivity, getQuotationActivityLogs } from '../utils/activityLogger';
import { getPriceForDate } from '../utils/priceUtils';
import { generateFormattedQuotationNumber } from '../utils/quotationNumber';
import type { Product, QuotationItem, Quotation, Customer, User, QuotationActivityLog } from '../types';

export interface PrepareQuotationPayload {
  items: QuotationItem[];
  matchedProducts: Product[];
  customerId?: number | null;
  comments?: string;
}

export interface UpdateQuotationPayload {
  quotationId: number;
  mode: 'append' | 'replace';
  items: QuotationItem[];
  matchedProducts: Product[];
}

interface AIAssistantPanelProps {
  isOpen: boolean;
  onClose: () => void;
  currentUser: User;
  quotations?: Quotation[];
  customers?: Customer[];
  activeQuotationId?: number | null;
  onItemsExtracted?: (items: Partial<QuotationItem>[], matchedProducts: Product[]) => void;
  onPrepareQuotation?: (payload: PrepareQuotationPayload) => void;
  onUpdateExistingQuotation?: (payload: UpdateQuotationPayload) => void;
}

type AssistantTab = 'part-search' | 'gmail' | 'outlook' | 'upload' | 'logs' | 'settings';

interface EditableExtractedRow extends ExtractedRequirement {
  _rowId: string;
}

interface ReviewItemState {
  matchResult: MatchResult;
  selectedProduct: Product | null;
  qty: number;
  includeUnmatchedAsCustom: boolean;
  showAllAlternatives: boolean;
}

export const AIAssistantPanel: React.FC<AIAssistantPanelProps> = ({
  isOpen,
  onClose,
  currentUser,
  quotations = [],
  customers = [],
  activeQuotationId = null,
  onItemsExtracted,
  onPrepareQuotation,
  onUpdateExistingQuotation
}) => {
  const [activeTab, setActiveTab] = useState<AssistantTab>('part-search');
  const [ollamaStatus, setOllamaStatus] = useState<OllamaStatus | null>(null);
  const [ollamaEndpoint, setOllamaEndpoint] = useState(getOllamaConfig().endpoint);
  const [ollamaModel, setOllamaModel] = useState(getOllamaConfig().model);

  // Stage state: 'input' -> 'extracted' (Edit Part No/Desc/Qty) -> 'matched' (Match Products + Prepare/Update Quotation)
  const [workflowStage, setWorkflowStage] = useState<'input' | 'extracted' | 'matched'>('input');
  const [sourceLabel, setSourceLabel] = useState<'Ollama' | 'Local Parser' | 'Gmail' | 'Outlook' | 'PDF' | 'Excel' | 'Catalog' | 'Manual'>('Catalog');
  const [sourceText, setSourceText] = useState('');
  const [extractionEngineNote, setExtractionEngineNote] = useState<string | null>(null);
  const [extractedRows, setExtractedRows] = useState<EditableExtractedRow[]>([]);
  const [reviewItems, setReviewItems] = useState<ReviewItemState[]>([]);

  // Tab 1: Product Part Number Search
  const [partQuery, setPartQuery] = useState('');
  const [partQty, setPartQty] = useState(1);

  // Tab 2 & 3: Gmail & Outlook Enquiries
  const [gmailConnectedEmail, setGmailConnectedEmail] = useState<string | null>(null);
  const [outlookConnectedEmail, setOutlookConnectedEmail] = useState<string | null>(null);
  const [emailSearchQuery, setEmailSearchQuery] = useState('enquiry OR quotation OR cable OR lapp');
  const [emailResults, setEmailResults] = useState<EmailEnquiryMessage[]>([]);
  const [selectedEmail, setSelectedEmail] = useState<EmailEnquiryMessage | null>(null);

  // OAuth Config state
  const [googleClientId, setGoogleClientId] = useState(getOAuthClientConfig().googleClientId);
  const [outlookClientId, setOutlookClientId] = useState(getOAuthClientConfig().outlookClientId);
  const [outlookTenantId, setOutlookTenantId] = useState(getOAuthClientConfig().outlookTenantId);

  // Quotation Target State (Prepare New vs Update Existing)
  const [targetAction, setTargetAction] = useState<'new' | 'existing'>(
    activeQuotationId && activeQuotationId > 0 ? 'existing' : 'new'
  );
  const [selectedCustomerId, setSelectedCustomerId] = useState<number | ''>('');
  const [customerFilterTerm, setCustomerFilterTerm] = useState('');
  const [targetExistingId, setTargetExistingId] = useState<number | ''>(
    activeQuotationId && activeQuotationId > 0 ? activeQuotationId : ''
  );
  const [existingQuoteSearch, setExistingQuoteSearch] = useState('');
  const [updateMode, setUpdateMode] = useState<'append' | 'replace'>('append');

  // Activity Logs
  const [activityLogs, setActivityLogs] = useState<QuotationActivityLog[]>([]);

  const [isProcessing, setIsProcessing] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const attachmentInputRef = useRef<HTMLInputElement>(null);
  const imageInputRef = useRef<HTMLInputElement>(null);

  const gmailPerm = checkAccountEmailPermission(currentUser, 'gmail');
  const outlookPerm = checkAccountEmailPermission(currentUser, 'outlook');

  const refreshStatusAndLogs = async () => {
    const [oStatus, emailSessions, logs] = await Promise.all([
      checkOllamaStatus(),
      getActiveEmailSessionStatus(currentUser),
      getQuotationActivityLogs()
    ]);
    setOllamaStatus(oStatus);
    if (oStatus.connected && oStatus.selectedModel) {
      setOllamaModel(oStatus.selectedModel);
    }
    setGmailConnectedEmail(emailSessions.gmail ? (emailSessions.gmail.accountEmail || 'Connected') : null);
    setOutlookConnectedEmail(emailSessions.outlook ? (emailSessions.outlook.accountEmail || 'Connected') : null);
    setActivityLogs(logs);
  };

  useEffect(() => {
    if (!isOpen) return;
    refreshStatusAndLogs();
    if (activeQuotationId && activeQuotationId > 0) {
      setTargetAction('existing');
      setTargetExistingId(activeQuotationId);
    }
    const onLogged = () => {
      getQuotationActivityLogs().then(setActivityLogs);
    };
    window.addEventListener('quotation_activity_logged', onLogged);
    return () => window.removeEventListener('quotation_activity_logged', onLogged);
  }, [isOpen, activeQuotationId, currentUser?.name]);

  const filteredCustomers = useMemo(() => {
    const q = customerFilterTerm.trim().toLowerCase();
    if (!q) return customers.slice(0, 40);
    return customers.filter(c => c.name.toLowerCase().includes(q) || String(c.id).includes(q)).slice(0, 40);
  }, [customers, customerFilterTerm]);

  const filteredExistingQuotes = useMemo(() => {
    const q = existingQuoteSearch.trim().toLowerCase();
    const list = quotations || [];
    if (!q) return list.slice(0, 35);
    return list.filter(qt => {
      const custName = customers.find(c => c.id === qt.customerId)?.name || '';
      const qtnNo = generateFormattedQuotationNumber(qt, list);
      return (
        String(qt.id).includes(q) ||
        qtnNo.toLowerCase().includes(q) ||
        custName.toLowerCase().includes(q)
      );
    }).slice(0, 35);
  }, [quotations, customers, existingQuoteSearch]);

  if (!isOpen) return null;

  const getProductUnitPrice = (product: Product): { price: number; source: 'LP' | 'SP' } => {
    const todayStr = new Date().toISOString().split('T')[0];
    const activePrice = getPriceForDate(product, todayStr) || product.prices?.[product.prices.length - 1] || { lp: 0, sp: 0 };
    const price = activePrice.lp > 0 ? activePrice.lp : (activePrice.sp || 0);
    const source: 'LP' | 'SP' = activePrice.lp > 0 ? 'LP' : 'SP';
    return { price, source };
  };

  // 1. PRODUCT PART NUMBER SEARCH
  const handleProductPartSearch = async () => {
    if (!partQuery.trim()) return;
    setIsProcessing(true);
    setError(null);
    setStatusMessage(null);
    try {
      const res = await searchLocalCatalogWithAI(partQuery.trim(), true);
      const top = res.candidates[0];
      const topPartUpper = (top?.product.partNo || '').trim().toUpperCase();
      const qCleanUpper = partQuery.trim().replace(/\s+/g, '').toUpperCase();
      const isExactDirect = Boolean(top && topPartUpper === qCleanUpper);
      const isExact4546 = Boolean(top && /^(45|46)/.test(qCleanUpper) && !/U\d{3}$/.test(qCleanUpper) && topPartUpper === `${qCleanUpper}U100`);
      const isExact00 = Boolean(top && qCleanUpper.length > 0 && qCleanUpper.length < 5 && topPartUpper === `00${qCleanUpper}`);
      const second = res.candidates[1];
      const lead = top && second ? top.confidence - second.confidence : 100;
      const isConfidentSingle = Boolean(top && top.confidence >= 90 && lead >= 15 && !res.parsedSpecs.isShielded);
      const autoSelected = (isExactDirect || isExact4546 || isExact00 || isConfidentSingle) ? top.product : null;

      const syntheticMatch: MatchResult = {
        extractedPartNo: res.parsedSpecs.partNoTokens[0] || undefined,
        originalDescription: partQuery.trim(),
        matchedProduct: autoSelected,
        requestedQuantity: partQty || 1,
        status: res.status,
        confidence: top?.confidence || 0,
        matchReasons: top?.matchReasons || [],
        alternatives: res.candidates,
        appliedRules: res.appliedRules,
        shieldedFallbackNote: res.shieldedFallbackNote
      };

      setSourceLabel('Catalog');
      setReviewItems([{
        matchResult: syntheticMatch,
        selectedProduct: autoSelected,
        qty: partQty || 1,
        includeUnmatchedAsCustom: false,
        showAllAlternatives: !autoSelected
      }]);
      setWorkflowStage('matched');

      await logQuotationActivity(currentUser, {
        action: 'product_search',
        source: ollamaStatus?.connected ? 'Ollama' : 'Catalog',
        summary: `Part No Search "${partQuery.trim()}" → ${res.candidates.length} local match(es) (${res.status})`
      });
    } catch (e: any) {
      setError(e?.message || 'Local catalog search failed.');
    } finally {
      setIsProcessing(false);
    }
  };

  // 2 & 3. GMAIL / OUTLOOK OAUTH & ENQUIRY SEARCH
  const handleConnectEmail = async (provider: 'gmail' | 'outlook') => {
    setError(null);
    setIsProcessing(true);
    try {
      if (provider === 'gmail') {
        const tok = await connectGmailOAuth(currentUser, googleClientId);
        setGmailConnectedEmail(tok.accountEmail || 'Connected');
        setStatusMessage(`Authorized Gmail (${tok.accountEmail || 'read-only'}). Token encrypted in session.`);
      } else {
        const tok = await connectOutlookOAuth(currentUser, outlookClientId, outlookTenantId);
        setOutlookConnectedEmail(tok.accountEmail || 'Connected');
        setStatusMessage(`Authorized Outlook (${tok.accountEmail || 'read-only'}). Token encrypted in session.`);
      }
    } catch (e: any) {
      setError(e?.message || `Failed to authorize ${provider}.`);
    } finally {
      setIsProcessing(false);
    }
  };

  const handleDisconnectEmail = async (provider: 'gmail' | 'outlook') => {
    await disconnectEmailSession(currentUser, provider);
    if (provider === 'gmail') setGmailConnectedEmail(null);
    else setOutlookConnectedEmail(null);
    setEmailResults([]);
    setSelectedEmail(null);
    setStatusMessage(`Disconnected & purged encrypted ${provider} token.`);
  };

  const handleSearchEmails = async (provider: 'gmail' | 'outlook') => {
    setError(null);
    setIsProcessing(true);
    setSelectedEmail(null);
    try {
      const msgs = provider === 'gmail'
        ? await searchGmailEnquiries(currentUser, emailSearchQuery, 15)
        : await searchOutlookEnquiries(currentUser, emailSearchQuery, 15);
      setEmailResults(msgs);
      if (msgs.length === 0) {
        setStatusMessage(`No ${provider} enquiries matched "${emailSearchQuery}".`);
      } else {
        setStatusMessage(`Found ${msgs.length} ${provider} enquiry email(s). Select one to extract.`);
      }
    } catch (e: any) {
      setError(e?.message || `Failed to search ${provider} enquiries.`);
    } finally {
      setIsProcessing(false);
    }
  };

  const handleExtractFromEmail = async (email: EmailEnquiryMessage, attachment?: EmailAttachmentMeta) => {
    setError(null);
    setIsProcessing(true);
    try {
      let textToExtract = `Subject: ${email.subject}\nFrom: ${email.from}\n\n${email.bodyText}`;
      let src: 'Gmail' | 'Outlook' = email.provider === 'gmail' ? 'Gmail' : 'Outlook';

      if (attachment) {
        const buffer = email.provider === 'gmail'
          ? await downloadGmailAttachment(currentUser, email.id, attachment.id)
          : await downloadOutlookAttachment(currentUser, email.id, attachment.id);
        const parsedAtt = await parseEnquiryBufferByName(buffer, attachment.fileName, attachment.mimeType);
        textToExtract = `Attachment: ${attachment.fileName}\nEmail Subject: ${email.subject}\n\n${parsedAtt.extractedText}`;
      }

      setSourceLabel(src);
      setSourceText(textToExtract);
      await runExtractionPipeline(textToExtract, src);
    } catch (e: any) {
      setError(e?.message || 'Failed to read email/attachment.');
    } finally {
      setIsProcessing(false);
    }
  };

  // 4. UPLOAD PDF / EXCEL / TEXT ENQUIRY
  const handleUploadAttachment = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setIsProcessing(true);
    setError(null);
    try {
      const parsed = await parseEnquiryAttachmentFile(file);
      const src: 'PDF' | 'Excel' | 'Manual' = parsed.fileType === 'pdf' ? 'PDF' : (parsed.fileType === 'excel' ? 'Excel' : 'Manual');
      setSourceLabel(src);
      setSourceText(parsed.extractedText);

      await logQuotationActivity(currentUser, {
        action: 'attachment_upload',
        source: src,
        summary: `Parsed local ${parsed.fileType.toUpperCase()} "${file.name}" (${parsed.pageCountOrSheets} page/sheet)`
      });

      await runExtractionPipeline(parsed.extractedText, src);
    } catch (err: any) {
      setError(err?.message || 'Failed to parse PDF / Excel attachment.');
    } finally {
      setIsProcessing(false);
      if (attachmentInputRef.current) attachmentInputRef.current.value = '';
    }
  };

  const handleImageUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setIsProcessing(true);
    setError(null);
    try {
      const items = await extractRequirementsFromImage(file);
      setSourceLabel('Ollama');
      setExtractionEngineNote('Extracted locally via Ollama Vision model.');
      setExtractedRows(items.map((it, idx) => ({ ...it, _rowId: `${Date.now()}_${idx}` })));
      setWorkflowStage('extracted');
    } catch (err: any) {
      setError(err?.message || 'Local Ollama vision extraction failed.');
    } finally {
      setIsProcessing(false);
      if (imageInputRef.current) imageInputRef.current.value = '';
    }
  };

  // 5. EXTRACT ENQUIRY DETAILS (Siddhi AI Extraction Engine via Local Ollama)
  const runExtractionPipeline = async (rawText: string, src: typeof sourceLabel = 'Ollama') => {
    if (!rawText.trim()) {
      setError('No enquiry text found to extract.');
      return;
    }
    setIsProcessing(true);
    setError(null);
    try {
      const res = await extractRequirementsWithDetails(rawText, ollamaModel);
      setExtractedRows(res.items.map((it, idx) => ({ ...it, _rowId: `${Date.now()}_${idx}` })));
      setExtractionEngineNote(
        res.engineUsed === 'Ollama'
          ? `Extracted locally via Ollama (${res.modelUsed}) — 0 bytes sent to external AI.`
          : (res.notice || 'Extracted via built-in offline browser parser (0 bytes sent externally).')
      );
      setWorkflowStage('extracted');

      await logQuotationActivity(currentUser, {
        action: 'ai_extract',
        source: res.engineUsed === 'Ollama' ? 'Ollama' : src,
        itemCount: res.items.length,
        summary: `Extracted ${res.items.length} requirement row(s) using ${res.engineUsed}${res.modelUsed ? ` (${res.modelUsed})` : ''}`
      });
    } catch (e: any) {
      setError(e?.message || 'Enquiry extraction failed.');
    } finally {
      setIsProcessing(false);
    }
  };

  // 6. MATCH PRODUCTS (Existing Siddhi Product Database Only)
  const handleRunMatchProducts = async () => {
    const validRows = extractedRows.filter(r => r.partNo?.trim() || r.description?.trim());
    if (validRows.length === 0) {
      setError('Please keep at least one row with Part No or Description.');
      return;
    }
    setIsProcessing(true);
    setError(null);
    try {
      const matched = await matchProducts(validRows);
      setReviewItems(
        matched.map((m, idx) => ({
          matchResult: m,
          selectedProduct: m.matchedProduct, // NEVER auto-assumes uncertain Part Nos
          qty: Number(validRows[idx]?.quantity) || m.requestedQuantity || 1,
          includeUnmatchedAsCustom: false,
          showAllAlternatives: m.status === 'ambiguous' || m.status === 'uncertain'
        }))
      );
      setWorkflowStage('matched');

      const autoCount = matched.filter(m => Boolean(m.matchedProduct)).length;
      await logQuotationActivity(currentUser, {
        action: 'product_match',
        source: sourceLabel,
        itemCount: matched.length,
        summary: `Matched ${matched.length} item(s) against Siddhi Product Database (${autoCount} exact/confident, ${matched.length - autoCount} need user selection)`
      });
    } catch (e: any) {
      setError(e?.message || 'Failed to match products against local database.');
    } finally {
      setIsProcessing(false);
    }
  };

  const handleSelectCandidate = (itemIdx: number, product: Product) => {
    setReviewItems(prev =>
      prev.map((rv, idx) =>
        idx === itemIdx ? { ...rv, selectedProduct: product, includeUnmatchedAsCustom: false } : rv
      )
    );
  };

  const handleToggleCustomFallback = (itemIdx: number) => {
    setReviewItems(prev =>
      prev.map((rv, idx) =>
        idx === itemIdx ? { ...rv, selectedProduct: null, includeUnmatchedAsCustom: !rv.includeUnmatchedAsCustom } : rv
      )
    );
  };

  const buildQuotationItemsFromReview = (): { items: QuotationItem[]; matchedProducts: Product[] } => {
    const matchedProducts: Product[] = [];
    const items: QuotationItem[] = [];

    for (const rv of reviewItems) {
      if (rv.selectedProduct) {
        const p = rv.selectedProduct;
        matchedProducts.push(p);
        const { price, source } = getProductUnitPrice(p);
        items.push({
          productId: p.id,
          partNo: p.partNo,
          description: p.description,
          moq: rv.qty || 1,
          req: rv.qty || 1,
          price,
          priceSource: source,
          discount: 0,
          stockStatus: 'Ex-Stock',
          uom: p.uom || 'M',
          airFreight: false,
          airFreightDetails: { weightPerMtr: p.weight || 0, airFreightLeadTime: '' },
          imageUrl: p.imageUrl || ''
        });
      } else if (rv.includeUnmatchedAsCustom) {
        items.push({
          productId: 0,
          partNo: rv.matchResult.extractedPartNo || '',
          description: rv.matchResult.originalDescription,
          moq: rv.qty || 1,
          req: rv.qty || 1,
          price: 0,
          priceSource: 'LP',
          discount: 0,
          stockStatus: 'Ex-Stock',
          uom: 'M',
          airFreight: false,
          airFreightDetails: { weightPerMtr: 0, airFreightLeadTime: '' }
        });
      }
    }

    return { items, matchedProducts };
  };

  // 7 & 8. PREPARE QUOTATION OR UPDATE EXISTING QUOTATION (NEVER AUTO-SENDS!)
  const handleApplyToQuotation = async () => {
    const { items, matchedProducts } = buildQuotationItemsFromReview();
    if (items.length === 0) {
      setError('Please select at least one matching product from alternatives before preparing/updating the quotation.');
      return;
    }

    if (targetAction === 'existing') {
      const qId = Number(targetExistingId);
      if (!qId) {
        setError('Please select which existing Quotation to update.');
        return;
      }
      await logQuotationActivity(currentUser, {
        action: 'update_quotation',
        source: sourceLabel,
        quotationId: qId,
        itemCount: items.length,
        summary: `Staged ${items.length} matched item(s) (${updateMode}) into Quotation #${qId} for user approval (not auto-sent)`
      });

      if (onUpdateExistingQuotation) {
        onUpdateExistingQuotation({ quotationId: qId, mode: updateMode, items, matchedProducts });
      } else if (onItemsExtracted) {
        onItemsExtracted(items, matchedProducts);
      }
      onClose();
      return;
    }

    // Prepare New Quotation Draft
    await logQuotationActivity(currentUser, {
      action: 'prepare_quotation',
      source: sourceLabel,
      itemCount: items.length,
      summary: `Prepared new quotation draft with ${items.length} matched item(s) for user review (not auto-sent)`
    });

    if (onPrepareQuotation) {
      onPrepareQuotation({
        items,
        matchedProducts,
        customerId: selectedCustomerId ? Number(selectedCustomerId) : null,
        comments: selectedEmail ? `Prepared from ${selectedEmail.provider.toUpperCase()} enquiry: ${selectedEmail.subject}` : undefined
      });
    } else if (onItemsExtracted) {
      onItemsExtracted(items, matchedProducts);
    }
    onClose();
  };

  const unresolvedCount = reviewItems.filter(
    rv => !rv.selectedProduct && !rv.includeUnmatchedAsCustom && rv.matchResult.alternatives.length > 0
  ).length;
  const readyCount = reviewItems.filter(rv => Boolean(rv.selectedProduct) || rv.includeUnmatchedAsCustom).length;

  const getConfidenceBadgeStyle = (conf: number) => {
    if (conf >= 80) return 'bg-emerald-100 text-emerald-800 border-emerald-300';
    if (conf >= 50) return 'bg-amber-100 text-amber-800 border-amber-300';
    return 'bg-rose-100 text-rose-800 border-rose-300';
  };

  return (
    <div className="fixed inset-y-0 right-0 w-full sm:w-[600px] lg:w-[680px] bg-white shadow-2xl border-l border-indigo-200 z-50 flex flex-col font-sans">
      {/* Header */}
      <div className="bg-gradient-to-r from-slate-900 via-indigo-950 to-slate-900 p-4 flex justify-between items-center shadow-md shrink-0">
        <div>
          <h2 className="text-white font-bold flex items-center gap-2 text-sm">
            <svg className="w-4 h-4 text-amber-400" fill="currentColor" viewBox="0 0 20 20">
              <path d="M11.3 1.046A1 1 0 0112 2v5h4a1 1 0 01.82 1.573l-7 10A1 1 0 018 18v-5H4a1 1 0 01-.82-1.573l7-10a1 1 0 011.12-.38z" />
            </svg>
            Siddhi AI Enquiry &amp; Part Assistant
          </h2>
          <div className="flex flex-wrap items-center gap-1.5 mt-1">
            <span className={`text-[10px] font-bold px-2 py-0.5 rounded border ${
              ollamaStatus?.connected
                ? 'bg-emerald-500/20 text-emerald-200 border-emerald-400/40'
                : 'bg-amber-500/20 text-amber-200 border-amber-400/40'
            }`}>
              {ollamaStatus?.connected
                ? `🟢 Local Ollama: ${ollamaModel}`
                : '🟠 Offline Local Parser (Ollama unreachable)'}
            </span>
            <span className="text-[10px] font-semibold bg-white/10 text-indigo-100 border border-white/15 px-2 py-0.5 rounded">
              🔒 Zero External AI APIs • Local DB Only
            </span>
          </div>
        </div>
        <button onClick={onClose} className="text-white hover:text-indigo-200 p-1">
          <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" /></svg>
        </button>
      </div>

      {/* Top Function Navigation (All 8 AI Assistant Functions + Logs/Settings) */}
      <div className="flex overflow-x-auto border-b border-slate-200 bg-slate-50 px-2 pt-2 gap-1 shrink-0 text-[11px] font-bold">
        {[
          { id: 'part-search', label: '🔍 Part No Search' },
          { id: 'gmail', label: '📧 Gmail Enquiries' },
          { id: 'outlook', label: '📨 Outlook Enquiries' },
          { id: 'upload', label: '📄 PDF / Excel / Text' },
          { id: 'logs', label: `📋 Activity Logs (${activityLogs.length})` },
          { id: 'settings', label: '⚙️ Ollama & OAuth' }
        ].map(t => (
          <button
            key={t.id}
            type="button"
            onClick={() => {
              setActiveTab(t.id as AssistantTab);
              setError(null);
              if (t.id === 'logs' || t.id === 'settings') refreshStatusAndLogs();
            }}
            className={`px-2.5 py-2 rounded-t-lg border-b-2 whitespace-nowrap transition-colors ${
              activeTab === t.id
                ? 'border-indigo-600 text-indigo-700 bg-white'
                : 'border-transparent text-slate-600 hover:text-slate-900'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {/* Scrollable Body */}
      <div className="flex-1 overflow-y-auto p-4 space-y-3">
        {error && (
          <div className="text-xs text-rose-800 bg-rose-50 p-2.5 rounded-lg border border-rose-200 font-medium">
            {error}
          </div>
        )}
        {statusMessage && (
          <div className="text-xs text-emerald-800 bg-emerald-50 p-2.5 rounded-lg border border-emerald-200 font-medium">
            {statusMessage}
          </div>
        )}

        {/* === WORKFLOW STAGE 2: EXTRACT ENQUIRY DETAILS (Editable Part No / Desc / Qty) === */}
        {workflowStage === 'extracted' && activeTab !== 'logs' && activeTab !== 'settings' && (
          <div className="space-y-3">
            <div className="flex items-center justify-between bg-indigo-50 border border-indigo-200 p-2.5 rounded-lg">
              <div>
                <p className="text-xs font-bold text-indigo-950">Step 1: Extracted Enquiry Details ({extractedRows.length} items)</p>
                {extractionEngineNote && <p className="text-[11px] text-indigo-700">{extractionEngineNote}</p>}
              </div>
              <button
                type="button"
                onClick={() => setWorkflowStage('input')}
                className="text-xs font-semibold text-indigo-700 hover:underline shrink-0 ml-2"
              >
                ← Back
              </button>
            </div>

            <div className="border border-slate-200 rounded-xl overflow-hidden">
              <table className="min-w-full divide-y divide-slate-200 text-xs">
                <thead className="bg-slate-100 text-slate-700 font-bold">
                  <tr>
                    <th className="px-2 py-2 text-left w-32">Part No</th>
                    <th className="px-2 py-2 text-left">Description / Specs</th>
                    <th className="px-2 py-2 text-center w-20">Req Qty</th>
                    <th className="px-2 py-2 w-8"></th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 bg-white">
                  {extractedRows.map((row, idx) => (
                    <tr key={row._rowId}>
                      <td className="p-1.5">
                        <input
                          type="text"
                          value={row.partNo || ''}
                          onChange={e => setExtractedRows(prev => prev.map((r, i) => i === idx ? { ...r, partNo: e.target.value } : r))}
                          placeholder="(auto-match)"
                          className="w-full px-2 py-1 border border-slate-200 rounded font-mono text-xs"
                        />
                      </td>
                      <td className="p-1.5">
                        <input
                          type="text"
                          value={row.description}
                          onChange={e => setExtractedRows(prev => prev.map((r, i) => i === idx ? { ...r, description: e.target.value } : r))}
                          className="w-full px-2 py-1 border border-slate-200 rounded text-xs"
                        />
                      </td>
                      <td className="p-1.5">
                        <input
                          type="number"
                          min={1}
                          value={row.quantity || 1}
                          onChange={e => setExtractedRows(prev => prev.map((r, i) => i === idx ? { ...r, quantity: Math.max(1, parseFloat(e.target.value) || 1) } : r))}
                          className="w-full px-1.5 py-1 border border-slate-200 rounded text-center text-xs"
                        />
                      </td>
                      <td className="p-1.5 text-center">
                        <button
                          type="button"
                          onClick={() => setExtractedRows(prev => prev.filter((_, i) => i !== idx))}
                          className="text-rose-500 hover:text-rose-700 font-bold"
                          title="Remove row"
                        >
                          &times;
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="flex items-center justify-between gap-2">
              <button
                type="button"
                onClick={() => setExtractedRows(prev => [...prev, { _rowId: String(Date.now()), partNo: '', description: '', quantity: 1 }])}
                className="px-3 py-1.5 text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg"
              >
                + Add Row
              </button>
              <button
                type="button"
                onClick={handleRunMatchProducts}
                disabled={isProcessing || extractedRows.length === 0}
                className="px-4 py-2 text-xs font-bold text-white bg-indigo-600 hover:bg-indigo-700 rounded-lg shadow-xs disabled:opacity-50"
              >
                {isProcessing ? 'Matching Siddhi DB...' : 'Match Products (Approved Local Catalog) →'}
              </button>
            </div>
          </div>
        )}

        {/* === WORKFLOW STAGE 3: MATCH PRODUCTS & PREPARE / UPDATE QUOTATION === */}
        {workflowStage === 'matched' && activeTab !== 'logs' && activeTab !== 'settings' && (
          <div className="space-y-3">
            <div className="flex items-center justify-between bg-indigo-50 border border-indigo-200 p-2.5 rounded-lg">
              <div>
                <p className="text-xs font-bold text-indigo-950">
                  Step 2: Local Product Matching ({reviewItems.length} item{reviewItems.length > 1 ? 's' : ''})
                </p>
                <p className="text-[11px] text-indigo-700">
                  {unresolvedCount > 0
                    ? `⚠️ ${unresolvedCount} uncertain/multiple match item(s) require your selection below.`
                    : 'All matched items verified against approved Siddhi Product Database.'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setWorkflowStage(extractedRows.length > 0 ? 'extracted' : 'input')}
                className="text-xs font-semibold text-indigo-700 hover:underline shrink-0 ml-2"
              >
                ← Back
              </button>
            </div>

            {reviewItems.map((rv, itemIdx) => {
              const m = rv.matchResult;
              const isVerified = m.status === 'exact' || m.status === 'confident';
              const topAlt = m.alternatives[0];

              return (
                <div
                  key={itemIdx}
                  className={`border rounded-xl p-3 shadow-xs ${
                    rv.selectedProduct
                      ? 'border-emerald-300 bg-emerald-50/30'
                      : m.alternatives.length > 0
                      ? 'border-amber-300 bg-amber-50/30'
                      : 'border-rose-200 bg-rose-50/20'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2 mb-2">
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-slate-800 text-white">#{itemIdx + 1}</span>
                        {m.extractedPartNo && (
                          <span className="text-[11px] font-mono font-bold text-indigo-900 bg-indigo-100 px-1.5 py-0.5 rounded">
                            Input Part: {m.extractedPartNo}
                          </span>
                        )}
                        <label className="text-[11px] text-slate-600 flex items-center gap-1">
                          Qty:
                          <input
                            type="number"
                            min={1}
                            value={rv.qty}
                            onChange={e => setReviewItems(prev => prev.map((x, idx) => idx === itemIdx ? { ...x, qty: Math.max(1, parseFloat(e.target.value) || 1) } : x))}
                            className="w-16 px-1.5 py-0.5 border border-slate-300 rounded text-xs bg-white font-semibold"
                          />
                        </label>
                      </div>
                      <p className="text-xs font-semibold text-slate-900 mt-1 break-words">{m.originalDescription}</p>
                    </div>
                    {rv.selectedProduct ? (
                      <span className="shrink-0 text-[10px] font-bold px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 border border-emerald-300">
                        ✓ {isVerified ? `Verified (${m.confidence}%)` : 'Selected'}
                      </span>
                    ) : m.alternatives.length > 0 ? (
                      <span className="shrink-0 text-[10px] font-bold px-2 py-0.5 rounded-full bg-amber-100 text-amber-900 border border-amber-300">
                        ⚠️ Select Product
                      </span>
                    ) : (
                      <span className="shrink-0 text-[10px] font-bold px-2 py-0.5 rounded-full bg-rose-100 text-rose-800 border border-rose-300">
                        Not in DB
                      </span>
                    )}
                  </div>

                  {(m.appliedRules.length > 0 || m.shieldedFallbackNote) && (
                    <div className="mb-2 space-y-1">
                      {m.appliedRules.length > 0 && (
                        <div className="flex flex-wrap gap-1">
                          {m.appliedRules.map((rule, rIdx) => (
                            <span key={rIdx} className="text-[10px] bg-blue-50 text-blue-800 border border-blue-200 px-1.5 py-0.5 rounded">{rule}</span>
                          ))}
                        </div>
                      )}
                      {m.shieldedFallbackNote && (
                        <div className="text-[11px] bg-amber-100 text-amber-950 border border-amber-300 px-2 py-1 rounded font-medium">
                          ⚡ {m.shieldedFallbackNote}
                        </div>
                      )}
                    </div>
                  )}

                  {rv.selectedProduct && !rv.showAllAlternatives && (
                    <div className="bg-white border border-emerald-200 rounded-lg p-2 flex items-center justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span className="font-mono font-bold text-xs text-slate-900">{rv.selectedProduct.partNo}</span>
                          {topAlt && (
                            <span className={`text-[10px] font-bold px-1.5 rounded border ${getConfidenceBadgeStyle(topAlt.confidence)}`}>
                              {topAlt.confidence}% {topAlt.confidenceLevel}
                            </span>
                          )}
                          <span className="text-[11px] font-bold text-slate-800 font-mono">
                            ₹{getProductUnitPrice(rv.selectedProduct).price.toFixed(2)} ({getProductUnitPrice(rv.selectedProduct).source})
                          </span>
                        </div>
                        <p className="text-[11px] text-slate-700 truncate">{rv.selectedProduct.description}</p>
                        {m.matchReasons.length > 0 && <p className="text-[10px] text-emerald-700">{m.matchReasons.join(' • ')}</p>}
                      </div>
                      {m.alternatives.length > 1 && (
                        <button
                          type="button"
                          onClick={() => setReviewItems(prev => prev.map((x, idx) => idx === itemIdx ? { ...x, showAllAlternatives: true } : x))}
                          className="text-[10px] font-bold text-indigo-700 hover:underline shrink-0"
                        >
                          See {m.alternatives.length} options
                        </button>
                      )}
                    </div>
                  )}

                  {(rv.showAllAlternatives || (!rv.selectedProduct && m.alternatives.length > 0)) && (
                    <div className="space-y-1.5 mt-1 max-h-52 overflow-y-auto pr-1">
                      {m.alternatives.map((cand: CandidateMatch) => {
                        const isChosen = rv.selectedProduct?.id === cand.product.id && rv.selectedProduct?.partNo === cand.product.partNo;
                        const { price, source } = getProductUnitPrice(cand.product);
                        return (
                          <button
                            key={`${cand.product.id}_${cand.product.partNo}`}
                            type="button"
                            onClick={() => handleSelectCandidate(itemIdx, cand.product)}
                            className={`w-full text-left p-2 rounded-lg border transition-all flex items-start justify-between gap-2 ${
                              isChosen ? 'bg-indigo-50 border-indigo-500 ring-1 ring-indigo-500' : 'bg-white border-slate-200 hover:border-indigo-300'
                            }`}
                          >
                            <div className="min-w-0 flex-1">
                              <div className="flex items-center gap-1.5 flex-wrap">
                                <input type="radio" checked={isChosen} readOnly className="text-indigo-600" />
                                <span className="font-mono font-bold text-xs text-slate-900">{cand.product.partNo}</span>
                                <span className={`text-[10px] font-bold px-1.5 rounded border ${getConfidenceBadgeStyle(cand.confidence)}`}>
                                  {cand.confidence}% ({cand.confidenceLevel})
                                </span>
                              </div>
                              <p className="text-[11px] text-slate-700 mt-0.5 break-words">{cand.product.description}</p>
                              <div className="flex flex-wrap gap-1 mt-1">
                                {cand.matchReasons.map((reason, rIdx) => (
                                  <span key={rIdx} className="text-[9px] bg-slate-100 text-slate-700 px-1.5 py-0.5 rounded border border-slate-200">{reason}</span>
                                ))}
                              </div>
                            </div>
                            <div className="text-right shrink-0">
                              <div className="text-xs font-bold text-slate-900 font-mono">{price > 0 ? `₹${price.toFixed(2)}` : 'No Price'}</div>
                              <div className="text-[10px] text-slate-500">{source} / {cand.product.uom || 'M'}</div>
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  )}

                  {!isVerified && (
                    <div className="mt-2 pt-1.5 border-t border-slate-200/70">
                      <label className="flex items-center gap-1.5 text-[11px] text-slate-600 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={rv.includeUnmatchedAsCustom}
                          onChange={() => handleToggleCustomFallback(itemIdx)}
                          className="rounded text-indigo-600"
                        />
                        <span>Add as unlinked description (never assume uncertain Part No)</span>
                      </label>
                    </div>
                  )}
                </div>
              );
            })}

            {/* Prepare Quotation OR Update Existing Quotation Target Selector */}
            <div className="bg-slate-50 border border-slate-200 rounded-xl p-3 space-y-2.5">
              <p className="text-xs font-extrabold text-slate-800 uppercase tracking-wide">
                Step 3: Populate Existing Quotation Management (User Approval Required — Never Auto-Sent)
              </p>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setTargetAction('new')}
                  className={`py-2 px-3 rounded-lg text-xs font-bold border transition-all ${
                    targetAction === 'new' ? 'bg-indigo-600 text-white border-indigo-600' : 'bg-white text-slate-700 border-slate-300'
                  }`}
                >
                  ➕ Prepare New Quotation
                </button>
                <button
                  type="button"
                  onClick={() => setTargetAction('existing')}
                  className={`py-2 px-3 rounded-lg text-xs font-bold border transition-all ${
                    targetAction === 'existing' ? 'bg-indigo-600 text-white border-indigo-600' : 'bg-white text-slate-700 border-slate-300'
                  }`}
                >
                  ✏️ Update Existing Quotation
                </button>
              </div>

              {targetAction === 'new' && customers.length > 0 && !onItemsExtracted && (
                <div className="space-y-1.5">
                  <input
                    type="text"
                    value={customerFilterTerm}
                    onChange={e => setCustomerFilterTerm(e.target.value)}
                    placeholder="Filter customer name (optional)..."
                    className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
                  />
                  <select
                    value={selectedCustomerId}
                    onChange={e => setSelectedCustomerId(e.target.value ? Number(e.target.value) : '')}
                    className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
                  >
                    <option value="">Select Customer in Draft Form (optional)...</option>
                    {filteredCustomers.map(c => (
                      <option key={c.id} value={c.id}>{c.name} ({c.city || 'No city'})</option>
                    ))}
                  </select>
                </div>
              )}

              {targetAction === 'existing' && (
                <div className="space-y-2">
                  <input
                    type="text"
                    value={existingQuoteSearch}
                    onChange={e => setExistingQuoteSearch(e.target.value)}
                    placeholder="Search existing quote by ID, QTN No, or Customer..."
                    className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
                  />
                  <select
                    value={targetExistingId}
                    onChange={e => setTargetExistingId(e.target.value ? Number(e.target.value) : '')}
                    className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
                  >
                    <option value="">Select Existing Quotation to Update...</option>
                    {filteredExistingQuotes.map(qt => {
                      const custName = customers.find(c => c.id === qt.customerId)?.name || 'Unknown';
                      const qtnNo = generateFormattedQuotationNumber(qt, quotations);
                      return (
                        <option key={qt.id} value={qt.id}>
                          #{qt.id} | {qtnNo} | {custName} ({qt.quotationDate})
                        </option>
                      );
                    })}
                  </select>
                  <div className="flex items-center gap-4 text-xs">
                    <label className="flex items-center gap-1.5 cursor-pointer">
                      <input type="radio" checked={updateMode === 'append'} onChange={() => setUpdateMode('append')} />
                      <span>Append new items to existing quote</span>
                    </label>
                    <label className="flex items-center gap-1.5 cursor-pointer">
                      <input type="radio" checked={updateMode === 'replace'} onChange={() => setUpdateMode('replace')} />
                      <span>Replace items (captures Revision)</span>
                    </label>
                  </div>
                </div>
              )}
            </div>
          </div>
        )}

        {/* === STAGE 1 INPUTS BY TAB === */}
        {workflowStage === 'input' && activeTab === 'part-search' && (
          <div className="space-y-3">
            <div className="text-xs text-slate-600 bg-indigo-50/70 p-3 rounded-xl border border-indigo-100 space-y-1">
              <p className="font-bold text-indigo-950">Siddhi Local Product Catalog Search</p>
              <ul className="list-disc pl-4 space-y-0.5 text-[11px]">
                <li>Incomplete Part No (<code>451004</code>, <code>8701</code> &rarr; <code>008701</code>, <code>45/46</code> &rarr; <code>U100</code>)</li>
                <li>Misspellings (<code>Olfex Clasic 4g0.75</code>, <code>Uniplys 1x70</code>)</li>
                <li>Shielded cables (checks <code>LIYCY</code> first, suggests <code>110 CY</code> if size unavailable)</li>
                <li>Technical specs &amp; series matching strictly from approved local records</li>
              </ul>
            </div>
            <textarea
              className="w-full h-24 text-xs p-2.5 border border-slate-300 rounded-xl focus:border-indigo-500 focus:ring-1 focus:ring-indigo-500 outline-none"
              placeholder="e.g. Olfex shielded 4 core 6 sqmm&#10;or 4510043&#10;or 1520"
              value={partQuery}
              onChange={e => setPartQuery(e.target.value)}
              onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); handleProductPartSearch(); } }}
            />
            <div className="flex items-center gap-2">
              <label className="text-xs font-semibold text-slate-700">Qty:</label>
              <input
                type="number"
                min={1}
                value={partQty}
                onChange={e => setPartQty(Math.max(1, parseInt(e.target.value, 10) || 1))}
                className="w-20 text-xs px-2 py-2 border border-slate-300 rounded-xl"
              />
              <button
                type="button"
                onClick={handleProductPartSearch}
                disabled={isProcessing || !partQuery.trim()}
                className="flex-1 bg-indigo-600 text-white text-xs font-bold py-2 px-4 rounded-xl hover:bg-indigo-700 disabled:opacity-50"
              >
                {isProcessing ? 'Searching Local DB...' : 'Search Approved Local Database'}
              </button>
            </div>
          </div>
        )}

        {workflowStage === 'input' && (activeTab === 'gmail' || activeTab === 'outlook') && (
          <div className="space-y-3">
            {(() => {
              const isGmail = activeTab === 'gmail';
              const perm = isGmail ? gmailPerm : outlookPerm;
              const connected = isGmail ? gmailConnectedEmail : outlookConnectedEmail;

              if (!perm.allowed) {
                return (
                  <div className="p-4 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-800 font-semibold">
                    🔒 {perm.reason}
                  </div>
                );
              }

              return (
                <>
                  <div className="flex items-center justify-between p-3 rounded-xl bg-slate-50 border border-slate-200">
                    <div>
                      <p className="text-xs font-bold text-slate-900">
                        {isGmail ? 'Gmail Authorized OAuth (Read-Only)' : 'Outlook / M365 Authorized OAuth PKCE (Read-Only)'}
                      </p>
                      <p className="text-[11px] text-slate-600">
                        {connected ? `✅ Connected: ${connected} (AES-GCM encrypted session token)` : 'Not connected. Authorize read-only inbox access to search customer enquiries.'}
                      </p>
                    </div>
                    {connected ? (
                      <button
                        type="button"
                        onClick={() => handleDisconnectEmail(activeTab)}
                        className="px-3 py-1.5 text-xs font-bold text-rose-700 bg-rose-50 border border-rose-200 rounded-lg hover:bg-rose-100"
                      >
                        Disconnect
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => handleConnectEmail(activeTab)}
                        disabled={isProcessing}
                        className="px-3 py-1.5 text-xs font-bold text-white bg-indigo-600 rounded-lg hover:bg-indigo-700 disabled:opacity-50"
                      >
                        Authorize {isGmail ? 'Gmail' : 'Outlook'}
                      </button>
                    )}
                  </div>

                  {connected && (
                    <div className="flex gap-2">
                      <input
                        type="text"
                        value={emailSearchQuery}
                        onChange={e => setEmailSearchQuery(e.target.value)}
                        onKeyDown={e => { if (e.key === 'Enter') handleSearchEmails(activeTab); }}
                        placeholder="Search customer enquiries (e.g. RFQ, cable, customer name)..."
                        className="flex-1 px-3 py-2 text-xs border border-slate-300 rounded-xl"
                      />
                      <button
                        type="button"
                        onClick={() => handleSearchEmails(activeTab)}
                        disabled={isProcessing}
                        className="px-4 py-2 text-xs font-bold text-white bg-indigo-600 hover:bg-indigo-700 rounded-xl disabled:opacity-50"
                      >
                        {isProcessing ? 'Searching...' : 'Search Inbox'}
                      </button>
                    </div>
                  )}

                  {emailResults.length > 0 && (
                    <div className="space-y-2 max-h-96 overflow-y-auto pr-1">
                      {emailResults.map(msg => (
                        <div key={msg.id} className="border border-slate-200 rounded-xl p-3 bg-white space-y-2 shadow-2xs">
                          <div className="flex items-start justify-between gap-2">
                            <div className="min-w-0">
                              <p className="text-xs font-bold text-slate-900 truncate">{msg.subject}</p>
                              <p className="text-[11px] text-slate-600 truncate">{msg.from} • {msg.date}</p>
                            </div>
                            <button
                              type="button"
                              onClick={() => handleExtractFromEmail(msg)}
                              disabled={isProcessing}
                              className="px-2.5 py-1 text-[11px] font-bold bg-indigo-600 text-white rounded-lg hover:bg-indigo-700 shrink-0"
                            >
                              Extract Body
                            </button>
                          </div>
                          <p className="text-[11px] text-slate-700 line-clamp-2">{msg.snippet}</p>
                          {msg.attachments.length > 0 && (
                            <div className="flex flex-wrap gap-1.5 pt-1 border-t border-slate-100">
                              {msg.attachments.map(att => (
                                <button
                                  key={att.id}
                                  type="button"
                                  onClick={() => handleExtractFromEmail(msg, att)}
                                  disabled={isProcessing}
                                  className="inline-flex items-center gap-1 px-2 py-1 text-[10px] font-bold bg-amber-50 text-amber-900 border border-amber-200 rounded-md hover:bg-amber-100"
                                >
                                  📎 {att.fileName} (Extract locally)
                                </button>
                              ))}
                            </div>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </>
              );
            })()}
          </div>
        )}

        {workflowStage === 'input' && activeTab === 'upload' && (
          <div className="space-y-3">
            <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 space-y-2">
              <label className="block text-xs font-bold text-slate-800">
                Upload PDF / Excel / CSV Enquiry (Parsed 100% Locally in Browser)
              </label>
              <input
                type="file"
                accept=".pdf,.xlsx,.xls,.csv,.txt,.eml"
                ref={attachmentInputRef}
                onChange={handleUploadAttachment}
                disabled={isProcessing}
                className="text-xs text-slate-700 file:mr-2 file:py-1.5 file:px-3 file:rounded-lg file:border-0 file:text-xs file:font-bold file:bg-indigo-600 file:text-white hover:file:bg-indigo-700 cursor-pointer"
              />
            </div>

            <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 space-y-2">
              <label className="block text-xs font-bold text-slate-800">
                Or Paste Customer Enquiry Text / BOM Table:
              </label>
              <textarea
                className="w-full h-32 text-xs p-2.5 border border-slate-300 rounded-lg bg-white"
                placeholder="Paste customer email / BOQ lines here..."
                value={sourceText}
                onChange={e => setSourceText(e.target.value)}
              />
              <button
                type="button"
                onClick={() => runExtractionPipeline(sourceText, 'Ollama')}
                disabled={isProcessing || !sourceText.trim()}
                className="w-full bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold py-2 rounded-lg disabled:opacity-50"
              >
                {isProcessing ? 'Running Siddhi AI Extraction Engine (Local Ollama)...' : 'Extract Enquiry Details (Local Ollama AI)'}
              </button>
            </div>

            <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 space-y-1.5">
              <label className="block text-xs font-bold text-slate-800">
                Or Upload Image Screenshot (Requires local Ollama Vision model, e.g. llava):
              </label>
              <input
                type="file"
                accept="image/*"
                ref={imageInputRef}
                onChange={handleImageUpload}
                disabled={isProcessing}
                className="text-xs text-slate-600 file:mr-2 file:py-1 file:px-2.5 file:rounded file:border-0 file:text-xs file:font-bold file:bg-slate-200 file:text-slate-800 cursor-pointer"
              />
            </div>
          </div>
        )}

        {/* === ACTIVITY LOGS TAB === */}
        {activeTab === 'logs' && (
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <p className="text-xs font-bold text-slate-800">Quotation &amp; AI Activity Audit Log</p>
              <button type="button" onClick={refreshStatusAndLogs} className="text-xs text-indigo-600 font-semibold hover:underline">Refresh</button>
            </div>
            {activityLogs.length === 0 ? (
              <p className="text-xs text-slate-500 py-8 text-center">No activity logged yet.</p>
            ) : (
              <div className="space-y-1.5 max-h-[65vh] overflow-y-auto pr-1">
                {activityLogs.map(log => (
                  <div key={log.id} className="border border-slate-200 rounded-lg p-2.5 text-xs bg-slate-50/70">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-bold text-slate-900">{log.action.replace(/_/g, ' ').toUpperCase()}</span>
                      <span className="text-[10px] text-slate-500">{new Date(log.timestamp).toLocaleString()}</span>
                    </div>
                    <p className="text-[11px] text-slate-700 mt-0.5">{log.summary}</p>
                    <div className="flex items-center gap-2 mt-1 text-[10px] text-slate-500">
                      <span>User: <strong>{log.userName}</strong> ({log.userRole})</span>
                      <span>Source: <strong>{log.source}</strong></span>
                      {log.quotationId ? <span>Quote: <strong>#{log.quotationId}</strong></span> : null}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* === OLLAMA & OAUTH SETTINGS TAB === */}
        {activeTab === 'settings' && (
          <div className="space-y-4">
            {/* Local Ollama Config */}
            <div className="p-3 rounded-xl border border-slate-200 bg-slate-50 space-y-2">
              <div className="flex items-center justify-between">
                <h3 className="text-xs font-extrabold text-slate-900 uppercase">Local Ollama AI Configuration</h3>
                <button type="button" onClick={refreshStatusAndLogs} className="text-xs text-indigo-600 font-bold hover:underline">Test Connection</button>
              </div>
              <p className="text-[11px] text-slate-600">
                Status: {ollamaStatus?.connected ? `🟢 Connected (${ollamaStatus.models.length} local models installed)` : `🔴 ${ollamaStatus?.error || 'Offline'}`}
              </p>
              {ollamaStatus?.corsBlocked && (
                <div className="text-[11px] bg-amber-50 border border-amber-300 text-amber-950 p-2 rounded">
                  To allow this browser origin to call your local Ollama, run in PowerShell and restart Ollama:<br />
                  <code className="block mt-1 font-mono bg-white p-1 rounded border">setx OLLAMA_ORIGINS &quot;https://offer-managment.vercel.app,http://localhost:*&quot;</code>
                </div>
              )}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <div>
                  <label className="block text-[11px] font-bold text-slate-700">Local Ollama Endpoint</label>
                  <input
                    type="text"
                    value={ollamaEndpoint}
                    onChange={e => setOllamaEndpoint(e.target.value)}
                    className="w-full mt-1 px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white font-mono"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-slate-700">Local Model</label>
                  {ollamaStatus?.models && ollamaStatus.models.length > 0 ? (
                    <select
                      value={ollamaModel}
                      onChange={e => setOllamaModel(e.target.value)}
                      className="w-full mt-1 px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
                    >
                      {ollamaStatus.models.map(m => <option key={m} value={m}>{m}</option>)}
                    </select>
                  ) : (
                    <input
                      type="text"
                      value={ollamaModel}
                      onChange={e => setOllamaModel(e.target.value)}
                      className="w-full mt-1 px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white font-mono"
                    />
                  )}
                </div>
              </div>
              <button
                type="button"
                onClick={() => {
                  saveOllamaConfig({ endpoint: ollamaEndpoint, model: ollamaModel });
                  refreshStatusAndLogs();
                  setStatusMessage('Saved local Ollama settings.');
                }}
                className="px-3 py-1.5 text-xs font-bold bg-indigo-600 text-white rounded-lg hover:bg-indigo-700"
              >
                Save Ollama Settings
              </button>
            </div>

            {/* OAuth Client IDs (Admin configurable) */}
            <div className="p-3 rounded-xl border border-slate-200 bg-slate-50 space-y-2">
              <h3 className="text-xs font-extrabold text-slate-900 uppercase">Authorized Email OAuth Settings (Read-Only)</h3>
              <p className="text-[11px] text-slate-600">
                Tokens are AES-GCM encrypted in your browser session only. Outlook redirect URI: <code className="bg-white px-1 rounded border">{window.location.origin}/?oauth_callback=outlook</code>
              </p>
              <div className="space-y-2">
                <div>
                  <label className="block text-[11px] font-bold text-slate-700">Google OAuth Client ID (Gmail)</label>
                  <input
                    type="text"
                    value={googleClientId}
                    onChange={e => setGoogleClientId(e.target.value)}
                    placeholder="xxxx.apps.googleusercontent.com"
                    className="w-full mt-1 px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white font-mono"
                    disabled={currentUser.role !== 'Admin'}
                  />
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <div>
                    <label className="block text-[11px] font-bold text-slate-700">Microsoft Azure Client ID (Outlook)</label>
                    <input
                      type="text"
                      value={outlookClientId}
                      onChange={e => setOutlookClientId(e.target.value)}
                      placeholder="Azure App Client UUID"
                      className="w-full mt-1 px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white font-mono"
                      disabled={currentUser.role !== 'Admin'}
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-bold text-slate-700">Outlook Tenant ID</label>
                    <input
                      type="text"
                      value={outlookTenantId}
                      onChange={e => setOutlookTenantId(e.target.value)}
                      placeholder="common"
                      className="w-full mt-1 px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white font-mono"
                      disabled={currentUser.role !== 'Admin'}
                    />
                  </div>
                </div>
                {currentUser.role === 'Admin' && (
                  <button
                    type="button"
                    onClick={() => {
                      saveOAuthClientConfig({ googleClientId, outlookClientId, outlookTenantId });
                      setStatusMessage('Saved OAuth Client ID configuration.');
                    }}
                    className="px-3 py-1.5 text-xs font-bold bg-indigo-600 text-white rounded-lg hover:bg-indigo-700"
                  >
                    Save OAuth Client IDs
                  </button>
                )}
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Footer for Stage 3: Prepare / Update Quotation (Strict Approval Gate) */}
      {workflowStage === 'matched' && activeTab !== 'logs' && activeTab !== 'settings' && (
        <div className="p-3 border-t border-slate-200 bg-slate-50 flex items-center justify-between gap-2 shrink-0">
          <div className="text-[11px] text-slate-600">
            <span className="font-bold text-slate-900">{readyCount}</span> of {reviewItems.length} item(s) ready
            {unresolvedCount > 0 && <span className="text-amber-700 font-semibold"> • {unresolvedCount} need selection</span>}
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setWorkflowStage('input')}
              className="px-3 py-1.5 text-xs font-semibold text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-100"
            >
              Reset
            </button>
            <button
              type="button"
              onClick={handleApplyToQuotation}
              disabled={readyCount === 0}
              className="px-4 py-1.5 text-xs font-bold text-white bg-indigo-600 hover:bg-indigo-700 rounded-lg disabled:opacity-50 shadow-xs"
            >
              {targetAction === 'existing' ? 'Stage Update in Quotation →' : 'Prepare Quotation Draft →'}
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
