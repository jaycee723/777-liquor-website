import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  RefreshCw,
  Search,
  Sparkles,
  Wand2,
  ArrowLeft,
} from 'lucide-react';
import {
  AlcoholFilter,
  CanonicalItem,
  Hi5Status,
  ItemVerificationIssue,
  ItemVerificationIssueCode,
  PatchItemPayload,
} from '../types/inventory';
import { apiClient } from '../services/apiClient';
import {
  evaluateItemVerificationIssues,
  isAlcoholItem,
  normalizeCanonicalItem,
} from '../utils/inventoryRules';
import { BrandThumbnail } from './BrandThumbnail';
import { InlineNumericCell } from './InlineEditCell';
import { ItemDetailDrawer } from './ItemDetailDrawer';

interface UnverifiedItemsViewProps {
  onToast: (tone: 'success' | 'error', text: string) => void;
  onNavigateInventory: () => void;
  onNavigateEnrichment: () => void;
}

type IssueBucket = 'all' | 'pricing' | 'naming' | 'compliance' | 'metadata';

const CANONICAL_CATEGORIES = [
  'Beer',
  'RTD',
  'Spirits',
  'Wine',
  'Non-Alcoholic',
  'Grocery',
  'Gift',
  'Uncategorized',
];

const ISSUE_LABELS: Record<ItemVerificationIssueCode, string> = {
  MISSING_COST: 'Missing Cost',
  MISSING_PRICE: 'Missing / $0 Price',
  BELOW_COST: 'Price Below Cost',
  UNNORMALIZED_NAME: 'Name Formatting',
  UNCATEGORIZED: 'Uncategorized',
  MISSING_PACK_CONFIG: 'Missing Pack / Case Config',
  MISSING_UPC: 'Missing UPC',
  MISSING_VENDOR: 'Missing Vendor',
  MISSING_MEDIA: 'Missing Brand Logo / Image',
  HI5_UNVERIFIED: 'HI-5 Needs Confirmation',
  FLAGGED_REVIEW: 'Flagged for Review',
};

const PRICING_CODES = new Set<ItemVerificationIssueCode>([
  'MISSING_COST',
  'MISSING_PRICE',
  'BELOW_COST',
]);
const NAMING_CODES = new Set<ItemVerificationIssueCode>(['UNNORMALIZED_NAME', 'UNCATEGORIZED']);
const COMPLIANCE_CODES = new Set<ItemVerificationIssueCode>(['HI5_UNVERIFIED', 'FLAGGED_REVIEW']);
const METADATA_CODES = new Set<ItemVerificationIssueCode>([
  'MISSING_PACK_CONFIG',
  'MISSING_UPC',
  'MISSING_VENDOR',
  'MISSING_MEDIA',
]);

interface AuditedEntry {
  item: CanonicalItem;
  issues: ItemVerificationIssue[];
  hasCritical: boolean;
  hasAutoFix: boolean;
}

export function UnverifiedItemsView({
  onToast,
  onNavigateInventory,
  onNavigateEnrichment,
}: UnverifiedItemsViewProps) {
  const [catalog, setCatalog] = useState<CanonicalItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [bucket, setBucket] = useState<IssueBucket>('all');
  const [issueCodeFilter, setIssueCodeFilter] = useState<ItemVerificationIssueCode | ''>('');
  const [alcoholFilter, setAlcoholFilter] = useState<AlcoholFilter>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());

  const [normalizingAll, setNormalizingAll] = useState(false);
  const [verifyingBulk, setVerifyingBulk] = useState(false);
  const [busyRowId, setBusyRowId] = useState<string | null>(null);
  const [enrichingRowId, setEnrichingRowId] = useState<string | null>(null);
  const [activeItem, setActiveItem] = useState<CanonicalItem | null>(null);

  const loadCatalog = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const all = await apiClient.getAllItemsForMatching();
      setCatalog(all);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load inventory items for audit.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadCatalog();
  }, [loadCatalog]);

  const auditedAll = useMemo<AuditedEntry[]>(() => {
    const rows: AuditedEntry[] = [];
    for (const item of catalog) {
      const issues = evaluateItemVerificationIssues(item);
      if (issues.length === 0) continue;
      rows.push({
        item,
        issues,
        hasCritical: issues.some((i) => i.severity === 'critical'),
        hasAutoFix: issues.some((i) => i.autoFixable),
      });
    }
    rows.sort((a, b) => {
      if (a.hasCritical !== b.hasCritical) return a.hasCritical ? -1 : 1;
      if (b.issues.length !== a.issues.length) return b.issues.length - a.issues.length;
      return a.item.normalized_name.localeCompare(b.item.normalized_name);
    });
    return rows;
  }, [catalog]);

  const counts = useMemo(() => {
    let pricing = 0;
    let naming = 0;
    let compliance = 0;
    let metadata = 0;

    for (const entry of auditedAll) {
      if (entry.issues.some((i) => PRICING_CODES.has(i.code))) pricing += 1;
      if (entry.issues.some((i) => NAMING_CODES.has(i.code))) naming += 1;
      if (entry.issues.some((i) => COMPLIANCE_CODES.has(i.code))) compliance += 1;
      if (entry.issues.some((i) => METADATA_CODES.has(i.code))) metadata += 1;
    }

    return {
      all: auditedAll.length,
      pricing,
      naming,
      compliance,
      metadata,
    };
  }, [auditedAll]);

  const filteredEntries = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return auditedAll.filter(({ item, issues }) => {
      if (bucket === 'pricing' && !issues.some((i) => PRICING_CODES.has(i.code))) return false;
      if (bucket === 'naming' && !issues.some((i) => NAMING_CODES.has(i.code))) return false;
      if (bucket === 'compliance' && !issues.some((i) => COMPLIANCE_CODES.has(i.code))) {
        return false;
      }
      if (bucket === 'metadata' && !issues.some((i) => METADATA_CODES.has(i.code))) return false;

      if (issueCodeFilter && !issues.some((i) => i.code === issueCodeFilter)) return false;

      if (alcoholFilter === 'alcohol' && !isAlcoholItem(item)) return false;
      if (alcoholFilter === 'non_alcohol' && isAlcoholItem(item)) return false;

      if (q) {
        const hay = `${item.normalized_name} ${item.name} ${item.brand} ${item.upc} ${item.category} ${item.vendor ?? ''} ${item.clover_id}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [auditedAll, bucket, issueCodeFilter, alcoholFilter, searchQuery]);

  const facets = useMemo(() => {
    const vendorSet = new Set<string>();
    const catSet = new Set<string>(CANONICAL_CATEGORIES);
    for (const item of catalog) {
      if (item.vendor) vendorSet.add(item.vendor);
      if (item.category) catSet.add(item.category);
    }
    return {
      vendors: Array.from(vendorSet).sort(),
      categories: Array.from(catSet).sort(),
    };
  }, [catalog]);

  const handlePatchItem = async (cloverId: string, patch: PatchItemPayload) => {
    const updated = await apiClient.patchItem(cloverId, patch);
    setCatalog((prev) => prev.map((row) => (row.clover_id === cloverId ? updated : row)));
    if (activeItem?.clover_id === cloverId) {
      setActiveItem(updated);
    }
    onToast('success', `Updated ${updated.normalized_name}`);
  };

  const handleAutoFixRow = async (item: CanonicalItem) => {
    setBusyRowId(item.clover_id);
    try {
      const { item: normalized, changed } = normalizeCanonicalItem(item);
      if (!changed) {
        onToast(
          'error',
          `No automatic rule fixes available for ${item.normalized_name}. Enter missing cost, price, or UPC directly.`
        );
        return;
      }
      const updated = await apiClient.patchItem(item.clover_id, {
        normalized_name: normalized.normalized_name,
        brand: normalized.brand,
        category: normalized.category,
        subcategory: normalized.subcategory,
        upc: normalized.upc,
        unit_size: normalized.unit_size,
        sell_pack_qty: normalized.sell_pack_qty,
        packs_per_case: normalized.packs_per_case,
        hi5_eligible: normalized.hi5_eligible,
        flags: normalized.flags,
      });
      setCatalog((prev) => prev.map((row) => (row.clover_id === item.clover_id ? updated : row)));
      onToast('success', `Applied preset normalization rules to ${updated.normalized_name}.`);
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Unable to auto-fix item.');
    } finally {
      setBusyRowId(null);
    }
  };

  const handleVerifyRow = async (item: CanonicalItem) => {
    setBusyRowId(item.clover_id);
    try {
      const nextFlags = item.flags.filter((f) => f !== 'REVIEW');
      const updated = await apiClient.patchItem(item.clover_id, {
        flags: nextFlags,
        hi5_eligible: item.hi5_eligible === 'Confirm' ? 'No' : item.hi5_eligible,
      });
      setCatalog((prev) => prev.map((row) => (row.clover_id === item.clover_id ? updated : row)));
      setSelectedIds((prev) => {
        const next = new Set(prev);
        next.delete(item.clover_id);
        return next;
      });
      onToast('success', `Marked ${updated.normalized_name} as reviewed.`);
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Unable to verify item.');
    } finally {
      setBusyRowId(null);
    }
  };

  const handleEnrichRowOnline = async (item: CanonicalItem) => {
    setEnrichingRowId(item.clover_id);
    try {
      const response = await apiClient.enrichItem({
        clover_id: item.clover_id,
        lookupTypes: ['upc_lookup', 'logo', 'image', 'gemini_context'],
        item,
      });
      const safePatch: PatchItemPayload = {};
      let appliedCount = 0;

      for (const proposal of response.proposals) {
        // Never overwrite cost automatically from online search without explicit invoice review
        if (proposal.field === 'cost' || proposal.field === 'price') continue;
        if (proposal.proposedValue === null || proposal.proposedValue === '') continue;
        if (proposal.field === 'logo_url' && !item.logo_url && typeof proposal.proposedValue === 'string') {
          safePatch.logo_url = proposal.proposedValue;
          appliedCount += 1;
        } else if (
          proposal.field === 'image_url' &&
          !item.image_url &&
          typeof proposal.proposedValue === 'string'
        ) {
          safePatch.image_url = proposal.proposedValue;
          appliedCount += 1;
        } else if (
          proposal.field === 'brand' &&
          (!item.brand || item.brand === 'Unknown') &&
          typeof proposal.proposedValue === 'string'
        ) {
          safePatch.brand = proposal.proposedValue;
          appliedCount += 1;
        } else if (
          proposal.field === 'unit_size' &&
          !item.unit_size &&
          typeof proposal.proposedValue === 'string'
        ) {
          safePatch.unit_size = proposal.proposedValue;
          appliedCount += 1;
        } else if (
          proposal.field === 'sell_pack_qty' &&
          item.sell_pack_qty === null &&
          typeof proposal.proposedValue === 'number'
        ) {
          safePatch.sell_pack_qty = proposal.proposedValue;
          appliedCount += 1;
        } else if (
          proposal.field === 'packs_per_case' &&
          item.packs_per_case === null &&
          typeof proposal.proposedValue === 'number'
        ) {
          safePatch.packs_per_case = proposal.proposedValue;
          appliedCount += 1;
        } else if (
          proposal.field === 'vendor' &&
          !item.vendor &&
          typeof proposal.proposedValue === 'string'
        ) {
          safePatch.vendor = proposal.proposedValue;
          appliedCount += 1;
        }
      }

      if (appliedCount > 0) {
        const applied = await apiClient.applyEnrichmentUpdates(item, safePatch);
        setCatalog((prev) =>
          prev.map((row) => (row.clover_id === item.clover_id ? applied.item : row))
        );
        onToast(
          'success',
          `Enriched ${applied.item.normalized_name} (${appliedCount} verified metadata field${appliedCount === 1 ? '' : 's'} updated).`
        );
      } else {
        onToast(
          'error',
          `No new unpopulated metadata found online for ${item.normalized_name}. Open Enrichment Queue for manual lookup.`
        );
      }
    } catch (err) {
      onToast(
        'error',
        err instanceof Error ? err.message : 'Online enrichment lookup failed for this SKU.'
      );
    } finally {
      setEnrichingRowId(null);
    }
  };

  const handleAutoNormalizeAll = async () => {
    setNormalizingAll(true);
    try {
      const targetIds =
        selectedIds.size > 0
          ? Array.from(selectedIds)
          : filteredEntries.map((entry) => entry.item.clover_id);
      const res = await apiClient.normalizeCatalog(targetIds.length > 0 ? targetIds : undefined);
      await loadCatalog();
      onToast(
        'success',
        res.updatedCount > 0
          ? `Normalized ${res.updatedCount} of ${res.totalChecked} items (${res.namesNormalized} names/sizes, ${res.categoriesStandardized} categories, ${res.packConfigsUpdated} packs, ${res.hi5Updated} HI-5).`
          : `All ${res.totalChecked} checked items already match preset store rules.`
      );
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Bulk normalization failed.');
    } finally {
      setNormalizingAll(false);
    }
  };

  const handleVerifySelected = async () => {
    if (selectedIds.size === 0) return;
    setVerifyingBulk(true);
    try {
      const res = await apiClient.bulkPatchItems({
        ids: Array.from(selectedIds),
        patch: {},
        clearFlags: ['REVIEW'],
      });
      setSelectedIds(new Set());
      await loadCatalog();
      onToast(
        'success',
        `Cleared REVIEW flag on ${res.updatedCount} item${res.updatedCount === 1 ? '' : 's'}.`
      );
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Bulk verify failed.');
    } finally {
      setVerifyingBulk(false);
    }
  };

  const allVisibleSelected =
    filteredEntries.length > 0 &&
    filteredEntries.every((e) => selectedIds.has(e.item.clover_id));

  const toggleSelectAllVisible = () => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (allVisibleSelected) {
        filteredEntries.forEach((e) => next.delete(e.item.clover_id));
      } else {
        filteredEntries.forEach((e) => next.add(e.item.clover_id));
      }
      return next;
    });
  };

  const toggleRow = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  return (
    <div className="space-y-4">
      {/* Header Row */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <h2 className="text-base font-display font-bold text-slate-900 dark:text-slate-100">
              Unverified &amp; Needs Fix Queue
            </h2>
            <span className="text-xs font-mono tabular-nums text-amber-700 dark:text-amber-400 font-semibold">
              {counts.all} SKU{counts.all === 1 ? '' : 's'}
            </span>
          </div>
          <p className="text-xs text-slate-600 dark:text-slate-400">
            Items missing wholesale cost, $0.00 price, unnormalized naming, unverified HI-5 status, missing UPC, or pack configuration. Fix inline or run preset rules.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => void handleAutoNormalizeAll()}
            disabled={normalizingAll || filteredEntries.length === 0}
            data-testid="needs-fix-normalize-all-btn"
            className="h-9 px-3.5 inline-flex items-center gap-1.5 text-xs font-semibold rounded-md bg-blue-700 hover:bg-blue-800 dark:bg-blue-600 dark:hover:bg-blue-500 text-white disabled:opacity-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Wand2 className="w-3.5 h-3.5" aria-hidden="true" />
            <span>
              {normalizingAll
                ? 'Normalizing…'
                : selectedIds.size > 0
                  ? `Auto-Normalize Selected (${selectedIds.size})`
                  : 'Auto-Normalize All'}
            </span>
          </button>

          {selectedIds.size > 0 && (
            <button
              type="button"
              onClick={() => void handleVerifySelected()}
              disabled={verifyingBulk}
              className="h-9 px-3.5 inline-flex items-center gap-1.5 text-xs font-semibold rounded-md border border-emerald-300 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/50 text-emerald-800 dark:text-emerald-300 hover:bg-emerald-100 dark:hover:bg-emerald-950 transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
            >
              <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
              <span>{verifyingBulk ? 'Verifying…' : `Verify Selected (${selectedIds.size})`}</span>
            </button>
          )}

          <button
            type="button"
            onClick={() => void loadCatalog()}
            disabled={loading}
            className="h-9 px-3 inline-flex items-center gap-1.5 text-xs font-medium rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} aria-hidden="true" />
            <span>Refresh</span>
          </button>

          <button
            type="button"
            onClick={onNavigateInventory}
            className="h-9 px-3 inline-flex items-center gap-1.5 text-xs font-medium rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Back to Inventory</span>
          </button>
        </div>
      </div>

      {/* 5-Column Clickable Issue Breakdown Strip */}
      <div
        className="grid grid-cols-2 sm:grid-cols-5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg divide-y sm:divide-y-0 sm:divide-x divide-slate-200 dark:divide-slate-800"
        aria-label="Verification issue breakdown"
      >
        {(
          [
            {
              id: 'all',
              label: 'All Needs Fix',
              value: counts.all,
              tone: 'text-slate-900 dark:text-slate-100',
            },
            {
              id: 'pricing',
              label: 'Cost / Price',
              value: counts.pricing,
              tone: 'text-red-700 dark:text-red-400',
            },
            {
              id: 'naming',
              label: 'Name / Category',
              value: counts.naming,
              tone: 'text-blue-700 dark:text-blue-400',
            },
            {
              id: 'compliance',
              label: 'HI-5 & Review',
              value: counts.compliance,
              tone: 'text-amber-700 dark:text-amber-400',
            },
            {
              id: 'metadata',
              label: 'UPC / Pack / Media',
              value: counts.metadata,
              tone: 'text-slate-800 dark:text-slate-200',
            },
          ] as const
        ).map((cell, idx) => (
          <button
            key={cell.id}
            type="button"
            onClick={() => {
              setBucket(cell.id);
              setIssueCodeFilter('');
            }}
            className={`px-4 py-3 text-left hover:bg-slate-50 dark:hover:bg-slate-800/70 transition-colors cursor-pointer ${
              idx === 4 ? 'col-span-2 sm:col-span-1' : ''
            } ${bucket === cell.id ? 'bg-slate-50 dark:bg-slate-800/60' : ''}`}
          >
            <span className="block text-xs text-slate-500 dark:text-slate-400">{cell.label}</span>
            <span className={`mt-0.5 block text-lg font-mono tabular-nums font-semibold ${cell.tone}`}>
              {cell.value}
            </span>
          </button>
        ))}
      </div>

      {/* Filter Bar */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-3.5 flex flex-col md:flex-row md:items-center gap-2.5">
        <div className="relative flex-1 min-w-0">
          <Search
            className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
            aria-hidden="true"
          />
          <input
            type="search"
            aria-label="Filter unverified items"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search unverified SKUs by name, brand, UPC, category, or Clover ID…"
            className="w-full h-9 pl-9 pr-3 text-xs rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-600"
          />
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <select
            aria-label="Filter by alcohol or non-alcoholic"
            value={alcoholFilter}
            onChange={(e) => setAlcoholFilter(e.target.value as AlcoholFilter)}
            className="h-9 px-2.5 text-xs font-medium rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-800 dark:text-slate-200"
          >
            <option value="all">All Catalog Types</option>
            <option value="alcohol">Alcohol Only</option>
            <option value="non_alcohol">Non-Alcoholic Only</option>
          </select>

          <select
            aria-label="Filter by specific verification issue"
            value={issueCodeFilter}
            onChange={(e) => setIssueCodeFilter(e.target.value as ItemVerificationIssueCode | '')}
            className="h-9 px-2.5 text-xs font-medium rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-800 dark:text-slate-200"
          >
            <option value="">All Issue Types</option>
            {(Object.keys(ISSUE_LABELS) as ItemVerificationIssueCode[]).map((code) => (
              <option key={code} value={code}>
                {ISSUE_LABELS[code]}
              </option>
            ))}
          </select>

          <button
            type="button"
            onClick={onNavigateEnrichment}
            className="h-9 px-3 inline-flex items-center gap-1.5 text-xs font-medium rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Sparkles className="w-3.5 h-3.5 text-blue-700 dark:text-blue-400" aria-hidden="true" />
            <span>Open Enrichment Queue</span>
          </button>
        </div>
      </div>

      {/* Main Unverified Items Table */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden">
        {error ? (
          <div className="p-8 text-center space-y-3">
            <p className="text-sm font-medium text-red-700 dark:text-red-400">{error}</p>
            <button
              type="button"
              onClick={() => void loadCatalog()}
              className="h-9 px-4 text-xs font-semibold rounded-md bg-blue-700 text-white hover:bg-blue-800 cursor-pointer"
            >
              Retry Audit
            </button>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse min-w-[1020px]">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 text-xs font-semibold text-slate-600 dark:text-slate-400">
                  <th className="w-9 px-3 py-2.5">
                    <input
                      type="checkbox"
                      aria-label="Select all visible unverified items"
                      checked={allVisibleSelected}
                      onChange={toggleSelectAllVisible}
                      className="w-4 h-4 rounded border-slate-300 dark:border-slate-600 text-blue-600 cursor-pointer"
                    />
                  </th>
                  <th className="px-2 py-2.5">Item &amp; Issues Found</th>
                  <th className="px-2 py-2.5 w-36">Category</th>
                  <th className="px-1.5 py-2.5 w-24 text-right">Price</th>
                  <th className="px-1.5 py-2.5 w-24 text-right">Cost</th>
                  <th className="px-2 py-2.5 w-28">HI-5</th>
                  <th className="px-3 py-2.5 w-64 text-right">Quick Fix Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800 text-xs">
                {loading ? (
                  Array.from({ length: 6 }).map((_, idx) => (
                    <tr key={idx} className="h-14">
                      <td colSpan={7} className="px-4 py-2">
                        <div className="h-5 w-full rounded bg-slate-100 dark:bg-slate-800 animate-pulse" />
                      </td>
                    </tr>
                  ))
                ) : filteredEntries.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="px-6 py-12 text-center">
                      <CheckCircle2
                        className="w-8 h-8 mx-auto text-emerald-600 dark:text-emerald-400 mb-2"
                        aria-hidden="true"
                      />
                      <p className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                        {counts.all === 0
                          ? 'All inventory items are verified'
                          : 'No unverified items match the current filter'}
                      </p>
                      <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                        {counts.all === 0
                          ? 'Every SKU has valid pricing, normalized naming, categories, pack configs, and HI-5 compliance.'
                          : 'Switch issue filters or clear your search query to inspect other items.'}
                      </p>
                    </td>
                  </tr>
                ) : (
                  filteredEntries.map(({ item, issues, hasCritical, hasAutoFix }) => {
                    const isSelected = selectedIds.has(item.clover_id);
                    const isBusy = busyRowId === item.clover_id;
                    const isEnriching = enrichingRowId === item.clover_id;

                    return (
                      <tr
                        key={item.clover_id}
                        className={
                          isSelected
                            ? 'bg-blue-50/70 dark:bg-blue-950/30'
                            : 'hover:bg-slate-50 dark:hover:bg-slate-800/40'
                        }
                      >
                        <td className="px-3 py-2.5 align-top">
                          <input
                            type="checkbox"
                            aria-label={`Select ${item.normalized_name}`}
                            checked={isSelected}
                            onChange={() => toggleRow(item.clover_id)}
                            className="w-4 h-4 mt-1 rounded border-slate-300 dark:border-slate-600 text-blue-600 cursor-pointer"
                          />
                        </td>

                        <td className="px-2 py-2.5 align-top">
                          <div className="flex items-start gap-2.5 min-w-0">
                            <BrandThumbnail
                              logoUrl={item.logo_url}
                              brand={item.brand}
                              itemName={item.normalized_name}
                              size="sm"
                            />
                            <div className="min-w-0 space-y-1">
                              <button
                                type="button"
                                onClick={() => setActiveItem(item)}
                                className="text-left text-[13px] font-semibold text-slate-900 dark:text-slate-100 hover:text-blue-700 dark:hover:text-blue-400 truncate block max-w-[340px] cursor-pointer"
                              >
                                {item.normalized_name}
                              </button>
                              <div className="text-[11px] text-slate-500 dark:text-slate-400 flex flex-wrap items-center gap-x-1.5 gap-y-0.5">
                                <span>{isAlcoholItem(item) ? 'Alcohol' : 'Non-Alcoholic'}</span>
                                <span aria-hidden="true">·</span>
                                <span className="font-mono tabular-nums">{item.upc || 'No UPC'}</span>
                                <span aria-hidden="true">·</span>
                                <span className="font-mono">{item.clover_id}</span>
                              </div>
                              <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px]">
                                <span
                                  className={`font-semibold inline-flex items-center gap-1 ${
                                    hasCritical
                                      ? 'text-red-700 dark:text-red-400'
                                      : 'text-amber-700 dark:text-amber-400'
                                  }`}
                                >
                                  <AlertTriangle className="w-3 h-3 shrink-0" aria-hidden="true" />
                                  <span>{hasCritical ? 'Critical' : 'Needs Review'}</span>
                                </span>
                                {issues.map((issue) => (
                                  <span
                                    key={issue.code}
                                    title={issue.detail}
                                    className="text-slate-600 dark:text-slate-300"
                                  >
                                    · {issue.label}
                                  </span>
                                ))}
                              </div>
                            </div>
                          </div>
                        </td>

                        <td className="px-2 py-2.5 align-top">
                          <select
                            aria-label={`Category for ${item.normalized_name}`}
                            value={item.category}
                            onChange={(e) =>
                              void handlePatchItem(item.clover_id, { category: e.target.value })
                            }
                            className="w-full h-8 px-1.5 text-xs font-medium rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-800 dark:text-slate-200 cursor-pointer"
                          >
                            {facets.categories.map((cat) => (
                              <option key={cat} value={cat}>
                                {cat}
                              </option>
                            ))}
                          </select>
                        </td>

                        <td className="px-1.5 py-2.5 align-top text-right">
                          <InlineNumericCell
                            field="price"
                            value={item.price}
                            prefix="$"
                            itemLabel={item.normalized_name}
                            onCommit={(nextVal) =>
                              handlePatchItem(item.clover_id, { price: nextVal ?? item.price })
                            }
                          />
                        </td>

                        <td className="px-1.5 py-2.5 align-top text-right">
                          <InlineNumericCell
                            field="cost"
                            value={item.cost}
                            prefix="$"
                            highlightMissing
                            itemLabel={item.normalized_name}
                            onCommit={(nextVal) => handlePatchItem(item.clover_id, { cost: nextVal })}
                          />
                        </td>

                        <td className="px-2 py-2.5 align-top">
                          <select
                            aria-label={`HI-5 status for ${item.normalized_name}`}
                            value={item.hi5_eligible}
                            onChange={(e) =>
                              void handlePatchItem(item.clover_id, {
                                hi5_eligible: e.target.value as Hi5Status,
                              })
                            }
                            className={`w-full h-8 px-1.5 text-[11px] font-medium rounded border bg-white dark:bg-slate-950 cursor-pointer ${
                              item.hi5_eligible === 'Confirm'
                                ? 'border-amber-400 dark:border-amber-700 text-amber-800 dark:text-amber-300'
                                : 'border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200'
                            }`}
                          >
                            <option value="Yes">Yes 6¢</option>
                            <option value="No">No</option>
                            <option value="Confirm">Confirm</option>
                          </select>
                        </td>

                        <td className="px-3 py-2.5 align-top text-right">
                          <div className="inline-flex items-center justify-end gap-1.5 flex-wrap">
                            {hasAutoFix && (
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => void handleAutoFixRow(item)}
                                className="h-8 px-2.5 text-[11px] font-semibold rounded border border-blue-300 dark:border-blue-800 bg-blue-50 dark:bg-blue-950/50 text-blue-800 dark:text-blue-300 hover:bg-blue-100 dark:hover:bg-blue-950 whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
                              >
                                Auto-Fix
                              </button>
                            )}
                            <button
                              type="button"
                              disabled={isEnriching || isBusy}
                              onClick={() => void handleEnrichRowOnline(item)}
                              className="h-8 px-2.5 text-[11px] font-medium rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700 whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
                            >
                              {isEnriching ? 'Enriching…' : 'Enrich Online'}
                            </button>
                            {(item.flags.includes('REVIEW') || item.hi5_eligible === 'Confirm') && (
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => void handleVerifyRow(item)}
                                className="h-8 px-2.5 text-[11px] font-semibold rounded border border-emerald-300 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/50 text-emerald-800 dark:text-emerald-300 hover:bg-emerald-100 dark:hover:bg-emerald-950 whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
                              >
                                Verify
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <ItemDetailDrawer
        item={activeItem}
        vendors={facets.vendors}
        categories={facets.categories}
        onClose={() => setActiveItem(null)}
        onSave={handlePatchItem}
      />
    </div>
  );
}
