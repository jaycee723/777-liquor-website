import test from 'node:test';
import assert from 'node:assert/strict';
import {
  AVERY_SPECS,
  buildPrintableAveryHtml,
  computeAveryLayout,
  encodeBarcodePattern,
  expandLabelItems,
} from './shelfLabels.ts';
import type { CanonicalItem } from '../types/inventory.ts';

const SAMPLE_BEER: CanonicalItem = {
  clover_id: 'CLV-BEER-1',
  name: 'KONA BIG WAVE 12OZ 6PK',
  normalized_name: 'Kona Big Wave 12oz 6pk',
  brand: 'Kona Brewing',
  category: 'Beer',
  subcategory: 'Craft Beer',
  upc: '079603011001',
  price: 13.49,
  cost: 9.15,
  cost_source: 'Invoice',
  vendor: 'Paradise Beverages',
  unit_size: '12oz',
  sell_pack_qty: 6,
  packs_per_case: 4,
  hi5_eligible: 'Yes',
  logo_url: null,
  image_url: null,
  quantity: 18,
  flags: [],
  suggested_price: null,
};

const SAMPLE_VODKA: CanonicalItem = {
  ...SAMPLE_BEER,
  clover_id: 'CLV-SPIRIT-1',
  name: "TITO'S VODKA 1L",
  normalized_name: "Tito's Vodka 1 L",
  brand: "Tito's",
  category: 'Spirits',
  subcategory: 'Vodka',
  upc: '61994700001',
  price: 34.99,
  unit_size: '1 L',
  hi5_eligible: 'No',
};

test('computeAveryLayout matches core/labels.py published Avery 5160 & 5163 geometry and startOffset pagination', () => {
  const boxes5160 = computeAveryLayout('5160', 4, 29);
  assert.equal(AVERY_SPECS['5160'].perSheet, 30);
  // Cell 29 = last cell on page 0 (row 9, col 2)
  assert.equal(boxes5160[0].page, 0);
  assert.equal(boxes5160[0].row, 9);
  assert.equal(boxes5160[0].col, 2);
  assert.equal(boxes5160[0].xIn, 5.6875);
  assert.equal(boxes5160[0].yIn, 9.5);
  // Cell 30 = first cell on page 1 (row 0, col 0)
  assert.equal(boxes5160[1].page, 1);
  assert.equal(boxes5160[1].row, 0);
  assert.equal(boxes5160[1].col, 0);
  assert.equal(boxes5160[1].xIn, 0.1875);
  assert.equal(boxes5160[1].yIn, 0.5);

  const boxes5163 = computeAveryLayout('5163', 2, 0);
  assert.equal(boxes5163[1].xIn, 4.3438);
  assert.equal(boxes5163[1].widthIn, 4.0);
  assert.equal(boxes5163[1].heightIn, 2.0);
});

test('encodeBarcodePattern emits authentic 95-module UPC-A bit pattern and pads 11-digit UPC with check digit', () => {
  const upc12 = encodeBarcodePattern('079603011001');
  assert.equal(upc12.standard, 'UPC-A');
  assert.equal(upc12.bits.length, 95);
  assert.ok(upc12.bits.startsWith('101'));
  assert.ok(upc12.bits.endsWith('101'));

  const upc11 = encodeBarcodePattern('61994700001');
  assert.equal(upc11.standard, 'UPC-A');
  assert.equal(upc11.displayCode.length, 12);
  assert.equal(upc11.bits.length, 95);
});

test('expandLabelItems repeats each item accurately and buildPrintableAveryHtml renders HI-5 only for eligible items', () => {
  const expanded = expandLabelItems([SAMPLE_BEER, SAMPLE_VODKA], 2);
  assert.equal(expanded.length, 4);

  const html = buildPrintableAveryHtml([SAMPLE_BEER, SAMPLE_VODKA], {
    template: '5160',
    copiesPerItem: 1,
    startOffset: 0,
    showPrice: true,
    showBrandSize: true,
    showBarcode: true,
    showHi5Notice: true,
    showBordersOnPrint: false,
  });

  assert.ok(html.includes('Kona Big Wave 12oz 6pk'));
  assert.ok(html.includes('Tito&#39;s Vodka 1 L'));
  assert.ok(html.includes('$13.49'));
  assert.ok(html.includes('$34.99'));
  // Only 1 HI-5 badge (for beer, NOT for spirits)
  assert.equal((html.match(/\+6¢ HI-5/g) ?? []).length, 1);
  assert.ok(html.includes('@page { size: letter; margin: 0; }'));
});
