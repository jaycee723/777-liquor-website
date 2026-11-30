import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Download,
  Minus,
  Plus,
  Printer,
  Save,
  Search,
  Trash2,
} from 'lucide-react';
import {
  AveryPresetId,
  CanonicalItem,
  LabelQueueEntry,
  LabelTemplate,
  LabelTemplateElement,
} from '../types/inventory';
import { inventoryApi } from '../api/client';
import {
  AVERY_SPECS,
  AVERY_SPEC_LIST,
  computeAveryLayout,
  encodeBarcodePattern,
} from '../utils/shelfLabels';
import {
  LABEL_FONT_STACKS,
  buildCustomTemplateAveryHtml,
  createDefaultElementsForPreset,
  expandLabelQueue,
  getElementPreviewText,
  sanitizeLabelAssetUrl,
} from '../utils/labelStudioEngine';
import { LabelDesignerCanvas } from './LabelDesignerCanvas';

interface LabelStudioProps {
  initialQueuedItems?: CanonicalItem[];
  onClearInitialQueue?: () => void;
  onToast: (tone: 'success' | 'error', text: string) => void;
}

function MiniBarcode({ code }: { code: string }) {
  const { bits } = useMemo(() => encodeBarcodePattern(code), [code]);
  const bars = useMemo(() => {
    const rects: Array<{ x: number; w: number }> = [];
    let x = 0;
    while (x < bits.length) {
      if (bits[x] === '1') {
        let run = 1;
        while (x + run < bits.length && bits[x + run] === '1') run += 1;
        rects.push({ x, w: run });
        x += run;
      } else {
        x += 1;
      }
    }
    return rects;
  }, [bits]);

  return (
    <svg
      viewBox={`0 0 ${bits.length} 24`}
      preserveAspectRatio="none"
      className="w-full h-full block"
      aria-hidden="true"
    >
      {bars.map((bar) => (
        <rect key={bar.x} x={bar.x} y={0} width={bar.w} height={24} fill="#000000" />
      ))}
    </svg>
  );
}

export function LabelStudio({
  initialQueuedItems,
  onClearInitialQueue,
  onToast,
}: LabelStudioProps) {
  const [catalog, setCatalog] = useState<CanonicalItem[]>([]);
  const [loadingCatalog, setLoadingCatalog] = useState(true);

  const [search, setSearch] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('');
  const [sortBy, setSortBy] = useState<'name' | 'price_desc' | 'price_asc' | 'brand'>('name');

  const [queue, setQueue] = useState<LabelQueueEntry[]>([]);
  const [previewItemId, setPreviewItemId] = useState<string | null>(null);

  const [templates, setTemplates] = useState<LabelTemplate[]>([]);
  const [activeTemplateId, setActiveTemplateId] = useState<string>('');
  const [preset, setPreset] = useState<AveryPresetId>('5160');
  const [elements, setElements] = useState<LabelTemplateElement[]>(() =>
    createDefaultElementsForPreset('5160')
  );
  const [selectedElementId, setSelectedElementId] = useState<string>('el-name');
  const [snapToGrid, setSnapToGrid] = useState(true);

  const [newTemplateName, setNewTemplateName] = useState('');
  const [templateNameError, setTemplateNameError] = useState<string | null>(null);
  const [savingTemplate, setSavingTemplate] = useState(false);

  const [startOffset, setStartOffset] = useState(0);
  const [showBordersOnPrint, setShowBordersOnPrint] = useState(false);
  const [activePage, setActivePage] = useState(0);
  const [printing, setPrinting] = useState(false);

  const printFrameRef = useRef<HTMLIFrameElement | null>(null);

  const loadWorkspaceData = useCallback(async () => {
    setLoadingCatalog(true);
    try {
      const [allItems, savedTemplates] = await Promise.all([
        inventoryApi.getAllItemsForMatching(),
        inventoryApi.getLabelTemplates(),
      ]);
      setCatalog(allItems);
      setTemplates(savedTemplates);

      if (savedTemplates.length > 0) {
        const first = savedTemplates[0];
        setActiveTemplateId(first.id);
        setPreset(first.preset);
        setElements(structuredClone(first.elements));
        setSelectedElementId(first.elements[0]?.id ?? 'el-name');
      }

      if (initialQueuedItems && initialQueuedItems.length > 0) {
        setQueue(initialQueuedItems.map((item) => ({ item, copies: 1 })));
        setPreviewItemId(initialQueuedItems[0].clover_id);
        onClearInitialQueue?.();
      } else if (allItems.length > 0) {
        // Seed 3 representative store items into initial queue so preview is immediately rich
        const starterQueue = allItems.slice(0, 3).map((item) => ({ item, copies: 1 }));
        setQueue(starterQueue);
        setPreviewItemId(starterQueue[0].item.clover_id);
      }
    } catch (err) {
      onToast(
        'error',
        err instanceof Error ? err.message : 'Unable to load Label Studio catalog or templates.'
      );
    } finally {
      setLoadingCatalog(false);
    }
  }, [initialQueuedItems, onClearInitialQueue, onToast]);

  useEffect(() => {
    void loadWorkspaceData();
  }, [loadWorkspaceData]);

  const categories = useMemo(() => {
    return Array.from(new Set(catalog.map((i) => i.category).filter(Boolean))).sort();
  }, [catalog]);

  const filteredCatalog = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = catalog.filter((item) => {
      if (categoryFilter && item.category !== categoryFilter) return false;
      if (!q) return true;
      return (
        item.normalized_name.toLowerCase().includes(q) ||
        item.name.toLowerCase().includes(q) ||
        item.brand.toLowerCase().includes(q) ||
        item.upc.toLowerCase().includes(q) ||
        item.clover_id.toLowerCase().includes(q)
      );
    });

    return [...list].sort((a, b) => {
      if (sortBy === 'price_desc') return b.price - a.price;
      if (sortBy === 'price_asc') return a.price - b.price;
      if (sortBy === 'brand') return a.brand.localeCompare(b.brand);
      return a.normalized_name.localeCompare(b.normalized_name);
    });
  }, [catalog, search, categoryFilter, sortBy]);

  const queueMap = useMemo(() => {
    return new Map(queue.map((entry) => [entry.item.clover_id, entry.copies]));
  }, [queue]);

  const previewItem: CanonicalItem = useMemo(() => {
    if (previewItemId) {
      const fromQueue = queue.find((q) => q.item.clover_id === previewItemId)?.item;
      if (fromQueue) return fromQueue;
      const fromCatalog = catalog.find((i) => i.clover_id === previewItemId);
      if (fromCatalog) return fromCatalog;
    }
    return (
      queue[0]?.item ??
      catalog[0] ?? {
        clover_id: 'SAMPLE-01',
        name: 'Kona Big Wave Golden Ale 12oz 6pk',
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
        logo_url: null,
        image_url: null,
        quantity: 12,
        flags: [],
        suggested_price: null,
      }
    );
  }, [previewItemId, queue, catalog]);

  const spec = AVERY_SPECS[preset];
  const expandedItems = useMemo(() => expandLabelQueue(queue), [queue]);
  const boxes = useMemo(
    () => computeAveryLayout(preset, expandedItems.length, startOffset),
    [preset, expandedItems.length, startOffset]
  );
  const totalPages = useMemo(() => {
    if (boxes.length === 0) return 1;
    return Math.max(...boxes.map((b) => b.page)) + 1;
  }, [boxes]);

  useEffect(() => {
    if (activePage >= totalPages) {
      setActivePage(Math.max(0, totalPages - 1));
    }
  }, [activePage, totalPages]);

  const currentPageEntries = useMemo(() => {
    return boxes
      .map((box, idx) => ({ box, item: expandedItems[idx] }))
      .filter((entry) => entry.box.page === activePage);
  }, [boxes, expandedItems, activePage]);

  const activeTemplate = templates.find((t) => t.id === activeTemplateId) ?? null;

  const handleAddToQueue = (item: CanonicalItem) => {
    setQueue((prev) => {
      const existing = prev.find((e) => e.item.clover_id === item.clover_id);
      if (existing) {
        return prev.map((e) =>
          e.item.clover_id === item.clover_id
            ? { ...e, copies: Math.min(30, e.copies + 1) }
            : e
        );
      }
      return [...prev, { item, copies: 1 }];
    });
    setPreviewItemId(item.clover_id);
  };

  const handleSetItemCopies = (cloverId: string, nextCopies: number) => {
    if (nextCopies <= 0) {
      setQueue((prev) => prev.filter((e) => e.item.clover_id !== cloverId));
      return;
    }
    const clamped = Math.min(30, Math.max(1, Math.floor(nextCopies)));
    setQueue((prev) =>
      prev.map((e) => (e.item.clover_id === cloverId ? { ...e, copies: clamped } : e))
    );
  };

  const handleAddTopFiltered = () => {
    const batch = filteredCatalog.slice(0, 6);
    if (batch.length === 0) return;
    setQueue((prev) => {
      const existingIds = new Set(prev.map((e) => e.item.clover_id));
      const additions = batch
        .filter((item) => !existingIds.has(item.clover_id))
        .map((item) => ({ item, copies: 1 }));
      return [...prev, ...additions];
    });
    if (!previewItemId && batch[0]) {
      setPreviewItemId(batch[0].clover_id);
    }
    onToast('success', `Added up to ${batch.length} filtered products to the print queue.`);
  };

  const handlePresetChange = (nextPreset: AveryPresetId) => {
    const nextSpec = AVERY_SPECS[nextPreset];
    setPreset(nextPreset);
    setStartOffset((prev) => Math.min(prev, nextSpec.perSheet - 1));
    setActivePage(0);
    const defaults = createDefaultElementsForPreset(nextPreset);
    setElements(defaults);
    setSelectedElementId(defaults[0]?.id ?? 'el-name');
  };

  const handleSelectTemplate = (templateId: string) => {
    const found = templates.find((t) => t.id === templateId);
    if (!found) return;
    setActiveTemplateId(found.id);
    setPreset(found.preset);
    setElements(structuredClone(found.elements));
    setSelectedElementId(found.elements[0]?.id ?? 'el-name');
    setStartOffset((prev) => Math.min(prev, AVERY_SPECS[found.preset].perSheet - 1));
    setActivePage(0);
  };

  const handleUpdateElement = (id: string, patch: Partial<LabelTemplateElement>) => {
    setElements((prev) => prev.map((el) => (el.id === id ? { ...el, ...patch } : el)));
  };

  const handleResetLayout = () => {
    const fresh = createDefaultElementsForPreset(preset);
    setElements(fresh);
    setSelectedElementId(fresh[0]?.id ?? 'el-name');
    onToast('success', `Reset label layout to default Avery ${preset} geometry.`);
  };

  const handleSaveActiveTemplate = async () => {
    if (!activeTemplate) return;
    setSavingTemplate(true);
    try {
      const updated = await inventoryApi.updateLabelTemplate(activeTemplate.id, {
        preset,
        elements,
      });
      setTemplates((prev) => prev.map((t) => (t.id === updated.id ? updated : t)));
      onToast('success', `Saved changes to "${updated.name}".`);
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Unable to update template.');
    } finally {
      setSavingTemplate(false);
    }
  };

  const handleCreateTemplate = async () => {
    const trimmed = newTemplateName.trim();
    if (!trimmed) {
      setTemplateNameError('Enter a template name before saving.');
      return;
    }
    setTemplateNameError(null);
    setSavingTemplate(true);
    try {
      const created = await inventoryApi.createLabelTemplate({
        name: trimmed,
        preset,
        elements,
      });
      setTemplates((prev) => [created, ...prev]);
      setActiveTemplateId(created.id);
      setNewTemplateName('');
      onToast('success', `Saved new template "${created.name}".`);
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Unable to create template.');
    } finally {
      setSavingTemplate(false);
    }
  };

  const handleDeleteTemplate = async (template: LabelTemplate) => {
    setSavingTemplate(true);
    try {
      await inventoryApi.deleteLabelTemplate(template.id);
      const refreshed = await inventoryApi.getLabelTemplates();
      setTemplates(refreshed);
      if (activeTemplateId === template.id && refreshed[0]) {
        handleSelectTemplate(refreshed[0].id);
      }
      onToast('success', `Deleted template "${template.name}".`);
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Unable to delete template.');
    } finally {
      setSavingTemplate(false);
    }
  };

  const buildRenderedSheet = async (): Promise<string> => {
    try {
      const rendered = await inventoryApi.renderLabelsSheet({
        templateId: activeTemplateId || 'custom',
        preset,
        startOffset,
        showBordersOnPrint,
        items: queue.map((q) => ({ clover_id: q.item.clover_id, copies: q.copies })),
        elements,
      });
      if (rendered?.html) return rendered.html;
    } catch {
      // Fallback to deterministic local Avery HTML builder if live render endpoint is unreachable
    }
    return buildCustomTemplateAveryHtml(queue, preset, elements, {
      startOffset,
      showBordersOnPrint,
      title: activeTemplate?.name || `777 Liquor Avery ${preset}`,
    }).html;
  };

  const handlePrintSheet = async () => {
    if (queue.length === 0) return;
    setPrinting(true);
    try {
      const htmlDoc = await buildRenderedSheet();
      const iframe = printFrameRef.current;
      if (!iframe) throw new Error('Print frame is unavailable.');

      const triggerPrint = () => {
        try {
          iframe.contentWindow?.focus();
          iframe.contentWindow?.print();
          onToast(
            'success',
            `Prepared ${expandedItems.length} Avery ${spec.key} label${expandedItems.length === 1 ? '' : 's'} across ${totalPages} US Letter sheet${totalPages === 1 ? '' : 's'}.`
          );
        } catch {
          onToast('error', 'Browser print dialog was blocked. Use Download Print HTML instead.');
        } finally {
          setPrinting(false);
        }
      };

      iframe.onload = () => {
        window.setTimeout(triggerPrint, 80);
      };
      iframe.srcdoc = htmlDoc;
    } catch (err) {
      setPrinting(false);
      onToast('error', err instanceof Error ? err.message : 'Unable to prepare print sheet.');
    }
  };

  const handleDownloadHtml = async () => {
    if (queue.length === 0) return;
    const htmlDoc = await buildRenderedSheet();
    const blob = new Blob([htmlDoc], { type: 'text/html;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = `777_Label_Studio_Avery_${spec.key}_${new Date().toISOString().slice(0, 10)}.html`;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    onToast(
      'success',
      `Downloaded Avery ${spec.key} print sheet (${expandedItems.length} labels).`
    );
  };

  // Scale factor for rendering live custom elements inside the 320px-wide US Letter preview sheet
  const sheetPreviewPtScale = 320 / (spec.pageWidthIn * 72);

  return (
    <div data-testid="label-studio-workspace" className="space-y-4">
      {/* Compact Header Action Strip */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg px-4 py-3 flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
            <span className="font-semibold text-slate-900 dark:text-slate-100">
              {activeTemplate?.name ?? 'Custom Shelf Tag'}
            </span>
            <span aria-hidden="true">·</span>
            <span className="font-mono tabular-nums">Avery {spec.shortLabel}</span>
            <span aria-hidden="true">·</span>
            <span className="font-mono tabular-nums">
              {expandedItems.length} label{expandedItems.length === 1 ? '' : 's'} ({totalPages}{' '}
              sheet{totalPages === 1 ? '' : 's'})
            </span>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            disabled={queue.length === 0}
            onClick={() => void handleDownloadHtml()}
            data-testid="studio-download-html-btn"
            className="h-9 px-3.5 inline-flex items-center gap-1.5 text-xs font-medium rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Download Print HTML</span>
          </button>
          <button
            type="button"
            disabled={queue.length === 0 || printing}
            onClick={() => void handlePrintSheet()}
            data-testid="studio-print-sheet-btn"
            className="h-9 px-4 inline-flex items-center gap-1.5 text-xs font-semibold rounded-md bg-blue-700 hover:bg-blue-800 dark:bg-blue-600 dark:hover:bg-blue-500 text-white disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Printer className="w-3.5 h-3.5" aria-hidden="true" />
            <span>{printing ? 'Preparing Sheet…' : 'Print Sheet'}</span>
          </button>
        </div>
      </div>

      {/* 3-Column Studio Grid */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4 items-start">
        {/* LEFT COLUMN: Inventory Picker & Print Queue (3 cols) */}
        <section className="xl:col-span-3 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg divide-y divide-slate-200 dark:divide-slate-800">
          <div className="p-3.5 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-xs font-display font-bold text-slate-900 dark:text-slate-100">
                1. Pick Products
              </h2>
              <button
                type="button"
                onClick={handleAddTopFiltered}
                disabled={filteredCatalog.length === 0}
                className="text-[11px] font-semibold text-blue-700 dark:text-blue-400 hover:underline disabled:opacity-40 cursor-pointer"
              >
                + Add Top 6
              </button>
            </div>

            <div className="relative">
              <Search
                className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none"
                aria-hidden="true"
              />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search item, brand, UPC…"
                aria-label="Search products for shelf labels"
                data-testid="label-studio-search"
                className="w-full h-8 pl-8 pr-2.5 text-xs rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-600/40"
              />
            </div>

            <div className="grid grid-cols-2 gap-2">
              <select
                aria-label="Filter label catalog by category"
                value={categoryFilter}
                onChange={(e) => setCategoryFilter(e.target.value)}
                className="h-8 px-2 text-xs rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-800 dark:text-slate-200"
              >
                <option value="">All Categories</option>
                {categories.map((cat) => (
                  <option key={cat} value={cat}>
                    {cat}
                  </option>
                ))}
              </select>

              <select
                aria-label="Sort label catalog"
                value={sortBy}
                onChange={(e) =>
                  setSortBy(e.target.value as 'name' | 'price_desc' | 'price_asc' | 'brand')
                }
                className="h-8 px-2 text-xs rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-800 dark:text-slate-200"
              >
                <option value="name">Name A–Z</option>
                <option value="brand">Brand A–Z</option>
                <option value="price_desc">Price High–Low</option>
                <option value="price_asc">Price Low–High</option>
              </select>
            </div>
          </div>

          {/* Searchable Inventory List */}
          <div className="max-h-60 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800/80">
            {loadingCatalog ? (
              <div className="p-4 text-xs text-slate-500 dark:text-slate-400">
                Loading store inventory…
              </div>
            ) : filteredCatalog.length === 0 ? (
              <div className="p-4 text-xs text-slate-500 dark:text-slate-400">
                No products match your search.
              </div>
            ) : (
              filteredCatalog.slice(0, 40).map((item) => {
                const queuedCopies = queueMap.get(item.clover_id) ?? 0;
                return (
                  <div
                    key={item.clover_id}
                    className="px-3.5 py-2 flex items-center justify-between gap-2 hover:bg-slate-50 dark:hover:bg-slate-800/50"
                  >
                    <button
                      type="button"
                      onClick={() => setPreviewItemId(item.clover_id)}
                      className="min-w-0 text-left flex-1 cursor-pointer"
                    >
                      <div className="text-xs font-medium text-slate-900 dark:text-slate-100 truncate">
                        {item.normalized_name}
                      </div>
                      <div className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400 truncate">
                        ${item.price.toFixed(2)} · {item.unit_size || item.category}
                      </div>
                    </button>
                    <button
                      type="button"
                      onClick={() => handleAddToQueue(item)}
                      aria-label={`Add ${item.normalized_name} to label print queue`}
                      className={`h-7 px-2 inline-flex items-center gap-1 text-[11px] font-semibold rounded border shrink-0 cursor-pointer ${
                        queuedCopies > 0
                          ? 'border-blue-600 bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300'
                          : 'border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800'
                      }`}
                    >
                      <Plus className="w-3 h-3" aria-hidden="true" />
                      <span>{queuedCopies > 0 ? queuedCopies : 'Add'}</span>
                    </button>
                  </div>
                );
              })
            )}
          </div>

          {/* Active Print Queue */}
          <div className="p-3.5 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-xs font-display font-bold text-slate-900 dark:text-slate-100">
                Print Queue (<span data-testid="label-queue-count" className="font-mono tabular-nums">{expandedItems.length}</span>)
              </h3>
              {queue.length > 0 && (
                <button
                  type="button"
                  onClick={() => setQueue([])}
                  className="text-[11px] font-medium text-slate-500 hover:text-red-600 dark:hover:text-red-400 cursor-pointer"
                >
                  Clear All
                </button>
              )}
            </div>

            {queue.length === 0 ? (
              <div className="rounded-md border border-dashed border-slate-300 dark:border-slate-700 p-3 text-center space-y-2">
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Your print queue is empty. Click <strong>Add</strong> on any product above.
                </p>
                <button
                  type="button"
                  onClick={handleAddTopFiltered}
                  disabled={filteredCatalog.length === 0}
                  className="h-8 px-3 text-xs font-semibold rounded-md bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-950 cursor-pointer"
                >
                  Add Top 6 Products
                </button>
              </div>
            ) : (
              <ul
                data-testid="label-queue-list"
                className="space-y-1.5 max-h-56 overflow-y-auto pr-0.5"
              >
                {queue.map(({ item, copies }) => {
                  const isPreview = previewItem.clover_id === item.clover_id;
                  return (
                    <li
                      key={item.clover_id}
                      className={`px-2.5 py-2 rounded-md border flex items-center justify-between gap-2 text-xs ${
                        isPreview
                          ? 'border-blue-500 bg-blue-50/40 dark:bg-blue-950/30'
                          : 'border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-950/40'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => setPreviewItemId(item.clover_id)}
                        className="min-w-0 flex-1 text-left cursor-pointer"
                      >
                        <div className="font-medium text-slate-900 dark:text-slate-100 truncate">
                          {item.normalized_name}
                        </div>
                        <div className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400 whitespace-nowrap truncate">
                          ${item.price.toFixed(2)}
                          {item.hi5_eligible === 'Yes' ? ' · +6¢ HI-5' : ''}
                        </div>
                      </button>

                      <div className="flex items-center gap-0.5 shrink-0">
                        <button
                          type="button"
                          aria-label={`Decrease copies of ${item.normalized_name}`}
                          onClick={() => handleSetItemCopies(item.clover_id, copies - 1)}
                          className="w-5 h-6 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 flex items-center justify-center text-slate-700 dark:text-slate-200 cursor-pointer"
                        >
                          <Minus className="w-3 h-3" aria-hidden="true" />
                        </button>
                        <span className="w-5 text-center font-mono tabular-nums text-xs font-semibold text-slate-900 dark:text-slate-100">
                          {copies}
                        </span>
                        <button
                          type="button"
                          aria-label={`Increase copies of ${item.normalized_name}`}
                          onClick={() => handleSetItemCopies(item.clover_id, copies + 1)}
                          className="w-5 h-6 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 flex items-center justify-center text-slate-700 dark:text-slate-200 cursor-pointer"
                        >
                          <Plus className="w-3 h-3" aria-hidden="true" />
                        </button>
                        <button
                          type="button"
                          aria-label={`Remove ${item.normalized_name} from print queue`}
                          onClick={() => handleSetItemCopies(item.clover_id, 0)}
                          className="p-1 text-slate-400 hover:text-red-600 dark:hover:text-red-400 cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                        </button>
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </section>

        {/* CENTER COLUMN: Interactive Drag-and-Drop Designer (5 cols) */}
        <section className="xl:col-span-5 space-y-4">
          <LabelDesignerCanvas
            preset={preset}
            elements={elements}
            selectedElementId={selectedElementId}
            previewItem={previewItem}
            snapToGrid={snapToGrid}
            onToggleSnap={() => setSnapToGrid((s) => !s)}
            onSelectElement={setSelectedElementId}
            onUpdateElement={handleUpdateElement}
            onResetLayout={handleResetLayout}
          />
        </section>

        {/* RIGHT COLUMN: Avery Preset, Saved Templates CRUD & True-Size Sheet Preview (4 cols) */}
        <section className="xl:col-span-4 space-y-4">
          {/* Avery Sheet & Templates Card */}
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg divide-y divide-slate-200 dark:divide-slate-800">
            <div className="p-4 space-y-3">
              <h2 className="text-xs font-display font-bold text-slate-900 dark:text-slate-100">
                2. Avery Stock &amp; Saved Templates
              </h2>

              <label className="block space-y-1">
                <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                  Avery US Letter Preset
                </span>
                <select
                  aria-label="Avery US Letter preset"
                  data-testid="studio-avery-preset-select"
                  value={preset}
                  onChange={(e) => handlePresetChange(e.target.value as AveryPresetId)}
                  className="w-full h-9 px-2.5 text-xs font-medium rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                >
                  {AVERY_SPEC_LIST.map((item) => (
                    <option key={item.key} value={item.key}>
                      {item.name}
                    </option>
                  ))}
                </select>
                <span className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                  <span className="whitespace-nowrap">{spec.columns}×{spec.rows} ({spec.perSheet}/sheet)</span>
                  <span aria-hidden="true">·</span>
                  <span className="whitespace-nowrap">Top {spec.topMarginIn}&quot;</span>
                  <span aria-hidden="true">·</span>
                  <span className="whitespace-nowrap">Left {spec.leftMarginIn}&quot;</span>
                </span>
              </label>

              {/* Saved Templates List */}
              <div className="space-y-1.5 pt-1">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                    Saved Templates ({templates.length})
                  </span>
                  {activeTemplate && (
                    <button
                      type="button"
                      disabled={savingTemplate}
                      onClick={() => void handleSaveActiveTemplate()}
                      data-testid="save-active-template-btn"
                      className="text-[11px] font-semibold text-blue-700 dark:text-blue-400 hover:underline disabled:opacity-50 cursor-pointer"
                    >
                      Save Current Changes
                    </button>
                  )}
                </div>

                <ul
                  data-testid="saved-templates-list"
                  className="space-y-1 max-h-36 overflow-y-auto"
                >
                  {templates.map((tpl) => {
                    const isActive = tpl.id === activeTemplateId;
                    return (
                      <li
                        key={tpl.id}
                        className={`px-2.5 py-1.5 rounded-md border flex items-center justify-between gap-2 text-xs ${
                          isActive
                            ? 'border-blue-600 bg-blue-50/50 dark:bg-blue-950/40'
                            : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950/40'
                        }`}
                      >
                        <button
                          type="button"
                          onClick={() => handleSelectTemplate(tpl.id)}
                          className="min-w-0 flex-1 text-left cursor-pointer"
                        >
                          <div className="font-medium text-slate-900 dark:text-slate-100 truncate">
                            {tpl.name}
                          </div>
                          <div className="text-[10px] font-mono text-slate-500 dark:text-slate-400">
                            Avery {tpl.preset}
                          </div>
                        </button>
                        {!tpl.isStarter && (
                          <button
                            type="button"
                            disabled={savingTemplate}
                            onClick={() => void handleDeleteTemplate(tpl)}
                            aria-label={`Delete template ${tpl.name}`}
                            className="p-1 text-slate-400 hover:text-red-600 dark:hover:text-red-400 cursor-pointer shrink-0"
                          >
                            <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                          </button>
                        )}
                      </li>
                    );
                  })}
                </ul>
              </div>

              {/* Save As New Template */}
              <div className="pt-2 border-t border-slate-100 dark:border-slate-800 space-y-1.5">
                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    value={newTemplateName}
                    onChange={(e) => {
                      setNewTemplateName(e.target.value);
                      if (templateNameError) setTemplateNameError(null);
                    }}
                    maxLength={80}
                    placeholder="New template name…"
                    aria-label="New label template name"
                    data-testid="new-template-name-input"
                    className="flex-1 min-w-0 h-8 px-2.5 text-xs rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 placeholder:text-slate-400"
                  />
                  <button
                    type="button"
                    disabled={savingTemplate}
                    onClick={() => void handleCreateTemplate()}
                    data-testid="create-template-btn"
                    className="h-8 px-3 inline-flex items-center gap-1 text-xs font-semibold rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-800 dark:text-slate-100 hover:bg-slate-50 dark:hover:bg-slate-700 whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
                  >
                    <Save className="w-3 h-3" aria-hidden="true" />
                    <span>Save New</span>
                  </button>
                </div>
                {templateNameError && (
                  <p className="text-[11px] text-red-600 dark:text-red-400" role="alert">
                    {templateNameError}
                  </p>
                )}
              </div>
            </div>

            {/* Sheet Alignment & Live True-Size 8.5" x 11" Preview */}
            <div className="p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-xs font-display font-bold text-slate-900 dark:text-slate-100">
                  3. US Letter Sheet Preview (8.5&quot; × 11&quot;)
                </h3>
                {totalPages > 1 && (
                  <div className="inline-flex items-center gap-1">
                    <button
                      type="button"
                      disabled={activePage === 0}
                      onClick={() => setActivePage((p) => Math.max(0, p - 1))}
                      aria-label="Previous sheet"
                      className="w-6 h-6 rounded border border-slate-300 dark:border-slate-700 flex items-center justify-center text-slate-600 dark:text-slate-300 disabled:opacity-40 cursor-pointer"
                    >
                      <ChevronLeft className="w-3.5 h-3.5" aria-hidden="true" />
                    </button>
                    <span className="text-[11px] font-mono tabular-nums text-slate-600 dark:text-slate-300 px-1">
                      {activePage + 1}/{totalPages}
                    </span>
                    <button
                      type="button"
                      disabled={activePage >= totalPages - 1}
                      onClick={() => setActivePage((p) => Math.min(totalPages - 1, p + 1))}
                      aria-label="Next sheet"
                      className="w-6 h-6 rounded border border-slate-300 dark:border-slate-700 flex items-center justify-center text-slate-600 dark:text-slate-300 disabled:opacity-40 cursor-pointer"
                    >
                      <ChevronRight className="w-3.5 h-3.5" aria-hidden="true" />
                    </button>
                  </div>
                )}
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3 text-xs">
                <label className="inline-flex items-center gap-2 text-slate-700 dark:text-slate-300">
                  <span className="text-[11px] font-medium">Skip Used Slots:</span>
                  <input
                    type="number"
                    min={0}
                    max={spec.perSheet - 1}
                    value={startOffset}
                    aria-label="Skip used Avery sheet slots"
                    data-testid="studio-skip-slots-input"
                    onChange={(e) => {
                      const val = Math.min(
                        spec.perSheet - 1,
                        Math.max(0, Number(e.target.value) || 0)
                      );
                      setStartOffset(val);
                      setActivePage(0);
                    }}
                    className="w-16 h-7 px-2 text-xs font-mono tabular-nums rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                  />
                </label>

                <label className="inline-flex items-center gap-1.5 text-[11px] text-slate-700 dark:text-slate-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={showBordersOnPrint}
                    onChange={(e) => setShowBordersOnPrint(e.target.checked)}
                    className="w-3.5 h-3.5 rounded border-slate-300 dark:border-slate-600 text-blue-700"
                  />
                  <span>Print cut guides</span>
                </label>
              </div>

              {/* Scaled 8.5" x 11" Paper Sheet */}
              <div className="bg-slate-200/70 dark:bg-slate-950 p-3 rounded-md flex justify-center">
                <div
                  data-testid="studio-sheet-preview"
                  className="relative w-full max-w-[320px] bg-white text-black border border-slate-300 shadow-sm overflow-hidden"
                  style={{ aspectRatio: '8.5 / 11' }}
                >
                  {/* Empty Avery Grid Outline */}
                  {Array.from({ length: spec.perSheet }).map((_, cellIdx) => {
                    const row = Math.floor(cellIdx / spec.columns);
                    const col = cellIdx % spec.columns;
                    const xPct =
                      ((spec.leftMarginIn + col * spec.horizontalPitchIn) / spec.pageWidthIn) * 100;
                    const yPct =
                      ((spec.topMarginIn + row * spec.verticalPitchIn) / spec.pageHeightIn) * 100;
                    const wPct = (spec.labelWidthIn / spec.pageWidthIn) * 100;
                    const hPct = (spec.labelHeightIn / spec.pageHeightIn) * 100;
                    return (
                      <div
                        key={`empty-${cellIdx}`}
                        className="absolute border border-dashed border-slate-200 pointer-events-none"
                        style={{
                          left: `${xPct}%`,
                          top: `${yPct}%`,
                          width: `${wPct}%`,
                          height: `${hPct}%`,
                        }}
                      />
                    );
                  })}

                  {/* Populated Custom-Designed Labels */}
                  {currentPageEntries.map(({ box, item }) => {
                    const xPct = (box.xIn / spec.pageWidthIn) * 100;
                    const yPct = (box.yIn / spec.pageHeightIn) * 100;
                    const wPct = (box.widthIn / spec.pageWidthIn) * 100;
                    const hPct = (box.heightIn / spec.pageHeightIn) * 100;

                    return (
                      <div
                        key={`${item.clover_id}-${box.index}`}
                        data-testid="studio-sheet-label-cell"
                        className="absolute bg-white border border-slate-300 overflow-hidden"
                        style={{
                          left: `${xPct}%`,
                          top: `${yPct}%`,
                          width: `${wPct}%`,
                          height: `${hPct}%`,
                        }}
                      >
                        {elements
                          .filter((el) => el.visible)
                          .map((el) => {
                            if (el.type === 'hi5' && item.hi5_eligible !== 'Yes') return null;
                            const pxSize = Math.max(
                              3.2,
                              Math.round(el.fontSizePt * sheetPreviewPtScale * 10) / 10
                            );
                            const safeLogo = sanitizeLabelAssetUrl(item.logo_url);
                            const text = getElementPreviewText(el.type, item);

                            return (
                              <div
                                key={el.id}
                                className="absolute overflow-hidden"
                                style={{
                                  left: `${el.xPct}%`,
                                  top: `${el.yPct}%`,
                                  width: `${el.wPct}%`,
                                  height: `${el.hPct}%`,
                                  fontFamily: LABEL_FONT_STACKS[el.fontFamily],
                                  fontSize: `${pxSize}px`,
                                  fontWeight: el.fontWeight,
                                  color: el.color,
                                  textAlign: el.align,
                                  lineHeight: 1.05,
                                }}
                              >
                                {el.type === 'barcode' ? (
                                  <div className="w-full h-full flex flex-col items-center">
                                    <div className="w-full flex-1 min-h-0">
                                      <MiniBarcode code={item.upc || item.clover_id} />
                                    </div>
                                  </div>
                                ) : el.type === 'logo' ? (
                                  safeLogo ? (
                                    <img
                                      src={safeLogo}
                                      alt=""
                                      referrerPolicy="no-referrer"
                                      className="max-w-full max-h-full object-contain mx-auto"
                                    />
                                  ) : (
                                    <div className="w-full h-full flex items-center justify-center border border-slate-200 bg-slate-50">
                                      {text}
                                    </div>
                                  )
                                ) : (
                                  <span className="block truncate">{text}</span>
                                )}
                              </div>
                            );
                          })}
                      </div>
                    );
                  })}
                </div>
              </div>

              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                Print at <strong>Actual Size / 100%</strong> on US Letter Avery stock. +6¢ HI-5
                prints strictly on eligible beverage items.
              </p>
            </div>
          </div>
        </section>
      </div>

      {/* Isolated Hidden Print Frame (US Letter @page { size: letter; margin: 0; }) */}
      <iframe
        ref={printFrameRef}
        title="Printable Label Studio Avery Sheet"
        className="sr-only"
        aria-hidden="true"
      />
    </div>
  );
}
