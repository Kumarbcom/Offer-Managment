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

export function getOllamaConfig(): { endpoint: string; model: string } {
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
        model: parsed.model || 'qwen2.5:7b'
      };
    }
  } catch (_) {}

  return { endpoint: defaultEndpoint, model: 'qwen2.5:7b' };
}

export function saveOllamaConfig(cfg: Partial<{ endpoint: string; model: string }>) {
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
  timeoutMs = 35000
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
          temperature: 0.1,
          num_ctx: 8192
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

const SIDDHI_EXTRACTION_SYSTEM_PROMPT = `You are the Siddhi AI Extraction Engine running strictly locally via Ollama.
PRIVACY & CATALOG RULES:
- Never access external URLs or invent Part Numbers from outside memory.
- Extract ONLY items explicitly requested in the customer enquiry text/attachment.
- If a Part Number looks incomplete or short (< 5 chars), keep it verbatim so our local catalog matcher applies Siddhi's catalog rules (45/46->U100, <5 chars->00 prefix, Shielded->LiYCY/110 CY).
- Fix obvious spelling typos in cable names (e.g. "Olfex"->"OLFLEX", "Uniplys"->"UNIPLUS", "Sheilded"->"Shielded", "Unitronik"->"UNITRONIC", "Clasic"->"CLASSIC").

Return ONLY a valid JSON array of objects. Each object must have:
- "partNo": string or null
- "description": string (clear item description including specs)
- "quantity": number (required qty/length; default 1 if unspecified)
- "uom": string (e.g. "M", "PC", "NO")
- "brandOrSeries": string or null
- "coreCount": string or null (e.g. "4", "1P", "12x2")
- "crossSection": string or null (e.g. "0.75", "1.5", "2.5")
- "isShielded": boolean
- "color": string or null
- "voltage": string or null
- "remarks": string or null`;

export interface ExtractionPipelineResult {
  items: ExtractedRequirement[];
  engineUsed: 'Ollama' | 'Local Parser';
  modelUsed?: string;
  notice?: string;
}

/**
 * Siddhi AI Extraction Engine: extracts Part No, Description, Required Qty & specs
 * strictly locally through Ollama (never external AI APIs), with local parser fallback.
 */
export async function extractRequirementsWithDetails(
  text: string,
  modelOverride?: string
): Promise<ExtractionPipelineResult> {
  if (!text || !text.trim()) {
    return { items: [], engineUsed: 'Local Parser' };
  }

  try {
    const { text: rawResp, modelUsed } = await callLocalOllamaChat(
      [
        { role: 'system', content: SIDDHI_EXTRACTION_SYSTEM_PROMPT },
        {
          role: 'user',
          content: `Extract every enquiry line item (Part No, Description, Required Qty, Specs) from this customer enquiry as a JSON array:\n\n${text.slice(0, 12000)}`
        }
      ],
      modelOverride
    );

    const parsed = JSON.parse(cleanOllamaJson(rawResp));
    const arr = Array.isArray(parsed) ? parsed : (Array.isArray(parsed?.items) ? parsed.items : [parsed]);
    const valid = arr
      .filter((x: any) => x && (x.partNo || x.description))
      .map((x: any) => ({
        partNo: x.partNo ? String(x.partNo).trim() : undefined,
        description: String(x.description || x.partNo || '').trim(),
        quantity: Number(x.quantity) > 0 ? Number(x.quantity) : 1,
        uom: x.uom ? String(x.uom) : undefined,
        brandOrSeries: x.brandOrSeries || undefined,
        coreCount: x.coreCount ? String(x.coreCount) : undefined,
        crossSection: x.crossSection ? String(x.crossSection).replace(',', '.') : undefined,
        isShielded: Boolean(x.isShielded),
        color: x.color || undefined,
        voltage: x.voltage || undefined,
        remarks: x.remarks || undefined
      }));

    if (valid.length > 0) {
      return { items: valid, engineUsed: 'Ollama', modelUsed };
    }
  } catch (err: any) {
    console.warn('Local Ollama extraction unavailable/failed, using local deterministic parser:', err?.message);
    return {
      items: fallbackLocalLineExtract(text),
      engineUsed: 'Local Parser',
      notice: `${err?.message || 'Ollama unreachable'} — used built-in offline browser parser (zero external AI calls).`
    };
  }

  return {
    items: fallbackLocalLineExtract(text),
    engineUsed: 'Local Parser'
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
  const lines = (text || '')
    .split(/\r?\n/)
    .map(l => l.trim())
    .filter(l => l.length >= 2 && !/^---+\s*(page|sheet)/i.test(l));

  if (lines.length === 0 && text.trim()) {
    return [{ description: text.trim(), quantity: 1 }];
  }

  const results: ExtractedRequirement[] = [];
  for (const line of lines) {
    // Skip obvious email greetings / signature noise lines
    if (/^(dear\b|hi\b|hello\b|regards|thanks|thank you|sent from|from:|to:|subject:|date:|cc:)/i.test(line)) {
      continue;
    }

    const qtyMatch =
      line.match(/(?:qty|quantity|req|nos|mtr|mtrs|m|pcs|pc|rl)\s*[:=-]?\s*(\d+(?:\.\d+)?)/i) ||
      line.match(/(?:\||\t|\s{2,})(\d+(?:\.\d+)?)\s*(?:mtr|mtrs|meters|m|nos|pc|pcs|rl|rolls)?\s*$/i);

    const partMatch = line.match(/\b([0-9]{3,12}[A-Za-z0-9]{0,5}|[A-Za-z]{1,2}[0-9]{4,8}[A-Za-z0-9]*)\b/);
    const isShielded = /\b(shielded|sheilded|screened|braided|liycy|110\s*cy|cy)\b/i.test(line);
    const specMatch = line.match(/(\d+(?:\s*[Pp])?)\s*[GgXx×*cC]\s*(\d+(?:[.,]\d+)?)/);

    const qty = qtyMatch ? parseFloat(qtyMatch[1]) : 1;
    results.push({
      partNo: partMatch ? partMatch[1] : undefined,
      description: line.replace(/\|/g, ' ').replace(/\s+/g, ' ').trim(),
      quantity: !isNaN(qty) && qty > 0 ? qty : 1,
      coreCount: specMatch ? specMatch[1].replace(/\s+/g, '') : undefined,
      crossSection: specMatch ? specMatch[2].replace(',', '.') : undefined,
      isShielded
    });
  }

  return results.length > 0 ? results : [{ description: text.trim(), quantity: 1 }];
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
  if (trimmed.length < 3) {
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
  if (!candidates || candidates.length <= 1) return [];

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
