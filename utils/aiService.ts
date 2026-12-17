import type { Product } from '../types';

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

export interface OllamaStatus {
  connected: boolean;
  endpoint: string;
  models: string[];
  selectedModel: string;
  hasVisionModel: boolean;
  corsBlocked?: boolean;
  error?: string;
}

const OLLAMA_CONFIG_KEY = 'siddhi_local_ollama_config';

export function getOllamaConfig(): { endpoint: string; model: string; enableOllama: boolean } {
  const defaultEndpoint =
    typeof window !== 'undefined' && (window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1')
      ? '/ollama'
      : 'http://127.0.0.1:11434';

  try {
    const raw = localStorage.getItem(OLLAMA_CONFIG_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      return {
        endpoint: (parsed.endpoint || defaultEndpoint).replace(/\/$/, ''),
        model: parsed.model || 'llama3.2:3b',
        enableOllama: Boolean(parsed.enableOllama)
      };
    }
  } catch (_) {}

  return { endpoint: defaultEndpoint, model: 'llama3.2:3b', enableOllama: false };
}

export function saveOllamaConfig(cfg: Partial<{ endpoint: string; model: string; enableOllama: boolean }>) {
  const cur = getOllamaConfig();
  localStorage.setItem(OLLAMA_CONFIG_KEY, JSON.stringify({ ...cur, ...cfg }));
}

function getCandidateEndpoints(): string[] {
  const saved = getOllamaConfig().endpoint;
  const list = [saved];
  if (typeof window !== 'undefined' && (window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1')) {
    if (!list.includes('/ollama')) list.push('/ollama');
  }
  if (!list.includes('http://127.0.0.1:11434')) list.push('http://127.0.0.1:11434');
  if (!list.includes('http://localhost:11434')) list.push('http://localhost:11434');
  return list;
}

function pickBestModel(models: string[], preferred?: string): string {
  if (preferred && models.includes(preferred)) return preferred;
  const order = ['qwen2.5:7b', 'qwen2.5', 'llama3.2:3b', 'llama3.1', 'deepseek-r1:7b'];
  for (const cand of order) {
    const hit = models.find(m => m.toLowerCase().startsWith(cand.toLowerCase()));
    if (hit) return hit;
  }
  return models[0] || preferred || 'qwen2.5:7b';
}

export async function checkOllamaStatus(): Promise<OllamaStatus> {
  const cfg = getOllamaConfig();
  const endpoints = getCandidateEndpoints();
  let lastError = 'Local Ollama server is not running on port 11434.';
  let corsBlocked = false;

  for (const ep of endpoints) {
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 3000);
      const res = await fetch(`${ep}/api/tags`, { signal: controller.signal });
      clearTimeout(timer);

      if (res.status === 403) {
        corsBlocked = true;
        lastError = 'Ollama blocked browser origin (403). Set OLLAMA_ORIGINS="https://offer-managment.vercel.app,http://localhost:*" and restart Ollama.';
        continue;
      }

      if (res.ok) {
        const data = await res.json();
        const models: string[] = (data.models || []).map((m: any) => m.name).filter(Boolean);
        const selectedModel = pickBestModel(models, cfg.model);
        const hasVisionModel = models.some(m => /llava|vision|minicpm-v|qwen2\.5vl|moondream/i.test(m));
        return {
          connected: true,
          endpoint: ep,
          models,
          selectedModel,
          hasVisionModel
        };
      }
    } catch (e: any) {
      if (String(e?.message || '').toLowerCase().includes('failed to fetch')) {
        lastError = 'Cannot reach local Ollama at 127.0.0.1:11434 (verify Ollama is running and OLLAMA_ORIGINS allows this site).';
      }
    }
  }

  return {
    connected: false,
    endpoint: cfg.endpoint,
    models: [],
    selectedModel: cfg.model,
    hasVisionModel: false,
    corsBlocked,
    error: lastError
  };
}

function cleanOllamaJson(raw: string): string {
  // Remove <think>...</think> blocks emitted by reasoning models like deepseek-r1
  let cleaned = (raw || '').replace(/<think>[\s\S]*?<\/think>/gi, '').trim();
  cleaned = cleaned.replace(/```json/gi, '').replace(/```/g, '').trim();
  // Extract first JSON array or object if surrounded by prose
  const firstBracket = cleaned.indexOf('[');
  const firstBrace = cleaned.indexOf('{');
  if (firstBracket !== -1 && (firstBrace === -1 || firstBracket < firstBrace)) {
    const lastBracket = cleaned.lastIndexOf(']');
    if (lastBracket > firstBracket) return cleaned.slice(firstBracket, lastBracket + 1);
  }
  if (firstBrace !== -1) {
    const lastBrace = cleaned.lastIndexOf('}');
    if (lastBrace > firstBrace) return cleaned.slice(firstBrace, lastBrace + 1);
  }
  return cleaned;
}

async function callLocalOllamaChat(
  messages: Array<{ role: 'system' | 'user' | 'assistant'; content: string; images?: string[] }>,
  modelOverride?: string,
  timeoutMs = 120000
): Promise<{ text: string; modelUsed: string }> {
  const status = await checkOllamaStatus();
  if (!status.connected) {
    throw new Error(status.error || 'Local Ollama AI is offline.');
  }

  const modelToUse = modelOverride || status.selectedModel;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const res = await fetch(`${status.endpoint}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: controller.signal,
      body: JSON.stringify({
        model: modelToUse,
        stream: false,
        options: {
          temperature: 0.05,
          num_ctx: 4096
        },
        messages
      })
    });
    clearTimeout(timer);

    if (!res.ok) {
      throw new Error(`Ollama HTTP ${res.status}: ${await res.text()}`);
    }

    const data = await res.json();
    const text = data?.message?.content || data?.response || '';
    return { text, modelUsed: modelToUse };
  } finally {
    clearTimeout(timer);
  }
}

const SIDDHI_EXTRACTION_SYSTEM_PROMPT = `You are the Siddhi AI Extraction Engine running strictly locally via Ollama for industrial electrical cables & accessories (Lapp / ÖLFLEX / Unitronic / Uniplus / LiYCY / 110 CY).

CRITICAL EXTRACTION RULES:
1. Never access external URLs or invent Part Numbers from memory.
2. Customers often paste vertical/multi-line copied tables where ONE product spans 3 to 5 consecutive lines:
   Line A: Serial number (e.g. "1", "2", "9")
   Line B: Description (e.g. "25 SQ MM SINGLE CORE BLACK LAPP", "3 G 6 SQ MM OLFLEX 100I")
   Line C: Optional Part Number on its own line (e.g. "4521011U100", "38007092", or blank if unknown)
   Line D: Quantity & Unit on its own line (e.g. "50.00 Mtrs", "3.00 Mtrs", "10 Nos")
   YOU MUST GROUP those lines into ONE JSON object per product! Do NOT emit serial numbers, standalone Part Nos, or "50.00 Mtrs" as separate items.
3. Extract the exact Part No verbatim (e.g. "4521011U100", "38007092", "0011194"). Leave partNo null only when genuinely absent (do not treat quantities like 50.00 or serial numbers like 1, 2, 9 as part numbers).
4. Understand cable specs:
   - "25 SQ MM SINGLE CORE BLACK" => coreCount: "1", crossSection: "25", color: "Black"
   - "3 G 6 SQ MM OLFLEX 100I" => coreCount: "3", crossSection: "6", brandOrSeries: "OLFLEX 100 I"
   - If a Part Number is incomplete/short (< 5 chars), keep it verbatim so the local catalog matcher applies Siddhi's rules (45/46->U100, <5 chars->00 prefix, Shielded->LiYCY/110 CY).
5. Fix obvious spelling typos ("Olfex"->"OLFLEX", "Uniplys"->"UNIPLUS", "Sheilded"->"Shielded", "Unitronik"->"UNITRONIC", "Clasic"->"CLASSIC").

Return ONLY a compact JSON array of objects (omit null/false keys to stay fast & concise). Supported keys:
- "partNo": string (only when present)
- "description": string (clear item description including specs & color)
- "quantity": number (numeric qty/length; default 1 if unspecified)
- "uom": string (normalized: "M" for Mtrs/Mtr/Meters, "PC" for Nos/Pcs/Pc)
- "brandOrSeries": string
- "coreCount": string (e.g. "1", "3", "4", "1P", "12x2")
- "crossSection": string (e.g. "0.75", "1.5", "6", "25", "70")
- "isShielded": boolean
- "color": string`;

export interface ExtractionPipelineResult {
  items: ExtractedRequirement[];
  engineUsed: 'Siddhi Local Brain' | 'Ollama' | 'Local Parser';
  modelUsed?: string;
  notice?: string;
}

const KNOWN_COLOR_PATTERNS: Array<[RegExp, string]> = [
  [/\b(?:green[\s/-]*yellow|gnye|yg)\b/i, 'Green/Yellow'],
  [/\b(?:black|blk|bk)\b/i, 'Black'],
  [/\b(?:red|rd)\b/i, 'Red'],
  [/\b(?:blue|blu|bu)\b/i, 'Blue'],
  [/\b(?:grey|gray|gy)\b/i, 'Grey'],
  [/\b(?:brown|brn|bn)\b/i, 'Brown'],
  [/\b(?:white|wht|wh)\b/i, 'White'],
  [/\b(?:yellow|ylw|ye)\b/i, 'Yellow'],
  [/\b(?:green|grn|gn)\b/i, 'Green'],
  [/\b(?:orange|org|og)\b/i, 'Orange'],
  [/\b(?:violet|purple|vt)\b/i, 'Violet']
];

function extractColorFromText(text: string): string | undefined {
  for (const [rx, label] of KNOWN_COLOR_PATTERNS) {
    if (rx.test(text)) return label;
  }
  return undefined;
}

function extractSeriesFromText(text: string): string | undefined {
  const upper = (text || '').toUpperCase()
    .replace(/\bOEL?FLEX|OLLFLEX|OLFEX\b/g, 'OLFLEX')
    .replace(/\bUNIPLYS|UNIPLIS|UNIPLUSE\b/g, 'UNIPLUS')
    .replace(/\bCLASIC|CLASSIK\b/g, 'CLASSIC')
    .replace(/\bSHEILDED|SHILDED\b/g, 'SHIELDED')
    .replace(/\bUNITRONIK\b/g, 'UNITRONIC');

  if (/100\s*I\b/.test(upper)) return 'OLFLEX 100 I';
  if (/CLASSIC\s*110\s*CY/.test(upper) || /\b110\s*CY\b/.test(upper)) return 'OLFLEX CLASSIC 110 CY';
  if (/CLASSIC\s*110/.test(upper)) return 'OLFLEX CLASSIC 110';
  if (/UNIPLUS/.test(upper)) return 'OLFLEX UNIPLUS';
  if (/LIYCY/.test(upper)) return 'UNITRONIC LIYCY';
  if (/UNITRONIC/.test(upper)) return 'UNITRONIC';
  if (/ETHERLINE/.test(upper)) return 'ETHERLINE';
  if (/OLFLEX/.test(upper)) return 'OLFLEX';
  if (/SINGLE\s*CORE/.test(upper) && /\bLAPP\b/.test(upper)) return 'OLFLEX UNIPLUS';
  return undefined;
}

function extractCoreAndSize(text: string): { coreCount?: string; crossSection?: string } {
  const upper = (text || '').toUpperCase();

  // Pair patterns: "12x2x0,25", "1P x 2.5"
  const pairMatch =
    upper.match(/\b(\d+)\s*[X×*]\s*2\s*[X×*]\s*(\d+(?:[.,]\d+)?)/) ||
    upper.match(/\b(\d+)\s*P(?:AIR|AIRS)?\s*[X×*]?\s*(\d+(?:[.,]\d+)?)/);
  if (pairMatch) {
    return { coreCount: `${pairMatch[1]}P`, crossSection: pairMatch[2].replace(',', '.') };
  }

  // Standard core patterns: "3 G 6", "3G6", "4G0.75", "4C x 1.5", "3 CORE 6 SQ MM"
  const stdMatch = upper.match(/\b(\d+)\s*(?:[GX×*]|C(?:ORES?)?|CORE)\s*[X×*]?\s*(\d+(?:[.,]\d+)?)(?:\s*(?:SQ\.?\s*MM|SQMM|MM2|MM²))?/);
  if (stdMatch) {
    return { coreCount: stdMatch[1], crossSection: stdMatch[2].replace(',', '.') };
  }

  // Single core or word-order specs: "25 SQ MM SINGLE CORE BLACK", "70 SQ MM SINGLE CORE RED", "1 CORE 16 SQMM"
  if (/\bSINGLE\s*CORE\b/i.test(upper)) {
    const csMatch = upper.match(/\b(\d+(?:[.,]\d+)?)\s*(?:SQ\.?\s*MM|SQMM|MM2|MM²)\b/) || upper.match(/\b(\d+(?:[.,]\d+)?)\s+(?=SINGLE\s*CORE)/);
    return {
      coreCount: '1',
      crossSection: csMatch ? csMatch[1].replace(',', '.') : undefined
    };
  }

  // Inverted word order: "6 SQ MM 3 CORE"
  const revMatch = upper.match(/\b(\d+(?:[.,]\d+)?)\s*(?:SQ\.?\s*MM|SQMM|MM2|MM²)\s*(\d+)\s*C(?:ORES?)?\b/);
  if (revMatch) {
    return { coreCount: revMatch[2], crossSection: revMatch[1].replace(',', '.') };
  }

  return {};
}

function normalizeUom(raw?: string): string | undefined {
  if (!raw) return undefined;
  const u = raw.trim().toLowerCase();
  if (/^(m|mtr|mtrs|meter|meters|metre|metres)\.?$/.test(u)) return 'M';
  if (/^(pc|pcs|no|nos|num|unit|units|ea|each)\.?$/.test(u)) return 'PC';
  if (/^(rl|roll|rolls|coil|coils)\.?$/.test(u)) return 'ST';
  return raw.trim().toUpperCase();
}

function parseQtyLineOrSuffix(line: string): { isPureQtyLine: boolean; qty?: number; uom?: string; strippedLine: string } {
  const clean = (line || '').trim();
  if (!clean) return { isPureQtyLine: false, strippedLine: '' };

  // Pure standalone qty + unit line: e.g. "50.00 Mtrs", "3.00 Mtrs", "100 Nos", "25M"
  const pureMatch = clean.match(/^(?:qty|quantity|req|required)?\s*[:=-]?\s*(\d{1,3}(?:,\d{3})*(?:\.\d+)?|\d+(?:\.\d+)?)\s*(mtrs?|meters?|metres?|m|nos?|pcs?|pc|rolls?|rl|coils?|sets?|set|kgs?|kg)\.?\s*$/i);
  if (pureMatch) {
    const num = parseFloat(pureMatch[1].replace(/,/g, ''));
    if (!isNaN(num) && num > 0) {
      return {
        isPureQtyLine: true,
        qty: num,
        uom: normalizeUom(pureMatch[2]),
        strippedLine: ''
      };
    }
  }

  // Labeled qty inside line: "Qty: 50 Mtrs" or "Req = 10"
  const labeledMatch = clean.match(/(?:\b(?:qty|quantity|req|required)\b\s*[:=-]?\s*)(\d{1,3}(?:,\d{3})*(?:\.\d+)?|\d+(?:\.\d+)?)\s*(mtrs?|meters?|metres?|m|nos?|pcs?|pc|rolls?|rl)?\b/i);
  if (labeledMatch) {
    const num = parseFloat(labeledMatch[1].replace(/,/g, ''));
    if (!isNaN(num) && num > 0) {
      return {
        isPureQtyLine: false,
        qty: num,
        uom: normalizeUom(labeledMatch[2]),
        strippedLine: clean.replace(labeledMatch[0], ' ').replace(/\s+/g, ' ').trim()
      };
    }
  }

  // Trailing qty + unit in a combined row: "3 G 6 ... - 10.00 Mtrs" or "... | 50 Mtrs"
  const trailingMatch = clean.match(/(?:\s*[-–|,\t]+\s*|\s{2,})(\d{1,3}(?:,\d{3})*(?:\.\d+)?|\d+(?:\.\d+)?)\s*(mtrs?|meters?|metres?|m|nos?|pcs?|pc|rolls?|rl)\.?\s*$/i);
  if (trailingMatch) {
    const num = parseFloat(trailingMatch[1].replace(/,/g, ''));
    if (!isNaN(num) && num > 0) {
      return {
        isPureQtyLine: false,
        qty: num,
        uom: normalizeUom(trailingMatch[2]),
        strippedLine: clean.slice(0, trailingMatch.index).trim()
      };
    }
  }

  // Inline qty with explicit unit word when part of mixed text: "... 50.00 Mtrs"
  const unitMatch = clean.match(/\b(\d{1,3}(?:,\d{3})*(?:\.\d+)?|\d+(?:\.\d+)?)\s*(mtrs?|meters?|metres?|nos?|pcs?|rolls?)\b/i);
  if (unitMatch) {
    const num = parseFloat(unitMatch[1].replace(/,/g, ''));
    if (!isNaN(num) && num > 0) {
      return {
        isPureQtyLine: false,
        qty: num,
        uom: normalizeUom(unitMatch[2]),
        strippedLine: clean.replace(unitMatch[0], ' ').replace(/\s+/g, ' ').trim()
      };
    }
  }

  return { isPureQtyLine: false, strippedLine: clean };
}

function isPurePartNoCandidate(token: string): boolean {
  const t = (token || '').trim();
  if (!t) return false;
  // Never confuse decimals (50.00, 1.5), years, voltages, or core specs with part numbers
  if (/\d\.\d/.test(t)) return false;
  if (/^(110|220|230|300|415|450|500|600|750|1000|1100)V?$/i.test(t)) return false;
  if (/^20(2[0-9]|3[0-5])$/.test(t)) return false;
  if (/^\d+[GX×C]\d+/i.test(t)) return false;
  if (/^(?:sqmm|sq|mm|mtr|mtrs|nos|pcs|lapp|olflex|uniplus|classic|unitronic|liycy|core|single|black|red|blue|grey|gray|green|yellow|white)$/i.test(t)) return false;

  // Strong Lapp / industrial Part No patterns:
  // 1) Digits + suffix (e.g. 4521011U100, 4520016U100, 1119804S)
  if (/^\d{4,10}[A-Za-z][A-Za-z0-9]{0,5}$/.test(t)) return true;
  // 2) Prefix letters + digits (e.g. A12345, SK119400)
  if (/^[A-Za-z]{1,3}\d{4,10}[A-Za-z0-9]{0,4}$/.test(t)) return true;
  // 3) Pure 5 to 10 digit catalog numbers (e.g. 38007092, 0011194, 4510043, 1119104)
  if (/^\d{5,10}$/.test(t)) return true;
  return false;
}

function normalizeEnquiryLineForBrain(raw: string): string {
  return (raw || '')
    // Join spaced/hyphenated Lapp 45/46 pack codes like "4521011 U100" or "4521011-U100" -> "4521011U100"
    .replace(/\b(4[56]\d{4,6})[\s-]+(U\d{3})\b/gi, '$1$2')
    // Normalize 100I -> 100 I
    .replace(/\b100I\b/gi, '100 I')
    .trim();
}

function extractPartNoFromLine(line: string, allowShortStandalone = false): { partNo?: string; isPurePartLine: boolean; remainingText: string } {
  const clean = normalizeEnquiryLineForBrain(line || '');
  if (!clean) return { isPurePartLine: false, remainingText: '' };

  // Labeled Part No anywhere on line
  const labeled = clean.match(/\b(?:part\s*no\.?|p\s*\/\s*n|item\s*code|cat\.?\s*no\.?|material\s*code|code)\s*[:#=-]?\s*([A-Za-z0-9-]{3,18})/i);
  if (labeled) {
    const cand = labeled[1].trim().replace(/[\s-]+(U\d{3})$/i, '$1');
    const rem = clean.replace(labeled[0], ' ').replace(/\s+/g, ' ').trim();
    return {
      partNo: cand.toUpperCase(),
      isPurePartLine: rem.length === 0,
      remainingText: rem
    };
  }

  // Whole line is a single Part No token (like "4521011U100" or "38007092")
  const singleTok = clean.replace(/^[:#-\s]+|[:#-\s]+$/g, '');
  if (!/\s/.test(singleTok)) {
    if (isPurePartNoCandidate(singleTok)) {
      return { partNo: singleTok.toUpperCase(), isPurePartLine: true, remainingText: '' };
    }
    if (allowShortStandalone && /^\d{3,4}$/.test(singleTok) && !/^(110|220|230|300|415|450|500|600|750|1000)$/.test(singleTok)) {
      return { partNo: singleTok, isPurePartLine: true, remainingText: '' };
    }
  }

  // Inline token scan (scan words while ignoring decimals like 50.00 and specs like 3G6)
  const words = clean.split(/[\s,|;\t()[\]]+/).map(w => w.trim()).filter(Boolean);
  for (const w of words) {
    if (isPurePartNoCandidate(w)) {
      const escaped = w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const rem = clean.replace(new RegExp(`\\b${escaped}\\b`, 'i'), ' ').replace(/\s+/g, ' ').trim();
      return {
        partNo: w.toUpperCase(),
        isPurePartLine: rem.length === 0,
        remainingText: rem
      };
    }
  }

  return { isPurePartLine: false, remainingText: clean };
}

function enrichRequirement(req: ExtractedRequirement): ExtractedRequirement {
  const combined = `${req.partNo || ''} ${req.description || ''}`.trim();
  const specs = extractCoreAndSize(combined);
  const color = req.color || extractColorFromText(combined);
  const series = req.brandOrSeries || extractSeriesFromText(combined);
  const isShielded = req.isShielded ?? /\b(shielded|sheilded|screened|braided|liycy|110\s*cy|cy)\b/i.test(combined);
  return {
    ...req,
    coreCount: req.coreCount || specs.coreCount,
    crossSection: req.crossSection || specs.crossSection,
    color,
    brandOrSeries: series,
    isShielded
  };
}

function splitFlattenedMultiItemLine(text: string): string {
  const unitMatches = text.match(/\b\d+(?:,\d{3})*(?:\.\d+)?\s*(?:mtrs?|meters?|metres?|m|nos?|pcs?|pc|rolls?|rl|sets?)\.?(?=\s|$)/gi) || [];
  const lineCount = (text || '').split(/\r?\n/).filter(l => l.trim().length > 0).length;
  // If a pasted table was flattened into 1 (or very few) lines with 2+ explicit qty+uom tokens,
  // insert row breaks after each <qty> <uom> when followed by another item (serial / partNo / description).
  if (unitMatches.length >= 2 && lineCount <= 2) {
    return text
      .replace(/(\b\d+(?:,\d{3})*(?:\.\d+)?\s*(?:mtrs?|meters?|metres?|nos?|pcs?|pc|rolls?|rl|sets?)\.?)\s+(?=(?:\d{1,3}[.)]?\s+)?[A-Za-z0-9])/gi, '$1\n')
      // Also split before standalone "<qty> Mtrs" if inline? Keep inline qty attached to its row, and break after SL No markers at line starts
      .replace(/(?:^|\n)\s*(\d{1,3})\s+(?=[A-Za-z0-9])/g, (m, sl) => `\n${sl}\n`);
  }
  return text;
}

/**
 * Splits a multi-line / vertical-table customer enquiry OR delimiter-separated table
 * into structured line items (handling Sl.No -> Description -> Part No -> Qty blocks).
 */
export function extractStructuredEnquiryBlocks(text: string): ExtractedRequirement[] {
  const normalizedInput = splitFlattenedMultiItemLine(text || '');
  const rawLines = normalizedInput.split(/\r?\n/);

  const isNoiseHeaderOrFooter = (line: string): boolean => {
    const l = line.trim();
    if (!l) return false;
    if (/^---+\s*(page|sheet)/i.test(l)) return true;
    if (/^(dear\b|hi\b|hello\b|regards|thanks|thank you|sent from|from:|to:|subject:|date:|cc:|warm regards|best regards)/i.test(l)) return true;
    if (/^(sl\.?\s*no\.?|sr\.?\s*no\.?|s\.?\s*no\.?|item\s*no\.?|part\s*no\.?|part\s*number|description|item\s*description|qty|quantity|req\.?\s*qty|uom|unit)(?:\s*[|\t,]\s*(?:part\s*no\.?|description|qty|quantity|uom|unit|make))*$/i.test(l)) return true;
    return false;
  };

  const isSerialLine = (line: string): number | null => {
    const m = line.trim().match(/^(?:sl\.?\s*no\.?|sr\.?\s*no\.?|item)?\s*#?\s*(\d{1,3})[.)]?\s*$/i);
    if (!m) return null;
    const n = parseInt(m[1], 10);
    return n >= 1 && n <= 300 ? n : null;
  };

  // Detect whether input is structured with standalone serial-number divider lines (1, 2, 3...)
  const serialCandidates: number[] = [];
  for (const raw of rawLines) {
    const s = isSerialLine(raw);
    if (s !== null) serialCandidates.push(s);
  }
  const hasSequentialSerials =
    serialCandidates.length >= 2 &&
    serialCandidates[0] <= 5 &&
    serialCandidates.some((n, i) => i > 0 && n === serialCandidates[i - 1] + 1);

  if (hasSequentialSerials) {
    interface BlockAcc {
      serial: number;
      descParts: string[];
      partNo?: string;
      qty?: number;
      uom?: string;
    }
    const blocks: BlockAcc[] = [];
    let current: BlockAcc | null = null;

    for (const raw of rawLines) {
      const trimmed = raw.trim();
      if (!trimmed || isNoiseHeaderOrFooter(trimmed)) continue;

      const ser = isSerialLine(trimmed);
      if (ser !== null) {
        const expectedNext = current ? current.serial + 1 : 1;
        // Only start a new block on matching progression (or next ascending small index)
        if (!current || ser === expectedNext || (ser > current.serial && ser <= current.serial + 3)) {
          if (current) blocks.push(current);
          current = { serial: ser, descParts: [] };
          continue;
        }
      }

      if (!current) {
        current = { serial: 1, descParts: [] };
      }

      const qtyInfo = parseQtyLineOrSuffix(trimmed);
      if (qtyInfo.isPureQtyLine) {
        current.qty = qtyInfo.qty;
        if (qtyInfo.uom) current.uom = qtyInfo.uom;
        continue;
      }

      const partInfo = extractPartNoFromLine(trimmed, !current.partNo && current.descParts.length > 0);
      if (partInfo.isPurePartLine && partInfo.partNo && !current.partNo) {
        current.partNo = partInfo.partNo;
        continue;
      }

      // Mixed line inside serial block
      if (partInfo.partNo && !current.partNo) {
        current.partNo = partInfo.partNo;
      }
      if (qtyInfo.qty !== undefined && current.qty === undefined) {
        current.qty = qtyInfo.qty;
        if (qtyInfo.uom) current.uom = qtyInfo.uom;
      }
      const descChunk = (qtyInfo.qty !== undefined ? qtyInfo.strippedLine : trimmed)
        .replace(/\|/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
      if (descChunk && !isPurePartNoCandidate(descChunk)) {
        current.descParts.push(descChunk);
      }
    }
    if (current) blocks.push(current);

    const grouped = blocks
      .filter(b => b.descParts.length > 0 || b.partNo)
      .map(b => enrichRequirement({
        partNo: b.partNo,
        description: (b.descParts.join(' ') || b.partNo || '').replace(/\s+/g, ' ').trim(),
        quantity: b.qty && b.qty > 0 ? b.qty : 1,
        uom: b.uom || 'M'
      }));

    if (grouped.length > 0) {
      return grouped;
    }
  }

  // Fallback for non-serial vertical blocks OR single-line tabular rows:
  // If a standalone PartNo line or standalone Qty line follows an open description row, merge into it!
  const items: ExtractedRequirement[] = [];
  let pendingItem: { descParts: string[]; partNo?: string; qty?: number; uom?: string; closedByQty?: boolean } | null = null;

  const flushPending = () => {
    if (!pendingItem) return;
    if (pendingItem.descParts.length > 0 || pendingItem.partNo) {
      items.push(enrichRequirement({
        partNo: pendingItem.partNo,
        description: (pendingItem.descParts.join(' ') || pendingItem.partNo || '').replace(/\s+/g, ' ').trim(),
        quantity: pendingItem.qty && pendingItem.qty > 0 ? pendingItem.qty : 1,
        uom: pendingItem.uom
      }));
    }
    pendingItem = null;
  };

  for (const raw of rawLines) {
    const trimmed = raw.trim();
    if (!trimmed) {
      // Blank line can just be a blank Part No slot between Description and Qty!
      // Only flush on blank line if pendingItem already has Qty.
      if (pendingItem?.closedByQty) {
        flushPending();
      }
      continue;
    }
    if (isNoiseHeaderOrFooter(trimmed)) continue;

    // Strip leading serial marker in inline row e.g. "1) 4510043U100..." or "1 | 25 SQ MM..."
    const inlineCleaned = trimmed.replace(/^\d{1,3}\s*[.)|:\t]\s+/, '').trim();
    const qtyInfo = parseQtyLineOrSuffix(inlineCleaned);
    const partInfo = extractPartNoFromLine(inlineCleaned, Boolean(pendingItem && !pendingItem.partNo && !pendingItem.closedByQty));

    if (qtyInfo.isPureQtyLine && pendingItem && pendingItem.qty === undefined) {
      pendingItem.qty = qtyInfo.qty;
      if (qtyInfo.uom) pendingItem.uom = qtyInfo.uom;
      pendingItem.closedByQty = true;
      flushPending();
      continue;
    }

    if (partInfo.isPurePartLine && partInfo.partNo && pendingItem && !pendingItem.partNo && !pendingItem.closedByQty) {
      pendingItem.partNo = partInfo.partNo;
      continue;
    }

    // If previous item was still waiting, and this looks like a new full line item, flush previous first
    if (pendingItem) {
      flushPending();
    }

    const linePart = extractPartNoFromLine(qtyInfo.qty !== undefined ? qtyInfo.strippedLine : inlineCleaned);
    const cleanedDesc = (qtyInfo.qty !== undefined ? qtyInfo.strippedLine : inlineCleaned)
      .replace(/\|/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();

    if (partInfo.isPurePartLine || qtyInfo.isPureQtyLine) {
      pendingItem = {
        descParts: cleanedDesc && !partInfo.isPurePartLine ? [cleanedDesc] : [],
        partNo: linePart.partNo,
        qty: qtyInfo.qty,
        uom: qtyInfo.uom,
        closedByQty: qtyInfo.qty !== undefined
      };
    } else if (qtyInfo.qty !== undefined) {
      // Complete single-line item with description + qty (and optional partNo)
      items.push(enrichRequirement({
        partNo: linePart.partNo,
        description: cleanedDesc || linePart.partNo || inlineCleaned,
        quantity: qtyInfo.qty,
        uom: qtyInfo.uom
      }));
    } else {
      // Line has description (and maybe partNo), wait to see if PartNo / Qty follows on next line(s)
      pendingItem = {
        descParts: cleanedDesc ? [cleanedDesc] : [],
        partNo: linePart.partNo
      };
    }
  }
  flushPending();

  if (items.length > 0) return items;
  return text.trim() ? [enrichRequirement({ description: text.trim(), quantity: 1 })] : [];
}

/**
 * Combines Ollama semantic extraction with deterministic structural block verification
 * so explicit Part Nos and Quantities from tables are never dropped or mismatched.
 */
function reconcileOllamaWithBlocks(aiItems: ExtractedRequirement[], blocks: ExtractedRequirement[]): ExtractedRequirement[] {
  if (blocks.length === 0) return aiItems.map(enrichRequirement);

  // Build lookup of known part numbers from blocks so we never drop an explicit Part No
  const usedBlockIdx = new Set<number>();

  const merged = aiItems.map((ai, idx) => {
    // 1. Find matching deterministic block by explicit Part No or normalized description overlap
    let matchIdx = -1;
    const aiPartUpper = (ai.partNo || '').trim().toUpperCase();
    if (aiPartUpper) {
      matchIdx = blocks.findIndex((b, bi) => !usedBlockIdx.has(bi) && (b.partNo || '').toUpperCase() === aiPartUpper);
    }
    if (matchIdx === -1 && ai.description) {
      const aiWords = ai.description.toLowerCase().replace(/[^a-z0-9\s]/g, ' ').split(/\s+/).filter(w => w.length >= 2);
      let bestScore = 0;
      blocks.forEach((b, bi) => {
        if (usedBlockIdx.has(bi)) return;
        const bText = `${b.partNo || ''} ${b.description}`.toLowerCase();
        const hits = aiWords.filter(w => bText.includes(w)).length;
        const score = aiWords.length > 0 ? hits / aiWords.length : 0;
        if (score > bestScore && score >= 0.4) {
          bestScore = score;
          matchIdx = bi;
        }
      });
    }
    if (matchIdx === -1 && blocks.length === aiItems.length && !usedBlockIdx.has(idx)) {
      matchIdx = idx;
    }

    if (matchIdx !== -1) {
      usedBlockIdx.add(matchIdx);
      const b = blocks[matchIdx];
      return enrichRequirement({
        ...ai,
        partNo: ai.partNo && !/^(\d+\.\d+|qty|mtrs?)$/i.test(ai.partNo) ? ai.partNo : b.partNo,
        description: ai.description && ai.description.length >= b.description.length * 0.6 ? ai.description : b.description,
        quantity: (ai.quantity && ai.quantity > 1) || !b.quantity ? (ai.quantity || 1) : b.quantity,
        uom: ai.uom || b.uom,
        coreCount: ai.coreCount || b.coreCount,
        crossSection: ai.crossSection || b.crossSection,
        color: ai.color || b.color,
        brandOrSeries: ai.brandOrSeries || b.brandOrSeries,
        isShielded: ai.isShielded ?? b.isShielded
      });
    }

    return enrichRequirement(ai);
  });

  // Append any deterministic blocks containing a concrete partNo or substantial description that Ollama completely skipped
  blocks.forEach((b, bi) => {
    if (!usedBlockIdx.has(bi) && (b.partNo || b.description.length >= 6)) {
      const alreadyExists = merged.some(m =>
        (b.partNo && m.partNo && m.partNo.toUpperCase() === b.partNo.toUpperCase()) ||
        m.description.toLowerCase() === b.description.toLowerCase()
      );
      if (!alreadyExists && blocks.length > aiItems.length) {
        merged.push(b);
      }
    }
  });

  return merged;
}

/**
 * Siddhi Local Brain Extraction Engine: extracts Part No, Description, Required Qty & specs
 * instantaneously in-browser (<15ms, zero external AI APIs, works on any workstation like Vandita's).
 * Optionally calls local Ollama ONLY if the user explicitly enabled Ollama in Settings.
 */
export async function extractRequirementsWithDetails(
  text: string,
  modelOverride?: string
): Promise<ExtractionPipelineResult> {
  if (!text || !text.trim()) {
    return { items: [], engineUsed: 'Siddhi Local Brain' };
  }

  // Always run fast in-browser Siddhi Local Brain first (<5ms, zero hallucinations, zero latency)
  const brainItems = extractStructuredEnquiryBlocks(text);
  const cfg = getOllamaConfig();

  // Optional local Ollama pass ONLY if explicitly opted-in in Settings
  if (!cfg.enableOllama && !modelOverride) {
    return {
      items: brainItems,
      engineUsed: 'Siddhi Local Brain',
      notice: `Extracted ${brainItems.length} item(s) instantaneously via Siddhi Local Brain (zero latency, works on every PC).`
    };
  }

  const preGroupedHint = brainItems.length > 0
    ? `\n\nPre-parsed rows (preserve Part Nos & Qty):\n${JSON.stringify(brainItems.map((b, i) => ({
        row: i + 1,
        partNo: b.partNo || null,
        description: b.description,
        quantity: b.quantity || 1
      })))}`
    : '';

  try {
    const { text: rawResp, modelUsed } = await callLocalOllamaChat(
      [
        { role: 'system', content: SIDDHI_EXTRACTION_SYSTEM_PROMPT },
        {
          role: 'user',
          content: `Extract every enquiry product item (Part No, Description, Required Qty, Specs) from this customer enquiry as a JSON array:\n\n${text.slice(0, 12000)}${preGroupedHint}`
        }
      ],
      modelOverride,
      30000
    );

    const parsed = JSON.parse(cleanOllamaJson(rawResp));
    const arr = Array.isArray(parsed) ? parsed : (Array.isArray(parsed?.items) ? parsed.items : [parsed]);
    const valid: ExtractedRequirement[] = arr
      .filter((x: any) => x && (x.partNo || x.description))
      .map((x: any) => ({
        partNo: x.partNo ? String(x.partNo).trim() : undefined,
        description: String(x.description || x.partNo || '').trim(),
        quantity: Number(x.quantity) > 0 ? Number(x.quantity) : 1,
        uom: x.uom ? normalizeUom(String(x.uom)) : undefined,
        brandOrSeries: x.brandOrSeries || undefined,
        coreCount: x.coreCount ? String(x.coreCount) : undefined,
        crossSection: x.crossSection ? String(x.crossSection).replace(',', '.') : undefined,
        isShielded: Boolean(x.isShielded),
        color: x.color || undefined,
        voltage: x.voltage || undefined,
        remarks: x.remarks || undefined
      }));

    if (valid.length > 0) {
      const finalItems = reconcileOllamaWithBlocks(valid, brainItems);
      return { items: finalItems, engineUsed: 'Ollama', modelUsed };
    }
  } catch (err: any) {
    console.warn('Optional Ollama step skipped/failed, returning Siddhi Local Brain result:', err?.message);
  }

  return {
    items: brainItems,
    engineUsed: 'Siddhi Local Brain'
  };
}

export async function extractRequirementsFromText(text: string): Promise<ExtractedRequirement[]> {
  const res = await extractRequirementsWithDetails(text);
  return res.items;
}

/**
 * Local deterministic fallback parser — runs inside browser with ZERO network/AI calls.
 */
export function fallbackLocalLineExtract(text: string): ExtractedRequirement[] {
  return extractStructuredEnquiryBlocks(text);
}

async function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      const result = String(reader.result || '');
      resolve(result.split(',')[1] || '');
    };
    reader.onerror = () => reject(new Error('Failed to read image file locally.'));
    reader.readAsDataURL(file);
  });
}

/**
 * Extracts enquiry items from an image strictly locally using an Ollama Vision model (if installed).
 * Never sends customer images to any external cloud AI API.
 */
export async function extractRequirementsFromImage(imageFile: File): Promise<ExtractedRequirement[]> {
  const status = await checkOllamaStatus();
  if (!status.connected) {
    throw new Error(
      `${status.error || 'Local Ollama server is not running.'} External cloud AI is disabled for privacy. Please start Ollama locally or paste text / upload PDF or Excel.`
    );
  }

  const visionModel = status.models.find(m => /llava|vision|minicpm-v|qwen2\.5vl|moondream/i.test(m));
  if (!visionModel) {
    throw new Error(
      `Image OCR requires a local Ollama vision model (e.g. "ollama pull llava" or "ollama pull llama3.2-vision"). Currently installed local models (${status.models.join(', ')}) are text-only. Please upload PDF / Excel or paste enquiry text.`
    );
  }

  const base64Img = await fileToBase64(imageFile);
  const { text: rawResp } = await callLocalOllamaChat(
    [
      { role: 'system', content: SIDDHI_EXTRACTION_SYSTEM_PROMPT },
      {
        role: 'user',
        content: 'Extract every product row (Part No, Description, Required Qty, Specs) visible in this customer enquiry image as a JSON array.',
        images: [base64Img]
      }
    ],
    visionModel,
    60000
  );

  const parsed = JSON.parse(cleanOllamaJson(rawResp));
  return Array.isArray(parsed) ? parsed : [parsed];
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
  usedOllama: boolean;
  modelUsed?: string;
}

/**
 * Parses a single messy customer search query using local Ollama (never external AI APIs),
 * falling back instantly to local deterministic parsing for crisp codes or offline mode.
 */
export async function parseSearchQueryWithAI(query: string): Promise<AISearchIntent> {
  const local = fallbackLocalLineExtract(query)[0] || { description: query };
  const trimmed = (query || '').trim();
  const cfg = getOllamaConfig();
  if (trimmed.length < 3 || !cfg.enableOllama) {
    return { ...local, usedOllama: false };
  }

  // Skip LLM latency for pure/clean part code inputs (local rules handle 00-prefix & 45/46 U100 instantly)
  if (/^[A-Za-z0-9\-_]{2,14}$/.test(trimmed)) {
    return { partNo: trimmed, description: trimmed, usedOllama: false };
  }

  try {
    const status = await checkOllamaStatus();
    if (!status.connected) {
      return { ...local, usedOllama: false };
    }

    const { text: rawResp, modelUsed } = await callLocalOllamaChat(
      [
        {
          role: 'system',
          content: `You normalize a single industrial cable enquiry string strictly for searching our local product database. Never invent Part Numbers. Return ONLY a JSON object with keys: partNo (string|null), description (corrected keywords string), brandOrSeries (string|null), coreCount (string|null), crossSection (string|null), isShielded (boolean), color (string|null), voltage (string|null).`
        },
        { role: 'user', content: `Customer search query: ${trimmed}` }
      ],
      status.selectedModel,
      12000
    );

    const obj = JSON.parse(cleanOllamaJson(rawResp));
    return {
      partNo: obj.partNo || local.partNo,
      description: obj.description || trimmed,
      brandOrSeries: obj.brandOrSeries || undefined,
      coreCount: obj.coreCount ? String(obj.coreCount) : local.coreCount,
      crossSection: obj.crossSection ? String(obj.crossSection).replace(',', '.') : local.crossSection,
      isShielded: Boolean(obj.isShielded ?? local.isShielded),
      color: obj.color || undefined,
      voltage: obj.voltage || undefined,
      usedOllama: true,
      modelUsed
    };
  } catch {
    return { ...local, usedOllama: false };
  }
}

export interface AICandidateRankHint {
  productId: number;
  boost: number;
  reason: string;
}

/**
 * Local Ollama candidate re-ranking strictly constrained to approved local product IDs
 * retrieved from Siddhi's database. Never accepts or invents external Part Numbers.
 */
export async function rankLocalCandidatesWithAI(
  query: string,
  candidates: Product[]
): Promise<AICandidateRankHint[]> {
  const cfg = getOllamaConfig();
  if (!cfg.enableOllama || !candidates || candidates.length <= 1) return [];

  try {
    const status = await checkOllamaStatus();
    if (!status.connected) return [];

    const shortlist = candidates.slice(0, 15).map(p => ({
      id: p.id,
      partNo: p.partNo,
      description: p.description,
      uom: p.uom
    }));

    const { text: rawResp } = await callLocalOllamaChat(
      [
        {
          role: 'system',
          content: `You rank matching products strictly from Siddhi's local database candidates below. You MUST ONLY return product IDs present in the input JSON. Never invent a Part Number. Return ONLY a JSON array: [{"id": number, "relevanceScore": 0-100, "reason": "short explanation"}].`
        },
        {
          role: 'user',
          content: `Requirement: "${query}"\n\nApproved Local Catalog Candidates:\n${JSON.stringify(shortlist)}`
        }
      ],
      status.selectedModel,
      15000
    );

    const parsed = JSON.parse(cleanOllamaJson(rawResp));
    if (!Array.isArray(parsed)) return [];

    const validIds = new Set(shortlist.map(c => c.id));
    return parsed
      .filter((x: any) => validIds.has(Number(x.id)))
      .map((x: any) => ({
        productId: Number(x.id),
        boost: Math.max(0, Math.min(25, Math.round((Number(x.relevanceScore) || 0) * 0.25))),
        reason: String(x.reason || `Local Ollama (${status.selectedModel}) match`)
      }));
  } catch {
    return [];
  }
}
