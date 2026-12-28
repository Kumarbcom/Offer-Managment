import React from 'react';
import type { QuotationItem } from '../types';
import type { PrintDisplayRow } from '../utils/alternateParts';

export const resolveProductImage = (item: QuotationItem, productImageMap?: Map<string, string>): string | undefined => {
  if (productImageMap && productImageMap.size > 0) {
    const cleanP = (item.partNo || '').trim();
    const unpadded = cleanP.replace(/^0+/, '');
    const fromCatalog =
      (item.productId ? productImageMap.get(String(item.productId)) : undefined) ||
      (cleanP ? productImageMap.get(cleanP) : undefined) ||
      (cleanP ? productImageMap.get(cleanP.toLowerCase()) : undefined) ||
      (unpadded ? productImageMap.get(unpadded) : undefined) ||
      (unpadded ? productImageMap.get(unpadded.toLowerCase()) : undefined);
    if (fromCatalog) return fromCatalog;
  }
  return item.imageUrl || undefined;
};

interface AlternateSlNoCellProps {
  row: PrintDisplayRow;
  onSelectOption?: (groupIndex: number, chosenCode: string) => void;
}

/**
 * Renders Sl. No (`1`) along with interactive Sub SL No (`A`, `B`) option buttons
 * directly inside the quotation table's Sl. No column, plus final selected indicator for print.
 */
export const AlternateSlNoCell: React.FC<AlternateSlNoCellProps> = ({ row, onSelectOption }) => {
  if (!row.isMultiOption) {
    return <span className="text-slate-700 font-medium">{row.slNumber}</span>;
  }

  const interactive = Boolean(onSelectOption && row.groupIndex >= 0);

  return (
    <div className="flex flex-col items-center justify-start gap-1">
      <div className="flex items-center justify-center gap-0.5 leading-none">
        <span className="text-slate-900 font-extrabold text-[11px]">{row.slNumber}</span>
        <span
          className={`${interactive ? 'hidden print:inline-block' : 'inline-block'} text-[8px] font-extrabold px-1 py-0.5 rounded uppercase ${
            row.isAlternateChosen
              ? 'bg-emerald-100 text-emerald-800 border border-emerald-300'
              : 'bg-indigo-100 text-indigo-800 border border-indigo-200'
          }`}
          title={`Selected Option ${row.selectedCode}`}
        >
          {row.selectedLetter}
        </span>
      </div>

      {interactive && (
        <div className="no-print print:hidden inline-flex rounded border border-slate-300 overflow-hidden bg-white divide-x divide-slate-200 shadow-2xs">
          {row.group.options.map(opt => {
            const unitPrice = opt.item.price * (1 - (parseFloat(String(opt.item.discount)) || 0) / 100);
            const qty = opt.item.moq || opt.item.req || 0;
            return (
              <button
                key={opt.code}
                type="button"
                onClick={() => onSelectOption!(row.groupIndex, opt.code)}
                title={`Select Sub SL No ${opt.letter}: ${opt.item.partNo || 'N/A'} — ${opt.item.description} (₹${unitPrice.toFixed(2)} × ${qty})`}
                className={`px-1.5 py-0.5 text-[9px] font-bold leading-none transition-colors cursor-pointer ${
                  opt.isSelected
                    ? 'bg-emerald-600 text-white'
                    : 'bg-white text-slate-600 hover:bg-indigo-50 hover:text-indigo-700'
                }`}
              >
                {opt.letter}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
};

interface AlternateDescriptionStripProps {
  row: PrintDisplayRow;
  isExpanded: boolean;
  onToggleExpand: () => void;
  productImageMap?: Map<string, string>;
  onSelectOption?: (groupIndex: number, chosenCode: string) => void;
}

/**
 * Compact inline option switcher strip shown under the description on screen (`no-print`),
 * letting customers switch Sub SL No `A`/`B` or expand inline photo comparison right in place.
 */
export const AlternateDescriptionStrip: React.FC<AlternateDescriptionStripProps> = ({
  row,
  isExpanded,
  onToggleExpand,
  productImageMap,
  onSelectOption,
}) => {
  if (!row.isMultiOption) return null;

  const primaryOpt = row.group.options[0];
  const primaryUnit = primaryOpt.item.price * (1 - (parseFloat(String(primaryOpt.item.discount)) || 0) / 100);
  const primaryTotal = primaryUnit * (primaryOpt.item.moq || primaryOpt.item.req || 0);

  return (
    <div className="no-print print:hidden mt-1.5 pt-1.5 border-t border-slate-200/80 space-y-1">
      <div className="flex items-center justify-between gap-2">
        <span className="text-[8.5px] font-bold uppercase tracking-wider text-slate-400">
          Sub SL Options
        </span>
        <button
          type="button"
          onClick={onToggleExpand}
          className="inline-flex items-center px-1.5 py-0.5 rounded bg-indigo-50 hover:bg-indigo-100 text-indigo-700 border border-indigo-200 text-[8.5px] font-bold leading-none cursor-pointer transition-colors whitespace-nowrap"
        >
          {isExpanded ? 'Hide Compare ▲' : 'Compare Photos & Specs ▾'}
        </button>
      </div>

      <div className="flex flex-col gap-1">
        {row.group.options.map(opt => {
          const qty = opt.item.moq || opt.item.req || 0;
          const unitPrice = opt.item.price * (1 - (parseFloat(String(opt.item.discount)) || 0) / 100);
          const diff = Math.round(unitPrice * qty - primaryTotal);
          const interactive = Boolean(onSelectOption && row.groupIndex >= 0);
          const thumbUrl = resolveProductImage(opt.item, productImageMap);

          return (
            <button
              key={opt.code}
              type="button"
              disabled={!interactive}
              onClick={() => interactive && onSelectOption!(row.groupIndex, opt.code)}
              className={`w-full flex items-center justify-between gap-2 px-1.5 py-1 rounded border text-[9px] leading-tight text-left transition-colors ${
                opt.isSelected
                  ? 'bg-emerald-50/70 border-emerald-400 text-emerald-950'
                  : 'bg-slate-50/70 border-slate-200 text-slate-700 hover:border-indigo-300 hover:bg-indigo-50/50'
              } ${interactive ? 'cursor-pointer' : 'cursor-default'}`}
            >
              <div className="flex items-center gap-1.5 min-w-0">
                <span
                  className={`w-4 h-4 rounded flex items-center justify-center text-[8.5px] font-extrabold shrink-0 ${
                    opt.isSelected ? 'bg-emerald-600 text-white' : 'bg-slate-200 text-slate-700'
                  }`}
                >
                  {opt.letter}
                </span>
                {thumbUrl && (
                  <img
                    key={thumbUrl}
                    src={thumbUrl}
                    alt={opt.item.partNo || opt.letter}
                    className="w-4 h-4 object-contain rounded bg-white border border-slate-200 shrink-0"
                    onError={(e) => { (e.target as HTMLElement).style.display = 'none'; }}
                  />
                )}
                <span className={`font-mono truncate ${opt.isSelected ? 'font-bold text-slate-900' : 'font-semibold text-slate-700'}`}>
                  {opt.item.partNo || 'N/A'}
                </span>
              </div>

              <div className="flex items-center gap-1.5 shrink-0 tabular-nums">
                <span className={opt.isSelected ? 'font-bold text-slate-900' : 'text-slate-600'}>
                  ₹{unitPrice.toFixed(2)}
                </span>
                {opt.index !== primaryOpt.index && diff !== 0 ? (
                  <span
                    className={`px-1 py-0.5 rounded text-[8px] font-bold ${
                      diff < 0 ? 'bg-emerald-100 text-emerald-800' : 'bg-rose-50 text-rose-700'
                    }`}
                  >
                    {diff < 0 ? `-₹${Math.abs(diff).toLocaleString('en-IN')}` : `+₹${diff.toLocaleString('en-IN')}`}
                  </span>
                ) : opt.isSelected ? (
                  <span className="text-[8.5px] font-extrabold text-emerald-700">✓</span>
                ) : null}
              </div>
            </button>
          );
        })}
      </div>
    </div>
  );
};

interface AlternateInlineCompareRowProps {
  row: PrintDisplayRow;
  colSpan: number;
  productImageMap?: Map<string, string>;
  onSelectOption?: (groupIndex: number, chosenCode: string) => void;
}

/**
 * Expandable inline side-by-side comparison drawer rendered right beneath row #N in the table.
 */
export const AlternateInlineCompareRow: React.FC<AlternateInlineCompareRowProps> = ({
  row,
  colSpan,
  productImageMap,
  onSelectOption,
}) => {
  const primaryOpt = row.group.options[0];
  const primaryUnit = primaryOpt.item.price * (1 - (parseFloat(String(primaryOpt.item.discount)) || 0) / 100);
  const primaryTotal = primaryUnit * (primaryOpt.item.moq || primaryOpt.item.req || 0);

  return (
    <tr className="no-print print:hidden bg-indigo-50/40 border-b border-indigo-200">
      <td colSpan={colSpan} className="p-2.5">
        <div className="text-[9px] font-bold uppercase tracking-wider text-indigo-900 mb-2">
          Line #{row.slNumber} Alternate Options — Click to Replace Active Row
        </div>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
          {row.group.options.map(opt => {
            const imgUrl = resolveProductImage(opt.item, productImageMap);
            const qty = opt.item.moq || opt.item.req || 0;
            const unitPrice = opt.item.price * (1 - (parseFloat(String(opt.item.discount)) || 0) / 100);
            const lineTotal = unitPrice * qty;
            const diff = Math.round(lineTotal - primaryTotal);
            const interactive = Boolean(onSelectOption && row.groupIndex >= 0);

            return (
              <button
                key={opt.code}
                type="button"
                disabled={!interactive}
                onClick={() => interactive && onSelectOption!(row.groupIndex, opt.code)}
                className={`text-left rounded-lg border p-2.5 bg-white flex items-start gap-2.5 transition-all ${
                  opt.isSelected
                    ? 'border-emerald-500 ring-2 ring-emerald-500/20'
                    : 'border-slate-200 hover:border-indigo-400'
                } ${interactive ? 'cursor-pointer' : 'cursor-default'}`}
              >
                {imgUrl ? (
                  <img
                    key={imgUrl}
                    src={imgUrl}
                    alt={opt.item.partNo || opt.item.description}
                    className="w-12 h-12 object-contain rounded border border-slate-200 bg-white p-0.5 shrink-0"
                    onError={(e) => { (e.target as HTMLElement).style.display = 'none'; }}
                  />
                ) : (
                  <div className="w-12 h-12 rounded border border-slate-200 bg-slate-50 flex items-center justify-center text-[8px] text-slate-400 shrink-0">
                    No Image
                  </div>
                )}
                <div className="min-w-0 flex-1">
                  <div className="flex items-center justify-between gap-1.5">
                    <div className="flex items-center gap-1">
                      <span className={`px-1.5 py-0.5 rounded text-[9px] font-bold ${
                        opt.letter === 'A' ? 'bg-indigo-100 text-indigo-800' : 'bg-amber-100 text-amber-800'
                      }`}>
                        Sub SL {opt.letter} ({opt.code})
                      </span>
                      {opt.isSelected && (
                        <span className="px-1.5 py-0.5 rounded bg-emerald-600 text-white text-[8px] font-bold uppercase">
                          Selected
                        </span>
                      )}
                    </div>
                    {opt.index !== primaryOpt.index && diff !== 0 && (
                      <span className={`text-[9px] font-bold px-1.5 py-0.5 rounded ${
                        diff < 0 ? 'bg-emerald-100 text-emerald-800' : 'bg-rose-50 text-rose-700'
                      }`}>
                        {diff < 0 ? `Saves ₹${Math.abs(diff).toLocaleString('en-IN')}` : `+₹${diff.toLocaleString('en-IN')}`}
                      </span>
                    )}
                  </div>
                  <div className="font-mono text-[10px] font-bold text-indigo-800 mt-1">
                    {opt.item.partNo || 'N/A'}
                  </div>
                  <div className="text-[10px] text-slate-700 line-clamp-2">{opt.item.description}</div>
                  <div className="mt-1 flex items-center justify-between text-[9px] text-slate-600">
                    <span>{qty} {opt.item.uom} × ₹{unitPrice.toFixed(2)} {opt.item.stockStatus ? `• ${opt.item.stockStatus}` : ''}</span>
                    <span className="font-bold text-slate-900">₹{lineTotal.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span>
                  </div>
                </div>
              </button>
            );
          })}
        </div>
      </td>
    </tr>
  );
};

interface AlternateFinalSummaryNoteProps {
  displayRows: PrintDisplayRow[];
}

/**
 * Printed & screen-visible summary box clarifying which Sub SL No (A/B) was selected
 * in the Final Quote for any item with alternate options.
 */
export const AlternateFinalSummaryNote: React.FC<AlternateFinalSummaryNoteProps> = ({ displayRows }) => {
  const multiRows = displayRows.filter(r => r.isMultiOption);
  if (multiRows.length === 0) return null;

  return (
    <section className="border border-emerald-200 bg-emerald-50/50 rounded-md p-2.5 mb-3 print-no-break text-[10px]">
      <h4 className="font-extrabold text-emerald-900 uppercase tracking-wider text-[9px] mb-1">
        Selected Alternate Options Included in This Final Quotation:
      </h4>
      <ul className="space-y-0.5 text-slate-700">
        {multiRows.map(row => {
          const otherPartNos = row.group.options
            .filter(o => o.letter !== row.selectedLetter)
            .map(o => `${o.letter}: ${o.item.partNo || 'N/A'}`)
            .join(', ');
          return (
            <li key={row.slNumber}>
              <span className="font-bold text-slate-900">Sl. No {row.slNumber} (Selected Opt {row.selectedLetter}):</span>{' '}
              <span className="font-mono font-semibold text-indigo-800">{row.item.partNo || 'N/A'}</span> — {row.item.description}
              {otherPartNos && (
                <span className="text-slate-500">
                  {' '}({row.isAlternateChosen ? `Replaced ${otherPartNos}` : `Alternate available: ${otherPartNos}`})
                </span>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
};
