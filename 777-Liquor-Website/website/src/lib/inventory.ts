import * as XLSX from "xlsx";

export type SizeSource = "sheet" | "name" | "upc";

export type InventoryItem = {
  id: string;
  name: string;
  brand: string;
  category: string;
  size: string;
  price: number;
  logo?: string | null;
  upc?: string;
  sizeSource?: SizeSource;
  description?: string;
  abv?: string;
  origin?: string;
};

export type RemovedNoPriceRow = {
  rowNumber: number;
  name: string;
  rawPrice: string;
};

export type DuplicateMergedRow = {
  rowNumber: number;
  keptName: string;
  duplicateName: string;
  reason: "upc" | "item-match";
};

export type InventoryParseReport = {
  totalRows: number;
  keptCount: number;
  removedNoPrice: RemovedNoPriceRow[];
  duplicatesMerged: DuplicateMergedRow[];
  sizesExtractedFromName: number;
  upcCount: number;
  normalizedCount: number;
};

export type InventoryCatalog = {
  items: InventoryItem[];
  sourceFile: string;
  sheetName: string;
  updatedAt: string | null;
  fingerprint: string;
  report: InventoryParseReport;
};

export type InventoryItemChange = {
  before: InventoryItem;
  after: InventoryItem;
  changes: string[];
};

export type InventoryDiff = {
  isSameFile: boolean;
  isNoEffectiveChanges: boolean;
  added: InventoryItem[];
  updated: InventoryItemChange[];
  removed: InventoryItem[];
  unchangedCount: number;
  finalItems: InventoryItem[];
};

export type UpcReferenceEntry = {
  upc: string;
  name: string;
  brand?: string;
  size?: string;
};

export const INVENTORY_FOLDER = "/inventory";
export const INVENTORY_FILE_URL = `${INVENTORY_FOLDER}/cooler-door-inventory.xlsx`;

const PRESERVE_UPPERCASE = new Set([
  "IPA",
  "DIPA",
  "IIPA",
  "APA",
  "RTD",
  "ABV",
  "ULTRA",
  "PBR",
  "VMC",
  "XXL",
  "MD",
  "VS",
  "VSOP",
  "XO",
  "USA",
  "HI",
  "OG",
  "BBL",
  "UPC",
]);

const BRAND_CASING_OVERRIDES: Record<string, string> = {
  "michelob ultra": "Michelob ULTRA",
  "kirin ichiban": "Kirin Ichiban",
  "pabst blue ribbon": "Pabst Blue Ribbon",
  titos: "Tito's",
  "tito's": "Tito's",
  "titos handmade vodka": "Tito's Handmade Vodka",
  "tito's handmade vodka": "Tito's Handmade Vodka",
  patron: "Patrón",
  patrón: "Patrón",
  "suntory -196": "Suntory -196",
  "196 suntory": "Suntory -196",
  mickeys: "Mickey's",
  "mickey's": "Mickey's",
  "makers mark": "Maker's Mark",
  "maker's mark": "Maker's Mark",
  "jack daniels": "Jack Daniel's",
  "jack daniel's": "Jack Daniel's",
  "aloha beer co.": "Aloha Beer Co.",
  "aloha beer co": "Aloha Beer Co.",
  "dos equis": "Dos Equis",
  vmc: "VMC",
  xxl: "XXL",
  "md 20/20": "MD 20/20",
  "don julio": "Don Julio",
  "crown royal": "Crown Royal",
  "kona brewing": "Kona Brewing",
  "maui brewing": "Maui Brewing",
};

/**
 * Standardizes unit strings before Title Casing:
 * - Pack shorthand: "12/12oz", "12x12 oz", "12pk/12oz" -> "12pk 12oz"
 * - Fluid ounces -> attached lowercase "oz" (e.g., "11oz", "12oz", "11.2oz")
 * - Liters -> spaced uppercase "L" (e.g., "1 L", "1.75 L")
 * - Milliliters -> attached lowercase "ml" (e.g., "750ml", "375ml"; "1000ml" -> "1 L")
 * - Packs -> attached lowercase "pk" (e.g., "6pk", "12pk", "24pk")
 */
function standardizeUnits(input: string): string {
  return (
    input
      // Pack/size shorthand: "12/12oz", "6/12 fl oz", "12 x 12oz", "12pk/12oz"
      .replace(
        /\b(\d{1,2})\s*(?:pk|pack|packs)?\s*[/x×]\s*(\d+(?:\.\d+)?)\s*(?:fl\.?\s*)?(oz|ml|l|liters?|litres?)\.?\b/gi,
        (_, pack: string, qty: string, unit: string) => {
          const u = unit.toLowerCase();
          if (u.startsWith("l")) return `${pack}pk ${qty} L`;
          if (u === "ml") {
            const mlVal = Number.parseFloat(qty);
            if (Math.abs(mlVal - 355) <= 2 || Math.abs(mlVal - 354.88) <= 2) {
              return `${pack}pk 12oz`;
            }
            if (Math.abs(mlVal - 473) <= 2) return `${pack}pk 16oz`;
            if (Math.abs(mlVal - 330) <= 2) return `${pack}pk 11.2oz`;
            return `${pack}pk ${qty}ml`;
          }
          return `${pack}pk ${qty}oz`;
        },
      )
      // Fluid ounces -> attached lowercase "oz" (e.g., "11 oz", "11OZ", "11 fl oz" -> "11oz")
      .replace(/(\d+(?:\.\d+)?)\s*(?:fl\.?\s*)?oz\.?\b/gi, "$1oz")
      // 1000ml / 1000 ml -> 1 L, 1750ml -> 1.75 L, 1500ml -> 1.5 L
      .replace(/\b1000\s*ml\.?\b/gi, "1 L")
      .replace(/\b1750\s*ml\.?\b/gi, "1.75 L")
      .replace(/\b1500\s*ml\.?\b/gi, "1.5 L")
      // Liters -> spaced uppercase "L" (e.g., "1L", "1 l", "1.75L", "1 liter" -> "1 L", "1.75 L")
      .replace(/(\d+(?:\.\d+)?)\s*(?:liters?|litres?|ltrs?|l)\b/gi, "$1 L")
      // Milliliters -> attached lowercase "ml" (e.g., "750 ml", "750ML" -> "750ml")
      .replace(/(\d+(?:\.\d+)?)\s*ml\.?\b/gi, "$1ml")
      // Packs -> attached lowercase "pk" (e.g., "12 pk", "12-pack", "12 Pack" -> "12pk")
      .replace(/(\d+)\s*(?:-?\s*packs?|-?\s*pk\.?)\b/gi, "$1pk")
      .replace(/\s+/g, " ")
      .trim()
  );
}

/**
 * Normalizes inventory item names, brands, and sizes according to 777 Liquor rules:
 * - Title Case every word (including short words like Of, The, To, And)
 * - Attached lowercase fluid ounces: 11oz, 12oz, 16oz, 24oz, 25oz
 * - Spaced uppercase liters: 1 L, 1.75 L, 2 L
 * - Clean attached milliliters and packs: 750ml, 375ml, 6pk, 12pk, 24pk
 */
export function normalizeInventoryText(raw: string): string {
  const cleaned = raw.replace(/\s+/g, " ").trim();
  if (!cleaned) return "";

  const lowerExact = cleaned.toLowerCase();
  if (BRAND_CASING_OVERRIDES[lowerExact]) {
    return BRAND_CASING_OVERRIDES[lowerExact];
  }

  const normalized = standardizeUnits(cleaned);
  const words = normalized.split(" ");
  const formatted = words.map((word) => {
    if (!word) return word;

    // Keep exact normalized units intact
    if (/^\d+(?:\.\d+)?(?:oz|ml|pk)$/.test(word)) return word;
    if (word === "L") return "L";
    if (/^-?\d+(?:\.\d+)?$/.test(word)) return word;

    // Preserve known uppercase acronyms (including trailing punctuation like "IPA,")
    const bare = word.replace(/[^a-zA-Z0-9]/g, "").toUpperCase();
    if (PRESERVE_UPPERCASE.has(bare)) {
      return word.replace(/[a-zA-Z]+/g, (m) => m.toUpperCase());
    }

    // Handle hyphenated words (e.g. "ready-to-drink" -> "Ready-To-Drink")
    if (word.includes("-") && !word.startsWith("-")) {
      return word
        .split("-")
        .map((part) => capitalizeWord(part))
        .join("-");
    }

    // Handle slash-separated words (e.g. "20/20", "can/bottle")
    if (word.includes("/")) {
      return word
        .split("/")
        .map((part) => capitalizeWord(part))
        .join("/");
    }

    return capitalizeWord(word);
  });

  return formatted.join(" ");
}

function capitalizeWord(word: string): string {
  if (!word) return word;
  if (/^\d+(?:\.\d+)?(?:oz|ml|pk)$/.test(word)) return word;
  if (word === "L") return "L";

  const bare = word.replace(/[^a-zA-Z0-9]/g, "").toUpperCase();
  if (PRESERVE_UPPERCASE.has(bare)) {
    return word.toUpperCase();
  }

  let foundFirstLetter = false;
  let result = "";
  for (let idx = 0; idx < word.length; idx++) {
    const ch = word[idx];
    if (/[a-zA-ZÀ-ÿ]/.test(ch)) {
      if (!foundFirstLetter) {
        result += ch.toUpperCase();
        foundFirstLetter = true;
      } else {
        result += ch.toLowerCase();
      }
    } else {
      result += ch;
    }
  }
  return result;
}

/**
 * Extracts a clean, normalized size label (e.g. "12pk 12oz", "750ml", "1.75 L", "24oz")
 * from arbitrary text such as a Product Name or a UPC lookup response.
 */
export function extractSizeFromText(raw: string): string {
  if (!raw || !raw.trim()) return "";
  const normalized = standardizeUnits(raw);

  const packMatch = normalized.match(/\b(\d{1,2}pk)\b/i);
  const literMatch = normalized.match(/\b(\d+(?:\.\d+)?\s+L)\b/);
  const ozMatch = normalized.match(/\b(\d+(?:\.\d+)?oz)\b/i);
  const mlMatch = normalized.match(/\b(\d+(?:\.\d+)?ml)\b/i);

  const parts: string[] = [];
  if (packMatch) parts.push(packMatch[1].toLowerCase());
  if (ozMatch) {
    parts.push(ozMatch[1].toLowerCase());
  } else if (literMatch) {
    parts.push(literMatch[1].replace(/\s+/, " "));
  } else if (mlMatch) {
    parts.push(mlMatch[1].toLowerCase());
  }

  return parts.join(" ").trim();
}

/**
 * Normalizes a UPC/EAN/GTIN value (handling Excel numeric strings, dashes, spaces,
 * or scientific notation like 1.82E+11) into a digits-only barcode string (8–14 digits).
 */
export function normalizeUpc(raw: unknown): string | undefined {
  if (raw === null || raw === undefined) return undefined;
  let str = "";
  if (typeof raw === "number") {
    if (!Number.isFinite(raw) || raw <= 0) return undefined;
    str = Math.round(raw).toString();
  } else {
    str = String(raw).trim();
    if (!str) return undefined;
    // Handle Excel scientific notation (e.g., "8.0660956053E+10")
    if (/^\d+(?:\.\d+)?e[+-]?\d+$/i.test(str)) {
      const parsed = Number(str);
      if (Number.isFinite(parsed) && parsed > 0) {
        str = Math.round(parsed).toString();
      }
    } else {
      // Drop trailing ".0" from spreadsheet numeric stringification
      str = str.replace(/\.0+$/, "");
    }
  }
  const digits = str.replace(/\D/g, "");
  if (digits.length < 8 || digits.length > 14) return undefined;
  return digits;
}

/**
 * Canonical UPC key ignoring leading zeros so UPC-A (12 digits) and EAN-13 (leading 0)
 * match as the same product.
 */
export function canonicalUpcKey(upc?: string): string | null {
  if (!upc) return null;
  const trimmed = upc.replace(/^0+/, "");
  return trimmed.length >= 6 ? trimmed : null;
}

export function normalizeCategory(raw: string, contextHint = ""): string {
  const cleaned = raw.trim().toLowerCase();
  const check = (text: string): string | null => {
    if (!text) return null;
    if (
      text === "rtd" ||
      text.includes("ready") ||
      text.includes("seltzer") ||
      text.includes("cocktail") ||
      text.includes("twisted tea") ||
      text.includes("white claw") ||
      text.includes("high noon") ||
      text.includes("buzzballz") ||
      text.includes("truly") ||
      text.includes("cutwater") ||
      text.includes("sun cruiser") ||
      text.includes("nutrl") ||
      text.includes("-196")
    ) {
      return "RTD";
    }
    if (
      text.includes("beer") ||
      text.includes("lager") ||
      text.includes("ale") ||
      text.includes("ipa") ||
      text.includes("pilsner") ||
      text.includes("stout") ||
      text.includes("hefeweizen") ||
      text.includes("cider") ||
      text.includes("draft")
    ) {
      return "Beer";
    }
    if (
      text.includes("spirit") ||
      text.includes("liquor") ||
      text.includes("vodka") ||
      text.includes("tequila") ||
      text.includes("mezcal") ||
      text.includes("whisk") ||
      text.includes("bourbon") ||
      text.includes("scotch") ||
      text.includes("rum") ||
      text.includes("gin") ||
      text.includes("cognac") ||
      text.includes("brandy") ||
      text.includes("liqueur") ||
      text.includes("soju")
    ) {
      return "Spirits";
    }
    if (
      text.includes("wine") ||
      text.includes("champagne") ||
      text.includes("prosecco") ||
      text.includes("sake") ||
      text.includes("cabernet") ||
      text.includes("chardonnay") ||
      text.includes("pinot") ||
      text.includes("sauvignon") ||
      text.includes("moscato") ||
      text.includes("merlot") ||
      text.includes("rosé")
    ) {
      return "Wine";
    }
    if (
      text.includes("beverage") ||
      text.includes("mixer") ||
      text.includes("soda") ||
      text.includes("water") ||
      text.includes("non-alc")
    ) {
      return "Beverages";
    }
    return null;
  };

  const fromRaw = check(cleaned);
  if (fromRaw) return fromRaw;

  const fromHint = check(contextHint.trim().toLowerCase());
  if (fromHint) return fromHint;

  return cleaned ? normalizeInventoryText(raw) : "Beverages";
}

function parsePrice(raw: unknown): number | null {
  if (typeof raw === "number") {
    return Number.isFinite(raw) && raw > 0 ? Math.round(raw * 100) / 100 : null;
  }
  if (typeof raw === "string") {
    const trimmed = raw.trim();
    if (!trimmed) return null;
    if (/^(n\/?a|tbd|none|null|-+|market)$/i.test(trimmed)) return null;
    const cleaned = trimmed.replace(/[$,\s]/g, "");
    if (!/^\d+(?:\.\d{1,4})?$/.test(cleaned)) return null;
    const value = Number.parseFloat(cleaned);
    return Number.isFinite(value) && value > 0 ? Math.round(value * 100) / 100 : null;
  }
  return null;
}

function pickField(row: Record<string, unknown>, candidates: string[]): unknown {
  const entries = Object.entries(row);
  for (const candidate of candidates) {
    const match = entries.find(([key]) => key.trim().toLowerCase() === candidate);
    if (match && match[1] !== undefined && String(match[1]).trim() !== "") {
      return match[1];
    }
  }
  for (const candidate of candidates) {
    const match = entries.find(([key]) => key.trim().toLowerCase().includes(candidate));
    if (match && match[1] !== undefined && String(match[1]).trim() !== "") {
      return match[1];
    }
  }
  return undefined;
}

/**
 * Extracts normalized size tokens in sorted order so "12oz 12pk" and "12pk 12oz"
 * produce the exact same token signature.
 */
function sizeTokenSignature(text: string): string[] {
  const normalized = standardizeUnits(text).toLowerCase();
  const matches = normalized.match(/\b\d+(?:\.\d+)?(?:oz|ml|pk)\b|\b\d+(?:\.\d+)?\s+l\b/g) ?? [];
  return Array.from(new Set(matches.map((m) => m.replace(/\s+/g, " ").trim()))).sort();
}

/**
 * Builds a semantic deduplication key so differently ordered or slightly differently
 * punctuated rows for the same product never double up.
 */
export function canonicalItemKey(item: Pick<InventoryItem, "brand" | "name" | "size">): string {
  const normBrand = normalizeInventoryText(item.brand)
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();

  const sizeTokens = sizeTokenSignature(`${item.name} ${item.size}`);
  // Remove size tokens and container fluff from the name core to detect semantic duplicates
  let core = standardizeUnits(item.name)
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/\b\d+(?:\.\d+)?(?:oz|ml|pk)\b/g, " ")
    .replace(/\b\d+(?:\.\d+)?\s+l\b/g, " ")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();

  // Ensure brand prefix isn't counted twice
  if (normBrand && core.startsWith(`${normBrand} `)) {
    core = core.slice(normBrand.length).trim();
  }

  const parts = [normBrand, core, sizeTokens.join(" ")].filter(Boolean);
  return parts.join("|");
}

/**
 * Builds a deterministic, Firestore-safe ID with NO row index prefix so identical items
 * always map to the exact same ID across spreadsheet updates.
 */
export function buildStableItemId(brand: string, name: string): string {
  const raw = `${brand}-${name}`
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 128);
  return raw || "cooler-item";
}

/**
 * Checks whether a product name already contains all size tokens from `size`
 * (e.g. "12oz 12pk" already contains "12pk 12oz") so size isn't appended twice.
 */
function nameAlreadyHasSize(name: string, size: string): boolean {
  if (!size) return true;
  if (name.toLowerCase().includes(size.toLowerCase())) return true;
  const sizeTokens = sizeTokenSignature(size);
  if (sizeTokens.length === 0) return false;
  const nameTokens = new Set(sizeTokenSignature(name));
  return sizeTokens.every((token) => nameTokens.has(token));
}

/**
 * Computes a fast deterministic 8-char hex fingerprint of raw bytes (sync FNV-1a 64-bit style)
 * so we can distinguish Original vs Updated spreadsheets reliably in every environment.
 */
export function computeSyncFingerprint(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < bytes.length; i++) {
    const b = bytes[i];
    h1 ^= b;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= b + (i & 0xff);
    h2 = Math.imul(h2, 0x85ebca6b);
  }
  const part1 = (h1 >>> 0).toString(16).padStart(8, "0");
  const part2 = (h2 >>> 0).toString(16).padStart(8, "0");
  return `${part1}${part2}`.slice(0, 12);
}

/**
 * Computes a deterministic fingerprint directly from an item list (used when baseline
 * comes from Firestore or bundled JSON without raw Excel bytes).
 */
export function computeCatalogFingerprint(items: InventoryItem[]): string {
  const canonical = [...items]
    .map((i) => `${canonicalItemKey(i)}:${i.price.toFixed(2)}:${canonicalUpcKey(i.upc) ?? ""}`)
    .sort()
    .join("\n");
  const encoder = new TextEncoder();
  return computeSyncFingerprint(encoder.encode(canonical).buffer);
}

function mergeTwoItems(existing: InventoryItem, incoming: InventoryItem): InventoryItem {
  const bestSize = incoming.size || existing.size;
  const bestSizeSource = incoming.size ? incoming.sizeSource : existing.sizeSource;
  let bestName = incoming.name.length >= existing.name.length ? incoming.name : existing.name;
  if (bestSize && !nameAlreadyHasSize(bestName, bestSize)) {
    bestName = `${bestName} ${bestSize}`;
  }
  return {
    id: buildStableItemId(incoming.brand || existing.brand, bestName),
    name: bestName,
    brand: incoming.brand || existing.brand,
    category:
      incoming.category !== "Beverages"
        ? incoming.category
        : existing.category || incoming.category,
    size: bestSize,
    price: incoming.price > 0 ? incoming.price : existing.price,
    ...(incoming.upc || existing.upc ? { upc: incoming.upc || existing.upc } : {}),
    ...(bestSizeSource ? { sizeSource: bestSizeSource } : {}),
    ...(incoming.description || existing.description
      ? { description: incoming.description || existing.description }
      : {}),
    ...(incoming.abv || existing.abv ? { abv: incoming.abv || existing.abv } : {}),
    ...(incoming.origin || existing.origin ? { origin: incoming.origin || existing.origin } : {}),
  };
}

/**
 * Parses an Excel (.xlsx / .xls / .csv) ArrayBuffer into normalized, deduplicated
 * InventoryItem rows, strictly removing items without a valid price and returning
 * a full audit report.
 */
export function parseInventoryWorkbook(
  buffer: ArrayBuffer,
  sourceFile = "cooler-door-inventory.xlsx",
): InventoryCatalog {
  const workbook = XLSX.read(buffer, { type: "array" });
  const sheetName =
    workbook.SheetNames.find((name) => {
      const sheet = workbook.Sheets[name];
      return sheet && sheet["!ref"];
    }) ?? workbook.SheetNames[0];

  if (!sheetName) {
    throw new Error("Excel workbook has no worksheets.");
  }

  const sheet = workbook.Sheets[sheetName];
  const rawRows = XLSX.utils.sheet_to_json<Record<string, unknown>>(sheet, { defval: "" });

  const items: InventoryItem[] = [];
  const byUpc = new Map<string, number>();
  const byCanonical = new Map<string, number>();
  const byId = new Map<string, number>();

  const removedNoPrice: RemovedNoPriceRow[] = [];
  const duplicatesMerged: DuplicateMergedRow[] = [];
  let sizesExtractedFromName = 0;
  let normalizedCount = 0;

  rawRows.forEach((row, index) => {
    const rowNumber = index + 2; // 1-indexed spreadsheet row (header is row 1)
    const rawName = String(
      pickField(row, ["product name", "item name", "name", "product", "item", "title"]) ??
        pickField(row, ["description"]) ??
        "",
    ).trim();

    const rawPriceVal = pickField(row, [
      "price",
      "retail price",
      "retail",
      "unit price",
      "amount",
      "cost",
    ]);
    const price = parsePrice(rawPriceVal);

    // Skip completely empty rows silently
    if (!rawName && (rawPriceVal === undefined || String(rawPriceVal).trim() === "")) {
      return;
    }

    // Strictly remove any item without a valid positive price
    if (!rawName || price === null) {
      if (rawName) {
        removedNoPrice.push({
          rowNumber,
          name: normalizeInventoryText(rawName),
          rawPrice: rawPriceVal === undefined ? "" : String(rawPriceVal).trim(),
        });
      }
      return;
    }

    const rawBrand = String(
      pickField(row, ["brand", "vendor", "manufacturer", "maker"]) ?? "",
    ).trim();
    const rawCategory = String(
      pickField(row, ["category", "department", "type", "section", "group"]) ?? "",
    ).trim();
    const rawSize = String(
      pickField(row, ["size", "pack", "unit", "volume", "package"]) ?? "",
    ).trim();
    const rawUpc = pickField(row, [
      "upc",
      "barcode",
      "gtin",
      "ean",
      "product code",
      "item code",
      "sku",
    ]);
    const rawDescription = String(
      pickField(row, ["tasting notes", "product description", "notes", "details", "description"]) ??
        "",
    ).trim();
    const rawAbv = String(
      pickField(row, ["abv", "alcohol %", "alc %", "alcohol", "proof"]) ?? "",
    ).trim();
    const rawOrigin = String(pickField(row, ["origin", "country", "region"]) ?? "").trim();

    const upc = normalizeUpc(rawUpc);
    let normalizedName = normalizeInventoryText(rawName);
    let normalizedSize = rawSize ? normalizeInventoryText(rawSize) : "";
    let sizeSource: SizeSource | undefined = normalizedSize ? "sheet" : undefined;

    // Extract size clue from product name if the Size column is blank
    if (!normalizedSize) {
      const extracted = extractSizeFromText(rawName);
      if (extracted) {
        normalizedSize = normalizeInventoryText(extracted);
        sizeSource = "name";
        sizesExtractedFromName += 1;
      }
    }

    if (normalizedSize && !nameAlreadyHasSize(normalizedName, normalizedSize)) {
      normalizedName = `${normalizedName} ${normalizedSize}`;
    }

    const brand = rawBrand
      ? normalizeInventoryText(rawBrand)
      : normalizedName.split(" ").slice(0, 2).join(" ");
    const category = normalizeCategory(rawCategory, `${normalizedName} ${brand}`);

    if (
      normalizedName !== rawName ||
      (rawBrand && brand !== rawBrand) ||
      (rawSize && normalizedSize !== rawSize)
    ) {
      normalizedCount += 1;
    }

    const description =
      rawDescription && rawDescription.toLowerCase() !== rawName.toLowerCase()
        ? rawDescription
        : undefined;
    const abv = rawAbv || undefined;
    const origin = rawOrigin ? normalizeInventoryText(rawOrigin) : undefined;

    const candidate: InventoryItem = {
      id: buildStableItemId(brand, normalizedName),
      name: normalizedName,
      brand,
      category,
      size: normalizedSize,
      price,
      ...(upc ? { upc } : {}),
      ...(sizeSource ? { sizeSource } : {}),
      ...(description ? { description } : {}),
      ...(abv ? { abv } : {}),
      ...(origin ? { origin } : {}),
    };

    // Multi-key deduplication (prevent doubling up on any item)
    const upcKey = canonicalUpcKey(candidate.upc);
    const canonKey = canonicalItemKey(candidate);

    let existingIdx: number | undefined;
    let reason: "upc" | "item-match" = "item-match";
    if (upcKey && byUpc.has(upcKey)) {
      existingIdx = byUpc.get(upcKey);
      reason = "upc";
    } else if (byCanonical.has(canonKey)) {
      existingIdx = byCanonical.get(canonKey);
      reason = "item-match";
    } else if (byId.has(candidate.id)) {
      existingIdx = byId.get(candidate.id);
      reason = "item-match";
    }

    if (existingIdx !== undefined) {
      const merged = mergeTwoItems(items[existingIdx], candidate);
      duplicatesMerged.push({
        rowNumber,
        keptName: merged.name,
        duplicateName: candidate.name,
        reason,
      });
      items[existingIdx] = merged;
      const mergedUpcKey = canonicalUpcKey(merged.upc);
      if (mergedUpcKey) byUpc.set(mergedUpcKey, existingIdx);
      byCanonical.set(canonicalItemKey(merged), existingIdx);
      byId.set(merged.id, existingIdx);
      return;
    }

    const nextIdx = items.length;
    items.push(candidate);
    if (upcKey) byUpc.set(upcKey, nextIdx);
    byCanonical.set(canonKey, nextIdx);
    byId.set(candidate.id, nextIdx);
  });

  const modifiedProp = workbook.Props?.ModifiedDate;
  let updatedAt: string | null = null;
  if (modifiedProp instanceof Date && !Number.isNaN(modifiedProp.getTime())) {
    updatedAt = modifiedProp.toLocaleDateString("en-US", {
      month: "long",
      day: "numeric",
      year: "numeric",
    });
  }

  return {
    items,
    sourceFile,
    sheetName,
    updatedAt,
    fingerprint: computeSyncFingerprint(buffer),
    report: {
      totalRows: rawRows.length,
      keptCount: items.length,
      removedNoPrice,
      duplicatesMerged,
      sizesExtractedFromName,
      upcCount: items.filter((item) => Boolean(item.upc)).length,
      normalizedCount,
    },
  };
}

/**
 * Parses a supplemental UPC spreadsheet (.xlsx / .xls / .csv) whose rows map
 * product names (and optional brand/size) to UPC barcodes.
 */
export function parseUpcReferenceWorkbook(buffer: ArrayBuffer): UpcReferenceEntry[] {
  const workbook = XLSX.read(buffer, { type: "array" });
  const sheetName =
    workbook.SheetNames.find((name) => {
      const sheet = workbook.Sheets[name];
      return sheet && sheet["!ref"];
    }) ?? workbook.SheetNames[0];

  if (!sheetName) return [];

  const sheet = workbook.Sheets[sheetName];
  const rawRows = XLSX.utils.sheet_to_json<Record<string, unknown>>(sheet, { defval: "" });
  const entries: UpcReferenceEntry[] = [];

  for (const row of rawRows) {
    const upc = normalizeUpc(
      pickField(row, ["upc", "barcode", "gtin", "ean", "product code", "item code", "sku"]),
    );
    const rawName = String(
      pickField(row, ["product name", "item name", "name", "product", "item", "title"]) ??
        pickField(row, ["description"]) ??
        "",
    ).trim();
    if (!upc || !rawName) continue;

    const rawBrand = String(
      pickField(row, ["brand", "vendor", "manufacturer", "maker"]) ?? "",
    ).trim();
    const rawSize = String(
      pickField(row, ["size", "pack", "unit", "volume", "package"]) ?? "",
    ).trim();

    entries.push({
      upc,
      name: normalizeInventoryText(rawName),
      ...(rawBrand ? { brand: normalizeInventoryText(rawBrand) } : {}),
      ...(rawSize ? { size: normalizeInventoryText(rawSize) } : {}),
    });
  }

  return entries;
}

/**
 * Merges UPCs (and any missing sizes) from a supplemental UPC reference file into
 * an existing list of InventoryItems without ever creating duplicates.
 */
export function mergeUpcReferenceEntries(
  items: InventoryItem[],
  references: UpcReferenceEntry[],
): { items: InventoryItem[]; matchedCount: number } {
  if (references.length === 0) return { items, matchedCount: 0 };

  const byCanonical = new Map<string, UpcReferenceEntry>();
  const bySimpleName = new Map<string, UpcReferenceEntry>();

  const simplify = (val: string) =>
    normalizeInventoryText(val)
      .toLowerCase()
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/[^a-z0-9]+/g, " ")
      .trim();

  for (const ref of references) {
    const brandGuess = ref.brand ?? ref.name.split(" ").slice(0, 2).join(" ");
    const sizeGuess = ref.size ?? extractSizeFromText(ref.name);
    byCanonical.set(canonicalItemKey({ brand: brandGuess, name: ref.name, size: sizeGuess }), ref);
    bySimpleName.set(simplify(ref.name), ref);
  }

  let matchedCount = 0;
  const nextItems = items.map((item) => {
    if (item.upc) return item;
    const match = byCanonical.get(canonicalItemKey(item)) ?? bySimpleName.get(simplify(item.name));
    if (!match) return item;

    matchedCount += 1;
    const nextSize = item.size || match.size || extractSizeFromText(match.name);
    let nextName = item.name;
    if (nextSize && !nameAlreadyHasSize(nextName, nextSize)) {
      nextName = `${nextName} ${nextSize}`;
    }

    return {
      ...item,
      upc: match.upc,
      size: nextSize,
      name: nextName,
      sizeSource: item.size ? item.sizeSource : nextSize ? "sheet" : undefined,
    };
  });

  return { items: nextItems, matchedCount };
}

/**
 * Compares the Original catalog against an Updated catalog, distinguishing exact file
 * matches from content updates, preventing duplicates, and preserving existing rich
 * metadata (ABV, Origin, Description, UPC) when the updated sheet omits those columns.
 */
export function compareInventoryCatalogs(
  originalItems: InventoryItem[],
  updatedItems: InventoryItem[],
  originalFingerprint?: string | null,
  updatedFingerprint?: string | null,
): InventoryDiff {
  const origByUpc = new Map<string, InventoryItem>();
  const origByCanonical = new Map<string, InventoryItem>();
  const origById = new Map<string, InventoryItem>();

  for (const item of originalItems) {
    const upcKey = canonicalUpcKey(item.upc);
    if (upcKey) origByUpc.set(upcKey, item);
    origByCanonical.set(canonicalItemKey(item), item);
    origById.set(item.id, item);
  }

  const matchedOriginalIds = new Set<string>();
  const added: InventoryItem[] = [];
  const updated: InventoryItemChange[] = [];
  const finalItems: InventoryItem[] = [];
  let unchangedCount = 0;

  // Deduplicate updatedItems one more time defensively before diffing
  const seenFinalKeys = new Set<string>();

  for (const rawIncoming of updatedItems) {
    if (!(rawIncoming.price > 0) || !rawIncoming.name.trim()) continue;

    const upcKey = canonicalUpcKey(rawIncoming.upc);
    const canonKey = canonicalItemKey(rawIncoming);
    if (seenFinalKeys.has(canonKey)) continue;
    seenFinalKeys.add(canonKey);

    const existing =
      (upcKey ? origByUpc.get(upcKey) : undefined) ??
      origByCanonical.get(canonKey) ??
      origById.get(rawIncoming.id);

    if (!existing) {
      added.push(rawIncoming);
      finalItems.push(rawIncoming);
      continue;
    }

    matchedOriginalIds.add(existing.id);

    // Carry forward existing rich metadata if the updated spreadsheet omitted it
    const enriched: InventoryItem = {
      ...rawIncoming,
      id: existing.id,
      size: rawIncoming.size || existing.size,
      upc: rawIncoming.upc || existing.upc,
      description: rawIncoming.description || existing.description,
      abv: rawIncoming.abv || existing.abv,
      origin: rawIncoming.origin || existing.origin,
    };

    const changes: string[] = [];
    if (Math.abs(existing.price - enriched.price) >= 0.005) {
      changes.push(`Price: $${existing.price.toFixed(2)} -> $${enriched.price.toFixed(2)}`);
    }
    if (existing.size !== enriched.size) {
      changes.push(`Size: ${existing.size || "—"} -> ${enriched.size || "—"}`);
    }
    if (existing.name !== enriched.name) {
      changes.push(`Name updated`);
    }
    if (existing.category !== enriched.category) {
      changes.push(`Category: ${existing.category} -> ${enriched.category}`);
    }
    if (existing.upc !== enriched.upc && enriched.upc) {
      changes.push(`UPC added: ${enriched.upc}`);
    }

    if (changes.length > 0) {
      updated.push({ before: existing, after: enriched, changes });
    } else {
      unchangedCount += 1;
    }

    finalItems.push(enriched);
  }

  const removed = originalItems.filter((item) => !matchedOriginalIds.has(item.id));
  const isNoEffectiveChanges = added.length === 0 && updated.length === 0 && removed.length === 0;
  const isSameFile = Boolean(
    originalFingerprint &&
    updatedFingerprint &&
    originalFingerprint === updatedFingerprint &&
    isNoEffectiveChanges,
  );

  return {
    isSameFile,
    isNoEffectiveChanges,
    added,
    updated,
    removed,
    unchangedCount,
    finalItems,
  };
}

/**
 * Generates a clean, normalized, deduplicated Excel (.xlsx) Blob ready to replace
 * `cooler-door-inventory.xlsx` in the repository or Clover archive.
 */
export function exportInventoryToXlsxBlob(items: InventoryItem[]): Blob {
  const rows = [...items]
    .filter((item) => item.price > 0 && item.name.trim() !== "")
    .sort((a, b) => a.category.localeCompare(b.category) || a.name.localeCompare(b.name))
    .map((item) => ({
      "Product Name": normalizeInventoryText(item.name),
      Brand: normalizeInventoryText(item.brand),
      Category: normalizeCategory(item.category),
      Size: normalizeInventoryText(item.size),
      Price: Number(item.price.toFixed(2)),
      ...(item.upc ? { UPC: item.upc } : { UPC: "" }),
      ...(item.abv ? { ABV: item.abv } : { ABV: "" }),
      ...(item.origin ? { Origin: item.origin } : { Origin: "" }),
      ...(item.description ? { Description: item.description } : { Description: "" }),
    }));

  const worksheet = XLSX.utils.json_to_sheet(rows);
  worksheet["!cols"] = [
    { wch: 42 },
    { wch: 22 },
    { wch: 12 },
    { wch: 16 },
    { wch: 10 },
    { wch: 16 },
    { wch: 12 },
    { wch: 20 },
    { wch: 48 },
  ];

  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, worksheet, "Cooler Door");
  const out = XLSX.write(workbook, { bookType: "xlsx", type: "array" }) as ArrayBuffer;
  return new Blob([out], {
    type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  });
}

let cachedCatalogPromise: Promise<InventoryCatalog> | null = null;

export function loadCoolerDoorInventory(forceReload = false): Promise<InventoryCatalog> {
  if (!cachedCatalogPromise || forceReload) {
    cachedCatalogPromise = fetch(INVENTORY_FILE_URL, { cache: "no-cache" })
      .then(async (response) => {
        if (!response.ok) {
          throw new Error(`Inventory spreadsheet HTTP ${response.status}`);
        }
        const buffer = await response.arrayBuffer();
        const catalog = parseInventoryWorkbook(buffer, "cooler-door-inventory.xlsx");
        if (!catalog.items.length) {
          throw new Error("Inventory spreadsheet did not contain valid product rows.");
        }
        return catalog;
      })
      .catch((error) => {
        cachedCatalogPromise = null;
        throw error;
      });
  }
  return cachedCatalogPromise;
}
