import * as pdfjsLib from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

declare var XLSX: any;

export interface ParsedAttachmentResult {
  fileName: string;
  fileType: 'pdf' | 'excel' | 'text';
  pageCountOrSheets: number;
  extractedText: string;
  previewLines: string[];
}

/**
 * Extracts readable row-aligned text from a PDF ArrayBuffer completely locally in the browser.
 * Never uploads PDF bytes to any external server or cloud AI.
 */
export async function parsePdfBufferLocally(buffer: ArrayBuffer, fileName = 'enquiry.pdf'): Promise<ParsedAttachmentResult> {
  const loadingTask = pdfjsLib.getDocument({ data: new Uint8Array(buffer) });
  const pdf = await loadingTask.promise;
  const pageTexts: string[] = [];

  for (let pageNum = 1; pageNum <= pdf.numPages; pageNum++) {
    const page = await pdf.getPage(pageNum);
    const textContent = await page.getTextContent();
    const items = (textContent.items || []) as Array<{ str: string; transform?: number[] }>;

    // Group text items by vertical Y coordinate (~3pt tolerance) so table rows stay intact
    const rows: Array<{ y: number; cells: Array<{ x: number; text: string }> }> = [];
    for (const item of items) {
      const str = (item.str || '').trim();
      if (!str) continue;
      const x = item.transform ? item.transform[4] : 0;
      const y = item.transform ? item.transform[5] : 0;
      let targetRow = rows.find(r => Math.abs(r.y - y) <= 3.5);
      if (!targetRow) {
        targetRow = { y, cells: [] };
        rows.push(targetRow);
      }
      targetRow.cells.push({ x, text: str });
    }

    rows.sort((a, b) => b.y - a.y); // Top to bottom
    const formattedRows = rows.map(r => {
      r.cells.sort((a, b) => a.x - b.x);
      return r.cells.map(c => c.text).join('  ');
    });

    if (formattedRows.length > 0) {
      pageTexts.push(`--- Page ${pageNum} ---\n${formattedRows.join('\n')}`);
    }
  }

  const extractedText = pageTexts.join('\n\n').trim();
  const previewLines = extractedText.split(/\r?\n/).filter(Boolean).slice(0, 40);

  return {
    fileName,
    fileType: 'pdf',
    pageCountOrSheets: pdf.numPages,
    extractedText,
    previewLines
  };
}

/**
 * Extracts structured row text from an Excel (.xlsx, .xls) or CSV ArrayBuffer locally via SheetJS.
 */
export function parseExcelBufferLocally(buffer: ArrayBuffer, fileName = 'enquiry.xlsx'): ParsedAttachmentResult {
  if (typeof XLSX === 'undefined') {
    throw new Error('Excel parser library is not loaded yet.');
  }

  const wb = XLSX.read(new Uint8Array(buffer), { type: 'array' });
  const sheetSections: string[] = [];

  for (const sheetName of wb.SheetNames || []) {
    const sheet = wb.Sheets[sheetName];
    if (!sheet) continue;
    const rows: any[][] = XLSX.utils.sheet_to_json(sheet, { header: 1, defval: '' });
    const nonEmptyRows = rows
      .map(row => row.map(c => String(c ?? '').replace(/\r?\n/g, ' ').trim()))
      .filter(row => row.some(cell => cell.length > 0));

    if (nonEmptyRows.length > 0) {
      const formatted = nonEmptyRows.map(r => r.filter(Boolean).join(' | ')).join('\n');
      sheetSections.push(`--- Sheet: ${sheetName} ---\n${formatted}`);
    }
  }

  const extractedText = sheetSections.join('\n\n').trim();
  const previewLines = extractedText.split(/\r?\n/).filter(Boolean).slice(0, 40);

  return {
    fileName,
    fileType: 'excel',
    pageCountOrSheets: (wb.SheetNames || []).length,
    extractedText,
    previewLines
  };
}

/**
 * Unified local parser for PDF, Excel, CSV, TXT, and EML enquiry files.
 */
export async function parseEnquiryAttachmentFile(file: File): Promise<ParsedAttachmentResult> {
  const name = file.name || 'file';
  const lower = name.toLowerCase();
  const buffer = await file.arrayBuffer();

  if (lower.endsWith('.pdf') || file.type === 'application/pdf') {
    return await parsePdfBufferLocally(buffer, name);
  }

  if (lower.endsWith('.xlsx') || lower.endsWith('.xls') || lower.endsWith('.csv') || lower.endsWith('.ods')) {
    return parseExcelBufferLocally(buffer, name);
  }

  // Fallback: plain text / .eml
  const text = new TextDecoder().decode(new Uint8Array(buffer)).trim();
  return {
    fileName: name,
    fileType: 'text',
    pageCountOrSheets: 1,
    extractedText: text,
    previewLines: text.split(/\r?\n/).filter(Boolean).slice(0, 40)
  };
}

export async function parseEnquiryBufferByName(buffer: ArrayBuffer, fileName: string, mimeType = ''): Promise<ParsedAttachmentResult> {
  const lower = (fileName || '').toLowerCase();
  if (lower.endsWith('.pdf') || mimeType.includes('pdf')) {
    return await parsePdfBufferLocally(buffer, fileName);
  }
  if (lower.endsWith('.xlsx') || lower.endsWith('.xls') || lower.endsWith('.csv')) {
    return parseExcelBufferLocally(buffer, fileName);
  }
  const text = new TextDecoder().decode(new Uint8Array(buffer)).trim();
  return {
    fileName,
    fileType: 'text',
    pageCountOrSheets: 1,
    extractedText: text,
    previewLines: text.split(/\r?\n/).filter(Boolean).slice(0, 40)
  };
}
