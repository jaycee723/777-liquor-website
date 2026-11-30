import {
  CanonicalItem,
  Hi5Status,
  InventoryFacets,
  InventorySummaryCounts,
  ItemFlag,
  ItemVerificationIssue,
  ItemsQueryParams,
  ItemsResponse,
  SortDirection,
  SortField,
} from '../types/inventory';

export const ALCOHOL_CATEGORIES = new Set(['Beer', 'RTD', 'Spirits', 'Wine']);

const NON_ALCOHOL_KEYWORDS = [
  'non-alcoholic',
  'non alcoholic',
  'alcohol-free',
  'alcohol free',
  'zero proof',
  '0.0%',
  'na beer',
  'na ipa',
  'na lager',
  'mocktail',
  'sparkling water',
  'mineral water',
  'spring water',
  'coconut water',
  'aloha maid',
  'hawaiian sun',
  'ito en',
  'iced tea',
  'green tea',
  'energy drink',
  'soda',
  'cola',
  'ginger ale',
  'tonic water',
  'club soda',
  'juice',
  'nectar',
  'lemonade',
  'coffee',
  'espresso',
  'snack',
  'chips',
  'cookie',
  'candy',
  'jerky',
  'macadamia',
  'chocolate',
  'ice bag',
  'cups',
  'lighter',
  'gift',
  'merch',
  'souvenir',
];

const NON_ALCOHOL_CATEGORY_SET = new Set([
  'non-alcoholic',
  'beverages',
  'drinks',
  'drinks & mixers',
  'mixers',
  'grocery',
  'snacks',
  'snacks & grocery',
  'food',
  'gift',
  'merchandise',
  'tobacco',
  'sundries',
]);

/**
 * Determines whether a catalog item is an alcoholic beverage (Beer, RTD, Spirits, Wine)
 * vs. Non-Alcoholic / Grocery / Gift. Explicitly guards zero-proof / NA beers as non-alcohol.
 */
export function isAlcoholItem(
  item: Pick<CanonicalItem, 'category' | 'subcategory' | 'normalized_name' | 'name'>
): boolean {
  const cat = (item.category || '').trim().toLowerCase();
  const sub = (item.subcategory || '').trim().toLowerCase();
  const title = (item.normalized_name || item.name || '').trim().toLowerCase();

  if (
    title.includes('non-alcoholic') ||
    title.includes('non alcoholic') ||
    title.includes('alcohol-free') ||
    title.includes('alcohol free') ||
    title.includes('zero proof') ||
    title.includes('0.0%') ||
    /\bna\s+(?:beer|ipa|lager|ale|cider)\b/.test(title) ||
    sub.includes('na craft') ||
    sub.includes('non-alcoholic')
  ) {
    return false;
  }

  if (NON_ALCOHOL_CATEGORY_SET.has(cat)) {
    return false;
  }

  if (ALCOHOL_CATEGORIES.has(item.category)) {
    return true;
  }

  if (
    cat.includes('beer') ||
    cat.includes('rtd') ||
    cat.includes('seltzer') ||
    cat.includes('spirit') ||
    cat.includes('liquor') ||
    cat.includes('wine') ||
    cat.includes('champagne') ||
    cat.includes('sake') ||
    cat.includes('soju') ||
    cat.includes('cider')
  ) {
    return true;
  }

  // Fallback keyword inspection for Uncategorized items
  if (!cat || cat === 'uncategorized') {
    if (NON_ALCOHOL_KEYWORDS.some((kw) => title.includes(kw))) {
      return false;
    }
    if (
      /\b(?:ipa|lager|pilsner|ale|stout|porter|beer|cider|seltzer|vodka|whiskey|whisky|bourbon|scotch|tequila|mezcal|rum|gin|cognac|brandy|liqueur|soju|sake|wine|cabernet|merlot|chardonnay|sauvignon|pinot|prosecco|champagne|high noon|cutwater|white claw|surfside|truly|modelo|heineken|corona|asahi|sapporo|kirin)\b/.test(
        title
      )
    ) {
      return true;
    }
  }

  return false;
}

/**
 * Standardizes messy Clover/import category names into canonical 777 Liquor categories:
 * Beer, RTD, Spirits, Wine, Non-Alcoholic, Grocery, Gift.
 */
export function standardizeCategory(
  rawCategory: string,
  rawSubcategory: string,
  name: string
): { category: string; subcategory: string } {
  const cat = rawCategory.trim().toLowerCase();
  const sub = rawSubcategory.trim().toLowerCase();
  const title = name.trim().toLowerCase();
  const cleanSub = rawSubcategory.trim() ? normalizeItemName(rawSubcategory) : '';

  // 1. Guard Non-Alcoholic & NA Beer first so "Non-Alcoholic IPA" is never misclassified as Beer
  if (
    cat === 'non-alcoholic' ||
    cat === 'beverages' ||
    cat === 'drinks' ||
    cat === 'drinks & mixers' ||
    cat.includes('non-alc') ||
    cat.includes('soda') ||
    cat.includes('juice') ||
    cat.includes('water') ||
    cat.includes('mixer') ||
    title.includes('non-alcoholic') ||
    title.includes('non alcoholic') ||
    title.includes('alcohol-free') ||
    title.includes('zero proof') ||
    title.includes('0.0%') ||
    /\bna\s+(?:beer|ipa|lager|ale)\b/.test(title) ||
    sub.includes('na craft')
  ) {
    return { category: 'Non-Alcoholic', subcategory: cleanSub || 'Beverage' };
  }

  // 2. Grocery / Snacks / Gift
  if (
    cat === 'grocery' ||
    cat.includes('snack') ||
    cat.includes('food') ||
    cat.includes('candy') ||
    /\b(?:chips|jerky|saimin|crackers|peanuts|macadamia|candy|ice bag)\b/.test(title)
  ) {
    return { category: 'Grocery', subcategory: cleanSub || 'Snacks' };
  }

  if (
    cat === 'gift' ||
    cat.includes('merch') ||
    cat.includes('souvenir') ||
    /\b(?:gift box|gift basket|souvenir|shortbread|cookie tin|t-shirt|hat)\b/.test(title)
  ) {
    return { category: 'Gift', subcategory: cleanSub || 'Island Gifts' };
  }

  // 3. RTD / Canned Cocktails / Hard Seltzers
  if (
    cat === 'rtd' ||
    cat.includes('rtd') ||
    cat.includes('ready to drink') ||
    cat.includes('seltzer') ||
    cat.includes('canned cocktail') ||
    sub.includes('canned cocktail') ||
    sub.includes('seltzer') ||
    /\b(?:high noon|cutwater|white claw|surfside|truly|topo chico hard|sun cruiser|nutrl|beatbox|buzzballz)\b/.test(
      title
    )
  ) {
    return { category: 'RTD', subcategory: cleanSub || 'Canned Cocktail' };
  }

  // 4. Beer & Cider
  if (
    cat === 'beer' ||
    cat.includes('beer') ||
    cat.includes('ale') ||
    cat.includes('lager') ||
    cat.includes('ipa') ||
    cat.includes('cider') ||
    /\b(?:ipa|lager|pilsner|golden ale|amber ale|pale ale|wheat beer|stout|porter|hard cider|heineken|corona|modelo|michelob|bud light|coors|miller|asahi|sapporo|kirin|kona big wave|longboard|bikini blonde|maui brewing|stella artois|guinness)\b/.test(
      title
    )
  ) {
    return { category: 'Beer', subcategory: cleanSub || 'Beer' };
  }

  // 5. Spirits / Liquor
  if (
    cat === 'spirits' ||
    cat.includes('spirit') ||
    cat.includes('liquor') ||
    cat.includes('vodka') ||
    cat.includes('whisky') ||
    cat.includes('whiskey') ||
    cat.includes('bourbon') ||
    cat.includes('tequila') ||
    cat.includes('rum') ||
    cat.includes('gin') ||
    cat.includes('cognac') ||
    cat.includes('soju') ||
    /\b(?:vodka|whiskey|whisky|bourbon|scotch|rye|tequila|mezcal|rum|gin|cognac|brandy|liqueur|soju|jinro|chum churum|hennessy|tito's|titos|grey goose|absolut|smirnoff|jameson|jack daniel|maker's mark|patron|casamigos|don julio|bacardi|captain morgan|crown royal|suntory|hibiki|yamazaki|nikka|kohana)\b/.test(
      title
    )
  ) {
    return { category: 'Spirits', subcategory: cleanSub || 'Spirits' };
  }

  // 6. Wine / Champagne / Sake
  if (
    cat === 'wine' ||
    cat.includes('wine') ||
    cat.includes('champagne') ||
    cat.includes('prosecco') ||
    cat.includes('sake') ||
    /\b(?:wine|cabernet|merlot|pinot noir|pinot grigio|chardonnay|sauvignon blanc|ros[eé]|riesling|moscato|malbec|zinfandel|prosecco|champagne|brut|sake|junmai|daiginjo|veuve|moet|josh cellars|kim crawford|meiomi|la marca)\b/.test(
      title
    )
  ) {
    return { category: 'Wine', subcategory: cleanSub || 'Wine' };
  }

  // 7. Non-alcoholic beverage fallback by item title
  if (
    /\b(?:aloha maid|hawaiian sun|ito en|coca-cola|coke|pepsi|sprite|fanta|red bull|monster|gatorade|powerade|ginger beer|tonic|club soda|lemonade|juice|tea|water|coffee)\b/.test(
      title
    )
  ) {
    return { category: 'Non-Alcoholic', subcategory: cleanSub || 'Beverage' };
  }

  return {
    category: rawCategory.trim() ? normalizeItemName(rawCategory) : 'Uncategorized',
    subcategory: cleanSub || 'General',
  };
}

/**
 * Normalizes unit size string to store standard ("12oz", "11.5oz", "750mL", "1 L", "1.75 L"),
 * extracting from item name if unit_size is currently blank.
 */
export function normalizeUnitSize(rawSize: string, name: string): string {
  const source = rawSize.trim() || name;
  const match = source.match(/\b(\d+(?:\.\d+)?)\s*(oz|ml|liters?|ltr|l|g|lb)\b/i);
  if (match) {
    const num = match[1];
    const unit = match[2].toLowerCase();
    if (unit === 'l' || unit === 'ltr' || unit.startsWith('liter')) return `${num} L`;
    if (unit === 'ml') return `${num}mL`;
    return `${num}${unit}`;
  }
  return rawSize.trim();
}

/**
 * Deterministically infers sell_pack_qty and packs_per_case from product name, unit size, and category.
 * Returns null for fields that cannot be confidently determined.
 */
export function inferPackAndCaseConfig(
  name: string,
  unitSize: string,
  category: string
): { sell_pack_qty: number | null; packs_per_case: number | null } {
  const combined = `${name} ${unitSize}`.toLowerCase();
  const cat = category.trim().toLowerCase();

  const packMatch = combined.match(/\b(\d+)\s*(?:pk|pack)\b/i);
  if (packMatch) {
    const packQty = Number(packMatch[1]);
    if (Number.isFinite(packQty) && packQty > 0) {
      let packsPerCase: number | null = null;
      if (packQty === 4) packsPerCase = 6;
      else if (packQty === 6) packsPerCase = 4;
      else if (packQty === 8) packsPerCase = 3;
      else if (packQty === 12) packsPerCase = 2;
      else if (packQty === 15 || packQty === 18 || packQty === 24 || packQty === 30) packsPerCase = 1;
      return { sell_pack_qty: packQty, packs_per_case: packsPerCase };
    }
  }

  if (/\b1\.75\s*l\b/i.test(combined)) {
    return { sell_pack_qty: 1, packs_per_case: 6 };
  }
  if (/\b(?:750\s*ml|1\s*l|700\s*ml|720\s*ml)\b/i.test(combined)) {
    return { sell_pack_qty: 1, packs_per_case: 12 };
  }
  if (/\b(?:375\s*ml|300\s*ml|360\s*ml|200\s*ml|187\s*ml)\b/i.test(combined)) {
    return { sell_pack_qty: 1, packs_per_case: 24 };
  }
  if (/\b(?:11(?:\.5)?|12|16|19\.2|22|24|25)\s*oz\b/i.test(combined)) {
    const isTallSingle = /\b(?:19\.2|22|24|25)\s*oz\b/i.test(combined);
    return {
      sell_pack_qty: 1,
      packs_per_case: isTallSingle ? 12 : 24,
    };
  }
  if (cat === 'spirits' || cat === 'wine') {
    return { sell_pack_qty: 1, packs_per_case: 12 };
  }

  return { sell_pack_qty: null, packs_per_case: null };
}

const PRESERVED_ACRONYMS = new Set([
  'IPA',
  'RTD',
  'UPC',
  'SKU',
  'V.S',
  'V.S.O.P',
  'XO',
  'NA',
  'N/A',
  'HI-5',
  'ABV',
  'CBD',
  'THC',
  'USA',
  'HI',
  'NO.',
  'VS',
  'VSOP',
]);

/**
 * Normalizes inventory item names to the store's preferred Title Case and unit conventions:
 * e.g. "example of the capitalization rules that i prefer to use 11oz 1 l"
 *   -> "Example Of The Capitalization Rules That I Prefer To Use 11oz 1 L"
 */
export function normalizeItemName(raw: string): string {
  const collapsed = raw.trim().replace(/\s+/g, ' ');
  if (!collapsed) return '';

  // Normalize unit spacing first so units are parsed consistently:
  // - oz: "11 oz" / "11OZ" -> "11oz"
  // - mL: "750 ml" / "750ML" -> "750mL"
  // - L:  "1l" / "1.75 l" / "1 liter" -> "1 L" / "1.75 L"
  // - pk: "6 pk" / "12 pack" -> "6pk" / "12pk"
  const preNormalized = collapsed
    .replace(/\b(\d+(?:\.\d+)?)\s*oz\b/gi, '$1oz')
    .replace(/\b(\d+(?:\.\d+)?)\s*ml\b/gi, '$1mL')
    .replace(/\b(\d+(?:\.\d+)?)\s*(?:liters?|ltr|l)\b/gi, '$1 L')
    .replace(/\b(\d+)\s*(?:packs?|pk)\b/gi, '$1pk');

  const tokens = preNormalized.split(' ');
  const normalizedTokens = tokens.map((token, idx) => {
    if (!token) return token;

    // Keep normalized measurement tokens exact
    if (/^\d+(?:\.\d+)?oz$/.test(token)) return token;
    if (/^\d+(?:\.\d+)?mL$/.test(token)) return token;
    if (/^\d+pk$/.test(token)) return token;
    if (token === 'L' && idx > 0 && /^\d+(?:\.\d+)?$/.test(tokens[idx - 1])) {
      return 'L';
    }
    if (/^\d+(?:\.\d+)?$/.test(token)) return token;

    const upper = token.toUpperCase();
    if (PRESERVED_ACRONYMS.has(upper)) {
      return upper;
    }

    // Handle hyphenated words cleanly (e.g. "alcohol-free" -> "Alcohol-Free")
    return token
      .split('-')
      .map((segment) => {
        if (!segment) return segment;
        const segUpper = segment.toUpperCase();
        if (PRESERVED_ACRONYMS.has(segUpper)) return segUpper;

        // Preserve apostrophe casing like "Tito's" or "Young's"
        const lower = segment.toLowerCase();
        return lower.charAt(0).toUpperCase() + lower.slice(1);
      })
      .join('-');
  });

  return normalizedTokens.join(' ');
}

/**
 * Hawaii HI-5 deposit ($0.06/container) rules:
 * - Applies to Beer, Non-Alcohol Beverages, and malt-based RTDs ("Yes")
 * - Spirits and Wine are exempt ("No")
 * - Ambiguous RTDs / spirit-based canned cocktails / mixers require verification ("Confirm")
 */
export function determineHi5Eligibility(
  category: string,
  subcategory: string,
  name: string
): Hi5Status {
  const cat = category.trim().toLowerCase();
  const sub = subcategory.trim().toLowerCase();
  const title = name.trim().toLowerCase();

  if (cat === 'spirits' || cat === 'wine' || cat === 'grocery' || cat === 'gift') {
    return 'No';
  }

  if (
    cat === 'rtd' ||
    sub.includes('canned cocktail') ||
    sub.includes('spirit-based') ||
    title.includes('high noon') ||
    title.includes('cutwater') ||
    title.includes('surfside')
  ) {
    return 'Confirm';
  }

  if (
    cat === 'beer' ||
    cat === 'non-alcoholic' ||
    cat === 'beverages' ||
    sub.includes('lager') ||
    sub.includes('ipa') ||
    sub.includes('ale') ||
    sub.includes('seltzer') ||
    sub.includes('juice') ||
    sub.includes('tea') ||
    sub.includes('soda')
  ) {
    return 'Yes';
  }

  return 'Confirm';
}

/**
 * Recomputes deterministic operational flags from the item's canonical fields.
 * Preserves manual REVIEW flag unless explicitly cleared.
 */
export function recomputeItemFlags(
  item: CanonicalItem,
  options?: { preserveReview?: boolean }
): ItemFlag[] {
  const preserveReview = options?.preserveReview ?? true;
  const nextFlags = new Set<ItemFlag>();

  if (item.cost === null || item.cost <= 0) {
    nextFlags.add('NO_COST');
  }

  if (
    item.sell_pack_qty === null ||
    item.sell_pack_qty <= 0 ||
    item.packs_per_case === null ||
    item.packs_per_case <= 0
  ) {
    nextFlags.add('NEED_PACK_CONFIG');
  }

  if (item.suggested_price !== null && item.suggested_price < item.price) {
    nextFlags.add('PRICE_DROP');
  }

  if (item.hi5_eligible === 'Confirm') {
    nextFlags.add('HI5_CONFIRM');
  }

  if (preserveReview && item.flags.includes('REVIEW')) {
    nextFlags.add('REVIEW');
  }

  return Array.from(nextFlags);
}

/**
 * Applies all preset 777 store normalization rules to a single item:
 * - Store Title Case + 11oz / 750mL / 1 L / 6pk formatting
 * - Canonical Alcohol / Non-Alcohol category & subcategory standardization
 * - Brand Title Case cleanup & UPC whitespace cleanup
 * - Deterministic pack/case configuration inference (when missing)
 * - Hawaii HI-5 deposit eligibility rule application
 * - Deterministic flag recomputation (never invents wholesale cost or shelf price)
 */
export function normalizeCanonicalItem(item: CanonicalItem): {
  item: CanonicalItem;
  changed: boolean;
  changes: {
    name: boolean;
    category: boolean;
    pack: boolean;
    hi5: boolean;
    upc: boolean;
  };
} {
  const nextNormalizedName = normalizeItemName(item.normalized_name || item.name);
  const nextBrand = item.brand.trim()
    ? normalizeItemName(item.brand)
    : nextNormalizedName.split(/\s+/).slice(0, 2).join(' ');
  const { category: nextCategory, subcategory: nextSubcategory } = standardizeCategory(
    item.category,
    item.subcategory,
    nextNormalizedName
  );
  const nextUnitSize = normalizeUnitSize(item.unit_size, nextNormalizedName);
  const inferredPack = inferPackAndCaseConfig(nextNormalizedName, nextUnitSize, nextCategory);
  const nextSellPack = item.sell_pack_qty ?? inferredPack.sell_pack_qty;
  const nextPacksPerCase = item.packs_per_case ?? inferredPack.packs_per_case;
  const nextUpc = (item.upc || '').replace(/\s+/g, '').trim();
  const nextHi5 = determineHi5Eligibility(nextCategory, nextSubcategory, nextNormalizedName);

  const nameChanged =
    nextNormalizedName !== item.normalized_name ||
    nextBrand !== item.brand ||
    nextUnitSize !== item.unit_size;
  const categoryChanged =
    nextCategory !== item.category || nextSubcategory !== item.subcategory;
  const packChanged =
    nextSellPack !== item.sell_pack_qty || nextPacksPerCase !== item.packs_per_case;
  const hi5Changed = nextHi5 !== item.hi5_eligible;
  const upcChanged = nextUpc !== item.upc;

  const candidate: CanonicalItem = {
    ...item,
    normalized_name: nextNormalizedName,
    brand: nextBrand,
    category: nextCategory,
    subcategory: nextSubcategory,
    unit_size: nextUnitSize,
    sell_pack_qty: nextSellPack,
    packs_per_case: nextPacksPerCase,
    upc: nextUpc,
    hi5_eligible: nextHi5,
  };

  const hadOnlyNameReview =
    item.flags.includes('REVIEW') &&
    item.name !== nextNormalizedName &&
    nextCategory !== 'Uncategorized';

  candidate.flags = recomputeItemFlags(candidate, {
    preserveReview: item.flags.includes('REVIEW') && !hadOnlyNameReview,
  });

  const flagsChanged =
    candidate.flags.length !== item.flags.length ||
    candidate.flags.some((f, idx) => item.flags[idx] !== f);

  const changed =
    nameChanged || categoryChanged || packChanged || hi5Changed || upcChanged || flagsChanged;

  return {
    item: candidate,
    changed,
    changes: {
      name: nameChanged,
      category: categoryChanged,
      pack: packChanged,
      hi5: hi5Changed,
      upc: upcChanged,
    },
  };
}

/**
 * Audits a single catalog item for unverified information or operational issues
 * that staff need to inspect or fix before publishing or exporting.
 */
export function evaluateItemVerificationIssues(item: CanonicalItem): ItemVerificationIssue[] {
  const issues: ItemVerificationIssue[] = [];

  if (!Number.isFinite(item.price) || item.price <= 0) {
    issues.push({
      code: 'MISSING_PRICE',
      label: 'Missing Shelf Price',
      detail: 'Shelf price is $0.00 or empty.',
      severity: 'critical',
      autoFixable: false,
    });
  }

  if (item.cost === null || item.cost <= 0) {
    issues.push({
      code: 'MISSING_COST',
      label: 'Missing Vendor Cost',
      detail: 'No wholesale unit cost recorded (never invented automatically).',
      severity: 'critical',
      autoFixable: false,
    });
  } else if (item.price > 0 && item.price <= item.cost) {
    issues.push({
      code: 'BELOW_COST',
      label: 'Price At/Below Cost',
      detail: `Shelf $${item.price.toFixed(2)} vs cost $${item.cost.toFixed(2)}.`,
      severity: 'critical',
      autoFixable: false,
    });
  }

  const expectedName = normalizeItemName(item.normalized_name || item.name);
  if (
    expectedName !== item.normalized_name ||
    (item.name && item.name.trim() !== expectedName)
  ) {
    issues.push({
      code: 'UNNORMALIZED_NAME',
      label: 'Name Needs Normalization',
      detail: `Format to "${expectedName}".`,
      severity: 'warning',
      autoFixable: true,
    });
  }

  if (!item.category || item.category === 'Uncategorized') {
    issues.push({
      code: 'UNCATEGORIZED',
      label: 'Uncategorized SKU',
      detail: 'Assign Alcohol (Beer/RTD/Spirits/Wine) or Non-Alcoholic category.',
      severity: 'critical',
      autoFixable: true,
    });
  }

  if (
    item.sell_pack_qty === null ||
    item.sell_pack_qty <= 0 ||
    item.packs_per_case === null ||
    item.packs_per_case <= 0
  ) {
    issues.push({
      code: 'MISSING_PACK_CONFIG',
      label: 'Missing Pack / Case Config',
      detail: 'Set Sell Pack Qty and Packs Per Case for receiving & margin accuracy.',
      severity: 'warning',
      autoFixable: true,
    });
  }

  if (item.hi5_eligible === 'Confirm') {
    issues.push({
      code: 'HI5_UNVERIFIED',
      label: 'Confirm HI-5 Deposit',
      detail: 'Verify whether $0.06 Hawaii HI-5 container deposit applies.',
      severity: 'warning',
      autoFixable: false,
    });
  }

  if (!item.upc || item.upc.trim().length < 6) {
    issues.push({
      code: 'MISSING_UPC',
      label: 'Missing UPC Barcode',
      detail: 'Scan barcode or run online UPC lookup.',
      severity: 'warning',
      autoFixable: false,
    });
  }

  if (!item.vendor || !item.vendor.trim()) {
    issues.push({
      code: 'MISSING_VENDOR',
      label: 'No Vendor Assigned',
      detail: 'Assign Hawaii distributor/supplier.',
      severity: 'info',
      autoFixable: false,
    });
  }

  if (!item.logo_url && !item.image_url) {
    issues.push({
      code: 'MISSING_MEDIA',
      label: 'Missing Logo / Photo',
      detail: 'Run online enrichment to fetch brand icon and product image.',
      severity: 'info',
      autoFixable: false,
    });
  }

  if (item.flags.includes('REVIEW')) {
    issues.push({
      code: 'FLAGGED_REVIEW',
      label: 'Manual Review Flag',
      detail: 'Marked for staff verification before clearing.',
      severity: 'warning',
      autoFixable: false,
    });
  }

  return issues;
}

/**
 * Returns gross margin percentage (0-100), or null if cost is missing/invalid.
 * Never invents a margin when cost is missing.
 */
export function calculateMarginPercent(
  price: number,
  cost: number | null
): number | null {
  if (cost === null || cost <= 0 || price <= 0) {
    return null;
  }
  return Math.round(((price - cost) / price) * 1000) / 10;
}

/**
 * Deterministic 2-letter initials fallback when logo_url is null or fails to load.
 */
export function getBrandInitials(brand: string, fallbackName: string): string {
  const source = (brand || fallbackName || '77').trim();
  const words = source.split(/\s+/).filter(Boolean);
  if (words.length >= 2) {
    return (words[0][0] + words[1][0]).toUpperCase();
  }
  return source.slice(0, 2).toUpperCase();
}

export function validateNumericPatch(
  field: 'price' | 'cost' | 'quantity',
  rawValue: string
): { valid: true; value: number | null } | { valid: false; error: string } {
  const trimmed = rawValue.trim();

  if (trimmed === '') {
    if (field === 'cost') {
      return { valid: true, value: null };
    }
    return {
      valid: false,
      error: field === 'price' ? 'Price is required.' : 'Quantity is required.',
    };
  }

  const parsed = Number(trimmed);
  if (!Number.isFinite(parsed)) {
    return { valid: false, error: 'Enter a valid number.' };
  }

  if (field === 'quantity') {
    if (!Number.isInteger(parsed) || parsed < 0) {
      return { valid: false, error: 'Quantity must be a whole number 0 or higher.' };
    }
    return { valid: true, value: parsed };
  }

  if (field === 'price' && parsed <= 0) {
    return { valid: false, error: 'Price must be greater than $0.00.' };
  }

  if (field === 'cost' && parsed < 0) {
    return { valid: false, error: 'Cost cannot be negative.' };
  }

  return { valid: true, value: Math.round(parsed * 100) / 100 };
}

export function computeFacetsAndSummary(allItems: CanonicalItem[]): {
  facets: InventoryFacets;
  summary: InventorySummaryCounts;
} {
  const categories = Array.from(new Set(allItems.map((i) => i.category).filter(Boolean))).sort();
  const vendors = Array.from(
    new Set(allItems.map((i) => i.vendor).filter((v): v is string => Boolean(v)))
  ).sort();
  const brands = Array.from(new Set(allItems.map((i) => i.brand).filter(Boolean))).sort();

  let alcoholCount = 0;
  let nonAlcoholCount = 0;
  let missingCostCount = 0;
  let flaggedCount = 0;
  let hi5ConfirmCount = 0;
  let missingLogoCount = 0;
  let unverifiedCount = 0;

  for (const item of allItems) {
    if (isAlcoholItem(item)) alcoholCount += 1;
    else nonAlcoholCount += 1;

    if (item.cost === null) missingCostCount += 1;
    if (item.flags.length > 0) flaggedCount += 1;
    if (item.hi5_eligible === 'Confirm') hi5ConfirmCount += 1;
    if (!item.logo_url) missingLogoCount += 1;
    if (evaluateItemVerificationIssues(item).length > 0) unverifiedCount += 1;
  }

  const summary: InventorySummaryCounts = {
    totalItems: allItems.length,
    alcoholCount,
    nonAlcoholCount,
    missingCostCount,
    flaggedCount,
    hi5ConfirmCount,
    missingLogoCount,
    unverifiedCount,
  };

  return {
    facets: { categories, vendors, brands },
    summary,
  };
}

export function filterAndSortItems(
  allItems: CanonicalItem[],
  query: ItemsQueryParams
): ItemsResponse {
  const { facets, summary } = computeFacetsAndSummary(allItems);

  const searchLower = (query.search ?? '').trim().toLowerCase();
  const filtered = allItems.filter((item) => {
    if (query.alcoholFilter === 'alcohol' && !isAlcoholItem(item)) return false;
    if (query.alcoholFilter === 'non_alcohol' && isAlcoholItem(item)) return false;

    if (searchLower) {
      const haystack = [
        item.name,
        item.normalized_name,
        item.brand,
        item.upc,
        item.clover_id,
        item.vendor ?? '',
        item.category,
        item.subcategory,
      ]
        .join(' ')
        .toLowerCase();
      if (!haystack.includes(searchLower)) return false;
    }

    if (query.category && item.category !== query.category) return false;
    if (query.vendor) {
      if (query.vendor === '__MISSING__') {
        if (item.vendor !== null && item.vendor !== '') return false;
      } else if (item.vendor !== query.vendor) {
        return false;
      }
    }
    if (query.brand && item.brand !== query.brand) return false;

    if (query.hasCost === 'yes' && item.cost === null) return false;
    if (query.hasCost === 'no' && item.cost !== null) return false;

    if (query.hasLogo === 'yes' && !item.logo_url) return false;
    if (query.hasLogo === 'no' && Boolean(item.logo_url)) return false;

    if (query.flag === 'ANY_FLAG') {
      if (item.flags.length === 0) return false;
    } else if (query.flag) {
      if (!item.flags.includes(query.flag)) return false;
    }

    return true;
  });

  const [sortField, sortDir] = (query.sort ?? 'normalized_name:asc').split(':') as [
    SortField,
    SortDirection,
  ];
  const dirMultiplier = sortDir === 'desc' ? -1 : 1;

  const sorted = [...filtered].sort((a, b) => {
    if (sortField === 'alcohol_group') {
      const groupA = isAlcoholItem(a) ? 0 : 1;
      const groupB = isAlcoholItem(b) ? 0 : 1;
      if (groupA !== groupB) return (groupA - groupB) * dirMultiplier;
      const catCmp = a.category.localeCompare(b.category, undefined, { sensitivity: 'base' });
      if (catCmp !== 0) return catCmp;
      return a.normalized_name.localeCompare(b.normalized_name, undefined, { sensitivity: 'base' });
    }

    const valA = a[sortField];
    const valB = b[sortField];

    // Push nulls to the bottom regardless of sort direction
    if (valA === null && valB === null) return a.clover_id.localeCompare(b.clover_id);
    if (valA === null) return 1;
    if (valB === null) return -1;

    if (typeof valA === 'number' && typeof valB === 'number') {
      if (valA !== valB) return (valA - valB) * dirMultiplier;
      return a.normalized_name.localeCompare(b.normalized_name);
    }

    const cmp = String(valA).localeCompare(String(valB), undefined, { sensitivity: 'base' });
    if (cmp !== 0) return cmp * dirMultiplier;
    return a.clover_id.localeCompare(b.clover_id);
  });

  const pageSize = Math.max(1, query.pageSize ?? 15);
  const total = sorted.length;
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const page = Math.min(Math.max(1, query.page ?? 1), totalPages);
  const startIndex = (page - 1) * pageSize;

  return {
    items: sorted.slice(startIndex, startIndex + pageSize),
    total,
    page,
    pageSize,
    totalPages,
    facets,
    summary,
  };
}
