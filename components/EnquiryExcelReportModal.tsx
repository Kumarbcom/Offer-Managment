import React, { useMemo, useState } from 'react';
import type { Customer, Quotation, QuotationStatus, SalesPerson, User } from '../types';
import { QUOTATION_STATUSES } from '../constants';
import { generateFormattedQuotationNumber } from '../utils/quotationNumber';
import { isQuotationItemActive } from '../utils/alternateParts';

interface EnquiryExcelReportModalProps {
    isOpen: boolean;
    onClose: () => void;
    quotations: Quotation[] | null;
    customers?: Customer[] | null;
    customerMap: Map<number, string>;
    salesPersons: SalesPerson[] | null;
    currentUser: User;
}

interface MatchedLineRow {
    quotationId: number;
    quotationNo: string;
    date: string; // YYYY-MM-DD
    displayDate: string;
    customerId: number | null;
    customerName: string;
    salesPersonId: number | null;
    salesPersonName: string;
    status: QuotationStatus;
    partNo: string;
    description: string;
    moq: number;
    req: number;
    effectiveQty: number;
    uom: string;
    listPrice: number;
    discountPct: number;
    netUnitPrice: number;
    amount: number;
    stockStatus: string;
    isActive: boolean;
}

interface PartSummaryRow {
    partNo: string;
    description: string;
    enquiriesCount: number;
    uniqueCustomersCount: number;
    totalMoq: number;
    totalReq: number;
    totalValue: number;
    customersList: string;
}

interface CustomerSummaryRow {
    customerKey: string;
    customerName: string;
    enquiriesCount: number;
    itemsQuoted: number;
    totalValue: number;
    poReceivedCount: number;
    openPendingCount: number;
}

const formatCurrency = (value: number) =>
    `₹${value.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

const formatNumber = (value: number) =>
    value.toLocaleString('en-IN', { maximumFractionDigits: 2 });

const formatDateShort = (dateStr: string) => {
    if (!dateStr) return '—';
    const d = new Date(dateStr);
    if (isNaN(d.getTime())) return dateStr;
    return d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
};

const PREVIEW_LIMIT = 250;

export const EnquiryExcelReportModal: React.FC<EnquiryExcelReportModalProps> = ({
    isOpen,
    onClose,
    quotations,
    customers,
    customerMap,
    salesPersons,
    currentUser,
}) => {
    const [activeTab, setActiveTab] = useState<'part' | 'customer' | 'detail'>('part');
    const [partNoFilter, setPartNoFilter] = useState('');
    const [descriptionFilter, setDescriptionFilter] = useState('');
    const [customerFilter, setCustomerFilter] = useState('');
    const [dateFrom, setDateFrom] = useState('');
    const [dateTo, setDateTo] = useState('');
    const [selectedSalesPersonId, setSelectedSalesPersonId] = useState<string>('all');
    const [selectedStatus, setSelectedStatus] = useState<string>('all');
    const [isExporting, setIsExporting] = useState(false);

    const isSalesPersonRole = currentUser.role === 'Sales Person';
    const lockedSalesPersonId = useMemo(() => {
        if (!isSalesPersonRole) return null;
        return salesPersons?.find(sp => sp.name.trim().toLowerCase() === currentUser.name.trim().toLowerCase())?.id ?? null;
    }, [isSalesPersonRole, salesPersons, currentUser.name]);

    const salesPersonMap = useMemo(() => {
        const map = new Map<number, string>();
        (salesPersons || []).forEach(sp => map.set(sp.id, sp.name));
        return map;
    }, [salesPersons]);

    const customerOptions = useMemo(() => {
        const names = new Set<string>();
        if (customers) {
            customers.forEach(c => {
                if (c.name) names.add(c.name);
            });
        }
        customerMap.forEach(name => {
            if (name) names.add(name);
        });
        return Array.from(names).sort((a, b) => a.localeCompare(b));
    }, [customers, customerMap]);

    const matchedLines = useMemo<MatchedLineRow[]>(() => {
        if (!isOpen || !quotations || quotations.length === 0) return [];

        const pTerm = partNoFilter.trim().toLowerCase();
        const dTerm = descriptionFilter.trim().toLowerCase();
        const cTerm = customerFilter.trim().toLowerCase();
        const spFilterNum = selectedSalesPersonId !== 'all' ? Number(selectedSalesPersonId) : null;

        const rows: MatchedLineRow[] = [];

        for (const q of quotations) {
            // Role scoping for Sales Person
            if (isSalesPersonRole) {
                if (lockedSalesPersonId === null || q.salesPersonId !== lockedSalesPersonId) continue;
            } else if (spFilterNum !== null && q.salesPersonId !== spFilterNum) {
                continue;
            }

            if (selectedStatus !== 'all' && q.status !== selectedStatus) continue;

            const qDate = (q.quotationDate || '').slice(0, 10);
            if (dateFrom && qDate && qDate < dateFrom) continue;
            if (dateTo && qDate && qDate > dateTo) continue;

            const customerName =
                (q.customerId !== null ? customerMap.get(q.customerId) : undefined) ||
                'Unknown Customer';
            if (cTerm && !customerName.toLowerCase().includes(cTerm)) continue;

            const details = Array.isArray(q.details) ? q.details : [];
            if (details.length === 0) continue;

            const quotationNo = generateFormattedQuotationNumber(q);
            const salesPersonName =
                (q.salesPersonId !== null ? salesPersonMap.get(q.salesPersonId) : undefined) ||
                'Unassigned';
            const displayDate = formatDateShort(q.quotationDate);

            for (const item of details) {
                if (!item) continue;
                const partNo = String(item.partNo || '').trim();
                const description = String(item.description || '').trim();

                if (pTerm && !partNo.toLowerCase().includes(pTerm)) continue;
                if (dTerm && !description.toLowerCase().includes(dTerm)) continue;

                const moq = Number(item.moq) || 0;
                const req = Number(item.req) || 0;
                const effectiveQty = moq > 0 ? moq : req;
                const listPrice = Number(item.price) || 0;
                const discountPct = parseFloat(String(item.discount)) || 0;
                const netUnitPrice = listPrice * (1 - discountPct / 100);
                const amount = netUnitPrice * effectiveQty;
                const isActive = isQuotationItemActive(item);

                rows.push({
                    quotationId: q.id,
                    quotationNo,
                    date: qDate,
                    displayDate,
                    customerId: q.customerId ?? null,
                    customerName,
                    salesPersonId: q.salesPersonId ?? null,
                    salesPersonName,
                    status: q.status,
                    partNo: partNo || '—',
                    description: description || '—',
                    moq,
                    req,
                    effectiveQty,
                    uom: item.uom || '',
                    listPrice,
                    discountPct,
                    netUnitPrice,
                    amount,
                    stockStatus: item.stockStatus || '',
                    isActive,
                });
            }
        }

        // Sort newest date first, then quotation ID desc
        rows.sort((a, b) => {
            if (a.date !== b.date) return b.date.localeCompare(a.date);
            return b.quotationId - a.quotationId;
        });

        return rows;
    }, [
        isOpen,
        quotations,
        partNoFilter,
        descriptionFilter,
        customerFilter,
        dateFrom,
        dateTo,
        selectedSalesPersonId,
        selectedStatus,
        isSalesPersonRole,
        lockedSalesPersonId,
        customerMap,
        salesPersonMap,
    ]);

    const { partSummary, customerSummary, kpis } = useMemo(() => {
        const uniqueQuotations = new Set<number>();
        const uniqueCustomers = new Set<string>();
        let totalMoq = 0;
        let totalValue = 0;

        const partMap = new Map<
            string,
            {
                partNo: string;
                description: string;
                quotationIds: Set<number>;
                customers: Set<string>;
                totalMoq: number;
                totalReq: number;
                totalValue: number;
            }
        >();

        const custMap = new Map<
            string,
            {
                customerName: string;
                quotationIds: Set<number>;
                poQuotationIds: Set<number>;
                openQuotationIds: Set<number>;
                itemsQuoted: number;
                totalValue: number;
            }
        >();

        for (const row of matchedLines) {
            uniqueQuotations.add(row.quotationId);
            uniqueCustomers.add(row.customerName);

            if (row.isActive) {
                totalMoq += row.moq > 0 ? row.moq : row.req;
                totalValue += row.amount;
            }

            // Part-wise aggregation
            const partKey = row.partNo.toLowerCase();
            let pEntry = partMap.get(partKey);
            if (!pEntry) {
                pEntry = {
                    partNo: row.partNo,
                    description: row.description,
                    quotationIds: new Set<number>(),
                    customers: new Set<string>(),
                    totalMoq: 0,
                    totalReq: 0,
                    totalValue: 0,
                };
                partMap.set(partKey, pEntry);
            } else if ((!pEntry.description || pEntry.description === '—') && row.description && row.description !== '—') {
                pEntry.description = row.description;
            }
            pEntry.quotationIds.add(row.quotationId);
            pEntry.customers.add(row.customerName);
            if (row.isActive) {
                pEntry.totalMoq += row.moq;
                pEntry.totalReq += row.req;
                pEntry.totalValue += row.amount;
            }

            // Customer-wise aggregation
            const custKey = row.customerName.toLowerCase();
            let cEntry = custMap.get(custKey);
            if (!cEntry) {
                cEntry = {
                    customerName: row.customerName,
                    quotationIds: new Set<number>(),
                    poQuotationIds: new Set<number>(),
                    openQuotationIds: new Set<number>(),
                    itemsQuoted: 0,
                    totalValue: 0,
                };
                custMap.set(custKey, cEntry);
            }
            cEntry.quotationIds.add(row.quotationId);
            cEntry.itemsQuoted += 1;
            if (row.isActive) {
                cEntry.totalValue += row.amount;
            }
            if (row.status === 'PO received' || row.status === 'Partial PO Received') {
                cEntry.poQuotationIds.add(row.quotationId);
            } else if (row.status === 'Open' || row.status === 'Under Review' || row.status === 'Need Amendment') {
                cEntry.openQuotationIds.add(row.quotationId);
            }
        }

        const partSummaryList: PartSummaryRow[] = Array.from(partMap.values())
            .map(entry => ({
                partNo: entry.partNo,
                description: entry.description,
                enquiriesCount: entry.quotationIds.size,
                uniqueCustomersCount: entry.customers.size,
                totalMoq: entry.totalMoq,
                totalReq: entry.totalReq,
                totalValue: entry.totalValue,
                customersList: Array.from(entry.customers).sort((a, b) => a.localeCompare(b)).join(', '),
            }))
            .sort((a, b) => b.enquiriesCount - a.enquiriesCount || b.totalValue - a.totalValue);

        const customerSummaryList: CustomerSummaryRow[] = Array.from(custMap.entries())
            .map(([key, entry]) => ({
                customerKey: key,
                customerName: entry.customerName,
                enquiriesCount: entry.quotationIds.size,
                itemsQuoted: entry.itemsQuoted,
                totalValue: entry.totalValue,
                poReceivedCount: entry.poQuotationIds.size,
                openPendingCount: entry.openQuotationIds.size,
            }))
            .sort((a, b) => b.enquiriesCount - a.enquiriesCount || b.totalValue - a.totalValue);

        return {
            partSummary: partSummaryList,
            customerSummary: customerSummaryList,
            kpis: {
                enquiriesCount: uniqueQuotations.size,
                lineItemsCount: matchedLines.length,
                uniqueCustomersCount: uniqueCustomers.size,
                totalMoq,
                totalValue,
            },
        };
    }, [matchedLines]);

    const hasActiveFilters = Boolean(
        partNoFilter.trim() ||
        descriptionFilter.trim() ||
        customerFilter.trim() ||
        dateFrom ||
        dateTo ||
        (!isSalesPersonRole && selectedSalesPersonId !== 'all') ||
        selectedStatus !== 'all'
    );

    const handleClearFilters = () => {
        setPartNoFilter('');
        setDescriptionFilter('');
        setCustomerFilter('');
        setDateFrom('');
        setDateTo('');
        if (!isSalesPersonRole) setSelectedSalesPersonId('all');
        setSelectedStatus('all');
    };

    const handleDownloadExcel = async () => {
        if (matchedLines.length === 0 || isExporting) return;
        setIsExporting(true);

        try {
            const ExcelJSModule = await import('exceljs');
            const ExcelJS = ExcelJSModule.default || ExcelJSModule;
            const fileSaverModule = await import('file-saver');
            const saveAs = fileSaverModule.saveAs || (fileSaverModule as any).default;

            const workbook = new ExcelJS.Workbook();
            workbook.creator = currentUser.name || 'Siddhi Kabel Offer Management';
            workbook.created = new Date();

            const filterParts: string[] = [];
            if (partNoFilter.trim()) filterParts.push(`Part No: "${partNoFilter.trim()}"`);
            if (descriptionFilter.trim()) filterParts.push(`Description: "${descriptionFilter.trim()}"`);
            if (customerFilter.trim()) filterParts.push(`Customer: "${customerFilter.trim()}"`);
            if (dateFrom || dateTo) filterParts.push(`Date: ${dateFrom || 'Start'} to ${dateTo || 'Today'}`);
            if (isSalesPersonRole) {
                filterParts.push(`Sales Person: ${currentUser.name}`);
            } else if (selectedSalesPersonId !== 'all') {
                filterParts.push(`Sales Person: ${salesPersonMap.get(Number(selectedSalesPersonId)) || selectedSalesPersonId}`);
            }
            if (selectedStatus !== 'all') filterParts.push(`Status: ${selectedStatus}`);
            const filterSummary = filterParts.length > 0 ? filterParts.join(' | ') : 'All Enquiries (No Filters)';

            const generatedAt = new Date().toLocaleString('en-IN', {
                day: '2-digit',
                month: 'short',
                year: 'numeric',
                hour: '2-digit',
                minute: '2-digit',
            });

            const headerFill = {
                type: 'pattern' as const,
                pattern: 'solid' as const,
                fgColor: { argb: 'FF1E1B4B' }, // Deep indigo
            };
            const titleFill = {
                type: 'pattern' as const,
                pattern: 'solid' as const,
                fgColor: { argb: 'FFE0E7FF' }, // Soft indigo tint
            };
            const totalFill = {
                type: 'pattern' as const,
                pattern: 'solid' as const,
                fgColor: { argb: 'FFF1F5F9' },
            };
            const thinBorder = {
                top: { style: 'thin' as const, color: { argb: 'FFCBD5E1' } },
                left: { style: 'thin' as const, color: { argb: 'FFCBD5E1' } },
                bottom: { style: 'thin' as const, color: { argb: 'FFCBD5E1' } },
                right: { style: 'thin' as const, color: { argb: 'FFCBD5E1' } },
            };

            const styleBanner = (ws: any, colCount: number, title: string) => {
                const lastColLetter = ws.getColumn(colCount).letter;
                ws.mergeCells(`A1:${lastColLetter}1`);
                const titleCell = ws.getCell('A1');
                titleCell.value = `Siddhi Kabel — ${title}`;
                titleCell.font = { bold: true, size: 14, color: { argb: 'FF1E1B4B' } };
                titleCell.fill = titleFill;
                titleCell.alignment = { vertical: 'middle', horizontal: 'left', indent: 1 };
                ws.getRow(1).height = 28;

                ws.mergeCells(`A2:${lastColLetter}2`);
                const metaCell = ws.getCell('A2');
                metaCell.value = `Filters: ${filterSummary}   •   Generated: ${generatedAt}   •   Total Enquiries: ${kpis.enquiriesCount}   •   Matched Lines: ${kpis.lineItemsCount}`;
                metaCell.font = { italic: true, size: 10, color: { argb: 'FF475569' } };
                metaCell.alignment = { vertical: 'middle', horizontal: 'left', indent: 1 };
                ws.getRow(2).height = 20;
            };

            const styleHeaderRow = (row: any) => {
                row.height = 24;
                row.eachCell((cell: any) => {
                    cell.font = { bold: true, color: { argb: 'FFFFFFFF' }, size: 10 };
                    cell.fill = headerFill;
                    cell.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
                    cell.border = thinBorder;
                });
            };

            // ───────────────────────────────────────────────────────────────
            // Sheet 1: Part-Wise Summary
            // ───────────────────────────────────────────────────────────────
            const wsPart = workbook.addWorksheet('Part-Wise Summary');
            wsPart.columns = [
                { key: 'partNo', width: 20 },
                { key: 'description', width: 42 },
                { key: 'enquiriesCount', width: 18 },
                { key: 'uniqueCustomersCount', width: 18 },
                { key: 'totalMoq', width: 16 },
                { key: 'totalReq', width: 16 },
                { key: 'totalValue', width: 20 },
                { key: 'customersList', width: 48 },
            ];
            styleBanner(wsPart, 8, 'Part-Wise Enquiry Summary');

            const partHeaderRow = wsPart.getRow(4);
            partHeaderRow.values = [
                'Part No',
                'Description',
                'Enquiries Received',
                'Unique Customers',
                'Total MOQ',
                'Total REQ',
                'Total Value (₹)',
                'Customers',
            ];
            styleHeaderRow(partHeaderRow);

            const partDataStart = 5;
            partSummary.forEach((p, idx) => {
                const r = wsPart.getRow(partDataStart + idx);
                r.values = [
                    p.partNo,
                    p.description,
                    p.enquiriesCount,
                    p.uniqueCustomersCount,
                    p.totalMoq,
                    p.totalReq,
                    p.totalValue,
                    p.customersList,
                ];
                r.eachCell((cell: any, colNumber: number) => {
                    cell.border = thinBorder;
                    cell.font = { size: 10 };
                    cell.alignment = {
                        vertical: 'middle',
                        horizontal: colNumber >= 3 && colNumber <= 7 ? 'right' : 'left',
                        wrapText: colNumber === 2 || colNumber === 8,
                    };
                });
                r.getCell(3).numFmt = '#,##0';
                r.getCell(4).numFmt = '#,##0';
                r.getCell(5).numFmt = '#,##0.00';
                r.getCell(6).numFmt = '#,##0.00';
                r.getCell(7).numFmt = '#,##0.00';
            });

            const partDataEnd = partDataStart + partSummary.length - 1;
            const partTotalRow = wsPart.getRow(partDataEnd + 1);
            partTotalRow.values = [
                'TOTAL',
                `${partSummary.length} Unique Part(s)`,
                { formula: `SUBTOTAL(109,C${partDataStart}:C${partDataEnd})`, result: partSummary.reduce((s, x) => s + x.enquiriesCount, 0) },
                { formula: `SUBTOTAL(109,D${partDataStart}:D${partDataEnd})`, result: partSummary.reduce((s, x) => s + x.uniqueCustomersCount, 0) },
                { formula: `SUBTOTAL(109,E${partDataStart}:E${partDataEnd})`, result: partSummary.reduce((s, x) => s + x.totalMoq, 0) },
                { formula: `SUBTOTAL(109,F${partDataStart}:F${partDataEnd})`, result: partSummary.reduce((s, x) => s + x.totalReq, 0) },
                { formula: `SUBTOTAL(109,G${partDataStart}:G${partDataEnd})`, result: partSummary.reduce((s, x) => s + x.totalValue, 0) },
                `Distinct Enquiries: ${kpis.enquiriesCount}`,
            ];
            partTotalRow.height = 22;
            partTotalRow.eachCell((cell: any, colNumber: number) => {
                cell.font = { bold: true, size: 10, color: { argb: 'FF0F172A' } };
                cell.fill = totalFill;
                cell.border = thinBorder;
                cell.alignment = {
                    vertical: 'middle',
                    horizontal: colNumber >= 3 && colNumber <= 7 ? 'right' : 'left',
                };
            });
            partTotalRow.getCell(3).numFmt = '#,##0';
            partTotalRow.getCell(4).numFmt = '#,##0';
            partTotalRow.getCell(5).numFmt = '#,##0.00';
            partTotalRow.getCell(6).numFmt = '#,##0.00';
            partTotalRow.getCell(7).numFmt = '#,##0.00';

            wsPart.autoFilter = `A4:H${partDataEnd}`;
            wsPart.views = [{ state: 'frozen', ySplit: 4 }];

            // ───────────────────────────────────────────────────────────────
            // Sheet 2: Customer-Wise Summary
            // ───────────────────────────────────────────────────────────────
            const wsCust = workbook.addWorksheet('Customer-Wise Summary');
            wsCust.columns = [
                { key: 'customerName', width: 40 },
                { key: 'enquiriesCount', width: 18 },
                { key: 'itemsQuoted', width: 16 },
                { key: 'totalValue', width: 20 },
                { key: 'poReceivedCount', width: 16 },
                { key: 'openPendingCount', width: 18 },
            ];
            styleBanner(wsCust, 6, 'Customer-Wise Enquiry Summary');

            const custHeaderRow = wsCust.getRow(4);
            custHeaderRow.values = [
                'Customer',
                'Enquiries Received',
                'Items Quoted',
                'Total Value (₹)',
                'PO Received',
                'Open / Pending',
            ];
            styleHeaderRow(custHeaderRow);

            const custDataStart = 5;
            customerSummary.forEach((c, idx) => {
                const r = wsCust.getRow(custDataStart + idx);
                r.values = [
                    c.customerName,
                    c.enquiriesCount,
                    c.itemsQuoted,
                    c.totalValue,
                    c.poReceivedCount,
                    c.openPendingCount,
                ];
                r.eachCell((cell: any, colNumber: number) => {
                    cell.border = thinBorder;
                    cell.font = { size: 10 };
                    cell.alignment = {
                        vertical: 'middle',
                        horizontal: colNumber >= 2 ? 'right' : 'left',
                    };
                });
                r.getCell(2).numFmt = '#,##0';
                r.getCell(3).numFmt = '#,##0';
                r.getCell(4).numFmt = '#,##0.00';
                r.getCell(5).numFmt = '#,##0';
                r.getCell(6).numFmt = '#,##0';
            });

            const custDataEnd = custDataStart + customerSummary.length - 1;
            const custTotalRow = wsCust.getRow(custDataEnd + 1);
            custTotalRow.values = [
                `TOTAL (${customerSummary.length} Customers)`,
                { formula: `SUBTOTAL(109,B${custDataStart}:B${custDataEnd})`, result: customerSummary.reduce((s, x) => s + x.enquiriesCount, 0) },
                { formula: `SUBTOTAL(109,C${custDataStart}:C${custDataEnd})`, result: customerSummary.reduce((s, x) => s + x.itemsQuoted, 0) },
                { formula: `SUBTOTAL(109,D${custDataStart}:D${custDataEnd})`, result: customerSummary.reduce((s, x) => s + x.totalValue, 0) },
                { formula: `SUBTOTAL(109,E${custDataStart}:E${custDataEnd})`, result: customerSummary.reduce((s, x) => s + x.poReceivedCount, 0) },
                { formula: `SUBTOTAL(109,F${custDataStart}:F${custDataEnd})`, result: customerSummary.reduce((s, x) => s + x.openPendingCount, 0) },
            ];
            custTotalRow.height = 22;
            custTotalRow.eachCell((cell: any, colNumber: number) => {
                cell.font = { bold: true, size: 10, color: { argb: 'FF0F172A' } };
                cell.fill = totalFill;
                cell.border = thinBorder;
                cell.alignment = {
                    vertical: 'middle',
                    horizontal: colNumber >= 2 ? 'right' : 'left',
                };
            });
            custTotalRow.getCell(2).numFmt = '#,##0';
            custTotalRow.getCell(3).numFmt = '#,##0';
            custTotalRow.getCell(4).numFmt = '#,##0.00';
            custTotalRow.getCell(5).numFmt = '#,##0';
            custTotalRow.getCell(6).numFmt = '#,##0';

            wsCust.autoFilter = `A4:F${custDataEnd}`;
            wsCust.views = [{ state: 'frozen', ySplit: 4 }];

            // ───────────────────────────────────────────────────────────────
            // Sheet 3: Detailed Enquiries (Line-by-Line)
            // ───────────────────────────────────────────────────────────────
            const wsDet = workbook.addWorksheet('Detailed Enquiries');
            wsDet.columns = [
                { key: 'quotationNo', width: 22 },
                { key: 'date', width: 14 },
                { key: 'customerName', width: 32 },
                { key: 'salesPersonName', width: 20 },
                { key: 'status', width: 18 },
                { key: 'partNo', width: 18 },
                { key: 'description', width: 40 },
                { key: 'moq', width: 12 },
                { key: 'req', width: 12 },
                { key: 'uom', width: 8 },
                { key: 'netUnitPrice', width: 16 },
                { key: 'amount', width: 18 },
                { key: 'stockStatus', width: 22 },
            ];
            styleBanner(wsDet, 13, 'Detailed Enquiry Report (Line-by-Line)');

            const detHeaderRow = wsDet.getRow(4);
            detHeaderRow.values = [
                'Quotation No',
                'Date',
                'Customer',
                'Sales Person',
                'Status',
                'Part No',
                'Description',
                'MOQ',
                'REQ',
                'UOM',
                'Net Price (₹)',
                'Amount (₹)',
                'Stock Status',
            ];
            styleHeaderRow(detHeaderRow);

            const detDataStart = 5;
            matchedLines.forEach((row, idx) => {
                const r = wsDet.getRow(detDataStart + idx);
                const stockLabel = row.isActive
                    ? row.stockStatus
                    : `${row.stockStatus ? row.stockStatus + ' ' : ''}(Unselected Alt)`;
                r.values = [
                    row.quotationNo,
                    row.date || '',
                    row.customerName,
                    row.salesPersonName,
                    row.status,
                    row.partNo,
                    row.description,
                    row.moq,
                    row.req,
                    row.uom,
                    row.netUnitPrice,
                    row.isActive ? row.amount : 0,
                    stockLabel,
                ];
                r.eachCell((cell: any, colNumber: number) => {
                    cell.border = thinBorder;
                    cell.font = {
                        size: 10,
                        color: row.isActive ? { argb: 'FF0F172A' } : { argb: 'FF64748B' },
                        italic: !row.isActive,
                    };
                    cell.alignment = {
                        vertical: 'middle',
                        horizontal:
                            colNumber === 8 || colNumber === 9 || colNumber === 11 || colNumber === 12
                                ? 'right'
                                : colNumber === 2 || colNumber === 10
                                ? 'center'
                                : 'left',
                        wrapText: colNumber === 3 || colNumber === 7,
                    };
                });
                r.getCell(8).numFmt = '#,##0.00';
                r.getCell(9).numFmt = '#,##0.00';
                r.getCell(11).numFmt = '#,##0.00';
                r.getCell(12).numFmt = '#,##0.00';
            });

            const detDataEnd = detDataStart + matchedLines.length - 1;
            const detTotalRow = wsDet.getRow(detDataEnd + 1);
            detTotalRow.values = [
                'TOTAL',
                '',
                `${kpis.enquiriesCount} Enquiries`,
                '',
                '',
                `${matchedLines.length} Line(s)`,
                'Active options counted in totals',
                { formula: `SUBTOTAL(109,H${detDataStart}:H${detDataEnd})`, result: matchedLines.filter(x => x.isActive).reduce((s, x) => s + x.moq, 0) },
                { formula: `SUBTOTAL(109,I${detDataStart}:I${detDataEnd})`, result: matchedLines.filter(x => x.isActive).reduce((s, x) => s + x.req, 0) },
                '',
                '',
                { formula: `SUBTOTAL(109,L${detDataStart}:L${detDataEnd})`, result: kpis.totalValue },
                '',
            ];
            detTotalRow.height = 22;
            detTotalRow.eachCell((cell: any, colNumber: number) => {
                cell.font = { bold: true, size: 10, color: { argb: 'FF0F172A' } };
                cell.fill = totalFill;
                cell.border = thinBorder;
                cell.alignment = {
                    vertical: 'middle',
                    horizontal: colNumber === 8 || colNumber === 9 || colNumber === 12 ? 'right' : 'left',
                };
            });
            detTotalRow.getCell(8).numFmt = '#,##0.00';
            detTotalRow.getCell(9).numFmt = '#,##0.00';
            detTotalRow.getCell(12).numFmt = '#,##0.00';

            wsDet.autoFilter = `A4:M${detDataEnd}`;
            wsDet.views = [{ state: 'frozen', ySplit: 4 }];

            const buffer = await workbook.xlsx.writeBuffer();
            const dateStamp = new Date().toISOString().slice(0, 10);
            const filename = `Enquiry_Report_${dateStamp}.xlsx`;
            saveAs(
                new Blob([buffer], {
                    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
                }),
                filename
            );
        } catch (error) {
            console.error('Failed to export Enquiry Excel report:', error);
            alert('Failed to generate Excel report. Please try again.');
        } finally {
            setIsExporting(false);
        }
    };

    if (!isOpen) return null;

    return (
        <div
            className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 backdrop-blur-sm p-3 sm:p-5"
            role="dialog"
            aria-modal="true"
            aria-label="Enquiry Excel Report"
        >
            <div className="bg-white rounded-2xl shadow-2xl border border-slate-200 w-full max-w-6xl max-h-[92vh] flex flex-col overflow-hidden">
                {/* Modal Header */}
                <div className="flex items-center justify-between px-6 py-4 bg-gradient-to-r from-indigo-900 via-indigo-800 to-slate-900 text-white shrink-0">
                    <div className="flex items-center gap-3">
                        <div className="w-10 h-10 rounded-xl bg-emerald-500/20 border border-emerald-400/30 flex items-center justify-center text-emerald-300 shrink-0">
                            <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 10v6m0 0l-3-3m3 3l3-3m2 8H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" />
                            </svg>
                        </div>
                        <div>
                            <h2 className="text-lg font-bold tracking-tight">Enquiry Report &amp; Excel Export</h2>
                            <p className="text-xs text-indigo-200">
                                Filter by Part No, Description, Customer, Date, Sales Person &amp; Status — download 3-sheet Excel (.xlsx)
                            </p>
                        </div>
                    </div>
                    <button
                        type="button"
                        onClick={onClose}
                        className="p-2 rounded-lg text-indigo-200 hover:text-white hover:bg-white/10 transition-colors cursor-pointer"
                        aria-label="Close"
                    >
                        <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                        </svg>
                    </button>
                </div>

                {/* Filters Section */}
                <div className="px-6 py-4 bg-slate-50 border-b border-slate-200 shrink-0">
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                        <div>
                            <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-500 mb-1">
                                Part No
                            </label>
                            <input
                                type="text"
                                value={partNoFilter}
                                onChange={e => setPartNoFilter(e.target.value)}
                                placeholder="e.g. 4521011, 1119604..."
                                className="w-full px-3 py-2 text-sm bg-white border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-indigo-500"
                            />
                        </div>
                        <div>
                            <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-500 mb-1">
                                Description
                            </label>
                            <input
                                type="text"
                                value={descriptionFilter}
                                onChange={e => setDescriptionFilter(e.target.value)}
                                placeholder="e.g. LiYCY, 4G6, SKINTOP..."
                                className="w-full px-3 py-2 text-sm bg-white border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-indigo-500"
                            />
                        </div>
                        <div>
                            <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-500 mb-1">
                                Customer
                            </label>
                            <input
                                type="text"
                                list="enquiry-report-customers"
                                value={customerFilter}
                                onChange={e => setCustomerFilter(e.target.value)}
                                placeholder="Search customer name..."
                                className="w-full px-3 py-2 text-sm bg-white border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-indigo-500"
                            />
                            <datalist id="enquiry-report-customers">
                                {customerOptions.map(name => (
                                    <option key={name} value={name} />
                                ))}
                            </datalist>
                        </div>
                        <div>
                            <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-500 mb-1">
                                Status
                            </label>
                            <select
                                value={selectedStatus}
                                onChange={e => setSelectedStatus(e.target.value)}
                                className="w-full px-3 py-2 text-sm bg-white border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-indigo-500"
                            >
                                <option value="all">All Statuses</option>
                                {QUOTATION_STATUSES.map(st => (
                                    <option key={st} value={st}>{st}</option>
                                ))}
                            </select>
                        </div>

                        <div>
                            <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-500 mb-1">
                                Date From
                            </label>
                            <input
                                type="date"
                                value={dateFrom}
                                onChange={e => setDateFrom(e.target.value)}
                                className="w-full px-3 py-2 text-sm bg-white border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-indigo-500"
                            />
                        </div>
                        <div>
                            <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-500 mb-1">
                                Date To
                            </label>
                            <input
                                type="date"
                                value={dateTo}
                                onChange={e => setDateTo(e.target.value)}
                                className="w-full px-3 py-2 text-sm bg-white border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-indigo-500"
                            />
                        </div>
                        <div>
                            <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-500 mb-1">
                                Sales Person
                            </label>
                            <select
                                value={isSalesPersonRole && lockedSalesPersonId !== null ? String(lockedSalesPersonId) : selectedSalesPersonId}
                                onChange={e => setSelectedSalesPersonId(e.target.value)}
                                disabled={isSalesPersonRole}
                                className="w-full px-3 py-2 text-sm bg-white border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-indigo-500 disabled:bg-slate-100 disabled:text-slate-500"
                            >
                                {!isSalesPersonRole && <option value="all">All Sales Persons</option>}
                                {(salesPersons || []).map(sp => (
                                    <option key={sp.id} value={String(sp.id)}>
                                        {sp.name}
                                    </option>
                                ))}
                            </select>
                        </div>
                        <div className="flex items-end gap-2">
                            <button
                                type="button"
                                onClick={handleClearFilters}
                                disabled={!hasActiveFilters}
                                className="px-4 py-2 text-xs font-bold rounded-xl border border-slate-300 bg-white text-slate-700 hover:bg-slate-100 disabled:opacity-40 disabled:cursor-not-allowed transition-colors cursor-pointer whitespace-nowrap"
                            >
                                Clear Filters
                            </button>
                            <button
                                type="button"
                                onClick={handleDownloadExcel}
                                disabled={matchedLines.length === 0 || isExporting}
                                className="flex-1 flex items-center justify-center gap-2 px-4 py-2 text-xs font-bold rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white shadow-sm disabled:opacity-50 disabled:cursor-not-allowed transition-all cursor-pointer whitespace-nowrap"
                            >
                                <svg className="w-4 h-4 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-4l-4 4m0 0l-4-4m4 4V4" />
                                </svg>
                                <span>{isExporting ? 'Exporting...' : 'Download Excel (.xlsx)'}</span>
                            </button>
                        </div>
                    </div>
                </div>

                {/* Summary KPIs */}
                <div className="px-6 py-3 bg-white border-b border-slate-200 grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3 shrink-0">
                    <div className="p-3 rounded-xl bg-indigo-50 border border-indigo-100">
                        <div className="text-[11px] font-bold uppercase tracking-wider text-indigo-600">Enquiries Received</div>
                        <div className="text-xl font-extrabold text-indigo-950 mt-0.5">{formatNumber(kpis.enquiriesCount)}</div>
                    </div>
                    <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
                        <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500">Line Items Matched</div>
                        <div className="text-xl font-extrabold text-slate-900 mt-0.5">{formatNumber(kpis.lineItemsCount)}</div>
                    </div>
                    <div className="p-3 rounded-xl bg-blue-50 border border-blue-100">
                        <div className="text-[11px] font-bold uppercase tracking-wider text-blue-600">Unique Customers</div>
                        <div className="text-xl font-extrabold text-blue-950 mt-0.5">{formatNumber(kpis.uniqueCustomersCount)}</div>
                    </div>
                    <div className="p-3 rounded-xl bg-amber-50 border border-amber-100">
                        <div className="text-[11px] font-bold uppercase tracking-wider text-amber-700">Total Quoted Qty (MOQ)</div>
                        <div className="text-xl font-extrabold text-amber-950 mt-0.5">{formatNumber(kpis.totalMoq)}</div>
                    </div>
                    <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-100 col-span-2 sm:col-span-1">
                        <div className="text-[11px] font-bold uppercase tracking-wider text-emerald-700">Total Enquiry Value</div>
                        <div className="text-lg font-extrabold text-emerald-950 mt-0.5 truncate" title={formatCurrency(kpis.totalValue)}>
                            {formatCurrency(kpis.totalValue)}
                        </div>
                    </div>
                </div>

                {/* Preview Tabs */}
                <div className="px-6 pt-3 bg-white border-b border-slate-200 flex items-center justify-between gap-4 flex-wrap shrink-0">
                    <div className="flex items-center gap-1">
                        <button
                            type="button"
                            onClick={() => setActiveTab('part')}
                            className={`px-4 py-2 text-xs font-bold rounded-t-xl border-b-2 transition-colors cursor-pointer ${
                                activeTab === 'part'
                                    ? 'border-indigo-600 text-indigo-700 bg-indigo-50/70'
                                    : 'border-transparent text-slate-500 hover:text-slate-700 hover:bg-slate-50'
                            }`}
                        >
                            Part-Wise Summary ({formatNumber(partSummary.length)})
                        </button>
                        <button
                            type="button"
                            onClick={() => setActiveTab('customer')}
                            className={`px-4 py-2 text-xs font-bold rounded-t-xl border-b-2 transition-colors cursor-pointer ${
                                activeTab === 'customer'
                                    ? 'border-indigo-600 text-indigo-700 bg-indigo-50/70'
                                    : 'border-transparent text-slate-500 hover:text-slate-700 hover:bg-slate-50'
                            }`}
                        >
                            Customer-Wise Summary ({formatNumber(customerSummary.length)})
                        </button>
                        <button
                            type="button"
                            onClick={() => setActiveTab('detail')}
                            className={`px-4 py-2 text-xs font-bold rounded-t-xl border-b-2 transition-colors cursor-pointer ${
                                activeTab === 'detail'
                                    ? 'border-indigo-600 text-indigo-700 bg-indigo-50/70'
                                    : 'border-transparent text-slate-500 hover:text-slate-700 hover:bg-slate-50'
                            }`}
                        >
                            Detailed Enquiries ({formatNumber(matchedLines.length)})
                        </button>
                    </div>
                    <div className="text-[11px] font-medium text-slate-400 pb-2">
                        Preview shows top {PREVIEW_LIMIT} rows — Excel downloads all filtered rows across 3 sheets.
                    </div>
                </div>

                {/* Table Area */}
                <div className="flex-1 overflow-auto bg-white">
                    {matchedLines.length === 0 ? (
                        <div className="py-16 text-center px-6">
                            <div className="w-12 h-12 rounded-full bg-slate-100 text-slate-400 mx-auto flex items-center justify-center mb-3">
                                <svg className="w-6 h-6" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9.172 16.172a4 4 0 015.656 0M9 10h.01M15 10h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
                                </svg>
                            </div>
                            <p className="text-sm font-semibold text-slate-700">No enquiries match your filters</p>
                            <p className="text-xs text-slate-500 mt-1">Try loosening Part No, Description, Customer, or Date filters.</p>
                        </div>
                    ) : activeTab === 'part' ? (
                        <table className="w-full text-left border-collapse text-xs">
                            <thead className="sticky top-0 bg-slate-100 text-slate-600 uppercase tracking-wider text-[10px] font-bold border-b border-slate-200 z-10">
                                <tr>
                                    <th className="px-4 py-3 whitespace-nowrap">Part No</th>
                                    <th className="px-4 py-3 min-w-[220px]">Description</th>
                                    <th className="px-3 py-3 text-right whitespace-nowrap">Enquiries</th>
                                    <th className="px-3 py-3 text-right whitespace-nowrap">Customers</th>
                                    <th className="px-3 py-3 text-right whitespace-nowrap">Total MOQ</th>
                                    <th className="px-3 py-3 text-right whitespace-nowrap">Total REQ</th>
                                    <th className="px-4 py-3 text-right whitespace-nowrap">Total Value (₹)</th>
                                    <th className="px-4 py-3 min-w-[220px]">Customer Names</th>
                                </tr>
                            </thead>
                            <tbody className="divide-y divide-slate-100">
                                {partSummary.slice(0, PREVIEW_LIMIT).map(row => (
                                    <tr key={row.partNo} className="hover:bg-indigo-50/40 transition-colors">
                                        <td className="px-4 py-2.5 font-mono font-bold text-indigo-700 whitespace-nowrap">{row.partNo}</td>
                                        <td className="px-4 py-2.5 text-slate-700">{row.description}</td>
                                        <td className="px-3 py-2.5 text-right font-extrabold text-slate-900">{row.enquiriesCount}</td>
                                        <td className="px-3 py-2.5 text-right font-semibold text-slate-600">{row.uniqueCustomersCount}</td>
                                        <td className="px-3 py-2.5 text-right text-slate-700">{formatNumber(row.totalMoq)}</td>
                                        <td className="px-3 py-2.5 text-right text-slate-700">{formatNumber(row.totalReq)}</td>
                                        <td className="px-4 py-2.5 text-right font-bold text-emerald-700 whitespace-nowrap">{formatCurrency(row.totalValue)}</td>
                                        <td className="px-4 py-2.5 text-slate-500 max-w-xs truncate" title={row.customersList}>
                                            {row.customersList}
                                        </td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    ) : activeTab === 'customer' ? (
                        <table className="w-full text-left border-collapse text-xs">
                            <thead className="sticky top-0 bg-slate-100 text-slate-600 uppercase tracking-wider text-[10px] font-bold border-b border-slate-200 z-10">
                                <tr>
                                    <th className="px-4 py-3">Customer</th>
                                    <th className="px-4 py-3 text-right whitespace-nowrap">Enquiries Received</th>
                                    <th className="px-4 py-3 text-right whitespace-nowrap">Items Quoted</th>
                                    <th className="px-4 py-3 text-right whitespace-nowrap">Total Value (₹)</th>
                                    <th className="px-4 py-3 text-right whitespace-nowrap">PO Received</th>
                                    <th className="px-4 py-3 text-right whitespace-nowrap">Open / Pending</th>
                                </tr>
                            </thead>
                            <tbody className="divide-y divide-slate-100">
                                {customerSummary.slice(0, PREVIEW_LIMIT).map(row => (
                                    <tr key={row.customerKey} className="hover:bg-indigo-50/40 transition-colors">
                                        <td className="px-4 py-2.5 font-semibold text-slate-800">{row.customerName}</td>
                                        <td className="px-4 py-2.5 text-right font-extrabold text-indigo-700">{row.enquiriesCount}</td>
                                        <td className="px-4 py-2.5 text-right text-slate-700">{row.itemsQuoted}</td>
                                        <td className="px-4 py-2.5 text-right font-bold text-emerald-700 whitespace-nowrap">{formatCurrency(row.totalValue)}</td>
                                        <td className="px-4 py-2.5 text-right font-semibold text-emerald-600">{row.poReceivedCount}</td>
                                        <td className="px-4 py-2.5 text-right font-semibold text-amber-600">{row.openPendingCount}</td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    ) : (
                        <table className="w-full text-left border-collapse text-xs">
                            <thead className="sticky top-0 bg-slate-100 text-slate-600 uppercase tracking-wider text-[10px] font-bold border-b border-slate-200 z-10">
                                <tr>
                                    <th className="px-3 py-3 whitespace-nowrap">Quotation No</th>
                                    <th className="px-3 py-3 whitespace-nowrap">Date</th>
                                    <th className="px-3 py-3 min-w-[180px]">Customer</th>
                                    <th className="px-3 py-3 whitespace-nowrap">Sales Person</th>
                                    <th className="px-3 py-3 whitespace-nowrap">Status</th>
                                    <th className="px-3 py-3 whitespace-nowrap">Part No</th>
                                    <th className="px-3 py-3 min-w-[200px]">Description</th>
                                    <th className="px-3 py-3 text-right whitespace-nowrap">MOQ</th>
                                    <th className="px-3 py-3 text-right whitespace-nowrap">REQ</th>
                                    <th className="px-3 py-3 text-center whitespace-nowrap">UOM</th>
                                    <th className="px-3 py-3 text-right whitespace-nowrap">Net Price</th>
                                    <th className="px-3 py-3 text-right whitespace-nowrap">Amount (₹)</th>
                                    <th className="px-3 py-3 whitespace-nowrap">Stock</th>
                                </tr>
                            </thead>
                            <tbody className="divide-y divide-slate-100">
                                {matchedLines.slice(0, PREVIEW_LIMIT).map((row, idx) => (
                                    <tr
                                        key={`${row.quotationId}-${row.partNo}-${idx}`}
                                        className={`hover:bg-indigo-50/40 transition-colors ${!row.isActive ? 'opacity-60 italic bg-slate-50/50' : ''}`}
                                    >
                                        <td className="px-3 py-2 font-semibold text-indigo-700 whitespace-nowrap">{row.quotationNo}</td>
                                        <td className="px-3 py-2 text-slate-500 whitespace-nowrap">{row.displayDate}</td>
                                        <td className="px-3 py-2 text-slate-800">{row.customerName}</td>
                                        <td className="px-3 py-2 text-slate-600 whitespace-nowrap">{row.salesPersonName}</td>
                                        <td className="px-3 py-2 whitespace-nowrap">
                                            <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-slate-100 text-slate-700">
                                                {row.status}
                                            </span>
                                        </td>
                                        <td className="px-3 py-2 font-mono font-bold text-slate-800 whitespace-nowrap">
                                            {row.partNo}
                                            {!row.isActive && (
                                                <span className="ml-1 px-1.5 py-0.5 rounded bg-amber-100 text-amber-700 text-[9px] font-sans not-italic">
                                                    ALT
                                                </span>
                                            )}
                                        </td>
                                        <td className="px-3 py-2 text-slate-600">{row.description}</td>
                                        <td className="px-3 py-2 text-right text-slate-700">{formatNumber(row.moq)}</td>
                                        <td className="px-3 py-2 text-right text-slate-700">{formatNumber(row.req)}</td>
                                        <td className="px-3 py-2 text-center text-slate-500">{row.uom}</td>
                                        <td className="px-3 py-2 text-right text-slate-700 whitespace-nowrap">{formatCurrency(row.netUnitPrice)}</td>
                                        <td className="px-3 py-2 text-right font-bold text-emerald-700 whitespace-nowrap">
                                            {row.isActive ? formatCurrency(row.amount) : '—'}
                                        </td>
                                        <td className="px-3 py-2 text-slate-500 whitespace-nowrap">{row.stockStatus}</td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    )}
                </div>

                {/* Footer */}
                <div className="px-6 py-3 bg-slate-50 border-t border-slate-200 flex items-center justify-between gap-4 shrink-0">
                    <div className="text-xs text-slate-500">
                        {activeTab === 'part' && partSummary.length > PREVIEW_LIMIT && (
                            <span>Showing {PREVIEW_LIMIT} of {partSummary.length} parts. Download Excel for complete list.</span>
                        )}
                        {activeTab === 'customer' && customerSummary.length > PREVIEW_LIMIT && (
                            <span>Showing {PREVIEW_LIMIT} of {customerSummary.length} customers. Download Excel for complete list.</span>
                        )}
                        {activeTab === 'detail' && matchedLines.length > PREVIEW_LIMIT && (
                            <span>Showing {PREVIEW_LIMIT} of {matchedLines.length} lines. Download Excel for complete list.</span>
                        )}
                    </div>
                    <button
                        type="button"
                        onClick={onClose}
                        className="px-4 py-2 text-xs font-bold rounded-xl border border-slate-300 bg-white text-slate-700 hover:bg-slate-100 transition-colors cursor-pointer"
                    >
                        Close
                    </button>
                </div>
            </div>
        </div>
    );
};
