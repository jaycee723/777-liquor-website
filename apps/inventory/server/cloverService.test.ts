import test from 'node:test';
import assert from 'node:assert/strict';
import {
  aggregateCloverOrdersToSales,
  buildCloverItemUpdatePayload,
  CloverApiError,
  collectPaginatedCloverItems,
  computeCloverRetryDelayMs,
  convertCloverTaxRateToPercent,
  executeCloverFetchWithRetry,
  isValidCloverItemId,
  mapCloverItemToCanonical,
  maskMerchantId,
  resolveSafeCloverBaseUrl,
  shouldRetryCloverStatus,
  validateCloverV3ResourcePath,
} from './cloverService.ts';

test('convertCloverTaxRateToPercent converts Clover 100k-scaled integers accurately', () => {
  assert.equal(convertCloverTaxRateToPercent(471200), 4.712);
  assert.equal(convertCloverTaxRateToPercent(400000), 4);
  assert.equal(convertCloverTaxRateToPercent(0), 0);
});

test('validateCloverV3ResourcePath permits official merchant resources and blocks traversal or unknown routes', () => {
  assert.deepEqual(validateCloverV3ResourcePath('/items?limit=50'), {
    ok: true,
    path: '/items?limit=50',
  });
  assert.deepEqual(validateCloverV3ResourcePath('item_stocks/ABC123'), {
    ok: true,
    path: '/item_stocks/ABC123',
  });
  assert.equal(validateCloverV3ResourcePath('../merchants/other').ok, false);
  assert.equal(validateCloverV3ResourcePath('/employees').ok, false);
  assert.equal(validateCloverV3ResourcePath('https://evil.example.com/items').ok, false);
});

test('resolveSafeCloverBaseUrl allows only official Clover HTTPS hosts and blocks untrusted URLs', () => {
  assert.equal(resolveSafeCloverBaseUrl('https://api.clover.com'), 'https://api.clover.com');
  assert.equal(
    resolveSafeCloverBaseUrl('https://sandbox.dev.clover.com/v3'),
    'https://sandbox.dev.clover.com'
  );
  assert.equal(resolveSafeCloverBaseUrl('http://api.clover.com'), 'https://api.clover.com');
  assert.equal(resolveSafeCloverBaseUrl('https://169.254.169.254/latest'), 'https://api.clover.com');
  assert.equal(resolveSafeCloverBaseUrl('https://evil.example.com'), 'https://api.clover.com');
});

test('mapCloverItemToCanonical normalizes Title Case (11oz / 1 L), converts cents, never invents missing cost, and computes HI-5', () => {
  const beer = mapCloverItemToCanonical({
    id: 'CLV8899001',
    name: 'kona big wave 12 oz 6pk',
    code: '079603011001',
    price: 1349,
    cost: 0, // missing in Clover -> must stay null
    categories: { elements: [{ name: 'BEER' }] },
    itemStock: { quantity: 24 },
  });

  assert.equal(beer.clover_id, 'CLV8899001');
  assert.equal(beer.normalized_name, 'Kona Big Wave 12oz 6pk');
  assert.equal(beer.price, 13.49);
  assert.equal(beer.cost, null);
  assert.equal(beer.hi5_eligible, 'Yes');
  assert.equal(beer.quantity, 24);
  assert.ok(beer.flags.includes('NO_COST'));
  assert.ok(beer.flags.includes('REVIEW')); // raw name differed from normalized_name

  const vodka = mapCloverItemToCanonical({
    id: 'CLV8899002',
    name: "TITO'S HANDMADE VODKA 1L",
    code: '061994700001',
    price: 3499,
    cost: 2480,
    categories: { elements: [{ name: 'Liquor' }] },
    itemStock: { quantity: 10 },
  });

  assert.equal(vodka.normalized_name, "Tito's Handmade Vodka 1 L");
  assert.equal(vodka.category, 'Spirits');
  assert.equal(vodka.cost, 24.8);
  assert.equal(vodka.hi5_eligible, 'No');
});

test('buildCloverItemUpdatePayload formats normalized name, cents, and omits null cost', () => {
  const item = mapCloverItemToCanonical({
    id: 'CLV123456',
    name: 'asahi super dry 11 oz 6pk',
    code: '072890001234',
    price: 1399,
    cost: 950,
    categories: { elements: [{ name: 'Beer' }] },
  });

  const payload = buildCloverItemUpdatePayload(item);
  assert.equal(payload.name, 'Asahi Super Dry 11oz 6pk');
  assert.equal(payload.price, 1399);
  assert.equal(payload.cost, 950);
  assert.equal(payload.code, '072890001234');

  const noCostPayload = buildCloverItemUpdatePayload({ ...item, cost: null });
  assert.equal(noCostPayload.cost, undefined);
  assert.equal(isValidCloverItemId('CLV123456'), true);
  assert.equal(isValidCloverItemId('../bad'), false);
  assert.equal(maskMerchantId('ABCD1234EFGH'), 'AB••••EFGH');
});

test('shouldRetryCloverStatus and computeCloverRetryDelayMs honor Retry-After and cap exponential backoff', () => {
  assert.equal(shouldRetryCloverStatus(429), true);
  assert.equal(shouldRetryCloverStatus(503), true);
  assert.equal(shouldRetryCloverStatus(401), false);
  assert.equal(shouldRetryCloverStatus(400), false);

  assert.equal(computeCloverRetryDelayMs(0, '2'), 2000);
  assert.equal(computeCloverRetryDelayMs(0, '30'), 8000);
  assert.equal(computeCloverRetryDelayMs(0, null, 450), 450);
  assert.equal(computeCloverRetryDelayMs(2, null, 450), 1800);
  assert.equal(computeCloverRetryDelayMs(10, null, 450), 6000);
});

test('executeCloverFetchWithRetry retries HTTP 429 with Retry-After and stops immediately on HTTP 401', async () => {
  let attempts = 0;
  const slept: number[] = [];

  const okData = await executeCloverFetchWithRetry<{ ok: boolean }>(
    'https://api.clover.com/v3/merchants/M1/items',
    'tok_test',
    { method: 'GET' },
    {
      sleepFn: async (ms) => {
        slept.push(ms);
      },
      fetchFn: async () => {
        attempts += 1;
        if (attempts <= 2) {
          return new Response(JSON.stringify({ message: '429 Too Many Requests' }), {
            status: 429,
            headers: { 'Retry-After': '1', 'Content-Type': 'application/json' },
          });
        }
        return new Response(JSON.stringify({ ok: true }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      },
    }
  );

  assert.deepEqual(okData, { ok: true });
  assert.equal(attempts, 3);
  assert.deepEqual(slept, [1000, 1000]);

  let unauthCalls = 0;
  await assert.rejects(
    () =>
      executeCloverFetchWithRetry(
        'https://api.clover.com/v3/merchants/M1/items',
        'bad_tok',
        { method: 'GET' },
        {
          sleepFn: async () => {},
          fetchFn: async () => {
            unauthCalls += 1;
            return new Response(JSON.stringify({ message: 'Unauthorized' }), {
              status: 401,
              headers: { 'Content-Type': 'application/json' },
            });
          },
        }
      ),
    (err: unknown) => err instanceof CloverApiError && err.status === 401
  );
  assert.equal(unauthCalls, 1);
});

test('collectPaginatedCloverItems paginates large catalogs, skips deleted items, and deduplicates overlapping IDs', async () => {
  const offsets: number[] = [];
  const items = await collectPaginatedCloverItems(
    async (limit, offset) => {
      offsets.push(offset);
      if (offset === 0) {
        return {
          elements: [
            { id: 'A1', name: 'asahi 11 oz', price: 399 },
            { id: 'A2', name: 'deleted item', price: 199, deleted: true },
          ],
        };
      }
      if (offset === 2) {
        return {
          elements: [
            { id: 'A1', name: 'asahi 11 oz', price: 399 }, // overlapping duplicate
            { id: 'A3', name: 'suntory whisky 1L', price: 4299 },
          ],
        };
      }
      return { elements: [] };
    },
    { pageSize: 2, maxPages: 5, pageDelayMs: 0, sleepFn: async () => {} }
  );

  assert.deepEqual(offsets, [0, 2, 4]);
  assert.equal(items.length, 2);
  assert.equal(items[0].normalized_name, 'Asahi 11oz');
  assert.equal(items[1].normalized_name, 'Suntory Whisky 1 L');
});

test('aggregateCloverOrdersToSales skips testMode orders and refunded lines and sorts top sellers first', () => {
  const result = aggregateCloverOrdersToSales(
    [
      {
        id: 'ORD1',
        total: 5000,
        payments: { elements: [{ taxAmount: 236 }] },
        discounts: { elements: [{ amount: -200 }] },
        lineItems: {
          elements: [
            { item: { id: 'I1' }, name: 'kona big wave 12 oz 6pk', price: 1399, unitQty: 1000 },
            { item: { id: 'I2' }, name: 'titos vodka 1L', price: 3499, unitQty: 1000 },
            { item: { id: 'I3' }, name: 'refunded beer', price: 999, refunded: true },
          ],
        },
      },
      {
        id: 'ORD_TEST',
        total: 99999,
        testMode: true,
        lineItems: { elements: [{ item: { id: 'I9' }, name: 'test item', price: 99999 }] },
      },
    ],
    7
  );

  assert.equal(result.orderCount, 1);
  assert.equal(result.metrics.totalGross, 50);
  assert.equal(result.metrics.totalTax, 2.36);
  assert.equal(result.metrics.totalDiscounts, 2);
  assert.equal(result.salesRows.length, 2);
  assert.equal(result.salesRows[0].name, 'Titos Vodka 1 L');
  assert.equal(result.salesRows[0].gross_sales, 34.99);
  assert.equal(result.salesRows[1].name, 'Kona Big Wave 12oz 6pk');
});
