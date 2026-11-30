import {
  AveryPresetId,
  CanonicalItem,
  LabelElementType,
  LabelFontFamily,
  LabelQueueEntry,
  LabelTemplate,
  LabelTemplateElement,
} from '../types/inventory';
import { getBrandInitials } from './inventoryRules';
import {
  AVERY_SPECS,
  buildBarcodeSvgMarkup,
  computeAveryLayout,
  escapeHtml,
} from './shelfLabels';

export const LABEL_FONT_STACKS: Record<LabelFontFamily, string> = {
  sans: 'Arial, Helvetica, sans-serif',
  display: '"Plus Jakarta Sans", Arial, Helvetica, sans-serif',
  serif: 'Georgia, "Times New Roman", serif',
  mono: '"JetBrains Mono", "Courier New", monospace',
};

export const LABEL_FONT_OPTIONS: Array<{ value: LabelFontFamily; label: string }> = [
  { value: 'sans', label: 'Clean Sans (Arial)' },
  { value: 'display', label: 'Display Sans' },
  { value: 'serif', label: 'Editorial Serif' },
  { value: 'mono', label: 'Monospace (Tabular)' },
];

export const LABEL_COLOR_SWATCHES: Array<{ hex: string; label: string }> = [
  { hex: '#000000', label: 'Jet Black' },
  { hex: '#1e293b', label: 'Slate Ink' },
  { hex: '#475569', label: 'Muted Slate' },
  { hex: '#1d4ed8', label: 'Store Blue' },
  { hex: '#b91c1c', label: 'Sale Crimson' },
  { hex: '#15803d', label: 'Hawaii Green' },
];

export function createDefaultElementsForPreset(preset: AveryPresetId): LabelTemplateElement[] {
  if (preset === '5167') {
    // Mini 0.5" x 1.75" (80/sheet): ultra-compact, focused on name + price + optional HI-5
    return [
      {
        id: 'el-name',
        type: 'name',
        label: 'Product Name',
        visible: true,
        xPct: 4,
        yPct: 6,
        wPct: 92,
        hPct: 44,
        fontFamily: 'sans',
        fontSizePt: 6.5,
        fontWeight: 700,
        color: '#000000',
        align: 'left',
      },
      {
        id: 'el-price',
        type: 'price',
        label: 'Shelf Price',
        visible: true,
        xPct: 4,
        yPct: 50,
        wPct: 54,
        hPct: 44,
        fontFamily: 'mono',
        fontSizePt: 9.5,
        fontWeight: 800,
        color: '#000000',
        align: 'left',
      },
      {
        id: 'el-hi5',
        type: 'hi5',
        label: 'HI-5 Deposit',
        visible: true,
        xPct: 58,
        yPct: 56,
        wPct: 38,
        hPct: 34,
        fontFamily: 'sans',
        fontSizePt: 5.5,
        fontWeight: 700,
        color: '#1e293b',
        align: 'right',
      },
      {
        id: 'el-size',
        type: 'size',
        label: 'Unit Size',
        visible: false,
        xPct: 4,
        yPct: 36,
        wPct: 50,
        hPct: 22,
        fontFamily: 'sans',
        fontSizePt: 5.5,
        fontWeight: 400,
        color: '#475569',
        align: 'left',
      },
      {
        id: 'el-brand',
        type: 'brand',
        label: 'Brand',
        visible: false,
        xPct: 54,
        yPct: 36,
        wPct: 42,
        hPct: 22,
        fontFamily: 'sans',
        fontSizePt: 5.5,
        fontWeight: 600,
        color: '#475569',
        align: 'right',
      },
      {
        id: 'el-logo',
        type: 'logo',
        label: 'Brand Logo',
        visible: false,
        xPct: 78,
        yPct: 8,
        wPct: 18,
        hPct: 42,
        fontFamily: 'display',
        fontSizePt: 6,
        fontWeight: 700,
        color: '#0f172a',
        align: 'center',
      },
      {
        id: 'el-barcode',
        type: 'barcode',
        label: 'UPC Barcode',
        visible: false,
        xPct: 48,
        yPct: 50,
        wPct: 48,
        hPct: 44,
        fontFamily: 'mono',
        fontSizePt: 5,
        fontWeight: 400,
        color: '#000000',
        align: 'center',
      },
    ];
  }

  if (preset === '5163' || preset === '5164') {
    // Large shelf / cooler door tags (2"x4" or 3.33"x4")
    const isExtraTall = preset === '5164';
    return [
      {
        id: 'el-logo',
        type: 'logo',
        label: 'Brand Logo',
        visible: true,
        xPct: 4,
        yPct: 6,
        wPct: 15,
        hPct: isExtraTall ? 22 : 28,
        fontFamily: 'display',
        fontSizePt: isExtraTall ? 11 : 9,
        fontWeight: 700,
        color: '#0f172a',
        align: 'center',
      },
      {
        id: 'el-name',
        type: 'name',
        label: 'Product Name',
        visible: true,
        xPct: 21,
        yPct: 6,
        wPct: 75,
        hPct: 28,
        fontFamily: 'display',
        fontSizePt: isExtraTall ? 16 : 13,
        fontWeight: 700,
        color: '#000000',
        align: 'left',
      },
      {
        id: 'el-brand',
        type: 'brand',
        label: 'Brand',
        visible: true,
        xPct: 21,
        yPct: 34,
        wPct: 42,
        hPct: 12,
        fontFamily: 'sans',
        fontSizePt: isExtraTall ? 10 : 8.5,
        fontWeight: 600,
        color: '#475569',
        align: 'left',
      },
      {
        id: 'el-size',
        type: 'size',
        label: 'Unit Size',
        visible: true,
        xPct: 64,
        yPct: 34,
        wPct: 32,
        hPct: 12,
        fontFamily: 'sans',
        fontSizePt: isExtraTall ? 10 : 8.5,
        fontWeight: 600,
        color: '#475569',
        align: 'right',
      },
      {
        id: 'el-price',
        type: 'price',
        label: 'Shelf Price',
        visible: true,
        xPct: 4,
        yPct: 50,
        wPct: 50,
        hPct: 34,
        fontFamily: 'mono',
        fontSizePt: isExtraTall ? 34 : 26,
        fontWeight: 800,
        color: '#000000',
        align: 'left',
      },
      {
        id: 'el-hi5',
        type: 'hi5',
        label: 'HI-5 Deposit',
        visible: true,
        xPct: 4,
        yPct: 83,
        wPct: 46,
        hPct: 12,
        fontFamily: 'sans',
        fontSizePt: isExtraTall ? 9 : 7.5,
        fontWeight: 700,
        color: '#1e293b',
        align: 'left',
      },
      {
        id: 'el-barcode',
        type: 'barcode',
        label: 'UPC Barcode',
        visible: true,
        xPct: 56,
        yPct: 54,
        wPct: 40,
        hPct: 40,
        fontFamily: 'mono',
        fontSizePt: 7.5,
        fontWeight: 400,
        color: '#000000',
        align: 'center',
      },
    ];
  }

  // Standard 5160 / 8160 (1" x 2.625") and wide 5161 (1" x 4")
  const isWide = preset === '5161';
  return [
    {
      id: 'el-logo',
      type: 'logo',
      label: 'Brand Logo',
      visible: isWide,
      xPct: 3,
      yPct: 8,
      wPct: 13,
      hPct: 40,
      fontFamily: 'display',
      fontSizePt: 7,
      fontWeight: 700,
      color: '#0f172a',
      align: 'center',
    },
    {
      id: 'el-name',
      type: 'name',
      label: 'Product Name',
      visible: true,
      xPct: isWide ? 18 : 4,
      yPct: 6,
      wPct: isWide ? 78 : 92,
      hPct: 30,
      fontFamily: 'sans',
      fontSizePt: isWide ? 9.5 : 8.5,
      fontWeight: 700,
      color: '#000000',
      align: 'left',
    },
    {
      id: 'el-brand',
      type: 'brand',
      label: 'Brand',
      visible: true,
      xPct: isWide ? 18 : 4,
      yPct: 35,
      wPct: isWide ? 44 : 54,
      hPct: 15,
      fontFamily: 'sans',
      fontSizePt: 6.5,
      fontWeight: 600,
      color: '#475569',
      align: 'left',
    },
    {
      id: 'el-size',
      type: 'size',
      label: 'Unit Size',
      visible: true,
      xPct: isWide ? 64 : 59,
      yPct: 35,
      wPct: isWide ? 32 : 37,
      hPct: 15,
      fontFamily: 'sans',
      fontSizePt: 6.5,
      fontWeight: 400,
      color: '#475569',
      align: 'right',
    },
    {
      id: 'el-price',
      type: 'price',
      label: 'Shelf Price',
      visible: true,
      xPct: 4,
      yPct: 52,
      wPct: isWide ? 46 : 48,
      hPct: 32,
      fontFamily: 'mono',
      fontSizePt: isWide ? 17 : 15,
      fontWeight: 800,
      color: '#000000',
      align: 'left',
    },
    {
      id: 'el-hi5',
      type: 'hi5',
      label: 'HI-5 Deposit',
      visible: true,
      xPct: 4,
      yPct: 82,
      wPct: 46,
      hPct: 14,
      fontFamily: 'sans',
      fontSizePt: 5.8,
      fontWeight: 700,
      color: '#1e293b',
      align: 'left',
    },
    {
      id: 'el-barcode',
      type: 'barcode',
      label: 'UPC Barcode',
      visible: true,
      xPct: isWide ? 56 : 54,
      yPct: 53,
      wPct: isWide ? 40 : 42,
      hPct: 42,
      fontFamily: 'mono',
      fontSizePt: 5.5,
      fontWeight: 400,
      color: '#000000',
      align: 'center',
    },
  ];
}

export function createStarterLabelTemplates(): LabelTemplate[] {
  const now = '2026-11-28T09:00:00.000Z';
  return [
    {
      id: 'tpl-default-5160',
      name: 'Standard Shelf Tag (5160)',
      preset: '5160',
      elements: createDefaultElementsForPreset('5160'),
      isStarter: true,
      updated_at: now,
    },
    {
      id: 'tpl-cooler-5163',
      name: 'Cooler Door Bold Price (5163)',
      preset: '5163',
      elements: createDefaultElementsForPreset('5163'),
      isStarter: true,
      updated_at: now,
    },
    {
      id: 'tpl-mini-5167',
      name: 'Mini Bottle Neck Tag (5167)',
      preset: '5167',
      elements: createDefaultElementsForPreset('5167'),
      isStarter: true,
      updated_at: now,
    },
  ];
}

export function snapPercent(value: number, step = 2): number {
  if (step <= 0) return Math.round(value * 10) / 10;
  return Math.round(value / step) * step;
}

export function clampElementBox(
  box: Pick<LabelTemplateElement, 'xPct' | 'yPct' | 'wPct' | 'hPct'>
): Pick<LabelTemplateElement, 'xPct' | 'yPct' | 'wPct' | 'hPct'> {
  const wPct = Math.min(100, Math.max(8, Math.round(box.wPct * 10) / 10));
  const hPct = Math.min(100, Math.max(10, Math.round(box.hPct * 10) / 10));
  const xPct = Math.min(100 - wPct, Math.max(0, Math.round(box.xPct * 10) / 10));
  const yPct = Math.min(100 - hPct, Math.max(0, Math.round(box.yPct * 10) / 10));
  return { xPct, yPct, wPct, hPct };
}

export function moveElementByDelta(
  element: LabelTemplateElement,
  dxPct: number,
  dyPct: number,
  snapStep = 0
): LabelTemplateElement {
  const rawX = element.xPct + dxPct;
  const rawY = element.yPct + dyPct;
  const nextX = snapStep > 0 ? snapPercent(rawX, snapStep) : rawX;
  const nextY = snapStep > 0 ? snapPercent(rawY, snapStep) : rawY;
  const clamped = clampElementBox({
    xPct: nextX,
    yPct: nextY,
    wPct: element.wPct,
    hPct: element.hPct,
  });
  return { ...element, ...clamped };
}

export function expandLabelQueue(entries: LabelQueueEntry[]): CanonicalItem[] {
  const expanded: CanonicalItem[] = [];
  for (const entry of entries) {
    const count = Math.min(30, Math.max(1, Math.floor(entry.copies || 1)));
    for (let i = 0; i < count; i += 1) {
      expanded.push(entry.item);
    }
  }
  return expanded;
}

export function sanitizeLabelAssetUrl(url: string | null | undefined): string | null {
  if (!url) return null;
  const trimmed = url.trim();
  if (!trimmed) return null;
  if (trimmed.startsWith('/')) {
    return trimmed.startsWith('//') ? null : trimmed;
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.toString();
    }
  } catch {
    return null;
  }
  return null;
}

export function getElementPreviewText(type: LabelElementType, item: CanonicalItem): string {
  switch (type) {
    case 'name':
      return item.normalized_name || item.name || 'Unnamed Item';
    case 'price':
      return item.price > 0 ? `$${item.price.toFixed(2)}` : '';
    case 'size':
      return item.unit_size || '';
    case 'brand':
      return item.brand || '';
    case 'hi5':
      return item.hi5_eligible === 'Yes' ? '+6¢ HI-5' : '';
    case 'barcode':
      return item.upc || item.clover_id || '';
    case 'logo':
      return getBrandInitials(item.brand, item.normalized_name || item.name);
    default:
      return '';
  }
}

export function buildCustomTemplateAveryHtml(
  entries: LabelQueueEntry[],
  preset: AveryPresetId,
  elements: LabelTemplateElement[],
  options: { startOffset?: number; showBordersOnPrint?: boolean; title?: string } = {}
): { html: string; totalLabels: number; totalPages: number } {
  const spec = AVERY_SPECS[preset];
  const expanded = expandLabelQueue(entries);
  const startOffset = Math.min(spec.perSheet - 1, Math.max(0, Math.floor(options.startOffset ?? 0)));
  const boxes = computeAveryLayout(preset, expanded.length, startOffset);
  const visibleElements = elements.filter((el) => el.visible);
  const totalPages = boxes.length === 0 ? 1 : Math.max(...boxes.map((b) => b.page)) + 1;

  const pages = new Map<number, string[]>();

  expanded.forEach((item, idx) => {
    const box = boxes[idx];
    const childrenHtml = visibleElements
      .map((el) => {
        const clamped = clampElementBox(el);
        const fontStack = LABEL_FONT_STACKS[el.fontFamily] ?? LABEL_FONT_STACKS.sans;
        const safeColor = /^#[0-9a-fA-F]{3,8}$/.test(el.color) ? el.color : '#000000';
        const baseStyle = `position:absolute;left:${clamped.xPct}%;top:${clamped.yPct}%;width:${clamped.wPct}%;height:${clamped.hPct}%;overflow:hidden;font-family:${fontStack};font-size:${el.fontSizePt}pt;font-weight:${el.fontWeight};color:${safeColor};text-align:${el.align};`;

        if (el.type === 'hi5') {
          if (item.hi5_eligible !== 'Yes') return '';
          return `<div style="${baseStyle}line-height:1.1;white-space:nowrap;">+6¢ HI-5</div>`;
        }

        if (el.type === 'barcode') {
          const code = item.upc || item.clover_id;
          if (!code) return '';
          const svg = buildBarcodeSvgMarkup(code);
          return `<div style="${baseStyle}display:flex;flex-direction:column;align-items:center;justify-content:center;">
            <div style="width:100%;flex:1;min-height:0;">${svg}</div>
            <div style="font-family:${LABEL_FONT_STACKS.mono};font-size:${Math.max(4.5, el.fontSizePt)}pt;line-height:1.1;margin-top:1pt;white-space:nowrap;">${escapeHtml(code)}</div>
          </div>`;
        }

        if (el.type === 'logo') {
          const safeUrl = sanitizeLabelAssetUrl(item.logo_url);
          const initials = escapeHtml(getBrandInitials(item.brand, item.normalized_name || item.name));
          if (safeUrl) {
            return `<div style="${baseStyle}display:flex;align-items:center;justify-content:center;">
              <img src="${escapeHtml(safeUrl)}" alt="" style="max-width:100%;max-height:100%;object-fit:contain;display:block;" />
            </div>`;
          }
          return `<div style="${baseStyle}display:flex;align-items:center;justify-content:center;border:0.6pt solid #cbd5e1;border-radius:2pt;background:#f8fafc;">
            <span>${initials}</span>
          </div>`;
        }

        const text = getElementPreviewText(el.type, item);
        if (!text) return '';

        const extraTextStyle =
          el.type === 'name'
            ? 'line-height:1.12;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;'
            : el.type === 'price'
              ? 'line-height:1;letter-spacing:-0.02em;font-variant-numeric:tabular-nums;white-space:nowrap;'
              : 'line-height:1.15;white-space:nowrap;text-overflow:ellipsis;';

        return `<div style="${baseStyle}${extraTextStyle}">${escapeHtml(text)}</div>`;
      })
      .join('');

    const labelHtml = `<div class="label" style="left:${box.xIn}in;top:${box.yIn}in;width:${box.widthIn}in;height:${box.heightIn}in;${
      options.showBordersOnPrint ? 'border:0.5pt dashed #94a3b8;' : ''
    }">${childrenHtml}</div>`;

    const existing = pages.get(box.page) ?? [];
    existing.push(labelHtml);
    pages.set(box.page, existing);
  });

  const sheetsMarkup = Array.from(pages.entries())
    .sort(([a], [b]) => a - b)
    .map(([, labels]) => `<div class="sheet">${labels.join('')}</div>`)
    .join('\n');

  const safeTitle = escapeHtml(options.title || `777 Liquor Label Studio — Avery ${spec.key}`);
  const html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>${safeTitle}</title>
  <style>
    @page { size: letter; margin: 0; }
    * { box-sizing: border-box; }
    html, body { margin: 0; padding: 0; background: #ffffff; color: #000000; }
    .sheet { position: relative; width: ${spec.pageWidthIn}in; height: ${spec.pageHeightIn}in; page-break-after: always; overflow: hidden; background: #ffffff; }
    .sheet:last-child { page-break-after: auto; }
    .label { position: absolute; overflow: hidden; background: #ffffff; }
  </style>
</head>
<body>
${sheetsMarkup}
</body>
</html>`;

  return { html, totalLabels: expanded.length, totalPages };
}
