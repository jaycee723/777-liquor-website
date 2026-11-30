import React, { useMemo, useRef, useState } from 'react';
import {
  AlignCenter,
  AlignLeft,
  AlignRight,
  Eye,
  EyeOff,
  Grid,
  Move,
  RotateCcw,
} from 'lucide-react';
import {
  AveryPresetId,
  CanonicalItem,
  LabelFontFamily,
  LabelTemplateElement,
  LabelTextAlign,
} from '../types/inventory';
import {
  LABEL_COLOR_SWATCHES,
  LABEL_FONT_OPTIONS,
  LABEL_FONT_STACKS,
  clampElementBox,
  getElementPreviewText,
  moveElementByDelta,
  sanitizeLabelAssetUrl,
  snapPercent,
} from '../utils/labelStudioEngine';
import { AVERY_SPECS, encodeBarcodePattern } from '../utils/shelfLabels';

interface LabelDesignerCanvasProps {
  preset: AveryPresetId;
  elements: LabelTemplateElement[];
  selectedElementId: string;
  previewItem: CanonicalItem;
  snapToGrid: boolean;
  onToggleSnap: () => void;
  onSelectElement: (id: string) => void;
  onUpdateElement: (id: string, patch: Partial<LabelTemplateElement>) => void;
  onResetLayout: () => void;
}

function InlineBarcodeSvg({ code }: { code: string }) {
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

interface DragState {
  mode: 'move' | 'resize';
  elementId: string;
  startClientX: number;
  startClientY: number;
  startBox: Pick<LabelTemplateElement, 'xPct' | 'yPct' | 'wPct' | 'hPct'>;
}

export function LabelDesignerCanvas({
  preset,
  elements,
  selectedElementId,
  previewItem,
  snapToGrid,
  onToggleSnap,
  onSelectElement,
  onUpdateElement,
  onResetLayout,
}: LabelDesignerCanvasProps) {
  const canvasRef = useRef<HTMLDivElement | null>(null);
  const [dragState, setDragState] = useState<DragState | null>(null);
  const spec = AVERY_SPECS[preset];

  const selectedElement =
    elements.find((el) => el.id === selectedElementId) ?? elements[0] ?? null;

  // Visual scale factor converting print points (pt) to on-screen preview pixels
  // Standard US screen width for a 2.625"-4" label in the center canvas is ~420px
  const ptToPreviewPx = useMemo(() => {
    const targetWidthPx = 420;
    const printWidthPt = spec.labelWidthIn * 72;
    return targetWidthPx / printWidthPt;
  }, [spec.labelWidthIn]);

  const handlePointerDown = (
    e: React.PointerEvent<HTMLElement>,
    el: LabelTemplateElement,
    mode: 'move' | 'resize'
  ) => {
    e.stopPropagation();
    e.currentTarget.setPointerCapture(e.pointerId);
    onSelectElement(el.id);
    setDragState({
      mode,
      elementId: el.id,
      startClientX: e.clientX,
      startClientY: e.clientY,
      startBox: {
        xPct: el.xPct,
        yPct: el.yPct,
        wPct: el.wPct,
        hPct: el.hPct,
      },
    });
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLElement>) => {
    if (!dragState || !canvasRef.current) return;
    const rect = canvasRef.current.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;

    const dxPct = ((e.clientX - dragState.startClientX) / rect.width) * 100;
    const dyPct = ((e.clientY - dragState.startClientY) / rect.height) * 100;
    const step = snapToGrid ? 2 : 0;

    if (dragState.mode === 'move') {
      const nextX = step > 0 ? snapPercent(dragState.startBox.xPct + dxPct, step) : dragState.startBox.xPct + dxPct;
      const nextY = step > 0 ? snapPercent(dragState.startBox.yPct + dyPct, step) : dragState.startBox.yPct + dyPct;
      const clamped = clampElementBox({
        xPct: nextX,
        yPct: nextY,
        wPct: dragState.startBox.wPct,
        hPct: dragState.startBox.hPct,
      });
      onUpdateElement(dragState.elementId, clamped);
    } else {
      const nextW = step > 0 ? snapPercent(dragState.startBox.wPct + dxPct, step) : dragState.startBox.wPct + dxPct;
      const nextH = step > 0 ? snapPercent(dragState.startBox.hPct + dyPct, step) : dragState.startBox.hPct + dyPct;
      const clamped = clampElementBox({
        xPct: dragState.startBox.xPct,
        yPct: dragState.startBox.yPct,
        wPct: Math.min(100 - dragState.startBox.xPct, nextW),
        hPct: Math.min(100 - dragState.startBox.yPct, nextH),
      });
      onUpdateElement(dragState.elementId, clamped);
    }
  };

  const handlePointerUp = () => {
    setDragState(null);
  };

  const handleElementKeyDown = (
    e: React.KeyboardEvent<HTMLDivElement>,
    el: LabelTemplateElement
  ) => {
    const step = e.shiftKey ? 5 : snapToGrid ? 2 : 1;
    let dx = 0;
    let dy = 0;
    if (e.key === 'ArrowLeft') dx = -step;
    else if (e.key === 'ArrowRight') dx = step;
    else if (e.key === 'ArrowUp') dy = -step;
    else if (e.key === 'ArrowDown') dy = step;
    else return;

    e.preventDefault();
    const moved = moveElementByDelta(el, dx, dy, 0);
    onUpdateElement(el.id, { xPct: moved.xPct, yPct: moved.yPct });
  };

  return (
    <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg flex flex-col overflow-hidden">
      {/* Designer Toolbar */}
      <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
        <div className="flex-1 min-w-[180px]">
          <h2 className="text-sm font-display font-bold text-slate-900 dark:text-slate-100">
            Interactive Label Designer
          </h2>
          <p className="text-[11px] text-slate-500 dark:text-slate-400">
            Drag fields or nudge with arrow keys · Avery {spec.key} ({spec.labelWidthIn}&quot; ×{' '}
            {spec.labelHeightIn}&quot;)
          </p>
        </div>
        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={onToggleSnap}
            aria-pressed={snapToGrid}
            className={`h-8 px-2.5 inline-flex items-center gap-1.5 text-xs font-medium rounded-md border whitespace-nowrap transition-colors cursor-pointer ${
              snapToGrid
                ? 'border-blue-600 bg-blue-50 dark:bg-blue-950/50 text-blue-700 dark:text-blue-300'
                : 'border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
            }`}
          >
            <Grid className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Snap Grid</span>
          </button>
          <button
            type="button"
            onClick={onResetLayout}
            className="h-8 px-2.5 inline-flex items-center gap-1.5 text-xs font-medium rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap transition-colors cursor-pointer"
          >
            <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Reset</span>
          </button>
        </div>
      </div>

      {/* Field Layer Toggles */}
      <div className="px-4 py-2.5 border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/40 flex flex-wrap items-center gap-1.5">
        <span className="text-[11px] font-semibold text-slate-500 dark:text-slate-400 mr-1">
          Fields:
        </span>
        {elements.map((el) => {
          const isSelected = selectedElement?.id === el.id;
          return (
            <div
              key={el.id}
              className={`inline-flex items-center rounded-md border text-[11px] transition-colors ${
                isSelected
                  ? 'border-blue-600 bg-blue-50 dark:bg-blue-950/60 text-blue-800 dark:text-blue-200'
                  : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300'
              }`}
            >
              <button
                type="button"
                onClick={() => onSelectElement(el.id)}
                className="h-7 px-2 font-medium cursor-pointer"
              >
                {el.label}
              </button>
              <button
                type="button"
                onClick={() => onUpdateElement(el.id, { visible: !el.visible })}
                aria-label={`${el.visible ? 'Hide' : 'Show'} ${el.label}`}
                title={`${el.visible ? 'Hide' : 'Show'} ${el.label}`}
                className="h-7 px-1.5 border-l border-slate-200 dark:border-slate-700 text-slate-500 hover:text-slate-900 dark:hover:text-slate-100 cursor-pointer"
              >
                {el.visible ? (
                  <Eye className="w-3 h-3" aria-hidden="true" />
                ) : (
                  <EyeOff className="w-3 h-3 opacity-45" aria-hidden="true" />
                )}
              </button>
            </div>
          );
        })}
      </div>

      {/* Scaled Single-Label Interactive Stage */}
      <div className="p-5 sm:p-6 bg-slate-100/80 dark:bg-slate-950 flex flex-col items-center justify-center min-h-[260px]">
        <div className="w-full max-w-[440px] mb-2 flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400">
          <span className="truncate">
            Sample: <strong className="text-slate-700 dark:text-slate-200">{previewItem.normalized_name}</strong>
          </span>
          <span className="font-mono tabular-nums shrink-0 ml-2">
            {spec.labelWidthIn}&quot; × {spec.labelHeightIn}&quot;
          </span>
        </div>

        <div
          ref={canvasRef}
          data-testid="label-designer-canvas"
          className="relative w-full max-w-[440px] bg-white text-black border-2 border-slate-300 dark:border-slate-600 rounded shadow-sm select-none overflow-hidden touch-none"
          style={{
            aspectRatio: `${spec.labelWidthIn} / ${spec.labelHeightIn}`,
            backgroundImage: snapToGrid
              ? 'linear-gradient(to right, rgba(148,163,184,0.16) 1px, transparent 1px), linear-gradient(to bottom, rgba(148,163,184,0.16) 1px, transparent 1px)'
              : undefined,
            backgroundSize: snapToGrid ? '10% 10%' : undefined,
          }}
        >
          {/* Center snap alignment guides while dragging */}
          {dragState && (
            <>
              <div
                aria-hidden="true"
                className="absolute inset-y-0 left-1/2 border-l border-dashed border-blue-400/60 pointer-events-none"
              />
              <div
                aria-hidden="true"
                className="absolute inset-x-0 top-1/2 border-t border-dashed border-blue-400/60 pointer-events-none"
              />
            </>
          )}

          {elements
            .filter((el) => el.visible)
            .map((el) => {
              const isSelected = selectedElement?.id === el.id;
              const fontSizePx = Math.max(8, Math.round(el.fontSizePt * ptToPreviewPx * 10) / 10);
              const safeLogoUrl = sanitizeLabelAssetUrl(previewItem.logo_url);
              const text = getElementPreviewText(el.type, previewItem);

              return (
                <div
                  key={el.id}
                  role="button"
                  tabIndex={0}
                  data-testid={`canvas-element-${el.type}`}
                  aria-label={`${el.label} field at X ${Math.round(el.xPct)}%, Y ${Math.round(el.yPct)}%`}
                  onClick={() => onSelectElement(el.id)}
                  onKeyDown={(e) => handleElementKeyDown(e, el)}
                  onPointerDown={(e) => handlePointerDown(e, el, 'move')}
                  onPointerMove={handlePointerMove}
                  onPointerUp={handlePointerUp}
                  className={`absolute overflow-hidden cursor-grab active:cursor-grabbing transition-shadow focus:outline-none ${
                    isSelected
                      ? 'ring-2 ring-blue-600 bg-blue-50/20 z-20'
                      : 'hover:ring-1 hover:ring-blue-400/80 z-10'
                  }`}
                  style={{
                    left: `${el.xPct}%`,
                    top: `${el.yPct}%`,
                    width: `${el.wPct}%`,
                    height: `${el.hPct}%`,
                    fontFamily: LABEL_FONT_STACKS[el.fontFamily],
                    fontSize: `${fontSizePx}px`,
                    fontWeight: el.fontWeight,
                    color: el.color,
                    textAlign: el.align,
                  }}
                >
                  {el.type === 'barcode' ? (
                    <div className="w-full h-full flex flex-col items-center justify-center px-0.5">
                      <div className="w-full flex-1 min-h-0">
                        <InlineBarcodeSvg code={previewItem.upc || previewItem.clover_id} />
                      </div>
                      <div
                        className="font-mono leading-none mt-0.5 truncate max-w-full"
                        style={{ fontSize: `${Math.max(7, fontSizePx * 0.9)}px` }}
                      >
                        {previewItem.upc || previewItem.clover_id}
                      </div>
                    </div>
                  ) : el.type === 'logo' ? (
                    safeLogoUrl ? (
                      <div className="w-full h-full flex items-center justify-center">
                        <img
                          src={safeLogoUrl}
                          alt={previewItem.brand}
                          referrerPolicy="no-referrer"
                          className="max-w-full max-h-full object-contain pointer-events-none"
                        />
                      </div>
                    ) : (
                      <div className="w-full h-full flex items-center justify-center rounded border border-slate-300 bg-slate-50 font-display font-bold text-slate-800">
                        {text}
                      </div>
                    )
                  ) : el.type === 'hi5' ? (
                    <div className="leading-none whitespace-nowrap">
                      {previewItem.hi5_eligible === 'Yes' ? (
                        '+6¢ HI-5'
                      ) : (
                        <span className="text-slate-400 italic opacity-70">(HI-5 Exempt)</span>
                      )}
                    </div>
                  ) : (
                    <div
                      className={
                        el.type === 'name'
                          ? 'leading-[1.12] line-clamp-2'
                          : el.type === 'price'
                            ? 'leading-none tabular-nums tracking-tight whitespace-nowrap'
                            : 'leading-tight truncate'
                      }
                    >
                      {text || el.label}
                    </div>
                  )}

                  {/* Bottom-right resize grip when selected */}
                  {isSelected && (
                    <span
                      role="presentation"
                      onPointerDown={(e) => handlePointerDown(e, el, 'resize')}
                      onPointerMove={handlePointerMove}
                      onPointerUp={handlePointerUp}
                      title="Drag corner to resize field"
                      className="absolute right-0 bottom-0 w-3 h-3 bg-blue-600 border border-white cursor-nwse-resize"
                    />
                  )}
                </div>
              );
            })}
        </div>
      </div>

      {/* Selected Element Properties Inspector */}
      {selectedElement && (
        <div
          data-testid="element-properties-panel"
          className="px-4 py-3.5 border-t border-slate-200 dark:border-slate-800 space-y-3"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs font-semibold text-slate-900 dark:text-slate-100">
              <Move className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" aria-hidden="true" />
              <span>{selectedElement.label} Properties</span>
            </div>
            <label className="inline-flex items-center gap-1.5 text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
              <input
                type="checkbox"
                checked={selectedElement.visible}
                onChange={(e) =>
                  onUpdateElement(selectedElement.id, { visible: e.target.checked })
                }
                className="w-4 h-4 rounded border-slate-300 dark:border-slate-600 text-blue-700"
              />
              <span>Visible on label</span>
            </label>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-xs">
            <label className="space-y-1">
              <span className="block text-[11px] font-medium text-slate-500 dark:text-slate-400">
                Font Family
              </span>
              <select
                aria-label="Selected field font family"
                value={selectedElement.fontFamily}
                onChange={(e) =>
                  onUpdateElement(selectedElement.id, {
                    fontFamily: e.target.value as LabelFontFamily,
                  })
                }
                className="w-full h-8 px-2 text-xs rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
              >
                {LABEL_FONT_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </label>

            <label className="space-y-1">
              <span className="block text-[11px] font-medium text-slate-500 dark:text-slate-400">
                Size (pt)
              </span>
              <input
                type="number"
                aria-label="Selected field font size"
                min={5}
                max={42}
                step={0.5}
                value={selectedElement.fontSizePt}
                onChange={(e) => {
                  const next = Math.min(42, Math.max(5, Number(e.target.value) || 8));
                  onUpdateElement(selectedElement.id, { fontSizePt: next });
                }}
                className="w-full h-8 px-2 text-xs font-mono tabular-nums rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
              />
            </label>

            <label className="space-y-1">
              <span className="block text-[11px] font-medium text-slate-500 dark:text-slate-400">
                Weight
              </span>
              <select
                aria-label="Selected field font weight"
                value={selectedElement.fontWeight}
                onChange={(e) =>
                  onUpdateElement(selectedElement.id, {
                    fontWeight: Number(e.target.value) as 400 | 600 | 700 | 800,
                  })
                }
                className="w-full h-8 px-2 text-xs rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
              >
                <option value={400}>Regular (400)</option>
                <option value={600}>SemiBold (600)</option>
                <option value={700}>Bold (700)</option>
                <option value={800}>Extra Bold (800)</option>
              </select>
            </label>

            <div className="space-y-1">
              <span className="block text-[11px] font-medium text-slate-500 dark:text-slate-400">
                Alignment
              </span>
              <div className="grid grid-cols-3 gap-1">
                {(
                  [
                    { value: 'left', icon: AlignLeft, label: 'Align left' },
                    { value: 'center', icon: AlignCenter, label: 'Align center' },
                    { value: 'right', icon: AlignRight, label: 'Align right' },
                  ] as Array<{
                    value: LabelTextAlign;
                    icon: React.ComponentType<{ className?: string }>;
                    label: string;
                  }>
                ).map((item) => {
                  const Icon = item.icon;
                  const active = selectedElement.align === item.value;
                  return (
                    <button
                      key={item.value}
                      type="button"
                      aria-label={item.label}
                      aria-pressed={active}
                      onClick={() => onUpdateElement(selectedElement.id, { align: item.value })}
                      className={`h-8 flex items-center justify-center rounded border cursor-pointer ${
                        active
                          ? 'border-blue-600 bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300'
                          : 'border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-600 dark:text-slate-400'
                      }`}
                    >
                      <Icon className="w-3.5 h-3.5" />
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          {/* Color & Coordinates Row */}
          <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-100 dark:border-slate-800/80">
            <div className="flex items-center gap-1.5">
              <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400 mr-1">
                Ink Color:
              </span>
              {LABEL_COLOR_SWATCHES.map((swatch) => (
                <button
                  key={swatch.hex}
                  type="button"
                  aria-label={`Set ink color to ${swatch.label}`}
                  title={swatch.label}
                  onClick={() => onUpdateElement(selectedElement.id, { color: swatch.hex })}
                  className={`w-6 h-6 rounded border cursor-pointer ${
                    selectedElement.color.toLowerCase() === swatch.hex
                      ? 'ring-2 ring-blue-600 ring-offset-1 border-white'
                      : 'border-slate-300 dark:border-slate-700'
                  }`}
                  style={{ backgroundColor: swatch.hex }}
                />
              ))}
              <input
                type="color"
                aria-label="Custom ink color"
                value={selectedElement.color}
                onChange={(e) => onUpdateElement(selectedElement.id, { color: e.target.value })}
                className="w-7 h-6 p-0.5 rounded border border-slate-300 dark:border-slate-700 bg-white cursor-pointer"
              />
            </div>

            <div className="flex items-center gap-2 text-[11px] font-mono tabular-nums text-slate-600 dark:text-slate-400">
              <span>X:{Math.round(selectedElement.xPct)}%</span>
              <span>Y:{Math.round(selectedElement.yPct)}%</span>
              <span>W:{Math.round(selectedElement.wPct)}%</span>
              <span>H:{Math.round(selectedElement.hPct)}%</span>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
