import type { Quotation, QuotationItem } from '../types';

/**
 * Determines whether a QuotationItem is currently active (counted in Offer Totals).
 * Defaults to true for legacy items and primary items; false for unselected alternates.
 */
export function isQuotationItemActive(item: QuotationItem | null | undefined): boolean {
  if (!item) return false;
  if (item.isSelectedOption !== undefined) {
    return Boolean(item.isSelectedOption);
  }
  return !item.isAlternate;
}

export interface AlternateGroupInfo {
  groupId: string;
  slNumber: number;
  options: Array<{
    code: string;
    label: string;
    letter: string;
    item: QuotationItem;
    index: number;
    isSelected: boolean;
  }>;
}

/**
 * Groups QuotationItems by `optionGroupId` and computes structured Sl No codes (`1`, `1A`, `1B`, `2`, etc.).
 */
export function computeQuotationDisplayGroups(items: QuotationItem[] = []): {
  slLabels: string[];
  multiOptionGroups: AlternateGroupInfo[];
  allGroupsMap: Map<string, AlternateGroupInfo>;
} {
  const slLabels: string[] = [];
  const allGroupsMap = new Map<string, AlternateGroupInfo>();
  const orderedGroups: AlternateGroupInfo[] = [];

  let nextSl = 1;
  items.forEach((item, idx) => {
    const gid = item.optionGroupId && item.optionGroupId.trim() ? item.optionGroupId.trim() : `__single_${idx}`;
    let grp = allGroupsMap.get(gid);
    if (!grp) {
      grp = {
        groupId: gid,
        slNumber: nextSl++,
        options: [],
      };
      allGroupsMap.set(gid, grp);
      orderedGroups.push(grp);
    }
    const letterIndex = grp.options.length;
    const letter = String.fromCharCode(65 + Math.min(25, letterIndex)); // A, B, C...
    const code = `${grp.slNumber}${letter}`;
    grp.options.push({
      code,
      label: letterIndex === 0 ? `Primary (${code})` : `Alternate (${code})`,
      letter,
      item,
      index: idx,
      isSelected: isQuotationItemActive(item),
    });
  });

  // Ensure each multi-option group has at least one active option (fallback to first)
  orderedGroups.forEach(grp => {
    if (grp.options.length > 1 && !grp.options.some(o => o.isSelected)) {
      grp.options[0].isSelected = true;
    }
  });

  // Populate per-row labels: "1" for single items, "1A"/"1B" for multi-option groups
  items.forEach((item, idx) => {
    const gid = item.optionGroupId && item.optionGroupId.trim() ? item.optionGroupId.trim() : `__single_${idx}`;
    const grp = allGroupsMap.get(gid)!;
    if (grp.options.length <= 1) {
      slLabels.push(String(grp.slNumber));
    } else {
      const opt = grp.options.find(o => o.index === idx);
      slLabels.push(opt ? opt.code : String(grp.slNumber));
    }
  });

  const multiOptionGroups = orderedGroups.filter(g => g.options.length > 1);
  return { slLabels, multiOptionGroups, allGroupsMap };
}

/**
 * Applies comma-separated option selection codes (e.g. "1B,2A") from URL `?sel=` onto a quotation copy.
 */
export function applySelectionCodesToQuotation(quotation: Quotation, selParam: string | null | undefined): Quotation {
  if (!quotation || !Array.isArray(quotation.details) || !selParam || !selParam.trim()) {
    return quotation;
  }

  const requestedCodes = new Set(
    selParam
      .split(',')
      .map(s => s.trim().toUpperCase())
      .filter(Boolean)
  );
  if (requestedCodes.size === 0) return quotation;

  const { allGroupsMap } = computeQuotationDisplayGroups(quotation.details);
  const nextDetails = quotation.details.map(d => ({ ...d }));

  for (const grp of allGroupsMap.values()) {
    if (grp.options.length <= 1) continue;
    const matchedOpt = grp.options.find(o => requestedCodes.has(o.code.toUpperCase()));
    if (matchedOpt) {
      grp.options.forEach(o => {
        nextDetails[o.index] = {
          ...nextDetails[o.index],
          isSelectedOption: o.index === matchedOpt.index,
        };
      });
    }
  }

  return {
    ...quotation,
    details: nextDetails,
  };
}

export interface PrintDisplayRow {
  slNumber: number;
  slLabel: string;
  selectedCode: string;
  selectedLetter: string;
  isMultiOption: boolean;
  isAlternateChosen: boolean;
  groupIndex: number;
  item: QuotationItem;
  itemIndex: number;
  group: AlternateGroupInfo;
}

/**
 * Emits one display row per logical Sl. No group using the currently selected option,
 * replacing the primary line in-place when an alternate option is chosen.
 */
export function buildDisplayRowsForPrint(items: QuotationItem[] = []): PrintDisplayRow[] {
  const { allGroupsMap } = computeQuotationDisplayGroups(items);
  const rows: PrintDisplayRow[] = [];
  let multiGroupCounter = 0;

  for (const grp of allGroupsMap.values()) {
    const isMultiOption = grp.options.length > 1;
    const selectedOpt = grp.options.find(o => o.isSelected) || grp.options[0];
    if (!selectedOpt) continue;
    const groupIndex = isMultiOption ? multiGroupCounter++ : -1;
    rows.push({
      slNumber: grp.slNumber,
      slLabel: isMultiOption ? `${grp.slNumber}${selectedOpt.letter}` : String(grp.slNumber),
      selectedCode: selectedOpt.code,
      selectedLetter: selectedOpt.letter,
      isMultiOption,
      isAlternateChosen: selectedOpt.letter !== 'A',
      groupIndex,
      item: selectedOpt.item,
      itemIndex: selectedOpt.index,
      group: grp,
    });
  }

  return rows;
}

/**
 * Builds the compact URL selection string (e.g. "1B,2A") for all multi-option alternate groups.
 */
export function buildSelectionQueryParam(items: QuotationItem[] = []): string {
  const { multiOptionGroups } = computeQuotationDisplayGroups(items);
  if (multiOptionGroups.length === 0) return '';
  return multiOptionGroups
    .map(grp => {
      const chosen = grp.options.find(o => o.isSelected) || grp.options[0];
      return chosen.code;
    })
    .join(',');
}
