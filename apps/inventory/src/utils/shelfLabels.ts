import { CanonicalItem } from '../types/inventory';

export type AveryTemplateKey = '5160' | '8160' | '5161' | '5163' | '5164' | '5167';

export interface AverySpec {
  key: AveryTemplateKey;
  name: string;
  shortLabel: string;
  labelWidthIn: number;
  labelHeightIn: number;
  pageWidthIn: number;
  pageHeightIn: number;
  topMarginIn: number;
  leftMarginIn: number;
  horizontalPitchIn: number;
  verticalPitchIn: number;
  columns: number;
  rows: number;
  perSheet: number;
}

/**
 * Exact published Avery US Letter (8.5" x 11") sheet dimensions matching core/labels.py.
 */
export const AVERY_SPECS: Record<AveryTemplateKey, AverySpec> = {
  '5160': {
    key: '5160',
    name: 'Avery 5160 — 1" × 2-5/8" (30/sheet)',
    shortLabel: '5160 · 1" × 2⅝" (30/sheet)',
    labelWidthIn: 2.625,
    labelHeightIn: 1.0,
    pageWidthIn: 8.5,
    pageHeightIn: 11.0,
    topMarginIn: 0.5,
    leftMarginIn: 0.1875,
    horizontalPitchIn: 2.75,
    verticalPitchIn: 1.0,
    columns: 3,
    rows: 10,
    perSheet: 30,
  },
  '8160': {
    key: '8160',
    name: 'Avery 8160 — 1" × 2-5/8" (30/sheet)',
    shortLabel: '8160 · 1" × 2⅝" (30/sheet)',
    labelWidthIn: 2.625,
    labelHeightIn: 1.0,
    pageWidthIn: 8.5,
    pageHeightIn: 11.0,
    topMarginIn: 0.5,
    leftMarginIn: 0.1875,
    horizontalPitchIn: 2.75,
    verticalPitchIn: 1.0,
    columns: 3,
    rows: 10,
    perSheet: 30,
  },
  '5161': {
    key: '5161',
    name: 'Avery 5161 — 1" × 4" (20/sheet)',
    shortLabel: '5161 · 1" × 4" (20/sheet)',
    labelWidthIn: 4.0,
    labelHeightIn: 1.0,
    pageWidthIn: 8.5,
    pageHeightIn: 11.0,
    topMarginIn: 0.5,
    leftMarginIn: 0.15625,
    horizontalPitchIn: 4.1875,
    verticalPitchIn: 1.0,
    columns: 2,
    rows: 10,
    perSheet: 20,
  },
  '5163': {
    key: '5163',
    name: 'Avery 5163 — 2" × 4" (10/sheet)',
    shortLabel: '5163 · 2" × 4" (10/sheet)',
    labelWidthIn: 4.0,
    labelHeightIn: 2.0,
    pageWidthIn: 8.5,
    pageHeightIn: 11.0,
    topMarginIn: 0.5,
    leftMarginIn: 0.15625,
    horizontalPitchIn: 4.1875,
    verticalPitchIn: 2.0,
    columns: 2,
    rows: 5,
    perSheet: 10,
  },
  '5164': {
    key: '5164',
    name: 'Avery 5164 — 3-1/3" × 4" (6/sheet)',
    shortLabel: '5164 · 3⅓" × 4" (6/sheet)',
    labelWidthIn: 4.0,
    labelHeightIn: 3.3333,
    pageWidthIn: 8.5,
    pageHeightIn: 11.0,
    topMarginIn: 0.5,
    leftMarginIn: 0.15625,
    horizontalPitchIn: 4.1875,
    verticalPitchIn: 3.3333,
    columns: 2,
    rows: 3,
    perSheet: 6,
  },
  '5167': {
    key: '5167',
    name: 'Avery 5167 — 1/2" × 1-3/4" (80/sheet)',
    shortLabel: '5167 · ½" × 1¾" (80/sheet)',
    labelWidthIn: 1.75,
    labelHeightIn: 0.5,
    pageWidthIn: 8.5,
    pageHeightIn: 11.0,
    topMarginIn: 0.5,
    leftMarginIn: 0.3125,
    horizontalPitchIn: 1.9375,
    verticalPitchIn: 0.5,
    columns: 4,
    rows: 20,
    perSheet: 80,
  },
};

export const AVERY_SPEC_LIST: AverySpec[] = [
  AVERY_SPECS['5160'],
  AVERY_SPECS['8160'],
  AVERY_SPECS['5161'],
  AVERY_SPECS['5163'],
  AVERY_SPECS['5164'],
  AVERY_SPECS['5167'],
];

export interface LabelBox {
  index: number;
  page: number;
  row: number;
  col: number;
  xIn: number;
  yIn: number;
  widthIn: number;
  heightIn: number;
}

export interface ShelfLabelOptions {
  template: AveryTemplateKey;
  copiesPerItem: number;
  startOffset: number;
  showPrice: boolean;
  showBrandSize: boolean;
  showBarcode: boolean;
  showHi5Notice: boolean;
  showBordersOnPrint: boolean;
}

export const DEFAULT_SHELF_LABEL_OPTIONS: ShelfLabelOptions = {
  template: '5160',
  copiesPerItem: 1,
  startOffset: 0,
  showPrice: true,
  showBrandSize: true,
  showBarcode: true,
  showHi5Notice: true,
  showBordersOnPrint: false,
};

export function computeAveryLayout(
  template: AveryTemplateKey,
  count: number,
  startOffset = 0
): LabelBox[] {
  const spec = AVERY_SPECS[template];
  const safeOffset = Math.max(0, Math.floor(startOffset));
  const boxes: LabelBox[] = [];

  for (let i = 0; i < count; i += 1) {
    const cell = safeOffset + i;
    const page = Math.floor(cell / spec.perSheet);
    const within = cell % spec.perSheet;
    const row = Math.floor(within / spec.columns);
    const col = within % spec.columns;
    const xIn = Math.round((spec.leftMarginIn + col * spec.horizontalPitchIn) * 10000) / 10000;
    const yIn = Math.round((spec.topMarginIn + row * spec.verticalPitchIn) * 10000) / 10000;

    boxes.push({
      index: i,
      page,
      row,
      col,
      xIn,
      yIn,
      widthIn: spec.labelWidthIn,
      heightIn: spec.labelHeightIn,
    });
  }

  return boxes;
}

export function expandLabelItems(items: CanonicalItem[], copiesPerItem: number): CanonicalItem[] {
  const copies = Math.min(30, Math.max(1, Math.floor(copiesPerItem)));
  const expanded: CanonicalItem[] = [];
  for (const item of items) {
    for (let c = 0; c < copies; c += 1) {
      expanded.push(item);
    }
  }
  return expanded;
}

// Authentic UPC-A L/R parity tables (7 modules per digit, 95 total modules)
const UPC_L_CODES = [
  '0001101',
  '0011001',
  '0010011',
  '0111101',
  '0100011',
  '0110001',
  '0101111',
  '0111011',
  '0110111',
  '0001011',
];

const UPC_R_CODES = [
  '1110010',
  '1100110',
  '1101100',
  '1000010',
  '1011100',
  '1001110',
  '1010000',
  '1000100',
  '1001000',
  '1110100',
];

function computeUpcACheckDigit(elevenDigits: string): string {
  let oddSum = 0;
  let evenSum = 0;
  for (let i = 0; i < 11; i += 1) {
    const d = Number(elevenDigits[i]);
    if (i % 2 === 0) oddSum += d;
    else evenSum += d;
  }
  const mod = (oddSum * 3 + evenSum) % 10;
  return String(mod === 0 ? 0 : 10 - mod);
}

/**
 * Encodes a 12-digit UPC-A (or 11-digit UPC-A with computed check digit, or 13-digit leading-zero EAN-13)
 * into an authentic 95-module binary bar string. Falls back to a deterministic bar pattern for non-UPC codes.
 */
export function encodeBarcodePattern(rawCode: string): {
  bits: string;
  displayCode: string;
  standard: 'UPC-A' | 'CODE';
} {
  const cleaned = rawCode.trim();
  const digitsOnly = cleaned.replace(/\D/g, '');

  let upc12: string | null = null;
  if (digitsOnly.length === 12) {
    upc12 = digitsOnly;
  } else if (digitsOnly.length === 11) {
    upc12 = `${digitsOnly}${computeUpcACheckDigit(digitsOnly)}`;
  } else if (digitsOnly.length === 13 && digitsOnly.startsWith('0')) {
    upc12 = digitsOnly.slice(1);
  }

  if (upc12) {
    let bits = '101'; // Left guard
    for (let i = 0; i < 6; i += 1) {
      bits += UPC_L_CODES[Number(upc12[i])];
    }
    bits += '01010'; // Center guard
    for (let i = 6; i < 12; i += 1) {
      bits += UPC_R_CODES[Number(upc12[i])];
    }
    bits += '101'; // Right guard
    return { bits, displayCode: upc12, standard: 'UPC-A' };
  }

  // Deterministic fallback pattern for short UPCs or Clover IDs
  const seed = cleaned || '777LIQUOR';
  let bits = '1010';
  for (let i = 0; i < Math.min(12, seed.length); i += 1) {
    const code = seed.charCodeAt(i);
    bits += (code % 2 === 0 ? '110100' : '100110');
  }
  bits += '101';
  return { bits, displayCode: cleaned, standard: 'CODE' };
}

export function buildBarcodeSvgMarkup(rawCode: string): string {
  const { bits } = encodeBarcodePattern(rawCode);
  const totalWidth = bits.length;
  const rects: string[] = [];

  let x = 0;
  while (x < totalWidth) {
    if (bits[x] === '1') {
      let run = 1;
      while (x + run < totalWidth && bits[x + run] === '1') run += 1;
      rects.push(`<rect x="${x}" y="0" width="${run}" height="24" fill="#000000"/>`);
      x += run;
    } else {
      x += 1;
    }
  }

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${totalWidth} 24" preserveAspectRatio="none" style="width:100%;height:100%;display:block;" aria-hidden="true">${rects.join('')}</svg>`;
}

export function escapeHtml(input: string): string {
  return input
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function buildPrintableAveryHtml(
  items: CanonicalItem[],
  options: ShelfLabelOptions
): string {
  const spec = AVERY_SPECS[options.template];
  const expanded = expandLabelItems(items, options.copiesPerItem);
  const boxes = computeAveryLayout(options.template, expanded.length, options.startOffset);
  const isMini = spec.key === '5167';
  const isLarge = spec.key === '5163' || spec.key === '5164';

  const pages = new Map<number, string[]>();

  expanded.forEach((item, idx) => {
    const box = boxes[idx];
    const displayName = escapeHtml(item.normalized_name || item.name);
    const metaParts = [item.brand, item.unit_size].filter(Boolean);
    const metaLine = escapeHtml(metaParts.join(' · '));
    const priceText = item.price > 0 ? `$${item.price.toFixed(2)}` : '';
    const showHi5 = options.showHi5Notice && item.hi5_eligible === 'Yes';
    const barcodeValue = item.upc || item.clover_id;
    const barcodeSvg = options.showBarcode && barcodeValue ? buildBarcodeSvgMarkup(barcodeValue) : '';

    const nameSize = isMini ? '6.5pt' : isLarge ? '13pt' : '8.5pt';
    const metaSize = isMini ? '5.5pt' : isLarge ? '9pt' : '6.5pt';
    const priceSize = isMini ? '9.5pt' : isLarge ? '26pt' : '15pt';
    const pad = isMini ? '0.04in 0.06in' : isLarge ? '0.14in 0.16in' : '0.07in 0.09in';

    const labelHtml = `
      <div class="label" style="left:${box.xIn}in;top:${box.yIn}in;width:${box.widthIn}in;height:${box.heightIn}in;padding:${pad};${
        options.showBordersOnPrint ? 'border:0.5pt dashed #94a3b8;' : ''
      }">
        <div class="label-top">
          <div class="name" style="font-size:${nameSize};">${displayName}</div>
          ${
            options.showBrandSize && metaLine && !isMini
              ? `<div class="meta" style="font-size:${metaSize};">${metaLine}</div>`
              : ''
          }
        </div>
        <div class="label-bottom">
          <div class="price-col">
            ${
              options.showPrice && priceText
                ? `<div class="price" style="font-size:${priceSize};">${escapeHtml(priceText)}</div>`
                : ''
            }
            ${
              showHi5
                ? `<div class="hi5" style="font-size:${isMini ? '5pt' : isLarge ? '8pt' : '6pt'};">+6¢ HI-5</div>`
                : ''
            }
          </div>
          ${
            barcodeSvg && !isMini
              ? `<div class="barcode-col" style="width:${isLarge ? '1.45in' : '0.92in'};">
                   <div class="barcode-svg" style="height:${isLarge ? '0.42in' : '0.24in'};">${barcodeSvg}</div>
                   <div class="barcode-num" style="font-size:${isLarge ? '7.5pt' : '5.8pt'};">${escapeHtml(barcodeValue)}</div>
                 </div>`
              : ''
          }
        </div>
      </div>`;

    const existing = pages.get(box.page) ?? [];
    existing.push(labelHtml);
    pages.set(box.page, existing);
  });

  const sheetsMarkup = Array.from(pages.entries())
    .sort(([a], [b]) => a - b)
    .map(([, labels]) => `<div class="sheet">${labels.join('')}</div>`)
    .join('\n');

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>777 Liquor Shelf Labels — Avery ${spec.key}</title>
  <style>
    @page { size: letter; margin: 0; }
    * { box-sizing: border-box; }
    html, body { margin: 0; padding: 0; background: #ffffff; color: #000000; font-family: Arial, Helvetica, sans-serif; }
    .sheet { position: relative; width: ${spec.pageWidthIn}in; height: ${spec.pageHeightIn}in; page-break-after: always; overflow: hidden; }
    .sheet:last-child { page-break-after: auto; }
    .label { position: absolute; overflow: hidden; display: flex; flex-direction: column; justify-content: space-between; background: #ffffff; }
    .name { font-weight: 700; line-height: 1.15; overflow: hidden; text-overflow: ellipsis; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; }
    .meta { color: #334155; line-height: 1.15; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; margin-top: 1pt; }
    .label-bottom { display: flex; align-items: flex-end; justify-content: space-between; gap: 4pt; }
    .price-col { display: flex; flex-direction: column; align-items: flex-start; }
    .price { font-weight: 800; line-height: 1; letter-spacing: -0.02em; font-variant-numeric: tabular-nums; }
    .hi5 { font-weight: 700; color: #0f172a; margin-top: 1.5pt; }
    .barcode-col { display: flex; flex-direction: column; align-items: center; flex-shrink: 0; }
    .barcode-svg { width: 100%; }
    .barcode-num { font-family: "Courier New", monospace; letter-spacing: 0.4pt; line-height: 1.1; margin-top: 1pt; white-space: nowrap; }
  </style>
</head>
<body>
${sheetsMarkup}
</body>
</html>`;
}
