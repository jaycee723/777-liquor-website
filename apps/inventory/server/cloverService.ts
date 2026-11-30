import type {
  CanonicalItem,
  CloverPullOptions,
  CloverPushFieldOptions,
  SalesImportRow,
} from '../src/types/inventory.ts';
import {
  determineHi5Eligibility,
  inferPackAndCaseConfig,
  normalizeItemName,
  normalizeUnitSize,
  recomputeItemFlags,
  standardizeCategory,
} from '../src/utils/inventoryRules.ts';

const ALLOWED_CLOVER_HOSTS = new Set([
  'api.clover.com',
  'sandbox.dev.clover.com',
  'api.eu.clover.com',
]);

const CLOVER_ID_PATTERN = /^[A-Za-z0-9_-]{3,40}$/;

export interface CloverConfigStatus {
  configured: boolean;
  environment: 'production' | 'sandbox';
  baseUrl: string;
  merchantIdMasked: string | null;
}

export interface CloverCategorySummary {
  id: string;
  name: string;
  sortOrder?: number;
}

export interface CloverTaxRateSummary {
  id: string;
  name: string;
  ratePercent: number;
  isDefault: boolean;
}

export interface CloverTagSummary {
  id: string;
  name: string;
}

export interface CloverMerchantOverview {
  merchantName: string;
  merchantIdMasked: string | null;
  environment: 'production' | 'sandbox';
  address: string;
  currency: string;
  timezone: string;
  categories: CloverCategorySummary[];
  taxRates: CloverTaxRateSummary[];
  tags: CloverTagSummary[];
  permissions: {
    merchantRead: boolean;
    inventoryRead: boolean;
    ordersRead: boolean;
  };
  checkedAt: string;
}

export interface CloverRawItem {
  id: string;
  name?: string;
  alternateName?: string;
  code?: string;
  sku?: string;
  price?: number; // cents
  cost?: number; // cents
  hidden?: boolean;
  deleted?: boolean;
  categories?: { elements?: Array<{ id?: string; name?: string }> };
  itemStock?: { quantity?: number; stockCount?: number };
}

export interface CloverPushItemResult {
  clover_id: string;
  normalized_name: string;
  ok: boolean;
  created?: boolean;
  error?: string;
}

export interface CloverSalesMetrics {
  orderCount: number;
  totalGross: number;
  totalTax: number;
  totalDiscounts: number;
  avgOrderValue: number;
  windowDays: number;
}

export function resolveSafeCloverBaseUrl(raw?: string): string {
  const fallback = 'https://api.clover.com';
  if (!raw || !raw.trim()) return fallback;
  try {
    const parsed = new URL(raw.trim());
    if (parsed.protocol !== 'https:') return fallback;
    if (!ALLOWED_CLOVER_HOSTS.has(parsed.hostname.toLowerCase())) return fallback;
    return `${parsed.protocol}//${parsed.host}`;
  } catch {
    return fallback;
  }
}

export function maskMerchantId(merchantId: string | undefined): string | null {
  if (!merchantId) return null;
  const trimmed = merchantId.trim();
  if (trimmed.length <= 4) return '••••';
  return `${trimmed.slice(0, 2)}••••${trimmed.slice(-4)}`;
}

export function getCloverRuntimeConfig(): {
  merchantId: string;
  token: string;
  baseUrl: string;
  status: CloverConfigStatus;
} {
  const merchantId = (process.env.CLOVER_MERCHANT_ID || '').trim();
  const token = (process.env.CLOVER_API_TOKEN || '').trim();
  const baseUrl = resolveSafeCloverBaseUrl(process.env.CLOVER_API_BASE_URL);
  const configured = Boolean(merchantId && token && CLOVER_ID_PATTERN.test(merchantId));

  return {
    merchantId,
    token,
    baseUrl,
    status: {
      configured,
      environment: baseUrl.includes('sandbox') ? 'sandbox' : 'production',
      baseUrl,
      merchantIdMasked: merchantId ? maskMerchantId(merchantId) : null,
    },
  };
}

export const DEFAULT_CLOVER_PULL_OPTIONS: CloverPullOptions = {
  includeHidden: false,
  skipZeroPrice: false,
  inStockOnly: false,
  categoryNames: [],
  applyNormalization: true,
  autoClassifyHi5: true,
};

export const DEFAULT_CLOVER_PUSH_OPTIONS: CloverPushFieldOptions = {
  pushName: true,
  pushPrice: true,
  pushCost: true,
  pushUpc: true,
  syncStock: false,
  createIfDraft: false,
};

export function sanitizeCloverPullOptions(raw?: unknown): CloverPullOptions {
  if (!raw || typeof raw !== 'object') {
    return { ...DEFAULT_CLOVER_PULL_OPTIONS, categoryNames: [] };
  }
  const input = raw as Partial<CloverPullOptions>;
  const categoryNames = Array.isArray(input.categoryNames)
    ? Array.from(
        new Set(
          input.categoryNames
            .filter((v): v is string => typeof v === 'string')
            .map((v) => v.trim().slice(0, 80))
            .filter(Boolean)
        )
      ).slice(0, 40)
    : [];

  return {
    includeHidden: Boolean(input.includeHidden),
    skipZeroPrice: Boolean(input.skipZeroPrice),
    inStockOnly: Boolean(input.inStockOnly),
    categoryNames,
    applyNormalization:
      input.applyNormalization === undefined ? true : Boolean(input.applyNormalization),
    autoClassifyHi5:
      input.autoClassifyHi5 === undefined ? true : Boolean(input.autoClassifyHi5),
  };
}

export function sanitizeCloverPushOptions(raw?: unknown): CloverPushFieldOptions {
  if (!raw || typeof raw !== 'object') {
    return { ...DEFAULT_CLOVER_PUSH_OPTIONS };
  }
  const input = raw as Partial<CloverPushFieldOptions>;
  return {
    pushName: input.pushName === undefined ? true : Boolean(input.pushName),
    pushPrice: input.pushPrice === undefined ? true : Boolean(input.pushPrice),
    pushCost: input.pushCost === undefined ? true : Boolean(input.pushCost),
    pushUpc: input.pushUpc === undefined ? true : Boolean(input.pushUpc),
    syncStock: Boolean(input.syncStock),
    createIfDraft: Boolean(input.createIfDraft),
  };
}

export function shouldIncludeRawCloverItem(
  raw: CloverRawItem,
  options: CloverPullOptions = DEFAULT_CLOVER_PULL_OPTIONS
): boolean {
  const id = String(raw.id || '').trim();
  if (!id || raw.deleted) return false;
  if (!options.includeHidden && raw.hidden) return false;

  const priceCents = typeof raw.price === 'number' && Number.isFinite(raw.price) ? raw.price : 0;
  if (options.skipZeroPrice && !(priceCents > 0)) return false;

  const qtyRaw = raw.itemStock?.quantity ?? raw.itemStock?.stockCount ?? 0;
  const qty = Number.isFinite(qtyRaw) ? qtyRaw : 0;
  if (options.inStockOnly && !(qty > 0)) return false;

  if (options.categoryNames.length > 0) {
    const allowed = new Set(options.categoryNames.map((c) => c.trim().toLowerCase()));
    const itemCats = (raw.categories?.elements ?? [])
      .map((c) => String(c.name || '').trim().toLowerCase())
      .filter(Boolean);
    if (itemCats.length === 0) {
      if (!allowed.has('uncategorized')) return false;
    } else if (!itemCats.some((c) => allowed.has(c))) {
      return false;
    }
  }

  return true;
}

/**
 * Maps a raw Clover REST v3 inventory item into our canonical 777 schema,
 * applying Title Case + compact oz / spaced L normalization, HI-5 rules, and flags.
 * Never fabricates missing cost (0 or absent in Clover -> null).
 */
export function mapCloverItemToCanonical(
  raw: CloverRawItem,
  rawPullOptions?: Partial<CloverPullOptions>
): CanonicalItem {
  const opts = sanitizeCloverPullOptions(rawPullOptions);
  const rawName = (raw.name || raw.alternateName || 'Unnamed Item').trim();
  const normalizedName = opts.applyNormalization ? normalizeItemName(rawName) : rawName;
  const rawCatName = raw.categories?.elements?.[0]?.name || '';
  const { category, subcategory } = opts.applyNormalization
    ? standardizeCategory(rawCatName, '', normalizedName)
    : {
        category: rawCatName.trim() || 'Uncategorized',
        subcategory: rawCatName.trim() || 'General',
      };

  const priceDollars =
    typeof raw.price === 'number' && Number.isFinite(raw.price) && raw.price > 0
      ? Math.round(raw.price) / 100
      : 0;

  const costDollars =
    typeof raw.cost === 'number' && Number.isFinite(raw.cost) && raw.cost > 0
      ? Math.round(raw.cost) / 100
      : null;

  const upc = (raw.code || raw.sku || '').replace(/\s+/g, '').slice(0, 32);
  const quantityRaw = raw.itemStock?.quantity ?? raw.itemStock?.stockCount ?? 0;
  const quantity = Number.isFinite(quantityRaw) ? Math.max(0, Math.round(quantityRaw)) : 0;

  const unitSize = normalizeUnitSize('', normalizedName);
  const packConfig = opts.applyNormalization
    ? inferPackAndCaseConfig(normalizedName, unitSize, category)
    : { sell_pack_qty: null, packs_per_case: null };
  const hi5 = opts.autoClassifyHi5
    ? determineHi5Eligibility(category, subcategory, normalizedName)
    : 'Confirm';

  const firstTokens = normalizedName.split(/\s+/).slice(0, 2).join(' ');
  const needsReview = rawName !== normalizedName || category === 'Uncategorized';

  const item: CanonicalItem = {
    clover_id: String(raw.id || '').trim(),
    name: rawName,
    normalized_name: normalizedName,
    brand: firstTokens,
    category,
    subcategory,
    upc,
    price: priceDollars,
    cost: costDollars,
    cost_source: costDollars !== null ? 'Clover POS' : null,
    vendor: null,
    unit_size: unitSize,
    sell_pack_qty: packConfig.sell_pack_qty,
    packs_per_case: packConfig.packs_per_case,
    hi5_eligible: hi5,
    logo_url: null,
    image_url: null,
    quantity,
    flags: needsReview ? ['REVIEW'] : [],
    suggested_price: null,
  };

  item.flags = recomputeItemFlags(item, {
    preserveReview: needsReview,
  });

  return item;
}

export interface CloverItemUpdatePayload {
  name?: string;
  price?: number;
  cost?: number;
  code?: string;
}

/**
 * Builds the exact Clover REST v3 update/create payload honoring selective field push toggles:
 * normalized name capitalization, shelf price (cents), vendor cost (cents, only when known), and UPC.
 */
export function buildCloverItemUpdatePayload(
  item: CanonicalItem,
  rawPushOptions?: Partial<CloverPushFieldOptions>
): CloverItemUpdatePayload {
  const opts = sanitizeCloverPushOptions(rawPushOptions);
  const fixedName = normalizeItemName(item.normalized_name || item.name);
  const payload: CloverItemUpdatePayload = {};

  if (opts.pushName) {
    payload.name = fixedName.slice(0, 127);
  }
  if (opts.pushPrice) {
    payload.price = Math.max(0, Math.round(item.price * 100));
  }
  if (opts.pushCost && item.cost !== null && Number.isFinite(item.cost) && item.cost > 0) {
    payload.cost = Math.round(item.cost * 100);
  }
  if (opts.pushUpc && item.upc && item.upc.trim().length > 0) {
    payload.code = item.upc.trim().slice(0, 64);
  }

  return payload;
}

/**
 * Converts Clover's 100,000-scaled tax rate integer (e.g. 471200 -> 4.712%) into a clean percentage.
 */
export function convertCloverTaxRateToPercent(rate: number | undefined): number {
  if (typeof rate !== 'number' || !Number.isFinite(rate) || rate <= 0) return 0;
  return Math.round((rate / 100000) * 1000) / 1000;
}

export function isValidCloverItemId(id: string): boolean {
  return CLOVER_ID_PATTERN.test(id.trim());
}

const ALLOWED_V3_RESOURCES = new Set([
  'items',
  'categories',
  'tax_rates',
  'tags',
  'orders',
  'item_stocks',
  'properties',
  'address',
]);

/**
 * Validates that a Clover REST API v3 merchant-relative resource path stays strictly
 * within allowed inventory/order/merchant endpoints (blocks path traversal & SSRF).
 */
export function validateCloverV3ResourcePath(
  rawPath: string
): { ok: true; path: string } | { ok: false; reason: string } {
  const trimmed = rawPath.trim();
  if (!trimmed) {
    return { ok: false, reason: 'Clover resource path is required.' };
  }
  if (trimmed.length > 300 || /[\r\n\0]/.test(trimmed) || trimmed.includes('..') || trimmed.includes('://')) {
    return { ok: false, reason: 'Invalid Clover resource path.' };
  }

  const normalized = trimmed.startsWith('/') ? trimmed : `/${trimmed}`;
  const [pathname, query = ''] = normalized.split('?', 2);
  const segments = pathname.split('/').filter(Boolean);

  // Allow root merchant endpoint ("/") with optional expand query
  if (segments.length === 0) {
    return { ok: true, path: query ? `?${query}` : '' };
  }

  const [resource, resourceId, subResource] = segments;
  if (!ALLOWED_V3_RESOURCES.has(resource)) {
    return { ok: false, reason: `Resource "${resource}" is not allowed on the Clover bridge.` };
  }
  if (segments.length > 3) {
    return { ok: false, reason: 'Clover resource path has too many segments.' };
  }
  if (resourceId && !CLOVER_ID_PATTERN.test(resourceId)) {
    return { ok: false, reason: 'Invalid Clover resource identifier.' };
  }
  if (subResource && !ALLOWED_V3_RESOURCES.has(subResource)) {
    return { ok: false, reason: `Sub-resource "${subResource}" is not allowed.` };
  }

  const cleanPathname = `/${segments.join('/')}`;
  return { ok: true, path: query ? `${cleanPathname}?${query}` : cleanPathname };
}

export async function proxyCloverV3Request<T = unknown>(
  method: 'GET' | 'POST',
  rawResourcePath: string,
  body?: unknown
): Promise<T> {
  const check = validateCloverV3ResourcePath(rawResourcePath);
  if (!check.ok) {
    throw new Error(check.reason);
  }
  return cloverRequest<T>(check.path, {
    method,
    ...(method === 'POST' && body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
}

export class CloverApiError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.name = 'CloverApiError';
    this.status = status;
  }
}

export interface CloverRawOrder {
  id: string;
  total?: number;
  state?: string;
  testMode?: boolean;
  payments?: { elements?: Array<{ amount?: number; taxAmount?: number }> };
  discounts?: { elements?: Array<{ amount?: number }> };
  lineItems?: {
    elements?: Array<{
      item?: { id?: string };
      name?: string;
      price?: number;
      unitQty?: number;
      refunded?: boolean;
      exchanged?: boolean;
    }>;
  };
}

export function shouldRetryCloverStatus(status: number): boolean {
  return status === 429 || status === 502 || status === 503 || status === 504;
}

export function computeCloverRetryDelayMs(
  attempt: number,
  retryAfterHeader: string | null,
  baseDelayMs = 450
): number {
  if (retryAfterHeader) {
    const trimmed = retryAfterHeader.trim();
    const numericSeconds = Number(trimmed);
    if (Number.isFinite(numericSeconds) && numericSeconds >= 0) {
      return Math.min(8_000, Math.max(200, Math.round(numericSeconds * 1000)));
    }
    const parsedDateMs = Date.parse(trimmed);
    if (Number.isFinite(parsedDateMs)) {
      const delta = parsedDateMs - Date.now();
      if (delta > 0) return Math.min(8_000, Math.max(200, delta));
    }
  }
  const exp = baseDelayMs * Math.pow(2, Math.max(0, attempt));
  return Math.min(6_000, Math.round(exp));
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function formatCloverHttpError(status: number, upstreamMessage?: string): string {
  const detail = upstreamMessage?.trim();
  if (status === 401) {
    return detail
      ? `Clover API token unauthorized (401): ${detail}`
      : 'Clover API token unauthorized (401). Verify CLOVER_API_TOKEN and CLOVER_MERCHANT_ID.';
  }
  if (status === 403) {
    return detail
      ? `Clover API permission denied (403): ${detail}`
      : 'Clover API permission denied (403). Confirm your token has Inventory, Orders, and Merchant scopes.';
  }
  if (status === 429) {
    return 'Clover API rate limit reached (429 Too Many Requests). Please wait a few seconds and try again.';
  }
  return detail || `Clover API responded with status ${status}`;
}

export async function executeCloverFetchWithRetry<T>(
  url: string,
  token: string,
  init: RequestInit = {},
  options?: {
    fetchFn?: typeof fetch;
    sleepFn?: (ms: number) => Promise<void>;
    maxRetries?: number;
    timeoutMs?: number;
  }
): Promise<T> {
  const fetchImpl = options?.fetchFn ?? globalThis.fetch.bind(globalThis);
  const sleepImpl = options?.sleepFn ?? sleep;
  const maxRetries = options?.maxRetries ?? 4;
  const timeoutMs = options?.timeoutMs ?? 20_000;

  let lastError: Error | null = null;

  for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
    const controller = new AbortController();
    const timer = timeoutMs > 0 ? setTimeout(() => controller.abort(), timeoutMs) : null;
    try {
      const response = await fetchImpl(url, {
        ...init,
        headers: {
          Accept: 'application/json',
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
          ...(init.headers as Record<string, string> | undefined),
        },
        signal: controller.signal,
      });

      if (!response.ok) {
        let upstreamMessage: string | undefined;
        try {
          const errBody = (await response.json()) as { message?: string };
          if (errBody?.message) upstreamMessage = errBody.message;
        } catch {
          // Keep status-based message
        }

        if (shouldRetryCloverStatus(response.status) && attempt < maxRetries) {
          const delayMs = computeCloverRetryDelayMs(
            attempt,
            response.headers.get('retry-after')
          );
          await sleepImpl(delayMs);
          continue;
        }

        throw new CloverApiError(
          formatCloverHttpError(response.status, upstreamMessage),
          response.status
        );
      }

      return (await response.json()) as T;
    } catch (err) {
      if (err instanceof CloverApiError) {
        throw err;
      }
      const isAbort = err instanceof Error && err.name === 'AbortError';
      lastError = isAbort
        ? new CloverApiError('Clover REST API request timed out. Please try again.', 504)
        : err instanceof Error
          ? err
          : new Error('Unable to reach Clover REST API.');

      if (attempt < maxRetries) {
        await sleepImpl(computeCloverRetryDelayMs(attempt, null));
        continue;
      }
      throw lastError;
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  throw lastError ?? new Error('Clover REST API request failed.');
}

async function cloverRequest<T>(
  path: string,
  init: RequestInit = {}
): Promise<T> {
  const { merchantId, token, baseUrl, status } = getCloverRuntimeConfig();
  if (!status.configured) {
    throw new CloverApiError(
      'Clover REST API is not configured on the server. Add CLOVER_MERCHANT_ID and CLOVER_API_TOKEN in Settings -> Secrets.',
      400
    );
  }

  const normalizedPath = path.startsWith('/') || path.startsWith('?') ? path : `/${path}`;
  const url = `${baseUrl}/v3/merchants/${encodeURIComponent(merchantId)}${normalizedPath}`;
  return executeCloverFetchWithRetry<T>(url, token, init);
}

/**
 * Probes live Clover connectivity and loads merchant settings, categories, tax rates, and tags.
 * Staggers probes into two small batches to respect Clover's merchant burst rate limits.
 */
export async function fetchCloverMerchantOverview(): Promise<CloverMerchantOverview> {
  const { status } = getCloverRuntimeConfig();

  const [merchantRes, categoriesRes, taxRatesRes] = await Promise.allSettled([
    cloverRequest<{
      name?: string;
      address?: { address1?: string; city?: string; state?: string; zip?: string };
      properties?: { defaultCurrency?: string; timezone?: string };
    }>('?expand=address,properties'),
    cloverRequest<{ elements?: Array<{ id: string; name?: string; sortOrder?: number }> }>(
      '/categories?limit=100'
    ),
    cloverRequest<{
      elements?: Array<{ id: string; name?: string; rate?: number; isDefault?: boolean }>;
    }>('/tax_rates?limit=50'),
  ]);

  await sleep(120);

  const [tagsRes, ordersProbe] = await Promise.allSettled([
    cloverRequest<{ elements?: Array<{ id: string; name?: string }> }>('/tags?limit=100'),
    cloverRequest<{ elements?: unknown[] }>('/orders?limit=1'),
  ]);

  if (
    merchantRes.status === 'rejected' &&
    categoriesRes.status === 'rejected'
  ) {
    const reason = merchantRes.reason;
    if (reason instanceof CloverApiError) throw reason;
    throw new Error(
      reason instanceof Error
        ? reason.message
        : 'Unable to reach Clover REST API. Verify CLOVER_MERCHANT_ID and CLOVER_API_TOKEN.'
    );
  }

  const merchant = merchantRes.status === 'fulfilled' ? merchantRes.value : {};
  const addr = merchant.address;
  const addressParts = [addr?.address1, addr?.city, addr?.state, addr?.zip].filter(Boolean);

  const categories: CloverCategorySummary[] =
    categoriesRes.status === 'fulfilled'
      ? (categoriesRes.value.elements ?? []).map((c) => ({
          id: c.id,
          name: c.name || 'Unnamed Category',
          sortOrder: c.sortOrder,
        }))
      : [];

  const taxRates: CloverTaxRateSummary[] =
    taxRatesRes.status === 'fulfilled'
      ? (taxRatesRes.value.elements ?? []).map((t) => ({
          id: t.id,
          name: t.name || 'Tax Rate',
          ratePercent: convertCloverTaxRateToPercent(t.rate),
          isDefault: Boolean(t.isDefault),
        }))
      : [];

  const tags: CloverTagSummary[] =
    tagsRes.status === 'fulfilled'
      ? (tagsRes.value.elements ?? []).map((tag) => ({
          id: tag.id,
          name: tag.name || 'Tag',
        }))
      : [];

  return {
    merchantName: merchant.name || 'Clover Merchant',
    merchantIdMasked: status.merchantIdMasked,
    environment: status.environment,
    address: addressParts.join(', ') || 'Merchant address unavailable',
    currency: merchant.properties?.defaultCurrency || 'USD',
    timezone: merchant.properties?.timezone || 'Pacific/Honolulu',
    categories,
    taxRates,
    tags,
    permissions: {
      merchantRead: merchantRes.status === 'fulfilled',
      inventoryRead: categoriesRes.status === 'fulfilled',
      ordersRead: ordersProbe.status === 'fulfilled',
    },
    checkedAt: new Date().toISOString(),
  };
}

export async function createCloverCategory(name: string): Promise<CloverCategorySummary> {
  const cleanName = name.trim().slice(0, 127);
  if (!cleanName) {
    throw new Error('Category name is required.');
  }
  const created = await cloverRequest<{ id: string; name?: string; sortOrder?: number }>(
    '/categories',
    {
      method: 'POST',
      body: JSON.stringify({ name: cleanName }),
    }
  );
  return {
    id: created.id,
    name: created.name || cleanName,
    sortOrder: created.sortOrder,
  };
}

export async function collectPaginatedCloverItemsWithStats(
  fetchPage: (limit: number, offset: number) => Promise<{ elements?: CloverRawItem[] }>,
  options?: {
    pageSize?: number;
    maxPages?: number;
    pageDelayMs?: number;
    sleepFn?: (ms: number) => Promise<void>;
    pullOptions?: Partial<CloverPullOptions>;
  }
): Promise<{
  items: CanonicalItem[];
  filteredOutCount: number;
  appliedOptions: CloverPullOptions;
}> {
  const pageSize = options?.pageSize ?? 1000;
  const maxPages = options?.maxPages ?? 25;
  const pageDelayMs = options?.pageDelayMs ?? 180;
  const sleepImpl = options?.sleepFn ?? sleep;
  const appliedOptions = sanitizeCloverPullOptions(options?.pullOptions);

  const seenIds = new Set<string>();
  const allRaw: CloverRawItem[] = [];
  let filteredOutCount = 0;

  for (let page = 0; page < maxPages; page += 1) {
    if (page > 0 && pageDelayMs > 0) {
      await sleepImpl(pageDelayMs);
    }
    const offset = page * pageSize;
    const data = await fetchPage(pageSize, offset);
    const batch = Array.isArray(data.elements) ? data.elements : [];
    for (const raw of batch) {
      const id = String(raw.id || '').trim();
      if (!id || seenIds.has(id)) continue;
      seenIds.add(id);
      if (raw.deleted) continue;
      if (!shouldIncludeRawCloverItem(raw, appliedOptions)) {
        filteredOutCount += 1;
        continue;
      }
      allRaw.push(raw);
    }
    if (batch.length < pageSize) break;
  }

  return {
    items: allRaw.map((raw) => mapCloverItemToCanonical(raw, appliedOptions)),
    filteredOutCount,
    appliedOptions,
  };
}

export async function collectPaginatedCloverItems(
  fetchPage: (limit: number, offset: number) => Promise<{ elements?: CloverRawItem[] }>,
  options?: {
    pageSize?: number;
    maxPages?: number;
    pageDelayMs?: number;
    sleepFn?: (ms: number) => Promise<void>;
    pullOptions?: Partial<CloverPullOptions>;
  }
): Promise<CanonicalItem[]> {
  const { items } = await collectPaginatedCloverItemsWithStats(fetchPage, options);
  return items;
}

export async function fetchCloverInventory(
  rawPullOptions?: Partial<CloverPullOptions>
): Promise<{
  items: CanonicalItem[];
  needsNameFixCount: number;
  missingCostCount: number;
  filteredOutCount: number;
  appliedOptions: CloverPullOptions;
  fetchedAt: string;
}> {
  const { items, filteredOutCount, appliedOptions } =
    await collectPaginatedCloverItemsWithStats(
      (limit, offset) =>
        cloverRequest<{ elements?: CloverRawItem[] }>(
          `/items?expand=categories,itemStock&limit=${limit}&offset=${offset}`
        ),
      { pullOptions: rawPullOptions }
    );

  const needsNameFixCount = items.filter((i) => i.name !== i.normalized_name).length;
  const missingCostCount = items.filter((i) => i.cost === null).length;

  return {
    items,
    needsNameFixCount,
    missingCostCount,
    filteredOutCount,
    appliedOptions,
    fetchedAt: new Date().toISOString(),
  };
}

export async function createItemInClover(
  item: CanonicalItem
): Promise<CloverPushItemResult> {
  const payload = buildCloverItemUpdatePayload(item, {
    pushName: true,
    pushPrice: true,
    pushCost: true,
    pushUpc: true,
  });
  const displayName = payload.name || normalizeItemName(item.normalized_name || item.name);
  try {
    const created = await cloverRequest<{ id: string; name?: string }>('/items', {
      method: 'POST',
      body: JSON.stringify({
        ...payload,
        name: displayName.slice(0, 127),
        price: payload.price ?? Math.max(0, Math.round(item.price * 100)),
      }),
    });

    if (created.id && Number.isFinite(item.quantity) && item.quantity >= 0) {
      await sleep(120);
      await cloverRequest(`/item_stocks/${encodeURIComponent(created.id)}`, {
        method: 'POST',
        body: JSON.stringify({ quantity: Math.round(item.quantity) }),
      }).catch(() => {});
    }

    return {
      clover_id: created.id,
      normalized_name: created.name || displayName,
      ok: true,
      created: true,
    };
  } catch (err) {
    return {
      clover_id: item.clover_id,
      normalized_name: displayName,
      ok: false,
      error: err instanceof Error ? err.message : 'Unable to create item in Clover POS.',
    };
  }
}

export async function pushItemsToClover(
  items: CanonicalItem[],
  rawPushOptions?: Partial<CloverPushFieldOptions>
): Promise<{
  updatedCount: number;
  failedCount: number;
  results: CloverPushItemResult[];
}> {
  const opts = sanitizeCloverPushOptions(rawPushOptions);
  const results: CloverPushItemResult[] = [];
  let updatedCount = 0;
  let failedCount = 0;

  const bounded = items.slice(0, 50);

  for (let idx = 0; idx < bounded.length; idx += 1) {
    const item = bounded[idx];
    if (idx > 0) {
      await sleep(150);
    }

    const id = (item.clover_id || '').trim();
    const isLocalDraft =
      id.startsWith('DRAFT-') || id.startsWith('IMP-') || id.startsWith('CLV-');

    if (isLocalDraft && opts.createIfDraft) {
      const createdRes = await createItemInClover(item);
      if (createdRes.ok) updatedCount += 1;
      else failedCount += 1;
      results.push(createdRes);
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

    const displayName = normalizeItemName(item.normalized_name || item.name);
    try {
      const payload = buildCloverItemUpdatePayload(item, opts);
      const hasFieldUpdates = Object.keys(payload).length > 0;
      if (hasFieldUpdates) {
        await cloverRequest(`/items/${encodeURIComponent(id)}`, {
          method: 'POST',
          body: JSON.stringify(payload),
        });
      }

      if (opts.syncStock && Number.isFinite(item.quantity) && item.quantity >= 0) {
        await sleep(120);
        await cloverRequest(`/item_stocks/${encodeURIComponent(id)}`, {
          method: 'POST',
          body: JSON.stringify({ quantity: Math.round(item.quantity) }),
        });
      }

      updatedCount += 1;
      results.push({
        clover_id: id,
        normalized_name: payload.name || displayName,
        ok: true,
      });
    } catch (err) {
      failedCount += 1;
      results.push({
        clover_id: id,
        normalized_name: displayName,
        ok: false,
        error: err instanceof Error ? err.message : 'Clover update failed.',
      });
    }
  }

  return { updatedCount, failedCount, results };
}

export function aggregateCloverOrdersToSales(
  rawOrders: CloverRawOrder[],
  safeDays: number
): {
  salesRows: SalesImportRow[];
  orderCount: number;
  metrics: CloverSalesMetrics;
} {
  const seenOrderIds = new Set<string>();
  const orders: CloverRawOrder[] = [];
  for (const order of rawOrders) {
    if (!order || order.testMode) continue;
    const id = String(order.id || '').trim();
    if (id && seenOrderIds.has(id)) continue;
    if (id) seenOrderIds.add(id);
    orders.push(order);
  }

  const agg = new Map<
    string,
    { cloverId: string | null; name: string; units: number; grossCents: number }
  >();

  let totalGrossCents = 0;
  let totalTaxCents = 0;
  let totalDiscountCents = 0;

  for (const order of orders) {
    if (typeof order.total === 'number' && order.total > 0) {
      totalGrossCents += order.total;
    }
    for (const p of order.payments?.elements ?? []) {
      if (typeof p.taxAmount === 'number' && p.taxAmount > 0) {
        totalTaxCents += p.taxAmount;
      }
    }
    for (const d of order.discounts?.elements ?? []) {
      if (typeof d.amount === 'number') {
        totalDiscountCents += Math.abs(d.amount);
      }
    }

    const lines = order.lineItems?.elements ?? [];
    for (const line of lines) {
      if (line.refunded || line.exchanged) continue;
      const itemId = line.item?.id || null;
      const rawName = (line.name || 'Unnamed Item').trim();
      const key = itemId || rawName.toLowerCase();
      const qty =
        typeof line.unitQty === 'number' && line.unitQty > 0
          ? Math.max(1, Math.round(line.unitQty / 1000))
          : 1;
      const priceCents = typeof line.price === 'number' && line.price > 0 ? line.price : 0;

      const existing = agg.get(key) ?? {
        cloverId: itemId,
        name: normalizeItemName(rawName),
        units: 0,
        grossCents: 0,
      };
      existing.units += qty;
      existing.grossCents += priceCents * qty;
      agg.set(key, existing);
    }
  }

  const sortedEntries = Array.from(agg.values()).sort((a, b) => b.grossCents - a.grossCents);
  const salesRows: SalesImportRow[] = sortedEntries.map((entry, idx) => ({
    rowIndex: idx + 1,
    clover_id: entry.cloverId,
    upc: '',
    name: entry.name,
    units_sold: entry.units,
    gross_sales: Math.round(entry.grossCents) / 100,
    period_label: `Clover API (${safeDays}d)`,
    matchedCloverId: entry.cloverId,
    status: entry.cloverId ? 'matched' : 'unmatched',
    issues: [],
    include: true,
  }));

  const totalGross = Math.round(totalGrossCents) / 100;
  const totalTax = Math.round(totalTaxCents) / 100;
  const totalDiscounts = Math.round(totalDiscountCents) / 100;
  const avgOrderValue =
    orders.length > 0 ? Math.round((totalGross / orders.length) * 100) / 100 : 0;

  return {
    salesRows,
    orderCount: orders.length,
    metrics: {
      orderCount: orders.length,
      totalGross,
      totalTax,
      totalDiscounts,
      avgOrderValue,
      windowDays: safeDays,
    },
  };
}

export async function fetchCloverSales(days = 30): Promise<{
  salesRows: SalesImportRow[];
  orderCount: number;
  metrics: CloverSalesMetrics;
  fetchedAt: string;
}> {
  const safeDays = Math.min(90, Math.max(1, Math.round(days)));
  const sinceMs = Date.now() - safeDays * 24 * 60 * 60 * 1000;
  const pageSize = 1000;
  const maxPages = 5;
  const allOrders: CloverRawOrder[] = [];

  for (let page = 0; page < maxPages; page += 1) {
    if (page > 0) await sleep(180);
    const offset = page * pageSize;
    const data = await cloverRequest<{ elements?: CloverRawOrder[] }>(
      `/orders?expand=lineItems,payments,discounts&filter=createdTime>=${sinceMs}&limit=${pageSize}&offset=${offset}`
    );
    const batch = Array.isArray(data.elements) ? data.elements : [];
    allOrders.push(...batch);
    if (batch.length < pageSize) break;
  }

  const aggregated = aggregateCloverOrdersToSales(allOrders, safeDays);
  return {
    ...aggregated,
    fetchedAt: new Date().toISOString(),
  };
}
