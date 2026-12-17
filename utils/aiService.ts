import { GoogleGenerativeAI } from '@google/generative-ai';
import type { Product } from '../types';

// Initialize Gemini API
const apiKey = import.meta.env.VITE_GEMINI_API_KEY || '';
const hasValidApiKey = Boolean(apiKey && apiKey !== 'PLACEHOLDER');
const genAI = hasValidApiKey ? new GoogleGenerativeAI(apiKey) : null;
// Strictly text/vision parsing only — NO Google Search / external web grounding tools!
const model = genAI ? genAI.getGenerativeModel({ model: 'gemini-flash-latest' }) : null;

export interface ExtractedRequirement {
  partNo?: string;
  description: string;
  quantity?: number;
  uom?: string;
  brandOrSeries?: string;
  coreCount?: string;
  crossSection?: string;
  isShielded?: boolean;
  color?: string;
  voltage?: string;
  remarks?: string;
}

const STRICT_LOCAL_EXTRACTION_PROMPT = `
You are an internal quotation and engineering parsing assistant for an industrial cable & electrical distribution company (specializing in LAPP, Eaton, Hager, Mennekes, Polycab, Partex, etc.).

STRICT LOCAL DATA ONLY RULES:
- DO NOT search Google or any external websites.
- DO NOT invent, guess, or complete an uncertain Part Number from external memory or the internet.
- ONLY extract what is explicitly written in the customer's text/image, plus obvious spelling corrections of series names and normalized technical specs so our local product database can match them.
- If a Part Number looks incomplete (e.g., missing digits, missing suffix, short code < 5 chars), extract it verbatim as written so our local catalog search can find matching candidates.

For each item, extract:
1. 'partNo': Part number or partial/incomplete part code exactly as provided (or null if none).
2. 'description': Product description with obvious spelling typos normalized (e.g., "Oelflex"/"Olfex" -> "ÖLFLEX", "Uniplys" -> "UNIPLUS", "Sheilded" -> "Shielded", "Unitronik" -> "UNITRONIC", "Silvin" -> "SILVYN", "Skintp" -> "SKINTOP").
3. 'brandOrSeries': Detected brand or series if present (e.g., "ÖLFLEX CLASSIC 110", "ÖLFLEX UNIPLUS", "UNITRONIC LiYCY", "ÖLFLEX 110 CY", "ETHERLINE", "SILVYN", "SKINTOP", "HITUF", "EPIC").
4. 'coreCount': Number of cores or pairs if mentioned (e.g., "4", "1P", "3x2", "12x2").
5. 'crossSection': Cross-sectional area in sq.mm if mentioned (e.g., "0.75", "1.5", "2.5", "10", "70").
6. 'isShielded': Boolean (true if customer mentions shielded / sheilded / screened / CY / LiYCY / braided shield).
7. 'color': Color code or name if mentioned (e.g., "BK", "RD", "BU", "GY", "BN", "GNYE").
8. 'voltage': Voltage grade if mentioned (e.g., "1100V", "300/500V").
9. 'quantity': Requested quantity/length (numeric value, or null).
10. 'uom': Unit of measure (e.g., "M", "MTR", "PC", "NOS", "RL").
11. 'remarks': Any additional technical details.

Return ONLY a valid JSON array of objects (no markdown fences).
`;

export async function extractRequirementsFromText(text: string): Promise<ExtractedRequirement[]> {
  if (!model) {
    return fallbackLocalLineExtract(text);
  }

  const prompt = `${STRICT_LOCAL_EXTRACTION_PROMPT}

Text to extract from:
${text}`;

  try {
    const result = await model.generateContent(prompt);
    const response = await result.response;
    const textResp = response.text();
    const cleanedText = textResp.replace(/```json/g, '').replace(/```/g, '').trim();
    const parsed = JSON.parse(cleanedText);
    return Array.isArray(parsed) ? parsed : [parsed];
  } catch (error: any) {
    console.warn('Gemini text extraction unavailable or rate-limited, using local parser:', error?.message);
    return fallbackLocalLineExtract(text);
  }
}

/**
 * Local deterministic fallback parser when Gemini is unavailable or hits free-tier quota.
 * Never calls external websites; parses lines directly for local catalog search.
 */
export function fallbackLocalLineExtract(text: string): ExtractedRequirement[] {
  const lines = (text || '')
    .split(/\r?\n/)
    .map(l => l.trim())
    .filter(l => l.length >= 2);

  if (lines.length === 0 && text.trim()) {
    return [{ description: text.trim(), quantity: 1 }];
  }

  return lines.map(line => {
    const qtyMatch = line.match(/(?:qty|quantity|nos|mtr|m|pcs|pc|req)?\s*[:=-]?\s*(\d+(?:\.\d+)?)\s*(?:mtr|mtrs|meters|m|nos|pc|pcs|rl|rolls)?\s*$/i);
    const partMatch = line.match(/\b([0-9]{3,12}[A-Za-z0-9]{0,5}|[A-Za-z]{1,3}[0-9]{4,8}[A-Za-z0-9]*)\b/);
    const isShielded = /\b(shielded|sheilded|screened|braided|liycy|110\s*cy|cy)\b/i.test(line);
    const specMatch = line.match(/(\d+(?:\s*[Pp])?)\s*[GgXx×*cC]\s*(\d+(?:[.,]\d+)?)/);

    return {
      partNo: partMatch ? partMatch[1] : undefined,
      description: line,
      quantity: qtyMatch ? parseFloat(qtyMatch[1]) : 1,
      coreCount: specMatch ? specMatch[1].replace(/\s+/g, '') : undefined,
      crossSection: specMatch ? specMatch[2].replace(',', '.') : undefined,
      isShielded
    };
  });
}

// Convert a File (image) to the generative part format expected by Gemini Vision
async function fileToGenerativePart(file: File): Promise<{ inlineData: { data: string; mimeType: string } }> {
  const base64EncodedDataPromise = new Promise<string>((resolve) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      const result = reader.result as string;
      const base64 = result.split(',')[1];
      resolve(base64);
    };
    reader.readAsDataURL(file);
  });

  return {
    inlineData: {
      data: await base64EncodedDataPromise,
      mimeType: file.type
    },
  };
}

export async function extractRequirementsFromImage(imageFile: File): Promise<ExtractedRequirement[]> {
  if (!model) {
    throw new Error('Gemini API key is not configured for image OCR. Please paste text or use AI Part Search.');
  }

  const prompt = `${STRICT_LOCAL_EXTRACTION_PROMPT}

Extract every row/item visible in this enquiry image/screenshot.`;

  try {
    const imagePart = await fileToGenerativePart(imageFile);
    const result = await model.generateContent([prompt, imagePart]);
    const response = await result.response;
    const textResp = response.text();
    const cleanedText = textResp.replace(/```json/g, '').replace(/```/g, '').trim();
    const parsed = JSON.parse(cleanedText);
    return Array.isArray(parsed) ? parsed : [parsed];
  } catch (error: any) {
    console.error('Failed to extract requirements from image', error);
    const msg = error.message || String(error);
    if (msg.includes('429') || msg.includes('quota')) {
      throw new Error('Google AI Free Tier Limit Reached! Please wait 60 seconds and try again, or paste text directly for instant local catalog search.');
    }
    throw new Error(`Failed to analyze image: ${msg}`);
  }
}

export interface AISearchIntent {
  partNo?: string;
  description: string;
  brandOrSeries?: string;
  coreCount?: string;
  crossSection?: string;
  isShielded?: boolean;
  color?: string;
  voltage?: string;
  usedGemini: boolean;
}

/**
 * Parses a single messy customer search query into structured local search criteria.
 * Uses Gemini ONLY for query normalization (no external search); falls back cleanly to local parser.
 */
export async function parseSearchQueryWithAI(query: string): Promise<AISearchIntent> {
  const local = fallbackLocalLineExtract(query)[0] || { description: query };
  if (!model || !query || query.trim().length < 3) {
    return { ...local, usedGemini: false };
  }

  // If the query looks like a clean numeric/alphanumeric part code, skip Gemini call for instant speed
  if (/^[A-Za-z0-9\-_]{2,14}$/.test(query.trim())) {
    return { partNo: query.trim(), description: query.trim(), usedGemini: false };
  }

  try {
    const prompt = `Normalize this single customer cable/electrical product query so it can be searched ONLY in our internal product master database.
DO NOT search Google or external sites. DO NOT invent any part number that is not in the input.
Return ONLY a single JSON object (no markdown) with fields: partNo (string or null), description (corrected keywords), brandOrSeries (string or null), coreCount (string or null), crossSection (string or null), isShielded (boolean), color (string or null), voltage (string or null).

Customer query: ${query}`;

    const res = await model.generateContent(prompt);
    const txt = res.response.text().replace(/```json/g, '').replace(/```/g, '').trim();
    const obj = JSON.parse(txt);
    return {
      partNo: obj.partNo || local.partNo,
      description: obj.description || query,
      brandOrSeries: obj.brandOrSeries || undefined,
      coreCount: obj.coreCount ? String(obj.coreCount) : local.coreCount,
      crossSection: obj.crossSection ? String(obj.crossSection) : local.crossSection,
      isShielded: Boolean(obj.isShielded ?? local.isShielded),
      color: obj.color || undefined,
      voltage: obj.voltage || undefined,
      usedGemini: true
    };
  } catch {
    return { ...local, usedGemini: false };
  }
}

export interface AICandidateRankHint {
  productId: number;
  boost: number;
  reason: string;
}

/**
 * Optional Gemini disambiguation strictly constrained to ONLY the candidates retrieved
 * from our local product database. Never exposes or accepts external part numbers.
 */
export async function rankLocalCandidatesWithAI(
  query: string,
  candidates: Product[]
): Promise<AICandidateRankHint[]> {
  if (!model || !candidates || candidates.length <= 1) return [];

  const shortlist = candidates.slice(0, 15).map(p => ({
    id: p.id,
    partNo: p.partNo,
    description: p.description,
    uom: p.uom
  }));

  try {
    const prompt = `You are ranking candidates ONLY from our internal local product catalog.
STRICT RULE: You MUST ONLY reference product IDs from the provided JSON list. Never invent or suggest any part number not in this list.

Customer requirement: "${query}"

Local Database Candidates:
${JSON.stringify(shortlist)}

Return ONLY a JSON array of up to 5 best-matching local IDs from above: [{"id": number, "relevanceScore": 0-100, "reason": "short reason why it matches specs/series/part"}].`;

    const res = await model.generateContent(prompt);
    const txt = res.response.text().replace(/```json/g, '').replace(/```/g, '').trim();
    const parsed = JSON.parse(txt);
    if (!Array.isArray(parsed)) return [];

    const validIds = new Set(shortlist.map(c => c.id));
    return parsed
      .filter((x: any) => validIds.has(Number(x.id)))
      .map((x: any) => ({
        productId: Number(x.id),
        boost: Math.max(0, Math.min(25, Math.round((Number(x.relevanceScore) || 0) * 0.25))),
        reason: String(x.reason || 'AI local catalog match')
      }));
  } catch {
    return [];
  }
}
