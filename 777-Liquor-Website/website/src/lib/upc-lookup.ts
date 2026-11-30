import {
  extractSizeFromText,
  normalizeInventoryText,
  normalizeUpc,
  type InventoryItem,
} from "./inventory";

export type UpcLookupResult = {
  upc: string;
  found: boolean;
  size: string;
  productName?: string;
  brand?: string;
  source: "openfoodfacts" | "cache" | "none";
};

const CACHE_KEY = "777_liquor_upc_size_cache_v1";
const OPEN_FOOD_FACTS_API = "https://world.openfoodfacts.org/api/v2/product";

type CachedEntry = {
  found: boolean;
  size: string;
  productName?: string;
  brand?: string;
};

function readCache(): Record<string, CachedEntry> {
  if (typeof window === "undefined") return {};
  try {
    const raw = window.localStorage.getItem(CACHE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, CachedEntry>;
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

function writeCache(cache: Record<string, CachedEntry>): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(CACHE_KEY, JSON.stringify(cache));
  } catch {
    // Ignore storage quota or private browsing errors
  }
}

function parseOpenFoodFactsSize(product: Record<string, unknown>): string {
  const quantity = typeof product.quantity === "string" ? product.quantity : "";
  const productName = typeof product.product_name === "string" ? product.product_name : "";
  const packaging = typeof product.packaging === "string" ? product.packaging : "";

  // 1. Prefer the explicit quantity field (e.g. "6/12oz", "12 x 355 ml", "750 ml", "1.75 L")
  const fromQty = extractSizeFromText(quantity);
  if (fromQty) return normalizeInventoryText(fromQty);

  // 2. Fall back to numeric product_quantity + product_quantity_unit
  const numQty = product.product_quantity;
  const unit =
    typeof product.product_quantity_unit === "string" ? product.product_quantity_unit : "";
  if ((typeof numQty === "number" || typeof numQty === "string") && unit) {
    const combined = `${numQty} ${unit}`;
    const fromCombined = extractSizeFromText(combined);
    if (fromCombined) return normalizeInventoryText(fromCombined);
  }

  // 3. Fall back to embedded size in product_name or packaging
  const fromName = extractSizeFromText(`${productName} ${packaging}`);
  if (fromName) return normalizeInventoryText(fromName);

  return "";
}

/**
 * Generates candidate barcode encodings (original, 13-digit zero-padded EAN,
 * 12-digit UPC-A) because beverage UPCs are stored under either length.
 */
function buildBarcodeCandidates(upc: string): string[] {
  const set = new Set<string>([upc]);
  if (upc.length === 12) {
    set.add(`0${upc}`);
  } else if (upc.length === 13 && upc.startsWith("0")) {
    set.add(upc.slice(1));
  } else if (upc.length === 11) {
    set.add(`0${upc}`);
    set.add(`00${upc}`);
  }
  return Array.from(set);
}

/**
 * Looks up container/pack sizing for a single UPC via Open Food Facts (free, CORS-enabled)
 * with local browser caching.
 */
export async function lookupSizeByUpc(rawUpc: string): Promise<UpcLookupResult> {
  const upc = normalizeUpc(rawUpc);
  if (!upc) {
    return { upc: rawUpc, found: false, size: "", source: "none" };
  }

  const cache = readCache();
  if (cache[upc]) {
    return {
      upc,
      ...cache[upc],
      source: "cache",
    };
  }

  const candidates = buildBarcodeCandidates(upc);
  for (const code of candidates) {
    try {
      const url = `${OPEN_FOOD_FACTS_API}/${encodeURIComponent(code)}.json?fields=product_name,brands,quantity,packaging,product_quantity,product_quantity_unit`;
      const response = await fetch(url, {
        headers: { Accept: "application/json" },
      });
      if (!response.ok) continue;
      const json = (await response.json()) as {
        status?: number;
        product?: Record<string, unknown>;
      };
      if (json.status === 1 && json.product) {
        const size = parseOpenFoodFactsSize(json.product);
        const productName =
          typeof json.product.product_name === "string" && json.product.product_name.trim()
            ? normalizeInventoryText(json.product.product_name)
            : undefined;
        const brand =
          typeof json.product.brands === "string" && json.product.brands.trim()
            ? normalizeInventoryText(json.product.brands.split(",")[0])
            : undefined;

        const entry: CachedEntry = {
          found: Boolean(size || productName),
          size,
          ...(productName ? { productName } : {}),
          ...(brand ? { brand } : {}),
        };
        cache[upc] = entry;
        writeCache(cache);
        return { upc, ...entry, source: "openfoodfacts" };
      }
    } catch {
      // Try next barcode variant or fail gracefully
    }
  }

  const miss: CachedEntry = { found: false, size: "" };
  cache[upc] = miss;
  writeCache(cache);
  return { upc, ...miss, source: "none" };
}

export type UpcEnrichmentProgress = {
  done: number;
  total: number;
  enrichedCount: number;
};

/**
 * Enriches inventory items that have a UPC (especially those missing a Size)
 * by looking up sizing clues online with polite concurrency (3 at a time).
 */
export async function enrichItemsWithUpcSizes(
  items: InventoryItem[],
  options: {
    onlyMissingSize?: boolean;
    onProgress?: (progress: UpcEnrichmentProgress) => void;
    signal?: AbortSignal;
  } = {},
): Promise<{ items: InventoryItem[]; enrichedCount: number; checkedCount: number }> {
  const { onlyMissingSize = true, onProgress, signal } = options;

  const targetIndices: number[] = [];
  items.forEach((item, index) => {
    if (!item.upc) return;
    if (onlyMissingSize && item.size.trim() !== "") return;
    targetIndices.push(index);
  });

  if (targetIndices.length === 0) {
    return { items, enrichedCount: 0, checkedCount: 0 };
  }

  const nextItems = [...items];
  let done = 0;
  let enrichedCount = 0;
  let cursor = 0;
  const CONCURRENCY = 3;

  const worker = async () => {
    while (cursor < targetIndices.length) {
      if (signal?.aborted) return;
      const idx = targetIndices[cursor++];
      const item = nextItems[idx];
      if (!item.upc) continue;

      const lookup = await lookupSizeByUpc(item.upc);
      done += 1;

      if (lookup.found && lookup.size) {
        const currentLower = item.name.toLowerCase();
        const sizeLower = lookup.size.toLowerCase();
        const nextName = currentLower.includes(sizeLower)
          ? item.name
          : `${item.name} ${lookup.size}`;

        nextItems[idx] = {
          ...item,
          size: lookup.size,
          name: normalizeInventoryText(nextName),
          sizeSource: "upc",
        };
        enrichedCount += 1;
      }

      onProgress?.({ done, total: targetIndices.length, enrichedCount });

      if (lookup.source === "openfoodfacts") {
        // Polite delay between live network calls
        await new Promise((resolve) => setTimeout(resolve, 120));
      }
    }
  };

  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, targetIndices.length) }, worker));

  return {
    items: nextItems,
    enrichedCount,
    checkedCount: done,
  };
}
