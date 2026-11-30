import test from 'node:test';
import assert from 'node:assert/strict';
import { CanonicalItem } from '../types/inventory';
import { AVERY_SPEC_LIST } from './shelfLabels';
import {
  buildCustomTemplateAveryHtml,
  clampElementBox,
  createDefaultElementsForPreset,
  createStarterLabelTemplates,
  expandLabelQueue,
  moveElementByDelta,
  sanitizeLabelAssetUrl,
  snapPercent,
} from './labelStudioEngine';

const SAMPLE_BEER: CanonicalItem = {
  clover_id: 'CLV-BEER-1',
  name: 'kona big wave 12oz 6pk',
  normalized_name: 'Kona Big Wave Golden Ale 12oz 6pk',
  brand: 'Kona Brewing',
  category: 'Beer',
  subcategory: 'Craft Beer',
  upc: '796030114977',
  price: 12.99,
  cost: 8.5,
  cost_source: 'Invoice',
  vendor: 'Paradise Beverages',
  unit_size: '12oz 6pk',
  sell_pack_qty: 6,
  packs_per_case: 4,
  hi5_eligible: 'Yes',
  logo_url: 'https://cdn.example.com/kona.png',
  image_url: null,
  quantity: 14,
  flags: [],
  suggested_price: null,
};

const SAMPLE_SPIRIT: CanonicalItem = {
  clover_id: 'CLV-SPIRIT-1',
  name: "tito's handmade vodka 1 l <script>",
  normalized_name: "Tito's Handmade Vodka 1 L <script>",
  brand: "Tito's",
  category: 'Spirits',
  subcategory: 'Vodka',
  upc: '619947000020',
  price: 29.99,
  cost: 19.5,
  cost_source: 'Invoice',
  vendor: 'RNDC Hawaii',
  unit_size: '1 L',
  sell_pack_qty: 1,
  packs_per_case: 12,
  hi5_eligible: 'No',
  logo_url: 'javascript:alert(1)',
  image_url: null,
  quantity: 8,
  flags: [],
  suggested_price: null,
};

test('createDefaultElementsForPreset creates valid bounded elements for every Avery preset', () => {
  for (const spec of AVERY_SPEC_LIST) {
    const elements = createDefaultElementsForPreset(spec.key);
    assert.ok(elements.length >= 7, `Expected 7 canonical fields for ${spec.key}`);
    for (const el of elements) {
      assert.ok(el.xPct >= 0 && el.xPct <= 100);
      assert.ok(el.yPct >= 0 && el.yPct <= 100);
      assert.ok(el.xPct + el.wPct <= 100.1, `Element ${el.type} overflows width on ${spec.key}`);
      assert.ok(el.yPct + el.hPct <= 100.1, `Element ${el.type} overflows height on ${spec.key}`);
    }
  }
});

test('starter templates include 5160, 5163, and 5167 store presets', () => {
  const starters = createStarterLabelTemplates();
  assert.equal(starters.length, 3);
  assert.deepEqual(
    starters.map((t) => t.preset),
    ['5160', '5163', '5167']
  );
});

test('clampElementBox and moveElementByDelta keep dragged elements inside label bounds with snapping', () => {
  const base = createDefaultElementsForPreset('5160').find((e) => e.type === 'price')!;
  const movedOut = moveElementByDelta(base, 250, -80, 2);
  assert.equal(movedOut.yPct, 0);
  assert.equal(movedOut.xPct + movedOut.wPct, 100);

  const snapped = snapPercent(13.4, 2);
  assert.equal(snapped, 14);

  const clamped = clampElementBox({ xPct: -10, yPct: 95, wPct: 40, hPct: 25 });
  assert.equal(clamped.xPct, 0);
  assert.equal(clamped.yPct, 75);
});

test('expandLabelQueue repeats per-item copies and clamps invalid copy counts', () => {
  const expanded = expandLabelQueue([
    { item: SAMPLE_BEER, copies: 3 },
    { item: SAMPLE_SPIRIT, copies: 0 },
  ]);
  assert.equal(expanded.length, 4);
  assert.equal(expanded.filter((i) => i.clover_id === SAMPLE_BEER.clover_id).length, 3);
  assert.equal(expanded.filter((i) => i.clover_id === SAMPLE_SPIRIT.clover_id).length, 1);
});

test('sanitizeLabelAssetUrl allows https and root-relative URLs while blocking javascript: URIs', () => {
  assert.equal(sanitizeLabelAssetUrl('https://cdn.example.com/logo.png'), 'https://cdn.example.com/logo.png');
  assert.equal(sanitizeLabelAssetUrl('/api/enrich/image-proxy?url=abc'), '/api/enrich/image-proxy?url=abc');
  assert.equal(sanitizeLabelAssetUrl('javascript:alert(1)'), null);
  assert.equal(sanitizeLabelAssetUrl('//evil.example/logo.png'), null);
});

test('buildCustomTemplateAveryHtml renders custom template layout, escapes XSS, blocks unsafe logo URLs, and enforces HI-5 eligibility', () => {
  const elements = createDefaultElementsForPreset('5163');
  const result = buildCustomTemplateAveryHtml(
    [
      { item: SAMPLE_BEER, copies: 2 },
      { item: SAMPLE_SPIRIT, copies: 1 },
    ],
    '5163',
    elements,
    { startOffset: 2, showBordersOnPrint: true, title: 'Cooler Tags' }
  );

  assert.equal(result.totalLabels, 3);
  assert.equal(result.totalPages, 1);
  assert.match(result.html, /@page\s*\{\s*size:\s*letter;\s*margin:\s*0;\s*\}/);
  assert.match(result.html, /Kona Big Wave Golden Ale 12oz 6pk/);
  assert.match(result.html, /Tito&#39;s Handmade Vodka 1 L &lt;script&gt;/);
  assert.doesNotMatch(result.html, /javascript:alert/);
  assert.match(result.html, /https:\/\/cdn\.example\.com\/kona\.png/);
  // +6¢ HI-5 appears for the 2 beer labels only, not the spirit label
  const hi5Matches = result.html.match(/\+6¢ HI-5/g) ?? [];
  assert.equal(hi5Matches.length, 2);
});
