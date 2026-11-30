import assert from 'node:assert/strict';
import test from 'node:test';
import {
  extractGroundingSearchQueries,
  extractOgImageUrlFromHtml,
  getEnrichmentConnectorsStatus,
  parseEnrichRequestBody,
  scoreProductNameMatch,
  scoreWikimediaCandidate,
} from './enrichmentService.ts';

test('scoreWikimediaCandidate rejects generic scenic photos and rewards real product bottle titles', () => {
  const scenicScore = scoreWikimediaCandidate(
    'Kona Big Wave Golden Ale 12oz 6pk',
    'Kona Brewing Co',
    'File:Hawaii_(5496274514).jpg'
  );
  assert.equal(scenicScore, 0);

  const beachScore = scoreWikimediaCandidate(
    'Maui Brewing Bikini Blonde 12oz 6pk',
    'Maui Brewing Co',
    'File:Maui_Beach_Sunset.jpg'
  );
  assert.equal(beachScore, 0);

  const bottleScore = scoreWikimediaCandidate(
    'Kona Big Wave Golden Ale 12oz 6pk',
    'Kona Brewing Co',
    'File:Kona_Big_Wave_Golden_Ale_bottle.jpg'
  );
  assert.ok(bottleScore >= 0.7, `Expected high score for bottle match, got ${bottleScore}`);
});

test('scoreProductNameMatch distinguishes matching beverage listings from unrelated items', () => {
  const match = scoreProductNameMatch(
    'Kona Brewing Co Big Wave Golden Ale 12oz 6pk',
    'Kona Brewing Company Big Wave Golden Ale'
  );
  assert.ok(match >= 0.75, `Expected strong match >= 0.75, got ${match}`);

  const unrelated = scoreProductNameMatch(
    'Kona Brewing Co Big Wave Golden Ale 12oz 6pk',
    'Kirkland Signature Macadamia Nuts Roasted'
  );
  assert.equal(unrelated, 0);
});

test('extractOgImageUrlFromHtml resolves HTTPS og:image and rejects SVG or local URLs', () => {
  const html = `
    <html><head>
      <meta property="og:image" content="/assets/products/big-wave-bottle.jpg" />
    </head></html>
  `;
  assert.equal(
    extractOgImageUrlFromHtml(html, 'https://konabrewingco.com/beer/big-wave'),
    'https://konabrewingco.com/assets/products/big-wave-bottle.jpg'
  );

  const svgHtml = `<html><head><meta property="og:image" content="https://example.com/logo.svg" /></head></html>`;
  assert.equal(extractOgImageUrlFromHtml(svgHtml, 'https://example.com/p'), null);

  const localHtml = `<html><head><meta property="og:image" content="http://127.0.0.1/secret.png" /></head></html>`;
  assert.equal(extractOgImageUrlFromHtml(localHtml, 'https://example.com/p'), null);
});

test('getEnrichmentConnectorsStatus reports Google Search status without leaking keys', () => {
  const withoutKey = getEnrichmentConnectorsStatus('');
  assert.equal(withoutKey.onlineEnrichmentReady, true);
  assert.equal(withoutKey.googleSearchEnabled, false);
  const gConnectorOff = withoutKey.connectors.find((c) => c.id === 'google_search');
  assert.equal(gConnectorOff?.status, 'needs_key');

  const withKey = getEnrichmentConnectorsStatus('AIzaSyFakeTestKey12345');
  assert.equal(withKey.googleSearchEnabled, true);
  const gConnectorOn = withKey.connectors.find((c) => c.id === 'google_search');
  assert.equal(gConnectorOn?.status, 'connected');
  assert.ok(!JSON.stringify(withKey).includes('AIzaSyFakeTestKey12345'));
});

test('parseEnrichRequestBody validates inputs and applies default tasks cleanly', () => {
  const empty = parseEnrichRequestBody({}, ['upc_lookup']);
  assert.equal(empty.ok, false);

  const valid = parseEnrichRequestBody(
    {
      item: {
        clover_id: 'CLV-100',
        name: 'Titos Handmade Vodka 1 L',
        brand: "Tito's",
        upc: '619947-00001-3',
      },
    },
    ['upc_lookup', 'logo', 'image']
  );
  assert.equal(valid.ok, true);
  if (valid.ok) {
    assert.equal(valid.data.item.clover_id, 'CLV-100');
    assert.equal(valid.data.item.upc, '619947000013');
    assert.deepEqual(valid.data.tasks, ['upc_lookup', 'logo', 'image']);
  }
});

test('extractGroundingSearchQueries deduplicates and cleans Google Search queries', () => {
  const queries = extractGroundingSearchQueries({
    candidates: [
      {
        groundingMetadata: {
          webSearchQueries: [
            'Kona Big Wave 12oz 6pk Hawaii distributor',
            'Kona Big Wave 12oz 6pk Hawaii distributor',
            '  Kona Big Wave 12oz 6pk price Honolulu  ',
          ],
        },
      },
    ],
  });
  assert.deepEqual(queries, [
    'Kona Big Wave 12oz 6pk Hawaii distributor',
    'Kona Big Wave 12oz 6pk price Honolulu',
  ]);
});
