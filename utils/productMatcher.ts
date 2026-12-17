import Fuse from 'fuse.js';
import type { Product } from '../types';
import { searchProductsSmartCandidates, type SmartCandidateQuerySpec } from '../supabase';
import { parseSearchQueryWithAI, rankLocalCandidatesWithAI, type ExtractedRequirement } from './aiService';

export interface CandidateMatch {
  product: Product;
  confidence: number; // 0 to 100
  confidenceLevel: 'High' | 'Medium' | 'Low';
  matchReasons: string[];
}

export type ResolutionStatus = 'exact' | 'confident' | 'ambiguous' | 'uncertain' | 'not_found';

export interface MatchResult {
  extractedPartNo: string | undefined;
  originalDescription: string;
  matchedProduct: Product | null; // ONLY populated when exact or unambiguously confident; NEVER auto-assumes uncertain!
  requestedQuantity: number | undefined;
  status: ResolutionStatus;
  confidence: number;
  matchReasons: string[];
  alternatives: CandidateMatch[];
  appliedRules: string[];
  shieldedFallbackNote?: string;
}

export interface SmartSearchResponse {
  query: string;
  appliedRules: string[];
  shieldedFallbackNote?: string;
  status: ResolutionStatus;
  candidates: CandidateMatch[];
  parsedSpecs: {
    partNoTokens: string[];
    normalizedDescription: string;
    cores?: string;
    crossSection?: string;
    isPair?: boolean;
    isShielded: boolean;
    seriesTokens: string[];
  };
}

const SPELLING_CORRECTIONS: [RegExp, string, string][] = [
  [/\b(oelflex|olfex|ollflex|olflx|olflexx|oleflex|ölfelx)\b/gi, 'OLFLEX', 'Typo fixed → ÖLFLEX'],
  [/\b(unitronik|unutronic|unitrnic|unitronc)\b/gi, 'UNITRONIC', 'Typo fixed → UNITRONIC'],
  [/\b(uniplys|uniplis|unipluse|unipuls)\b/gi, 'UNIPLUS', 'Typo fixed → UNIPLUS'],
  [/\b(clasic|classik|clssic|clasc)\b/gi, 'CLASSIC', 'Typo fixed → CLASSIC'],
  [/\b(etherlin|ethrline|etherlne)\b/gi, 'ETHERLINE', 'Typo fixed → ETHERLINE'],
  [/\b(silvin|slvyn|silvyn|sylvyn)\b/gi, 'SILVYN', 'Typo fixed → SILVYN'],
  [/\b(skintp|skintop|skntop)\b/gi, 'SKINTOP', 'Typo fixed → SKINTOP'],
  [/\b(hituff|hituf|hituv)\b/gi, 'HITUF', 'Typo fixed → HITUF'],
  [/\b(sheilded|shilded|shelded|shieldd|screend)\b/gi, 'SHIELDED', 'Typo fixed → SHIELDED'],
  [/\b(liyci|lycy|liyycy|li-ycy)\b/gi, 'LIYCY', 'Typo fixed → LIYCY'],
  [/\b(epicc|epick)\b/gi, 'EPIC', 'Typo fixed → EPIC'],
  [/\b(fleximrk|flximark)\b/gi, 'FLEXIMARK', 'Typo fixed → FLEXIMARK'],
  [/\b(polycb|policab)\b/gi, 'POLYCAB', 'Typo fixed → POLYCAB'],
  [/\b(menekes|menneks|menekes)\b/gi, 'MENNEKES', 'Typo fixed → MENNEKES'],
  [/\b(infr|infar)\b/gi, 'INFRA', 'Typo fixed → INFRA'],
];

const KNOWN_SERIES = [
  'OLFLEX', 'CLASSIC', 'UNIPLUS', 'UNITRONIC', 'LIYCY', 'LIYY', '110 CY', '110',
  'ETHERLINE', 'SILVYN', 'SKINTOP', 'HITUF', 'EPIC', 'FLEXIMARK', 'INFRA', 'CONTROL',
  'POWER', 'FRLS', 'SOLAR', 'HEAT', 'SERVO', 'ROBOT', 'FD', 'EB', 'CY', 'SY',
  'POLYCAB', 'EATON', 'HAGER', 'MENNEKES', 'PARTEX', 'LUKER', 'LAPP'
];

const COLOR_MAP: Record<string, string[]> = {
  BK: ['bk', 'black', 'blk'],
  RD: ['rd', 'red'],
  BU: ['bu', 'blue', 'bl'],
  GY: ['gy', 'grey', 'gray'],
  BN: ['bn', 'brown', 'brn'],
  WH: ['wh', 'white', 'wht'],
  GN: ['gn', 'green', 'grn'],
  GNYE: ['gnye', 'green/yellow', 'green yellow', 'yg'],
  YE: ['ye', 'yellow', 'ylw'],
  OG: ['og', 'orange', 'org'],
  VT: ['vt', 'violet', 'purple'],
  PK: ['pk', 'pink']
};

function foldUmlauts(s: string): string {
  return (s || '')
    .replace(/ö/gi, 'o')
    .replace(/ä/gi, 'a')
    .replace(/ü/gi, 'u')
    .replace(/®|™/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export function extractTechSpecs(rawText: string) {
  let text = rawText || '';
  const corrections: string[] = [];

  for (const [rx, replacement, note] of SPELLING_CORRECTIONS) {
    if (rx.test(text)) {
      text = text.replace(rx, replacement);
      if (!corrections.includes(note)) corrections.push(note);
    }
  }

  const foldedUpper = foldUmlauts(text).toUpperCase();

  // Detect shielded intent
  const isShielded = /\b(SHIELDED|SCREENED|BRAIDED|TINNED\s*COPPER\s*BRAID|LIYCY|LI2YCY|110\s*CY|CY)\b/i.test(foldedUpper);

  // Extract pair / multi-core conductor specs:
  // Examples: "12x2x0,25", "1Px2.5", "4G0.75", "4G 0,75", "3 x 10", "4 core 1.5 sqmm", "2C x 0.5"
  let cores: string | undefined;
  let crossSection: string | undefined;
  let isPair = false;

  const pairMatch = foldedUpper.match(/\b(\d+)\s*(?:X|×|\*)\s*2\s*(?:X|×|\*)\s*(\d+(?:[.,]\d+)?)/) ||
                    foldedUpper.match(/\b(\d+)\s*P(?:AIR|AIRS)?\s*[X×*]?\s*(\d+(?:[.,]\d+)?)/);
  if (pairMatch) {
    isPair = true;
    cores = pairMatch[1];
    crossSection = pairMatch[2].replace(',', '.');
  } else {
    const stdMatch = foldedUpper.match(/\b(\d+)\s*(?:[GX×*]|C(?:ORES?)?|CORE)\s*[X×*]?\s*(\d+(?:[.,]\d+)?)/);
    if (stdMatch) {
      cores = stdMatch[1];
      crossSection = stdMatch[2].replace(',', '.');
    } else {
      const wordsSpec = foldedUpper.match(/\b(\d+)\s*CORES?\b.*?\b(\d+(?:[.,]\d+)?)\s*(?:SQ\.?\s*MM|SQMM|MM2|MM²)?\b/);
      if (wordsSpec) {
        cores = wordsSpec[1];
        crossSection = wordsSpec[2].replace(',', '.');
      } else if (/\bSINGLE\s*CORE\b/i.test(foldedUpper)) {
        cores = '1';
        const csSq = foldedUpper.match(/\b(\d+(?:[.,]\d+)?)\s*(?:SQ\.?\s*MM|SQMM|MM2|MM²)\b/) || foldedUpper.match(/\b(\d+(?:[.,]\d+)?)\s+(?=SINGLE\s*CORE)/);
        if (csSq) crossSection = csSq[1].replace(',', '.');
      } else {
        const revSpec = foldedUpper.match(/\b(\d+(?:[.,]\d+)?)\s*(?:SQ\.?\s*MM|SQMM|MM2|MM²)\b.*?\b(\d+)\s*CORES?\b/);
        if (revSpec) {
          cores = revSpec[2];
          crossSection = revSpec[1].replace(',', '.');
        }
      }
    }
  }

  // Build regex that matches dot or comma cross-section in catalog (e.g. 4G0,75 or 4G0.75 or 4 X 0.75)
  let specSizePattern: string | undefined;
  if (cores && crossSection) {
    const csEscaped = crossSection.replace('.', '[.,]');
    if (isPair) {
      specSizePattern = `${cores}\\s*(?:[Pp]\\s*[xX×]?|[xX×]\\s*2\\s*[xX×])\\s*${csEscaped}`;
    } else {
      specSizePattern = `${cores}\\s*[GgXx×]\\s*${csEscaped}(?:\\.0+)?(?:[^0-9.]|$)`;
    }
  }

  // Extract part number-like tokens from query
  const rawTokens = text.split(/[\s,;/]+/).map(t => t.trim()).filter(Boolean);
  const partNoTokens: string[] = [];
  for (const tok of rawTokens) {
    // Skip decimals like 50.00 or 0.75 so they never become fake part numbers like "5000"
    if (/^\d+[.,]\d+$/.test(tok)) continue;
    const cleanTok = tok.replace(/[^A-Za-z0-9]/g, '');
    if (!cleanTok) continue;
    // Looks like part number: >=3 digits or starts with 45/46 or digits+U100/S/A etc., avoid matching pure voltage like 1100V or year
    if (
      (/^\d{3,12}([A-Za-z]\d{1,4})?$/.test(cleanTok) && !/^(110|220|230|300|415|450|500|600|750|1000|1100|202\d)$/.test(cleanTok)) ||
      (/^[A-Za-z]{0,2}\d{4,10}[A-Za-z0-9]*$/.test(cleanTok))
    ) {
      if (!partNoTokens.includes(cleanTok)) partNoTokens.push(cleanTok);
    }
  }

  // Detect series tokens present
  const foldedNormalizedSeries = foldedUpper.replace(/\b100\s*I\b/g, '100 I');
  const seriesTokens = KNOWN_SERIES.filter(s => foldedNormalizedSeries.includes(s) && s !== 'LAPP');
  if (/\b100\s*I\b/.test(foldedUpper) && !seriesTokens.includes('100 I')) {
    seriesTokens.push('100 I');
  }

  // Detect color
  let detectedColor: string | undefined;
  for (const [code, aliases] of Object.entries(COLOR_MAP)) {
    if (aliases.some(a => new RegExp(`\\b${a}\\b`, 'i').test(foldedUpper))) {
      detectedColor = code;
      break;
    }
  }

  return {
    normalizedDescription: text.trim(),
    foldedUpper,
    corrections,
    isShielded,
    cores,
    crossSection,
    isPair,
    specSizePattern,
    partNoTokens,
    seriesTokens,
    detectedColor
  };
}

/**
 * Expands a single raw Part No input according to the business rules:
 * 1. If length < 5 chars -> prepend '00' and search both raw & '00' + partNo
 * 2. If starts with '45' or '46' -> include 'U100' variant and prioritize U100
 */
function expandPartNoRules(partNoRaw: string) {
  const clean = (partNoRaw || '').trim().replace(/\s+/g, '');
  const upper = clean.toUpperCase();
  const candidates: string[] = [];
  const prefixes: string[] = [];
  const substrings: string[] = [];
  const rulesApplied: string[] = [];

  if (!upper) {
    return { clean, upper, candidates, prefixes, substrings, rulesApplied, isShortCode: false, is4546: false };
  }

  candidates.push(clean, upper);
  prefixes.push(upper);

  // RULE 1: Length < 5 characters -> add 00 in front
  const isShortCode = upper.length > 0 && upper.length < 5;
  if (isShortCode) {
    const padded = `00${upper}`;
    candidates.push(padded);
    prefixes.push(padded);
    substrings.push(upper);
    rulesApplied.push(`Short Part No (<5 chars) "${upper}" → Added "00" prefix ("${padded}")`);
  } else if (/^\d{5,6}$/.test(upper) && !upper.startsWith('00')) {
    // Also helpful for 5-digit incomplete codes that have 00 in catalog (e.g. 35806 -> 0035806)
    candidates.push(`00${upper}`);
    prefixes.push(`00${upper}`);
  }

  // RULE 2: Starts with 45 or 46 -> prioritize U100 product
  const is4546 = /^(45|46)/.test(upper);
  if (is4546) {
    if (!upper.endsWith('U100') && !/U\d{3}$/.test(upper)) {
      candidates.push(`${upper}U100`);
      prefixes.push(`${upper}`);
      rulesApplied.push(`45/46 Series "${upper}" → Prioritizing U100 products`);
    }
  }

  if (upper.length >= 4) {
    substrings.push(upper);
  }

  return { clean, upper, candidates, prefixes, substrings, rulesApplied, isShortCode, is4546 };
}

function buildQuerySpecFromInput(
  rawQuery: string,
  extractedPartNo?: string,
  extraBrandOrSeries?: string
): { spec: SmartCandidateQuerySpec; parsed: ReturnType<typeof extractTechSpecs>; partExpansion: ReturnType<typeof expandPartNoRules>; appliedRules: string[] } {
  const parsed = extractTechSpecs(`${extraBrandOrSeries ? extraBrandOrSeries + ' ' : ''}${rawQuery}`);
  const primaryPart = extractedPartNo?.trim() || parsed.partNoTokens[0] || '';
  const partExpansion = expandPartNoRules(primaryPart);

  const partNoCandidates = [...partExpansion.candidates];
  const partNoPrefixes = [...partExpansion.prefixes];
  const partNoSubstrings = [...partExpansion.substrings];

  // Expand any additional numeric tokens found in query
  for (const t of parsed.partNoTokens) {
    const exp = expandPartNoRules(t);
    partNoCandidates.push(...exp.candidates);
    partNoPrefixes.push(...exp.prefixes);
    partNoSubstrings.push(...exp.substrings);
  }

  const descRegexPatterns: string[] = [];
  const descIlikeTerms: string[] = [];

  if (parsed.specSizePattern) {
    descRegexPatterns.push(parsed.specSizePattern);
  }

  // Add meaningful series/keyword search terms (skip generic noise words)
  const stopWords = new Set(['cable', 'cables', 'wire', 'wires', 'lapp', 'shielded', 'sqmm', 'sq', 'mm', 'mtr', 'mtrs', 'nos', 'core', 'cores', 'qty', 'need', 'please', 'quote', 'for', 'with', 'and', 'the']);
  const meaningfulWords = parsed.foldedUpper
    .split(/[\s,;/]+/)
    .map(w => w.replace(/[^A-Za-z0-9.]/g, ''))
    .filter(w => w.length >= 3 && !stopWords.has(w.toLowerCase()) && !parsed.partNoTokens.includes(w));

  for (const st of parsed.seriesTokens) {
    if (!descIlikeTerms.includes(st)) descIlikeTerms.push(st);
  }
  for (const w of meaningfulWords.slice(0, 4)) {
    if (!descIlikeTerms.includes(w)) descIlikeTerms.push(w);
  }

  // If combo of series + size spec, build a fast combined regex so Postgres narrows immediately
  if (parsed.seriesTokens.length > 0 && parsed.specSizePattern) {
    const mainSeries = parsed.seriesTokens[0].replace(/\s+/g, '\\s*');
    descRegexPatterns.unshift(`${mainSeries}.*${parsed.specSizePattern}`);
  }

  const appliedRules = [
    ...parsed.corrections,
    ...partExpansion.rulesApplied
  ];
  if (parsed.isShielded) {
    appliedRules.push('Shielded keyword detected → Check LIYCY first, suggest 110 CY if size unavailable');
  }

  const spec: SmartCandidateQuerySpec = {
    rawQuery,
    partNoCandidates: Array.from(new Set(partNoCandidates)),
    partNoPrefixes: Array.from(new Set(partNoPrefixes)),
    partNoSubstrings: Array.from(new Set(partNoSubstrings)),
    descRegexPatterns: Array.from(new Set(descRegexPatterns)),
    descIlikeTerms: Array.from(new Set(descIlikeTerms)),
    includeLiYCY: parsed.isShielded,
    include110CY: parsed.isShielded,
    specSizePattern: parsed.specSizePattern
  };

  return { spec, parsed, partExpansion, appliedRules };
}

function doesProductMatchSizeSpec(productDesc: string, cores?: string, crossSection?: string, isPair?: boolean): boolean {
  if (!cores || !crossSection) return false;
  const upper = foldUmlauts(productDesc).toUpperCase().replace(/,/g, '.');
  const csEsc = crossSection.replace('.', '\\.');
  if (isPair) {
    const rx = new RegExp(`\\b${cores}\\s*(?:P\\s*[X×]?|X\\s*2\\s*X)\\s*${csEsc}(?:\\.0+)?(?:[^0-9.]|$)`, 'i');
    return rx.test(upper);
  }
  const rx = new RegExp(`\\b${cores}\\s*[GX×]\\s*${csEsc}(?:\\.0+)?(?:[^0-9.]|$)`, 'i');
  return rx.test(upper);
}

function scoreLocalCandidates(
  candidates: Product[],
  rawQuery: string,
  parsed: ReturnType<typeof extractTechSpecs>,
  partExpansion: ReturnType<typeof expandPartNoRules>
): { scored: CandidateMatch[]; shieldedFallbackNote?: string } {
  const queryUpper = partExpansion.upper;
  const queryPadded00 = partExpansion.isShortCode ? `00${queryUpper}` : '';
  const is4546 = partExpansion.is4546;
  const hasExplicitLengthSuffix = /U\d{3}$/i.test(queryUpper);
  const hasU100ExactVariant = Boolean(
    queryUpper &&
    is4546 &&
    !hasExplicitLengthSuffix &&
    candidates.some(c => (c.partNo || '').trim().toUpperCase() === `${queryUpper}U100`)
  );

  // Determine LIYCY size availability when Shielded is requested
  let liycyHasSizeMatch = false;
  if (parsed.isShielded) {
    if (parsed.cores && parsed.crossSection) {
      liycyHasSizeMatch = candidates.some(p => {
        const d = foldUmlauts(p.description || '').toUpperCase();
        return d.includes('LIYCY') && doesProductMatchSizeSpec(d, parsed.cores, parsed.crossSection, parsed.isPair);
      });
    } else {
      liycyHasSizeMatch = candidates.some(p => foldUmlauts(p.description || '').toUpperCase().includes('LIYCY'));
    }
  }

  let shieldedFallbackNote: string | undefined;
  if (parsed.isShielded && parsed.cores && parsed.crossSection && !liycyHasSizeMatch) {
    const has110CY = candidates.some(p => {
      const d = foldUmlauts(p.description || '').toUpperCase();
      return /110\s*CY/.test(d) && doesProductMatchSizeSpec(d, parsed.cores, parsed.crossSection, parsed.isPair);
    });
    if (has110CY) {
      shieldedFallbackNote = `Size ${parsed.cores}×${parsed.crossSection} mm² is not available in LIYCY in the local catalog — suggesting ÖLFLEX® 110 CY equivalents.`;
    } else {
      shieldedFallbackNote = `Size ${parsed.cores}×${parsed.crossSection} mm² was not found in LIYCY — showing available 110 CY / shielded alternatives.`;
    }
  }

  // Also compute Fuse fuzzy similarity scores across candidates
  const fuse = new Fuse(candidates, {
    includeScore: true,
    threshold: 0.65,
    ignoreLocation: true,
    keys: [
      { name: 'partNo', weight: 1.5 },
      { name: 'description', weight: 1.2 }
    ]
  });
  const fuseMap = new Map<number, number>();
  const fuseInput = [partExpansion.clean, parsed.normalizedDescription].filter(Boolean).join(' ').trim();
  if (fuseInput) {
    for (const res of fuse.search(fuseInput)) {
      const sim = Math.max(0, Math.round((1 - (res.score ?? 1)) * 100));
      if (res.item.id) fuseMap.set(res.item.id, sim);
    }
  }

  const noiseWords = new Set(['cable', 'cables', 'wire', 'wires', 'lapp', 'shielded', 'sheilded', 'sqmm', 'sq', 'mm', 'mtr', 'nos', 'core', 'cores']);
  const queryWords = parsed.foldedUpper
    .split(/[\s,;/\-]+/)
    .map(w => w.trim())
    .filter(w => w.length >= 2 && !noiseWords.has(w.toLowerCase()));

  const scoredWithMeta = candidates.map(p => {
    const pNoUpper = (p.partNo || '').trim().toUpperCase();
    const descFolded = foldUmlauts(p.description || '').toUpperCase();
    const descNorm = descFolded.replace(/,/g, '.');
    let score = 0;
    let partTier = 0; // 3 = exact/U100/00-exact, 2 = prefix, 1 = substring/token, 0 = none
    const reasons: string[] = [];

    // 1. Part Number Matching (incl. 00-prefix and 45/46 U100 priority)
    if (queryUpper) {
      if (is4546 && !hasExplicitLengthSuffix && pNoUpper === `${queryUpper}U100`) {
        score += 120;
        partTier = 3;
        reasons.push(`45/46 Series → Prioritized U100 (${p.partNo})`);
      } else if (pNoUpper === queryUpper) {
        if (hasU100ExactVariant) {
          score += 75;
          partTier = 2;
          reasons.push(`Base code match (U100 variant preferred for 45/46)`);
        } else {
          score += 120;
          partTier = 3;
          reasons.push(`Exact Part No match (${p.partNo})`);
        }
      } else if (partExpansion.isShortCode && pNoUpper === queryPadded00) {
        score += 118;
        partTier = 3;
        reasons.push(`Short Part No (<5 chars) + "00" prefix exact match (${p.partNo})`);
      } else if (partExpansion.isShortCode && pNoUpper.startsWith(queryPadded00)) {
        score += 86;
        partTier = 2;
        reasons.push(`Short Part No (<5 chars) + "00" prefix (${p.partNo})`);
      } else if (is4546 && pNoUpper.startsWith(queryUpper) && pNoUpper.endsWith('U100')) {
        score += 90;
        partTier = 2;
        reasons.push(`45/46 incomplete Part No + U100 priority`);
      } else if (pNoUpper.startsWith(queryUpper)) {
        score += 76;
        partTier = 2;
        reasons.push(`Incomplete Part No prefix "${queryUpper}"`);
      } else if (queryUpper.length >= 4 && pNoUpper.includes(queryUpper)) {
        score += 66;
        partTier = 1;
        reasons.push(`Incomplete Part No contains "${queryUpper}"`);
      } else if (is4546 && pNoUpper.endsWith('U100') && parsed.partNoTokens.some(t => pNoUpper.startsWith(t.toUpperCase()))) {
        score += 72;
        partTier = 1;
        reasons.push(`45/46 U100 variant`);
      }
    }

    // Prefer U100 over U300/U500 for ALL 45/46 products (even on description-only searches like "70 SQ MM SINGLE CORE RED")
    if ((pNoUpper.startsWith('45') || pNoUpper.startsWith('46')) && !hasExplicitLengthSuffix) {
      if (pNoUpper.endsWith('U100')) {
        score += 12;
        if (!reasons.some(r => r.includes('U100'))) reasons.push('45/46 Series → U100 priority');
      } else if (/U\d{3}$/.test(pNoUpper)) {
        score -= 18;
        reasons.push('Non-U100 pack variant (lower priority)');
      }
    }

    // 2. Technical Spec (Core count & cross-section) matching
    if (parsed.cores && parsed.crossSection) {
      if (doesProductMatchSizeSpec(descNorm, parsed.cores, parsed.crossSection, parsed.isPair)) {
        score += 42;
        reasons.push(`Exact spec match: ${parsed.cores}${parsed.isPair ? 'P' : '×'}${parsed.crossSection} mm²`);
      } else {
        // Check partial cross-section or core match
        const hasCS = new RegExp(`\\b${parsed.crossSection.replace('.', '\\.')}(?:[^0-9.]|$)`).test(descNorm);
        if (hasCS) {
          score += 12;
          reasons.push(`Cross-section ${parsed.crossSection} mm²`);
        } else {
          score -= 15;
        }
      }
    }

    // 3. Shielded Rule: LIYCY first, 110 CY fallback if size not available in LIYCY
    if (parsed.isShielded) {
      const isLiYCY = descNorm.includes('LIYCY') || descNorm.includes('LI2YCY');
      const is110CY = /110\s*CY/.test(descNorm);
      const isAnyCY = /\bCY\b/.test(descNorm);

      if (liycyHasSizeMatch) {
        if (isLiYCY) {
          score += 35;
          reasons.push('Shielded → LIYCY catalog match');
        } else if (is110CY) {
          score += 10;
          reasons.push('Alternative shielded (110 CY)');
        }
      } else {
        // Size NOT available in LIYCY -> promote 110 CY!
        if (is110CY) {
          score += 38;
          reasons.push('Shielded (size unavailable in LIYCY) → Suggested 110 CY');
        } else if (isAnyCY) {
          score += 22;
          reasons.push('Shielded CY alternative');
        } else if (isLiYCY) {
          score += 8;
          reasons.push('LIYCY (different size)');
        }
      }
    }

    // 4. Series / Brand / Color matching
    for (const s of parsed.seriesTokens) {
      if (descNorm.includes(s)) {
        score += 16;
        reasons.push(`Series: ${s}`);
      }
    }

    // Color matching (supports full words & Lapp catalog codes like RD, BK, BU, GY, GNYE)
    if (parsed.detectedColor) {
      const requestedAliases = COLOR_MAP[parsed.detectedColor] || [parsed.detectedColor.toLowerCase()];
      const matchesColor = requestedAliases.some(a => new RegExp(`\\b${a}\\b`, 'i').test(descNorm));
      if (matchesColor) {
        score += 18;
        reasons.push(`Color match: ${parsed.detectedColor}`);
      } else {
        // Penalize when catalog explicitly specifies a conflicting color code (e.g. BK when RED was requested)
        const hasConflictingColor = Object.entries(COLOR_MAP).some(([code, aliases]) => {
          if (code === parsed.detectedColor) return false;
          return aliases.some(a => new RegExp(`\\b${a}\\b`, 'i').test(descNorm));
        });
        if (hasConflictingColor) {
          score -= 15;
        }
      }
    }

    // 5. Word overlap & Fuse fuzzy bonus
    let wordHits = 0;
    for (const w of queryWords) {
      if (descNorm.includes(w) || pNoUpper.includes(w)) {
        wordHits++;
      }
    }
    if (queryWords.length > 0 && wordHits > 0) {
      const ratio = wordHits / queryWords.length;
      score += Math.round(ratio * 24);
      if (ratio >= 0.5) {
        reasons.push(`Matched ${wordHits}/${queryWords.length} keywords`);
      }
    }

    const fuseSim = p.id ? (fuseMap.get(p.id) || 0) : 0;
    if (fuseSim >= 45 && reasons.length === 0) {
      reasons.push(`Fuzzy catalog similarity (${fuseSim}%)`);
    }
    score += Math.round(fuseSim * 0.2);

    // If user supplied a specific Part No, a candidate with a completely different Part No MUST NOT reach 100% or outrank a Part No match
    const maxAllowed = (queryUpper && partTier === 0) ? 78 : 100;
    const confidence = Math.max(5, Math.min(maxAllowed, score));
    const confidenceLevel: 'High' | 'Medium' | 'Low' =
      confidence >= 80 ? 'High' : (confidence >= 50 ? 'Medium' : 'Low');

    return {
      partTier,
      rawScore: score,
      candidate: {
        product: p,
        confidence,
        confidenceLevel,
        matchReasons: reasons.length > 0 ? Array.from(new Set(reasons)) : ['Local catalog keyword match']
      } as CandidateMatch
    };
  });

  scoredWithMeta.sort((a, b) => {
    if (b.partTier !== a.partTier) return b.partTier - a.partTier;
    if (b.candidate.confidence !== a.candidate.confidence) return b.candidate.confidence - a.candidate.confidence;
    if (b.rawScore !== a.rawScore) return b.rawScore - a.rawScore;
    // Tie-breaker: prefer 45/46 U100 (or standard non-HFFR U100)
    const aU = (a.candidate.product.partNo || '').toUpperCase().endsWith('U100') ? 1 : 0;
    const bU = (b.candidate.product.partNo || '').toUpperCase().endsWith('U100') ? 1 : 0;
    if (aU !== bU) return bU - aU;
    return (a.candidate.product.partNo || '').localeCompare(b.candidate.product.partNo || '');
  });

  return { scored: scoredWithMeta.slice(0, 12).map(m => m.candidate), shieldedFallbackNote };
}

function evaluateResolution(
  candidates: CandidateMatch[],
  parsed: ReturnType<typeof extractTechSpecs>,
  partExpansion: ReturnType<typeof expandPartNoRules>
): { status: ResolutionStatus; autoSelectedProduct: Product | null } {
  if (candidates.length === 0) {
    return { status: 'not_found', autoSelectedProduct: null };
  }

  const top = candidates[0];
  const second = candidates[1];
  const topPartUpper = (top.product.partNo || '').trim().toUpperCase();
  const qUpper = partExpansion.upper;

  // Check exact match conditions (including 00-prefix <5 char exact or 45/46 U100 exact)
  const isExact4546U100 = Boolean(qUpper && partExpansion.is4546 && !/U\d{3}$/.test(qUpper) && topPartUpper === `${qUpper}U100`);
  const isExactDirect = Boolean(qUpper && topPartUpper === qUpper && !isExact4546U100);
  const isExactZeroPad = Boolean(qUpper && partExpansion.isShortCode && topPartUpper === `00${qUpper}`);

  if (isExactDirect || isExact4546U100 || isExactZeroPad) {
    return { status: 'exact', autoSelectedProduct: top.product };
  }

  // Strict Anti-Assumption Rule:
  // Auto-select ONLY if confidence >= 90 AND clearly ahead of #2 (>= 15 pts) AND not an ambiguous multi-variant shielded/incomplete query
  const lead = second ? (top.confidence - second.confidence) : 100;
  if (top.confidence >= 90 && lead >= 15 && !parsed.isShielded) {
    return { status: 'confident', autoSelectedProduct: top.product };
  }

  // Multiple strong candidates with close scores -> ambiguous (ask user to select!)
  if (second && top.confidence >= 50 && lead < 15) {
    return { status: 'ambiguous', autoSelectedProduct: null };
  }

  // Even a single candidate with <90% confidence must NEVER be auto-assumed
  return { status: 'uncertain', autoSelectedProduct: null };
}

/**
 * Interactive Local-Only AI Part Number Search (used by ProductSearchModal, AIAssistantPanel, ProductManager).
 */
export async function searchLocalCatalogWithAI(
  rawQuery: string,
  useGeminiRerank = true
): Promise<SmartSearchResponse> {
  const cleanQuery = (rawQuery || '').trim();
  if (!cleanQuery) {
    return {
      query: '',
      appliedRules: [],
      status: 'not_found',
      candidates: [],
      parsedSpecs: {
        partNoTokens: [],
        normalizedDescription: '',
        isShielded: false,
        seriesTokens: []
      }
    };
  }

  // 1. Parse query (with optional Gemini normalization — NO web search)
  const aiIntent = useGeminiRerank ? await parseSearchQueryWithAI(cleanQuery) : null;
  const combinedText = aiIntent
    ? [aiIntent.brandOrSeries, aiIntent.description, aiIntent.color, aiIntent.voltage].filter(Boolean).join(' ')
    : cleanQuery;

  const { spec, parsed, partExpansion, appliedRules } = buildQuerySpecFromInput(
    combinedText || cleanQuery,
    aiIntent?.partNo
  );

  if (aiIntent?.usedOllama && !appliedRules.includes(`Local Ollama (${aiIntent.modelUsed || 'AI'}) query normalized`)) {
    appliedRules.unshift(`Local Ollama (${aiIntent.modelUsed || 'AI'}) query normalized`);
  }

  // 2. Fetch candidates ONLY from the website's own database & local cache
  const dbCandidates = await searchProductsSmartCandidates(spec);

  // 3. Deterministic + Spec + Domain Rule scoring
  let { scored, shieldedFallbackNote } = scoreLocalCandidates(dbCandidates, cleanQuery, parsed, partExpansion);

  // 4. Optional Gemini re-ranking strictly over retrieved local candidates when multiple exist
  if (useGeminiRerank && scored.length > 1 && scored[0].confidence < 95) {
    const hints = await rankLocalCandidatesWithAI(cleanQuery, scored.map(s => s.product));
    if (hints.length > 0) {
      const hintMap = new Map(hints.map(h => [h.productId, h]));
      scored = scored.map(c => {
        const h = hintMap.get(c.product.id);
        if (!h) return c;
        const boosted = Math.min(99, c.confidence + h.boost);
        return {
          ...c,
          confidence: boosted,
          confidenceLevel: boosted >= 80 ? 'High' : (boosted >= 50 ? 'Medium' : 'Low'),
          matchReasons: Array.from(new Set([...c.matchReasons, h.reason]))
        };
      }).sort((a, b) => b.confidence - a.confidence);
    }
  }

  const { status } = evaluateResolution(scored, parsed, partExpansion);

  return {
    query: cleanQuery,
    appliedRules,
    shieldedFallbackNote,
    status,
    candidates: scored,
    parsedSpecs: {
      partNoTokens: parsed.partNoTokens,
      normalizedDescription: parsed.normalizedDescription,
      cores: parsed.cores,
      crossSection: parsed.crossSection,
      isPair: parsed.isPair,
      isShielded: parsed.isShielded,
      seriesTokens: parsed.seriesTokens
    }
  };
}

/**
 * Batch matcher for BOM / Text / Image extractions in AIAssistantPanel.
 * Evaluates each extracted item strictly against local database products and NEVER auto-assumes uncertain Part Numbers.
 */
export async function matchProducts(
  extractedRequirements: ExtractedRequirement[],
  _legacySearchFn?: (term: string) => Promise<Product[]>
): Promise<MatchResult[]> {
  const matchPromises = extractedRequirements.map(async (req) => {
    const actualPartNo = (req.partNo || (req as any).PartNo || (req as any)['Part No'] || (req as any)['part no'] || '').toString().trim() || undefined;
    const rawDesc = [req.brandOrSeries, req.description, req.coreCount && req.crossSection ? `${req.coreCount}x${req.crossSection}` : '', req.color, req.remarks]
      .filter(Boolean)
      .join(' ')
      .trim();

    const { spec, parsed, partExpansion, appliedRules } = buildQuerySpecFromInput(
      rawDesc || actualPartNo || '',
      actualPartNo,
      req.brandOrSeries
    );

    // Override shielded flag if AI extraction flagged it
    if (req.isShielded) {
      parsed.isShielded = true;
      spec.includeLiYCY = true;
      spec.include110CY = true;
    }

    const dbCandidates = await searchProductsSmartCandidates(spec);
    const { scored, shieldedFallbackNote } = scoreLocalCandidates(dbCandidates, rawDesc || actualPartNo || '', parsed, partExpansion);
    const { status, autoSelectedProduct } = evaluateResolution(scored, parsed, partExpansion);

    return {
      extractedPartNo: actualPartNo,
      originalDescription: req.description || actualPartNo || '',
      matchedProduct: autoSelectedProduct, // Strictly null unless exact or unambiguously >=90% confident!
      requestedQuantity: req.quantity,
      status,
      confidence: scored[0]?.confidence || 0,
      matchReasons: scored[0]?.matchReasons || [],
      alternatives: scored.slice(0, 8),
      appliedRules,
      shieldedFallbackNote
    } as MatchResult;
  });

  return await Promise.all(matchPromises);
}
