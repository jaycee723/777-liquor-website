/**
 * 777 Inventory Operations — Production Cloudflare Worker for inventory.777liquor.com
 *
 * Hosts the built React SPA (dist/) under https://inventory.777liquor.com on the
 * 777liquor.com Cloudflare zone and proxies Clover REST API v3 GET/POST operations
 * strictly server-side using Worker Secrets (CLOVER_MERCHANT_ID, CLOVER_API_TOKEN).
 */

import {
  aggregateCloverOrdersToSales,
  buildCloverItemUpdatePayload,
  CloverApiError,
  collectPaginatedCloverItemsWithStats,
  convertCloverTaxRateToPercent,
  executeCloverFetchWithRetry,
  isValidCloverItemId,
  maskMerchantId,
  resolveSafeCloverBaseUrl,
  sanitizeCloverPullOptions,
  sanitizeCloverPushOptions,
  validateCloverV3ResourcePath,
  type CloverRawItem,
  type CloverRawOrder,
} from '../server/cloverService.ts';
import {
  getEnrichmentConnectorsStatus,
  parseEnrichRequestBody,
  runOnlineEnrichment,
  toProxiedImageUrl,
  verifyExternalImageUrl,
} from '../server/enrichmentService.ts';
import {
  assertSafePublicUrl,
  parseAndValidateExternalUrl,
} from '../server/security.ts';
import type {
  CanonicalItem,
  EnrichContractUpdate,
  EnrichLookupType,
  EnrichResponse,
} from '../src/types/inventory.ts';

interface StaticAssetFetcher {
  fetch(request: Request): Promise<Response>;
}

export interface WorkerEnv {
  ASSETS: StaticAssetFetcher;
  APP_ENV?: string;
  SITE_ORIGIN?: string;
  INVENTORY_ORIGIN?: string;
  CLOVER_MERCHANT_ID?: string;
  CLOVER_API_TOKEN?: string;
  CLOVER_API_BASE_URL?: string;
  GEMINI_API_KEY?: string;
}

const SECURITY_HEADERS: Record<string, string> = {
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'SAMEORIGIN',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
};

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      ...SECURITY_HEADERS,
    },
  });
}

function resolveWorkerCloverStatus(err: unknown): number {
  if (err instanceof CloverApiError) {
    if (err.status === 400 || err.status === 401 || err.status === 403 || err.status === 429) {
      return err.status;
    }
    return 502;
  }
  const msg = err instanceof Error ? err.message : '';
  return msg.includes('not configured') ? 400 : 502;
}

function edgeSleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function getWorkerCloverConfig(env: WorkerEnv) {
  const merchantId = (env.CLOVER_MERCHANT_ID ?? '').trim();
  const token = (env.CLOVER_API_TOKEN ?? '').trim();
  const baseUrl = resolveSafeCloverBaseUrl(env.CLOVER_API_BASE_URL);
  const configured = Boolean(merchantId && token && isValidCloverItemId(merchantId));
  return {
    merchantId,
    token,
    baseUrl,
    status: {
      configured,
      environment: baseUrl.includes('sandbox') ? ('sandbox' as const) : ('production' as const),
      baseUrl,
      merchantIdMasked: merchantId ? maskMerchantId(merchantId) : null,
    },
  };
}

async function cloverEdgeFetch<T>(
  env: WorkerEnv,
  resourcePath: string,
  init: RequestInit = {}
): Promise<T> {
  const cfg = getWorkerCloverConfig(env);
  if (!cfg.status.configured) {
    throw new CloverApiError(
      'Clover REST API is not configured on Cloudflare Workers. Add CLOVER_MERCHANT_ID and CLOVER_API_TOKEN via `wrangler secret put`.',
      400
    );
  }

  const normalized =
    resourcePath.startsWith('/') || resourcePath.startsWith('?')
      ? resourcePath
      : `/${resourcePath}`;
  const url = `${cfg.baseUrl}/v3/merchants/${encodeURIComponent(cfg.merchantId)}${normalized}`;
  return executeCloverFetchWithRetry<T>(url, cfg.token, init);
}

async function handleApiRequest(request: Request, env: WorkerEnv, url: URL): Promise<Response> {
  const path = url.pathname;
  const method = request.method.toUpperCase();
  const cfg = getWorkerCloverConfig(env);

  if (path === '/api/health' && method === 'GET') {
    const enrichStatus = getEnrichmentConnectorsStatus(env.GEMINI_API_KEY);
    return json({
      ok: true,
      service: '777-inventory',
      version: '0.5.0',
      host: env.INVENTORY_ORIGIN ?? 'https://inventory.777liquor.com',
      mainSite: env.SITE_ORIGIN ?? 'https://777liquor.com',
      onlineEnrichmentReady: enrichStatus.onlineEnrichmentReady,
      googleSearchEnabled: enrichStatus.googleSearchEnabled,
      cloverConfigured: cfg.status.configured,
      geminiConfigured: enrichStatus.googleSearchEnabled,
    });
  }

  // Live Enrichment & Google Search Connector Endpoints
  if (path === '/api/enrich/status' && method === 'GET') {
    return json(getEnrichmentConnectorsStatus(env.GEMINI_API_KEY));
  }

  const enrichRouteTasks: Record<string, EnrichLookupType[]> = {
    '/api/enrich/upc': ['upc_lookup'],
    '/api/enrich/media': ['logo', 'image'],
    '/api/enrich/vendor-price': ['vendor_cost'],
    '/api/enrich/gemini-context': ['gemini_context'],
    '/api/enrich/run-all': ['upc_lookup', 'logo', 'image', 'vendor_cost', 'gemini_context'],
    '/api/enrich': ['upc_lookup', 'logo', 'image', 'vendor_cost', 'gemini_context'],
  };

  if (method === 'POST' && Object.prototype.hasOwnProperty.call(enrichRouteTasks, path)) {
    const body = await request.json().catch(() => null);
    const parsed = parseEnrichRequestBody(body, enrichRouteTasks[path], env.GEMINI_API_KEY);
    if (!parsed.ok) {
      return json({ error: 'invalid_request', message: parsed.message }, 400);
    }
    try {
      const result: EnrichResponse = await runOnlineEnrichment(parsed.data);
      const updates: EnrichContractUpdate[] = result.proposals.map((p) => ({
        item_id: result.clover_id,
        field: p.field,
        old: p.currentValue,
        new: p.proposedValue,
        source: p.source,
        sourceUrl: p.sourceUrl,
        confidence: p.confidence,
        note: p.note,
      }));
      return json({ ...result, updates });
    } catch (err) {
      return json(
        {
          error: 'enrichment_upstream_failed',
          message: err instanceof Error ? err.message : 'Online enrichment lookup failed.',
        },
        502
      );
    }
  }

  if (path === '/api/enrich/verify-url' && method === 'POST') {
    const body = (await request.json().catch(() => ({}))) as { url?: unknown };
    const rawUrl = typeof body.url === 'string' ? body.url.trim() : '';
    const check = parseAndValidateExternalUrl(rawUrl);
    if (!check.ok) {
      return json({ error: 'invalid_url', message: check.reason }, 400);
    }
    const verified = await verifyExternalImageUrl(check.url.toString());
    if (!verified) {
      return json(
        {
          error: 'not_an_image',
          message: 'That URL did not return a valid public PNG, JPEG, or WebP image.',
        },
        422
      );
    }
    return json({ ok: true, originalUrl: verified, proxiedUrl: toProxiedImageUrl(verified) });
  }

  if (path === '/api/enrich/image-proxy' && method === 'GET') {
    const rawUrl = url.searchParams.get('url') || '';
    if (!rawUrl) {
      return json({ error: 'missing_url', message: 'Image url query parameter is required.' }, 400);
    }
    let safeUrl: URL;
    try {
      safeUrl = await assertSafePublicUrl(rawUrl);
    } catch (err) {
      return json(
        {
          error: 'invalid_url',
          message: err instanceof Error ? err.message : 'External URL was rejected.',
        },
        400
      );
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 7000);
    try {
      const upstream = await fetch(safeUrl.toString(), {
        method: 'GET',
        headers: {
          Accept: 'image/avif,image/webp,image/png,image/jpeg,image/*;q=0.8',
          'User-Agent': '777LiquorInventoryApp/1.0 (https://inventory.777liquor.com)',
        },
        redirect: 'follow',
        signal: controller.signal,
      });
      if (!upstream.ok) {
        return json({ error: 'image_fetch_failed', message: 'Upstream image could not be fetched.' }, 502);
      }
      const finalUrlCheck = parseAndValidateExternalUrl(upstream.url || safeUrl.toString());
      if (!finalUrlCheck.ok) {
        return json({ error: 'unsafe_redirect', message: 'Redirected image URL was rejected.' }, 400);
      }
      const contentType = (upstream.headers.get('content-type') || '').toLowerCase();
      if (!contentType.startsWith('image/') || contentType.includes('svg')) {
        return json({ error: 'unsupported_media_type', message: 'Only raster image assets are supported.' }, 415);
      }
      const MAX_BYTES = 5 * 1024 * 1024;
      const contentLength = Number(upstream.headers.get('content-length') || '0');
      if (contentLength > MAX_BYTES) {
        return json({ error: 'image_too_large', message: 'Image exceeds 5 MB limit.' }, 413);
      }
      const bytes = await upstream.arrayBuffer();
      if (bytes.byteLength > MAX_BYTES) {
        return json({ error: 'image_too_large', message: 'Image exceeds 5 MB limit.' }, 413);
      }
      return new Response(bytes, {
        status: 200,
        headers: {
          'Content-Type': contentType.split(';')[0],
          'Cache-Control': 'public, max-age=3600',
          'X-Content-Type-Options': 'nosniff',
          'Content-Security-Policy': "default-src 'none'",
        },
      });
    } catch {
      return json({ error: 'image_proxy_timeout', message: 'Unable to load remote image.' }, 502);
    } finally {
      clearTimeout(timer);
    }
  }

  if (path === '/api/clover/status' && method === 'GET') {
    return json(cfg.status);
  }

  // Generic allowlisted Clover REST API v3 GET / POST bridge
  if (path === '/api/clover/v3' && method === 'GET') {
    const rawPath = url.searchParams.get('path') ?? '';
    const check = validateCloverV3ResourcePath(rawPath);
    if (!check.ok) {
      return json({ error: 'invalid_clover_path', message: check.reason }, 400);
    }
    try {
      const data = await cloverEdgeFetch(env, check.path, { method: 'GET' });
      return json(data);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Clover v3 GET failed.';
      return json({ error: 'clover_v3_get_failed', message: msg }, resolveWorkerCloverStatus(err));
    }
  }

  if (path === '/api/clover/v3' && method === 'POST') {
    const payload = (await request.json().catch(() => ({}))) as { path?: string; body?: unknown };
    const check = validateCloverV3ResourcePath(payload.path ?? '');
    if (!check.ok) {
      return json({ error: 'invalid_clover_path', message: check.reason }, 400);
    }
    try {
      const data = await cloverEdgeFetch(env, check.path, {
        method: 'POST',
        body: payload.body !== undefined ? JSON.stringify(payload.body) : undefined,
      });
      return json(data);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Clover v3 POST failed.';
      return json({ error: 'clover_v3_post_failed', message: msg }, resolveWorkerCloverStatus(err));
    }
  }

  if (path === '/api/clover/merchant-overview' && method === 'GET') {
    try {
      const [merchantRes, categoriesRes, taxRatesRes] = await Promise.allSettled([
        cloverEdgeFetch<{
          name?: string;
          address?: { address1?: string; city?: string; state?: string; zip?: string };
          properties?: { defaultCurrency?: string; timezone?: string };
        }>(env, '?expand=address,properties'),
        cloverEdgeFetch<{ elements?: Array<{ id: string; name?: string; sortOrder?: number }> }>(
          env,
          '/categories?limit=100'
        ),
        cloverEdgeFetch<{
          elements?: Array<{ id: string; name?: string; rate?: number; isDefault?: boolean }>;
        }>(env, '/tax_rates?limit=50'),
      ]);

      await edgeSleep(120);

      const [tagsRes, ordersProbe] = await Promise.allSettled([
        cloverEdgeFetch<{ elements?: Array<{ id: string; name?: string }> }>(env, '/tags?limit=100'),
        cloverEdgeFetch<{ elements?: unknown[] }>(env, '/orders?limit=1'),
      ]);

      if (merchantRes.status === 'rejected' && categoriesRes.status === 'rejected') {
        throw merchantRes.reason;
      }

      const merchant = merchantRes.status === 'fulfilled' ? merchantRes.value : {};
      const addr = merchant.address;
      const address = [addr?.address1, addr?.city, addr?.state, addr?.zip].filter(Boolean).join(', ');

      return json({
        merchantName: merchant.name || '777 Liquor Grocery & Gift Shop',
        merchantIdMasked: cfg.status.merchantIdMasked,
        environment: cfg.status.environment,
        address: address || '931 University Ave, Honolulu, HI',
        currency: merchant.properties?.defaultCurrency || 'USD',
        timezone: merchant.properties?.timezone || 'Pacific/Honolulu',
        categories:
          categoriesRes.status === 'fulfilled'
            ? (categoriesRes.value.elements ?? []).map((c) => ({
                id: c.id,
                name: c.name || 'Unnamed Category',
                sortOrder: c.sortOrder,
              }))
            : [],
        taxRates:
          taxRatesRes.status === 'fulfilled'
            ? (taxRatesRes.value.elements ?? []).map((t) => ({
                id: t.id,
                name: t.name || 'Tax Rate',
                ratePercent: convertCloverTaxRateToPercent(t.rate),
                isDefault: Boolean(t.isDefault),
              }))
            : [],
        tags:
          tagsRes.status === 'fulfilled'
            ? (tagsRes.value.elements ?? []).map((t) => ({ id: t.id, name: t.name || 'Tag' }))
            : [],
        permissions: {
          merchantRead: merchantRes.status === 'fulfilled',
          inventoryRead: categoriesRes.status === 'fulfilled',
          ordersRead: ordersProbe.status === 'fulfilled',
        },
        checkedAt: new Date().toISOString(),
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to fetch Clover merchant settings.';
      return json({ error: 'clover_overview_failed', message: msg }, resolveWorkerCloverStatus(err));
    }
  }

  if (path === '/api/clover/categories' && method === 'POST') {
    const body = (await request.json().catch(() => ({}))) as { name?: string };
    const name = String(body.name ?? '').trim().slice(0, 127);
    if (!name) return json({ error: 'invalid_request', message: 'Category name is required.' }, 400);
    try {
      const created = await cloverEdgeFetch<{ id: string; name?: string; sortOrder?: number }>(
        env,
        '/categories',
        { method: 'POST', body: JSON.stringify({ name }) }
      );
      return json({ id: created.id, name: created.name || name, sortOrder: created.sortOrder }, 201);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to create Clover category.';
      return json({ error: 'clover_category_failed', message: msg }, resolveWorkerCloverStatus(err));
    }
  }

  if (path === '/api/clover/sync-inventory' && method === 'POST') {
    const body = (await request.json().catch(() => ({}))) as { options?: unknown };
    const appliedOptions = sanitizeCloverPullOptions(body?.options ?? body);
    try {
      const { items, filteredOutCount } = await collectPaginatedCloverItemsWithStats(
        (limit, offset) =>
          cloverEdgeFetch<{ elements?: CloverRawItem[] }>(
            env,
            `/items?expand=categories,itemStock&limit=${limit}&offset=${offset}`
          ),
        { pullOptions: appliedOptions }
      );
      return json({
        items,
        needsNameFixCount: items.filter((i) => i.name !== i.normalized_name).length,
        missingCostCount: items.filter((i) => i.cost === null).length,
        filteredOutCount,
        appliedOptions,
        fetchedAt: new Date().toISOString(),
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to pull Clover inventory.';
      return json({ error: 'clover_sync_failed', message: msg }, resolveWorkerCloverStatus(err));
    }
  }

  if (path === '/api/clover/create-item' && method === 'POST') {
    const body = (await request.json().catch(() => ({}))) as { item?: CanonicalItem };
    if (!body.item || typeof body.item !== 'object') {
      return json({ error: 'invalid_request', message: 'Item payload is required.' }, 400);
    }
    const payload = buildCloverItemUpdatePayload(body.item, {
      pushName: true,
      pushPrice: true,
      pushCost: true,
      pushUpc: true,
    });
    const displayName = payload.name || body.item.normalized_name || body.item.name;
    try {
      const created = await cloverEdgeFetch<{ id: string; name?: string }>(env, '/items', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      if (created.id && Number.isFinite(body.item.quantity) && body.item.quantity >= 0) {
        await edgeSleep(120);
        await cloverEdgeFetch(env, `/item_stocks/${encodeURIComponent(created.id)}`, {
          method: 'POST',
          body: JSON.stringify({ quantity: Math.round(body.item.quantity) }),
        }).catch(() => {});
      }
      return json(
        {
          clover_id: created.id,
          normalized_name: created.name || displayName,
          ok: true,
          created: true,
        },
        201
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to create Clover item.';
      return json({ error: 'clover_create_failed', message: msg }, resolveWorkerCloverStatus(err));
    }
  }

  if (path === '/api/clover/push-items' && method === 'POST') {
    const body = (await request.json().catch(() => ({}))) as {
      items?: CanonicalItem[];
      options?: unknown;
      pushName?: boolean;
      pushPrice?: boolean;
      pushCost?: boolean;
      pushUpc?: boolean;
      syncStock?: boolean;
      createIfDraft?: boolean;
    };
    const items = Array.isArray(body.items) ? body.items.slice(0, 50) : [];
    if (items.length === 0) {
      return json({ error: 'invalid_request', message: 'Provide at least one item to push.' }, 400);
    }

    const pushOpts = sanitizeCloverPushOptions(body.options ?? body);
    const results = [];
    let updatedCount = 0;
    let failedCount = 0;

    for (let idx = 0; idx < items.length; idx += 1) {
      const item = items[idx];
      if (idx > 0) await edgeSleep(150);

      const id = (item.clover_id || '').trim();
      const isDraft = id.startsWith('DRAFT-') || id.startsWith('IMP-') || id.startsWith('CLV-');

      try {
        if (isDraft && pushOpts.createIfDraft) {
          const createPayload = buildCloverItemUpdatePayload(item, {
            pushName: true,
            pushPrice: true,
            pushCost: true,
            pushUpc: true,
          });
          const created = await cloverEdgeFetch<{ id: string; name?: string }>(env, '/items', {
            method: 'POST',
            body: JSON.stringify(createPayload),
          });
          if (created.id && Number.isFinite(item.quantity) && item.quantity >= 0) {
            await edgeSleep(120);
            await cloverEdgeFetch(env, `/item_stocks/${encodeURIComponent(created.id)}`, {
              method: 'POST',
              body: JSON.stringify({ quantity: Math.round(item.quantity) }),
            }).catch(() => {});
          }
          updatedCount += 1;
          results.push({
            clover_id: created.id,
            normalized_name: created.name || createPayload.name || item.normalized_name,
            ok: true,
            created: true,
          });
          continue;
        }
        if (!isValidCloverItemId(id)) {
          failedCount += 1;
          results.push({
            clover_id: id || 'INVALID',
            normalized_name: item.normalized_name,
            ok: false,
            error: 'Invalid Clover item ID.',
          });
          continue;
        }
        const payload = buildCloverItemUpdatePayload(item, pushOpts);
        const hasFields = Object.keys(payload).length > 0;
        if (hasFields) {
          await cloverEdgeFetch(env, `/items/${encodeURIComponent(id)}`, {
            method: 'POST',
            body: JSON.stringify(payload),
          });
        }
        if (pushOpts.syncStock && Number.isFinite(item.quantity) && item.quantity >= 0) {
          if (hasFields) await edgeSleep(120);
          await cloverEdgeFetch(env, `/item_stocks/${encodeURIComponent(id)}`, {
            method: 'POST',
            body: JSON.stringify({ quantity: Math.round(item.quantity) }),
          });
        }
        updatedCount += 1;
        results.push({
          clover_id: id,
          normalized_name: payload.name || item.normalized_name,
          ok: true,
        });
      } catch (err) {
        failedCount += 1;
        results.push({
          clover_id: id,
          normalized_name: item.normalized_name,
          ok: false,
          error: err instanceof Error ? err.message : 'Clover update failed.',
        });
      }
    }

    return json({ updatedCount, failedCount, results });
  }

  if (path === '/api/clover/sync-sales' && method === 'POST') {
    const body = (await request.json().catch(() => ({}))) as { days?: number };
    const safeDays = Math.min(90, Math.max(1, Math.round(body.days ?? 30)));
    const sinceMs = Date.now() - safeDays * 24 * 60 * 60 * 1000;
    try {
      const pageSize = 1000;
      const maxPages = 5;
      const allOrders: CloverRawOrder[] = [];

      for (let page = 0; page < maxPages; page += 1) {
        if (page > 0) await edgeSleep(180);
        const offset = page * pageSize;
        const data = await cloverEdgeFetch<{ elements?: CloverRawOrder[] }>(
          env,
          `/orders?expand=lineItems,payments,discounts&filter=createdTime>=${sinceMs}&limit=${pageSize}&offset=${offset}`
        );
        const batch = Array.isArray(data.elements) ? data.elements : [];
        allOrders.push(...batch);
        if (batch.length < pageSize) break;
      }

      const aggregated = aggregateCloverOrdersToSales(allOrders, safeDays);
      return json({
        ...aggregated,
        fetchedAt: new Date().toISOString(),
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to sync Clover sales.';
      return json({ error: 'clover_sales_failed', message: msg }, resolveWorkerCloverStatus(err));
    }
  }

  return json({ error: 'not_found', message: `No API route for ${method} ${path}` }, 404);
}

export default {
  async fetch(request: Request, env: WorkerEnv): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname.startsWith('/api/')) {
      return handleApiRequest(request, env, url);
    }

    // Serve the Vite React SPA launch page and inventory console from Cloudflare Workers Static Assets
    const assetResponse = await env.ASSETS.fetch(request);
    const headers = new Headers(assetResponse.headers);
    for (const [k, v] of Object.entries(SECURITY_HEADERS)) {
      headers.set(k, v);
    }
    return new Response(assetResponse.body, {
      status: assetResponse.status,
      statusText: assetResponse.statusText,
      headers,
    });
  },
};
