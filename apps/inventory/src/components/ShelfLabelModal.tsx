import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Download,
  Printer,
  Trash2,
  X,
} from 'lucide-react';
import { CanonicalItem } from '../types/inventory';
import {
  AVERY_SPECS,
  AVERY_SPEC_LIST,
  AveryTemplateKey,
  DEFAULT_SHELF_LABEL_OPTIONS,
  ShelfLabelOptions,
  buildPrintableAveryHtml,
  computeAveryLayout,
  encodeBarcodePattern,
  expandLabelItems,
} from '../utils/shelfLabels';

interface ShelfLabelModalProps {
  open: boolean;
  items: CanonicalItem[];
  onRemoveItem: (cloverId: string) => void;
  onClose: () => void;
  onToast: (tone: 'success' | 'error', text: string) => void;
}

function SvgBarcode({ code }: { code: string }) {
  const { bits } = useMemo(() => encodeBarcodePattern(code), [code]);

  const bars = useMemo(() => {
    const rects: Array<{ x: number; w: number }> = [];
    let x = 0;
    while (x < bits.length) {
      if (bits[x] === '1') {
        let run = 1;
        while (x + run < bits.length && bits[x + run] === '1') run += 1;
        rects.push({ x, w: run });
        x += run;
      } else {
        x += 1;
      }
    }
    return rects;
  }, [bits]);

  return (
    <svg
      viewBox={`0 0 ${bits.length} 24`}
      preserveAspectRatio="none"
      className="w-full h-full block"
      aria-hidden="true"
    >
      {bars.map((bar) => (
        <rect key={bar.x} x={bar.x} y={0} width={bar.w} height={24} fill="#000000" />
      ))}
    </svg>
  );
}

export function ShelfLabelModal({
  open,
  items,
  onRemoveItem,
  onClose,
  onToast,
}: ShelfLabelModalProps) {
  const [options, setOptions] = useState<ShelfLabelOptions>(DEFAULT_SHELF_LABEL_OPTIONS);
  const [activePage, setActivePage] = useState(0);
  const [printing, setPrinting] = useState(false);
  const printFrameRef = useRef<HTMLIFrameElement | null>(null);

  const spec = AVERY_SPECS[options.template];
  const expandedItems = useMemo(
    () => expandLabelItems(items, options.copiesPerItem),
    [items, options.copiesPerItem]
  );

  const boxes = useMemo(
    () => computeAveryLayout(options.template, expandedItems.length, options.startOffset),
    [options.template, expandedItems.length, options.startOffset]
  );

  const totalPages = useMemo(() => {
    if (boxes.length === 0) return 1;
    return Math.max(...boxes.map((b) => b.page)) + 1;
  }, [boxes]);

  useEffect(() => {
    if (activePage >= totalPages) {
      setActivePage(Math.max(0, totalPages - 1));
    }
  }, [activePage, totalPages]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  const isMini = spec.key === '5167';
  const isLarge = spec.key === '5163' || spec.key === '5164';

  const currentPageEntries = boxes
    .map((box, idx) => ({ box, item: expandedItems[idx] }))
    .filter((entry) => entry.box.page === activePage);

  const handleTemplateChange = (nextTemplate: AveryTemplateKey) => {
    const nextSpec = AVERY_SPECS[nextTemplate];
    setOptions((prev) => ({
      ...prev,
      template: nextTemplate,
      startOffset: Math.min(prev.startOffset, nextSpec.perSheet - 1),
    }));
    setActivePage(0);
  };

  const handlePrint = () => {
    if (items.length === 0) return;
    setPrinting(true);
    try {
      const htmlDoc = buildPrintableAveryHtml(items, options);
      const iframe = printFrameRef.current;
      if (!iframe) {
        throw new Error('Print frame is unavailable.');
      }

      const triggerPrint = () => {
        try {
          iframe.contentWindow?.focus();
          iframe.contentWindow?.print();
          onToast(
            'success',
            `Prepared ${expandedItems.length} Avery ${spec.key} shelf label${expandedItems.length === 1 ? '' : 's'} for printing.`
          );
        } catch {
          onToast('error', 'Browser print dialog was blocked. Use Download HTML Sheet instead.');
        } finally {
          setPrinting(false);
        }
      };

      iframe.onload = () => {
        window.setTimeout(triggerPrint, 80);
      };
      iframe.srcdoc = htmlDoc;
    } catch (err) {
      setPrinting(false);
      onToast('error', err instanceof Error ? err.message : 'Unable to prepare printable sheet.');
    }
  };

  const handleDownloadHtml = () => {
    if (items.length === 0) return;
    const htmlDoc = buildPrintableAveryHtml(items, options);
    const blob = new Blob([htmlDoc], { type: 'text/html;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = `777_Shelf_Labels_Avery_${spec.key}_${new Date().toISOString().slice(0, 10)}.html`;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    onToast(
      'success',
      `Downloaded Avery ${spec.key} print sheet (${expandedItems.length} labels).`
    );
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-5 bg-slate-950/60 dark:bg-black/75"
      role="dialog"
      aria-modal="true"
      aria-labelledby="shelf-label-modal-title"
      data-testid="shelf-label-modal"
    >
      <div className="fixed inset-0" onClick={onClose} aria-hidden="true" />

      <div className="relative z-10 w-full max-w-5xl max-h-[92vh] bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg shadow-2xl flex flex-col overflow-hidden">
        {/* Header */}
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-4 shrink-0">
          <div className="min-w-0">
            <h2
              id="shelf-label-modal-title"
              className="text-base font-display font-bold text-slate-900 dark:text-slate-100"
            >
              Printable Shelf Labels
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              {items.length} selected product{items.length === 1 ? '' : 's'} ·{' '}
              <span className="font-mono tabular-nums">{expandedItems.length}</span> label
              {expandedItems.length === 1 ? '' : 's'} ·{' '}
              <span className="font-mono tabular-nums">{totalPages}</span> US Letter sheet
              {totalPages === 1 ? '' : 's'} ({spec.shortLabel})
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close shelf label modal"
            className="p-2 rounded-md text-slate-500 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>

        {/* Body: Controls + Live True-Scale US Letter Sheet Preview */}
        <div className="flex-1 min-h-0 flex flex-col lg:flex-row overflow-y-auto lg:overflow-hidden">
          {/* Left Controls Sidebar */}
          <aside className="w-full lg:w-72 shrink-0 border-b lg:border-b-0 lg:border-r border-slate-200 dark:border-slate-800 p-4 space-y-4 lg:overflow-y-auto bg-slate-50/70 dark:bg-slate-950/40">
            {/* Avery Preset */}
            <div className="space-y-1.5">
              <label
                htmlFor="avery-preset-select"
                className="block text-xs font-semibold text-slate-700 dark:text-slate-300"
              >
                Avery Sheet Template
              </label>
              <select
                id="avery-preset-select"
                data-testid="avery-preset-select"
                value={options.template}
                onChange={(e) => handleTemplateChange(e.target.value as AveryTemplateKey)}
                className="w-full h-9 px-2.5 text-xs font-medium rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
              >
                {AVERY_SPEC_LIST.map((preset) => (
                  <option key={preset.key} value={preset.key}>
                    {preset.name}
                  </option>
                ))}
              </select>
              <p className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
                {spec.columns} cols × {spec.rows} rows · {spec.labelWidthIn}&quot; ×{' '}
                {spec.labelHeightIn}&quot;
              </p>
            </div>

            {/* Copies & Start Slot */}
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1">
                <label
                  htmlFor="label-copies-input"
                  className="block text-xs font-semibold text-slate-700 dark:text-slate-300"
                >
                  Copies / Item
                </label>
                <input
                  id="label-copies-input"
                  type="number"
                  min={1}
                  max={30}
                  value={options.copiesPerItem}
                  onChange={(e) => {
                    const val = Math.min(30, Math.max(1, Number(e.target.value) || 1));
                    setOptions((prev) => ({ ...prev, copiesPerItem: val }));
                  }}
                  className="w-full h-9 px-2.5 text-xs font-mono tabular-nums rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
                />
              </div>

              <div className="space-y-1">
                <label
                  htmlFor="label-offset-input"
                  className="block text-xs font-semibold text-slate-700 dark:text-slate-300"
                >
                  Skip Slots
                </label>
                <input
                  id="label-offset-input"
                  type="number"
                  min={0}
                  max={spec.perSheet - 1}
                  value={options.startOffset}
                  onChange={(e) => {
                    const val = Math.min(
                      spec.perSheet - 1,
                      Math.max(0, Number(e.target.value) || 0)
                    );
                    setOptions((prev) => ({ ...prev, startOffset: val }));
                  }}
                  className="w-full h-9 px-2.5 text-xs font-mono tabular-nums rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
                />
              </div>
            </div>

            {/* Label Fields */}
            <fieldset className="space-y-2 pt-2 border-t border-slate-200 dark:border-slate-800">
              <legend className="text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                Label Content
              </legend>
              {[
                { key: 'showPrice' as const, label: 'Retail Shelf Price' },
                { key: 'showBrandSize' as const, label: 'Brand & Unit Size' },
                { key: 'showBarcode' as const, label: 'Scannable UPC Barcode' },
                { key: 'showHi5Notice' as const, label: '+6¢ HI-5 (eligible items only)' },
                { key: 'showBordersOnPrint' as const, label: 'Print Dashed Cut Guides' },
              ].map((field) => (
                <label
                  key={field.key}
                  className="flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300 cursor-pointer select-none"
                >
                  <input
                    type="checkbox"
                    checked={options[field.key]}
                    onChange={(e) =>
                      setOptions((prev) => ({ ...prev, [field.key]: e.target.checked }))
                    }
                    className="w-4 h-4 rounded border-slate-300 dark:border-slate-600 text-blue-700"
                  />
                  <span>{field.label}</span>
                </label>
              ))}
            </fieldset>

            {/* Selected Items Queue */}
            <div className="pt-2 border-t border-slate-200 dark:border-slate-800 space-y-2">
              <div className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                Selected Products ({items.length})
              </div>
              {items.length === 0 ? (
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  No products remaining. Close this dialog to select items in the Inventory Grid.
                </p>
              ) : (
                <ul className="space-y-1.5 max-h-44 overflow-y-auto pr-1">
                  {items.map((item) => (
                    <li
                      key={item.clover_id}
                      className="px-2.5 py-1.5 rounded border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 flex items-center justify-between gap-2 text-xs"
                    >
                      <div className="min-w-0">
                        <div className="font-medium text-slate-900 dark:text-slate-100 truncate">
                          {item.normalized_name}
                        </div>
                        <div className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                          ${item.price.toFixed(2)}
                          {item.hi5_eligible === 'Yes' ? ' · +6¢ HI-5' : ''}
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => onRemoveItem(item.clover_id)}
                        aria-label={`Remove ${item.normalized_name} from label batch`}
                        className="p-1 rounded text-slate-400 hover:text-red-600 dark:hover:text-red-400 cursor-pointer shrink-0"
                      >
                        <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </aside>

          {/* Right Live True-Scale Avery Sheet Preview */}
          <div className="flex-1 min-w-0 bg-slate-200/70 dark:bg-slate-950 p-4 sm:p-6 flex flex-col items-center overflow-y-auto">
            <div className="w-full max-w-[612px] mb-3 flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="text-slate-700 dark:text-slate-300 font-medium">
                Live US Letter Preview (8.5&quot; × 11&quot; · Print at Actual Size / 100%)
              </span>
              {totalPages > 1 && (
                <div className="inline-flex items-center gap-1.5">
                  <button
                    type="button"
                    disabled={activePage === 0}
                    onClick={() => setActivePage((p) => Math.max(0, p - 1))}
                    aria-label="Previous label sheet"
                    className="h-7 px-2 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 disabled:opacity-40 cursor-pointer"
                  >
                    <ChevronLeft className="w-3.5 h-3.5" aria-hidden="true" />
                  </button>
                  <span className="font-mono tabular-nums text-slate-700 dark:text-slate-300">
                    Sheet {activePage + 1} / {totalPages}
                  </span>
                  <button
                    type="button"
                    disabled={activePage >= totalPages - 1}
                    onClick={() => setActivePage((p) => Math.min(totalPages - 1, p + 1))}
                    aria-label="Next label sheet"
                    className="h-7 px-2 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 disabled:opacity-40 cursor-pointer"
                  >
                    <ChevronRight className="w-3.5 h-3.5" aria-hidden="true" />
                  </button>
                </div>
              )}
            </div>

            {/* Paper Sheet Container (Exact 8.5 / 11 US Letter Aspect Ratio) */}
            <div
              data-testid="avery-sheet-preview"
              className="relative w-full max-w-[612px] bg-white text-black shadow-lg border border-slate-300 shrink-0 overflow-hidden"
              style={{ aspectRatio: '8.5 / 11' }}
            >
              {/* Subtle faint grid showing all empty Avery cells on the sheet */}
              {Array.from({ length: spec.perSheet }).map((_, cellIdx) => {
                const row = Math.floor(cellIdx / spec.columns);
                const col = cellIdx % spec.columns;
                const xPct = ((spec.leftMarginIn + col * spec.horizontalPitchIn) / spec.pageWidthIn) * 100;
                const yPct = ((spec.topMarginIn + row * spec.verticalPitchIn) / spec.pageHeightIn) * 100;
                const wPct = (spec.labelWidthIn / spec.pageWidthIn) * 100;
                const hPct = (spec.labelHeightIn / spec.pageHeightIn) * 100;
                return (
                  <div
                    key={`grid-${cellIdx}`}
                    className="absolute border border-dashed border-slate-200 pointer-events-none"
                    style={{
                      left: `${xPct}%`,
                      top: `${yPct}%`,
                      width: `${wPct}%`,
                      height: `${hPct}%`,
                    }}
                  />
                );
              })}

              {/* Populated Printable Shelf Labels */}
              {currentPageEntries.map(({ box, item }) => {
                const xPct = (box.xIn / spec.pageWidthIn) * 100;
                const yPct = (box.yIn / spec.pageHeightIn) * 100;
                const wPct = (box.widthIn / spec.pageWidthIn) * 100;
                const hPct = (box.heightIn / spec.pageHeightIn) * 100;
                const barcodeValue = item.upc || item.clover_id;
                const metaLine = [item.brand, item.unit_size].filter(Boolean).join(' · ');
                const showHi5 = options.showHi5Notice && item.hi5_eligible === 'Yes';

                return (
                  <div
                    key={`${item.clover_id}-${box.index}`}
                    data-testid="shelf-label-cell"
                    className="absolute bg-white border border-slate-300 overflow-hidden flex flex-col justify-between"
                    style={{
                      left: `${xPct}%`,
                      top: `${yPct}%`,
                      width: `${wPct}%`,
                      height: `${hPct}%`,
                      padding: isMini ? '2px 4px' : isLarge ? '8px 10px' : '4px 6px',
                    }}
                  >
                    <div className="min-w-0">
                      <div
                        className={`font-bold text-black leading-tight truncate ${
                          isMini
                            ? 'text-[6px]'
                            : isLarge
                              ? 'text-[11px] whitespace-normal line-clamp-2'
                              : 'text-[8px]'
                        }`}
                      >
                        {item.normalized_name}
                      </div>
                      {options.showBrandSize && metaLine && !isMini && (
                        <div
                          className={`text-slate-600 truncate leading-tight ${
                            isLarge ? 'text-[8px] mt-0.5' : 'text-[6.5px]'
                          }`}
                        >
                          {metaLine}
                        </div>
                      )}
                    </div>

                    <div className="flex items-end justify-between gap-1 min-w-0">
                      <div className="flex flex-col items-start min-w-0">
                        {options.showPrice && item.price > 0 && (
                          <div
                            className={`font-extrabold text-black leading-none tabular-nums tracking-tight ${
                              isMini
                                ? 'text-[8px]'
                                : isLarge
                                  ? 'text-[22px]'
                                  : 'text-[13px]'
                            }`}
                          >
                            ${item.price.toFixed(2)}
                          </div>
                        )}
                        {showHi5 && (
                          <div
                            className={`font-bold text-slate-900 leading-none ${
                              isMini ? 'text-[4.5px]' : isLarge ? 'text-[7px] mt-1' : 'text-[5.5px] mt-0.5'
                            }`}
                          >
                            +6¢ HI-5
                          </div>
                        )}
                      </div>

                      {options.showBarcode && barcodeValue && !isMini && (
                        <div
                          className={`flex flex-col items-center shrink-0 ${
                            isLarge ? 'w-[96px]' : 'w-[62px]'
                          }`}
                        >
                          <div className={isLarge ? 'w-full h-[26px]' : 'w-full h-[15px]'}>
                            <SvgBarcode code={barcodeValue} />
                          </div>
                          <div
                            className={`font-mono text-black leading-none mt-0.5 tracking-tight truncate max-w-full ${
                              isLarge ? 'text-[6.5px]' : 'text-[5px]'
                            }`}
                          >
                            {barcodeValue}
                          </div>
                        </div>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>

        {/* Footer */}
        <div className="px-5 py-3.5 border-t border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 flex flex-wrap items-center justify-between gap-3 shrink-0">
          <span className="text-[11px] text-slate-500 dark:text-slate-400">
            HI-5 +6¢ prints only on eligible beer, RTD, and non-alcoholic items.
          </span>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="h-9 px-3.5 text-xs font-medium rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700 cursor-pointer"
            >
              Close
            </button>
            <button
              type="button"
              disabled={items.length === 0}
              onClick={handleDownloadHtml}
              data-testid="download-labels-html-btn"
              className="h-9 px-3.5 inline-flex items-center gap-1.5 text-xs font-semibold rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-800 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700 disabled:opacity-50 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Download HTML Sheet</span>
            </button>
            <button
              type="button"
              disabled={items.length === 0 || printing}
              onClick={handlePrint}
              data-testid="print-labels-confirm-btn"
              className="h-9 px-4 inline-flex items-center gap-1.5 text-xs font-semibold rounded-md bg-blue-700 hover:bg-blue-800 dark:bg-blue-600 dark:hover:bg-blue-500 text-white disabled:opacity-50 cursor-pointer"
            >
              <Printer className="w-3.5 h-3.5" aria-hidden="true" />
              <span>{printing ? 'Preparing Print…' : 'Print Shelf Labels'}</span>
            </button>
          </div>
        </div>
      </div>

      {/* Hidden Same-Document Print Iframe (prints clean US Letter Avery sheets without window.open) */}
      <iframe
        ref={printFrameRef}
        title="Printable Avery Shelf Labels"
        className="sr-only"
        aria-hidden="true"
      />
    </div>
  );
}
